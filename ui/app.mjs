// Citation Inspector: state, bundle loading, scenario tabs, KPIs, and the answer pane.
import { clear, h, passPill, statusPill } from './dom.mjs';
import { createBundleLoader, formatPercent, hasInlineOffsets, segmentAnswer, statusMeta, triggerLabel } from './render.mjs';
import { renderCitedSource, renderExplorer } from './source-view.mjs';

const DEFAULT_BUNDLE_URL = '../examples/output/inspection-bundle.json';
const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

const state = {
  bundle: null,
  scenarioId: null,
  /** @type {{ sentencePos: number, citationIndex: number | null } | null} */
  selection: null,
  view: 'cited',
  explorer: { docId: null, version: null, chunkId: null },
};

// ---------------------------------------------------------------------------
// Loading

function showNotice(message) {
  const notice = $('notice');
  clear(notice).append(
    h('p', {}, message),
    h('button', { type: 'button', class: 'notice-close', onclick: () => (notice.hidden = true) }, 'Dismiss'),
  );
  notice.hidden = false;
}

const errorText = (error) => (error instanceof Error ? error.message : String(error));

// One loader for the default fetch and every picked or dropped file: only the
// most recent request may change the bundle, the notice, or the panes.
const loadBundle = createBundleLoader({
  onBundle(bundle, label) {
    $('notice').hidden = true;
    state.bundle = bundle;
    $('bundle-source').textContent = label;
    selectScenario(bundle.scenarios[0]?.id ?? null);
  },
  onInvalid: (error, label) => showNotice(`Could not load ${label}. ${error}`),
});

