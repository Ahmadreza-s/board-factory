import assert from 'node:assert/strict';
import { createCipheriv, createHash, pbkdf2Sync, randomBytes, webcrypto } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createContext, runInContext } from 'node:vm';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { buildProtectedPreview } from './build.mjs';
import { createExportPolicy } from './export-policy.mjs';

// Requires a root-authorized real staging result. This test never stages or approves backend data.
const [manifestPath, sourcePath] = process.argv.slice(2);
if (!manifestPath || !sourcePath)
  throw Error(
    'Usage: node scripts/protected-pages/test-exports.mjs PRIVATE_ROUTES PRIVATE_STATIC_SOURCE',
  );
const original = JSON.parse(await readFile(manifestPath, 'utf8'));
assert(
  Array.isArray(original.export_candidates ?? original.candidates) &&
    (original.export_candidates ?? original.candidates).length > 0,
  'Stage actual checked native candidates first.',
);
const policy = createExportPolicy();
const candidates = (
  original.export_candidates ??
  original.candidates.map((candidate) => ({
    ...candidate,
    downloads: candidate.downloads.map((download) => ({
      ...download,
      path:
        '/api/lab/runs/' +
        encodeURIComponent(candidate.run_id) +
        '/preview-deliverables/' +
        download.id,
    })),
  }))
).map(policy.candidate);
const base = '/native-export-acceptance/';
const origin = 'https://preview.test';
const reportPath = resolve(
  process.env.PROTECTED_EXPORT_REPORT || 'dist/protected-pages/export-acceptance.json',
);
const scratch = await mkdtemp(join(tmpdir(), 'board-export-acceptance-'));
try {
  const source = join(scratch, 'source');
  const target = join(scratch, 'encrypted');
  await mkdir(source);
  await writeFile(
    join(source, 'index.html'),
    '<!doctype html><html><head><title>Native export acceptance</title></head><body>Private actual ZIP fixture</body></html>',
  );
  const login = {
    username: 'test-' + randomBytes(8).toString('hex'),
    password: randomBytes(24).toString('base64url'),
  };
  const credentials = join(scratch, 'private-login.txt');
  await writeFile(
    credentials,
    'Username: ' + login.username + '\nPassword: ' + login.password + '\n',
    { mode: 0o600 },
  );
  const routes = [];
  const fileProofs = [];
  for (const candidate of candidates)
    for (const download of candidate.downloads) {
      const bytes = await readFile(resolve(sourcePath, download.file));
      assert.equal(bytes.length, download.bytes);
      assert.equal(createHash('sha256').update(bytes).digest('hex'), download.sha256);
      const destination = join(source, download.file);
      await mkdir(dirname(destination), { recursive: true });
      await writeFile(destination, bytes);
      const checkedZip = await promisify(execFile)('python3', [
        '-c',
        'import hashlib,json,sys,zipfile\nwith zipfile.ZipFile(sys.argv[1]) as z:\n assert z.testzip() is None\n n=z.namelist()\n assert len(n)>0 and len(n)==len(set(n))\n assert all(not x.startswith("/") and ".." not in x.split("/") for x in n)\n print(json.dumps({"members":len(n),"member_bytes":sum(len(z.read(x)) for x in n)}))',
        destination,
      ]);
      fileProofs.push({
        run_id: candidate.run_id,
        role: download.id,
        sha256: download.sha256,
        bytes: download.bytes,
        ...JSON.parse(checkedZip.stdout),
      });
      const alias = original.routes?.find((route) => route.path === download.path) ?? {
        path: download.path,
        file: download.file,
        status: 200,
        headers: {
          'content-type': 'application/zip',
          etag: '"' + download.sha256 + '"',
          'content-disposition': 'attachment; filename="' + download.filename + '"',
        },
      };
      assert(alias && alias.file === download.file);
      routes.push(alias);
    }
  const manifest = join(scratch, 'routes.json');
  await writeFile(manifest, JSON.stringify({ version: 1, routes, export_candidates: candidates }));
  await buildProtectedPreview({
    input: source,
    output: target,
    base,
    credentials,
    routes: manifest,
  });
  const workerSource = await readFile(join(target, 'gate-worker.js'), 'utf8');
  const metadata = JSON.parse(/^const deployment = (.*);/.exec(workerSource)[1]);
  const key = pbkdf2Sync(
    JSON.stringify([login.username, login.password]),
    Buffer.from(metadata.salt, 'base64'),
    metadata.iterations,
    32,
    'sha256',
  );
  let now = Date.now();
  function worker() {
    const listeners = new Map();
    class Clock extends Date {
      static now() {
        return now;
      }
    }
    const context = createContext({
      crypto: webcrypto,
      TextEncoder,
      TextDecoder,
      URL,
      URLSearchParams,
      Headers,
      Response,
      Blob,
      DecompressionStream,
      atob,
      Date: Clock,
      self: {
        registration: { scope: origin + base },
        addEventListener(type, handler) {
          listeners.set(type, handler);
        },
        clients: { claim: async () => {}, matchAll: async () => [] },
        skipWaiting: async () => {},
      },
      fetch: async (url) => {
        const path = new URL(url).pathname.slice(base.length);
        try {
          return new Response(await readFile(join(target, path)));
        } catch {
          return new Response('', { status: 404 });
        }
      },
    });
    runInContext(workerSource, context, { filename: 'actual-encrypted-gate-worker.js' });
    async function message(client, data) {
      let reply, pending;
      listeners.get('message')({
        source: { id: client, url: origin + base },
        data,
        ports: [
          {
            postMessage(value) {
              reply = JSON.parse(JSON.stringify(value));
            },
          },
        ],
        waitUntil(promise) {
          pending = promise;
        },
      });
      await pending;
      return reply;
    }
    async function fetch(client, path, init = {}) {
      let pending;
      listeners.get('fetch')({
        request: {
          url: origin + base + path,
          method: init.method ?? 'GET',
          headers: new Headers(init.headers),
          mode: init.navigate ? 'navigate' : 'cors',
        },
        clientId: client,
        resultingClientId: init.resulting ?? '',
        respondWith(promise) {
          pending = promise;
        },
      });
      return pending;
    }
    async function unlock(client) {
      const reply = await message(client, { type: 'protected-pages:unlock', ...login });
      assert(reply.ticket);
      const response = await fetch(client, '?__bf_ticket=' + reply.ticket, {
        navigate: true,
        resulting: client,
      });
      assert.equal(response.status, 200);
    }
    return { message, fetch, unlock };
  }
  const runtime = worker();
  const candidate = candidates[0];
  const first = candidate.downloads[0];
  assert.equal(
    (
      await runtime.message('anonymous', {
        type: 'protected-pages:export-status',
        run_id: candidate.run_id,
      })
    ).status,
    401,
  );
  await runtime.unlock('first');
  assert.deepEqual(
    await runtime.message('first', {
      type: 'protected-pages:export-status',
      run_id: 'unstaged-historical-run',
    }),
    {
      type: 'protected-pages:export-status',
      candidate: null,
      candidate_sha256: null,
      receipt: null,
    },
  );
  assert.equal(
    (
      await runtime.message('first', {
        type: 'protected-pages:export-challenge',
        run_id: 'unstaged-historical-run',
      })
    ).status,
    404,
  );
  async function challenge(client = 'first', selected = candidate) {
    const reply = await runtime.message(client, {
      type: 'protected-pages:export-challenge',
      run_id: selected.run_id,
    });
    assert(reply.challenge && reply.candidate_sha256);
    return reply;
  }
  function consent(review, changes = {}) {
    return {
      type: 'protected-pages:export-consent',
      challenge: review.challenge,
      reviewer: 'Native fixture reviewer',
      consent: true,
      run_id: review.candidate.run_id,
      input_hash: review.candidate.input_hash,
      artifact_id: review.candidate.artifact_id,
      sha256: review.candidate.sha256,
      candidate_sha256: review.candidate_sha256,
      ...changes,
    };
  }
  for (const item of candidates)
    for (const download of item.downloads) {
      for (const path of [
        download.path.slice(1),
        download.file,
        download.file.replace(/^snapshot/, '%73napshot'),
      ]) {
        for (const init of [{}, { method: 'HEAD' }, { headers: { Range: 'bytes=0-9' } }])
          assert.equal((await runtime.fetch('first', path, init)).status, 403);
      }
    }
  const invalid = await challenge();
  assert.equal((await runtime.message('first', consent(invalid, { consent: false }))).status, 422);
  assert.equal((await runtime.message('first', consent(invalid, { reviewer: ' ' }))).status, 422);
  assert.equal(
    (await runtime.message('first', consent(invalid, { sha256: '0'.repeat(64) }))).status,
    409,
  );
  assert.equal(
    (await runtime.message('first', consent(invalid, { candidate_sha256: '0'.repeat(64) }))).status,
    409,
  );
  const expired = await challenge();
  now += 121000;
  assert.equal((await runtime.message('first', consent(expired))).status, 409);
  const cross = await challenge();
  await runtime.fetch('first', '', { navigate: true, resulting: 'same-tab-document' });
  assert.equal((await runtime.message('same-tab-document', consent(cross))).status, 403);
  for (const item of candidates) {
    const review = await challenge('first', item);
    const approved = await runtime.message('first', consent(review));
    assert.equal(approved.receipt.scope, 'preview-session');
    assert.equal(approved.receipt.sha256, item.sha256);
    assert.equal(approved.receipt.engineering_approved, false);
    assert.equal(approved.receipt.physical_testing, 'pending');
    assert.equal((await runtime.message('first', consent(review))).status, 409);
    for (const download of item.downloads) {
      const response = await runtime.fetch('first', download.path.slice(1));
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('etag'), '"' + download.sha256 + '"');
      assert.equal(response.headers.get('content-type'), 'application/zip');
      assert.equal(response.headers.get('x-preview-export-scope'), 'preview-session');
      const bytes = Buffer.from(await response.arrayBuffer());
      assert.equal(bytes.length, download.bytes);
      assert.equal(createHash('sha256').update(bytes).digest('hex'), download.sha256);
      const head = await runtime.fetch('first', download.file, { method: 'HEAD' });
      assert.equal(head.status, 200);
      assert.equal(Number(head.headers.get('content-length')), download.bytes);
      assert.equal((await head.arrayBuffer()).byteLength, 0);
      const range = await runtime.fetch('first', download.path.slice(1), {
        headers: { Range: 'bytes=0-9' },
      });
      assert.equal(range.status, 206);
      assert.deepEqual(Buffer.from(await range.arrayBuffer()), bytes.subarray(0, 10));
    }
  }
  await runtime.fetch('first', '', { navigate: true, resulting: 'reloaded' });
  assert(
    (
      await runtime.message('reloaded', {
        type: 'protected-pages:export-status',
        run_id: candidate.run_id,
      })
    ).receipt,
  );
  await runtime.unlock('different-tab');
  assert.equal(
    (
      await runtime.message('different-tab', {
        type: 'protected-pages:export-status',
        run_id: candidate.run_id,
      })
    ).receipt,
    null,
  );
  assert.equal((await runtime.fetch('different-tab', first.file)).status, 403);
  assert.equal((await runtime.fetch('first', first.path.slice(1), { method: 'POST' })).status, 405);
  const sealed = join(
    target,
    '_sealed',
    createHash('sha256').update(first.file).digest('hex') + '.bin',
  );
  const originalCiphertext = await readFile(sealed);
  const changed = Buffer.from(await readFile(join(source, first.file)));
  changed[changed.length - 1] ^= 1;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(first.file));
  const wrongBytes = Buffer.concat([
    iv,
    cipher.update(Buffer.concat([Buffer.of(0), changed])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  await writeFile(sealed, wrongBytes);
  assert.equal((await runtime.fetch('first', first.file, { method: 'HEAD' })).status, 409);
  await writeFile(sealed, originalCiphertext);
  assert.equal((await runtime.fetch('first', first.file)).status, 403);
  const again = await challenge();
  await runtime.message('first', consent(again));
  const corrupt = Buffer.from(originalCiphertext);
  corrupt[corrupt.length - 1] ^= 1;
  await writeFile(sealed, corrupt);
  assert.equal((await runtime.fetch('first', first.file)).status, 503);
  await writeFile(sealed, originalCiphertext);
  assert.equal(
    (
      await runtime.message('first', {
        type: 'protected-pages:export-status',
        run_id: candidate.run_id,
      })
    ).receipt,
    null,
  );
  await runtime.message('first', { type: 'protected-pages:logout' });
  assert.equal(
    (
      await runtime.message('first', {
        type: 'protected-pages:export-status',
        run_id: candidate.run_id,
      })
    ).status,
    401,
  );
  await runtime.unlock('first');
  assert.equal(
    (
      await runtime.message('first', {
        type: 'protected-pages:export-status',
        run_id: candidate.run_id,
      })
    ).receipt,
    null,
  );
  const restarted = worker();
  assert.equal((await restarted.fetch('first', first.file)).status, 401);
  await restarted.unlock('first');
  assert.equal(
    (
      await restarted.message('first', {
        type: 'protected-pages:export-status',
        run_id: candidate.run_id,
      })
    ).receipt,
    null,
  );
  // Build-time stale metadata and unguarded ZIP copies must fail before publication.
  const bad = structuredClone({ version: 1, routes, export_candidates: candidates });
  bad.export_candidates[0].downloads[0].sha256 = '0'.repeat(64);
  bad.routes[0].headers.etag = '"' + '0'.repeat(64) + '"';
  await writeFile(manifest, JSON.stringify(bad));
  await assert.rejects(
    buildProtectedPreview({
      input: source,
      output: join(scratch, 'bad-binding'),
      base,
      credentials,
      routes: manifest,
    }),
  );
  await writeFile(manifest, JSON.stringify({ version: 1, routes, export_candidates: candidates }));
  await writeFile(join(source, 'renamed-native.bin'), await readFile(join(source, first.file)));
  await assert.rejects(
    buildProtectedPreview({
      input: source,
      output: join(scratch, 'unguarded-copy'),
      base,
      credentials,
      routes: manifest,
    }),
  );
  await mkdir(dirname(reportPath), { recursive: true });
  await writeFile(
    reportPath,
    JSON.stringify(
      {
        status: 'passed',
        harness: 'actual-staged-native-zips-in-service-worker-vm',
        candidate_count: candidates.length,
        downloads: fileProofs,
        source_package_bindings: candidates.map(({ run_id, input_hash, artifact_id, sha256 }) => ({
          run_id,
          input_hash,
          artifact_id,
          sha256,
        })),
        explicit_named_hash_bound_consent: true,
        invalid_expired_replayed_cross_client_rejected: true,
        guarded_aliases_direct_files_head_ranges: true,
        same_tab_reload_retains_receipt: true,
        other_tabs_new_login_restart_logout_reset: true,
        changed_authenticated_bytes_revoke: true,
        ciphertext_tamper_revokes: true,
        unguarded_zip_and_stale_metadata_build_rejected: true,
        ordinary_mutations_blocked: true,
        canonical_backend_modified: false,
        engineering_approved: false,
        physical_testing: 'pending',
        browser_acceptance_required_separately: true,
      },
      null,
      2,
    ) + '\n',
  );
  console.log('Protected native export acceptance passed: ' + reportPath);
} finally {
  await rm(scratch, { recursive: true, force: true });
}
