import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { test } from 'node:test';
import { backendAddress, labProxy } from '../scripts/lab/proxy';
import { publicOrigin, validateWebAccess, webAuthorized } from '../scripts/lab/access.mjs';

const origin = 'http://127.0.0.1:4173';
test('only the new Lab prefix is handled, with no legacy product API fallback', async () => {
  for (const path of ['/api/engineering/health', '/api/ai', '/api/labyrinth', '/workbench/'])
    assert.equal(await labProxy(new Request(origin + path)), null);
});
test('backend configuration rejects credentials, arbitrary paths and external plaintext HTTP', () => {
  for (const url of [
    'http://eda.example.com',
    'https://user:secret@eda.example.com',
    'http://127.0.0.1:8765/path',
    'http://127.0.0.1:8765/?url=other',
    'ftp://127.0.0.1/',
  ])
    assert.throws(() => backendAddress({ BOARD_FACTORY_LAB_URL: url }));
  assert.equal(
    backendAddress({ BOARD_FACTORY_LAB_URL: 'https://eda.example.com' }).origin,
    'https://eda.example.com',
  );
});
test('a foreign browser origin cannot send project changes through the proxy', async () => {
  const response = await labProxy(
    new Request(origin + '/api/lab/projects', {
      method: 'POST',
      headers: { origin: 'https://other.example' },
      body: '{}',
    }),
  );
  assert.equal(response?.status, 403);
});
test('declared and streamed oversized bodies are rejected before execution', async () => {
  const declared = await labProxy(
    new Request(origin + '/api/lab/projects', {
      method: 'POST',
      headers: { 'content-length': '3000000' },
      body: '{}',
    }),
  );
  assert.equal(declared?.status, 413);
  const streamed = await labProxy(
    new Request(origin + '/api/lab/projects', {
      method: 'POST',
      body: new Uint8Array(2 * 1024 * 1024 + 1),
    }),
  );
  assert.equal(streamed?.status, 413);
});
test('real loopback forwarding keeps server credentials private and preserves artifact evidence headers', async () => {
  const requests: { path: string; method: string; body: string; token: boolean }[] = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += String(chunk);
    requests.push({
      path: req.url || '',
      method: req.method || '',
      body,
      token: req.headers.authorization === 'Bearer fixture-token',
    });
    res.writeHead(200, {
      'content-type': 'application/json',
      etag: '"verified-digest"',
      'x-lab-inspection-only': 'true',
      'x-lab-preview': 'inspection-only',
      'set-cookie': 'do-not-forward=1',
    });
    res.end(JSON.stringify({ accepted: true }));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address !== 'string');
  const env = {
    BOARD_FACTORY_LAB_URL: 'http://127.0.0.1:' + address.port,
    BOARD_FACTORY_LAB_TOKEN: 'fixture-token',
  };
  try {
    const response = await labProxy(
      new Request(origin + '/api/lab/projects/p1?version=2', {
        method: 'PATCH',
        headers: { authorization: 'Bearer browser-forgery', 'content-type': 'application/json' },
        body: '{"title":"sensor"}',
      }),
      env,
    );
    assert.equal(response?.status, 200);
    assert(response);
    assert.equal(response?.headers.get('etag'), '"verified-digest"');
    assert.equal(response?.headers.get('x-lab-inspection-only'), 'true');
    assert.equal(response?.headers.get('x-lab-preview'), 'inspection-only');
    assert.equal(response?.headers.get('set-cookie'), null);
    assert.equal(response?.headers.get('authorization'), null);
    assert.deepEqual(await response.json(), { accepted: true });
    assert.deepEqual(requests[0], {
      path: '/projects/p1?version=2',
      method: 'PATCH',
      body: '{"title":"sensor"}',
      token: true,
    });
    const suspicious = await labProxy(new Request(origin + '/api/lab//foreign.example/path'), env);
    assert.equal(suspicious?.status, 200);
    await suspicious?.arrayBuffer();
    assert.equal(requests[1].path, '//foreign.example/path');
    assert.equal(requests[1].token, true);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
test('unreachable service produces an actionable availability status', async () => {
  const response = await labProxy(new Request(origin + '/api/lab/health'), {
    BOARD_FACTORY_LAB_URL: 'http://127.0.0.1:1',
  });
  assert.equal(response?.status, 503);
  assert(response);
  assert.match((await response.json()).detail, /Lab service is unavailable/);
});
test('a publicly bound web app fails closed without explicit authenticated HTTPS configuration', () => {
  assert.throws(() => validateWebAccess({ BOARD_FACTORY_BIND: '0.0.0.0' }));
  assert.throws(() =>
    validateWebAccess({
      BOARD_FACTORY_LAB_LOGIN_USER: 'operator',
      BOARD_FACTORY_LAB_LOGIN_PASSWORD: 'short',
    }),
  );
});
test('a public reverse proxy requires operator sign-in even when the web listener is loopback', () => {
  assert.throws(() =>
    validateWebAccess({
      BOARD_FACTORY_PUBLIC_ORIGIN: 'https://lab.example.com',
      BOARD_FACTORY_LAB_TOKEN: 'private-api-fixture',
    }),
  );
  assert.equal(
    validateWebAccess({
      BOARD_FACTORY_PUBLIC_ORIGIN: 'https://lab.example.com/',
      BOARD_FACTORY_LAB_TOKEN: 'private-api-fixture',
      BOARD_FACTORY_LAB_LOGIN_USER: 'operator',
      BOARD_FACTORY_LAB_LOGIN_PASSWORD: 'fixture-long-secret-123456',
    }),
    true,
  );
});
test('public origins normalize a root slash and reject credentials, paths and malformed HTTPS', () => {
  assert.equal(
    publicOrigin({ BOARD_FACTORY_PUBLIC_ORIGIN: 'https://lab.example.com/' }),
    'https://lab.example.com',
  );
  for (const value of [
    'https://',
    'https://person:secret@lab.example.com',
    'https://lab.example.com/app',
    'https://lab.example.com?query=1',
    'https://lab.example.com/#fragment',
    'http://lab.example.com',
  ])
    assert.throws(() => publicOrigin({ BOARD_FACTORY_PUBLIC_ORIGIN: value }));
});
test('shared operator web access accepts only the configured credentials', () => {
  const env = {
    BOARD_FACTORY_LAB_LOGIN_USER: 'operator',
    BOARD_FACTORY_LAB_LOGIN_PASSWORD: 'fixture-long-secret-123456',
  };
  assert.equal(webAuthorized(undefined, env), false);
  assert.equal(
    webAuthorized('Basic ' + Buffer.from('operator:incorrect').toString('base64'), env),
    false,
  );
  assert.equal(
    webAuthorized(
      'Basic ' + Buffer.from('operator:fixture-long-secret-123456').toString('base64'),
      env,
    ),
    true,
  );
  assert.equal(webAuthorized(undefined, {}), true);
});
