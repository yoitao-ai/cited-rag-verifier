// Citation Inspector shell: loads bundles and owns scenario, selection, and view state.
import { useState } from 'react';
import { AnswerAuditPane, type Selection } from './components/AnswerAuditPane';
import type { ExplorerState } from './components/DocumentExplorer';
import { ScenarioTabs, tabId } from './components/ScenarioTabs';
import { SourceDocumentPane, type SourceView } from './components/SourceDocumentPane';
import { SummaryKpiStrip } from './components/SummaryKpiStrip';
import { TopBar } from './components/TopBar';
import { useBundleLoader } from './hooks/useBundleLoader';
import type { InspectionBundle, InspectionScenario } from './types';

const PANEL_ID = 'scenario-panel';

/** The first cited sentence and its first citation, else the first sentence. */
function firstSelection(scenario: InspectionScenario | undefined): Selection | null {
  const sentences = scenario?.report.sentences ?? [];
  const pos = sentences.findIndex((s) => s.citations.length > 0);
  if (pos >= 0) return { sentencePos: pos, citationIndex: 0 };
  return sentences.length ? { sentencePos: 0, citationIndex: null } : null;
}

function Inspector({ bundle }: { readonly bundle: InspectionBundle }) {
  const [scenarioIndex, setScenarioIndex] = useState(0);
  const [selection, setSelection] = useState(() => firstSelection(bundle.scenarios[0]));
  const [view, setView] = useState<SourceView>('cited');
  const [explorer, setExplorer] = useState<ExplorerState>({ docId: null, version: null, chunkId: null });

  const scenario = bundle.scenarios[scenarioIndex];
  if (!scenario)
    return <p className="mx-auto max-w-[1440px] px-4 py-10 text-muted sm:px-6">This bundle contains no scenarios.</p>;
  const sentence = selection ? (scenario.report.sentences[selection.sentencePos] ?? null) : null;
  const citation = sentence && selection?.citationIndex != null ? (sentence.citations[selection.citationIndex] ?? null) : null;

  function selectScenario(index: number) {
    setScenarioIndex(index);
    setSelection(firstSelection(bundle.scenarios[index]));
    setView('cited');
  }

  function select(sentencePos: number, citationIndex: number | null) {
    const count = scenario?.report.sentences[sentencePos]?.citations.length ?? 0;
    setSelection({ sentencePos, citationIndex: citationIndex ?? (count ? 0 : null) });
    setView('cited');
  }

  function changeView(next: SourceView) {
    // Open the explorer on the cited document and revision, else the first document's latest.
    if (next === 'explorer') {
      const doc = bundle.documents.find((d) => d.docId === citation?.ref.docId) ?? bundle.documents[0];
      const cited = doc?.versions.some((v) => v.version === citation?.sourceVersion);
      setExplorer({
        docId: doc?.docId ?? null,
        version: cited ? (citation?.sourceVersion ?? null) : (doc?.versions.at(-1)?.version ?? null),
        chunkId: cited ? (citation?.ref.chunkId ?? null) : null,
      });
    }
    setView(next);
  }

  return (
    <main className="mx-auto max-w-[1440px] space-y-5 px-4 py-5 sm:px-6">
      <ScenarioTabs scenarios={bundle.scenarios} selectedIndex={scenarioIndex} panelId={PANEL_ID} onSelect={selectScenario} />
      {/* Focusable per the W3C Tabs pattern: its first content (the KPI strip) has no focusable element. */}
      <div
        role="tabpanel"
        id={PANEL_ID}
        tabIndex={0}
        aria-labelledby={tabId(scenarioIndex)}
        className="space-y-5 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
      >
        <SummaryKpiStrip report={scenario.report} />
        <div className="grid gap-8 lg:grid-cols-2">
          <AnswerAuditPane scenario={scenario} selection={selection} onSelect={select} />
          <SourceDocumentPane
            bundle={bundle}
            sentence={sentence}
            citation={citation}
            view={view}
            onViewChange={changeView}
            explorer={explorer}
            onExplorerChange={setExplorer}
          />
        </div>
      </div>
    </main>
  );
}

export function App() {
  const { bundle, generation, label, notice, welcome, loadFile, dismissNotice } = useBundleLoader();
  return (
    <div className="min-h-screen overflow-x-hidden">
      {bundle && (
        <a
          href={`#${PANEL_ID}`}
          // Move focus explicitly: following a fragment alone can leave focus on <body>.
          onClick={(event) => {
            event.preventDefault();
            document.getElementById(PANEL_ID)?.focus();
          }}
          className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:bg-white focus:p-2"
        >
          Skip to scenario
        </a>
      )}
      <TopBar kbId={bundle?.kbId ?? null} label={label} notice={notice} onFile={loadFile} onDismissNotice={dismissNotice} />
      {bundle ? (
        // A new bundle remounts the inspector so no stale selection survives.
        <Inspector key={generation} bundle={bundle} />
      ) : (
        <div className="mx-auto max-w-[1440px] px-4 py-10 sm:px-6">
          <div className="max-w-2xl border border-dashed border-rule bg-white p-6">
            <p className="font-serif text-xl font-semibold">{welcome ? 'No bundle loaded' : 'Loading inspection bundle…'}</p>
            {welcome && <p className="mt-2 text-sm">{welcome}</p>}
            <p className="mt-2 text-sm text-muted">You can also drag and drop an InspectionBundle JSON file anywhere on this page.</p>
          </div>
        </div>
      )}
      <footer className="mx-auto max-w-[1440px] border-t border-rule px-4 py-4 text-xs text-muted sm:px-6">
        Offsets are UTF-16 half-open ranges sliced from the unmodified bundle strings. Generate a bundle with{' '}
        <code className="font-mono">npm run example:verify</code>; see <code className="font-mono">docs/FRONTEND_CONTRACT.md</code>.
      </footer>
    </div>
  );
}
