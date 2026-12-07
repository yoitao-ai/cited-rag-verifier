import { describe, expect, test } from 'vitest';
import { InMemoryKnowledgeStore, verifyAnswer, verifyCitation } from '../src/index.js';

const kb = 'dispatch';
const doc = { docId: 'shipping', filename: 'policy.txt' };
const ref = { sentenceIndex: 0, docId: doc.docId, chunkId: 'v1-1' };

async function withText(content: string) {
  const store = new InMemoryKnowledgeStore();
  await store.ingestDocument(kb, { ...doc, content });
  return store;
}

describe('citation verification', () => {
  test('uses the supplied quote and highlights the first original occurrence', async () => {
    const passage = 'Dispatch within 24 hours';
    const source = `\u{1F4E6} Policy: ${passage}. ${passage}.`;
    const report = verifyAnswer(await withText(source), kb, 'Here is an excerpt.', [{ ...ref, quotedText: passage }]);
    const citation = report.sentences[0]?.citations[0]!;
    expect(citation).toMatchObject({
      status: 'verified', overlapRatio: 1, matchStart: source.indexOf(passage),
      matchEnd: source.indexOf(passage) + passage.length, sourceVersion: 1,
    });
    expect(source.slice(citation.matchStart!, citation.matchEnd!)).toBe(passage);
  });

  test('normalizes source whitespace, punctuation, apostrophes, and composed characters without losing offsets', async () => {
    const source = 'Rule: Reed’s,  must\n file a cafe\u0301 claim.';
    const citation = verifyCitation(await withText(source), kb, { ...ref, quotedText: "Reed's must file a café claim" }, '');
    expect(citation.status).toBe('verified');
    expect(source.slice(citation.matchStart!, citation.matchEnd!)).toBe('Reed’s,  must\n file a cafe\u0301 claim');
  });

  test('uses unmarked sentence text when the reference omits a quote', async () => {
    const source = 'Standard parcels must leave the depot by noon.';
    const report = verifyAnswer(await withText(source), kb, 'Standard parcels must leave the depot by noon [shipping#v1-1].');
    expect(report).toMatchObject({
      verifiedCount: 1, issueCount: 0, unsourcedClaimCount: 0, pass: true,
    });
  });

  test.each([
    ['dispatch.csv', 'Service,Dispatch\nExpress,6 hours', 'Express 6 hours', 'Express | 6 hours'],
    ['dispatch.md', 'Run `npm ci` before the build.', 'Run npm ci before the build', 'Run `npm ci` before the build'],
    ['dispatch.md', '| Express | 6 hours |', 'Express 6 hours', 'Express | 6 hours'],
  ])('verifies a natural quote from %s', async (filename, content, quote, matchedText) => {
    const store = new InMemoryKnowledgeStore();
    const version = await store.ingestDocument(kb, { ...doc, filename, content });
    const citation = verifyCitation(store, kb, { ...ref, quotedText: quote }, quote);
    expect(citation).toMatchObject({ status: 'verified', overlapRatio: 1 });
    expect(version.chunks[0]?.text.slice(citation.matchStart!, citation.matchEnd!)).toBe(matchedText);
  });

  test('verifies a short quote that covers the full sentence', async () => {
    const report = verifyAnswer(await withText('No refunds.'), kb, 'No refunds [shipping#v1-1 "No refunds"].');
    expect(report).toMatchObject({ verifiedCount: 1, unsourcedClaimCount: 0, pass: true });
  });

  test('checks only the requested chunk and matches complete words', async () => {
    const store = new InMemoryKnowledgeStore();
    const entry = await store.ingestDocument(kb, { docId: 'shipping', filename: 'policy.md', content: '# Morning\nPrepayment applies.\n# Afternoon\nPayment applies.' });
    const first = entry.chunks[0]!;
    const citation = verifyCitation(store, kb, { ...ref, chunkId: first.chunkId, quotedText: 'Payment applies' }, '');
    expect(citation).toMatchObject({ status: 'mismatch', overlapRatio: 0.5, matchStart: null, matchEnd: null });
  });

  test('returns the longest contiguous partial span and its exact ratio', async () => {
    const source = 'Dispatch within 24 hours for standard parcels.';
    const { matchStart, matchEnd, status, overlapRatio } = verifyCitation(
      await withText(source), kb, { ...ref, quotedText: 'Dispatch within 12 hours for standard parcels' }, '',
    );
    expect(status).toBe('partial_match');
    expect(overlapRatio).toBe(4 / 7);
    expect(source.slice(matchStart!, matchEnd!)).toBe('hours for standard parcels');
  });

  test('reports a mismatch for scattered common words below threshold', async () => {
    const citation = verifyCitation(await withText('A small depot accepts parcels.'), kb, { ...ref, quotedText: 'A depot refunds missing parcels' }, '');
    expect(citation).toMatchObject({ status: 'mismatch', overlapRatio: 1 / 5, matchStart: null, matchEnd: null });
  });

  test.each([
    ['Fee is $80.', 'Fee is $180'],
    ['Rate is 5%.', 'Rate is 5'],
    ['Balance is −10.', 'Balance is 10'],
    ['Fee is 2.50.', 'Fee is 250'],
    ['Fee is 2.50.', 'Fee is 2,50'],
    ['Fee is 2 .50.', 'Fee is 2.50'],
    ['Use 99/100.', 'Use 99100'],
    ['The stock is non-refundable.', 'The stock is nonrefundable'],
  ])('does not accept a value or word changed in %s', async (source, quotedText) => {
    const citation = verifyCitation(await withText(source), kb, { ...ref, quotedText }, '');
    expect(citation.status).not.toBe('verified');
  });

  test('normalizes typographic minus and spacing around a currency symbol', async () => {
    const citation = verifyCitation(await withText('Account balance: −£ 10.'), kb, { ...ref, quotedText: 'Account balance -£10' }, '');
    expect(citation.status).toBe('verified');
  });

  test.each(['', ' ... '])('does not verify an empty normalized quote %s', async (quotedText) => {
    expect(verifyCitation(await withText('First.'), kb, { ...ref, quotedText }, 'First.'))
      .toMatchObject({ status: 'mismatch', overlapRatio: 0, matchStart: null, matchEnd: null });
  });

  test('does not resolve a source that is in a different base or has the wrong version', async () => {
    const store = await withText('Dispatch by noon.');
    for (const result of [
      verifyCitation(store, 'different', ref, 'Dispatch by noon.'),
      verifyCitation(store, kb, { ...ref, version: 2 }, 'Dispatch by noon.'),
      verifyCitation(store, kb, { ...ref, chunkId: 'v1-99' }, 'Dispatch by noon.'),
    ]) {
      expect(result).toMatchObject({
        status: 'missing_source', sourceVersion: null, overlapRatio: 0, matchStart: null, matchEnd: null,
      });
    }
  });

  test('superseded and withdrawn states override a perfect historical text match', async () => {
    const store = await withText('Dispatch within 48 hours.');
    const before = verifyCitation(store, kb, ref, 'Dispatch within 48 hours.');
    expect(before.status).toBe('verified');
    await store.ingestDocument(kb, { ...doc, content: 'Dispatch within 24 hours.' });
    const old = verifyCitation(store, kb, ref, 'Dispatch within 48 hours.');
    expect(old).toMatchObject({ status: 'superseded_version', sourceVersion: 1, overlapRatio: 1, matchStart: 0 });
    store.withdrawDocument(kb, doc.docId, 'Service closed.');
    expect(verifyCitation(store, kb, ref, 'Dispatch within 48 hours.'))
      .toMatchObject({ status: 'withdrawn_source', sourceVersion: 1, overlapRatio: 1, matchStart: 0 });
  });
});

