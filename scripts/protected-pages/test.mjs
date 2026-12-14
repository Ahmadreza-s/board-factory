import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { chromium } from 'playwright-core';
import { buildProtectedPreview } from './build.mjs';
import { checkedBase, readCredentials } from './lib.mjs';

const [requestedSite, credentialsFile, requestedBase = '/board-factory-preview/'] =
  process.argv.slice(2);
const isolated = !requestedSite;
const base = checkedBase(requestedBase);
const reportPath = resolve(
  process.env.PROTECTED_PAGES_REPORT || 'dist/protected-pages/acceptance.json',
);
let scratch, server, browser;
const pages = [];
try {
  let site = requestedSite;
  let credentials = credentialsFile;
  let nativeBytes, assetDigest;
  if (isolated) {
    scratch = await mkdtemp(join(tmpdir(), 'board-preview-fixture-'));
    const source = join(scratch, 'source');
    const target = join(scratch, 'encrypted');
    await mkdir(join(source, 'native'), { recursive: true });
    await mkdir(join(source, 'snapshot'));
    await mkdir(join(source, 'other'));
    credentials = join(scratch, 'private-login.txt');
    await writeFile(
      credentials,
      'Username: test-' +
        randomBytes(8).toString('hex') +
        '\nPassword: ' +
        randomBytes(24).toString('base64url') +
        '\n',
      { mode: 0o600 },
    );
    const html =
      '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Encrypted fixture</title><script defer src="' +
      base +
      'app.js"></script></head><body><main><h1>Encrypted design fixture</h1><p id="status">Loading frozen projects</p><a href="' +
      base +
      '?project=fixture">Other design</a><button type="button" id="logout">Sign out</button></main></body></html>';
    await writeFile(join(source, 'index.html'), html);
    await writeFile(join(source, 'other/index.html'), html);
    await writeFile(
      join(source, '404.html'),
      html.replace('Encrypted design fixture', 'Unknown design'),
    );
    await writeFile(
      join(source, 'app.js'),
      `fetch('${base}api/lab/projects').then(r=>r.json()).then(p=>document.querySelector('#status').textContent=p[0].title);document.querySelector('#logout').onclick=()=>{const c=new MessageChannel();c.port1.onmessage=()=>location.replace('${base}');navigator.serviceWorker.controller.postMessage({type:'protected-pages:logout'},[c.port2])};`,
    );
    nativeBytes = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><title>PRIVATE-NATIVE-BOARD-FIXTURE</title><rect width="100" height="75"/></svg>',
    );
    assetDigest = createHash('sha256').update(nativeBytes).digest('hex');
    await writeFile(join(source, 'native/board.svg'), nativeBytes);
    await writeFile(
      join(source, 'native/assembly.glb'),
      Buffer.concat([Buffer.from('glTF'), randomBytes(2000)]),
    );
    await writeFile(
      join(source, 'snapshot/projects.json'),
      JSON.stringify([{ id: 'fixture', title: 'Frozen STM32 fixture' }]),
    );
    await writeFile(
      join(source, 'snapshot/events.json'),
      JSON.stringify([{ sequence: 1, message: 'Verified native fixture' }]),
    );
    await writeFile(
      join(source, 'snapshot/tamper.json'),
      JSON.stringify({ private: 'Ciphertext authentication fixture' }),
    );
    const aliases = join(scratch, 'private-routes.json');
    await writeFile(
      aliases,
      JSON.stringify({
        version: 1,
        routes: [
          {
            path: '/api/lab/projects',
            file: 'snapshot/projects.json',
            headers: { 'Content-Type': 'application/json' },
          },
          {
            path: '/api/lab/events?z=last&a=first',
            file: 'snapshot/events.json',
            headers: { 'Content-Type': 'application/json' },
          },
          {
            path: '/api/lab/runs/fixture/previews/pcb',
            file: 'native/board.svg',
            headers: {
              'Content-Type': 'image/svg+xml',
              ETag: '"' + assetDigest + '"',
              'X-Lab-Preview': 'verified-fixture',
            },
          },
        ],
      }),
    );
    await buildProtectedPreview({
      input: source,
      output: target,
      base,
      credentials,
      routes: aliases,
    });
    const login = await readCredentials(credentials);
    for (const name of await readdir(target)) {
      if (name === '_sealed') continue;
      const content = await readFile(join(target, name));
      for (const secret of [
        login.username,
        login.password,
        'PRIVATE-NATIVE-BOARD-FIXTURE',
        'Frozen STM32 fixture',
      ])
        assert(
          !content.includes(Buffer.from(secret)),
          'Published plaintext contains private fixture data.',
        );
    }
    const sealedNames = await readdir(join(target, '_sealed'));
    assert(sealedNames.every((name) => /^[a-f0-9]{64}\.bin$/.test(name)));
    const tamperPath = join(
      target,
      '_sealed',
      createHash('sha256').update('snapshot/tamper.json').digest('hex') + '.bin',
    );
    const tampered = await readFile(tamperPath);
    tampered[tampered.length - 1] ^= 1;
    await writeFile(tamperPath, tampered);
    site = target;
  }
  if (!site || !credentials)
    throw Error(
      'Usage: node scripts/protected-pages/test.mjs [DIRECTORY_OR_HTTPS_URL PRIVATE_LOGIN [BASE]]',
    );
  const login = await readCredentials(credentials);
  let url = site;
  if (!site.startsWith('https://')) {
    const root = resolve(site);
    server = createServer(async (request, response) => {
      const pathname = new URL(request.url, 'http://localhost').pathname;
      if (!pathname.startsWith(base)) {
        response.writeHead(404).end();
        return;
      }
      const path = resolve(root, decodeURIComponent(pathname.slice(base.length)) || 'index.html');
      if (!path.startsWith(root + sep)) {
        response.writeHead(400).end();
        return;
      }
      try {
        const body = await readFile(path);
        response
          .writeHead(200, {
            'Content-Type': path.endsWith('.html')
              ? 'text/html'
              : path.endsWith('.js')
                ? 'text/javascript'
                : 'application/octet-stream',
            'Cache-Control': 'no-store',
          })
          .end(body);
      } catch {
        response
          .writeHead(404, { 'Content-Type': 'text/html' })
          .end(await readFile(join(root, '404.html')));
      }
    }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    url = 'http://127.0.0.1:' + server.address().port + base;
  } else {
    const parsed = new URL(url);
    if (parsed.pathname !== base) throw Error('The HTTPS URL must match the configured site base.');
  }
  const anonymous = await fetch(url);
  assert.match(await anonymous.text(), /data-protected-login/);
  for (const path of ['api/lab/projects', 'native/board.svg', '_next/static/unknown.js']) {
    const resource = await fetch(url + path);
    assert.equal(resource.status, 404);
    assert.doesNotMatch(
      await resource.text(),
      /PRIVATE-NATIVE-BOARD-FIXTURE|Frozen STM32 fixture|<svg/,
    );
  }
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const page = await context.newPage();
  pages.push(page);
  page.setDefaultTimeout(20000);
  const requestUrls = [];
  const credentialRequests = [];
  context.on('request', (request) => {
    requestUrls.push(request.url());
    if (
      request.url().includes(login.username) ||
      request.url().includes(login.password) ||
      (request.postData() || '').includes(login.password)
    )
      credentialRequests.push(true);
  });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  async function signIn(target, username, password) {
    await target.getByLabel('Username', { exact: true }).fill(username);
    await target.getByLabel('Password', { exact: true }).fill(password);
    const submit = target.getByRole('button', { name: 'Open design studio', exact: true });
    await submit.waitFor();
    await target.waitForFunction(() => !document.querySelector('form button').disabled);
    await submit.click();
  }
  async function unlocked(target) {
    if (isolated) {
      await target
        .getByRole('heading', { name: 'Encrypted design fixture', exact: true })
        .waitFor();
      await target.getByText('Frozen STM32 fixture', { exact: true }).waitFor();
    } else {
      await target.waitForFunction(
        () => !document.querySelector('[data-protected-login]') && document.querySelector('h1'),
      );
      const data = await target.evaluate(async (base) => {
        const response = await fetch(base + 'api/lab/projects');
        return { status: response.status, projects: await response.json() };
      }, base);
      assert.equal(data.status, 200);
      assert(Array.isArray(data.projects) && data.projects.length >= 1);
    }
    assert(
      !new URL(target.url()).searchParams.has('__bf_ticket'),
      'One-time ticket remains in the address bar.',
    );
  }
  await page.goto(url + (isolated ? 'other/?project=fixture' : ''));
  await signIn(page, 'incorrect-user', login.password);
  await page
    .getByRole('alert')
    .getByText('Check your username and password.', { exact: true })
    .waitFor();
  await signIn(page, login.username, 'incorrect-password');
  await page
    .getByRole('alert')
    .getByText('Check your username and password.', { exact: true })
    .waitFor();
  await signIn(page, login.username, login.password);
  await unlocked(page);
  const fetchChecks = await page.evaluate(
    async ({ base, isolated }) => {
      const inspect = async (path, init = {}) => {
        const response = await fetch(base + path, init);
        return {
          status: response.status,
          type: response.headers.get('content-type'),
          cache: response.headers.get('cache-control'),
          etag: response.headers.get('etag'),
          preview: response.headers.get('x-lab-preview'),
          length: response.headers.get('content-length'),
          range: response.headers.get('content-range'),
          text: await response.text(),
        };
      };
      return {
        projects: await inspect('api/lab/projects'),
        mutation: await inspect('api/lab/projects', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        }),
        missing: await inspect('api/lab/not-captured'),
        query: isolated ? await inspect('api/lab/events?a=first&z=last') : null,
        unknownQuery: await inspect('api/lab/projects?not-captured=1'),
        native: isolated ? await inspect('api/lab/runs/fixture/previews/pcb') : null,
        head: isolated ? await inspect('native/board.svg', { method: 'HEAD' }) : null,
        range: isolated
          ? await inspect('native/board.svg', { headers: { Range: 'bytes=2-10' } })
          : null,
        suffix: isolated
          ? await inspect('native/board.svg', { headers: { Range: 'bytes=-9' } })
          : null,
        invalidRange: isolated
          ? await inspect('native/board.svg', { headers: { Range: 'bytes=999999-' } })
          : null,
        tamper: isolated ? await inspect('snapshot/tamper.json') : null,
        compressed: isolated ? await inspect('app.js') : null,
        traversal: await inspect('snapshot/%2e%2e%2fnative/board.svg'),
        persistentKeys: [...Object.keys(localStorage), ...Object.keys(sessionStorage)],
        decryptedCaches: await caches.keys(),
      };
    },
    { base, isolated },
  );
  assert.equal(fetchChecks.projects.status, 200);
  assert.equal(fetchChecks.projects.type, 'application/json');
  assert.equal(fetchChecks.projects.cache, 'no-store');
  assert.equal(fetchChecks.mutation.status, 405);
  assert.match(fetchChecks.mutation.text, /read-only/);
  assert.equal(fetchChecks.missing.status, 404);
  assert.equal(fetchChecks.unknownQuery.status, 404);
  assert.equal(fetchChecks.traversal.status, 400);
  if (isolated) {
    assert.equal(fetchChecks.query.status, 200);
    assert.equal(fetchChecks.native.type, 'image/svg+xml');
    assert.equal(fetchChecks.native.etag, '"' + assetDigest + '"');
    assert.equal(fetchChecks.native.preview, 'verified-fixture');
    assert.equal(fetchChecks.native.text, nativeBytes.toString());
    assert.equal(fetchChecks.head.text, '');
    assert.equal(Number(fetchChecks.head.length), nativeBytes.length);
    assert.equal(fetchChecks.range.status, 206);
    assert.equal(fetchChecks.range.text, nativeBytes.subarray(2, 11).toString());
    assert.equal(fetchChecks.suffix.text, nativeBytes.subarray(-9).toString());
    assert.equal(fetchChecks.invalidRange.status, 416);
    assert.equal(fetchChecks.tamper.status, 503);
    assert.match(fetchChecks.compressed.text, /protected-pages:logout/);
    assert.deepEqual(fetchChecks.persistentKeys, []);
    assert.deepEqual(fetchChecks.decryptedCaches, []);
    await page.getByRole('link', { name: 'Other design', exact: true }).click();
    await unlocked(page);
  }
  await page.reload();
  await unlocked(page);
  const other = await context.newPage();
  pages.push(other);
  await other.goto(url);
  await other.getByRole('button', { name: 'Open design studio', exact: true }).waitFor();
  const replay = requestUrls.find((request) => request.includes('__bf_ticket='));
  assert(replay);
  await other.goto(replay);
  await other.getByRole('button', { name: 'Open design studio', exact: true }).waitFor();
  await other.goto(url);
  await signIn(other, login.username, login.password);
  await unlocked(other);
  await page.evaluate(async () => {
    const channel = new MessageChannel();
    const reply = await new Promise((resolve) => {
      channel.port1.onmessage = ({ data }) => resolve(data);
      navigator.serviceWorker.controller.postMessage({ type: 'protected-pages:logout' }, [
        channel.port2,
      ]);
    });
    if (reply.type !== 'protected-pages:logged-out') throw Error('Invalid logout acknowledgement.');
  });
  for (const target of [page, other])
    await target.getByRole('button', { name: 'Open design studio', exact: true }).waitFor();
  await page.goBack();
  if (!page.url().startsWith(url)) await page.goto(url);
  await page.getByRole('button', { name: 'Open design studio', exact: true }).waitFor();
  const locked = await page.evaluate(
    async (base) => (await fetch(base + 'api/lab/projects')).status,
    base,
  );
  assert.equal(locked, 401);
  await signIn(page, login.username, login.password);
  await unlocked(page);
  const cdp = await context.newCDPSession(page);
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.stopAllWorkers');
  await page.reload();
  await page.getByRole('button', { name: 'Open design studio', exact: true }).waitFor();
  assert.deepEqual(credentialRequests, []);
  assert.deepEqual(errors, []);
  await mkdir(resolve(reportPath, '..'), { recursive: true });
  await writeFile(
    reportPath,
    JSON.stringify(
      {
        status: 'passed',
        mode: isolated ? 'isolated-encrypted-fixture' : 'deployment-smoke',
        anonymous_access_blocked: true,
        wrong_credentials_rejected: true,
        credentials_absent_from_requests: true,
        per_tab_unlock: true,
        one_time_ticket_not_replayable: true,
        ticket_removed_from_url: true,
        authenticated_api_aliases: true,
        query_aliases_exact: true,
        mutation_blocked: true,
        cache_control_no_store: true,
        logout_clears_all_preview_tabs: true,
        history_restore_rechecks_session: true,
        worker_restart_requires_login: true,
        path_traversal_rejected: true,
        ...(isolated
          ? {
              public_assets_contain_no_fixture_secrets: true,
              native_bytes_and_headers_preserved: true,
              head_and_ranges: true,
              tamper_rejected: true,
              gzip_decryption: true,
              no_key_storage_or_plaintext_cache: true,
            }
          : {}),
        browser: { engine: 'Chromium', version: browser.version(), safari_voiceover: 'not_tested' },
      },
      null,
      2,
    ) + '\n',
  );
  console.log('Protected Pages acceptance passed: ' + reportPath);
} finally {
  await browser?.close();
  if (server) await new Promise((done) => server.close(done));
  if (scratch) await rm(scratch, { recursive: true, force: true });
}
