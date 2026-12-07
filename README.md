# cited-rag-verifier

**Reference implementation — not published to npm**

Check whether an answer quotes the exact document chunk it cites. The verifier reports missing, withdrawn, and superseded sources and flags sentences that contain common factual claims without a verified citation. It runs locally with no runtime dependencies or model calls.

## Run the example

Use Node.js 22.12 or later for the library; the UI in `ui/` needs Node.js 22.13 or later. CI tests both on Node.js 22 and 24.

```sh
npm ci
npm run example:verify
```

The example uses fictional Northwind Logistics policies and writes [the inspection bundle](examples/output/inspection-bundle.json). It includes a grounded answer, a wrong dispatch figure and an uncited SLA, and an answer citing superseded and withdrawn sources. [Frontend contract](docs/FRONTEND_CONTRACT.md)

## Citation Inspector UI

The inspector in `ui/` renders any `InspectionBundle` side by side: the answer on the left, rebuilt verbatim from its UTF-16 offsets with every citation status and unsourced-claim trigger labeled, and the cited document on the right with the referenced chunk shaded and the matched span highlighted. Superseded and withdrawn sources keep their lifecycle banners, and any match against them is labeled historical. Missing sources show the requested IDs without a highlight. A document explorer browses every revision in the bundle.

It is a separate React, TypeScript, Vite, and Tailwind CSS package with its own `package.json`; the library itself keeps zero runtime dependencies. The app imports only the library's bundle types; the UI tests also use the library to build fixture bundles.

```sh
npm run example:verify
cd ui
npm ci
npm run dev
```

Open the printed `http://127.0.0.1:<port>/` address. The dev server adds one route for the generated `examples/output/inspection-bundle.json`, and reads it only when its real path stays inside the repository's `examples/output` directory; `npm run build` copies it under the same check. Use **Load custom bundle JSON** or drag a file onto the page to inspect another bundle; files are read in the browser and never uploaded. Every bundle is validated before display, and all bundle text is rendered as React text, never as HTML. From the repository root, `npm run ui` runs the same dev server.

Checks for the UI, run inside `ui/`:

```sh
npm run typecheck
npm test
npm run build
```

`npm run build` writes a static site to `ui/dist/`, including a copy of the example bundle; `npm run preview` serves it locally.

## Use the library

Run `npm run build` and import the ESM entry point from a local checkout.

```ts
import { InMemoryKnowledgeStore, verifyAnswer } from './dist/index.js';

const store = new InMemoryKnowledgeStore();
const revision = await store.ingestDocument('operations', {
  docId: 'dispatch',
  filename: 'dispatch.md',
  content: '# Dispatch\n\nStandard parcels must leave within 24 hours.',
});

const chunk = revision.chunks[0];
if (!chunk) throw new Error('The document yielded no chunks.');
const { chunkId } = chunk;
const answer = `Standard parcels must leave within 24 hours [dispatch#${chunkId}].`;
const report = verifyAnswer(store, 'operations', answer);

console.log(report.pass); // true
```

For structured references, pass an array as the fourth argument to `verifyAnswer`. A reference takes `sentenceIndex` (zero-based), `docId`, `chunkId`, and optional `quotedText` and `version` fields. Inline references take the form `[docId#chunkId "optional quote"]`. Without a quote, the verifier checks the sentence with its inline markers removed.

The store scopes lookup to one knowledge base. Reingestion under the same document ID supersedes the prior version. Withdrawal marks the document's versions as withdrawn immediately and prevents reingestion under that ID. Historical text remains for the lifetime of the store and in any bundles already exported.

## Extend document parsing

The bundled parsers handle plain text, Markdown headings and paragraphs, comma-separated CSV, and text extraction from common HTML. For PDF, DOCX, and XLSX, register parser implementations that return `{ text, sectionPath }` sections. Parsers receive a string or `Uint8Array` and can return a promise. Registered filename extensions take precedence over media types.

Pass your PDF reader to this function to create a store that accepts PDFs.

```ts
import { InMemoryKnowledgeStore, ParserRegistry } from './dist/index.js';

function createPdfStore(extractPdfPages: (content: string | Uint8Array) => Promise<readonly string[]>) {
  const parsers = new ParserRegistry().register({
    extensions: ['pdf'],
    mediaTypes: ['application/pdf'],
    async parse({ content }) {
      const pages = await extractPdfPages(content);
      return pages.map((text, index) => ({ text, sectionPath: [`Page ${index + 1}`] }));
    },
  });
  return new InMemoryKnowledgeStore({ parsers });
}
```

## What a report establishes

A verified citation matches a contiguous passage in an active chunk. Matching ignores whitespace and punctuation such as CSV pipes and Markdown backticks. It preserves word case and value-changing marks in numbers, money, and percentages.

An explicit quote needs at least three tokens containing letters or numbers. A shorter quote qualifies when it has at least one such token and matches the entire normalized sentence. Each matched quote must include every normalized numeric token and standalone currency or percentage symbol from the sentence. A quote that matches the source exactly but fails either check has `partial_match` status with an overlap ratio of `1`. For example, quoting “hours” does not verify an answer claiming dispatch within 2 hours.

A sentence without a verified citation is flagged as unsourced if it matches a claim trigger, and the report fails. The `number` trigger catches any ASCII digit at the start of the sentence or following a character other than a letter or number, including references like “section 3”. Other triggers cover dates, durations, and mandatory policy language. The caller handles document retrieval and persistent storage and judges whether the source supports the sentence’s meaning.

## Checks

```sh
npm run typecheck
npm test
npm run build
```

[MIT License](LICENSE)