describe('unsourced claims and report metrics', () => {
  test.each([
    ['Parcels ship within 2 hours', 'hours'],
    ['Refunds are guaranteed in 90 days', 'the'],
    ['Standard parcels must leave within 12 hours', 'Standard parcels must leave the depot within 24 hours'],
    ['Standard parcels must leave within 24 hours', '24 hours'],
    ['Standard parcels must leave within 24 hours', 'Standard parcels must leave the depot'],
  ])('flags %s when the quoted text is %s', async (claim, quotedText) => {
    const store = await withText('Standard parcels must leave the depot within 24 hours. The old SLA was 12 hours.');
    const report = verifyAnswer(store, kb, `${claim} [shipping#v1-1 "${quotedText}"].`);
    expect(report).toMatchObject({
      sentences: [{
        citations: [{ status: 'partial_match', overlapRatio: 1 }],
        unsourcedClaim: { reasons: expect.arrayContaining(['number', 'duration']) },
      }],
      verifiedCount: 0, issueCount: 1, unsourcedClaimCount: 1, pass: false,
    });
  });

  test.each([
    ['The fee is 10', 'The fee is $10'],
    ['The rate is 5', 'The rate is 5%'],
    ['The balance is 10', 'The balance is ±10'],
    ['The policy begins on 2027-01-11', 'The policy begins on 2027-01-10'],
  ])('flags a numeric disagreement between %s and %s', async (claim, quote) => {
    const report = verifyAnswer(await withText(`${quote}.`), kb, `${claim} [shipping#v1-1 "${quote}"].`);
    expect(report).toMatchObject({
      sentences: [{
        citations: [{ status: 'partial_match' }],
        unsourcedClaim: { reasons: expect.arrayContaining(['number']) },
      }],
      issueCount: 1, unsourcedClaimCount: 1, pass: false,
    });
  });

  test('verifies a quote that matches the claim value with normalized currency spacing', async () => {
    const store = await withText('The minimum fee is $ 10.');
    const report = verifyAnswer(store, kb, 'The fee is $10 [shipping#v1-1 "minimum fee is $10"].');
    expect(report).toMatchObject({ verifiedCount: 1, issueCount: 0, unsourcedClaimCount: 0, pass: true });
  });

  test('records explicit trigger categories in a stable order', () => {
    const answer = 'The SLA guarantees coverage of 98% for $20 starting 2027-01-10. Claims must be filed within two business days.';
    const report = verifyAnswer(new InMemoryKnowledgeStore(), kb, answer);
    expect(report.sentences.map(({ unsourcedClaim }) => unsourcedClaim?.reasons)).toEqual([
      ['number', 'currency', 'percentage', 'date', 'sla'],
      ['duration', 'mandatory_policy'],
    ]);
    expect(report).toMatchObject({ verifiedCount: 0, issueCount: 0, unsourcedClaimCount: 2, pass: false });
  });

  test('flags claims with a partial or missing citation as unsourced', async () => {
    const report = verifyAnswer(
      await withText('Standard parcels must leave in 24 hours.'),
      kb,
      'Standard parcels must leave in 36 hours [shipping#v1-1]. Claims cost $10 [missing#v1-1].',
    );
    expect(report.sentences.map(({ citations }) => citations[0]?.status)).toEqual(['partial_match', 'missing_source']);
    expect(report).toMatchObject({ verifiedCount: 0, issueCount: 2, unsourcedClaimCount: 2, pass: false });
  });

  test('counts an invalid extra citation as an issue even alongside a verified citation', async () => {
    const report = verifyAnswer(
      await withText('The fee is $10.'), kb, 'The fee is $10 [shipping#v1-1] [missing#v1-1].',
    );
    expect(report).toMatchObject({ verifiedCount: 1, issueCount: 1, unsourcedClaimCount: 0, pass: false });
  });

  test('ignores questions, acknowledgments, and digits in inline citation identifiers', async () => {
    const report = verifyAnswer(await withText('The fee is $40.'), kb, 'Thanks. Is the fee $40? [shipping#v1-1 "The fee is $40"]');
    expect(report).toMatchObject({ verifiedCount: 1, issueCount: 0, unsourcedClaimCount: 0, pass: true });
    const markerReport = verifyAnswer(new InMemoryKnowledgeStore(), kb, 'See details [policy2027#v1-49 "14 days"].');
    expect(markerReport).toMatchObject({ issueCount: 1, unsourcedClaimCount: 0, pass: false });
  });

  test('reports an empty answer without issues', () => {
    expect(verifyAnswer(new InMemoryKnowledgeStore(), kb, '   ')).toMatchObject({
      sentences: [], verifiedCount: 0, issueCount: 0, unsourcedClaimCount: 0, pass: true,
    });
  });
});
