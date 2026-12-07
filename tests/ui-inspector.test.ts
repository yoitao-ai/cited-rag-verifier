import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { createInspectionBundle, InMemoryKnowledgeStore } from '../src/index.js';
import type { InspectionBundle, InspectionScenario, VerifiedCitation } from '../src/index.js';
import {
  createBundleLoader,
  formatPercent,
  parseBundle,
  resolveCitation,
  segmentAnswer,
  sourceSegments,
  statusMeta,
  triggerLabel,
} from '../ui/render.mjs';
import type { AnswerSegment } from '../ui/render.mjs';
import { createInspectorServer, resolveRequestPath } from '../ui/serve.mjs';

const exampleText = await readFile(new URL('../examples/output/inspection-bundle.json', import.meta.url), 'utf8');
const example = JSON.parse(exampleText) as InspectionBundle;
const loneSurrogate = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u;

function flatten(segments: readonly AnswerSegment[]) {
  return segments
    .map((segment) => (segment.kind === 'gap' ? segment.text : segment.parts.map((part) => part.text).join('')))
    .join('');
}

function scenario(bundle: InspectionBundle, id: string): InspectionScenario {
  const found = bundle.scenarios.find((entry) => entry.id === id);
  if (!found) throw new Error(`Missing scenario ${id}`);
  return found;
}

function firstCitation(entry: InspectionScenario, sentence = 0): VerifiedCitation {
  const citation = entry.report.sentences[sentence]?.citations[0];
  if (!citation) throw new Error('Missing citation');
  return citation;
}

describe('bundle parsing', () => {
  test('accepts the generated example bundle', () => {
    const result = parseBundle(exampleText);
    expect(result.ok).toBe(true);
  });

  test('reports malformed JSON and unsupported schema versions inline', () => {
    const malformed = parseBundle('{"schemaVersion": 1,');
    expect(malformed.ok).toBe(false);
    if (!malformed.ok) expect(malformed.error).toMatch(/^Malformed JSON/);

    const future = parseBundle(JSON.stringify({ ...example, schemaVersion: 2 }));
    expect(future).toEqual({ ok: false, error: 'Unsupported schemaVersion 2; expected 1.' });

    const broken: { scenarios: { report: { sentences: { endOffset: number }[] } }[] } = JSON.parse(exampleText);
    broken.scenarios[0]!.report.sentences[0]!.endOffset = 10_000;
    const outOfRange = parseBundle(JSON.stringify(broken));
    expect(outOfRange.ok).toBe(false);
  });
});

describe('answer reconstruction', () => {
  test('rebuilds every example answer verbatim and isolates inline markers', () => {
    for (const entry of example.scenarios) {
      const segments = segmentAnswer(entry.answer, entry.report.sentences);
      expect(flatten(segments)).toBe(entry.answer);
      for (const segment of segments) {
        if (segment.kind !== 'sentence') continue;
        const sentence = entry.report.sentences.find((s) => s.sentenceIndex === segment.sentenceIndex)!;
        expect(segment.parts.map((part) => part.text).join('')).toBe(sentence.text);
        for (const part of segment.parts) {
          if (part.kind !== 'marker') continue;
          const ref = sentence.citations[part.citationIndex]!.ref as { startOffset: number; endOffset: number };
          expect(part.text).toBe(entry.answer.slice(ref.startOffset, ref.endOffset));
          expect(part.text.startsWith('[')).toBe(true);
        }
      }
    }
  });

  test('preserves whitespace gaps, surrogate pairs, and angle brackets from a live report', async () => {
    const store = new InMemoryKnowledgeStore();
    const { chunks } = await store.ingestDocument('kb', {
      docId: 'guide',
      filename: 'guide.txt',
      content: 'Returns must reach the depot within 14 days.',
    });
    const chunkId = chunks[0]!.chunkId;
    const answer = `  \u{1F69A} Returns must reach the depot within 14 days [guide#${chunkId}].\n\n\tUse <b>bold</b> labels.\n`;
    const bundle = createInspectionBundle(store, 'kb', [
      { id: 'ws', title: 'Whitespace', answer, citations: [{ sentenceIndex: 1, docId: 'guide', chunkId: 'v9-9' }] },
    ]);
    const entry = scenario(bundle, 'ws');
    const segments = segmentAnswer(entry.answer, entry.report.sentences);

    expect(flatten(segments)).toBe(answer);
    expect(segments.filter((segment) => segment.kind === 'gap').map((segment) => segment.text)).toContain('\n\n\t');
    for (const segment of segments) {
      const texts = segment.kind === 'gap' ? [segment.text] : segment.parts.map((part) => part.text);
      for (const text of texts) expect(loneSurrogate.test(text)).toBe(false);
    }
    const second = segments.find((s) => s.kind === 'sentence' && s.sentenceIndex === 1);
    expect(second?.kind === 'sentence' && second.structuredCitationIndexes).toEqual([0]);
    expect(flatten([second!])).toContain('<b>bold</b>');
  });
});

