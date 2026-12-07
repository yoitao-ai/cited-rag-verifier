import { createHash } from 'node:crypto';
import type { DocumentChunk, ParsedSection } from './types.js';

export interface ChunkedDocument {
  readonly text: string;
  readonly chunks: readonly DocumentChunk[];
}

export function chunkDocument(
  docId: string,
  version: number,
  sections: readonly ParsedSection[],
  maxChunkLength = 1000,
): ChunkedDocument {
  if (!Number.isSafeInteger(maxChunkLength) || maxChunkLength < 2) {
    throw new RangeError('Maximum chunk length must be an integer of at least 2');
  }

  const parts = sections.flatMap(({ text, sectionPath }) => {
    const normalized = text.replace(/\r\n?/gu, '\n').trim();
    return normalized ? [{ text: normalized, sectionPath }] : [];
  });
  const text = parts.map((part) => part.text).join('\n\n');
  const chunks: DocumentChunk[] = [];
  let cursor = 0;
  let pending: { startOffset: number; endOffset: number; sectionPath: readonly string[] } | undefined;

  function emit(startOffset: number, endOffset: number, sectionPath: readonly string[]) {
    const chunkText = text.slice(startOffset, endOffset);
    chunks.push({
      chunkId: `v${version}-${chunks.length + 1}`,
      docId,
      version,
      sectionPath: [...sectionPath],
      text: chunkText,
      startOffset,
      endOffset,
      sha256: createHash('sha256').update(chunkText, 'utf8').digest('hex'),
    });
  }

  function flush() {
    if (!pending) return;
    emit(pending.startOffset, pending.endOffset, pending.sectionPath);
    pending = undefined;
  }

  for (const part of parts) {
    const start = cursor;
    const end = start + part.text.length;
    cursor = end + 2;
    if (end - start > maxChunkLength) {
      flush();
      for (let at = start; at < end;) {
        let next = Math.min(at + maxChunkLength, end);
        if (next < end) {
          const lowerBound = at + Math.floor(maxChunkLength / 2);
          for (let split = next; split > lowerBound; split--) {
            if (/\s/u.test(text[split - 1]!)) {
              next = split;
              break;
            }
          }
          if (/[\uD800-\uDBFF][\uDC00-\uDFFF]/.test(text.slice(next - 1, next + 1))) next--;
        }
        emit(at, next, part.sectionPath);
        at = next;
      }
      continue;
    }

    if (pending &&
        end - pending.startOffset <= maxChunkLength &&
        pending.sectionPath.length === part.sectionPath.length &&
        pending.sectionPath.every((heading, i) => heading === part.sectionPath[i])) {
      pending.endOffset = end;
    } else {
      flush();
      pending = { startOffset: start, endOffset: end, sectionPath: part.sectionPath };
    }
  }
  flush();
  return { text, chunks };
}
