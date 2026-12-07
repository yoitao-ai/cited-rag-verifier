# cited-rag-verifier

**Reference implementation — not published to npm**

Check whether an answer quotes the exact document chunk it cites. The verifier reports missing, withdrawn, and superseded sources and flags sentences that contain common factual claims without a verified citation. It runs locally with no runtime dependencies or model calls.

## Run the example

Use Node.js 20.19+ or 22.12+ for the development tools. The compiled library targets Node.js 20 and later.

```sh
npm ci
npm run example:verify
```

The example uses fictional Northwind Logistics policies and writes [the inspection bundle](examples/output/inspection-bundle.json). It includes a grounded answer, a wrong dispatch figure and an uncited SLA, and an answer citing superseded and withdrawn sources. [Frontend contract](docs/FRONTEND_CONTRACT.md)

## Citation Inspector UI

A zero-build, dependency-free inspector renders any `InspectionBundle` side by side: the answer on the left, rebuilt verbatim from its UTF-16 offsets with every citation status and unsourced-claim trigger labeled, and the cited document on the right with the referenced chunk shaded and the matched span highlighted. Superseded and withdrawn sources keep their lifecycle banners, and any match against them is labeled historical. Missing sources show the requested IDs without a highlight.

```sh
npm run example:verify && npm run ui
```

Open `http://127.0.0.1:4174/ui/` (set `PORT` to change it). The preview server binds to localhost and serves only `ui/` and `examples/output/`. Use **Load custom bundle JSON** or drag a file onto the page to inspect another bundle; files are read in the browser and never uploaded. All bundle text is inserted as DOM text nodes, never as HTML.

## Use the library

Run `npm run build` and import the ESM entry point from a local checkout.

```js
import { InMemoryKnowledgeStore, verifyAnswer } from './dist/index.js';

const store = new InMemoryKnowledgeStore();
const revision = await store.ingestDocument('operations', {
  docId: 'dispatch',
  filename: 'dispatch.md',
  content: '# Dispatch\n\nStandard parcels must leave within 24 hours.',
});

const { chunkId } = revision.chunks[0];
const answer = `Standard parcels must leave within 24 hours [dispatch#${chunkId}].`;
const report = verifyAnswer(store, 'operations', answer);

console.log(report.pass); // true
```

For structured references, pass an array as the fourth argument to `verifyAnswer`. A reference takes `sentenceIndex` (zero-based), `docId`, `chunkId`, and optional `quotedText` and `version` fields. Inline references take the form `[docId#chunkId "optional quote"]`. Without a quote, the verifier checks the sentence with its inline markers removed.

The store scopes lookup to one knowledge base. Reingestion under the same document ID supersedes the prior version. Withdrawal marks the document's versions as withdrawn immediately. The store keeps historical text for inspection and rejects reingestion under a withdrawn ID.

## Extend document parsing

The bundled parsers handle plain text, Markdown headings and paragraphs, comma-separated CSV, and text extraction from common HTML. For PDF, DOCX, and XLSX, register parser implementations that return `{ text, sectionPath }` sections. Parsers receive a string or `Uint8Array` and can return a promise. Registered filename extensions take precedence over media types.

```js
import { InMemoryKnowledgeStore, ParserRegistry } from './dist/index.js';

const parsers = new ParserRegistry().register({
  extensions: ['pdf'],
  mediaTypes: ['application/pdf'],
  async parse({ content }) {
    const pages = await extractPdfPages(content); // Supply your PDF reader.
    return pages.map((text, index) => ({ text, sectionPath: [`Page ${index + 1}`] }));
  },
});
const store = new InMemoryKnowledgeStore({ parsers });
```

## What a report establishes

A verified citation matches a contiguous passage after whitespace and surrounding punctuation are normalized. Word case and value-changing marks in numbers, money, and percentages are preserved. When a citation supplies a quote, the match is evidence that the quote appears in the source. The sentence can still introduce a claim that the quote does not support.

Unsourced-claim detection looks for patterns such as quantities, dates, durations, and mandatory policy language. It can miss facts outside those patterns. This in-memory library provides no retrieval, persistent storage, or semantic entailment check.

## Checks

```sh
npm run typecheck
npm test
npm run build
```

[MIT License](LICENSE)
