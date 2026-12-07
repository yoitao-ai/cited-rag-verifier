# Citation Inspector data contract

Load `examples/output/inspection-bundle.json` as JSON. The file is a self-contained snapshot with the answer, source, and audit data needed for both panes. Build it with `npm run example:verify`. Its schema is versioned independently of the package. [Example bundle](../examples/output/inspection-bundle.json)

## Bundle and source schema

The following notation uses TypeScript-style records to describe the JSON. A `?` marks an optional key that is omitted when absent. Fields with `| null` are present even when the value is null. Versions are positive integers.

```ts
type InspectionBundle = {
  schemaVersion: 1
  kbId: string
  documents: DocumentRecord[]
  scenarios: InspectionScenario[]
}

type DocumentRecord = {
  kbId: string
  docId: string
  latestVersion: number
  withdrawalReason: string | null
  versions: DocumentVersion[]
}

type DocumentVersion = {
  version: number
  title: string
  filename: string
  state: 'active' | 'superseded' | 'withdrawn'
  text: string
  chunks: DocumentChunk[]
}

type DocumentChunk = {
  chunkId: string
  docId: string
  version: number
  sectionPath: string[]
  text: string
  startOffset: number
  endOffset: number
  sha256: string
}
```

- The store exports documents from the bundle's `kbId`, in insertion order. Each document lists versions oldest first and chunks in source order. A chunk ID takes the form `v<version>-<one-based-ordinal>` within its document. Use `docId` with `chunkId` because chunk IDs can repeat across documents.
- `DocumentVersion.text` holds the full normalized readable text of that version. The parsers extract sections and the chunker joins them with two line feeds after trimming section edges and normalizing line endings. HTML tags and original file bytes are outside the bundle. `sectionPath` lists headings from outermost to innermost and can be empty.
- `sha256` is the lowercase hexadecimal SHA-256 digest of `chunk.text` encoded as UTF-8. `latestVersion` identifies the last revision even when the document is withdrawn.
- `withdrawalReason` is null until the document is withdrawn. Withdrawal sets `state` to `withdrawn` on its versions, including previously superseded versions. Historical text remains available in this export. Regenerate the bundle to reflect a later store change.

## Scenario and report schema

```ts
type InspectionScenario = {
  id: string
  title: string
  answer: string
  report: VerificationReport
}

type VerificationReport = {
  kbId: string
  sentences: SentenceAudit[]
  verifiedCount: number
  issueCount: number
  unsourcedClaimCount: number
  pass: boolean
}

type SentenceAudit = {
  sentenceIndex: number
  text: string
  startOffset: number
  endOffset: number
  citations: VerifiedCitation[]
  unsourcedClaim: UnsourcedClaim | null
}

type CitationRef = {
  sentenceIndex: number
  docId: string
  chunkId: string
  quotedText?: string
  version?: number
}

// Inline refs carry both marker offsets. Structured refs omit both offsets.
type InlineCitationRef = CitationRef & {
  startOffset: number
  endOffset: number
}

type VerifiedCitation = {
  ref: CitationRef | InlineCitationRef
  status: 'verified' | 'partial_match' | 'mismatch' | 'missing_source'
    | 'withdrawn_source' | 'superseded_version'
  sourceVersion: number | null
  checkedText: string
  overlapRatio: number
  matchStart: number | null
  matchEnd: number | null
}

type UnsourcedClaim = {
  sentenceIndex: number
  reasons: ClaimTrigger[]
}

type ClaimTrigger = 'number' | 'currency' | 'percentage' | 'date'
  | 'sla' | 'duration' | 'mandatory_policy'
```

