import type { DocumentParser, ParsedSection } from '../types.js';
import { headingPath, paragraphs, readText } from './text.js';

export const markdownParser: DocumentParser = {
  extensions: ['md', 'markdown'],
  mediaTypes: ['text/markdown'],
  parse(input) {
    const sections: ParsedSection[] = [];
    const headings: string[] = [];
    const lines = readText(input).split('\n');
    let sectionPath: string[] = [];
    let body: string[] = [];
    let fence: string | undefined;

    function flush() {
      sections.push(...paragraphs(body.join('\n'), sectionPath));
      body = [];
    }

    for (let index = 0; index < lines.length; index++) {
      const line = lines[index]!;
      const opening = /^ {0,3}(`{3,}|~{3,})/u.exec(line)?.[1];
      if (fence) {
        if (opening && opening[0] === fence[0] && opening.length >= fence.length &&
            line.trim() === opening) {
          fence = undefined;
        } else {
          body.push(line);
        }
        continue;
      }
      if (opening) {
        fence = opening;
        continue;
      }

      const atx = /^ {0,3}(#{1,6})[ \t]+(.+?)\s*$/u.exec(line);
      const underline = /^(?: {0,3})(=+|-+)\s*$/u.exec(lines[index + 1] ?? '');
      if (atx) {
        const title = atx[2]!.replace(/[ \t]+#+$/u, '').trim();
        if (title) {
          flush();
          sectionPath = headingPath(headings, atx[1]!.length, title);
          sections.push({ text: title, sectionPath });
          continue;
        }
      } else if (underline && line.trim() && body.every((part) => !part.trim())) {
        const title = line.trim();
        flush();
        sectionPath = headingPath(headings, underline[1]![0] === '=' ? 1 : 2, title);
        sections.push({ text: title, sectionPath });
        index++;
        continue;
      }
      body.push(line);
    }
    flush();
    return sections;
  },
};
