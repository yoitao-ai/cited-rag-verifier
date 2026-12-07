// Detail drawer for the selected citation: status, versions, overlap, and the checked text.
import type { ReactNode } from 'react';
import { formatPercent, STATUS_META } from '../lib/labels';
import { hasInlineOffsets } from '../lib/slicing';
import type { VerifiedCitation } from '../types';
import { StatusPill } from './Pills';

function Fact({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-semibold uppercase tracking-wider text-muted">{label}</dt>
      <dd className="break-words">{children}</dd>
    </div>
  );
}

export function CitationDetail({ citation }: { readonly citation: VerifiedCitation }) {
  const { ref } = citation;
  const ratio = Math.min(Math.max(citation.overlapRatio, 0), 1);
  const match =
    citation.matchStart === null ? 'None' : `[${citation.matchStart}, ${citation.matchEnd}) in chunk ${ref.chunkId}`;
  return (
    <section aria-labelledby="detail-heading" className="border border-ink bg-white p-4 shadow-[4px_4px_0_var(--color-rule)]">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="detail-heading" className="font-serif text-lg font-semibold">
          Selected citation
        </h3>
        <StatusPill status={citation.status} />
      </header>
      <p className="mt-1 text-sm text-muted">{STATUS_META[citation.status].explanation}</p>
      <dl className="mt-3 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
        <Fact label="Reference">
          <span className="break-all font-mono">
            {ref.docId}#{ref.chunkId}
          </span>
        </Fact>
        <Fact label="Kind">{hasInlineOffsets(ref) ? 'Inline marker' : 'Structured reference'}</Fact>
        <Fact label="Overlap ratio">
          <span className="flex items-center gap-2">
            <span className="h-1.5 w-24 overflow-hidden rounded-full bg-stone-200" aria-hidden="true">
              <span className="block h-full bg-ink" style={{ width: `${ratio * 100}%` }} />
            </span>
            <span className="tabular-nums">{formatPercent(citation.overlapRatio)}</span>
          </span>
        </Fact>
        <Fact label="Source version">
          <span className="tabular-nums">
            Requested {ref.version === undefined ? 'latest' : `v${ref.version}`} · resolved{' '}
            {citation.sourceVersion === null ? 'none' : `v${citation.sourceVersion}`}
          </span>
        </Fact>
        <Fact label="Match span">
          <span className="tabular-nums">{match}</span>
        </Fact>
      </dl>
      <p className="mt-3 text-xs font-semibold uppercase tracking-wider text-muted">
        Checked text ({ref.quotedText === undefined ? 'sentence without markers' : 'explicit quote'})
      </p>
      <blockquote className="mt-1 whitespace-pre-wrap break-words border-l-4 border-rule pl-3 font-serif text-[15px] leading-relaxed">
        {citation.checkedText}
      </blockquote>
    </section>
  );
}