- `id` is unique within the bundle. `answer` holds the original answer with inline markers. Reports list sentences in answer order using zero-based `sentenceIndex`. The splitter treats line breaks as boundaries and recognizes terminal punctuation, common abbreviations, and decimals. A marker after a terminator on the same line attaches to the preceding sentence when only whitespace separates them.
- Within each sentence, inline references appear in input order, followed by structured references in their supplied order. `ref.version` is the optional requested version. `sourceVersion` is the resolved version and is null when lookup fails. `checkedText` is the explicit quote or the sentence with inline markers replaced by spaces and outer whitespace trimmed.
- `verifiedCount` counts citations with `verified` status. `issueCount` counts citations with the other statuses. `unsourcedClaimCount` counts sentences with an `unsourcedClaim`. A sentence can have a citation issue and an unsourced claim at the same time. `pass` is true when both issue counts are zero.
- `overlapRatio` is the length of the longest contiguous normalized token match divided by the number of checked tokens. It ranges from 0 to 1. The value is 0 if there are no checked tokens or the source cannot be found. Ties resolve to the earliest source match. Tokenization ignores whitespace and punctuation such as CSV pipes and Markdown backticks. It preserves case, word-internal apostrophes and hyphens, numeric separators and signs, currency symbols, and the standalone symbols `% ‰ + − ± < > ≤ ≥ = / °`.
- An explicit quote needs at least three tokens containing letters or numbers. A shorter quote qualifies when it contains at least one such token and matches the entire normalized sentence. In either case, each normalized numeric token and standalone currency or percentage symbol in the sentence must occur in the matched quote. The check applies to each citation. When no quote is supplied, the verifier checks the entire sentence.
- `unsourcedClaim` is present as an object if the sentence has no verified citation and matches one or more claim triggers. For display, turn each trigger into a short label such as “Duration” or “Mandatory policy”.

| Status | Meaning | Source and highlight |
| --- | --- | --- |
| `verified` | The active chunk contains the full normalized passage and any explicit quote meets the sentence checks above. | Show the matched source with the verified label. |
| `partial_match` | The active chunk matches an explicit quote in full but the quote fails a sentence check, or the chunk matches a contiguous run of at least two tokens and at least half the checked tokens. | Show the matched portion with the partial label and optional overlap percentage. An exact quote can have `partial_match` status with `overlapRatio: 1`. |
| `mismatch` | The active source is available and the match falls below the partial threshold. | Show the referenced chunk with no match highlight. |
| `missing_source` | Lookup failed for this base, document, chunk, or requested version. | Show an unavailable-source message. `sourceVersion` and the match offsets are null. |
| `withdrawn_source` | The resolved source belongs to a withdrawn document. | Show the historical source and withdrawal reason. If a match span exists, label it as historical. |
| `superseded_version` | The resolved version has been superseded by a newer revision. | Show the cited revision and the latest version number. If a match span exists, label it as historical. |

## Highlight coordinates

Offsets are zero-based UTF-16 code unit indices, as used by JavaScript `String.prototype.slice`. Ranges are half-open `[start, end)`, with the end excluded. Slice the unmodified JSON strings to preserve offsets across line breaks and surrogate pairs. Normalized punctuation outside the first and last matched tokens need not be included in a match span.

| Range | Slice target | Use |
| --- | --- | --- |
| Sentence `startOffset`, `endOffset` | `scenario.answer` | Select or style the entire sentence. |
| Inline `ref.startOffset`, `ref.endOffset` | `scenario.answer` | Style the original bracketed marker and connect it to the citation controls. |
| Chunk `startOffset`, `endOffset` | `version.text` | Highlight the chunk within the complete document. |
| Citation `matchStart`, `matchEnd` | `chunk.text` | Highlight the matched passage within the chunk. |

For the full document, translate non-null match offsets by adding `chunk.startOffset` to both. For example, a chunk starting at 120 with a match of `[8, 25)` highlights `version.text.slice(128, 145)`. A match start of 0 is valid. Both match fields are null when there is no highlight. Use the chunk range for context in that case.

## Dual-pane rendering

1. Select a scenario by `id` and show its three counts and pass status. Render the answer in the left pane. Reconstruct each gap from the original answer so whitespace between sentences survives. Use keyboard-accessible controls for sentence and citation selection. Display structured references next to their sentence because they have no inline marker.
2. When a citation is selected, find the document using `ref.docId`, then find the version using `sourceVersion`, and then find the chunk using `ref.chunkId`. Render the version title, section path, revision and status in the right pane. For missing sources show the requested IDs without a source pane highlight.
3. Render the source document and scroll the matched range into view. If the match range is null, scroll to the chunk. Keep inactive-source labels visible even when their historical text still matches. Style each status with text as well as color.
4. Insert answer and source fragments as text nodes. Encode text explicitly if an HTML renderer is used and preserve whitespace with a style such as `white-space: pre-wrap`. The HTML document parser extracts readable text, which may contain literal angle brackets. Keep that text in the text layer of the UI.
