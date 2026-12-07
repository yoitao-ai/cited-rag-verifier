import { readFile } from 'node:fs/promises';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

// The inspector loads the example bundle from this path, relative to the page.
const BUNDLE_PATH = 'examples/output/inspection-bundle.json';
const BUNDLE_FILE = new URL(`../${BUNDLE_PATH}`, import.meta.url);

/**
 * Serves exactly one file, the generated example bundle, during `vite dev`, and
 * copies it into `dist/` on `vite build`. The route is a fixed string and the
 * file a fixed path, so no request can reach anything else in the repository.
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
          const body = await readFile(BUNDLE_FILE);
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
        source = await readFile(BUNDLE_FILE);
      } catch {
        this.error(`Missing ../${BUNDLE_PATH}. Run npm run example:verify in the repository root first.`);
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
