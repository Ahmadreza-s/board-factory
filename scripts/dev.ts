import { createServer } from 'node:http';
import next from 'next';
import { api } from './api-server';
const hostname = '127.0.0.1',
  port = Number(process.env.PORT || 3000);
const app = next({ dev: true, hostname, port, webpack: true });
await app.prepare();
const handler = app.getRequestHandler();
createServer(async (req, res) => {
  try {
    const host = req.headers.host || '';
    if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host)) {
      res.writeHead(403).end();
      return;
    }
    if (!(await api(req, res, new URL(req.url || '/', 'http://' + host)))) await handler(req, res);
  } catch {
    if (!res.headersSent) res.writeHead(400);
    res.end();
  }
}).listen(port, hostname, () => console.log('Board Factory · http://' + hostname + ':' + port));
