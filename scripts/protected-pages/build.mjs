import { createCipheriv, createHash, pbkdf2Sync, randomBytes } from 'node:crypto';
import { readFile, mkdir, writeFile, readdir, realpath, rm } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { createExportPolicy } from './export-policy.mjs';
import { requestWorker } from '../../src/lab/worker-rpc.js';
import {
  checkedBase,
  checkedFilename,
  checkedRoutes,
  proofName,
  proofText,
  readCredentials,
  routesName,
} from './lib.mjs';

export async function buildProtectedPreview({ input, output, base, credentials, routes }) {
  checkedBase(base);
  const source = await realpath(input);
  // Resolve the existing parent too: macOS /var and symlink aliases must not bypass containment.
  const target = join(await realpath(dirname(resolve(output))), basename(resolve(output)));
  const loginPath = await realpath(credentials);
  if (target === source || target.startsWith(source + sep))
    throw Error('Choose a new destination outside the static export.');
  if (loginPath === source || loginPath.startsWith(source + sep))
    throw Error('Keep the private login file outside the static export.');
  const { username, password } = await readCredentials(loginPath);
  const files = new Map();
  async function walk(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.isSymbolicLink()) throw Error('Static exports cannot contain symbolic links.');
      else if (entry.isFile() && entry.name !== '.nojekyll') {
        const name = checkedFilename(relative(source, path).split(sep).join('/'));
        if ([proofName, routesName].includes(name) || name.startsWith('_sealed/'))
          throw Error('Static export contains a reserved protected-preview filename.');
        files.set(name, path);
      }
    }
  }
  await walk(source);
  if (!files.has('index.html')) throw Error('The static export must contain index.html.');
  const aliases = checkedRoutes(
    routes ? JSON.parse(await readFile(routes, 'utf8')) : { version: 1, routes: [] },
    files,
  );
  const policy = createExportPolicy();
  const guardedFiles = new Map();
  for (const candidate of aliases.export_candidates) {
    candidate.candidate_sha256 = createHash('sha256')
      .update(policy.canonical(candidate))
      .digest('hex');
    for (const download of candidate.downloads) guardedFiles.set(download.file, download);
  }
  const iterations = 600_000;
  const salt = randomBytes(16);
  const key = pbkdf2Sync(JSON.stringify([username, password]), salt, iterations, 32, 'sha256');
  const release = randomBytes(16).toString('hex');
  const templates = new URL('./', import.meta.url);
  // The session helper removes one-time navigation tickets before the app executes.
  const sessionScript = '<script src="' + base + 'gate-session.js?v=' + release + '"></script>';
  function seal(name, bytes) {
    const packed = gzipSync(bytes);
    const compressed = packed.length + 64 < bytes.length;
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(name));
    const payload = Buffer.concat([Buffer.of(Number(compressed)), compressed ? packed : bytes]);
    return Buffer.concat([iv, cipher.update(payload), cipher.final(), cipher.getAuthTag()]);
  }
  // mkdir without recursive/overwrite ensures a release never mixes with older public files.
  await mkdir(target);
  try {
    await mkdir(join(target, '_sealed'));
    async function save(name, bytes) {
      const id = createHash('sha256').update(name).digest('hex');
      await writeFile(join(target, '_sealed', id + '.bin'), seal(name, bytes), { flag: 'wx' });
    }
    for (const [name, path] of files) {
      let bytes = await readFile(path);
      const download = guardedFiles.get(name);
      const zip =
        bytes.length >= 4 &&
        bytes[0] === 80 &&
        bytes[1] === 75 &&
        [
          [3, 4],
          [5, 6],
          [7, 8],
        ].some(([a, b]) => bytes[2] === a && bytes[3] === b);
      if ((zip || name.toLowerCase().endsWith('.zip')) && !download)
        throw Error('Every staged ZIP must be bound to explicit preview export consent.');
      if (
        download &&
        (!zip ||
          bytes.length !== download.bytes ||
          createHash('sha256').update(bytes).digest('hex') !== download.sha256)
      )
        throw Error('A staged preview ZIP differs from its exact checked content binding.');
      if (name.endsWith('.html')) {
        const text = bytes.toString('utf8');
        if (!/<head(?:\s[^>]*)?>/i.test(text))
          throw Error('Static HTML must include a head element.');
        bytes = Buffer.from(text.replace(/(<head(?:\s[^>]*)?>)/i, '$1' + sessionScript));
      }
      await save(name, bytes);
    }
    await save(proofName, Buffer.from(proofText));
    await save(routesName, Buffer.from(JSON.stringify(aliases)));
    const worker = await readFile(new URL('worker.js', templates), 'utf8');
    await writeFile(
      join(target, 'gate-worker.js'),
      'const deployment = ' +
        JSON.stringify({ salt: salt.toString('base64'), iterations, release }) +
        ';\n' +
        createExportPolicy.toString() +
        '\n' +
        worker,
    );
    const html = (await readFile(new URL('login.html', templates), 'utf8'))
      .replaceAll('__SITE_BASE__', base)
      .replaceAll('__RELEASE__', release);
    await writeFile(join(target, 'index.html'), html);
    await writeFile(join(target, '404.html'), html);
    const rpc = requestWorker.toString() + '\n';
    await writeFile(
      join(target, 'gate-login.js'),
      rpc + (await readFile(new URL('login.js', templates), 'utf8')),
    );
    await writeFile(
      join(target, 'gate-session.js'),
      rpc + (await readFile(new URL('session.js', templates), 'utf8')),
    );
    await writeFile(join(target, '.nojekyll'), '');
  } catch (reason) {
    await rm(target, { recursive: true, force: true });
    throw reason;
  } finally {
    key.fill(0);
  }
  return { encryptedFiles: files.size, aliases: aliases.routes.length, release };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [input, output, base, credentials, routes] = process.argv.slice(2);
  if (!input || !output || !base || !credentials)
    throw Error(
      'Usage: node scripts/protected-pages/build.mjs OUT NEW_DIRECTORY /site-base/ PRIVATE_LOGIN [ROUTES.json]',
    );
  const result = await buildProtectedPreview({ input, output, base, credentials, routes });
  console.log(`Encrypted ${result.encryptedFiles} static files and ${result.aliases} API aliases.`);
}
