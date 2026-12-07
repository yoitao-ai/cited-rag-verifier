import { createHash } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { chunkDocument, InMemoryKnowledgeStore, ParserRegistry } from '../src/index.js';
import type { ParsedSection } from '../src/index.js';

const input = (content: string) => ({ docId: 'policy', filename: 'policy.md', content });

describe('chunking', () => {
  test('joins adjacent paragraphs in the same section and preserves source offsets', () => {
    const sections = [
      { sectionPath: ['Shipping'], text: ' Standard dispatch.\r\nNext line. ' },
      { sectionPath: ['Shipping'], text: 'Cutoff at noon.' },
      { sectionPath: ['Claims'], text: 'Keep the label.' },
    ];
    const result = chunkDocument('guide', 3, sections);
    expect(result.text).toBe('Standard dispatch.\nNext line.\n\nCutoff at noon.\n\nKeep the label.');
    expect(result.chunks.map((chunk) => [chunk.chunkId, chunk.sectionPath])).toEqual([
      ['v3-1', ['Shipping']], ['v3-2', ['Claims']],
    ]);
    for (const chunk of result.chunks) {
      expect(result.text.slice(chunk.startOffset, chunk.endOffset)).toBe(chunk.text);
      expect(chunk.sha256).toBe(createHash('sha256').update(chunk.text, 'utf8').digest('hex'));
    }
  });

  test('splits long text without cutting a UTF-16 surrogate pair', () => {
    const text = 'a\u{1F4E6}bcd\u{1F4E6}ef';
    const { chunks } = chunkDocument('guide', 1, [{ sectionPath: [], text }], 2);
    expect(chunks.map((chunk) => chunk.text)).toEqual(['a', '\u{1F4E6}', 'bc', 'd', '\u{1F4E6}', 'ef']);
    expect(chunks.map((chunk) => chunk.text).join('')).toBe(text);
    expect(chunks.map((chunk) => chunk.endOffset)).toEqual([1, 3, 5, 6, 8, 10]);
  });

  test('separates different section sequences even when their labels share punctuation', () => {
    const { chunks } = chunkDocument('guide', 1, [
      { text: 'one', sectionPath: ['Delivery / Claims'] },
      { text: 'two', sectionPath: ['Delivery', 'Claims'] },
    ]);
    expect(chunks).toHaveLength(2);
  });

  test('prefers a nearby whitespace split and preserves the complete text', () => {
    const { chunks } = chunkDocument('guide', 1, [{ text: 'abcd efghi jklmn', sectionPath: [] }], 8);
    expect(chunks.map((chunk) => chunk.text)).toEqual(['abcd ', 'efghi ', 'jklmn']);
  });

  test('skips empty sections and is deterministic across repeated inputs', () => {
    const sections = [{ sectionPath: ['Ignored'], text: ' \n ' }, { sectionPath: [], text: 'Keep this.' }];
    const result = chunkDocument('guide', 1, sections);
    expect(result).toEqual(chunkDocument('guide', 1, sections));
    expect(result.chunks[0]?.startOffset).toBe(0);
    expect(chunkDocument('guide', 1, []).chunks).toEqual([]);
  });

  test.each([1, 2.5, Infinity])('rejects invalid chunk size %s', (size) => {
    expect(() => chunkDocument('guide', 1, [], size)).toThrow(RangeError);
  });
});

