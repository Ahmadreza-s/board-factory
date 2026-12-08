import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { validateDesign } from '../src/lib/engineering-service/client';
import { handleEngineering } from '../src/lib/engineering-service/proxy';

test('generated browser schema accepts the migrated fixture and rejects incompatible units', async () => {
  const design = JSON.parse(
    await readFile('engineering/fixtures/stm32-reference.design.json', 'utf8'),
  );
  assert.equal(validateDesign(design), true);
  design.geometry.units = 'inch';
  assert.equal(validateDesign(design), false);
  design.geometry.units = 'mm';
  design.parts[0].pins[0].no_connect = 'yes';
  assert.equal(validateDesign(design), false);
});

test('same-origin proxy forwards lifecycle requests and attachment headers to a loopback companion', async () => {
  const received: string[] = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    received.push(req.method + ' ' + req.url + ' ' + body);
    res.writeHead(202, {
      'Content-Type': 'application/json',
      'Content-Disposition': 'attachment; filename="evidence.json"',
    });
    res.end('{"accepted":true}');
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    assert(address && typeof address !== 'string');
    const env = { BOARD_FACTORY_ENGINEERING_URL: `http://127.0.0.1:${address.port}` };
    const response = await handleEngineering(
      new Request('http://127.0.0.1:3000/api/engineering/runs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:3000' },
        body: '{}',
      }),
      env,
    );
    assert.equal(response?.status, 202);
    assert.equal(
      response?.headers.get('content-disposition'),
      'attachment; filename="evidence.json"',
    );
    assert.deepEqual(await response?.json(), { accepted: true });
    assert.deepEqual(received, ['POST /runs {}']);
    const nested = await handleEngineering(
      new Request('http://127.0.0.1:3000/api/engineering//untrusted.example/health'),
      env,
    );
    assert.equal(nested?.status, 202);
    assert.equal(received[1], 'GET //untrusted.example/health ');
  } finally {
    server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
  }
});

test('proxy rejects remote execution endpoints and foreign origins, and explains an offline service', async () => {
  const url = 'http://127.0.0.1:3000/api/engineering/health';
  assert.equal(
    (
      await handleEngineering(new Request(url), {
        BOARD_FACTORY_ENGINEERING_URL: 'https://external.example',
      })
    )?.status,
    503,
  );
  assert.equal(
    (
      await handleEngineering(
        new Request(url, { headers: { Origin: 'https://external.example' } }),
        {},
      )
    )?.status,
    403,
  );
  assert.equal(await handleEngineering(new Request('http://127.0.0.1:3000/api/catalog'), {}), null);
  const response = await handleEngineering(new Request(url), {
    BOARD_FACTORY_ENGINEERING_URL: 'http://127.0.0.1:1',
  });
  assert(response);
  assert.equal(response.status, 503);
  assert.match((await response.json()).detail, /engineering:dev/);
});
