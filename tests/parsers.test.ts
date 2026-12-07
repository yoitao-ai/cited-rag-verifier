import { describe, expect, test } from 'vitest';
import { csvParser, htmlParser, markdownParser, ParserRegistry, textParser } from '../src/index.js';

describe('plain text and Markdown', () => {
  test('decodes UTF-8, removes the BOM, and normalizes line endings', async () => {
    const content = new TextEncoder().encode('\uFEFFFirst line\r\nSecond line\r\n\r\nLast line');
    expect(await textParser.parse({ filename: 'example.txt', content })).toEqual([
      { text: 'First line\nSecond line', sectionPath: [] },
      { text: 'Last line', sectionPath: [] },
    ]);
  });

  test('returns no sections for whitespace-only text', async () => {
    expect(await textParser.parse({ filename: 'blank.txt', content: '\n \t\n' })).toEqual([]);
  });

  test('tracks nested and sibling Markdown headings', async () => {
    const content = 'Intro\n\n# Policy ##\n## Terms\nFirst rule.\n\n### Limits\nA limit.\n## Claims\nA claim.\n# Appendix';
    const sections = await markdownParser.parse({ filename: 'policy.md', content });
    expect(sections).toContainEqual({ text: 'Intro', sectionPath: [] });
    expect(sections).toContainEqual({ text: 'First rule.', sectionPath: ['Policy', 'Terms'] });
    expect(sections).toContainEqual({ text: 'A limit.', sectionPath: ['Policy', 'Terms', 'Limits'] });
    expect(sections).toContainEqual({ text: 'A claim.', sectionPath: ['Policy', 'Claims'] });
    expect(sections.at(-1)).toEqual({ text: 'Appendix', sectionPath: ['Appendix'] });
  });

  test('recognizes single-line Setext headings', async () => {
    const sections = await markdownParser.parse({ filename: 'policy.md', content: 'Policy\n======\n\nRules\n-----\nFile a claim.' });
    expect(sections.at(-1)).toEqual({ text: 'File a claim.', sectionPath: ['Policy', 'Rules'] });
  });

  test('keeps fenced text without treating its hash signs as headings', async () => {
    const content = '# Policy\n~~~text\n# Example comment\n~~~\n## Dispatch\nDetails.';
    const sections = await markdownParser.parse({ filename: 'policy.md', content });
    expect(sections).toContainEqual({ text: '# Example comment', sectionPath: ['Policy'] });
    expect(sections.at(-1)?.sectionPath).toEqual(['Policy', 'Dispatch']);
  });
});

describe('CSV', () => {
  test('extracts headers and cells from CRLF rows', async () => {
    const sections = await csvParser.parse({ filename: 'fees.csv', content: 'Service,Fee\r\nExpress,12\r\n' });
    expect(sections.map((part) => part.text)).toEqual(['Service | Fee', 'Express | 12']);
  });

  test('handles quoted commas, escaped quotes, multiline cells, and empty fields', async () => {
    const sections = await csvParser.parse({ filename: 'fees.csv', content: '"A, B","He said ""yes""\r\nagain",\r\n,,end' });
    expect(sections.map((part) => part.text)).toEqual(['A, B | He said "yes"\nagain | ', ' |  | end']);
  });

  test.each(['"unclosed', 'a"b', '"a"b'])('rejects malformed field %s', async (content) => {
    await expect(new ParserRegistry().parse({ filename: 'fees.csv', content })).rejects.toThrow(/CSV field/);
  });
});

describe('HTML', () => {
  test('extracts headings and visible text with entities and inline markup', async () => {
    const content = '<h1>Fees &amp; Terms</h1><h2>Limits</h2><p>Pay <strong>&pound;12</strong>&nbsp;or &#x24;15.</p>';
    expect(await htmlParser.parse({ filename: 'fees.html', content })).toEqual([
      { text: 'Fees & Terms', sectionPath: ['Fees & Terms'] },
      { text: 'Limits', sectionPath: ['Fees & Terms', 'Limits'] },
      { text: 'Pay £12 or $15.', sectionPath: ['Fees & Terms', 'Limits'] },
    ]);
  });

  test('skips comments, attributes, scripts, and styles even with embedded tag-like text', async () => {
    const content = '<!DOCTYPE html><!-- hidden > text --><SCRIPT type="text/plain" data-note="a>b">skip <h1>fake</h1></ScRiPt data-note="a>b"><style>p { color: red; }</style><p title="not visible > okay">Visible</p>';
    expect(await htmlParser.parse({ filename: 'sample.htm', content })).toEqual([
      { text: 'Visible', sectionPath: [] },
    ]);
  });

  test('drops a large unterminated declaration in under 200 ms', async () => {
    const registry = new ParserRegistry();
    const content = '<p>Visible</p>' + '<!'.repeat(80_000);
    const start = performance.now();
    const sections = await registry.parse({ filename: 'sample.html', content });
    const elapsed = performance.now() - start;
    expect(sections).toEqual([{ text: 'Visible', sectionPath: [] }]);
    expect(elapsed).toBeLessThan(200);
  });

  test.each(['script', 'style'])('drops an unclosed %s block through the end of input', async (tag) => {
    const content = `<p>Keep this</p><${tag}>discard <b>the rest</b>`;
    expect(await htmlParser.parse({ filename: 'sample.html', content })).toEqual([
      { text: 'Keep this', sectionPath: [] },
    ]);
  });

  test('drops the tail after an unterminated script attribute', async () => {
    const content = '<p>Visible</p><script data-label="unfinished\nignored';
    expect(await htmlParser.parse({ filename: 'sample.html', content })).toEqual([
      { text: 'Visible', sectionPath: [] },
    ]);
  });

  test('decodes escaped tag text once and preserves unknown entities', async () => {
    const content = '&lt;script&gt; &amp;lt; &unknown; &#x110000;';
    expect(await htmlParser.parse({ filename: 'sample.html', content })).toEqual([
      { text: '<script> &lt; &unknown; \uFFFD', sectionPath: [] },
    ]);
  });
});

describe('parser registry', () => {
  test('prefers the registered extension over the media type', async () => {
    const registry = new ParserRegistry();
    expect(await registry.parse({ filename: 'RULES.MD', mediaType: 'text/plain', content: '# Policy' }))
      .toEqual([{ text: 'Policy', sectionPath: ['Policy'] }]);
  });

  test('falls back to a case-insensitive media type with parameters', async () => {
    expect(await new ParserRegistry().parse({ filename: 'download', mediaType: 'TEXT/CSV; charset=UTF-8', content: 'a,b' }))
      .toEqual([{ text: 'a | b', sectionPath: [] }]);
  });

  test('dispatches binary inputs to a custom async parser by extension or media type', async () => {
    const registry = new ParserRegistry().register({
      extensions: ['.PDF'],
      mediaTypes: ['application/pdf'],
      async parse({ content }) {
        if (typeof content === 'string') throw new Error('Expected bytes');
        return [{ sectionPath: ['Page 1'], text: `Parsed byte ${content[0]}` }];
      },
    });
    for (const filename of ['guide.PDF', 'download']) {
      const content = new Uint8Array([7]);
      expect(await registry.parse({ filename, mediaType: 'application/pdf', content })).toEqual([
        { sectionPath: ['Page 1'], text: 'Parsed byte 7' },
      ]);
    }
  });

  test('reports an unsupported format explicitly', async () => {
    await expect(new ParserRegistry().parse({ filename: 'guide.docx', content: 'sample' }))
      .rejects.toThrow('Unsupported document format');
  });
});
