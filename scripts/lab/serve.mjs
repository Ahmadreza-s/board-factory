import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat, realpath } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { api } from '../../runtime/api.mjs';
import { publicOrigin, validateWebAccess, webAuthorized } from './access.mjs';
validateWebAccess();

const root = await realpath(fileURLToPath(new URL('../../out/', import.meta.url)));
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.js': 'application/javascript',
  '.mjs': 'application/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.wasm': 'application/wasm',
};
const origin = publicOrigin();
const configured = origin ? new URL(origin) : null;
const hosts = new Set([
  'localhost',
  '127.0.0.1',
  '[::1]',
  ...(configured ? [configured.hostname] : []),
]);
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', configured || 'http://' + req.headers.host);
    const incoming = new URL('http://' + req.headers.host);
    if (!hosts.has(incoming.hostname)) {
      res.writeHead(403).end();
      return;
    }
    if (!webAuthorized(req.headers.authorization)) {
      res
        .writeHead(401, {
          'WWW-Authenticate': 'Basic realm="Electronics Lab", charset="UTF-8"',
          'Cache-Control': 'no-store',
        })
        .end('Operator sign-in required.');
      return;
    }
    let path = decodeURIComponent(url.pathname);
    const base = process.env.NEXT_PUBLIC_BASE_PATH || '';
    if (base) {
      if (path !== base && !path.startsWith(base + '/')) {
        res.writeHead(404).end();
        return;
      }
      path = path.slice(base.length) || '/';
    }
    const routed = new URL(url);
    routed.pathname = path;
    if (await api(req, res, routed)) return;
    if (!['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    if (path.endsWith('/')) path += 'index.html';
    // This formatter profile is an explicitly indexed public reference asset.
    // Other hidden files remain inaccessible, including private configuration.
    const publicReferenceProfile = path === '/lab/neo-reference/assets/firmware/.clang-format';
    if (
      path
        .split('/')
        .some((part) => (!publicReferenceProfile && part.startsWith('.')) || part.includes('\\')) ||
      path.includes('\0')
    ) {
      res.writeHead(404).end();
      return;
    }
    let target;
    try {
      target = await realpath(resolve(root, '.' + path));
    } catch {
      res.writeHead(404).end();
      return;
    }
    const info = await stat(target);
    if (!target.startsWith(root + sep) || !info.isFile()) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, {
      'Content-Type': mime[extname(target)] || 'application/octet-stream',
      'Content-Length': info.size,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'X-Electronics-Lab': '1',
    });
    if (req.method === 'HEAD') res.end();
    else
      createReadStream(target)
        .on('error', () => res.destroy())
        .pipe(res);
  } catch {
    if (!res.headersSent) res.writeHead(400);
    res.end();
  }
});
server.on('error', (error) => {
  console.error(error.message);
  process.exitCode = error.code === 'EADDRINUSE' ? 98 : 1;
});
server.listen(Number(process.env.PORT ?? 4173), process.env.BOARD_FACTORY_BIND || '127.0.0.1', () =>
  console.log('Electronics Lab · http://127.0.0.1:' + server.address().port),
);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close());
