import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { App } from './App';
import { createInspectionBundle, example, exampleText, InMemoryKnowledgeStore } from './testing';

function deferred() {
  let resolve!: (text: string) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<string>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
}

/** Stubs the default bundle fetch; `body` resolves to the JSON text or rejects. */
function stubFetch(body: Promise<string>) {
  const fetchMock = vi.fn(async () => ({ ok: true, status: 200, text: () => body }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const jsonFile = (name: string, value: unknown) => new File([JSON.stringify(value)], name, { type: 'application/json' });
const picker = () => screen.getByLabelText('Load custom bundle JSON');
const sourcePane = () => screen.getByRole('region', { name: 'Source document' });
const answerPane = () => screen.getByRole('region', { name: 'AI answer audit' });

async function renderExample() {
  stubFetch(Promise.resolve(exampleText));
  const user = userEvent.setup();
  render(<App />);
  await screen.findByRole('tab', { name: /Grounded dispatch/ });
  return user;
}

let scrollTo: ReturnType<typeof vi.fn>;
beforeEach(() => {
  scrollTo = vi.fn();
  Element.prototype.scrollTo = scrollTo as unknown as typeof Element.prototype.scrollTo;
});
afterEach(() => vi.unstubAllGlobals());

describe('Citation Inspector', () => {
  test('shows the KB badge, KPI strip, and the verbatim answer', async () => {
    await renderExample();
    expect(screen.getByText(example.kbId)).toBeInTheDocument();
    const kpis = screen.getByRole('region', { name: 'Scenario summary' });
    expect(within(kpis).getByText('Verified').nextSibling).toHaveTextContent('2');
    expect(within(kpis).getByText('Citation Issues')).toBeInTheDocument();
    expect(within(kpis).getByText('Unsourced Claims')).toBeInTheDocument();
    expect(within(kpis).getByText('PASS')).toBeInTheDocument();
    // Marker text wraps inline; the status chips beside each marker are separate buttons.
    const answer = screen.getByLabelText('Original answer').cloneNode(true) as HTMLElement;
    for (const button of answer.querySelectorAll('button')) button.remove();
    expect(answer.textContent).toBe(example.scenarios[0]!.answer);
  });

  test('clicking a citation highlights its exact match in the source pane and scrolls to it', async () => {
    const user = await renderExample();
    const grounded = example.scenarios[0]!;
    const citation = grounded.report.sentences[1]!.citations[0]!;
    await user.click(within(answerPane()).getByRole('button', { name: `Citation refunds#v1-2: Verified` }));

    const doc = example.documents.find((d) => d.docId === 'refunds')!;
    const chunk = doc.versions[0]!.chunks.find((c) => c.chunkId === 'v1-2')!;
    expect(screen.getByTestId('source-match').textContent).toBe(chunk.text.slice(citation.matchStart!, citation.matchEnd!));
    expect(within(sourcePane()).getByText('Verified match')).toBeInTheDocument();
    expect(within(sourcePane()).getByRole('heading', { name: doc.versions[0]!.title })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `Citation refunds#v1-2: Verified` })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(citation.checkedText, { selector: 'blockquote' })).toBeInTheDocument();
    expect(scrollTo).toHaveBeenCalled();
  });

  test('superseded and withdrawn sources show their banners and historical match labels', async () => {
    const user = await renderExample();
    await user.click(screen.getByRole('tab', { name: /Superseded and withdrawn/ }));
    expect(within(sourcePane()).getByText('Superseded revision')).toBeInTheDocument();
    expect(within(sourcePane()).getByText('Historical match (superseded version)')).toBeInTheDocument();

    const [inlineChip] = within(answerPane()).getAllByRole('button', { name: 'Structured citation legacy-cold-chain#v1-1: Withdrawn' });
    await user.click(inlineChip!);
    expect(within(sourcePane()).getByText('Withdrawn document')).toBeInTheDocument();
    expect(within(sourcePane()).getByText('The pilot service has ended.')).toBeInTheDocument();
    expect(within(sourcePane()).getByText('Historical match')).toBeInTheDocument();
    expect(within(answerPane()).getAllByText('Mandatory policy').length).toBeGreaterThan(0);
  });

  test('arrow, Home, and End keys move scenario tabs and relabel the tabpanel', async () => {
    const user = await renderExample();
    const tabs = screen.getAllByRole('tab');
    const panel = screen.getByRole('tabpanel');
    expect(tabs.every((tab) => tab.getAttribute('aria-controls') === panel.id)).toBe(true);
    expect(panel).toHaveAttribute('aria-labelledby', tabs[0]!.id);

    tabs[0]!.focus();
    await user.keyboard('{ArrowRight}');
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true');
    expect(tabs[1]).toHaveFocus();
    expect(panel).toHaveAttribute('aria-labelledby', tabs[1]!.id);
    await user.keyboard('{End}');
    expect(panel).toHaveAttribute('aria-labelledby', tabs[2]!.id);
    await user.keyboard('{ArrowRight}');
    expect(tabs[0]).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(tabs[2]).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{Home}');
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(tabs.map((tab) => tab.tabIndex)).toEqual([0, -1, -1]);
  });

  test('the document explorer browses every document revision', async () => {
    const user = await renderExample();
    await user.click(screen.getByRole('button', { name: 'Document explorer' }));
    const versions = within(sourcePane()).getByRole('list', { name: 'Documents and versions' });
    await user.click(within(versions).getByRole('button', { name: 'v1 Withdrawn' }));
    expect(within(sourcePane()).getByText('Withdrawn document')).toBeInTheDocument();
    await user.click(within(versions).getByRole('button', { name: 'v1 Superseded' }));
    expect(within(sourcePane()).getByText('Superseded revision')).toBeInTheDocument();
  });

  test('a missing source shows the requested IDs without any highlight', async () => {
    const store = new InMemoryKnowledgeStore();
    await store.ingestDocument('kb', { docId: 'guide', filename: 'guide.txt', content: 'Claims close after 14 days.' });
    const bundle = createInspectionBundle(store, 'kb', [
      { id: 'missing', title: 'Missing', answer: 'Claims close after 14 days [guide#v3-1].' },
    ]);
    const user = await renderExample();
    await user.upload(picker(), jsonFile('missing.json', bundle));
    await within(sourcePane()).findByText('Source unavailable');
    expect(within(sourcePane()).getByText('guide')).toBeInTheDocument();
    expect(within(sourcePane()).getByText('v3-1')).toBeInTheDocument();
    expect(within(sourcePane()).getByText('Latest')).toBeInTheDocument();
    expect(screen.queryByTestId('source-match')).toBeNull();
  });

  test('renders angle-bracket titles and text strictly as literal text', async () => {
    const hostile = '<script>alert(1)</script><img src=x onerror=alert(2)>';
    const store = new InMemoryKnowledgeStore();
    await store.ingestDocument('kb', {
      docId: 'tags',
      filename: 'tags.html',
      content: '<h1>Labels</h1><p>Wrap names in &lt;script&gt; tags &amp; quotes.</p>',
    });
    const bundle = createInspectionBundle(store, 'kb', [
      { id: 'xss', title: hostile, answer: `Wrap names in <script> tags & quotes [tags#v1-1].` },
    ]);
    const user = await renderExample();
    await user.upload(picker(), jsonFile('hostile.json', bundle));
    await screen.findByRole('tab', { name: new RegExp('alert\\(1\\)') });
    expect(screen.getByRole('tab').textContent).toContain(hostile);
    expect(screen.getByLabelText('Original answer').textContent).toContain('<script> tags');
    expect(screen.getByLabelText(/^Full text of/).textContent).toContain('<script>');
    expect(document.body.querySelector('script, img')).toBeNull();
  });

  test('an invalid custom file shows an inline alert and keeps the current bundle', async () => {
    const user = await renderExample();
    await user.upload(picker(), new File(['{"schemaVersion": 2}'], 'future.json', { type: 'application/json' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load future.json. Unsupported schemaVersion 2');
    expect(screen.getByRole('tab', { name: /Grounded dispatch/ })).toBeInTheDocument();
  });
});

describe('default fetch versus a dropped file (loadToken)', () => {
  test.each([false, true])('a late default response never replaces the custom bundle (fail=%s)', async (failDefault) => {
    const slow = deferred();
    stubFetch(slow.promise);
    const user = userEvent.setup();
    render(<App />);
    await user.upload(picker(), jsonFile('custom.json', { ...example, kbId: 'custom-kb' }));
    await screen.findByText('custom-kb');

    if (failDefault) slow.reject(new Error('HTTP 500'));
    else slow.resolve(JSON.stringify({ ...example, kbId: 'default-kb' }));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(screen.getByText('custom-kb')).toBeInTheDocument();
    expect(screen.queryByText('default-kb')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText('No bundle loaded')).toBeNull();
  });

  test('a failed default fetch shows the welcome message', async () => {
    stubFetch(Promise.reject(new Error('HTTP 404')));
    render(<App />);
    await waitFor(() => expect(screen.getByText('No bundle loaded')).toBeInTheDocument());
    expect(screen.getByText(/HTTP 404/)).toBeInTheDocument();
  });
});

describe('source hygiene', () => {
  test('no component writes markup through HTML sinks', () => {
    const sources = import.meta.glob(['./**/*.{ts,tsx}', '!./**/*.test.{ts,tsx}'], {
      query: '?raw',
      import: 'default',
      eager: true,
    }) as Record<string, string>;
    expect(Object.keys(sources).length).toBeGreaterThan(10);
    for (const [file, source] of Object.entries(sources))
      expect(source, file).not.toMatch(/dangerouslySetInnerHTML|innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  });
});
