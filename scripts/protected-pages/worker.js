/* global deployment */
const base = new URL(self.registration.scope);
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const tickets = new Map();
const sessions = new Map();
const proofName = '__protected_login_check__';
const routesName = '__protected_routes__.json';
const mediaTypes = {
  css: 'text/css; charset=utf-8',
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  json: 'application/json',
  txt: 'text/plain; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  ico: 'image/x-icon',
  woff: 'font/woff',
  woff2: 'font/woff2',
  wasm: 'application/wasm',
  zip: 'application/zip',
  pdf: 'application/pdf',
  mp4: 'video/mp4',
  glb: 'model/gltf-binary',
  gltf: 'model/gltf+json',
  stl: 'model/stl',
  step: 'model/step',
  stp: 'model/step',
};
const headers = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin',
};
self.addEventListener('install', (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

function prune(entries) {
  const now = Date.now();
  for (const [id, entry] of entries) if (entry.expires <= now) entries.delete(id);
}
function jsonError(detail, status) {
  return new Response(JSON.stringify({ detail }), {
    status,
    headers: { ...headers, 'Content-Type': 'application/json' },
  });
}
function validSource(source) {
  if (!source?.url) return false;
  const url = new URL(source.url);
  return url.origin === base.origin && url.pathname.startsWith(base.pathname);
}
function routeKey(path, search) {
  const query = new URLSearchParams(
    [...search].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  ).toString();
  return '/' + path + (query ? '?' + query : '');
}
async function load(key, filename) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(filename)));
  const id = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
  const resource = new URL('_sealed/' + id + '.bin', base);
  resource.searchParams.set('v', deployment.release);
  // Only ciphertext may enter the browser HTTP cache, under this release identity.
  const response = await fetch(resource, { cache: 'force-cache', credentials: 'omit' });
  if (response.status === 404) return null;
  if (!response.ok) throw Error('Preview files unavailable.');
  const raw = new Uint8Array(await response.arrayBuffer());
  const bytes = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: raw.subarray(0, 12), additionalData: encoder.encode(filename) },
      key,
      raw.subarray(12),
    ),
  );
  if (bytes[0] === 0) return bytes.subarray(1);
  if (bytes[0] !== 1) throw Error('Unsupported protected preview format.');
  return new Uint8Array(
    await new Response(
      new Blob([bytes.subarray(1)]).stream().pipeThrough(new DecompressionStream('gzip')),
    ).arrayBuffer(),
  );
}
async function handleMessage(event) {
  const port = event.ports[0];
  if (!port || !validSource(event.source)) return;
  prune(sessions);
  prune(tickets);
  if (event.data?.type === 'protected-pages:status') {
    port.postMessage({
      type: 'protected-pages:status',
      unlocked: sessions.has(event.source.id),
      release: deployment.release,
    });
    return;
  }
  if (event.data?.type === 'protected-pages:logout') {
    sessions.clear();
    tickets.clear();
    port.postMessage({ type: 'protected-pages:logged-out' });
    for (const client of await self.clients.matchAll({ type: 'window' }))
      if (validSource(client)) client.postMessage({ type: 'protected-pages:locked' });
    return;
  }
  if (event.data?.type !== 'protected-pages:unlock') return;
  const { username, password } = event.data;
  if (
    typeof username !== 'string' ||
    typeof password !== 'string' ||
    username.length > 128 ||
    password.length > 256
  ) {
    port.postMessage({ error: 'Check your username and password.' });
    return;
  }
  try {
    const material = await crypto.subtle.importKey(
      'raw',
      encoder.encode(JSON.stringify([username, password])),
      'PBKDF2',
      false,
      ['deriveKey'],
    );
    const key = await crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: Uint8Array.from(atob(deployment.salt), (byte) => byte.charCodeAt(0)),
        iterations: deployment.iterations,
        hash: 'SHA-256',
      },
      material,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt'],
    );
    const proof = await load(key, proofName);
    if (!proof || decoder.decode(proof) !== 'Board Factory protected preview v2')
      throw Error('Verification unavailable.');
    const manifest = JSON.parse(decoder.decode(await load(key, routesName)));
    const routes = new Map(manifest.routes.map((route) => [route.path, route]));
    const ticket = crypto.randomUUID();
    tickets.set(ticket, { key, routes, expires: Date.now() + 15000 });
    port.postMessage({ ticket });
  } catch (reason) {
    port.postMessage({
      error:
        reason.name === 'OperationError'
          ? 'Check your username and password.'
          : 'Unable to unlock the preview. Reload and try again.',
    });
  }
}
self.addEventListener('message', (event) => event.waitUntil(handleMessage(event)));

