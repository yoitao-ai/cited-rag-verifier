// Display text and tone classes. Every status carries a text label, never color alone.
import type { CitationVerificationStatus, ClaimTrigger, SourceState } from '../types';

export interface StatusMeta {
  readonly label: string;
  readonly explanation: string;
  /** Tailwind classes for pills and chips: text, background, and border. */
  readonly tone: string;
}

export const STATUS_META: Readonly<Record<CitationVerificationStatus, StatusMeta>> = {
  verified: {
    label: 'Verified',
    explanation: 'The active chunk contains the full normalized passage.',
    tone: 'text-emerald-900 bg-emerald-50 border-emerald-700',
  },
  partial_match: {
    label: 'Partial Match',
    // Two contract branches: a partial text match, or an exact quote (overlap 100%) that misses sentence values.
    explanation:
      'Either an active chunk matches only part of the checked passage (a contiguous run of at least two tokens covering at least half of them), or it contains the full quoted passage but the quote leaves out a number, currency, or percentage stated in the sentence.',
    tone: 'text-amber-900 bg-amber-50 border-amber-700',
  },
  mismatch: {
    label: 'Mismatch',
    explanation: 'The active source is available, but the best match falls below the partial-match threshold.',
    tone: 'text-red-900 bg-red-50 border-red-700',
  },
  missing_source: {
    label: 'Missing Source',
    explanation: 'Lookup failed for this knowledge base, document, chunk, or requested version.',
    tone: 'text-slate-800 bg-slate-100 border-slate-600 border-dashed',
  },
  withdrawn_source: {
    label: 'Withdrawn',
    explanation: 'The resolved source belongs to a withdrawn document. Any text match is historical only.',
    tone: 'text-fuchsia-900 bg-fuchsia-50 border-fuchsia-700',
  },
  superseded_version: {
    label: 'Superseded',
    explanation: 'The cited revision has been replaced by a newer version. Any text match is historical only.',
    tone: 'text-blue-900 bg-blue-50 border-blue-700',
  },
};

/** The label for a highlighted match; statuses without a highlight have none. */
export const MATCH_LABELS: Readonly<Partial<Record<CitationVerificationStatus, string>>> = {
  verified: 'Verified match',
  partial_match: 'Partial match',
  withdrawn_source: 'Historical match (withdrawn document)',
  superseded_version: 'Historical match (superseded version)',
};

export const LIFECYCLE_META: Readonly<Record<SourceState, { readonly label: string; readonly tone: string }>> = {
  active: { label: 'Active', tone: 'text-emerald-900 bg-emerald-50 border-emerald-700' },
  superseded: { label: 'Superseded', tone: 'text-blue-900 bg-blue-50 border-blue-700' },
  withdrawn: { label: 'Withdrawn', tone: 'text-fuchsia-900 bg-fuchsia-50 border-fuchsia-700' },
};

const TRIGGER_LABELS: Readonly<Record<ClaimTrigger, string>> = {
  number: 'Number',
  currency: 'Currency',
  percentage: 'Percentage',
  date: 'Date',
  sla: 'SLA',
  duration: 'Duration',
  mandatory_policy: 'Mandatory policy',
};

/** Unknown triggers from a newer generator still render, as their raw name. */
export const triggerLabel = (trigger: string): string => TRIGGER_LABELS[trigger as ClaimTrigger] ?? trigger;

export function formatPercent(ratio: number): string {
  if (!Number.isFinite(ratio)) return 'n/a';
  return `${Number((ratio * 100).toFixed(1))}%`;
}

export const shortHash = (sha256: string, length = 12): string =>
  sha256.length > length ? `${sha256.slice(0, length)}…` : sha256;
