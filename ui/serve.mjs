// Zero-dependency preview server for the Citation Inspector.
// Serves only /ui/* and /examples/output/* from the repository root on 127.0.0.1.
import { readFile, realpath } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const ALLOWED_PREFIXES = ['/ui/', '/examples/output/'];
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8', ...headers });
  res.end(body);
}

/** Maps a request path to a file inside an allowed folder, or returns an HTTP status. */
export function resolveRequestPath(rawUrl, root = REPO_ROOT) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(rawUrl, 'http://localhost').pathname);
  } catch {
    return { status: 400 };
  }
  if (pathname === '/' || pathname === '/ui') return { status: 302, location: '/ui/' };
  if (pathname.includes('\0')) return { status: 400 };
  const prefix = ALLOWED_PREFIXES.find((candidate) => pathname.startsWith(candidate));
  if (!prefix) return { status: 404 };
  if (pathname.endsWith('/')) pathname += 'index.html';

  // Decoding can reintroduce "..": confirm the resolved file stays inside its folder.
  const base = resolve(root, `.${prefix}`) + sep;
  const file = resolve(root, `.${pathname}`);
  if (!file.startsWith(base)) return { status: 403 };
  const type = MIME_TYPES[extname(file).toLowerCase()];
  if (!type) return { status: 404 };
  return { status: 200, file, base, type };
}

const isInside = (path, dir) => path === dir || path.startsWith(dir + sep);

/**
 * Follows symlinks on disk: the allowed folder must really sit at its own path
 * under the real root (so it cannot alias the root or anything outside it), and
 * the file must really live in that folder. Returns the real file path or an HTTP status.
 * ponytail: check-then-read leaves a symlink-swap race; fine for a loopback preview, use O_NOFOLLOW per segment if exposed.
 */
async function realTarget(target, root = REPO_ROOT) {
  try {
    const [realRoot, realBase, realFile] = await Promise.all([realpath(root), realpath(target.base), realpath(target.file)]);
    const expectedBase = resolve(realRoot, relative(resolve(root), target.base));
    if (realBase !== expectedBase || !isInside(realFile, realBase)) return { status: 403 };
    return { status: 200, file: realFile };
  } catch (error) {
    const code = /** @type {NodeJS.ErrnoException} */ (error).code;
    return { status: code === 'ENOENT' || code === 'ENOTDIR' ? 404 : 403 };
  }
}

export function createInspectorServer({ root = REPO_ROOT } = {}) {
  return createServer(async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method Not Allowed', { Allow: 'GET, HEAD' });
    const target = resolveRequestPath(req.url ?? '/', root);
    if (target.status === 302) return send(res, 302, 'Found', { Location: target.location });
    if (target.status !== 200) return send(res, target.status, `${target.status}`);
    const real = await realTarget(target, root);
    if (real.status !== 200) return send(res, real.status, `${real.status}`);
    try {
      const body = await readFile(real.file);
      res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': target.type, 'Content-Length': body.length });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch (error) {
      const code = /** @type {NodeJS.ErrnoException} */ (error).code;
      const notFound = code === 'ENOENT' || code === 'EISDIR';
      send(res, notFound ? 404 : 500, notFound ? '404' : 'Server error');
    }
  });
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number.parseInt(process.env.PORT ?? '4174', 10);
  const server = createInspectorServer();
  server.listen(port, '127.0.0.1', () => {
    const address = server.address();
    const actualPort = typeof address === 'object' && address ? address.port : port;
    console.log(`Citation Inspector: http://127.0.0.1:${actualPort}/ui/`);
  });
  const stop = () => server.close(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
