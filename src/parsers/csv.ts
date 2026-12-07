import type { DocumentParser } from '../types.js';
import { readText } from './text.js';

export const csvParser: DocumentParser = {
  extensions: ['csv'],
  mediaTypes: ['text/csv'],
  parse(input) {
    const text = readText(input);
    const rows: string[] = [];
    let row: string[] = [];
    let field = '';
    let state: 'plain' | 'quoted' | 'closed' = 'plain';

    for (let i = 0; i <= text.length; i++) {
      const char = text[i];
      if (state === 'quoted') {
        if (char === undefined) throw new Error('Unclosed quoted CSV field');
        if (char === '"' && text[i + 1] === '"') {
          field += '"';
          i++;
        } else if (char === '"') {
          state = 'closed';
        } else {
          field += char;
        }
        continue;
      }

      if (char === ',' || char === '\n' || char === undefined) {
        row.push(field);
        field = '';
        state = 'plain';
        if (char !== ',') {
          if (row.length > 1 || row[0]?.trim()) rows.push(row.join(' | '));
          row = [];
        }
      } else if (state === 'closed' || (char === '"' && field.length > 0)) {
        throw new Error('Unexpected character in CSV field');
      } else if (char === '"') {
        state = 'quoted';
      } else {
        field += char;
      }
    }
    return rows.map((text) => ({ text, sectionPath: [] }));
  },
};
