import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
process.chdir(root);
const commit = '65b624018f1fd758b7262c2406234e95cf27aa40';
const base = 'https://raw.githubusercontent.com/chilaboard/Altium-Library/' + commit + '/';
const directory = '.tools/chilaboard';
const files = [
  {
    name: 'DB_Chilaboard_Altium-Library.csv',
    sha256: 'fead177e85a0802edd2610e16b1d38207f609522b8cf69e8e2ae6c29c7043c93',
  },
  { name: 'LICENSE', sha256: '3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986' },
];
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
await mkdir(directory, { recursive: true });
for (const file of files) {
  let payload;
  try {
    payload = await readFile(directory + '/' + file.name);
  } catch {
    /* A missing cache is downloaded. */
  }
  if (!payload || digest(payload) !== file.sha256) {
    const response = await fetch(base + file.name, {
      signal: AbortSignal.timeout(30000),
      redirect: 'error',
    });
    if (!response.ok || Number(response.headers.get('content-length')) > 20 * 1024 * 1024)
      throw Error('The pinned library download is unavailable or too large.');
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > 20 * 1024 * 1024) {
        await reader.cancel();
        throw Error('Library download exceeds 20 MiB.');
      }
      chunks.push(Buffer.from(next.value));
    }
    payload = Buffer.concat(chunks);
    if (digest(payload) !== file.sha256)
      throw Error('Pinned library checksum mismatch: ' + file.name);
    await writeFile(directory + '/' + file.name, payload);
  }
}
await writeFile(
  directory + '/source.json',
  JSON.stringify(
    {
      repository: 'https://github.com/chilaboard/Altium-Library',
      commit,
      license: 'GPL-3.0',
      purpose: 'Read-only symbol and footprint candidates; no controlled library promotion.',
      files,
    },
    null,
    2,
  ) + '\n',
);
let environment = '';
try {
  environment = await readFile('.env', 'utf8');
} catch {
  /* Configure a new local environment. */
}
const values = {
  BOARD_FACTORY_CHILABOARD_CSV: directory + '/' + files[0].name,
  BOARD_FACTORY_CHILABOARD_SHA256: files[0].sha256,
};
for (const [name, value] of Object.entries(values)) {
  const pattern = new RegExp('^' + name + '=.*$', 'm');
  if (pattern.test(environment)) environment = environment.replace(pattern, name + '=' + value);
  else
    environment +=
      (environment.endsWith('\n') || !environment ? '' : '\n') + name + '=' + value + '\n';
}
await writeFile('.env', environment, { mode: 0o600 });
console.log(
  'Pinned ChilaBoard catalog and GPL license verified. Local .env configured; restart the Lab to enable source-backed candidate search.',
);
