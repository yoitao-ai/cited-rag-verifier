// One document revision: header, lifecycle banner, chunk metadata, and the full
// text with the chunk shaded and the match marked. Scrolls the match into view.
import { useEffect, useRef, type ReactNode } from 'react';
import { shortHash } from '../lib/labels';
import { sourceSegments } from '../lib/slicing';
import type { DocumentChunk, DocumentRecord, DocumentVersion, Range } from '../types';
import { LifecyclePill } from './Pills';

export interface DocumentViewProps {
  readonly document: DocumentRecord;
  readonly version: DocumentVersion;
  readonly chunk: DocumentChunk | null;
  readonly highlight: Range | null;
  readonly matchLabel: string | null;
  readonly historical: boolean;
  /** Explorer controls; their presence means the reader is browsing, not auditing. */
  readonly controls?: ReactNode;
}

function LifecycleBanner({ document, version, historicalMatch }: {
  readonly document: DocumentRecord;
  readonly version: DocumentVersion;
  readonly historicalMatch: boolean;
}) {
  const older = version.version < document.latestVersion;
  const matchNote = historicalMatch && (
    <p className="mt-1 text-sm">
      <span className="rounded border border-current px-1.5 text-xs font-semibold uppercase tracking-wide">Historical match</span>{' '}
      The highlighted text matched a revision that is no longer current.
    </p>
  );
  if (version.state === 'withdrawn' || document.withdrawalReason !== null) {
    return (
      <div role="note" className="border-2 border-fuchsia-800 bg-fuchsia-50 px-4 py-3 text-fuchsia-950">
        <p className="font-serif text-lg font-semibold">Withdrawn document</p>
        <p className="text-sm">
          Reason: <q className="font-semibold">{document.withdrawalReason ?? 'No reason recorded.'}</q>
        </p>
        <p className="mt-1 text-xs">
          {older
            ? `Showing historical revision v${version.version}; the last revision was v${document.latestVersion}. Text is kept for inspection only.`
            : 'Historical text is kept for inspection only and must not be cited as current policy.'}
        </p>
        {matchNote}
      </div>
    );
  }
  if (version.state === 'superseded' || older) {
    return (
      <div role="note" className="border-2 border-blue-800 bg-blue-50 px-4 py-3 text-blue-950">
        <p className="font-serif text-lg font-semibold">Superseded revision</p>
        <p className="text-sm tabular-nums">
          Cited revision <strong>v{version.version}</strong> · latest revision <strong>v{document.latestVersion}</strong>. Answers
          should cite the latest revision.
        </p>
        {matchNote}
      </div>
    );
  }
  return null;
}

function ChunkMeta({ chunk }: { readonly chunk: DocumentChunk }) {
  const crumbs = chunk.sectionPath.length ? chunk.sectionPath : ['(document root)'];
  return (
    <div className="space-y-2 text-sm">
      <nav aria-label="Section path">
        <ol className="flex flex-wrap items-center gap-1 text-muted">
          {crumbs.map((part, index) => (
            <li key={index} className="flex min-w-0 items-center gap-1">
              {index > 0 && <span aria-hidden="true">›</span>}
              <span className="break-words font-semibold text-ink">{part}</span>
            </li>
          ))}
        </ol>
      </nav>
      <dl className="flex flex-wrap gap-x-5 gap-y-1 text-xs">
        <div className="flex gap-1.5">
          <dt className="text-muted">Chunk</dt>
          <dd className="font-mono">{chunk.chunkId}</dd>
        </div>
        <div className="flex gap-1.5">
          <dt className="text-muted">Range</dt>
          <dd className="font-mono tabular-nums">
            [{chunk.startOffset}, {chunk.endOffset})
          </dd>
        </div>
        <div className="flex gap-1.5">
          <dt className="text-muted">SHA-256</dt>
          <dd className="font-mono" title={chunk.sha256}>
            {shortHash(chunk.sha256)}
          </dd>
        </div>
      </dl>
    </div>
  );
}

const MARK = 'rounded-sm bg-amber-200 text-ink shadow-[0_0_0_2px_var(--color-amber-200)]';
const HISTORICAL_MARK = 'rounded-sm bg-fuchsia-100 text-ink outline-2 outline-dashed outline-fuchsia-800';

export function DocumentView({ document, version, chunk, highlight, matchLabel, historical, controls }: DocumentViewProps) {
  const textRef = useRef<HTMLDivElement>(null);
  const targetRef = useRef<HTMLElement>(null);
  const chunkRange = chunk ? { start: chunk.startOffset, end: chunk.endOffset } : null;
  const segments = sourceSegments(version.text, chunkRange, highlight);
  const targetRole = highlight ? 'match' : 'chunk';
  const targetIndex = segments.findIndex((segment) => segment.role === targetRole);

  // Scroll the match (or, without one, the chunk) into view inside the text pane only.
  useEffect(() => {
    const container = textRef.current;
    const target = targetRef.current;
    if (!container || !target) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    container.scrollTo?.({ top: Math.max(target.offsetTop - container.clientHeight / 3, 0), behavior: reduced ? 'auto' : 'smooth' });
  }, [document.docId, version.version, chunk?.chunkId, highlight?.start, highlight?.end]);

  return (
    <div className="min-w-0 space-y-3">
      <header>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <h3 className="min-w-0 break-words font-serif text-xl font-semibold">{version.title}</h3>
          <LifecyclePill state={version.state} />
        </div>
        <p className="mt-1 flex flex-wrap gap-x-2 text-xs text-muted">
          <span className="break-all font-mono">{version.filename}</span>
          <span aria-hidden="true">·</span>
          <span className="break-all font-mono">{document.docId}</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">
            Revision v{version.version} of v{document.latestVersion}
          </span>
        </p>
      </header>
      <LifecycleBanner document={document} version={version} historicalMatch={historical && highlight !== null} />
      {controls}
      {chunk && <ChunkMeta chunk={chunk} />}
      <ul aria-label="Highlight legend" className="flex flex-wrap gap-4 text-xs">
        {chunk && (
          <li className="flex items-center gap-1.5">
            <span className="size-3 border border-stone-400 bg-stone-200" aria-hidden="true" />
            Referenced chunk
          </li>
        )}
        {matchLabel ? (
          <li className="flex items-center gap-1.5 font-semibold">
            <span className={`size-3 ${historical ? HISTORICAL_MARK : MARK}`} aria-hidden="true" />
            {matchLabel}
          </li>
        ) : (
          chunk && !controls && <li className="text-muted">No match highlight</li>
        )}
      </ul>
      <div
        ref={textRef}
        tabIndex={0}
        aria-label={`Full text of ${version.title}`}
        className="relative max-h-[60vh] overflow-y-auto whitespace-pre-wrap break-words border border-rule bg-white p-4 font-serif text-[15px] leading-relaxed lg:max-h-[70vh]"
      >
        {segments.map((segment, index) => {
          const ref = index === targetIndex ? targetRef : undefined;
          if (segment.role === 'plain') return <span key={index}>{segment.text}</span>;
          if (segment.role === 'chunk')
            return (
              <span key={index} ref={ref} className="bg-stone-200/70 box-decoration-clone">
                {segment.text}
              </span>
            );
          return (
            <span key={index}>
              <span className="sr-only">[{matchLabel} begins] </span>
              <mark ref={ref} data-testid="source-match" className={`box-decoration-clone ${historical ? HISTORICAL_MARK : MARK}`}>
                {segment.text}
              </mark>
              <span className="sr-only"> [{matchLabel} ends]</span>
            </span>
          );
        })}
      </div>
    </div>
  );
}
