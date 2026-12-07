import type { DocumentParser, ParsedSection } from '../types.js';
import { headingPath, paragraphs, readText } from './text.js';

const entities = new Map([
  ['amp', '&'], ['lt', '<'], ['gt', '>'], ['quot', '"'], ['apos', "'"],
  ['nbsp', ' '], ['ndash', '\u2013'], ['mdash', '\u2014'],
  ['lsquo', '\u2018'], ['rsquo', '\u2019'], ['ldquo', '\u201C'], ['rdquo', '\u201D'],
  ['euro', '\u20AC'], ['pound', '\u00A3'], ['yen', '\u00A5'], ['dollar', '$'],
]);

function decodeEntities(text: string): string {
  return text.replace(/&(#(?:x[\da-f]+|\d+)|[a-z]+);/giu, (entity, key: string) => {
    if (key[0] !== '#') return entities.get(key) ?? entity;
    const hex = key[1]?.toLowerCase() === 'x';
    const point = Number.parseInt(key.slice(hex ? 2 : 1), hex ? 16 : 10);
    return point === 0 || point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff)
      ? '\uFFFD'
      : String.fromCodePoint(point);
  });
}

export const htmlParser: DocumentParser = {
  extensions: ['html', 'htm'],
  mediaTypes: ['text/html', 'application/xhtml+xml'],
  parse(input) {
    const html = readText(input);
    const sections: ParsedSection[] = [];
    const headings: string[] = [];
    let sectionPath: string[] = [];
    let body = '';
    let level = 0;

    function flush() {
      const text = body.replace(/[\t ]+/gu, ' ').trim();
      body = '';
      if (!text) return;
      if (level) {
        sectionPath = headingPath(headings, level, text);
        sections.push({ text, sectionPath });
      } else {
        sections.push(...paragraphs(text, sectionPath));
      }
    }

    // shortcut: extracts readable text from common HTML, use a registered DOM-backed parser for full HTML recovery
    const tokens = /<!|<\/?[a-z][\w:-]*(?=[\s/>])(?:[^<>"']|"[^"]*"|'[^']*')*>|<(?:script|style)(?=[\s/>]|$)|[^<]+|</giu;
    for (let token = tokens.exec(html); token; token = tokens.exec(html)) {
      if (token[0] === '<!') {
        const comment = html.startsWith('--', tokens.lastIndex);
        const terminator = comment ? '-->' : '>';
        const end = html.indexOf(terminator, tokens.lastIndex + (comment ? 2 : 0));
        tokens.lastIndex = end === -1 ? html.length : end + terminator.length;
        continue;
      }
      const tag = /^<(\/?)([a-z][\w:-]*)/iu.exec(token[0]);
      if (!tag) {
        body += decodeEntities(token[0]).replace(/\s+/gu, ' ');
        continue;
      }

      const name = tag[2]!.toLowerCase();
      const closing = tag[1] === '/';
      if (!closing && (name === 'script' || name === 'style')) {
        if (!token[0].endsWith('>')) break;
        const end = new RegExp(`</${name}(?=[\\s/>])(?:[^<>"']|"[^"]*"|'[^']*')*>`, 'giu');
        end.lastIndex = tokens.lastIndex;
        const close = end.exec(html);
        tokens.lastIndex = close ? end.lastIndex : html.length;
      } else if (/^h[1-6]$/u.test(name)) {
        flush();
        level = closing ? 0 : Number(name[1]);
      } else if (/^(?:address|article|aside|blockquote|br|div|dl|dt|dd|footer|header|hr|li|main|nav|ol|p|pre|section|table|tr|ul)$/u.test(name)) {
        if (level) body += ' ';
        else flush();
      } else if (closing && (name === 'td' || name === 'th')) {
        body += ' ';
      }
    }
    flush();
    return sections;
  },
};
