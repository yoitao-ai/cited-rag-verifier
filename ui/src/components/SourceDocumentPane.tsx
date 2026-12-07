// Right pane: the cited source for the selected citation, or the document explorer.
import { STATUS_META } from '../lib/labels';
import { resolveCitation } from '../lib/slicing';
import type { InspectionBundle, SentenceAudit, VerifiedCitation } from '../types';
import { DocumentExplorer, type ExplorerState } from './DocumentExplorer';
import { DocumentView } from './DocumentView';
import { StatusPill } from './Pills';

export type SourceView = 'cited' | 'explorer';

interface SourceDocumentPaneProps {
  readonly bundle: InspectionBundle;
  readonly sentence: SentenceAudit | null;
  readonly citation: VerifiedCitation | null;
  readonly view: SourceView;
  readonly onViewChange: (view: SourceView) => void;
  readonly explorer: ExplorerState;
  readonly onExplorerChange: (next: ExplorerState) => void;
}

function Empty({ title, children }: { readonly title: string; readonly children: string }) {
  return (
    <div className="border border-dashed border-rule bg-white p-5">
      <p className="font-serif text-lg font-semibold">{title}</p>
      <p className="text-sm text-muted">{children}</p>
    </div>
  );
}

function CitedSource({ bundle, sentence, citation }: Pick<SourceDocumentPaneProps, 'bundle' | 'sentence' | 'citation'>) {
  if (!sentence) return <Empty title="Nothing selected">Choose a sentence or a citation in the answer audit.</Empty>;
  if (!citation)
    return (
      <Empty title="This sentence has no citation">
        {sentence.unsourcedClaim
          ? 'It contains claim triggers without a verified source. Treat it as unsupported.'
          : 'No claim triggers were detected, so no source is required.'}
      </Empty>
    );
  const resolution = resolveCitation(bundle, citation);
  return (
    <div className="min-w-0 space-y-3">
      <p className="flex flex-wrap items-center gap-2 text-sm">
        <StatusPill status={citation.status} />
        <span className="text-muted">{STATUS_META[citation.status].explanation}</span>
      </p>
      {resolution.kind === 'missing' ? (
        <div role="note" className="border-2 border-dashed border-slate-600 bg-slate-50 p-4 text-slate-900">
          <h3 className="font-serif text-lg font-semibold">Source unavailable</h3>
          <p className="text-sm">{resolution.reason} No source text is highlighted.</p>
          <dl className="mt-3 grid gap-2 text-sm">
            {(
              [
                ['Requested document', resolution.requested.docId],
                ['Requested chunk', resolution.requested.chunkId],
                ['Requested version', resolution.requested.version === null ? 'Latest' : `v${resolution.requested.version}`],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="flex flex-wrap gap-2">
                <dt className="font-semibold">{label}</dt>
                <dd className="break-all font-mono">{value}</dd>
              </div>
            ))}
          </dl>
          {resolution.document && (
            <p className="mt-2 text-xs">The document exists in this bundle, but the requested chunk or version does not.</p>
          )}
        </div>
      ) : (
        <DocumentView {...resolution} />
      )}
    </div>
  );
}

export function SourceDocumentPane(props: SourceDocumentPaneProps) {
  const { view, onViewChange } = props;
  const toggle = (value: SourceView, label: string) => (
    <button
      type="button"
      aria-pressed={view === value}
      onClick={() => onViewChange(value)}
      className="px-3 py-1 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent aria-pressed:bg-ink aria-pressed:text-paper"
    >
      {label}
    </button>
  );
  return (
    <section aria-labelledby="source-heading" className="min-w-0 space-y-4">
      <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-ink pb-2">
        <h2 id="source-heading" className="font-serif text-xl font-semibold">
          Source document
        </h2>
        <div role="group" aria-label="Source view" className="flex border border-ink">
          {toggle('cited', 'Cited source')}
          {toggle('explorer', 'Document explorer')}
        </div>
      </header>
      {view === 'cited' ? (
        <CitedSource {...props} />
      ) : (
        <DocumentExplorer bundle={props.bundle} explorer={props.explorer} onChange={props.onExplorerChange} />
      )}
    </section>
  );
}