describe('source resolution', () => {
  test('translates verified match offsets from chunk to document coordinates', () => {
    const citation = firstCitation(scenario(example, 'grounded'));
    const resolution = resolveCitation(example, citation);
    expect(resolution.kind).toBe('source');
    if (resolution.kind !== 'source') return;
    const { chunk, version, highlight } = resolution;
    expect(highlight).toEqual({ start: chunk.startOffset + 19, end: chunk.startOffset + 72 });
    expect(version.text.slice(highlight!.start, highlight!.end)).toBe(chunk.text.slice(19, 72));
    expect(resolution.matchLabel).toBe('Verified match');
    expect(resolution.historical).toBe(false);
  });

  test('labels superseded and withdrawn matches as historical', () => {
    const inactive = scenario(example, 'inactive-sources');
    const superseded = resolveCitation(example, firstCitation(inactive, 0));
    const withdrawn = resolveCitation(example, firstCitation(inactive, 1));
    expect(superseded.kind === 'source' && [superseded.version.version, superseded.document.latestVersion]).toEqual([1, 2]);
    expect(superseded.kind === 'source' && superseded.matchLabel).toBe('Historical match (superseded version)');
    expect(withdrawn.kind === 'source' && withdrawn.matchLabel).toBe('Historical match (withdrawn document)');
    expect(withdrawn.kind === 'source' && withdrawn.document.withdrawalReason).toBe('The pilot service has ended.');
  });

  test('returns the requested IDs for missing sources without a highlight', async () => {
    const store = new InMemoryKnowledgeStore();
    await store.ingestDocument('kb', { docId: 'guide', filename: 'guide.txt', content: 'Claims close after 14 days.' });
    const bundle = createInspectionBundle(store, 'kb', [
      { id: 'missing', title: 'Missing', answer: 'Claims close after 14 days [guide#v3-1].' },
    ]);
    const citation = firstCitation(scenario(bundle, 'missing'));
    expect(citation.status).toBe('missing_source');
    expect(resolveCitation(bundle, citation)).toMatchObject({
      kind: 'missing',
      requested: { docId: 'guide', chunkId: 'v3-1', version: null },
    });
  });

  test('never highlights a mismatch even when offsets are present', () => {
    const citation = { ...firstCitation(scenario(example, 'grounded')), status: 'mismatch' as const };
    const resolution = resolveCitation(example, citation);
    expect(resolution.kind === 'source' && resolution.highlight).toBeNull();
  });

  test('honors matchStart === 0 inside a chunk that starts mid-document', () => {
    const text = 'Intro \u{1F600} line.\n\n<b>Returns</b> & refunds close in 14 days.';
    const start = text.indexOf('<b>');
    const chunk = {
      chunkId: 'v1-2', docId: 'policy', version: 1, sectionPath: ['Returns'], text: text.slice(start),
      startOffset: start, endOffset: text.length, sha256: '0'.repeat(64),
    };
    const bundle: InspectionBundle = {
      schemaVersion: 1,
      kbId: 'kb',
      documents: [{
        kbId: 'kb', docId: 'policy', latestVersion: 1, withdrawalReason: null,
        versions: [{ version: 1, title: 'Policy', filename: 'policy.html', state: 'active', text, chunks: [chunk] }],
      }],
      scenarios: [],
    };
    const citation: VerifiedCitation = {
      ref: { sentenceIndex: 0, docId: 'policy', chunkId: 'v1-2' },
      status: 'verified', sourceVersion: 1, checkedText: '<b>Returns</b>', overlapRatio: 1, matchStart: 0, matchEnd: 14,
    };
    expect(parseBundle(JSON.stringify(bundle)).ok).toBe(true);

    const resolution = resolveCitation(bundle, citation);
    expect(resolution.kind === 'source' && resolution.highlight).toEqual({ start, end: start + 14 });
    const segments = sourceSegments(text, { start, end: text.length }, { start, end: start + 14 });
    expect(segments.map((s) => s.role)).toEqual(['plain', 'match', 'chunk']);
    expect(segments.map((s) => s.text).join('')).toBe(text);
    expect(segments[0]!.text).toBe('Intro \u{1F600} line.\n\n');
    expect(segments[1]!.text).toBe('<b>Returns</b>');
    for (const segment of segments) expect(loneSurrogate.test(segment.text)).toBe(false);
  });

  test('keeps literal angle brackets from parsed HTML as plain text', async () => {
    const store = new InMemoryKnowledgeStore();
    const revision = await store.ingestDocument('kb', {
      docId: 'tags',
      filename: 'tags.html',
      content: '<h1>Labels</h1><p>Wrap names in &lt;script&gt; tags &amp; quotes.</p>',
    });
    const chunk = revision.chunks[0]!;
    const segments = sourceSegments(revision.text, { start: chunk.startOffset, end: chunk.endOffset }, null);
    expect(segments.map((s) => s.text).join('')).toContain('<script>');
    expect(segments.every((s) => s.role !== 'match')).toBe(true);
  });

  test('UI modules never write markup through HTML sinks', async () => {
    for (const file of ['app.mjs', 'dom.mjs', 'source-view.mjs', 'render.mjs']) {
      const source = await readFile(new URL(`../ui/${file}`, import.meta.url), 'utf8');
      expect(source).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser/);
    }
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
          citations: { matchStart: number | null; matchEnd: number | null; ref: { startOffset?: number | undefined; endOffset?: number | undefined } }[];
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

describe('bundle loading order', () => {
  function deferred() {
    let resolve!: (text: string) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<string>((res, rej) => ((resolve = res), (reject = rej)));
    return { promise, resolve, reject };
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const tagged = (kbId: string) => JSON.stringify({ ...example, kbId });

  function harness() {
    const onBundle = vi.fn();
    const onInvalid = vi.fn();
    const onReadError = vi.fn();
    const load = createBundleLoader({ onBundle, onInvalid });
    return { load, onBundle, onInvalid, onReadError };
  }

  test('a delayed default response or error never replaces an imported file', async () => {
    for (const failDefault of [false, true]) {
      const { load, onBundle, onInvalid, onReadError } = harness();
      const slowDefault = deferred();
      void load('default', () => slowDefault.promise, onReadError);
      await load('custom.json', async () => tagged('custom'), onReadError);
      if (failDefault) slowDefault.reject(new Error('HTTP 500'));
      else slowDefault.resolve(tagged('default'));
      await settle();
      expect(onBundle).toHaveBeenCalledTimes(1);
      expect(onBundle.mock.calls[0]![1]).toBe('custom.json');
      expect(onReadError).not.toHaveBeenCalled();
      expect(onInvalid).not.toHaveBeenCalled();
    }
  });

  test('out-of-order file reads keep the most recent file', async () => {
    const { load, onBundle, onInvalid, onReadError } = harness();
    const first = deferred();
    const second = deferred();
    void load('first.json', () => first.promise, onReadError);
    void load('second.json', () => second.promise, onReadError);
    second.resolve(tagged('second'));
    await settle();
    first.resolve('{ not json');
    await settle();
    expect(onBundle.mock.calls.map(([bundle, label]) => [bundle.kbId, label])).toEqual([['second', 'second.json']]);
    expect(onInvalid).not.toHaveBeenCalled();
  });

  test('the latest request still reports its own errors', async () => {
    const { load, onBundle, onInvalid, onReadError } = harness();
    await load('broken.json', async () => '{', onReadError);
    expect(onInvalid.mock.calls[0]![0]).toMatch(/^Malformed JSON/);
    await load('unreadable.json', () => Promise.reject(new Error('denied')), onReadError);
    expect(onReadError).toHaveBeenCalledTimes(1);
    expect(onBundle).not.toHaveBeenCalled();
  });
});

describe('display labels', () => {
  test('formats statuses, triggers, and overlap', () => {
    expect(statusMeta('partial_match').label).toBe('Partial Match');
    expect(statusMeta('withdrawn_source').label).toBe('Withdrawn');
    expect(triggerLabel('mandatory_policy')).toBe('Mandatory policy');
    expect(triggerLabel('sla')).toBe('SLA');
    expect(formatPercent(0.7777777777777778)).toBe('77.8%');
    expect(formatPercent(1)).toBe('100%');
  });
});

// node:http sends the raw path, so traversal attempts reach the server unnormalized.
function get(port: number, path: string, method = 'GET') {
  return new Promise<{ status: number; type: string; location: string; body: string }>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method }, (res) => {
      let body = '';
      res.setEncoding('utf8').on('data', (data: string) => (body += data)).on('end', () =>
        resolve({
          status: res.statusCode ?? 0,
          type: String(res.headers['content-type'] ?? ''),
          location: String(res.headers.location ?? ''),
          body,
        }));
    });
    req.on('error', reject).end();
  });
}

