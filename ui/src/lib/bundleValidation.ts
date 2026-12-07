// Validates an InspectionBundle read from untrusted JSON (a reviewer may drop in
// any file). Offsets are UTF-16 half-open ranges; a range boundary must never
// fall between the two halves of a surrogate pair.
import type { CitationVerificationStatus, InspectionBundle, SourceState } from '../types';
import { lookupSource } from './slicing';

export const SCHEMA_VERSION = 1;

type Rec = Record<string, unknown>;
const isObject = (value: unknown): value is Rec => typeof value === 'object' && value !== null && !Array.isArray(value);
const isInt = (value: unknown): value is number => Number.isInteger(value);
const isPositiveInt = (value: unknown): value is number => isInt(value) && value > 0;
const isRange = (start: unknown, end: unknown, length: number): boolean =>
  isInt(start) && isInt(end) && start >= 0 && start <= end && end <= length;
const isHigh = (code: number) => code >= 0xd800 && code <= 0xdbff;
const isLow = (code: number) => code >= 0xdc00 && code <= 0xdfff;
/** True when cutting `text` at `index` would separate a surrogate pair. */
const splitsPair = (text: string, index: number) => isHigh(text.charCodeAt(index - 1)) && isLow(text.charCodeAt(index));
/** A half-open range inside `text` that keeps every surrogate pair whole. */
const isSpan = (start: unknown, end: unknown, text: string): boolean =>
  isRange(start, end, text.length) && !splitsPair(text, start as number) && !splitsPair(text, end as number);

const STATES: readonly SourceState[] = ['active', 'superseded', 'withdrawn'];
const STATUSES: readonly CitationVerificationStatus[] = [
  'verified',
  'partial_match',
  'mismatch',
  'missing_source',
  'withdrawn_source',
  'superseded_version',
];

function validateDocument(doc: unknown, at: string): string | null {
  if (!isObject(doc) || typeof doc.docId !== 'string') return `${at} needs a string docId.`;
  if (!isInt(doc.latestVersion)) return `${at} needs an integer latestVersion.`;
  if (doc.withdrawalReason !== null && typeof doc.withdrawalReason !== 'string')
    return `${at}.withdrawalReason must be a string or null.`;
  if (!Array.isArray(doc.versions)) return `${at}.versions must be an array.`;
  const versions = new Set<number>();
  for (const [v, version] of doc.versions.entries()) {
    const vAt = `${at}.versions[${v}]`;
    if (!isObject(version) || !isInt(version.version)) return `${vAt} needs an integer version.`;
    if (versions.has(version.version)) return `${vAt} duplicates version ${version.version} of ${JSON.stringify(doc.docId)}.`;
    versions.add(version.version);
    for (const key of ['title', 'filename', 'text'])
      if (typeof version[key] !== 'string') return `${vAt}.${key} must be a string.`;
    if (!STATES.includes(version.state as SourceState)) return `${vAt}.state must be active, superseded, or withdrawn.`;
    const text = version.text as string;
    if (!Array.isArray(version.chunks)) return `${vAt}.chunks must be an array.`;
    const chunkIds = new Set<string>();
    for (const [c, chunk] of version.chunks.entries()) {
      const cAt = `${vAt}.chunks[${c}]`;
      if (!isObject(chunk) || typeof chunk.chunkId !== 'string' || typeof chunk.text !== 'string')
        return `${cAt} needs string chunkId and text.`;
      if (chunkIds.has(chunk.chunkId)) return `${cAt} duplicates chunkId ${JSON.stringify(chunk.chunkId)} in this version.`;
      chunkIds.add(chunk.chunkId);
      if (!isSpan(chunk.startOffset, chunk.endOffset, text))
        return `${cAt} offsets fall outside the version text or split a character.`;
      if (text.slice(chunk.startOffset as number, chunk.endOffset as number) !== chunk.text)
        return `${cAt}.text does not match its offsets in the version text.`;
      if (!Array.isArray(chunk.sectionPath) || !chunk.sectionPath.every((part) => typeof part === 'string'))
        return `${cAt}.sectionPath must be an array of strings.`;
      if (typeof chunk.sha256 !== 'string') return `${cAt}.sha256 must be a string.`;
    }
  }
  return null;
}

function validateCitation(citation: unknown, sentence: Rec, answer: string, bundle: Rec, at: string): string | null {
  if (!isObject(citation) || !isObject(citation.ref)) return `${at} needs a ref object.`;
  const { ref } = citation;
  if (typeof ref.docId !== 'string' || typeof ref.chunkId !== 'string') return `${at}.ref needs docId and chunkId.`;
  if (ref.sentenceIndex !== sentence.sentenceIndex) return `${at}.ref.sentenceIndex must equal its sentence's sentenceIndex.`;
  if (ref.version !== undefined && !isPositiveInt(ref.version)) return `${at}.ref.version must be a positive integer when set.`;
  if (!STATUSES.includes(citation.status as CitationVerificationStatus)) return `${at} has an unknown status.`;
  if (typeof citation.checkedText !== 'string') return `${at}.checkedText must be a string.`;
  if (typeof citation.overlapRatio !== 'number' || !Number.isFinite(citation.overlapRatio))
    return `${at}.overlapRatio must be a number.`;
  if (citation.sourceVersion !== null && !isInt(citation.sourceVersion)) return `${at}.sourceVersion must be an integer or null.`;
  if ((ref.startOffset === undefined) !== (ref.endOffset === undefined))
    return `${at}.ref must set both marker offsets or neither.`;
  if (ref.startOffset !== undefined) {
    if (!isSpan(ref.startOffset, ref.endOffset, answer))
      return `${at} marker offsets are invalid, inverted, or split a character.`;
    if ((ref.startOffset as number) < (sentence.startOffset as number) || (ref.endOffset as number) > (sentence.endOffset as number))
      return `${at} marker offsets fall outside its sentence.`;
  }
  const { matchStart, matchEnd } = citation;
  if ((matchStart === null) !== (matchEnd === null)) return `${at} must set both match offsets or neither.`;
  if (matchStart !== null) {
    if (!isRange(matchStart, matchEnd, Number.MAX_SAFE_INTEGER)) return `${at} has invalid match offsets.`;
    // The match is only drawn inside a resolved chunk, so that chunk bounds it.
    const { chunk } = lookupSource(bundle as unknown as InspectionBundle, {
      ref: { sentenceIndex: 0, docId: ref.docId, chunkId: ref.chunkId },
      sourceVersion: citation.sourceVersion as number | null,
    });
    if (chunk && !isSpan(matchStart, matchEnd, chunk.text))
      return `${at} match offsets fall outside its chunk or split a character.`;
  }
  return null;
}

