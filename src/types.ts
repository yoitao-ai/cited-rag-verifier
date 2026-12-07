export type KnowledgeBaseId = string;

export interface TextRange {
  readonly startOffset: number;
  readonly endOffset: number;
}

export interface DocumentChunk extends TextRange {
  readonly chunkId: string;
  readonly docId: string;
  readonly version: number;
  readonly sectionPath: readonly string[];
  readonly text: string;
  readonly sha256: string;
}

export type SourceState = 'active' | 'superseded' | 'withdrawn';

export interface DocumentVersion {
  readonly version: number;
  readonly title: string;
  readonly filename: string;
  readonly state: SourceState;
  readonly text: string;
  readonly chunks: readonly DocumentChunk[];
}

export interface DocumentRecord {
  readonly kbId: KnowledgeBaseId;
  readonly docId: string;
  readonly latestVersion: number;
  readonly withdrawalReason: string | null;
  readonly versions: readonly DocumentVersion[];
}

export interface ParserInput {
  readonly filename: string;
  readonly content: string | Uint8Array;
  readonly mediaType?: string;
}

export interface ParsedSection {
  readonly sectionPath: readonly string[];
  readonly text: string;
}

export interface DocumentParser {
  readonly extensions: readonly string[];
  readonly mediaTypes?: readonly string[];
  parse(input: ParserInput): readonly ParsedSection[] | Promise<readonly ParsedSection[]>;
}

export interface CitationRef {
  readonly sentenceIndex: number;
  readonly docId: string;
  readonly chunkId: string;
  readonly quotedText?: string;
  readonly version?: number;
}

export interface InlineCitationRef extends CitationRef, TextRange {}

export type CitationVerificationStatus =
  | 'verified'
  | 'partial_match'
  | 'mismatch'
  | 'missing_source'
  | 'withdrawn_source'
  | 'superseded_version';

export interface VerifiedCitation {
  readonly ref: CitationRef | InlineCitationRef;
  readonly status: CitationVerificationStatus;
  readonly sourceVersion: number | null;
  readonly checkedText: string;
  readonly overlapRatio: number;
  readonly matchStart: number | null;
  readonly matchEnd: number | null;
}

export type ClaimTrigger =
  | 'number'
  | 'currency'
  | 'percentage'
  | 'date'
  | 'sla'
  | 'duration'
  | 'mandatory_policy';

export interface UnsourcedClaim {
  readonly sentenceIndex: number;
  readonly reasons: readonly ClaimTrigger[];
}

export interface AnswerSentence extends TextRange {
  readonly sentenceIndex: number;
  readonly text: string;
}

export interface SentenceAudit extends AnswerSentence {
  readonly citations: readonly VerifiedCitation[];
  readonly unsourcedClaim: UnsourcedClaim | null;
}

export interface VerificationReport {
  readonly kbId: KnowledgeBaseId;
  readonly sentences: readonly SentenceAudit[];
  readonly verifiedCount: number;
  readonly issueCount: number;
  readonly unsourcedClaimCount: number;
  readonly pass: boolean;
}

export interface ScenarioInput {
  readonly id: string;
  readonly title: string;
  readonly answer: string;
  readonly citations?: readonly CitationRef[];
}

export interface InspectionScenario {
  readonly id: string;
  readonly title: string;
  readonly answer: string;
  readonly report: VerificationReport;
}

export interface InspectionBundle {
  readonly schemaVersion: 1;
  readonly kbId: KnowledgeBaseId;
  readonly documents: readonly DocumentRecord[];
  readonly scenarios: readonly InspectionScenario[];
}