async function listen(root?: string) {
  const server = createInspectorServer(root === undefined ? {} : { root });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return { port, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

describe('preview server', () => {
  let server: Awaited<ReturnType<typeof listen>>;
  let port = 0;

  beforeAll(async () => {
    server = await listen();
    port = server.port;
  });
  afterAll(() => server.close());

  test('serves the inspector page and the example bundle', async () => {
    const page = await get(port, '/ui/');
    expect(page.status).toBe(200);
    expect(page.type).toMatch(/^text\/html/);
    expect(page.body).toContain('Citation Inspector');

    const bundle = await get(port, '/examples/output/inspection-bundle.json');
    expect(bundle.status).toBe(200);
    expect(bundle.type).toMatch(/^application\/json/);
    expect(JSON.parse(bundle.body).schemaVersion).toBe(1);

    expect((await get(port, '/ui/app.mjs')).type).toMatch(/^text\/javascript/);
    expect((await get(port, '/ui/styles.css')).type).toMatch(/^text\/css/);
    expect(await get(port, '/')).toMatchObject({ status: 302, location: '/ui/' });
  });

  test('rejects traversal and paths outside the allowed folders', async () => {
    for (const path of [
      '/../package.json',
      '/ui/../package.json',
      '/ui/..%2f..%2fpackage.json',
      '/ui/%2e%2e/package.json',
      '/examples/output/..%2fverify-sop.ts',
      '/src/index.ts',
      '/package.json',
      '/ui/%00.html',
    ]) {
      const { status } = await get(port, path);
      expect([400, 403, 404], path).toContain(status);
    }
    expect((await get(port, '/ui/', 'POST')).status).toBe(405);
    expect(resolveRequestPath('/ui/..%2f..%2fpackage.json')).toEqual({ status: 403 });
  });

  test('rejects symlinks that escape an allowed folder or the root', async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'inspector-'));
    const outside = join(scratch, 'outside');
    await mkdir(outside);
    await writeFile(join(outside, 'secret.json'), '{"secret":true}');

    // Root A: a real ui/ holding a link that points outside; examples/output is itself a link outside.
    const rootA = join(scratch, 'a');
    await mkdir(join(rootA, 'ui'), { recursive: true });
    await mkdir(join(rootA, 'examples'));
    await writeFile(join(rootA, 'ui', 'index.html'), '<p>ok</p>');
    await symlink(join(outside, 'secret.json'), join(rootA, 'ui', 'leak.json'));
    await symlink(outside, join(rootA, 'examples', 'output'));
    // Root B: ui/ aliases the root itself, which would expose files outside ui/.
    const rootB = join(scratch, 'b');
    await mkdir(rootB);
    await writeFile(join(rootB, 'package.json'), '{"private":true}');
    await symlink(rootB, join(rootB, 'ui'));

    const a = await listen(rootA);
    const b = await listen(rootB);
    try {
      expect((await get(a.port, '/ui/index.html')).status).toBe(200);
      for (const [port, path] of [
        [a.port, '/ui/leak.json'],
        [a.port, '/examples/output/secret.json'],
        [b.port, '/ui/package.json'],
      ] as const) {
        const response = await get(port, path);
        expect([403, 404], path).toContain(response.status);
        expect(response.body).not.toContain('secret');
        expect(response.body).not.toContain('private');
      }
    } finally {
      await Promise.all([a.close(), b.close()]);
      await rm(scratch, { recursive: true, force: true });
    }
  });
});
