import { describe, expect, test } from 'vitest';
import { createInspectionBundle, example, exampleText, InMemoryKnowledgeStore } from '../testing';
import type { InspectionBundle } from '../types';
import { parseBundle } from './bundleValidation';

/** Just enough structure to mutate a parsed bundle in tests. */
interface LooseBundle {
  documents: { versions: { version: number; text: string; chunks: { text: string; startOffset: number; endOffset: number }[] }[] }[];
  scenarios: { report: { sentences: { citations: { ref: Record<string, unknown> }[] }[] } }[];
}
const looseExample = () => JSON.parse(exampleText) as LooseBundle;

describe('bundle parsing', () => {
  test('accepts the generated example bundle', () => {
    expect(parseBundle(exampleText).ok).toBe(true);
  });

  test('reports malformed JSON and unsupported schema versions inline', () => {
    const malformed = parseBundle('{"schemaVersion": 1,');
    expect(malformed.ok).toBe(false);
    if (!malformed.ok) expect(malformed.error).toMatch(/^Malformed JSON/);

    expect(parseBundle(JSON.stringify({ ...example, schemaVersion: 2 }))).toEqual({
      ok: false,
      error: 'Unsupported schemaVersion 2; expected 1.',
    });

    const broken = JSON.parse(exampleText);
    broken.scenarios[0].report.sentences[0].endOffset = 10_000;
    expect(parseBundle(JSON.stringify(broken)).ok).toBe(false);
  });

  test('rejects unknown statuses, lifecycle states, and duplicate scenario ids', () => {
    const status = JSON.parse(exampleText);
    status.scenarios[0].report.sentences[0].citations[0].status = 'ok';
    expect(parseBundle(JSON.stringify(status))).toMatchObject({ ok: false, error: expect.stringMatching(/unknown status/) });

    const state = JSON.parse(exampleText);
    state.documents[0].versions[0].state = 'draft';
    expect(parseBundle(JSON.stringify(state))).toMatchObject({ ok: false, error: expect.stringMatching(/state must be/) });

    const dup = JSON.parse(exampleText);
    dup.scenarios[1].id = dup.scenarios[0].id;
    expect(parseBundle(JSON.stringify(dup))).toMatchObject({ ok: false, error: expect.stringMatching(/Duplicate scenario id/) });
  });

  // Lookup takes the first match, so a duplicate identity would let array order pick the source.
  test('rejects duplicate docId, version, and chunkId within their scopes', () => {
    const rejects = (mutate: (bundle: LooseBundle) => void, pattern: RegExp) => {
      const bundle = looseExample();
      mutate(bundle);
      expect(parseBundle(JSON.stringify(bundle))).toMatchObject({ ok: false, error: expect.stringMatching(pattern) });
    };
    rejects((b) => b.documents.push(structuredClone(b.documents[0]!)), /Duplicate docId/);
    rejects((b) => b.documents[0]!.versions.push(structuredClone(b.documents[0]!.versions[0]!)), /duplicates version 1/);
    rejects((b) => {
      const { chunks } = b.documents[0]!.versions[0]!;
      chunks.push(structuredClone(chunks[0]!));
    }, /duplicates chunkId/);
  });

  test('validates ref.sentenceIndex and the optional requested ref.version', () => {
    const parseWith = (patch: Record<string, unknown>) => {
      const bundle = looseExample();
      Object.assign(bundle.scenarios[0]!.report.sentences[1]!.citations[0]!.ref, patch);
      return parseBundle(JSON.stringify(bundle));
    };
    expect(parseWith({ sentenceIndex: 0 })).toMatchObject({ ok: false, error: expect.stringMatching(/ref.sentenceIndex must equal/) });
    expect(parseWith({ sentenceIndex: '1' })).toMatchObject({ ok: false, error: expect.stringMatching(/ref.sentenceIndex/) });
    for (const version of ['1', 0, -1, 1.5, null])
      expect(parseWith({ version })).toMatchObject({ ok: false, error: expect.stringMatching(/ref.version must be a positive integer/) });
    expect(parseWith({ version: 1 }).ok).toBe(true);
  });

  test('rejects a chunk whose bounds split a surrogate pair even when its text equals the slice', () => {
    const bundle = looseExample();
    const version = bundle.documents[0]!.versions[0]!;
    version.text = 'A\u{1F600}B';
    version.chunks = [{ ...version.chunks[0]!, text: version.text.slice(0, 2), startOffset: 0, endOffset: 2 }];
    expect(version.chunks[0]!.text).toBe(version.text.slice(0, 2));
    expect(parseBundle(JSON.stringify(bundle))).toMatchObject({ ok: false, error: expect.stringMatching(/split a character/) });
  });
});

