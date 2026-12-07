// Type declarations for render.mjs so TypeScript tests can import it.
import type {
  CitationVerificationStatus,
  ClaimTrigger,
  DocumentChunk,
  DocumentRecord,
  DocumentVersion,
  InspectionBundle,
  SentenceAudit,
  VerifiedCitation,
} from '../src/index.js';

export interface StatusMeta {
  readonly label: string;
  readonly tone: string;
  readonly explanation: string;
}

export interface Range {
  readonly start: number;
  readonly end: number;
}

export type AnswerPart =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'marker'; readonly text: string; readonly citationIndex: number };

export type AnswerSegment =
  | { readonly kind: 'gap'; readonly text: string }
  | {
      readonly kind: 'sentence';
      readonly sentenceIndex: number;
      readonly parts: readonly AnswerPart[];
      readonly structuredCitationIndexes: readonly number[];
    };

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
      readonly highlight: Range | null;
      readonly matchLabel: string | null;
      readonly historical: boolean;
    };

export interface SourceSegment {
  readonly text: string;
  readonly role: 'plain' | 'chunk' | 'match';
  readonly start: number;
  readonly end: number;
}

export const SCHEMA_VERSION: 1;
export const STATUS_META: Readonly<Record<CitationVerificationStatus, StatusMeta>>;
export const TRIGGER_LABELS: Readonly<Record<ClaimTrigger, string>>;
export function statusMeta(status: string): StatusMeta;
export function triggerLabel(trigger: string): string;
export function formatPercent(ratio: number): string;
export function shortHash(sha256: string, length?: number): string;
export function hasInlineOffsets(ref: object): boolean;
export function validateBundle(value: unknown): string | null;
export function parseBundle(
  text: string,
): { readonly ok: true; readonly bundle: InspectionBundle } | { readonly ok: false; readonly error: string };
export function createBundleLoader(handlers: {
  readonly onBundle: (bundle: InspectionBundle, label: string) => void;
  readonly onInvalid: (error: string, label: string) => void;
}): (label: string, readText: () => Promise<string>, onReadError: (error: unknown) => void) => Promise<void>;
export function segmentAnswer(answer: string, sentences: readonly SentenceAudit[]): AnswerSegment[];
export function resolveCitation(bundle: InspectionBundle, citation: VerifiedCitation): CitationResolution;
export function sourceSegments(text: string, chunkRange: Range | null, matchRange: Range | null): SourceSegment[];