describe('knowledge store', () => {
  test('isolates overlapping document and chunk IDs across knowledge bases', async () => {
    const store = new InMemoryKnowledgeStore();
    const a = await store.ingestDocument('alpha', input('Dispatch before noon.'));
    const b = await store.ingestDocument('beta', input('Dispatch before sunset.'));
    const id = a.chunks[0]!.chunkId;
    expect(id).toBe(b.chunks[0]!.chunkId);
    expect(store.lookupChunk('alpha', 'policy', id)).toMatchObject({ state: 'active', chunk: { text: 'Dispatch before noon.' } });
    expect(store.lookupChunk('beta', 'policy', id)).toMatchObject({ state: 'active', chunk: { text: 'Dispatch before sunset.' } });
    expect(store.lookupChunk('other', 'policy', id)).toEqual({ state: 'missing' });
  });

  test('supersedes the previous version and addresses old chunks by their own IDs', async () => {
    const store = new InMemoryKnowledgeStore();
    const first = await store.ingestDocument('alpha', input('First revision.'));
    const second = await store.ingestDocument('alpha', input('Second revision.'));
    expect(second.version).toBe(2);
    expect(second.chunks[0]?.chunkId).not.toBe(first.chunks[0]?.chunkId);
    expect(store.lookupChunk('alpha', 'policy', first.chunks[0]!.chunkId)).toMatchObject({ state: 'superseded' });
    expect(store.lookupChunk('alpha', 'policy', second.chunks[0]!.chunkId, 1)).toEqual({ state: 'missing' });
    expect(store.listDocuments('alpha')[0]?.versions.map(({ state }) => state)).toEqual(['superseded', 'active']);
  });

  test('withdraws both active and historical versions immediately in the named base', async () => {
    const store = new InMemoryKnowledgeStore();
    const first = await store.ingestDocument('alpha', input('First revision.'));
    const second = await store.ingestDocument('alpha', input('Second revision.'));
    await store.ingestDocument('beta', input('Unrelated revision.'));
    expect(store.withdrawDocument('alpha', 'policy', 'Policy retired.')).toBe(true);
    for (const version of [first, second]) {
      expect(store.lookupChunk('alpha', 'policy', version.chunks[0]!.chunkId)).toMatchObject({ state: 'withdrawn' });
    }
    expect(store.lookupChunk('beta', 'policy', 'v1-1')).toMatchObject({ state: 'active' });
    expect(store.withdrawDocument('alpha', 'policy', 'Different reason.')).toBe(false);
    expect(store.listDocuments('alpha')[0]?.withdrawalReason).toBe('Policy retired.');
    await expect(store.ingestDocument('alpha', input('Reopened version.'))).rejects.toThrow('Withdrawn documents');
  });

  test('does not mutate the store on a failed parse', async () => {
    const store = new InMemoryKnowledgeStore();
    await store.ingestDocument('alpha', input('Initial version.'));
    await expect(store.ingestDocument('alpha', { ...input('"unclosed'), filename: 'policy.csv' })).rejects.toThrow();
    const record = store.listDocuments('alpha')[0]!;
    expect(record.latestVersion).toBe(1);
    expect(record.versions[0]?.state).toBe('active');
  });

  test('assigns distinct versions to overlapping parser completions', async () => {
    const store = new InMemoryKnowledgeStore();
    const versions = await Promise.all([
      store.ingestDocument('alpha', input('First.')),
      store.ingestDocument('alpha', input('Second.')),
    ]);
    expect(versions.map(({ version }) => version)).toEqual([1, 2]);
    expect(store.listDocuments('alpha')[0]?.versions.map(({ text, state }) => [text, state]))
      .toEqual([['First.', 'superseded'], ['Second.', 'active']]);
  });

  test('keeps a pending parse from reversing a withdrawal', async () => {
    let finish!: (sections: ParsedSection[]) => void;
    const pending = new Promise<ParsedSection[]>((resolve) => { finish = resolve; });
    const parsers = new ParserRegistry().register({ extensions: ['pdf'], parse: () => pending });
    const store = new InMemoryKnowledgeStore({ parsers });
    await store.ingestDocument('alpha', input('First revision.'));
    const ingestion = store.ingestDocument('alpha', { ...input('Another revision.'), filename: 'policy.pdf' });
    expect(store.withdrawDocument('alpha', 'policy', 'Replaced.')).toBe(true);
    finish([{ text: 'Parsed later.', sectionPath: [] }]);
    await expect(ingestion).rejects.toThrow('Withdrawn documents');
    expect(store.listDocuments('alpha')[0]?.latestVersion).toBe(1);
  });

  test('returns detached snapshots of store data', async () => {
    const store = new InMemoryKnowledgeStore();
    const version = await store.ingestDocument('alpha', input('First revision.'));
    const chunk = version.chunks[0]!;
    Object.assign(chunk, { text: 'Changed externally.' });
    const lookup = store.lookupChunk('alpha', 'policy', chunk.chunkId);
    if (lookup.state === 'missing') throw new Error('Expected a stored chunk');
    expect(lookup.chunk.text).toBe('First revision.');
    Object.assign(lookup.chunk, { text: 'Changed again.' });
    expect(store.listDocuments('alpha')[0]?.versions[0]?.chunks[0]?.text).toBe('First revision.');
  });
});
