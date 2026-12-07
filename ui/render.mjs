// Pure, DOM-free helpers for the Citation Inspector.
// Every offset is a zero-based UTF-16 code unit index into an unmodified JSON
// string, and every range is half-open [start, end), as defined in
// docs/FRONTEND_CONTRACT.md. Callers insert the returned strings as text nodes.

export const SCHEMA_VERSION = 1;

export const STATUS_META = Object.freeze({
  verified: {
    label: 'Verified',
    tone: 'verified',
    explanation: 'The active chunk contains the full normalized passage.',
  },
  partial_match: {
    label: 'Partial Match',
    tone: 'partial',
    explanation:
      'An active chunk shares a contiguous run of at least two tokens and at least half of the checked tokens, but not the full passage.',
  },
  mismatch: {
    label: 'Mismatch',
    tone: 'mismatch',
    explanation: 'The active source is available, but the best match falls below the partial-match threshold.',
  },
  missing_source: {
    label: 'Missing Source',
    tone: 'missing',
    explanation: 'Lookup failed for this knowledge base, document, chunk, or requested version.',
  },
  withdrawn_source: {
    label: 'Withdrawn',
    tone: 'withdrawn',
    explanation: 'The resolved source belongs to a withdrawn document. Any text match is historical only.',
  },
  superseded_version: {
    label: 'Superseded',
    tone: 'superseded',
    explanation: 'The cited revision has been replaced by a newer version. Any text match is historical only.',
  },
});

export const TRIGGER_LABELS = Object.freeze({
  number: 'Number',
  currency: 'Currency',
  percentage: 'Percentage',
  date: 'Date',
  sla: 'SLA',
  duration: 'Duration',
  mandatory_policy: 'Mandatory policy',
});

const MATCH_LABELS = Object.freeze({
  verified: 'Verified match',
  partial_match: 'Partial match',
  withdrawn_source: 'Historical match (withdrawn document)',
  superseded_version: 'Historical match (superseded version)',
});

export function statusMeta(status) {
  return STATUS_META[status] ?? { label: String(status), tone: 'missing', explanation: 'Unrecognized status.' };
}

export function triggerLabel(trigger) {
  return TRIGGER_LABELS[trigger] ?? String(trigger);
}

export function formatPercent(ratio) {
  if (typeof ratio !== 'number' || !Number.isFinite(ratio)) return 'n/a';
  return `${Number((ratio * 100).toFixed(1))}%`;
}

export function shortHash(sha256, length = 12) {
  return sha256.length > length ? `${sha256.slice(0, length)}…` : sha256;
}

export function hasInlineOffsets(ref) {
  return Number.isInteger(ref.startOffset) && Number.isInteger(ref.endOffset);
}

// ---------------------------------------------------------------------------
// Validation (the bundle may be a file dropped in by a reviewer: untrusted)

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isRange = (start, end, length) =>
  Number.isInteger(start) && Number.isInteger(end) && start >= 0 && start <= end && end <= length;
const isHigh = (code) => code >= 0xd800 && code <= 0xdbff;
const isLow = (code) => code >= 0xdc00 && code <= 0xdfff;
/** True when cutting `text` at `index` would separate a surrogate pair. */
const splitsPair = (text, index) => isHigh(text.charCodeAt(index - 1)) && isLow(text.charCodeAt(index));
/** A half-open range inside `text` that keeps every surrogate pair whole. */
const isSpan = (start, end, text) =>
  isRange(start, end, text.length) && !splitsPair(text, start) && !splitsPair(text, end);

