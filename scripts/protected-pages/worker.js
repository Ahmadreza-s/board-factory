/* global deployment, createExportPolicy */
const base = new URL(self.registration.scope);
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const tickets = new Map();
const sessions = new Map();
const exportPolicy = createExportPolicy();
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
async function sha256(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}
function exportReceipt(session, entry) {
  const receipt = session.consents.get(entry.candidate.run_id);
  if (!receipt) return null;
  if (
    receipt.release !== deployment.release ||
    !exportPolicy.matches(entry.candidate, { ...receipt, consent: true }, entry.fingerprint)
  ) {
    session.consents.delete(entry.candidate.run_id);
    return null;
  }
  return receipt;
}
function exportMessage(event, session, port) {
  const request = event.data;
  const fail = (status, error) => port.postMessage({ status, error });
  if (!session) {
    fail(401, 'Sign in before reviewing a preview export.');
    return;
  }
  const entry = session.candidates.get(request.run_id);
  if (!entry) {
    if (request.type === 'protected-pages:export-status') {
      port.postMessage({
        type: request.type,
        candidate: null,
        candidate_sha256: null,
        receipt: null,
      });
      return;
    }
    fail(404, 'No checked preview export candidate is staged for this run.');
    return;
  }
  prune(session.challenges);
  const { candidate, fingerprint } = entry;
  if (request.type === 'protected-pages:export-status') {
    port.postMessage({
      type: request.type,
      candidate,
      candidate_sha256: fingerprint,
      receipt: exportReceipt(session, entry),
    });
    return;
  }
  if (request.type === 'protected-pages:export-challenge') {
    const challenge = crypto.randomUUID();
    const expires = Date.now() + 2 * 60 * 1000;
    session.challenges.set(challenge, {
      source: event.source.id,
      run_id: candidate.run_id,
      fingerprint,
      expires,
    });
    port.postMessage({
      type: request.type,
      challenge,
      expires_at: new Date(expires).toISOString(),
      candidate,
      candidate_sha256: fingerprint,
    });
    return;
  }
  if (request.type !== 'protected-pages:export-consent') return;
  const challenge = session.challenges.get(request.challenge);
  if (!challenge) {
    fail(409, 'This review expired or was already used. Open the export review again.');
    return;
  }
  if (challenge.source !== event.source.id) {
    fail(403, 'This export review belongs to another page. Open a new review in this tab.');
    return;
  }
  if (request.consent !== true) {
    fail(422, 'Explicit consent is required for these exact preview files.');
    return;
  }
  if (
    challenge.run_id !== candidate.run_id ||
    challenge.fingerprint !== fingerprint ||
    !exportPolicy.matches(candidate, request, fingerprint)
  ) {
    fail(409, 'The displayed run or ZIP content changed. Review the current exact files again.');
    return;
  }
  let reviewer;
  try {
    reviewer = exportPolicy.reviewer(request.reviewer);
  } catch (reason) {
    fail(422, reason.message);
    return;
  }
  session.challenges.delete(request.challenge);
  const receipt = {
    scope: 'preview-session',
    review_id: crypto.randomUUID(),
    reviewer,
    approved_at: new Date().toISOString(),
    run_id: candidate.run_id,
    input_hash: candidate.input_hash,
    artifact_id: candidate.artifact_id,
    sha256: candidate.sha256,
    candidate_sha256: fingerprint,
    release: deployment.release,
    engineering_approved: false,
    physical_testing: 'pending',
  };
  session.consents.set(candidate.run_id, receipt);
  port.postMessage({ type: request.type, receipt });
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
async function loadForSession(session, filename) {
  const guarded = session.guardedFiles.get(filename);
  if (guarded && !exportReceipt(session, guarded.entry))
    return {
      error: jsonError(
        'Review and explicitly consent to these exact native ZIP files in this preview session before downloading.',
        403,
      ),
    };
  let content;
  try {
    content = await load(session.key, filename);
  } catch (reason) {
    if (guarded) session.consents.delete(guarded.entry.candidate.run_id);
    throw reason;
  }
  if (
    guarded &&
    (!content ||
      content.byteLength !== guarded.download.bytes ||
      (await sha256(content)) !== guarded.download.sha256)
  ) {
    session.consents.delete(guarded.entry.candidate.run_id);
    return {
      error: jsonError(
        'The staged native ZIP changed. Consent was cleared; capture and review the exact files again.',
        409,
      ),
    };
  }
  return { content, guarded };
}
async function handleMessage(event) {
  const requestId = event.data?.request_id;
  const port =
    event.ports?.[0] ??
    (typeof requestId === 'string' && /^[a-f0-9-]{36}$/.test(requestId) && event.source?.postMessage
      ? { postMessage: (value) => event.source.postMessage({ ...value, request_id: requestId }) }
      : null);
  if (!port) return;
  if (!validSource(event.source)) {
    port.postMessage({
      status: 403,
      error: 'The browser could not verify this preview page. Reset sign-in and try again.',
    });
    return;
  }
  prune(sessions);
  prune(tickets);
  if (
    [
      'protected-pages:export-status',
      'protected-pages:export-challenge',
      'protected-pages:export-consent',
    ].includes(event.data?.type)
  ) {
    exportMessage(event, sessions.get(event.source.id), port);
    return;
  }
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
    const candidates = new Map();
    const guardedFiles = new Map();
    for (const raw of manifest.export_candidates ?? []) {
      const candidate = exportPolicy.candidate(raw);
      const fingerprint = await sha256(encoder.encode(exportPolicy.canonical(candidate)));
      if (fingerprint !== raw.candidate_sha256 || candidates.has(candidate.run_id))
        throw Error('Preview export metadata changed.');
      const entry = { candidate, fingerprint };
      candidates.set(candidate.run_id, entry);
      for (const download of candidate.downloads) {
        if (guardedFiles.has(download.file)) throw Error('Preview export files are ambiguous.');
        guardedFiles.set(download.file, { entry, download });
      }
    }
    const ticket = crypto.randomUUID();
    tickets.set(ticket, { key, routes, candidates, guardedFiles, expires: Date.now() + 15000 });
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
        candidates: ticket.candidates,
        guardedFiles: ticket.guardedFiles,
        challenges: new Map(),
        consents: new Map(),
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
    let opened = await loadForSession(session, filename);
    if (opened.error) return opened.error;
    let status = alias?.status ?? 200;
    if (opened.content === null && navigating && !filename.includes('.')) {
      filename += '/index.html';
      opened = await loadForSession(session, filename);
      if (opened.error) return opened.error;
    }
    if (opened.content === null && navigating) {
      filename = '404.html';
      opened = await loadForSession(session, filename);
      if (opened.error) return opened.error;
      status = 404;
    }
    if (opened.content === null) return jsonError('File not found.', 404);
    return bytesResponse(event.request, opened.content, status, {
      'content-type': mediaTypes[filename.split('.').at(-1)] || 'application/octet-stream',
      ...(alias?.headers ?? {}),
      ...(opened.guarded
        ? {
            'content-type': 'application/zip',
            etag: '"' + opened.guarded.download.sha256 + '"',
            'content-disposition':
              'attachment; filename="' + opened.guarded.download.filename + '"',
            'x-preview-export-scope': 'preview-session',
          }
        : {}),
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
