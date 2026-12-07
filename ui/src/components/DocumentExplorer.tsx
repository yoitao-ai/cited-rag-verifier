// Browse every document revision in the bundle and shade any chunk.
import type { InspectionBundle } from '../types';
import { DocumentView } from './DocumentView';
import { LIFECYCLE_META } from '../lib/labels';

export interface ExplorerState {
  readonly docId: string | null;
  readonly version: number | null;
  readonly chunkId: string | null;
}

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

export function DocumentExplorer({
  bundle,
  explorer,
  onChange,
}: {
  readonly bundle: InspectionBundle;
  readonly explorer: ExplorerState;
  readonly onChange: (next: ExplorerState) => void;
}) {
  if (bundle.documents.length === 0) return <p className="text-sm text-muted">This bundle does not contain any source documents.</p>;
  const document = bundle.documents.find((d) => d.docId === explorer.docId);
  const version = document?.versions.find((v) => v.version === explorer.version);
  const chunk = version?.chunks.find((c) => c.chunkId === explorer.chunkId) ?? null;
  return (
    <div className="min-w-0 space-y-4">
      <ul aria-label="Documents and versions" className="divide-y divide-rule border-y border-rule">
        {bundle.documents.map((doc) => (
          <li key={doc.docId} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <p className="min-w-0 text-sm">
              <span className="font-semibold">{doc.versions.at(-1)?.title ?? doc.docId}</span>{' '}
              <span className="break-all font-mono text-xs text-muted">{doc.docId}</span>
            </p>
            <div className="flex flex-wrap gap-1.5">
              {doc.versions.map((v) => {
                const pressed = explorer.docId === doc.docId && explorer.version === v.version;
                return (
                  <button
                    key={v.version}
                    type="button"
                    aria-pressed={pressed}
                    onClick={() => onChange({ docId: doc.docId, version: v.version, chunkId: null })}
                    className={`rounded border px-2 py-0.5 text-xs ${LIFECYCLE_META[v.state].tone} ${FOCUS} ${
                      pressed ? 'ring-2 ring-ink ring-offset-1' : ''
                    }`}
                  >
                    <span className="font-semibold tabular-nums">v{v.version}</span> {LIFECYCLE_META[v.state].label}
                  </button>
                );
              })}
            </div>
          </li>
        ))}
      </ul>
      {document && version ? (
        <DocumentView
          document={document}
          version={version}
          chunk={chunk}
          highlight={null}
          matchLabel={null}
          historical={false}
          controls={
            <div role="group" aria-label="Highlight a chunk" className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted">Chunks</span>
              {version.chunks.map((c) => (
                <button
                  key={c.chunkId}
                  type="button"
                  aria-pressed={c.chunkId === explorer.chunkId}
                  title={c.sectionPath.join(' › ')}
                  onClick={() => onChange({ ...explorer, chunkId: c.chunkId === explorer.chunkId ? null : c.chunkId })}
                  className={`rounded border border-rule bg-white px-2 py-0.5 font-mono text-xs ${FOCUS} aria-pressed:border-ink aria-pressed:bg-stone-200`}
                >
                  {c.chunkId}
                </button>
              ))}
            </div>
          }
        />
      ) : (
        <p className="text-sm text-muted">Select a document version to read its full text.</p>
      )}
    </div>
  );
}