function validateDocument(doc, at) {
  if (!isObject(doc) || typeof doc.docId !== 'string') return `${at} needs a string docId.`;
  if (!Number.isInteger(doc.latestVersion)) return `${at} needs an integer latestVersion.`;
  if (doc.withdrawalReason !== null && typeof doc.withdrawalReason !== 'string')
    return `${at}.withdrawalReason must be a string or null.`;
  if (!Array.isArray(doc.versions)) return `${at}.versions must be an array.`;
  for (const [v, version] of doc.versions.entries()) {
    const vAt = `${at}.versions[${v}]`;
    if (!isObject(version) || !Number.isInteger(version.version)) return `${vAt} needs an integer version.`;
    for (const key of ['title', 'filename', 'state', 'text'])
      if (typeof version[key] !== 'string') return `${vAt}.${key} must be a string.`;
    if (!Array.isArray(version.chunks)) return `${vAt}.chunks must be an array.`;
    for (const [c, chunk] of version.chunks.entries()) {
      const cAt = `${vAt}.chunks[${c}]`;
      if (!isObject(chunk) || typeof chunk.chunkId !== 'string' || typeof chunk.text !== 'string')
        return `${cAt} needs string chunkId and text.`;
      if (!isRange(chunk.startOffset, chunk.endOffset, version.text.length))
        return `${cAt} offsets fall outside the version text.`;
      if (version.text.slice(chunk.startOffset, chunk.endOffset) !== chunk.text)
        return `${cAt}.text does not match its offsets in the version text.`;
      if (!Array.isArray(chunk.sectionPath) || typeof chunk.sha256 !== 'string')
        return `${cAt} needs a sectionPath array and sha256 string.`;
    }
  }
  return null;
}

function validateCitation(citation, sentence, answer, bundle, at) {
  if (!isObject(citation) || !isObject(citation.ref)) return `${at} needs a ref object.`;
  const { ref } = citation;
  if (typeof ref.docId !== 'string' || typeof ref.chunkId !== 'string') return `${at}.ref needs docId and chunkId.`;
  if (typeof citation.status !== 'string' || typeof citation.checkedText !== 'string')
    return `${at} needs status and checkedText strings.`;
  if ((ref.startOffset === undefined) !== (ref.endOffset === undefined))
    return `${at}.ref must set both marker offsets or neither.`;
  if (ref.startOffset !== undefined) {
    if (!isSpan(ref.startOffset, ref.endOffset, answer))
      return `${at} marker offsets are invalid, inverted, or split a character.`;
    if (ref.startOffset < sentence.startOffset || ref.endOffset > sentence.endOffset)
      return `${at} marker offsets fall outside its sentence.`;
  }
  const { matchStart, matchEnd } = citation;
  if ((matchStart === null) !== (matchEnd === null)) return `${at} must set both match offsets or neither.`;
  if (matchStart !== null) {
    if (!isRange(matchStart, matchEnd, Number.MAX_SAFE_INTEGER)) return `${at} has invalid match offsets.`;
    // The match is only drawn inside a resolved chunk, so that chunk bounds it.
    const { chunk } = lookupSource(bundle, citation);
    if (chunk && !isSpan(matchStart, matchEnd, chunk.text))
      return `${at} match offsets fall outside its chunk or split a character.`;
  }
  return null;
}

/** Inline markers inside one sentence must not overlap. */
function checkMarkerOverlap(sentence, at) {
  const markers = sentence.citations
    .map((citation) => citation.ref)
    .filter(hasInlineOffsets)
    .sort((a, b) => a.startOffset - b.startOffset);
  for (let i = 1; i < markers.length; i += 1)
    if (markers[i].startOffset < markers[i - 1].endOffset) return `${at} has overlapping inline markers.`;
  return null;
}

