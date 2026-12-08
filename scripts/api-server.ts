import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { handleAI } from '../src/lib/catalog/ai-handler';
import { handleEngineering } from '../src/lib/engineering-service/proxy';
export async function api(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
  if (!url.pathname.startsWith('/api/')) return false;
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers))
    if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(', ') : value);
  const init: RequestInit & { duplex?: 'half' } = {
    method: req.method,
    headers,
    signal: controller.signal,
  };
  if (!['GET', 'HEAD'].includes(req.method || 'GET')) {
    init.body = Readable.toWeb(req) as ReadableStream<Uint8Array<ArrayBuffer>>;
    init.duplex = 'half';
  }
  const request = new Request(url, init);
  const answer =
    (await handleEngineering(request, process.env)) ?? (await handleAI(request, process.env));
  if (!answer) {
    res.writeHead(404).end();
    return true;
  }
  res.writeHead(answer.status, Object.fromEntries(answer.headers));
  res.end(Buffer.from(await answer.arrayBuffer()));
  return true;
}
