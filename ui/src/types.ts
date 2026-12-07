// The UI reuses the library's bundle types; it defines only view-local shapes.
export type {
  CitationRef,
  CitationVerificationStatus,
  ClaimTrigger,
  DocumentChunk,
  DocumentRecord,
  DocumentVersion,
  InlineCitationRef,
  InspectionBundle,
  InspectionScenario,
  SentenceAudit,
  SourceState,
  VerificationReport,
  VerifiedCitation,
} from '../../src/types';

/** A half-open [start, end) range of UTF-16 code units. */
export interface Range {
  readonly start: number;
  readonly end: number;
}
