// Pure, DOM-free slicing for both panes. Every offset is a zero-based UTF-16
// code unit index into an unmodified bundle string, and every range is
// half-open [start, end), as defined in docs/FRONTEND_CONTRACT.md.
import type {
  CitationRef,
  DocumentChunk,
  DocumentRecord,
  DocumentVersion,
  InlineCitationRef,
  InspectionBundle,
  Range,
  SentenceAudit,
  VerifiedCitation,
} from '../types';
import { MATCH_LABELS } from './labels';

export const hasInlineOffsets = (ref: CitationRef): ref is InlineCitationRef =>
  Number.isInteger((ref as Partial<InlineCitationRef>).startOffset) &&
  Number.isInteger((ref as Partial<InlineCitationRef>).endOffset);

// ---------------------------------------------------------------------------
// Answer reconstruction

export type AnswerPart =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'marker'; readonly text: string; readonly citationIndex: number };

export type AnswerSegment =
  | { readonly kind: 'gap'; readonly text: string }
  | {
      readonly kind: 'sentence';
      /** Position of the sentence in `report.sentences`. */
      readonly position: number;
      readonly parts: readonly AnswerPart[];
      readonly structuredCitationIndexes: readonly number[];
    };

/**
 * Splits the answer into gaps and sentences. Joining every `text` in order
 * (gap text plus each sentence part) reproduces `answer` exactly.
 */
export function segmentAnswer(answer: string, sentences: readonly SentenceAudit[]): AnswerSegment[] {
  const segments: AnswerSegment[] = [];
  let cursor = 0;
  sentences.forEach((sentence, position) => {
    if (sentence.startOffset > cursor) segments.push({ kind: 'gap', text: answer.slice(cursor, sentence.startOffset) });

    const parts: AnswerPart[] = [];
    let at = sentence.startOffset;
    const inline = sentence.citations
      .flatMap(({ ref }, citationIndex) => (hasInlineOffsets(ref) ? [{ ref, citationIndex }] : []))
      .sort((a, b) => a.ref.startOffset - b.ref.startOffset);
    for (const { ref, citationIndex } of inline) {
      if (ref.startOffset < at) continue; // The validator rejects overlaps; this only guards unvalidated callers.
      if (ref.startOffset > at) parts.push({ kind: 'text', text: answer.slice(at, ref.startOffset) });
      parts.push({ kind: 'marker', text: answer.slice(ref.startOffset, ref.endOffset), citationIndex });
      at = ref.endOffset;
    }
    if (sentence.endOffset > at) parts.push({ kind: 'text', text: answer.slice(at, sentence.endOffset) });

    const structuredCitationIndexes = sentence.citations.flatMap(({ ref }, index) => (hasInlineOffsets(ref) ? [] : [index]));
    segments.push({ kind: 'sentence', position, parts, structuredCitationIndexes });
    cursor = Math.max(cursor, sentence.endOffset);
  });
  if (cursor < answer.length) segments.push({ kind: 'gap', text: answer.slice(cursor) });
  return segments;
}

// ---------------------------------------------------------------------------
// Source resolution: docId -> sourceVersion -> chunkId

export interface SourceLookup {
  readonly document: DocumentRecord | null;
  readonly version: DocumentVersion | null;
  readonly chunk: DocumentChunk | null;
}

export function lookupSource(
  bundle: Pick<InspectionBundle, 'documents'>,
  { ref, sourceVersion }: Pick<VerifiedCitation, 'ref' | 'sourceVersion'>,
): SourceLookup {
  const document = bundle.documents.find((doc) => doc.docId === ref.docId) ?? null;
  const version = sourceVersion === null ? null : (document?.versions.find((v) => v.version === sourceVersion) ?? null);
  const chunk = version?.chunks.find((c) => c.chunkId === ref.chunkId) ?? null;
  return { document, version, chunk };
}

export type CitationResolution =
  | {
      readonly kind: 'missing';
      readonly requested: { readonly docId: string; readonly chunkId: string; readonly version: number | null };
      readonly reason: string;
      readonly document: DocumentRecord | null;
    }
  | {
      readonly kind: 'source';
      readonly document: DocumentRecord;
      readonly version: DocumentVersion;
      readonly chunk: DocumentChunk;
      /** The match in `version.text` coordinates, or null when nothing is highlighted. */
      readonly highlight: Range | null;
      readonly matchLabel: string | null;
      readonly historical: boolean;
    };

export function resolveCitation(bundle: InspectionBundle, citation: VerifiedCitation): CitationResolution {
  const { ref, status, matchStart, matchEnd } = citation;
  const { document, version, chunk } = lookupSource(bundle, citation);
  if (status === 'missing_source' || !document || !version || !chunk) {
    return {
      kind: 'missing',
      requested: { docId: ref.docId, chunkId: ref.chunkId, version: ref.version ?? null },
      reason:
        status === 'missing_source'
          ? 'The verifier could not resolve this reference.'
          : 'The bundle does not contain the resolved source for this citation.',
      document,
    };
  }
  // A mismatch never highlights, even if a generator supplied offsets. A match start of 0 is valid.
  const highlight =
    status !== 'mismatch' && matchStart !== null && matchEnd !== null
      ? { start: chunk.startOffset + matchStart, end: chunk.startOffset + matchEnd }
      : null;
  return {
    kind: 'source',
    document,
    version,
    chunk,
    highlight,
    matchLabel: highlight ? (MATCH_LABELS[status] ?? 'Match') : null,
    historical: status === 'withdrawn_source' || status === 'superseded_version',
  };
}

// ---------------------------------------------------------------------------
// Source document spans

export interface SourceSegment {
  readonly text: string;
  readonly role: 'plain' | 'chunk' | 'match';
  readonly start: number;
  readonly end: number;
}

/** Cuts `text` into ordered `plain`, `chunk` and `match` segments that join back to `text`. */
export function sourceSegments(text: string, chunkRange: Range | null, matchRange: Range | null): SourceSegment[] {
  const clamp = (n: number) => Math.min(Math.max(n, 0), text.length);
  const points = new Set([0, text.length]);
  for (const range of [chunkRange, matchRange]) if (range) points.add(clamp(range.start)).add(clamp(range.end));
  const sorted = [...points].sort((a, b) => a - b);

  const within = (range: Range | null, start: number, end: number) =>
    range !== null && start >= range.start && end <= range.end;
  const segments: SourceSegment[] = [];
  for (let i = 0; i + 1 < sorted.length; i += 1) {
    const start = sorted[i]!;
    const end = sorted[i + 1]!;
    const role = within(matchRange, start, end) ? 'match' : within(chunkRange, start, end) ? 'chunk' : 'plain';
    segments.push({ text: text.slice(start, end), role, start, end });
  }
  return segments;
}