function validateScenario(scenario, bundle, at) {
  if (!isObject(scenario)) return `${at} must be an object.`;
  for (const key of ['id', 'title', 'answer'])
    if (typeof scenario[key] !== 'string') return `${at}.${key} must be a string.`;
  const report = scenario.report;
  if (!isObject(report) || !Array.isArray(report.sentences)) return `${at}.report.sentences must be an array.`;
  let previousEnd = 0;
  for (const [s, sentence] of report.sentences.entries()) {
    const sAt = `${at}.report.sentences[${s}]`;
    if (!isObject(sentence) || !Number.isInteger(sentence.sentenceIndex)) return `${sAt} needs a sentenceIndex.`;
    if (!isSpan(sentence.startOffset, sentence.endOffset, scenario.answer) || sentence.startOffset < previousEnd)
      return `${sAt} offsets are out of range, out of order, or split a character.`;
    previousEnd = sentence.endOffset;
    if (!Array.isArray(sentence.citations)) return `${sAt}.citations must be an array.`;
    for (const [c, citation] of sentence.citations.entries()) {
      const error = validateCitation(citation, sentence, scenario.answer, bundle, `${sAt}.citations[${c}]`);
      if (error) return error;
    }
    const overlap = checkMarkerOverlap(sentence, sAt);
    if (overlap) return overlap;
    const claim = sentence.unsourcedClaim;
    if (claim !== null && !(isObject(claim) && Array.isArray(claim.reasons)))
      return `${sAt}.unsourcedClaim must be null or carry a reasons array.`;
  }
  for (const key of ['verifiedCount', 'issueCount', 'unsourcedClaimCount'])
    if (!Number.isInteger(report[key])) return `${at}.report.${key} must be an integer.`;
  if (typeof report.pass !== 'boolean') return `${at}.report.pass must be a boolean.`;
  return null;
}

/** Returns a human-readable error, or null when the value is a usable bundle. */
export function validateBundle(value) {
  if (!isObject(value)) return 'The file does not contain a JSON object.';
  if (value.schemaVersion !== SCHEMA_VERSION)
    return `Unsupported schemaVersion ${JSON.stringify(value.schemaVersion)}; expected ${SCHEMA_VERSION}.`;
  if (typeof value.kbId !== 'string') return 'kbId must be a string.';
  if (!Array.isArray(value.documents) || !Array.isArray(value.scenarios))
    return 'documents and scenarios must be arrays.';
  for (const [i, doc] of value.documents.entries()) {
    const error = validateDocument(doc, `documents[${i}]`);
    if (error) return error;
  }
  const ids = new Set();
  for (const [i, scenario] of value.scenarios.entries()) {
    const error = validateScenario(scenario, value, `scenarios[${i}]`);
    if (error) return error;
    if (ids.has(scenario.id)) return `Duplicate scenario id ${JSON.stringify(scenario.id)}.`;
    ids.add(scenario.id);
  }
  return null;
}

/** Parses JSON text into `{ ok: true, bundle }` or `{ ok: false, error }`. */
export function parseBundle(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return { ok: false, error: `Malformed JSON: ${error instanceof Error ? error.message : String(error)}` };
  }
  const error = validateBundle(value);
  return error ? { ok: false, error } : { ok: true, bundle: value };
}

/**
 * Serializes bundle loads (the default fetch and every picked or dropped file):
 * each call takes a new token, and only the newest call may report back, so a
 * slow earlier read can never replace what the reviewer loaded last.
 * `readText` reads the raw JSON; `onReadError` handles a failed read.
 */
export function createBundleLoader({ onBundle, onInvalid }) {
  let latest = 0;
  return async function load(label, readText, onReadError) {
    const token = (latest += 1);
    let text;
    try {
      text = await readText();
    } catch (error) {
      if (token === latest) onReadError(error);
      return;
    }
    if (token !== latest) return;
    const result = parseBundle(text);
    if (result.ok) onBundle(result.bundle, label);
    else onInvalid(result.error, label);
  };
}

// ---------------------------------------------------------------------------
// Answer reconstruction

/**
 * Splits the answer into gaps and sentences. Joining every `text` in order
 * (gap text plus each sentence part) reproduces `answer` exactly.
 */
