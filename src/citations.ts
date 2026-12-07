import type { AnswerSentence, CitationRef, InlineCitationRef } from './types.js';

const id = '[a-zA-Z0-9_][a-zA-Z0-9_.:-]*';
const inlinePattern = String.raw`\[(${id})#(${id})(?:[ \t]+"((?:\\["\\]|[^"\\\r\n])*)")?[ \t]*\]`;
const boundary = String.raw`\r\n|[\n\r]|[.!?]+["'”’)\]]*(?=\s|\[|$)`;
const abbreviation = /(?:\b(?:Dr|Mr|Mrs|Ms|Prof|No|e\.g|i\.e|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Oct|Nov|Dec)|\b(?:[A-Z]\.)[A-Z])\.$/u;

export interface ParsedAnswer {
  readonly sentences: readonly AnswerSentence[];
  readonly citations: readonly (CitationRef | InlineCitationRef)[];
}

export function parseAnswer(answer: string, structured: readonly CitationRef[] = []): ParsedAnswer {
  const tokens = new RegExp(`${inlinePattern}|${boundary}`, 'gu');
  const sentences: AnswerSentence[] = [];
  const citations: (CitationRef | InlineCitationRef)[] = [];
  let from = 0;
  let pendingEnd: number | undefined;

  function append(to: number) {
    const raw = answer.slice(from, to);
    const text = raw.trim();
    if (text) {
      const startOffset = from + raw.length - raw.trimStart().length;
      sentences.push({ sentenceIndex: sentences.length, text, startOffset, endOffset: startOffset + text.length });
    }
    from = to;
    pendingEnd = undefined;
  }

  for (const token of answer.matchAll(tokens)) {
    const [raw, docId, chunkId, quote] = token;
    const offset = token.index;
    const end = offset + raw.length;

    if (pendingEnd !== undefined && answer.slice(pendingEnd, offset).trim()) append(pendingEnd);
    if (docId !== undefined && chunkId !== undefined) {
      citations.push({
        sentenceIndex: sentences.length,
        docId,
        chunkId,
        ...(quote === undefined ? {} : { quotedText: quote.replace(/\\(["\\])/gu, '$1') }),
        startOffset: offset,
        endOffset: end,
      });
      if (pendingEnd !== undefined) pendingEnd = end;
    } else if (raw.startsWith('\n') || raw.startsWith('\r')) {
      append(offset);
      from = end;
    } else if (raw !== '.' || !abbreviation.test(answer.slice(Math.max(from, end - 12), end))) {
      pendingEnd = end;
    }
  }
  if (pendingEnd !== undefined) append(pendingEnd);
  append(answer.length);

  for (const ref of structured) {
    if (!Number.isSafeInteger(ref.sentenceIndex) || ref.sentenceIndex < 0 || ref.sentenceIndex >= sentences.length) {
      throw new RangeError(`Citation sentence index ${ref.sentenceIndex} is out of range`);
    }
    if (ref.version !== undefined && (!Number.isSafeInteger(ref.version) || ref.version < 1)) {
      throw new RangeError('Citation version must be a positive integer');
    }
    if (typeof ref.docId !== 'string' || !ref.docId.trim() ||
        typeof ref.chunkId !== 'string' || !ref.chunkId.trim() ||
        (ref.quotedText !== undefined && typeof ref.quotedText !== 'string')) {
      throw new TypeError('A structured citation requires document and chunk IDs and an optional text quote');
    }
    const { sentenceIndex, docId, chunkId, quotedText, version } = ref;
    citations.push({
      sentenceIndex,
      docId,
      chunkId,
      ...(quotedText === undefined ? {} : { quotedText }),
      ...(version === undefined ? {} : { version }),
    });
  }
  return { sentences, citations };
}
