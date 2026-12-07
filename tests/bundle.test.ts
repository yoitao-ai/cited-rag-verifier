import { expect, test } from 'vitest';
import { createInspectionBundle, InMemoryKnowledgeStore } from '../src/index.js';

test('exports complete normalized versions, scenario reports, and resolvable highlights as JSON', async () => {
  const store = new InMemoryKnowledgeStore();
  const ingest = (kbId: string, content: string) => store.ingestDocument(kbId, { docId: 'guide', filename: 'guide.md', content });
  await ingest('team', '# Guide\nFirst revision.');
  await ingest('team', '# Guide\nReturns must reach the depot within 14 days.');
  await ingest('other', '# Confidential\nSeparate test fixture.');

  const answer = ' Returns must reach the depot within 14 days. [guide#v2-1]';
  const input = [{ id: 'claims', title: 'Claim window', answer }];
  const bundle = createInspectionBundle(store, 'team', input);
  expect(bundle).toEqual(JSON.parse(JSON.stringify(bundle)));
  expect(bundle).toEqual(createInspectionBundle(store, 'team', input));
  expect(bundle.schemaVersion).toBe(1);
  expect(bundle.documents).toHaveLength(1);
  expect(bundle.documents[0]?.versions.map(({ state }) => state)).toEqual(['superseded', 'active']);
  expect(bundle.documents[0]?.versions[0]?.text).toBe('Guide\n\nFirst revision.');

  const scenario = bundle.scenarios[0]!;
  const sentence = scenario.report.sentences[0]!;
  const citation = sentence.citations[0]!;
  const version = bundle.documents.find((record) => record.docId === citation.ref.docId)?.versions
    .find((item) => item.version === citation.sourceVersion);
  const chunk = version?.chunks.find((item) => item.chunkId === citation.ref.chunkId)!;
  expect(scenario.report.pass).toBe(true);
  expect(scenario.answer.slice(sentence.startOffset, sentence.endOffset)).toBe(sentence.text);
  expect(version?.text.slice(chunk.startOffset, chunk.endOffset)).toBe(chunk.text);
  expect(version?.text.slice(chunk.startOffset + citation.matchStart!, chunk.startOffset + citation.matchEnd!))
    .toBe('Returns must reach the depot within 14 days');
});

test('keeps an exported snapshot stable while later bundles reflect withdrawal', async () => {
  const store = new InMemoryKnowledgeStore();
  await store.ingestDocument('team', { docId: 'guide', filename: 'guide.txt', content: 'Submit the label.' });
  const input = [{ id: 'labels', title: 'Labels', answer: 'Submit the label [guide#v1-1].' }];
  const first = createInspectionBundle(store, 'team', input);
  store.withdrawDocument('team', 'guide', 'Archived.');
  const second = createInspectionBundle(store, 'team', input);
  expect(first.scenarios[0]?.report.pass).toBe(true);
  expect(second.scenarios[0]?.report.sentences[0]?.citations[0]?.status).toBe('withdrawn_source');
  expect(second.documents[0]?.withdrawalReason).toBe('Archived.');
});

test('rejects duplicate scenario IDs so selection remains unambiguous', () => {
  const scenario = { id: 'same', title: 'A sample', answer: 'Thanks.' };
  expect(() => createInspectionBundle(new InMemoryKnowledgeStore(), 'team', [scenario, scenario])).toThrow(/unique/);
});