export function segmentAnswer(answer, sentences) {
  const segments = [];
  let cursor = 0;
  for (const sentence of sentences) {
    if (sentence.startOffset > cursor)
      segments.push({ kind: 'gap', text: answer.slice(cursor, sentence.startOffset) });

    const parts = [];
    let at = sentence.startOffset;
    const indexed = sentence.citations.map((citation, citationIndex) => ({ citation, citationIndex }));
    const inline = indexed
      .filter(({ citation }) => hasInlineOffsets(citation.ref))
      .sort((a, b) => a.citation.ref.startOffset - b.citation.ref.startOffset);
    for (const { citation, citationIndex } of inline) {
      const { startOffset, endOffset } = citation.ref;
      if (startOffset < at) continue; // validateBundle rejects overlaps; this only guards unvalidated callers.
      if (startOffset > at) parts.push({ kind: 'text', text: answer.slice(at, startOffset) });
      parts.push({ kind: 'marker', text: answer.slice(startOffset, endOffset), citationIndex });
      at = endOffset;
    }
    if (sentence.endOffset > at) parts.push({ kind: 'text', text: answer.slice(at, sentence.endOffset) });

    segments.push({
      kind: 'sentence',
      sentenceIndex: sentence.sentenceIndex,
      parts,
      structuredCitationIndexes: indexed
        .filter(({ citation }) => !hasInlineOffsets(citation.ref))
        .map(({ citationIndex }) => citationIndex),
    });
    cursor = sentence.endOffset;
  }
  if (cursor < answer.length) segments.push({ kind: 'gap', text: answer.slice(cursor) });
  return segments;
}

// ---------------------------------------------------------------------------
// Source resolution: docId -> sourceVersion -> chunkId

/**
 * Resolves a citation to its source per the contract. Returns either
 * `{ kind: 'missing', requested, reason }` or
 * `{ kind: 'source', document, version, chunk, highlight, matchLabel, historical }`
 * where `highlight` is a range in `version.text` or null.
 */
function lookupSource(bundle, { ref, sourceVersion }) {
  const document = bundle.documents.find((doc) => doc.docId === ref.docId) ?? null;
  const version = sourceVersion === null ? null : document?.versions.find((v) => v.version === sourceVersion) ?? null;
  const chunk = version?.chunks.find((c) => c.chunkId === ref.chunkId) ?? null;
  return { document, version, chunk };
}

export function resolveCitation(bundle, citation) {
  const { ref, status } = citation;
  const requested = { docId: ref.docId, chunkId: ref.chunkId, version: ref.version ?? null };
  const { document, version, chunk } = lookupSource(bundle, citation);

  if (status === 'missing_source' || !document || !version || !chunk) {
    const reason =
      status === 'missing_source'
        ? 'The verifier could not resolve this reference.'
        : 'The bundle does not contain the resolved source for this citation.';
    return { kind: 'missing', requested, reason, document };
  }

  const canHighlight = status !== 'mismatch' && citation.matchStart !== null && citation.matchEnd !== null;
  const highlight = canHighlight
    ? { start: chunk.startOffset + citation.matchStart, end: chunk.startOffset + citation.matchEnd }
    : null;
  return {
    kind: 'source',
    document,
    version,
    chunk,
    highlight,
    matchLabel: highlight ? MATCH_LABELS[status] ?? 'Match' : null,
    historical: status === 'withdrawn_source' || status === 'superseded_version',
  };
}

/**
 * Cuts `text` into ordered segments tagged `plain`, `chunk` or `match`.
 * `chunkRange` and `matchRange` are `{ start, end }` in `text`, or null.
 */
export function sourceSegments(text, chunkRange, matchRange) {
  const clamp = (n) => Math.min(Math.max(n, 0), text.length);
  const points = new Set([0, text.length]);
  for (const range of [chunkRange, matchRange])
    if (range) points.add(clamp(range.start)).add(clamp(range.end));
  const sorted = [...points].sort((a, b) => a - b);

  const within = (range, start, end) => range !== null && start >= range.start && end <= range.end;
  const segments = [];
  for (let i = 0; i + 1 < sorted.length; i += 1) {
    const start = sorted[i];
    const end = sorted[i + 1];
    const role = within(matchRange, start, end) ? 'match' : within(chunkRange, start, end) ? 'chunk' : 'plain';
    segments.push({ text: text.slice(start, end), role, start, end });
  }
  return segments;
}
