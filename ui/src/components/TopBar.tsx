// Masthead: knowledge-base badge, custom bundle picker and drop zone, and the inline load alert.
import { useEffect, useState } from 'react';

interface TopBarProps {
  readonly kbId: string | null;
  readonly label: string | null;
  readonly notice: string | null;
  readonly onFile: (file: File | undefined) => void;
  readonly onDismissNotice: () => void;
}

/** Shows a full-page drop target while a file is dragged over the window. */
function useWindowDrop(onFile: (file: File | undefined) => void): boolean {
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    let depth = 0;
    const enter = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes('Files')) return;
      depth += 1;
      setDragging(true);
    };
    const leave = () => {
      depth = Math.max(depth - 1, 0);
      if (depth === 0) setDragging(false);
    };
    const over = (event: DragEvent) => event.preventDefault();
    const drop = (event: DragEvent) => {
      event.preventDefault();
      depth = 0;
      setDragging(false);
      onFile(event.dataTransfer?.files[0]);
    };
    const events = { dragenter: enter, dragleave: leave, dragover: over, drop } as const;
    for (const [name, handler] of Object.entries(events)) window.addEventListener(name, handler as EventListener);
    return () => {
      for (const [name, handler] of Object.entries(events)) window.removeEventListener(name, handler as EventListener);
    };
  }, [onFile]);
  return dragging;
}

export function TopBar({ kbId, label, notice, onFile, onDismissNotice }: TopBarProps) {
  const dragging = useWindowDrop(onFile);
  return (
    <>
      <header className="border-b-2 border-ink">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-end justify-between gap-4 px-4 py-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <span className="font-serif text-4xl leading-none text-accent" aria-hidden="true">
              §
            </span>
            <div className="min-w-0">
              <h1 className="font-serif text-2xl font-semibold tracking-tight sm:text-3xl">Citation Inspector</h1>
              <p className="text-sm text-muted">cited-rag-verifier · deterministic answer-to-source audit</p>
            </div>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-3 text-sm">
            <dl className="flex min-w-0 items-center gap-2 rounded border border-rule bg-white px-2.5 py-1">
              <dt className="text-xs font-semibold uppercase tracking-wider text-muted">Knowledge base</dt>
              <dd className="min-w-0 break-all font-mono font-semibold">{kbId ?? '—'}</dd>
            </dl>
            <dl className="flex min-w-0 items-center gap-2">
              <dt className="text-xs font-semibold uppercase tracking-wider text-muted">Bundle</dt>
              <dd className="min-w-0 break-all font-mono text-xs">{label ?? '—'}</dd>
            </dl>
            <label className="relative inline-flex cursor-pointer items-center rounded border border-ink bg-ink px-3 py-1.5 font-semibold text-paper hover:bg-accent focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent">
              <input
                type="file"
                accept="application/json,.json"
                className="sr-only"
                onChange={(event) => {
                  onFile(event.target.files?.[0]);
                  event.target.value = '';
                }}
              />
              Load custom bundle JSON
            </label>
          </div>
        </div>
      </header>
      {notice !== null && (
        <div
          role="alert"
          className="mx-auto mt-4 flex max-w-[1440px] items-start justify-between gap-3 border-l-4 border-red-700 bg-red-50 px-4 py-3 text-sm text-red-900 sm:mx-6"
        >
          <p className="min-w-0 break-words">{notice}</p>
          <button
            type="button"
            onClick={onDismissNotice}
            className="shrink-0 rounded border border-red-800 px-2 py-0.5 text-xs font-semibold hover:bg-red-100"
          >
            Dismiss
          </button>
        </div>
      )}
      {dragging && (
        <div className="pointer-events-none fixed inset-0 z-50 grid place-items-center bg-ink/80 p-6">
          <p className="rounded border-2 border-dashed border-paper px-6 py-8 text-center font-serif text-xl text-paper">
            Drop an InspectionBundle JSON file to inspect it
          </p>
        </div>
      )}
    </>
  );
}
