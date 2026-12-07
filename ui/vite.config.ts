import { realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

// The inspector loads the example bundle from this path, relative to the page.
const BUNDLE_PATH = 'examples/output/inspection-bundle.json';
const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));

/**
 * Reads the example bundle only if its real path (after every symlink) is a file
 * directly inside the repository's real `examples/output` directory, so a
 * symlink in the working tree cannot redirect the dev route or the build copy.
 */
function readExampleBundle(): Promise<Buffer> {
  const outputDir = path.join(realpathSync(REPO_ROOT), 'examples', 'output');
  const file = realpathSync(path.join(REPO_ROOT, BUNDLE_PATH));
  if (path.dirname(file) !== outputDir) throw new Error(`${BUNDLE_PATH} resolves outside examples/output.`);
  // ponytail: the path can still change between realpath and read; open-then-fstat if that ever matters.
  return readFile(file);
}

/**
 * Serves exactly one file, the generated example bundle, during `vite dev`, and
 * copies it into `dist/` on `vite build`. The route is a fixed string and both
 * read through `readExampleBundle`, so no request can reach anything else.
 */
function exampleBundle(): Plugin {
  return {
    name: 'example-bundle',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
        if (pathname !== `${server.config.base}${BUNDLE_PATH}`) return next();
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        try {
          const body = await readExampleBundle();
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(body);
        } catch {
          res.statusCode = 404;
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          res.end('Run npm run example:verify to generate the example bundle.');
        }
      });
    },
    async generateBundle() {
      let source: Buffer;
      try {
        source = await readExampleBundle();
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        this.error(`Cannot read ../${BUNDLE_PATH} (${reason}). Run npm run example:verify in the repository root first.`);
      }
      this.emitFile({ type: 'asset', fileName: BUNDLE_PATH, source });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), exampleBundle()],
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test-setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
