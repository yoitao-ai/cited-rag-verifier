import { chunkDocument } from './chunker.js';
import { ParserRegistry } from './parsers/index.js';
import type {
  DocumentChunk, DocumentRecord, DocumentVersion, KnowledgeBaseId, ParserInput, SourceState,
} from './types.js';

export interface IngestDocumentInput extends ParserInput {
  readonly docId: string;
  readonly title?: string;
}

export type ChunkLookup =
  | { readonly state: 'missing' }
  | { readonly state: SourceState; readonly chunk: DocumentChunk };

export interface StoreOptions {
  readonly parsers?: ParserRegistry;
  readonly maxChunkLength?: number;
}

export class InMemoryKnowledgeStore {
  readonly #bases = new Map<KnowledgeBaseId, Map<string, DocumentRecord>>();
  readonly #parsers: ParserRegistry;
  readonly #maxChunkLength: number | undefined;

  constructor({ parsers = new ParserRegistry(), maxChunkLength }: StoreOptions = {}) {
    this.#parsers = parsers;
    this.#maxChunkLength = maxChunkLength;
  }

  async ingestDocument(kbId: KnowledgeBaseId, input: IngestDocumentInput): Promise<DocumentVersion> {
    const { docId, filename, title = filename } = input;
    if (!kbId.trim() || !/^[a-zA-Z\d_][a-zA-Z\d_.:-]*$/u.test(docId) || !filename.trim()) {
      throw new Error('A knowledge base ID, citation-safe document ID, and filename are required');
    }

    const sections = await this.#parsers.parse(input);
    const base = this.#bases.get(kbId) ?? new Map<string, DocumentRecord>();
    const previous = base.get(docId);
    // Read the current state after parsing so concurrent parses cannot reuse a version.
    if (previous?.withdrawalReason != null) {
      throw new Error('Withdrawn documents cannot be ingested under the same ID');
    }

    const version = (previous?.latestVersion ?? 0) + 1;
    const content = chunkDocument(docId, version, sections, this.#maxChunkLength);
    const record: DocumentVersion = { version, title, filename, state: 'active', ...content };
    const versions = previous?.versions.map((entry): DocumentVersion =>
      entry.state === 'active' ? { ...entry, state: 'superseded' } : entry) ?? [];

    base.set(docId, { kbId, docId, latestVersion: version, withdrawalReason: null, versions: [...versions, record] });
    this.#bases.set(kbId, base);
    return structuredClone(record);
  }

  withdrawDocument(kbId: KnowledgeBaseId, docId: string, reason: string): boolean {
    const base = this.#bases.get(kbId);
    const previous = base?.get(docId);
    if (!base || !previous || previous.withdrawalReason !== null) return false;
    if (!reason.trim()) throw new Error('A withdrawal reason is required');

    const versions = previous.versions.map((entry): DocumentVersion => ({ ...entry, state: 'withdrawn' }));
    base.set(docId, { ...previous, withdrawalReason: reason, versions });
    return true;
  }

  lookupChunk(kbId: KnowledgeBaseId, docId: string, chunkId: string, version?: number): ChunkLookup {
    const document = this.#bases.get(kbId)?.get(docId);
    for (const entry of document?.versions ?? []) {
      if (version !== undefined && entry.version !== version) continue;
      const chunk = entry.chunks.find((candidate) => candidate.chunkId === chunkId);
      if (chunk) return { state: entry.state, chunk: structuredClone(chunk) };
    }
    return { state: 'missing' };
  }

  listDocuments(kbId: KnowledgeBaseId): readonly DocumentRecord[] {
    return structuredClone([...(this.#bases.get(kbId)?.values() ?? [])]);
  }
}
