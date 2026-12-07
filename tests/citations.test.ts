import { describe, expect, test } from 'vitest';
import { parseAnswer } from '../src/index.js';

describe('answer citations and sentence ranges', () => {
  test('preserves UTF-16 ranges and splits past decimals, abbreviation, and CRLF', () => {
    const answer = '  \u{1F4E6} Dr. Reed states the fee is 2.50.\r\nNext line.';
    const { sentences } = parseAnswer(answer);
    expect(sentences.map((sentence) => sentence.text)).toEqual([
      '\u{1F4E6} Dr. Reed states the fee is 2.50.', 'Next line.',
    ]);
    for (const sentence of sentences) {
      expect(answer.slice(sentence.startOffset, sentence.endOffset)).toBe(sentence.text);
    }
  });

  test('assigns citations before punctuation and after punctuation on the same line', () => {
    const answer = 'First claim [policy#v1-1]. [notes#v3-1 "One. Two?"] Second claim [policy#v1-2].';
    const { citations, sentences } = parseAnswer(answer);
    expect(citations.map((ref) => ref.sentenceIndex)).toEqual([0, 0, 1]);
    expect(sentences.map((sentence) => sentence.text)).toEqual([
      'First claim [policy#v1-1]. [notes#v3-1 "One. Two?"]',
      'Second claim [policy#v1-2].',
    ]);
    expect(citations[1]?.quotedText).toBe('One. Two?');
  });

  test('preserves marker ranges and reads escaped quotes, brackets, and backslashes', () => {
    const marker = '[policy#v2-1 "The label says \\"Ready]\\" in the A\\\\B lane."]';
    const answer = 'The parcel label is ready. ' + marker;
    const { citations } = parseAnswer(answer);
    expect(citations).toEqual([
      { sentenceIndex: 0, docId: 'policy', chunkId: 'v2-1', quotedText: 'The label says "Ready]" in the A\\B lane.',
        startOffset: 27, endOffset: answer.length },
    ]);
    expect(answer.slice(27)).toBe(marker);
  });

  test('supports both citation forms in one answer in a stable order', () => {
    const structured = { sentenceIndex: 0, docId: 'other', chunkId: 'v1-1', version: 1 };
    const { citations } = parseAnswer('Check the fee [policy#v2-1].', [structured]);
    expect(citations).toHaveLength(2);
    expect(citations[1]).toEqual(structured);
  });

  test('leaves text that does not follow marker syntax in the answer', () => {
    const answer = 'See [the policy](policy.md) for the process.';
    expect(parseAnswer(answer)).toMatchObject({ citations: [], sentences: [{ text: answer }] });
  });

  test.each([-1, 1, 0.5])('rejects structured sentence index %s', (sentenceIndex) => {
    expect(() => parseAnswer('One sentence.', [{ sentenceIndex, docId: 'policy', chunkId: 'v1-1' }])).toThrow(RangeError);
  });

  test('rejects versions that do not identify a possible stored version', () => {
    expect(() => parseAnswer('One sentence.', [{ sentenceIndex: 0, docId: 'policy', chunkId: 'v1-1', version: 0 }]))
      .toThrow('Citation version must be a positive integer');
  });
});
