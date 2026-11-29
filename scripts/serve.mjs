import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat, realpath } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { api } from '../runtime/api.mjs';
const root = await realpath(fileURLToPath(new URL('../out/', import.meta.url)));
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.mjs': 'application/javascript',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.pdf': 'application/pdf',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.wasm': 'application/wasm',
};
const server = createServer(async (req, res) => {
  try {
    const host = req.headers.host || '';
    if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)) {
      res.writeHead(403).end();
      return;
    }
    const url = new URL(req.url, 'http://' + host);
    if (await api(req, res, url)) return;
    if (!['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    let pathname = decodeURIComponent(url.pathname);
    if (pathname.endsWith('/')) pathname += 'index.html';
    if (
      pathname.split('/').some((k) => k.startsWith('.') || k.includes('\\')) ||
      pathname.includes('\0')
    ) {
      res.writeHead(404).end();
      return;
    }
    let target;
    try {
      target = await realpath(resolve(root, '.' + pathname));
    } catch {
      res.writeHead(404).end();
      return;
    }
    const s = await stat(target);
    if (target.startsWith(root + sep) && s.isDirectory() && !url.pathname.endsWith('/')) {
      res.writeHead(308, { Location: url.pathname + '/' + url.search }).end();
      return;
    }
    if (!target.startsWith(root + sep) || !s.isFile()) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, {
      'Content-Type': mime[extname(target)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'Content-Length': s.size,
      'X-Board-Factory': '1',
      'X-Content-Type-Options': 'nosniff',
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
  console.error(
    error.code === 'EADDRINUSE' ? 'Board Factory port is already in use.' : error.message,
  );
  process.exitCode = error.code === 'EADDRINUSE' ? 98 : 1;
});
server.listen(Number(process.env.PORT ?? 4173), '127.0.0.1', () =>
  console.log('Board Factory · http://127.0.0.1:' + server.address().port),
);
