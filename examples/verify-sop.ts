import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createInspectionBundle, InMemoryKnowledgeStore } from '../src/index.js';
import type { DocumentVersion, ScenarioInput } from '../src/index.js';

const kbId = 'northwind-sop';
const store = new InMemoryKnowledgeStore();

async function ingest(docId: string, filename: string, title: string) {
  const content = await readFile(new URL(`./documents/${filename}`, import.meta.url), 'utf8');
  return store.ingestDocument(kbId, { docId, filename, title, content });
}

function chunkFor(version: DocumentVersion, section: string) {
  const chunk = version.chunks.find((entry) => entry.sectionPath.at(-1) === section);
  if (!chunk) throw new Error(`Demo section not found: ${section}`);
  return chunk.chunkId;
}

const shippingV1 = await ingest('shipping-sla', 'shipping-sla-v1.md', 'Shipping SLA Policy');
const shippingV2 = await ingest('shipping-sla', 'shipping-sla-v2.md', 'Shipping SLA Policy');
const refunds = await ingest('refunds', 'refunds.html', 'Refund & Claims Procedure');
const legacy = await ingest('legacy-cold-chain', 'legacy-cold-chain.txt', 'Legacy Cold-Chain Addendum');
store.withdrawDocument(kbId, 'legacy-cold-chain', 'The pilot service has ended.');

const dispatchV1 = chunkFor(shippingV1, 'Domestic Dispatch');
const dispatchV2 = chunkFor(shippingV2, 'Domestic Dispatch');
const claimWindow = chunkFor(refunds, 'Claim Window');
const legacyChunk = legacy.chunks[0]!.chunkId;

const scenarios: readonly ScenarioInput[] = [
  {
    id: 'grounded',
    title: 'Grounded dispatch and claims answer',
    answer: `Standard parcels must leave the depot within 24 hours [shipping-sla#${dispatchV2}]. Claims must be filed within 14 calendar days. [refunds#${claimWindow} "Claims must be filed within 14 calendar days."]`,
  },
  {
    id: 'unsupported',
    title: 'Incorrect dispatch figure and uncited express SLA',
    answer: `The standard shipping SLA is 12 hours [shipping-sla#${dispatchV2} "Standard parcels must leave the depot within 12 hours"]. Express parcels must leave the depot within 6 hours.`,
  },
  {
    id: 'inactive-sources',
    title: 'Superseded and withdrawn sources',
    answer: 'Standard parcels must leave the depot within 48 hours. Cold-chain deliveries are guaranteed within 12 hours.',
    citations: [
      { sentenceIndex: 0, docId: 'shipping-sla', chunkId: dispatchV1, version: 1 },
      { sentenceIndex: 1, docId: 'legacy-cold-chain', chunkId: legacyChunk, version: 1 },
    ],
  },
];

const bundle = createInspectionBundle(store, kbId, scenarios);
await mkdir(new URL('./output/', import.meta.url), { recursive: true });
await writeFile(
  new URL('./output/inspection-bundle.json', import.meta.url),
  JSON.stringify(bundle, null, 2) + '\n',
);

for (const { id, report } of bundle.scenarios) {
  console.log(`${id}: ${report.pass ? 'PASS' : 'FLAGGED'} (${report.verifiedCount} verified, ${report.issueCount} citation issues, ${report.unsourcedClaimCount} unsourced claims)`);
}
console.log('Wrote examples/output/inspection-bundle.json');
