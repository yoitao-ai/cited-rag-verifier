// Right pane: the cited source with exact highlights, and the document explorer.
import { clear, h, lifecyclePill, srOnly, statusPill } from './dom.mjs';
import { resolveCitation, shortHash, sourceSegments, statusMeta } from './render.mjs';

const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function emptyState(title, body) {
  return h('div', { class: 'empty-state' }, h('p', { class: 'empty-title' }, title), h('p', {}, body));
}

function lifecycleBanner(document, version) {
  const newer = version.version < document.latestVersion;
  if (version.state === 'withdrawn' || document.withdrawalReason !== null) {
    return h(
      'div',
      { class: 'banner banner-withdrawn', role: 'note' },
      h('p', { class: 'banner-title' }, 'Withdrawn document'),
      h('p', {}, 'Reason: ', h('span', { class: 'banner-quote' }, document.withdrawalReason ?? 'No reason recorded.')),
      h(
        'p',
        { class: 'banner-fine' },
        newer
          ? `Showing historical revision v${version.version}; the last revision was v${document.latestVersion}. Text is kept for inspection only.`
          : 'Historical text is kept for inspection only and must not be cited as current policy.',
      ),
    );
  }
  if (version.state === 'superseded' || newer) {
    return h(
      'div',
      { class: 'banner banner-superseded', role: 'note' },
      h('p', { class: 'banner-title' }, 'Superseded revision'),
      h(
        'p',
        {},
        'Cited revision ',
        h('strong', { class: 'num' }, `v${version.version}`),
        ' · latest revision ',
        h('strong', { class: 'num' }, `v${document.latestVersion}`),
        '. Answers should cite the latest revision.',
      ),
    );
  }
  return null;
}

function documentHeader(document, version) {
  return h(
    'header',
    { class: 'doc-head' },
    h(
      'div',
      { class: 'doc-title-row' },
      h('h3', { class: 'doc-title' }, version.title),
      lifecyclePill(version.state),
    ),
    h(
      'p',
      { class: 'doc-meta' },
      h('span', { class: 'mono' }, version.filename),
      h('span', { class: 'sep', 'aria-hidden': 'true' }, '·'),
      h('span', { class: 'mono' }, document.docId),
      h('span', { class: 'sep', 'aria-hidden': 'true' }, '·'),
      h('span', { class: 'num' }, `Revision v${version.version} of v${document.latestVersion}`),
    ),
  );
}

function chunkMeta(chunk) {
  const crumbs = chunk.sectionPath.length ? chunk.sectionPath : ['(document root)'];
  return h(
    'div',
    { class: 'chunk-meta' },
    h('nav', { 'aria-label': 'Section path' }, h('ol', { class: 'crumbs' }, crumbs.map((part) => h('li', {}, part)))),
    h(
      'dl',
      { class: 'facts' },
      h('div', {}, h('dt', {}, 'Chunk'), h('dd', { class: 'mono' }, chunk.chunkId)),
      h('div', {}, h('dt', {}, 'Range'), h('dd', { class: 'num' }, `[${chunk.startOffset}, ${chunk.endOffset})`)),
      h('div', {}, h('dt', {}, 'SHA-256'), h('dd', { class: 'mono', title: chunk.sha256 }, shortHash(chunk.sha256))),
    ),
  );
}

/** Renders version.text with the chunk shaded and the match span marked; returns the scroll target. */
function documentText(version, chunk, highlight, matchLabel, historical) {
  const chunkRange = chunk ? { start: chunk.startOffset, end: chunk.endOffset } : null;
  const body = h('div', { class: 'doc-text', tabindex: '0', 'aria-label': `Full text of ${version.title}` });
  let target = null;
  for (const segment of sourceSegments(version.text, chunkRange, highlight)) {
    if (segment.role === 'plain') {
      body.append(document.createTextNode(segment.text));
    } else if (segment.role === 'chunk') {
      const span = h('span', { class: 'seg-chunk' }, segment.text);
      target ??= span;
      body.append(span);
    } else {
      const mark = h('mark', { class: historical ? 'seg-match is-historical' : 'seg-match' }, segment.text);
      target = mark;
      body.append(srOnly(`[${matchLabel} begins] `), mark, srOnly(` [${matchLabel} ends]`));
    }
  }
  return { body, target };
}

function legend(matchLabel, historical, hasChunk, browsing) {
  return h(
    'ul',
    { class: 'legend', 'aria-label': 'Highlight legend' },
    hasChunk ? h('li', {}, h('span', { class: 'swatch swatch-chunk', 'aria-hidden': 'true' }), 'Referenced chunk') : null,
    matchLabel
      ? h('li', {}, h('span', { class: `swatch swatch-match${historical ? ' is-historical' : ''}`, 'aria-hidden': 'true' }), matchLabel)
      : hasChunk && !browsing
        ? h('li', { class: 'legend-muted' }, 'No match highlight')
        : null,
  );
}

