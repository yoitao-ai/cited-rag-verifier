import type { DocumentParser, ParsedSection, ParserInput } from '../types.js';

export function readText({ content }: ParserInput): string {
  const text = typeof content === 'string' ? content : new TextDecoder().decode(content);
  return text.replace(/^\uFEFF/u, '').replace(/\r\n?/gu, '\n');
}

export function paragraphs(text: string, sectionPath: readonly string[] = []): ParsedSection[] {
  return text.split(/\n[^\S\n]*\n/u).flatMap((part) => {
    const trimmed = part.trim();
    return trimmed ? [{ text: trimmed, sectionPath }] : [];
  });
}

export function headingPath(headings: string[], level: number, title: string): string[] {
  headings.length = Math.min(headings.length, level - 1);
  headings[level - 1] = title;
  return headings.filter(Boolean);
}

export const textParser: DocumentParser = {
  extensions: ['txt', 'text'],
  mediaTypes: ['text/plain'],
  parse: (input) => paragraphs(readText(input)),
};
