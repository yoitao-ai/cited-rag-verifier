// Scenario tablist with roving focus: ArrowLeft/ArrowRight wrap, Home/End jump.
import { useRef, type KeyboardEvent } from 'react';
import type { InspectionScenario } from '../types';
import { PassPill } from './Pills';

export const tabId = (index: number) => `scenario-tab-${index}`;

interface ScenarioTabsProps {
  readonly scenarios: readonly InspectionScenario[];
  readonly selectedIndex: number;
  readonly panelId: string;
  readonly onSelect: (index: number) => void;
}

export function ScenarioTabs({ scenarios, selectedIndex, panelId, onSelect }: ScenarioTabsProps) {
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const count = scenarios.length;

  function onKeyDown(event: KeyboardEvent, index: number) {
    const next = {
      ArrowRight: (index + 1) % count,
      ArrowLeft: (index - 1 + count) % count,
      Home: 0,
      End: count - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    onSelect(next);
    tabs.current[next]?.focus();
  }

  return (
    <div role="tablist" aria-label="Scenarios" className="flex flex-col gap-2 sm:flex-row">
      {scenarios.map((scenario, index) => {
        const selected = index === selectedIndex;
        return (
          <button
            key={scenario.id}
            ref={(el) => {
              tabs.current[index] = el;
            }}
            type="button"
            role="tab"
            id={tabId(index)}
            aria-selected={selected}
            aria-controls={panelId}
            tabIndex={selected ? 0 : -1}
            onClick={() => onSelect(index)}
            onKeyDown={(event) => onKeyDown(event, index)}
            className={`flex min-w-0 flex-1 flex-col gap-1.5 border px-3 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
              selected ? 'border-ink bg-white shadow-[inset_0_-3px_0_var(--color-accent)]' : 'border-rule bg-paper hover:bg-white'
            }`}
          >
            <span className="font-serif text-base font-semibold leading-snug">{scenario.title}</span>
            <span className="flex flex-wrap items-center justify-between gap-2">
              <span className="break-all font-mono text-xs text-muted">{scenario.id}</span>
              <PassPill pass={scenario.report.pass} />
            </span>
          </button>
        );
      })}
    </div>
  );
}