describe('custom bundle offsets', () => {
  // Live report: sentence 0 starts with a surrogate pair and carries two adjacent
  // inline markers whose match starts at 0; sentence 1 has a structured reference.
  // The source chunk also contains a surrogate pair at offsets 45-46.
  const live = (async () => {
    const store = new InMemoryKnowledgeStore();
    const { chunks } = await store.ingestDocument('kb', {
      docId: 'guide',
      filename: 'guide.txt',
      content: 'Returns must reach the depot within 14 days. \u{1F69A} Labels are free.',
    });
    const chunkId = chunks[0]!.chunkId;
    const answer = `\u{1F69A} Returns must reach the depot within 14 days [guide#${chunkId}][guide#${chunkId}]. Labels are free.`;
    return JSON.stringify(
      createInspectionBundle(store, 'kb', [
        { id: 'live', title: 'Live', answer, citations: [{ sentenceIndex: 1, docId: 'guide', chunkId }] },
      ]),
    );
  })();

  type Mutable = {
    documents: { versions: { chunks: { text: string; startOffset: number; endOffset: number }[] }[] }[];
    scenarios: {
      report: {
        sentences: {
          startOffset: number;
          citations: { matchStart: number | null; matchEnd: number | null; ref: { startOffset?: number; endOffset?: number } }[];
        }[];
      };
    }[];
  };
  async function parseMutated(mutate: (bundle: Mutable) => void) {
    const bundle = JSON.parse(await live) as Mutable;
    mutate(bundle);
    const result = parseBundle(JSON.stringify(bundle));
    return result.ok ? 'ok' : result.error;
  }
  const sentences = (b: Mutable) => b.scenarios[0]!.report.sentences;
  const chunk = (b: Mutable) => b.documents[0]!.versions[0]!.chunks[0]!;

  test('accepts matchStart === 0 and structured references without inline offsets', async () => {
    const bundle = JSON.parse(await live) as InspectionBundle;
    const [first, second] = bundle.scenarios[0]!.report.sentences;
    expect(first!.citations.map((c) => c.matchStart)).toEqual([0, 0]);
    expect(second!.citations[0]!.ref).not.toHaveProperty('startOffset');
    expect(await parseMutated(() => {})).toBe('ok');
  });

  test('rejects unpaired, inverted, overlapping, or out-of-sentence inline markers', async () => {
    expect(await parseMutated((b) => delete sentences(b)[0]!.citations[0]!.ref.endOffset)).toMatch(/both marker offsets/);
    expect(
      await parseMutated((b) => {
        const ref = sentences(b)[0]!.citations[1]!.ref;
        [ref.startOffset, ref.endOffset] = [ref.endOffset, ref.startOffset];
      }),
    ).toMatch(/marker offsets are invalid, inverted/);
    expect(await parseMutated((b) => (sentences(b)[0]!.citations[1]!.ref.startOffset = 50))).toMatch(/overlapping inline markers/);
    expect(await parseMutated((b) => (sentences(b)[0]!.citations[0]!.ref.endOffset = 80))).toMatch(/outside its sentence/);
  });

  test('rejects boundaries that split a surrogate pair', async () => {
    expect(await parseMutated((b) => (sentences(b)[0]!.startOffset = 1))).toMatch(/split a character/);
    expect(await parseMutated((b) => (sentences(b)[1]!.citations[0]!.matchStart = 46))).toMatch(/split a character/);
  });

  test('bounds match offsets by the resolved chunk', async () => {
    const outside = await parseMutated((b) => (sentences(b)[1]!.citations[0]!.matchEnd = chunk(b).text.length + 5));
    expect(outside).toMatch(/outside its chunk/);
    const inverted = await parseMutated((b) => Object.assign(sentences(b)[1]!.citations[0]!, { matchStart: 10, matchEnd: 5 }));
    expect(inverted).toMatch(/invalid match offsets/);
    expect(await parseMutated((b) => (sentences(b)[1]!.citations[0]!.matchStart = -1))).toMatch(/invalid match offsets/);
  });

  test('requires chunk text to equal its slice of the version text', async () => {
    expect(await parseMutated((b) => (chunk(b).text = 'Something else'))).toMatch(/does not match its offsets/);
    expect(await parseMutated((b) => (chunk(b).endOffset = 500))).toMatch(/outside the version text/);
  });
});
