/* global deployment */
const base = new URL(self.registration.scope);
const encoder = new TextEncoder();
const tickets = new Map();
const sessions = new Map();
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
  ico: 'image/x-icon',
  woff2: 'font/woff2',
  wasm: 'application/wasm',
  zip: 'application/zip',
  pdf: 'application/pdf',
  mp4: 'video/mp4',
};
const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };

self.addEventListener('install', (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

function prune(entries) {
  const now = Date.now();
  for (const [id, entry] of entries) if (entry.expires <= now) entries.delete(id);
}

async function load(key, filename) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(filename)));
  const identifier = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
  const resource = new URL('_sealed/' + identifier + '.bin', base);
  resource.searchParams.set('v', deployment.release);
  const response = await fetch(resource, { cache: 'force-cache' });
  if (response.status === 404) return null;
  if (!response.ok) throw Error('The preview files are unavailable.');
  const raw = new Uint8Array(await response.arrayBuffer());
  const bytes = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: raw.subarray(0, 12), additionalData: encoder.encode(filename) },
      key,
      raw.subarray(12),
    ),
  );
  if (bytes[0] === 0) return bytes.subarray(1);
  if (bytes[0] !== 1) throw Error('Unsupported preview file format.');
  return new Blob([bytes.subarray(1)]).stream().pipeThrough(new DecompressionStream('gzip'));
}

async function unlock(event) {
  const port = event.ports[0];
  if (!port || !event.source?.url.startsWith(base.href)) return;
  const { username, password } = event.data || {};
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
    const salt = Uint8Array.from(atob(deployment.salt), (byte) => byte.charCodeAt(0));
    const key = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt, iterations: deployment.iterations, hash: 'SHA-256' },
      material,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt'],
    );
    const proof = await load(key, '__login_check__');
    if (!proof || new TextDecoder().decode(proof) !== 'Board Factory Preview')
      throw Error('Verification file unavailable.');
    prune(tickets);
    const ticket = crypto.randomUUID();
    tickets.set(ticket, { key, expires: Date.now() + 15000 });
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
self.addEventListener('message', (event) => event.waitUntil(unlock(event)));

async function protectedResponse(event, url, path) {
  const navigating = event.request.mode === 'navigate';
  prune(sessions);
  prune(tickets);
  let session = sessions.get(event.clientId);
  if (navigating) {
    const ticketId = url.searchParams.get('__bf_ticket');
    const ticket = tickets.get(ticketId);
    if (ticket) {
      tickets.delete(ticketId);
      session = { key: ticket.key, expires: Date.now() + 4 * 60 * 60 * 1000 };
    }
    if (session && event.resultingClientId) sessions.set(event.resultingClientId, session);
  }
  if (!session) {
    if (navigating) return fetch(new URL('index.html', base), { cache: 'no-store' });
    return new Response('Preview locked.', { status: 401, headers });
  }

  try {
    let filename = path.endsWith('/') || path === '' ? path + 'index.html' : path;
    let content = await load(session.key, filename);
    let status = 200;
    if (content === null && navigating && !filename.includes('.')) {
      filename += '/index.html';
      content = await load(session.key, filename);
    }
    if (content === null && navigating) {
      filename = '404.html';
      content = await load(session.key, filename);
      status = 404;
    }
    if (content === null) return new Response('File not found.', { status: 404, headers });
    return new Response(event.request.method === 'HEAD' ? null : content, {
      status,
      headers: {
        ...headers,
        'X-Content-Type-Options': 'nosniff',
        'Content-Type': mediaTypes[filename.split('.').at(-1)] || 'application/octet-stream',
      },
    });
  } catch {
    return new Response('Unable to read the preview file. Reload and try again.', {
      status: 503,
      headers,
    });
  }
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) return;
  const encoded = url.pathname.slice(base.pathname.length);
  if (
    encoded.startsWith('_sealed/') ||
    ['gate-login.js', 'gate-worker.js', '.nojekyll'].includes(encoded)
  )
    return;
  if (event.request.method !== 'GET' && event.request.method !== 'HEAD') return;
  let path;
  try {
    path = decodeURIComponent(encoded);
  } catch {
    event.respondWith(new Response('Invalid path.', { status: 400, headers }));
    return;
  }
  event.respondWith(protectedResponse(event, url, path));
});
