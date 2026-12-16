import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDecipheriv, createHash, pbkdf2Sync } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { gunzipSync } from 'node:zlib';
import { buildProtectedPreview } from './build.mjs';
import { createExportPolicy } from './export-policy.mjs';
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

test('preview consent binds all five role identities and keeps physical approval pending', () => {
  const policy = createExportPolicy();
  const value = {
    project_id: 'p1',
    project_version: 1,
    run_id: 'r1',
    design_revision: 'rev1',
    input_hash: 'a'.repeat(64),
    attempt_id: 'attempt1',
    artifact_id: 'artifact1',
    sha256: 'b'.repeat(64),
    bytes: 100,
    downloads: ['design', 'simulate', 'schematic', 'boq-bom', 'test-debug'].map((id) => ({
      id,
      label: id,
      detail: 'Checked native delivery',
      status: id === 'simulate' ? 'partial' : 'available',
      path: '/api/lab/runs/r1/preview-deliverables/' + id,
      file: 'snapshot/' + id + '.zip',
      filename: id + '.zip',
      bytes: 100,
      sha256: 'c'.repeat(64),
    })),
  };
  const candidate = policy.candidate(value);
  assert.equal(candidate.engineering_approved, false);
  assert.equal(candidate.physical_testing, 'pending');
  const changed = structuredClone(value);
  changed.downloads[0].sha256 = 'd'.repeat(64);
  assert.notEqual(policy.canonical(candidate), policy.canonical(policy.candidate(changed)));
  assert.equal(policy.reviewer('  مهندس احمدرضا  '), 'مهندس احمدرضا');
  for (const name of ['', ' ', 'x', 'bad\nname', 'x'.repeat(121)])
    assert.throws(() => policy.reviewer(name));
  for (const key of ['project_id', 'run_id', 'design_revision', 'attempt_id', 'artifact_id']) {
    const invalid = structuredClone(value);
    delete invalid[key];
    assert.throws(() => policy.candidate(invalid));
  }
  const missing = structuredClone(value);
  missing.downloads.pop();
  assert.throws(() => policy.candidate(missing));
  assert.throws(() => policy.candidate({ ...value, engineering_approved: true }));
  assert.throws(() => policy.candidate({ ...value, physical_testing: 'passed' }));
  const fingerprint = 'e'.repeat(64);
  const request = {
    consent: true,
    run_id: value.run_id,
    input_hash: value.input_hash,
    artifact_id: value.artifact_id,
    sha256: value.sha256,
    candidate_sha256: fingerprint,
  };
  assert.equal(policy.matches(candidate, request, fingerprint), true);
  for (const key of [
    'run_id',
    'input_hash',
    'artifact_id',
    'sha256',
    'candidate_sha256',
    'consent',
  ])
    assert.equal(policy.matches(candidate, { ...request, [key]: 'changed' }, fingerprint), false);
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
    const loginHtml = await readFile(join(target, 'index.html'), 'utf8');
    assert(loginHtml.includes('gate-login.js?v=' + metadata.release));
    assert(loginHtml.includes('data-release="' + metadata.release + '"'));
    assert(!loginHtml.includes('__RELEASE__'));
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
    assert(opened.includes('gate-session.js?v=' + metadata.release));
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
