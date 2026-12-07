import type { DocumentParser, ParsedSection, ParserInput } from '../types.js';
import { csvParser } from './csv.js';
import { htmlParser } from './html.js';
import { markdownParser } from './markdown.js';
import { textParser } from './text.js';

export { csvParser, htmlParser, markdownParser, textParser };

function mediaKey(value: string): string {
  return value.split(';', 1)[0]!.trim().toLowerCase();
}

export class ParserRegistry {
  readonly #extensions = new Map<string, DocumentParser>();
  readonly #mediaTypes = new Map<string, DocumentParser>();

  constructor() {
    for (const parser of [markdownParser, textParser, csvParser, htmlParser]) {
      this.register(parser);
    }
  }

  register(parser: DocumentParser): this {
    for (const extension of parser.extensions) {
      this.#extensions.set(extension.trim().replace(/^\./u, '').toLowerCase(), parser);
    }
    for (const mediaType of parser.mediaTypes ?? []) {
      this.#mediaTypes.set(mediaKey(mediaType), parser);
    }
    return this;
  }

  async parse(input: ParserInput): Promise<readonly ParsedSection[]> {
    const extension = /\.([a-z\d]+)$/iu.exec(input.filename)?.[1]?.toLowerCase();
    const parser = (extension ? this.#extensions.get(extension) : undefined) ??
      this.#mediaTypes.get(mediaKey(input.mediaType ?? ''));
    if (!parser) throw new Error('Unsupported document format');
    return parser.parse(input);
  }
}