function loadDefaultBundle() {
  if (location.protocol === 'file:') {
    renderWelcome(
      'This page was opened directly from disk, where browsers block reading the example bundle. Run npm run ui and open the printed address, or load a bundle JSON file.',
    );
    return;
  }
  loadBundle(
    'examples/output/inspection-bundle.json',
    async () => {
      const response = await fetch(DEFAULT_BUNDLE_URL, { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.text();
    },
    (error) =>
      renderWelcome(
        `The example bundle could not be fetched (${errorText(error)}). Run npm run example:verify to generate it, or load a bundle JSON file.`,
      ),
  );
}

function loadFile(file) {
  if (!file) return;
  loadBundle(file.name, () => file.text(), (error) => showNotice(`Could not read ${file.name}: ${errorText(error)}`));
}

function renderWelcome(message) {
  clear($('answer-body')).append(
    h(
      'div',
      { class: 'empty-state' },
      h('p', { class: 'empty-title' }, 'No bundle loaded'),
      h('p', {}, message),
      h('p', { class: 'empty-fine' }, 'You can also drag and drop an InspectionBundle JSON file anywhere on this page.'),
    ),
  );
  clear($('source-body'));
}

// ---------------------------------------------------------------------------
// Selection helpers

const currentScenario = () => state.bundle?.scenarios.find((s) => s.id === state.scenarioId) ?? null;

function firstSelection(scenario) {
  const sentences = scenario?.report.sentences ?? [];
  const pos = sentences.findIndex((s) => s.citations.length > 0);
  if (pos >= 0) return { sentencePos: pos, citationIndex: 0 };
  return sentences.length ? { sentencePos: 0, citationIndex: null } : null;
}

function selectedPair() {
  const scenario = currentScenario();
  const sentence = state.selection && scenario?.report.sentences[state.selection.sentencePos];
  if (!sentence) return null;
  const citation = state.selection.citationIndex === null ? null : sentence.citations[state.selection.citationIndex] ?? null;
  return { sentence, citation };
}

function selectScenario(id) {
  state.scenarioId = id;
  state.selection = firstSelection(currentScenario());
  state.view = 'cited';
  render();
}

function select(sentencePos, citationIndex) {
  const sentence = currentScenario()?.report.sentences[sentencePos];
  state.selection = { sentencePos, citationIndex: citationIndex ?? (sentence?.citations.length ? 0 : null) };
  state.view = 'cited';
  render();
}

// ---------------------------------------------------------------------------
// Rendering

function render() {
  const focusKey = /** @type {HTMLElement | null} */ (document.activeElement)?.dataset?.focusKey;
  const bundle = state.bundle;
  if (!bundle) return;
  $('kb-id').textContent = bundle.kbId;
  renderTabs(bundle);
  renderKpis(currentScenario());
  renderAnswerPane(currentScenario());
  renderSourcePane(bundle);
  if (focusKey) document.querySelector(`[data-focus-key="${CSS.escape(focusKey)}"]`)?.focus({ preventScroll: true });
}

function renderTabs(bundle) {
  const tabs = clear($('scenario-tabs'));
  const ids = bundle.scenarios.map((s) => s.id);
  const panel = $('scenario-panel');
  panel.removeAttribute('aria-labelledby');
  bundle.scenarios.forEach((scenario, index) => {
    const selected = scenario.id === state.scenarioId;
    const tabId = `scenario-tab-${index}`;
    if (selected) panel.setAttribute('aria-labelledby', tabId);
    tabs.append(
      h(
        'button',
        {
          type: 'button',
          role: 'tab',
          id: tabId,
          class: 'scenario-tab',
          'aria-selected': String(selected),
          'aria-controls': 'scenario-panel',
          tabindex: selected ? '0' : '-1',
          'data-focus-key': `tab:${scenario.id}`,
          onclick: () => selectScenario(scenario.id),
          onkeydown: (event) => {
            const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
            if (!step) return;
            event.preventDefault();
            const next = ids[(ids.indexOf(scenario.id) + step + ids.length) % ids.length];
            selectScenario(next);
            document.querySelector(`[data-focus-key="${CSS.escape(`tab:${next}`)}"]`)?.focus();
          },
        },
        h('span', { class: 'tab-title' }, scenario.title),
        h('span', { class: 'tab-foot' }, h('span', { class: 'mono tab-id' }, scenario.id), passPill(scenario.report.pass)),
      ),
    );
  });
}

function renderKpis(scenario) {
  const kpis = clear($('kpis'));
  if (!scenario) return;
  const { verifiedCount, issueCount, unsourcedClaimCount, pass } = scenario.report;
  const cell = (label, value, tone) =>
    h('div', { class: `kpi kpi-${tone}` }, h('p', { class: 'kpi-label' }, label), h('p', { class: 'kpi-value num' }, value));
  kpis.append(
    cell('Verified', verifiedCount, 'verified'),
    cell('Citation issues', issueCount, issueCount ? 'mismatch' : 'quiet'),
    cell('Unsourced claims', unsourcedClaimCount, unsourcedClaimCount ? 'claim' : 'quiet'),
    h('div', { class: `kpi kpi-overall ${pass ? 'kpi-verified' : 'kpi-mismatch'}` }, h('p', { class: 'kpi-label' }, 'Overall'), passPill(pass)),
  );
}

const refLabel = (ref) => `${ref.docId}#${ref.chunkId}`;
const isSelected = (pos, index) => state.selection?.sentencePos === pos && state.selection.citationIndex === index;

function citationChip(citation, pos, index, variant) {
  const meta = statusMeta(citation.status);
  const kind = hasInlineOffsets(citation.ref) ? 'inline' : 'structured';
  return h(
    'button',
    {
      type: 'button',
      class: `chip chip-${variant} tone-${meta.tone}`,
      'aria-pressed': String(isSelected(pos, index)),
      'aria-label': `${kind === 'inline' ? 'Inline' : 'Structured'} citation ${refLabel(citation.ref)}: ${meta.label}`,
      'data-focus-key': `chip:${variant}:${pos}:${index}`,
      onclick: (event) => {
        event.stopPropagation();
        select(pos, index);
      },
    },
    h('span', { class: 'chip-status' }, meta.label),
    h('span', { class: 'chip-ref mono' }, variant === 'structured' ? `↳ ${refLabel(citation.ref)}` : refLabel(citation.ref)),
  );
}

function answerText(scenario) {
  const reader = h('div', { class: 'answer-text', 'aria-label': 'Original answer' });
  const sentences = scenario.report.sentences;
  for (const segment of segmentAnswer(scenario.answer, sentences)) {
    if (segment.kind === 'gap') {
      reader.append(document.createTextNode(segment.text));
      continue;
    }
    const pos = sentences.findIndex((s) => s.sentenceIndex === segment.sentenceIndex);
    const sentence = sentences[pos];
    const span = h('span', {
      class: [
        'sentence',
        state.selection?.sentencePos === pos ? 'is-selected' : '',
        sentence.unsourcedClaim ? 'has-claim' : '',
      ].join(' '),
      onclick: () => select(pos, null),
    });
    for (const part of segment.parts) {
      if (part.kind === 'text') {
        span.append(document.createTextNode(part.text));
        continue;
      }
      // The marker text wraps like ordinary prose; a short chip after it is the focusable control.
      const citation = sentence.citations[part.citationIndex];
      const meta = statusMeta(citation.status);
      const pressed = isSelected(pos, part.citationIndex);
      const choose = (event) => {
        event.stopPropagation();
        select(pos, part.citationIndex);
      };
      span.append(
        h('span', { class: `marker-text tone-${meta.tone}${pressed ? ' is-pressed' : ''}`, onclick: choose }, part.text),
        h(
          'button',
          {
            type: 'button',
            class: `marker tone-${meta.tone}`,
            'aria-pressed': String(pressed),
            'aria-label': `Citation ${refLabel(citation.ref)}: ${meta.label}`,
            'data-focus-key': `marker:${pos}:${part.citationIndex}`,
            onclick: choose,
          },
          meta.label,
        ),
      );
    }
    reader.append(span);
    for (const index of segment.structuredCitationIndexes)
      reader.append(' ', citationChip(sentence.citations[index], pos, index, 'structured'));
  }
  return reader;
}

function overlapBar(ratio) {
  const fill = h('span', { class: 'overlap-fill' });
  fill.style.setProperty('--ratio', String(Math.min(Math.max(ratio, 0), 1)));
  return h('span', { class: 'overlap-bar', 'aria-hidden': 'true' }, fill);
}

function citationDetail(pair) {
  if (!pair?.citation) return null;
  const { citation } = pair;
  const meta = statusMeta(citation.status);
  const requested = citation.ref.version === undefined ? 'Latest' : `v${citation.ref.version}`;
  const resolved = citation.sourceVersion === null ? 'Unresolved' : `v${citation.sourceVersion}`;
  const match =
    citation.matchStart === null ? 'None' : `[${citation.matchStart}, ${citation.matchEnd}) in chunk ${citation.ref.chunkId}`;
  const fact = (label, ...value) => h('div', {}, h('dt', {}, label), h('dd', {}, ...value));
  return h(
    'section',
    { class: 'detail', 'aria-labelledby': 'detail-heading' },
    h('header', { class: 'detail-head' }, h('h3', { id: 'detail-heading' }, 'Selected citation'), statusPill(citation.status)),
    h('p', { class: 'detail-explain' }, meta.explanation),
    h(
      'dl',
      { class: 'facts facts-grid' },
      fact('Reference', h('span', { class: 'mono' }, refLabel(citation.ref))),
      fact('Kind', hasInlineOffsets(citation.ref) ? 'Inline marker' : 'Structured reference'),
      fact(
        'Overlap',
        h(
          'span',
          { class: 'overlap' },
          overlapBar(citation.overlapRatio),
          h('span', { class: 'num' }, formatPercent(citation.overlapRatio)),
        ),
      ),
      fact('Version', h('span', { class: 'num' }, `Requested ${requested} · resolved ${resolved}`)),
      fact('Match span', h('span', { class: 'num' }, match)),
    ),
    h('p', { class: 'detail-label' }, citation.ref.quotedText === undefined ? 'Checked text (sentence without markers)' : 'Checked text (explicit quote)'),
    h('blockquote', { class: 'checked-text' }, citation.checkedText),
  );
}

function sentenceLedger(scenario) {
  const list = h('ol', { class: 'ledger', 'aria-label': 'Sentence audit' });
  scenario.report.sentences.forEach((sentence, pos) => {
    const current = state.selection?.sentencePos === pos;
    const claim = sentence.unsourcedClaim;
    list.append(
      h(
        'li',
        { class: `ledger-row${current ? ' is-current' : ''}${claim ? ' has-claim' : ''}` },
        h(
          'button',
          {
            type: 'button',
            class: 'ledger-sentence',
            'aria-current': current ? 'true' : null,
            'data-focus-key': `sentence:${pos}`,
            onclick: () => select(pos, null),
          },
          h('span', { class: 'ledger-index num' }, `S${sentence.sentenceIndex + 1}`),
          h('span', { class: 'ledger-text' }, sentence.text),
        ),
        h(
          'div',
          { class: 'ledger-chips' },
          sentence.citations.length
            ? sentence.citations.map((citation, index) => citationChip(citation, pos, index, 'ledger'))
            : h('span', { class: 'muted' }, 'No citations'),
        ),
        claim
          ? h(
              'div',
              { class: 'claim-badge', role: 'note' },
              h('span', { class: 'claim-title' }, h('span', { 'aria-hidden': 'true' }, '⚠ '), 'Unsourced claim'),
              h('span', { class: 'claim-why' }, 'No verified citation for:'),
              h('ul', { class: 'triggers' }, claim.reasons.map((reason) => h('li', { class: 'trigger' }, triggerLabel(reason)))),
            )
          : null,
      ),
    );
  });
  return list;
}

function renderAnswerPane(scenario) {
  const body = clear($('answer-body'));
  if (!scenario) {
    body.append(h('div', { class: 'empty-state' }, h('p', { class: 'empty-title' }, 'No scenarios'), h('p', {}, 'This bundle contains no scenarios.')));
    return;
  }
  body.append(
    h('p', { class: 'scenario-heading' }, scenario.title, h('span', { class: 'mono muted' }, ` · ${scenario.id}`)),
    h('figure', { class: 'answer-figure' }, h('figcaption', {}, 'Answer as generated'), answerText(scenario)),
    citationDetail(selectedPair()) ?? '',
    h('h3', { class: 'section-label' }, 'Sentence audit'),
    sentenceLedger(scenario),
  );
}

function renderSourcePane(bundle) {
  $('view-cited').setAttribute('aria-pressed', String(state.view === 'cited'));
  $('view-explorer').setAttribute('aria-pressed', String(state.view === 'explorer'));
  const body = $('source-body');
  if (state.view === 'cited') {
    renderCitedSource(body, bundle, selectedPair());
    return;
  }
  if (!bundle.documents.some((d) => d.docId === state.explorer.docId)) {
    const pair = selectedPair();
    const doc = bundle.documents.find((d) => d.docId === pair?.citation?.ref.docId) ?? bundle.documents[0];
    state.explorer = {
      docId: doc?.docId ?? null,
      version: pair?.citation?.sourceVersion ?? doc?.versions.at(-1)?.version ?? null,
      chunkId: null,
    };
  }
  renderExplorer(body, bundle, state.explorer, (next) => {
    state.explorer = next;
    render();
  });
}

// ---------------------------------------------------------------------------
// Wiring

function setView(view) {
  state.view = view;
  if (view === 'explorer') state.explorer = { docId: null, version: null, chunkId: null };
  if (state.bundle) render();
}

$('view-cited').addEventListener('click', () => setView('cited'));
$('view-explorer').addEventListener('click', () => setView('explorer'));
$('file-input').addEventListener('change', (event) => {
  const input = /** @type {HTMLInputElement} */ (event.target);
  loadFile(input.files?.[0]);
  input.value = '';
});

let dragDepth = 0;
const overlay = $('drop-overlay');
window.addEventListener('dragenter', (event) => {
  if (!event.dataTransfer?.types.includes('Files')) return;
  dragDepth += 1;
  overlay.hidden = false;
});
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(dragDepth - 1, 0);
  if (dragDepth === 0) overlay.hidden = true;
});
window.addEventListener('dragover', (event) => event.preventDefault());
window.addEventListener('drop', (event) => {
  event.preventDefault();
  dragDepth = 0;
  overlay.hidden = true;
  loadFile(event.dataTransfer?.files?.[0]);
});

loadDefaultBundle();
