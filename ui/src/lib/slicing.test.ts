import { describe, expect, test } from 'vitest';
import {
  createInspectionBundle,
  example,
  firstCitation,
  InMemoryKnowledgeStore,
  loneSurrogate,
  scenario,
} from '../testing';
import type { InspectionBundle, VerifiedCitation } from '../types';
import { parseBundle } from './bundleValidation';
import { formatPercent, STATUS_META, triggerLabel } from './labels';
import { resolveCitation, segmentAnswer, sourceSegments, type AnswerSegment } from './slicing';

function flatten(segments: readonly AnswerSegment[]) {
  return segments
    .map((segment) => (segment.kind === 'gap' ? segment.text : segment.parts.map((part) => part.text).join('')))
    .join('');
}

describe('answer reconstruction', () => {
  test('rebuilds every example answer verbatim and isolates inline markers', () => {
    for (const entry of example.scenarios) {
      const segments = segmentAnswer(entry.answer, entry.report.sentences);
      expect(flatten(segments)).toBe(entry.answer);
      for (const segment of segments) {
        if (segment.kind !== 'sentence') continue;
        const sentence = entry.report.sentences[segment.position]!;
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
    const second = segments.find((s) => s.kind === 'sentence' && s.position === 1);
    expect(second?.kind === 'sentence' && second.structuredCitationIndexes).toEqual([0]);
    expect(flatten([second!])).toContain('<b>bold</b>');
  });
});

describe('source resolution', () => {
  test('translates verified match offsets from chunk to document coordinates', () => {
    const resolution = resolveCitation(example, firstCitation(scenario(example, 'grounded')));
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
});

describe('display labels', () => {
  test('formats statuses, triggers, and overlap', () => {
    expect(STATUS_META.partial_match.label).toBe('Partial Match');
    expect(STATUS_META.withdrawn_source.label).toBe('Withdrawn');
    expect(triggerLabel('mandatory_policy')).toBe('Mandatory policy');
    expect(triggerLabel('sla')).toBe('SLA');
    expect(triggerLabel('future_trigger')).toBe('future_trigger');
    expect(formatPercent(0.7777777777777778)).toBe('77.8%');
    expect(formatPercent(1)).toBe('100%');
  });
});
