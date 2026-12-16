import { createCipheriv, createDecipheriv, createHash, pbkdf2Sync, randomBytes } from 'node:crypto';
import { readFile, mkdir, writeFile, readdir, realpath, rm, lstat } from 'node:fs/promises';
import { basename, dirname, join, parse, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync, gunzipSync } from 'node:zlib';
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

const iterations = 600_000;
const maxReuseBytes = 256 * 1024 * 1024;

async function reuseRoot(path, source, target, loginPath) {
  if (typeof path !== 'string' || !path) throw Error('Choose an existing encrypted parent build.');
  const absolute = resolve(path);
  let cursor = parse(absolute).root;
  for (const part of absolute.slice(cursor.length).split(sep).filter(Boolean)) {
    cursor = join(cursor, part);
    const stat = await lstat(cursor);
    if (!stat.isDirectory() || stat.isSymbolicLink())
      throw Error('Encrypted parent paths cannot contain symbolic links or non-directories.');
  }
  const parent = await realpath(absolute);
  if (
    parent !== absolute ||
    [source, target].some(
      (path) => parent === path || parent.startsWith(path + sep) || path.startsWith(parent + sep),
    ) ||
    loginPath === parent ||
    loginPath.startsWith(parent + sep)
  )
    throw Error(
      'Keep the encrypted parent separate from the source, destination and private login.',
    );
  return parent;
}

async function parentFile(parent, name, maximum, optional = false) {
  checkedFilename(name);
  const path = join(parent, name);
  let before;
  try {
    before = await lstat(path);
  } catch (reason) {
    if (optional && reason.code === 'ENOENT') return null;
    throw reason;
  }
  if (!before.isFile() || before.isSymbolicLink() || before.size > maximum)
    throw Error('A parent encrypted file is linked, invalid or exceeds its reuse bound.');
  if ((await realpath(path)) !== path)
    throw Error('Parent encrypted files must stay inside their original directory.');
  const bytes = await readFile(path);
  const after = await lstat(path);
  if (
    after.isSymbolicLink() ||
    !after.isFile() ||
    after.ino !== before.ino ||
    after.dev !== before.dev ||
    after.size !== before.size ||
    after.mtimeMs !== before.mtimeMs ||
    bytes.length !== before.size ||
    (await realpath(path)) !== path
  )
    throw Error('A parent encrypted file changed while it was read.');
  return bytes;
}

function openParent(name, raw, key, maximum = maxReuseBytes) {
  if (raw.length < 29) throw Error('The parent encrypted packet is truncated.');
  const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
  decipher.setAAD(Buffer.from(name));
  decipher.setAuthTag(raw.subarray(-16));
  const payload = Buffer.concat([decipher.update(raw.subarray(12, -16)), decipher.final()]);
  let bytes;
  if (payload[0] === 0) bytes = payload.subarray(1);
  else if (payload[0] === 1)
    bytes = gunzipSync(payload.subarray(1), { maxOutputLength: Math.max(1, maximum) });
  else throw Error('The parent encrypted packet has an unsupported format.');
  if (bytes.length > maximum) throw Error('The parent plaintext exceeds its reuse bound.');
  return bytes;
}

async function readParent({ reuseFrom, source, target, loginPath, base, username, password }) {
  const parent = await reuseRoot(reuseFrom, source, target, loginPath);
  const worker = (await parentFile(parent, 'gate-worker.js', 1024 * 1024)).toString('utf8');
  const prefix = /^const deployment = ([^\r\n]+);\r?\n/.exec(worker)?.[1];
  let metadata;
  try {
    metadata = JSON.parse(prefix);
  } catch {
    throw Error('The encrypted parent has no supported public deployment configuration.');
  }
  if (
    !metadata ||
    Array.isArray(metadata) ||
    typeof metadata !== 'object' ||
    JSON.stringify(metadata) !== prefix ||
    Object.keys(metadata).some((key) => !['salt', 'iterations', 'release', 'base'].includes(key)) ||
    metadata.iterations !== iterations ||
    typeof metadata.salt !== 'string' ||
    !/^[A-Za-z0-9+/]{22}==$/.test(metadata.salt) ||
    Buffer.from(metadata.salt, 'base64').length !== 16 ||
    Buffer.from(metadata.salt, 'base64').toString('base64') !== metadata.salt ||
    typeof metadata.release !== 'string' ||
    !/^[a-f0-9]{32}$/.test(metadata.release)
  )
    throw Error('The encrypted parent deployment parameters are invalid.');
  const login = (await parentFile(parent, 'index.html', 128 * 1024)).toString('utf8');
  const bodies = [...login.matchAll(/<body\b[^>]*>/gi)];
  const body =
    bodies.length === 1
      ? /^<body data-base="([^"]+)" data-release="([a-f0-9]{32})">$/.exec(bodies[0][0])
      : null;
  if (
    !body ||
    checkedBase(body[1]) !== base ||
    body[2] !== metadata.release ||
    (metadata.base !== undefined && checkedBase(metadata.base) !== base)
  )
    throw Error('The encrypted parent site base or release does not match this build.');
  const sealed = join(parent, '_sealed');
  const sealedStat = await lstat(sealed);
  if (
    !sealedStat.isDirectory() ||
    sealedStat.isSymbolicLink() ||
    (await realpath(sealed)) !== sealed
  )
    throw Error('The encrypted parent packet directory cannot be a symbolic link.');
  const salt = Buffer.from(metadata.salt, 'base64');
  const key = pbkdf2Sync(JSON.stringify([username, password]), salt, iterations, 32, 'sha256');
  try {
    const id = createHash('sha256').update(proofName).digest('hex');
    const proof = await parentFile(parent, '_sealed/' + id + '.bin', 1024);
    if (
      !openParent(proofName, proof, key, Buffer.byteLength(proofText)).equals(
        Buffer.from(proofText),
      )
    )
      throw Error('Invalid parent login proof.');
  } catch {
    key.fill(0);
    throw Error('The encrypted parent login proof failed authentication.');
  }
  return { parent, salt, key, release: metadata.release };
}

