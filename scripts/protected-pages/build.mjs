import { createCipheriv, createHash, pbkdf2Sync, randomBytes } from 'node:crypto';
import { readFile, mkdir, writeFile, readdir, realpath } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { gzipSync } from 'node:zlib';

const [input, output, base, credentials] = process.argv.slice(2);
if (!input || !output || !credentials || !/^\/[A-Za-z0-9_-]+\/$/.test(base ?? '')) {
  throw Error(
    'Usage: node scripts/protected-pages/build.mjs OUT NEW_DIRECTORY /project-name/ LOGIN_FILE',
  );
}
const source = await realpath(input);
const target = resolve(output);
if (target === source || target.startsWith(source + sep))
  throw Error('Choose a destination outside the static export.');
const login = /^Username: (\S+)\r?\nPassword: (\S+)\r?\n?$/.exec(
  await readFile(credentials, 'utf8'),
);
if (!login || login[2].length < 20) throw Error('Use a fixed password of at least 20 characters.');

const iterations = 600_000;
const salt = randomBytes(16);
const key = pbkdf2Sync(JSON.stringify(login.slice(1)), salt, iterations, 32, 'sha256');
const release = randomBytes(12).toString('hex');
const scope = new URL('./', import.meta.url);
const clearTicket = `<script>(()=>{const url=new URL(location.href);if(url.searchParams.has('__bf_ticket')){url.searchParams.delete('__bf_ticket');history.replaceState(history.state,'',url.pathname+url.search+url.hash)}})()</script>`;

function seal(name, bytes) {
  const packed = gzipSync(bytes);
  const compressed = packed.length + 64 < bytes.length;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(name));
  const payload = Buffer.concat([Buffer.of(Number(compressed)), compressed ? packed : bytes]);
  return Buffer.concat([iv, cipher.update(payload), cipher.final(), cipher.getAuthTag()]);
}

await mkdir(target);
await mkdir(join(target, '_sealed'));
async function save(name, bytes) {
  const identifier = createHash('sha256').update(name).digest('hex');
  await writeFile(join(target, '_sealed', identifier + '.bin'), seal(name, bytes), { flag: 'wx' });
}

let encrypted = 0;
async function walk(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) await walk(path);
    else if (entry.isFile() && entry.name !== '.nojekyll') {
      const name = relative(source, path).split(sep).join('/');
      let payload = await readFile(path);
      if (name.endsWith('.html')) {
        payload = Buffer.from(
          payload.toString('utf8').replace(/(<head(?:\s[^>]*)?>)/i, '$1' + clearTicket),
        );
      }
      await save(name, payload);
      encrypted++;
    } else if (entry.isSymbolicLink()) throw Error('Static export contains a symbolic link.');
  }
}
await walk(source);
await save('__login_check__', Buffer.from('Board Factory Preview'));
const worker = await readFile(new URL('worker.js', scope), 'utf8');
await writeFile(
  join(target, 'gate-worker.js'),
  'const deployment = ' +
    JSON.stringify({ salt: salt.toString('base64'), iterations, release }) +
    ';\n' +
    worker,
);
const html = (await readFile(new URL('login.html', scope), 'utf8')).replaceAll(
  '__SITE_BASE__',
  base,
);
await writeFile(join(target, 'index.html'), html);
await writeFile(join(target, '404.html'), html);
await writeFile(join(target, 'gate-login.js'), await readFile(new URL('login.js', scope)));
await writeFile(join(target, '.nojekyll'), '');
console.log(`Encrypted ${encrypted} static files for ${base}`);
