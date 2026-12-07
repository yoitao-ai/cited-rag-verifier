import type { InMemoryKnowledgeStore } from './store.js';
import type { InspectionBundle, KnowledgeBaseId, ScenarioInput } from './types.js';
import { verifyAnswer } from './verifier.js';

export function createInspectionBundle(
  store: InMemoryKnowledgeStore,
  kbId: KnowledgeBaseId,
  scenarios: readonly ScenarioInput[],
): InspectionBundle {
  const ids = new Set<string>();
  return {
    schemaVersion: 1,
    kbId,
    documents: store.listDocuments(kbId),
    scenarios: scenarios.map(({ id, title, answer, citations }) => {
      if (!id.trim() || ids.has(id)) throw new Error('Scenario IDs must be nonempty and unique');
      ids.add(id);
      return { id, title, answer, report: verifyAnswer(store, kbId, answer, citations) };
    }),
  };
}
