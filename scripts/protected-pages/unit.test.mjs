import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDecipheriv, createHash, pbkdf2Sync } from 'node:crypto';
import { mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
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
  proofName,
  readCredentials,
} from './lib.mjs';

const fixtureUsername = 'fixture';
const fixturePassword = 'long-private-unit-fixture-password';

async function reuseFixture(run) {
  // Canonicalize macOS /var before testing user-controlled parent-path symlinks.
  const root = await realpath(await mkdtemp(join(tmpdir(), 'board-preview-reuse-')));
  try {
    const source = join(root, 'source');
    await mkdir(join(source, 'assets'), { recursive: true });
    await writeFile(
      join(source, 'index.html'),
      '<html><head><title>Fixture</title></head><body>Private design</body></html>',
    );
    await writeFile(
      join(source, 'assets/stable.json'),
      JSON.stringify({ fixture: 'actual-source-'.repeat(1000) }),
    );
    await writeFile(
      join(source, 'assets/stable.bin'),
      Buffer.from(Array.from({ length: 256 }, (_, i) => i)),
    );
    await writeFile(join(source, 'assets/app.js'), 'console.log("old fixture");');
    const credentials = join(root, 'private-login.txt');
    await writeFile(credentials, `Username: ${fixtureUsername}\nPassword: ${fixturePassword}\n`, {
      mode: 0o600,
    });
    const parent = join(root, 'parent');
    const options = { input: source, base: '/board-preview/', credentials };
    const first = await buildProtectedPreview({ ...options, output: parent });
    const metadata = JSON.parse(
      /^const deployment = (.*);/.exec(await readFile(join(parent, 'gate-worker.js'), 'utf8'))[1],
    );
    const key = pbkdf2Sync(
      JSON.stringify([fixtureUsername, fixturePassword]),
      Buffer.from(metadata.salt, 'base64'),
      metadata.iterations,
      32,
      'sha256',
    );
    const packetPath = (name, directory = parent) =>
      join(directory, '_sealed', createHash('sha256').update(name).digest('hex') + '.bin');
    const decrypt = (name, raw) => {
      const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
      decipher.setAAD(Buffer.from(name));
      decipher.setAuthTag(raw.subarray(-16));
      const packed = Buffer.concat([decipher.update(raw.subarray(12, -16)), decipher.final()]);
      assert([0, 1].includes(packed[0]));
      return packed[0] ? gunzipSync(packed.subarray(1)) : packed.subarray(1);
    };
    try {
      await run({ root, source, parent, options, first, metadata, packetPath, decrypt });
    } finally {
      key.fill(0);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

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

test('optional reuse preserves exact old ciphertext only for authenticated identical postprocessed bytes', async () => {
  await reuseFixture(
    async ({ root, source, parent, options, first, metadata, packetPath, decrypt }) => {
      await writeFile(join(source, 'assets/app.js'), 'console.log("new fixture");');
      await writeFile(join(source, 'assets/new.txt'), 'A newly introduced source file');
      const target = join(root, 'next');
      const next = await buildProtectedPreview({ ...options, output: target, reuseFrom: parent });
      assert.notEqual(next.release, first.release);
      assert.equal(next.encryptedFiles, 5);
      assert.equal(next.reusedFiles, 2);
      assert.equal(next.reusedPackets, 4); // Two assets, the unchanged proof and the unchanged route manifest.
      const currentMetadata = JSON.parse(
        /^const deployment = (.*);/.exec(await readFile(join(target, 'gate-worker.js'), 'utf8'))[1],
      );
      assert.equal(currentMetadata.salt, metadata.salt);
      assert.equal(currentMetadata.iterations, metadata.iterations);
      assert.equal(currentMetadata.release, next.release);
      for (const name of ['assets/stable.json', 'assets/stable.bin', proofName]) {
        assert.deepEqual(
          await readFile(packetPath(name, target)),
          await readFile(packetPath(name)),
        );
      }
      for (const name of ['assets/app.js', 'index.html']) {
        const old = await readFile(packetPath(name));
        const changed = await readFile(packetPath(name, target));
        assert.notDeepEqual(changed.subarray(0, 12), old.subarray(0, 12));
        assert.notDeepEqual(changed, old);
      }
      assert.equal(
        decrypt('assets/app.js', await readFile(packetPath('assets/app.js', target))).toString(),
        'console.log("new fixture");',
      );
      assert.equal(
        decrypt('assets/new.txt', await readFile(packetPath('assets/new.txt', target))).toString(),
        'A newly introduced source file',
      );
      const openedHtml = decrypt(
        'index.html',
        await readFile(packetPath('index.html', target)),
      ).toString();
      assert(openedHtml.includes('gate-session.js?v=' + next.release));
      assert(!openedHtml.includes('gate-session.js?v=' + first.release));
      const login = await readFile(join(target, 'index.html'), 'utf8');
      assert(login.includes('data-release="' + next.release + '"'));
      assert(login.includes('gate-login.js?v=' + next.release));
      for (const file of ['gate-worker.js', 'gate-login.js', 'gate-session.js', 'index.html']) {
        const text = await readFile(join(target, file), 'utf8');
        assert(!text.includes(fixturePassword));
      }
    },
  );
});

test('reuse rejects wrong credentials or base before output; fresh-key builds still permit credential rotation', async () => {
  await reuseFixture(async ({ root, source, parent, options, metadata }) => {
    const credentials = join(root, 'rotated-login.txt');
    await writeFile(
      credentials,
      'Username: fixture\nPassword: a-different-long-private-password\n',
      { mode: 0o600 },
    );
    const denied = join(root, 'wrong-login');
    await assert.rejects(
      buildProtectedPreview({ ...options, output: denied, credentials, reuseFrom: parent }),
      /proof failed authentication/,
    );
    await assert.rejects(readFile(join(denied, 'gate-worker.js')), { code: 'ENOENT' });
    const wrongBase = join(root, 'wrong-base');
    await assert.rejects(
      buildProtectedPreview({
        ...options,
        output: wrongBase,
        base: '/different-base/',
        reuseFrom: parent,
      }),
      /site base or release/,
    );
    await assert.rejects(readFile(join(wrongBase, 'gate-worker.js')), { code: 'ENOENT' });
    const fresh = join(root, 'fresh-key');
    const result = await buildProtectedPreview({
      ...options,
      input: source,
      output: fresh,
      credentials,
    });
    const next = JSON.parse(
      /^const deployment = (.*);/.exec(await readFile(join(fresh, 'gate-worker.js'), 'utf8'))[1],
    );
    assert.notEqual(next.salt, metadata.salt);
    assert.equal(result.reusedFiles, 0);
    assert.equal(result.reusedPackets, 0);
  });
});

test('parent configuration is strict public JSON and rejects duplicate or malformed base/release metadata', async () => {
  await reuseFixture(async ({ root, parent, options, metadata }) => {
    const workerPath = join(parent, 'gate-worker.js');
    const worker = await readFile(workerPath, 'utf8');
    for (const [label, prefix] of [
      ['iterations', JSON.stringify({ ...metadata, iterations: 1 })],
      ['salt', JSON.stringify({ ...metadata, salt: 'invalid' })],
      ['release', JSON.stringify({ ...metadata, release: '../other' })],
      ['duplicate', JSON.stringify(metadata).replace('{', '{"iterations":600000,')],
      ['javascript', JSON.stringify(metadata) + ';throw Error("must never execute")'],
    ]) {
      await writeFile(
        workerPath,
        worker.replace(/^const deployment = .*;/, 'const deployment = ' + prefix + ';'),
      );
      await assert.rejects(
        buildProtectedPreview({ ...options, output: join(root, label), reuseFrom: parent }),
        /deployment/,
      );
    }
    await writeFile(workerPath, worker);
    const loginPath = join(parent, 'index.html');
    const login = await readFile(loginPath, 'utf8');
    for (const [label, html] of [
      ['duplicate-base', login.replace('<body ', '<body data-base="/board-preview/" ')],
      [
        'duplicate-body',
        login + '<body data-base="/board-preview/" data-release="' + metadata.release + '">',
      ],
      [
        'wrong-release',
        login.replace(
          'data-release="' + metadata.release + '"',
          'data-release="' + 'a'.repeat(32) + '"',
        ),
      ],
    ]) {
      await writeFile(loginPath, html);
      await assert.rejects(
        buildProtectedPreview({ ...options, output: join(root, label), reuseFrom: parent }),
        /site base or release/,
      );
    }
  });
});

test('reuse fails closed for altered proof or ciphertext and removes only its newly created output', async () => {
  await reuseFixture(async ({ root, parent, options, packetPath }) => {
    const proofPath = packetPath(proofName);
    const proof = await readFile(proofPath);
    const corruptProof = Buffer.from(proof);
    corruptProof[15] ^= 1;
    await writeFile(proofPath, corruptProof);
    await assert.rejects(
      buildProtectedPreview({ ...options, output: join(root, 'bad-proof'), reuseFrom: parent }),
      /proof failed authentication/,
    );
    await writeFile(proofPath, proof);
    const assetPath = packetPath('assets/stable.json');
    const asset = await readFile(assetPath);
    const corrupt = Buffer.from(asset);
    corrupt[20] ^= 1;
    await writeFile(assetPath, corrupt);
    const denied = join(root, 'bad-asset');
    await assert.rejects(
      buildProtectedPreview({ ...options, output: denied, reuseFrom: parent }),
      /failed authentication or decompression/,
    );
    await assert.rejects(readFile(join(denied, 'index.html')), { code: 'ENOENT' });
    await writeFile(assetPath, asset);
    const existing = join(root, 'existing');
    await mkdir(existing);
    await writeFile(join(existing, 'marker.txt'), 'Keep the earlier directory');
    await assert.rejects(
      buildProtectedPreview({ ...options, output: existing, reuseFrom: parent }),
    );
    assert.equal(
      await readFile(join(existing, 'marker.txt'), 'utf8'),
      'Keep the earlier directory',
    );
  });
});

test('reuse rejects parent symlinks and overlapping source/output, while missing old members are sealed fresh', async () => {
  await reuseFixture(async ({ root, source, parent, options, packetPath, decrypt }) => {
    const linked = join(root, 'linked-parent');
    await symlink(parent, linked);
    await assert.rejects(
      buildProtectedPreview({ ...options, output: join(root, 'linked-output'), reuseFrom: linked }),
      /symbolic links/,
    );
    const ancestor = join(root, 'linked-ancestor');
    await symlink(root, ancestor);
    await assert.rejects(
      buildProtectedPreview({
        ...options,
        output: join(root, 'ancestor-output'),
        reuseFrom: join(ancestor, 'parent'),
      }),
      /symbolic links/,
    );
    await assert.rejects(
      buildProtectedPreview({ ...options, output: join(parent, 'nested'), reuseFrom: parent }),
      /separate/,
    );
    await assert.rejects(
      buildProtectedPreview({
        ...options,
        output: join(root, 'source-as-parent'),
        reuseFrom: source,
      }),
      /separate/,
    );
    const assetPath = packetPath('assets/stable.bin');
    const packet = await readFile(assetPath);
    await rm(assetPath);
    await symlink(packetPath('assets/stable.json'), assetPath);
    await assert.rejects(
      buildProtectedPreview({ ...options, output: join(root, 'member-link'), reuseFrom: parent }),
      /linked, invalid/,
    );
    await rm(assetPath);
    const target = join(root, 'missing-fresh');
    await buildProtectedPreview({ ...options, output: target, reuseFrom: parent });
    const fresh = await readFile(packetPath('assets/stable.bin', target));
    assert.notDeepEqual(fresh, packet);
    assert.deepEqual(
      decrypt('assets/stable.bin', fresh),
      await readFile(join(source, 'assets/stable.bin')),
    );
  });
});

test('current plaintext ZIP and source-path guards still execute when reuse is requested', async () => {
  await reuseFixture(async ({ root, source, parent, options }) => {
    await writeFile(join(source, 'assets/stable.bin'), Buffer.from([80, 75, 3, 4, 0, 0]));
    await assert.rejects(
      buildProtectedPreview({
        ...options,
        output: join(root, 'unreviewed-zip'),
        reuseFrom: parent,
      }),
      /Every staged ZIP/,
    );
    await rm(join(source, 'assets/stable.bin'));
    await symlink(options.credentials, join(source, 'secret-link'));
    await assert.rejects(
      buildProtectedPreview({ ...options, output: join(root, 'unsafe-source'), reuseFrom: parent }),
      /symbolic links/,
    );
  });
});
