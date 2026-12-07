import { parseAnswer } from './citations.js';
import type { InMemoryKnowledgeStore } from './store.js';
import type {
  CitationRef, ClaimTrigger, KnowledgeBaseId, SentenceAudit, VerificationReport, VerifiedCitation,
} from './types.js';

interface Word {
  readonly value: string;
  readonly isNumeric: boolean;
  readonly start: number;
  readonly end: number;
}

// Keep signs, units, decimal separators and word-internal punctuation that can change a claim.
const wordPattern = /(?<numeric>(?:[+\-−±][ \t]*)?(?:\p{Sc}[ \t]*)?\p{N}+(?:[.,:/‐‑-]\p{N}+)*(?:[ \t]*[%‰])?(?![\p{L}\p{M}\p{N}])|[\p{Sc}%‰])|[\p{L}\p{M}\p{N}]+(?:['’‐‑-][\p{L}\p{M}\p{N}]+)*|[+−±<>≤≥=/°]/gu;

function words(text: string): Word[] {
  return Array.from(text.matchAll(wordPattern), (match) => ({
    value: match[0].replace(/’/gu, "'").replace(/[−‐‑]/gu, '-').replace(/\s+/gu, '').normalize('NFC'),
    isNumeric: match.groups?.numeric !== undefined,
    start: match.index,
    end: match.index + match[0].length,
  }));
}

function quoteSupportsClaim(quote: Word[], claimText: string): boolean {
  const claim = words(claimText);
  const wordCount = quote.filter(({ value }) => /[\p{L}\p{N}]/u.test(value)).length;
  if (wordCount < 3) {
    return wordCount > 0 && quote.length === claim.length &&
      quote.every(({ value }, index) => value === claim[index]?.value);
  }
  const values = new Set(quote.filter(({ isNumeric }) => isNumeric).map(({ value }) => value));
  return claim.every(({ isNumeric, value }) => !isNumeric || values.has(value));
}

function comparePassage(text: string, checkedText: string, claimText?: string) {
  const source = words(text);
  const claimed = words(checkedText);
  const lengths = new Uint32Array(source.length + 1);
  let bestLength = 0;
  let bestStart = 0;

  for (const word of claimed) {
    // Walk backward so lengths[index] still belongs to the previous claimed word.
    for (let index = source.length - 1; index >= 0; index--) {
      const length = word.value === source[index]!.value ? lengths[index]! + 1 : 0;
      lengths[index + 1] = length;
      const start = index - length + 1;
      if (length > bestLength || (length === bestLength && start < bestStart)) {
        bestLength = length;
        bestStart = start;
      }
    }
  }

  const overlapRatio = claimed.length ? bestLength / claimed.length : 0;
  const exactMatch = overlapRatio === 1;
  const verified = exactMatch && (claimText === undefined || quoteSupportsClaim(claimed, claimText));
  const status = verified ? 'verified' :
    exactMatch || (bestLength >= 2 && overlapRatio >= 0.5) ? 'partial_match' : 'mismatch';
  return {
    status,
    overlapRatio,
    matchStart: status === 'mismatch' ? null : source[bestStart]!.start,
    matchEnd: status === 'mismatch' ? null : source[bestStart + bestLength - 1]!.end,
  } as const;
}

export function verifyCitation(
  store: InMemoryKnowledgeStore,
  kbId: KnowledgeBaseId,
  ref: VerifiedCitation['ref'],
  claimText: string,
): VerifiedCitation {
  const checkedText = ref.quotedText ?? claimText;
  const result = store.lookupChunk(kbId, ref.docId, ref.chunkId, ref.version);

  if (result.state === 'missing') {
    return {
      ref, checkedText, status: 'missing_source', sourceVersion: null,
      overlapRatio: 0, matchStart: null, matchEnd: null,
    };
  }

  const comparison = comparePassage(result.chunk.text, checkedText, ref.quotedText === undefined ? undefined : claimText);
  const status = result.state === 'withdrawn' ? 'withdrawn_source' :
    result.state === 'superseded' ? 'superseded_version' : comparison.status;
  return { ...comparison, status, ref, checkedText, sourceVersion: result.chunk.version };
}

const triggers: readonly [ClaimTrigger, RegExp][] = [
  ['number', /(?<![\p{L}\p{N}])\d/u],
  ['currency', /\p{Sc}\s*\d|\d[\d.,]*\s*(?:USD|EUR|GBP|CAD|AUD|JPY|dollars?|euros?|pounds?|yen)\b|\b(?:USD|EUR|GBP|CAD|AUD|JPY)\s*\d/iu],
  ['percentage', /\d[\d.,]*\s*(?:[%‰]|percent\b|per cent\b)/iu],
  ['date', /\b\d{4}-\d{1,2}-\d{1,2}\b|\b\d{1,2}[-/]\d{1,2}[-/]\d{2,4}\b|\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?[ \t]+\d{1,2}\b/iu],
  ['sla', /\b(?:SLAs?|service[- ]level agreements?)\b/iu],
  ['duration', /\b(?:\d+(?:[.,]\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)[ \t-]*(?:(?:business|calendar|working)[ \t-]+)?(?:seconds?|minutes?|hours?|days?|weeks?|months?|years?)\b/iu],
  ['mandatory_policy', /\b(?:must|shall|required|guaranteed|capped[ \t]+at)\b/iu],
];

function claimTriggers(text: string): ClaimTrigger[] {
  if (/\?["'”’)\]]*\s*$/u.test(text)) return [];
  return triggers.flatMap(([reason, pattern]) => pattern.test(text) ? [reason] : []);
}

export function verifyAnswer(
  store: InMemoryKnowledgeStore,
  kbId: KnowledgeBaseId,
  answer: string,
  structured: readonly CitationRef[] = [],
): VerificationReport {
  const parsed = parseAnswer(answer, structured);
  const grouped = new Map<number, VerifiedCitation['ref'][]>();
  for (const ref of parsed.citations) {
    const refs = grouped.get(ref.sentenceIndex) ?? [];
    refs.push(ref);
    grouped.set(ref.sentenceIndex, refs);
  }

  let verifiedCount = 0;
  let issueCount = 0;
  let unsourcedClaimCount = 0;
  const sentences = parsed.sentences.map((sentence): SentenceAudit => {
    const refs = grouped.get(sentence.sentenceIndex) ?? [];
    let cursor = sentence.startOffset;
    let claimText = '';
    for (const ref of refs) {
      if (!('startOffset' in ref)) continue;
      claimText += answer.slice(cursor, ref.startOffset) + ' ';
      cursor = ref.endOffset;
    }
    claimText = (claimText + answer.slice(cursor, sentence.endOffset)).trim();

    const citations = refs.map((ref) => verifyCitation(store, kbId, ref, claimText));
    const verified = citations.filter((citation) => citation.status === 'verified').length;
    const reasons = verified ? [] : claimTriggers(claimText);
    const unsourcedClaim = reasons.length ? { sentenceIndex: sentence.sentenceIndex, reasons } : null;

    verifiedCount += verified;
    issueCount += citations.length - verified;
    if (unsourcedClaim) unsourcedClaimCount++;
    return { ...sentence, citations, unsourcedClaim };
  });

  return {
    kbId, sentences, verifiedCount, issueCount, unsourcedClaimCount,
    pass: issueCount === 0 && unsourcedClaimCount === 0,
  };
}
