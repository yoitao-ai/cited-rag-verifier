// Left pane: the answer rebuilt verbatim, the per-sentence audit ledger, and the citation drawer.
import { Fragment } from 'react';
import { STATUS_META, triggerLabel } from '../lib/labels';
import { hasInlineOffsets, segmentAnswer } from '../lib/slicing';
import type { InspectionScenario, VerifiedCitation } from '../types';
import { CitationDetail } from './CitationDetail';

export interface Selection {
  readonly sentencePos: number;
  readonly citationIndex: number | null;
}

interface AnswerAuditPaneProps {
  readonly scenario: InspectionScenario;
  readonly selection: Selection | null;
  /** A null citation index selects the sentence's first citation, if any. */
  readonly onSelect: (sentencePos: number, citationIndex: number | null) => void;
}

const refLabel = (citation: VerifiedCitation) => `${citation.ref.docId}#${citation.ref.chunkId}`;
const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

function CitationChip({
  citation,
  pressed,
  onClick,
}: {
  readonly citation: VerifiedCitation;
  readonly pressed: boolean;
  readonly onClick: () => void;
}) {
  const meta = STATUS_META[citation.status];
  const kind = hasInlineOffsets(citation.ref) ? 'Inline' : 'Structured';
  return (
    <button
      type="button"
      aria-pressed={pressed}
      aria-label={`${kind} citation ${refLabel(citation)}: ${meta.label}`}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      className={`inline-flex max-w-full items-center gap-1.5 rounded border px-2 py-0.5 text-left text-xs ${meta.tone} ${FOCUS} ${
        pressed ? 'ring-2 ring-ink ring-offset-1' : ''
      }`}
    >
      <span className="font-semibold">{meta.label}</span>
      <span className="min-w-0 break-all font-mono">
        {kind === 'Structured' ? '↳ ' : ''}
        {refLabel(citation)}
      </span>
    </button>
  );
}

function AnswerText({ scenario, selection, onSelect }: AnswerAuditPaneProps) {
  const { sentences } = scenario.report;
  const isPressed = (pos: number, index: number) => selection?.sentencePos === pos && selection.citationIndex === index;
  return (
    <div aria-label="Original answer" className="whitespace-pre-wrap break-words font-serif text-[17px] leading-[1.9]">
      {segmentAnswer(scenario.answer, sentences).map((segment, key) => {
        if (segment.kind === 'gap') return <Fragment key={key}>{segment.text}</Fragment>;
        const pos = segment.position;
        const sentence = sentences[pos]!;
        const choose = (index: number) => () => onSelect(pos, index);
        return (
          <Fragment key={key}>
          <span
            onClick={() => onSelect(pos, null)}
            className={`cursor-pointer rounded-sm decoration-amber-600 decoration-2 underline-offset-4 ${
              selection?.sentencePos === pos ? 'bg-amber-100/70 box-decoration-clone' : ''
            } ${sentence.unsourcedClaim ? 'underline decoration-wavy' : ''}`}
          >
            {segment.parts.map((part, p) => {
              if (part.kind === 'text') return <Fragment key={p}>{part.text}</Fragment>;
              const citation = sentence.citations[part.citationIndex]!;
              const meta = STATUS_META[citation.status];
              const pressed = isPressed(pos, part.citationIndex);
              return (
                <Fragment key={p}>
                <span
                  onClick={(event) => {
                    event.stopPropagation();
                    choose(part.citationIndex)();
                  }}
                  className={`break-all rounded-sm px-0.5 font-mono text-[13px] ${meta.tone} ${pressed ? 'outline-2 outline-ink' : ''}`}
                >
                  {part.text}
                </span>
                <button
                  type="button"
                  aria-pressed={pressed}
                  aria-label={`Citation ${refLabel(citation)}: ${meta.label}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    choose(part.citationIndex)();
                  }}
                  className={`mx-0.5 inline-block rounded-full border px-1.5 align-[0.15em] font-sans text-[11px] font-semibold leading-4 ${meta.tone} ${FOCUS} ${
                    pressed ? 'ring-2 ring-ink ring-offset-1' : ''
                  }`}
                >
                  {meta.label}
                </button>
                </Fragment>
              );
            })}
          </span>
          {/* Spacing is margin, not text, so the answer's text content stays verbatim. */}
          {segment.structuredCitationIndexes.map((index) => (
            <span key={index} className="ml-1.5 inline-block">
              <CitationChip citation={sentence.citations[index]!} pressed={isPressed(pos, index)} onClick={choose(index)} />
            </span>
          ))}
          </Fragment>
        );
      })}
    </div>
  );
}

function SentenceLedger({ scenario, selection, onSelect }: AnswerAuditPaneProps) {
  return (
    <ol aria-label="Sentence audit" className="divide-y divide-rule border-y border-rule">
      {scenario.report.sentences.map((sentence, pos) => {
        const current = selection?.sentencePos === pos;
        const claim = sentence.unsourcedClaim;
        return (
          <li key={pos} className={`space-y-2 py-3 pl-3 ${current ? 'border-l-4 border-ink bg-white' : 'border-l-4 border-transparent'}`}>
            <button
              type="button"
              aria-current={current ? 'true' : undefined}
              onClick={() => onSelect(pos, null)}
              className={`flex w-full min-w-0 gap-3 text-left ${FOCUS}`}
            >
              <span className="shrink-0 font-mono text-xs font-semibold text-muted tabular-nums">S{sentence.sentenceIndex + 1}</span>
              <span className="min-w-0 whitespace-pre-wrap break-words text-sm">{sentence.text}</span>
            </button>
            <div className="flex flex-wrap gap-1.5 pl-8">
              {sentence.citations.length === 0 ? (
                <span className="text-xs text-muted">No citations</span>
              ) : (
                sentence.citations.map((citation, index) => (
                  <CitationChip
                    key={index}
                    citation={citation}
                    pressed={current && selection?.citationIndex === index}
                    onClick={() => onSelect(pos, index)}
                  />
                ))
              )}
            </div>
            {claim && (
              <div role="note" className="ml-8 border-l-4 border-amber-600 bg-amber-50 px-3 py-2 text-sm text-amber-950">
                <p className="font-semibold">
                  <span aria-hidden="true">⚠ </span>Unsourced claim
                </p>
                <p className="text-xs">No verified citation supports this sentence. Triggers:</p>
                <ul className="mt-1 flex flex-wrap gap-1.5" aria-label="Claim triggers">
                  {claim.reasons.map((reason) => (
                    <li key={reason} className="rounded-full border border-amber-700 bg-white px-2 py-0.5 text-xs font-semibold">
                      {triggerLabel(reason)}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

export function AnswerAuditPane(props: AnswerAuditPaneProps) {
  const { scenario, selection } = props;
  const selected = selection ? scenario.report.sentences[selection.sentencePos] : undefined;
  const citation = selected && selection?.citationIndex != null ? selected.citations[selection.citationIndex] : undefined;
  return (
    <section aria-labelledby="answer-heading" className="min-w-0 space-y-5">
      <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-ink pb-2">
        <h2 id="answer-heading" className="font-serif text-xl font-semibold">
          AI answer audit
        </h2>
        <p className="text-xs text-muted">Select a sentence or citation to inspect its source.</p>
      </header>
      <figure className="border border-rule bg-white p-4 sm:p-5">
        <figcaption className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">Answer as generated</figcaption>
        <AnswerText {...props} />
      </figure>
      {citation && <CitationDetail citation={citation} />}
      <div>
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">Sentence audit</h3>
        <SentenceLedger {...props} />
      </div>
    </section>
  );
}
