import { createServer } from 'node:http';
import next from 'next';
import { api } from './proxy';
import { publicOrigin, validateWebAccess, webAuthorized } from './access.mjs';
validateWebAccess();
const origin = publicOrigin();
const hosts = new Set([
  'localhost',
  '127.0.0.1',
  '[::1]',
  ...(origin ? [new URL(origin).hostname] : []),
]);
const hostname = '127.0.0.1';
const port = Number(process.env.PORT || 3000);
const app = next({ dev: true, hostname, port, webpack: true });
await app.prepare();
const handler = app.getRequestHandler();
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://' + req.headers.host);
    if (!hosts.has(url.hostname)) {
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
    if (!(await api(req, res, url))) await handler(req, res);
  } catch {
    if (!res.headersSent) res.writeHead(400);
    res.end();
  }
});
server.listen(port, hostname, () =>
  console.log('Electronics Lab · http://' + hostname + ':' + port),
);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close());