export async function buildProtectedPreview({
  input,
  output,
  base,
  credentials,
  routes,
  reuseFrom,
}) {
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
  // Reuse is optional and fails closed: credential rotation uses a fresh build without reuseFrom.
  const previous =
    reuseFrom === undefined
      ? null
      : await readParent({
          reuseFrom,
          source,
          target,
          loginPath,
          base,
          username,
          password,
        });
  const salt = previous?.salt ?? randomBytes(16);
  const key =
    previous?.key ??
    pbkdf2Sync(JSON.stringify([username, password]), salt, iterations, 32, 'sha256');
  let release;
  do release = randomBytes(16).toString('hex');
  while (release === previous?.release);
  const templates = new URL('./', import.meta.url);
  // The session helper removes one-time navigation tickets before the app executes.
  const sessionScript = '<script src="' + base + 'gate-session.js?v=' + release + '"></script>';
  function seal(name, bytes, oldIv) {
    const packed = gzipSync(bytes);
    const compressed = packed.length + 64 < bytes.length;
    let iv;
    do iv = randomBytes(12);
    while (oldIv?.equals(iv));
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(name));
    const payload = Buffer.concat([Buffer.of(Number(compressed)), compressed ? packed : bytes]);
    return Buffer.concat([iv, cipher.update(payload), cipher.final(), cipher.getAuthTag()]);
  }
  // mkdir without recursive/overwrite ensures a release never mixes with older public files.
  let created = false;
  let reusedFiles = 0;
  let reusedPackets = 0;
  try {
    await mkdir(target);
    created = true;
    await mkdir(join(target, '_sealed'));
    async function save(name, bytes, staticFile = false) {
      const id = createHash('sha256').update(name).digest('hex');
      const old = previous
        ? await parentFile(previous.parent, '_sealed/' + id + '.bin', maxReuseBytes + 29, true)
        : null;
      let packet;
      if (old) {
        let opened;
        try {
          opened = openParent(name, old, key);
        } catch {
          throw Error('A parent encrypted file failed authentication or decompression.');
        }
        if (opened.equals(bytes)) {
          packet = old;
          reusedPackets += 1;
          if (staticFile) reusedFiles += 1;
        }
      }
      await writeFile(
        join(target, '_sealed', id + '.bin'),
        packet ?? seal(name, bytes, old?.subarray(0, 12)),
        { flag: 'wx' },
      );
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
      await save(name, bytes, true);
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
    if (created) await rm(target, { recursive: true, force: true });
    throw reason;
  } finally {
    key.fill(0);
  }
  return {
    encryptedFiles: files.size,
    aliases: aliases.routes.length,
    release,
    reusedFiles,
    reusedPackets,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [input, output, base, credentials, routes, reuseFrom] = process.argv.slice(2);
  if (!input || !output || !base || !credentials)
    throw Error(
      'Usage: node scripts/protected-pages/build.mjs OUT NEW_DIRECTORY /site-base/ PRIVATE_LOGIN [ROUTES.json] [ENCRYPTED_PARENT]',
    );
  const result = await buildProtectedPreview({
    input,
    output,
    base,
    credentials,
    routes,
    reuseFrom,
  });
  console.log(`Encrypted ${result.encryptedFiles} static files and ${result.aliases} API aliases.`);
  if (reuseFrom)
    console.log(
      `Reused ${result.reusedFiles} static files (${result.reusedPackets} authenticated packets).`,
    );
}
