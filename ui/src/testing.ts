// Shared test fixtures: the committed example bundle and bundles built by the real library.
import { createInspectionBundle, InMemoryKnowledgeStore } from '../../src/index';
import exampleText from '../../examples/output/inspection-bundle.json?raw';
import type { InspectionBundle, InspectionScenario, VerifiedCitation } from './types';

export { exampleText };
export const example = JSON.parse(exampleText) as InspectionBundle;
export const loneSurrogate = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u;

export { createInspectionBundle, InMemoryKnowledgeStore };

export function scenario(bundle: InspectionBundle, id: string): InspectionScenario {
  const found = bundle.scenarios.find((entry) => entry.id === id);
  if (!found) throw new Error(`Missing scenario ${id}`);
  return found;
}

export function firstCitation(entry: InspectionScenario, sentence = 0): VerifiedCitation {
  const citation = entry.report.sentences[sentence]?.citations[0];
  if (!citation) throw new Error('Missing citation');
  return citation;
}