function scrollIntoPane(container, target) {
  if (!target) return;
  requestAnimationFrame(() => {
    // .doc-text is position: relative, so offsetTop is measured from its top edge.
    const top = target.offsetTop - container.clientHeight / 3;
    container.scrollTo({ top: Math.max(top, 0), behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  });
}

// `controls` is the explorer's chunk picker; its presence means the reader is browsing, not auditing.
function sourceDocument(container, { document, version, chunk, highlight, matchLabel, historical }, controls = null) {
  const browsing = controls !== null;
  const { body, target } = documentText(version, chunk, highlight, matchLabel, historical);
  container.append(
    documentHeader(document, version),
    lifecycleBanner(document, version) ?? '',
    controls ?? '',
    chunk ? chunkMeta(chunk) : '',
    legend(matchLabel, historical, Boolean(chunk), browsing),
    body,
  );
  scrollIntoPane(body, target);
}

function missingCard(resolution, citation) {
  const { requested, reason, document } = resolution;
  return h(
    'div',
    { class: 'missing-card', role: 'note' },
    h('div', { class: 'missing-head' }, statusPill(citation.status), h('h3', {}, 'Source unavailable')),
    h('p', {}, reason, ' No source text is highlighted.'),
    h(
      'dl',
      { class: 'facts facts-stacked' },
      h('div', {}, h('dt', {}, 'Requested document'), h('dd', { class: 'mono' }, requested.docId)),
      h('div', {}, h('dt', {}, 'Requested chunk'), h('dd', { class: 'mono' }, requested.chunkId)),
      h('div', {}, h('dt', {}, 'Requested version'), h('dd', { class: 'num' }, requested.version === null ? 'Latest' : `v${requested.version}`)),
    ),
    document
      ? h('p', { class: 'missing-fine' }, 'The document exists in this bundle, but the requested chunk or version does not.')
      : null,
  );
}

export function renderCitedSource(container, bundle, selection) {
  clear(container);
  if (!selection) {
    container.append(emptyState('Nothing selected', 'Choose a sentence or a citation in the answer audit.'));
    return;
  }
  const { sentence, citation } = selection;
  if (!citation) {
    container.append(
      emptyState(
        'This sentence has no citation',
        sentence.unsourcedClaim
          ? 'It contains claim triggers without a verified source. Treat it as unsupported.'
          : 'No claim triggers were detected, so no source is required.',
      ),
    );
    return;
  }
  const resolution = resolveCitation(bundle, citation);
  const meta = statusMeta(citation.status);
  container.append(
    h('p', { class: 'source-status' }, statusPill(citation.status), h('span', {}, meta.explanation)),
  );
  if (resolution.kind === 'missing') container.append(missingCard(resolution, citation));
  else sourceDocument(container, resolution);
}

export function renderExplorer(container, bundle, explorer, onSelect) {
  clear(container);
  if (bundle.documents.length === 0) {
    container.append(emptyState('No documents', 'This bundle does not contain any source documents.'));
    return;
  }
  const list = h('ul', { class: 'explorer-list', 'aria-label': 'Documents and versions' });
  for (const doc of bundle.documents) {
    const latest = doc.versions.at(-1);
    list.append(
      h(
        'li',
        { class: 'explorer-doc' },
        h('p', { class: 'explorer-title' }, latest?.title ?? doc.docId, h('span', { class: 'mono explorer-id' }, doc.docId)),
        h(
          'div',
          { class: 'explorer-versions' },
          doc.versions.map((version) => {
            const pressed = explorer.docId === doc.docId && explorer.version === version.version;
            return h(
              'button',
              {
                type: 'button',
                class: `version-button lifecycle-${version.state}`,
                'aria-pressed': String(pressed),
                'data-focus-key': `explorer:${doc.docId}:${version.version}`,
                onclick: () => onSelect({ docId: doc.docId, version: version.version, chunkId: null }),
              },
              h('span', { class: 'num' }, `v${version.version}`),
              ` ${version.state}`,
            );
          }),
        ),
      ),
    );
  }
  container.append(list);

  const doc = bundle.documents.find((d) => d.docId === explorer.docId);
  const version = doc?.versions.find((v) => v.version === explorer.version);
  if (!doc || !version) {
    container.append(emptyState('Pick a version', 'Select a document version to read its full text.'));
    return;
  }
  const chunk = version.chunks.find((c) => c.chunkId === explorer.chunkId) ?? null;
  const chunkList = h(
    'div',
    { class: 'chunk-chips', role: 'group', 'aria-label': 'Highlight a chunk' },
    h('span', { class: 'chunk-chips-label' }, 'Chunks'),
    version.chunks.map((c) =>
      h(
        'button',
        {
          type: 'button',
          class: 'chunk-chip',
          'aria-pressed': String(c.chunkId === explorer.chunkId),
          'data-focus-key': `chunk:${c.chunkId}`,
          title: c.sectionPath.join(' › '),
          onclick: () => onSelect({ ...explorer, chunkId: c.chunkId === explorer.chunkId ? null : c.chunkId }),
        },
        c.chunkId,
      ),
    ),
  );
  sourceDocument(container, { document: doc, version, chunk, highlight: null, matchLabel: null, historical: false }, chunkList);
}