/** Inline markers inside one sentence must not overlap. */
function checkMarkerOverlap(citations: readonly Rec[], at: string): string | null {
  const markers = citations
    .map((citation) => citation.ref as Rec)
    .filter((ref) => ref.startOffset !== undefined)
    .map((ref) => [ref.startOffset as number, ref.endOffset as number] as const)
    .sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < markers.length; i += 1)
    if (markers[i]![0] < markers[i - 1]![1]) return `${at} has overlapping inline markers.`;
  return null;
}

function validateScenario(scenario: unknown, bundle: Rec, at: string): string | null {
  if (!isObject(scenario)) return `${at} must be an object.`;
  for (const key of ['id', 'title', 'answer'])
    if (typeof scenario[key] !== 'string') return `${at}.${key} must be a string.`;
  const answer = scenario.answer as string;
  const report = scenario.report;
  if (!isObject(report) || !Array.isArray(report.sentences)) return `${at}.report.sentences must be an array.`;
  let previousEnd = 0;
  for (const [s, sentence] of report.sentences.entries()) {
    const sAt = `${at}.report.sentences[${s}]`;
    if (!isObject(sentence) || !isInt(sentence.sentenceIndex)) return `${sAt} needs a sentenceIndex.`;
    if (typeof sentence.text !== 'string') return `${sAt}.text must be a string.`;
    if (!isSpan(sentence.startOffset, sentence.endOffset, answer) || (sentence.startOffset as number) < previousEnd)
      return `${sAt} offsets are out of range, out of order, or split a character.`;
    previousEnd = sentence.endOffset as number;
    if (!Array.isArray(sentence.citations)) return `${sAt}.citations must be an array.`;
    for (const [c, citation] of sentence.citations.entries()) {
      const error = validateCitation(citation, sentence, answer, bundle, `${sAt}.citations[${c}]`);
      if (error) return error;
    }
    const overlap = checkMarkerOverlap(sentence.citations as Rec[], sAt);
    if (overlap) return overlap;
    const claim = sentence.unsourcedClaim;
    if (claim !== null && !(isObject(claim) && Array.isArray(claim.reasons) && claim.reasons.every((r) => typeof r === 'string')))
      return `${sAt}.unsourcedClaim must be null or carry a reasons array.`;
  }
  for (const key of ['verifiedCount', 'issueCount', 'unsourcedClaimCount'])
    if (!isInt(report[key])) return `${at}.report.${key} must be an integer.`;
  if (typeof report.pass !== 'boolean') return `${at}.report.pass must be a boolean.`;
  return null;
}

/** Returns a human-readable error, or null when the value is a usable bundle. */
export function validateBundle(value: unknown): string | null {
  if (!isObject(value)) return 'The file does not contain a JSON object.';
  if (value.schemaVersion !== SCHEMA_VERSION)
    return `Unsupported schemaVersion ${JSON.stringify(value.schemaVersion)}; expected ${SCHEMA_VERSION}.`;
  if (typeof value.kbId !== 'string') return 'kbId must be a string.';
  if (!Array.isArray(value.documents) || !Array.isArray(value.scenarios)) return 'documents and scenarios must be arrays.';
  // Citations resolve by docId, then version, then chunkId; each must be unique in its scope.
  const docIds = new Set<string>();
  for (const [i, doc] of value.documents.entries()) {
    const error = validateDocument(doc, `documents[${i}]`);
    if (error) return error;
    const { docId } = doc as Rec;
    if (docIds.has(docId as string)) return `Duplicate docId ${JSON.stringify(docId)}.`;
    docIds.add(docId as string);
  }
  const ids = new Set<string>();
  for (const [i, scenario] of value.scenarios.entries()) {
    const error = validateScenario(scenario, value, `scenarios[${i}]`);
    if (error) return error;
    const id = (scenario as Rec).id as string;
    if (ids.has(id)) return `Duplicate scenario id ${JSON.stringify(id)}.`;
    ids.add(id);
  }
  return null;
}

export type ParseResult = { readonly ok: true; readonly bundle: InspectionBundle } | { readonly ok: false; readonly error: string };

/** Parses JSON text into a validated bundle or a human-readable error. */
export function parseBundle(text: string): ParseResult {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return { ok: false, error: `Malformed JSON: ${error instanceof Error ? error.message : String(error)}` };
  }
  const error = validateBundle(value);
  return error ? { ok: false, error } : { ok: true, bundle: value as InspectionBundle };
}
