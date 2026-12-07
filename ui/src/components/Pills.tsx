// Small labeled pills: every state is spelled out in text, never color alone.
import { LIFECYCLE_META, STATUS_META } from '../lib/labels';
import type { CitationVerificationStatus, SourceState } from '../types';

const PILL = 'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-semibold tracking-wide';

export function StatusPill({ status }: { readonly status: CitationVerificationStatus }) {
  const meta = STATUS_META[status];
  return (
    <span className={`${PILL} ${meta.tone}`}>
      <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
      {meta.label}
    </span>
  );
}

export function LifecyclePill({ state }: { readonly state: SourceState }) {
  const meta = LIFECYCLE_META[state];
  return <span className={`${PILL} ${meta.tone}`}>{meta.label}</span>;
}

export function PassPill({ pass }: { readonly pass: boolean }) {
  return (
    <span className={`${PILL} ${pass ? STATUS_META.verified.tone : STATUS_META.mismatch.tone}`}>
      {pass ? 'PASS' : 'FLAGGED'}
    </span>
  );
}