function bytesResponse(request, bytes, status, contentHeaders) {
  const responseHeaders = { ...headers, ...contentHeaders, 'Accept-Ranges': 'bytes' };
  let body = bytes;
  const range = request.headers.get('range');
  const ifRange = request.headers.get('if-range');
  if (range && status === 200 && (!ifRange || ifRange === responseHeaders.etag)) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    let start, end;
    if (match && (match[1] || match[2])) {
      if (!match[1]) {
        start = Math.max(0, bytes.length - Number(match[2]));
        end = bytes.length - 1;
      } else {
        start = Number(match[1]);
        end = match[2] ? Math.min(Number(match[2]), bytes.length - 1) : bytes.length - 1;
      }
    }
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < 0 ||
      start > end ||
      start >= bytes.length
    ) {
      return new Response(null, {
        status: 416,
        headers: {
          ...responseHeaders,
          'Content-Range': 'bytes */' + bytes.length,
          'Content-Length': '0',
        },
      });
    }
    body = bytes.subarray(start, end + 1);
    status = 206;
    responseHeaders['Content-Range'] = `bytes ${start}-${end}/${bytes.length}`;
  }
  responseHeaders['Content-Length'] = String(body.byteLength);
  return new Response(request.method === 'HEAD' || [204, 205, 304].includes(status) ? null : body, {
    status,
    headers: responseHeaders,
  });
}
async function protectedResponse(event, url, encoded, path) {
  const navigating = event.request.mode === 'navigate';
  prune(sessions);
  prune(tickets);
  let session = sessions.get(event.clientId);
  if (navigating) {
    const ticketId = url.searchParams.get('__bf_ticket');
    const ticket = tickets.get(ticketId);
    if (ticket) {
      tickets.delete(ticketId);
      session = {
        key: ticket.key,
        routes: ticket.routes,
        expires: Date.now() + 4 * 60 * 60 * 1000,
      };
    }
    if (session && event.resultingClientId) sessions.set(event.resultingClientId, session);
  }
  if (!session) {
    if (navigating) return fetch(new URL('index.html', base), { cache: 'no-store' });
    return jsonError('Preview locked. Sign in to continue.', 401);
  }
  if (!['GET', 'HEAD'].includes(event.request.method))
    return jsonError(
      'This published preview is read-only. Open the local lab to create or change designs.',
      405,
    );
  if ([proofName, routesName].includes(path)) return jsonError('File not found.', 404);
  try {
    const api = path.startsWith('api/lab/');
    const alias = api ? session.routes.get(routeKey(encoded, url.searchParams)) : null;
    if (api && !alias)
      return jsonError('This response is not included in the frozen preview.', 404);
    let filename = alias?.file ?? (path.endsWith('/') || path === '' ? path + 'index.html' : path);
    let content = await load(session.key, filename);
    let status = alias?.status ?? 200;
    if (content === null && navigating && !filename.includes('.')) {
      filename += '/index.html';
      content = await load(session.key, filename);
    }
    if (content === null && navigating) {
      filename = '404.html';
      content = await load(session.key, filename);
      status = 404;
    }
    if (content === null) return jsonError('File not found.', 404);
    return bytesResponse(event.request, content, status, {
      'content-type': mediaTypes[filename.split('.').at(-1)] || 'application/octet-stream',
      ...(alias?.headers ?? {}),
    });
  } catch {
    return jsonError('Unable to read this preview file. Reload and sign in again.', 503);
  }
}
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) return;
  const encoded = url.pathname.slice(base.pathname.length);
  if (
    encoded.startsWith('_sealed/') ||
    ['gate-login.js', 'gate-worker.js', 'gate-session.js', '.nojekyll'].includes(encoded)
  )
    return;
  let path;
  try {
    path = decodeURIComponent(encoded);
    if (
      path.includes('\\') ||
      [...path].some(
        (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
      ) ||
      path.split('/').some((part) => part === '.' || part === '..')
    )
      throw Error('Invalid path.');
  } catch {
    event.respondWith(jsonError('Invalid path.', 400));
    return;
  }
  event.respondWith(protectedResponse(event, url, encoded, path));
});
