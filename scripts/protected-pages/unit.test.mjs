import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDecipheriv, createHash, pbkdf2Sync } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { gunzipSync } from 'node:zlib';
import { buildProtectedPreview } from './build.mjs';
import {
  canonicalRoute,
  checkedBase,
  checkedFilename,
  checkedRoutes,
  readCredentials,
} from './lib.mjs';

test('site, filename and exact query route boundaries', () => {
  for (const base of ['/', '/board-factory-preview/', '/clients/design-preview/'])
    assert.equal(checkedBase(base), base);
  for (const base of ['', 'https://example.test/', '/board-factory', '//', '/a/../', '/a?b/'])
    assert.throws(() => checkedBase(base));
  for (const name of ['index.html', '_next/static/app.js', 'snapshot/native-board.svg'])
    assert.equal(checkedFilename(name), name);
  for (const name of [
    '',
    '/index.html',
    '../login.txt',
    'a/../b',
    'a//b',
    'a\\b',
    'a\u0000b',
    'a?b',
  ])
    assert.throws(() => checkedFilename(name));
  assert.equal(canonicalRoute('/api/lab/events?z=2&a=3&a=1'), '/api/lab/events?a=3&a=1&z=2');
  for (const path of [
    '/projects',
    '//evil.test/api/lab/projects',
    '/api/lab/../private',
    '/api/lab/%2e%2e/private',
    '/api/lab/events#fragment',
  ])
    assert.throws(() => canonicalRoute(path));
});

test('route manifests reject external files, redirects, injection and duplicate canonical routes', () => {
  const files = new Set(['snapshot/projects.json']);
  const route = {
    path: '/api/lab/projects',
    file: 'snapshot/projects.json',
    headers: { ETag: '"verified"', 'Content-Type': 'application/json' },
  };
  assert.equal(
    checkedRoutes({ version: 1, routes: [route] }, files).routes[0].headers.etag,
    '"verified"',
  );
  for (const invalid of [
    { ...route, file: '../private-login.txt' },
    { ...route, file: 'outside.json' },
    { ...route, status: 302 },
    { ...route, headers: { 'Set-Cookie': 'session=bad' } },
    { ...route, headers: { ETag: 'bad\r\nInjected: value' } },
  ])
    assert.throws(() => checkedRoutes({ version: 1, routes: [invalid] }, files));
  assert.throws(() => checkedRoutes({ version: 1, routes: [route, route] }, files));
});

test('build is new-directory-only, byte authenticated and rejects private source/symlink leaks', async () => {
  const root = await mkdtemp(join(tmpdir(), 'board-preview-unit-'));
  try {
    const source = join(root, 'source');
    await mkdir(source);
    const plaintext =
      '<!doctype html><html><head><title>Private fixture</title></head><body>' +
      'native-design-'.repeat(300) +
      '</body></html>';
    await writeFile(join(source, 'index.html'), plaintext);
    const credentials = join(root, 'private-login.txt');
    await writeFile(
      credentials,
      'Username: fixture\nPassword: long-private-unit-fixture-password\n',
      { mode: 0o600 },
    );
    const target = join(root, 'encrypted');
    const options = { input: source, output: target, base: '/board-preview/', credentials };
    const first = await buildProtectedPreview(options);
    assert.equal(first.encryptedFiles, 1);
    const worker = await readFile(join(target, 'gate-worker.js'), 'utf8');
    const metadata = JSON.parse(/^const deployment = (.*);/.exec(worker)[1]);
    const key = pbkdf2Sync(
      JSON.stringify(['fixture', 'long-private-unit-fixture-password']),
      Buffer.from(metadata.salt, 'base64'),
      metadata.iterations,
      32,
      'sha256',
    );
    const raw = await readFile(
      join(target, '_sealed', createHash('sha256').update('index.html').digest('hex') + '.bin'),
    );
    function decrypt(name, bytes) {
      const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
      cipher.setAAD(Buffer.from(name));
      cipher.setAuthTag(bytes.subarray(-16));
      return Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()]);
    }
    const packed = decrypt('index.html', raw);
    assert.equal(packed[0], 1);
    const opened = gunzipSync(packed.subarray(1)).toString();
    assert.match(opened, /gate-session\.js/);
    assert.match(opened, /native-design-native-design/);
    assert.throws(() => decrypt('different.html', raw));
    const corrupt = Buffer.from(raw);
    corrupt[20] ^= 1;
    assert.throws(() => decrypt('index.html', corrupt));
    assert(!worker.includes('long-private-unit-fixture-password'));
    await assert.rejects(buildProtectedPreview(options));
    await assert.rejects(buildProtectedPreview({ ...options, output: join(source, 'nested') }));
    await writeFile(join(source, 'private-login.txt'), await readFile(credentials));
    await assert.rejects(
      buildProtectedPreview({
        ...options,
        output: join(root, 'other'),
        credentials: join(source, 'private-login.txt'),
      }),
    );
    await rm(join(source, 'private-login.txt'));
    await symlink(credentials, join(source, 'secret-link'));
    await assert.rejects(buildProtectedPreview({ ...options, output: join(root, 'other') }));
    await rm(join(source, 'secret-link'));
    const second = await buildProtectedPreview({ ...options, output: join(root, 'second') });
    assert.notEqual(second.release, first.release);
    const short = join(root, 'short-login.txt');
    await writeFile(short, 'Username: fixture\nPassword: short\n');
    await assert.rejects(readCredentials(short));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
