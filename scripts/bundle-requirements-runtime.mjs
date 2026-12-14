import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const digest = (data) => createHash('sha256').update(data).digest('hex');
const read = (file) => readFile(join(root, file));

export async function bundleRequirementsRuntime() {
  const { version, files } = JSON.parse(await read('scripts/requirements-runtime.lock.json'));
  const staging = join(root, '.tools/browser-intake-pyodide');
  const destination = join(root, 'out/requirements-runtime');
  await Promise.all([mkdir(staging, { recursive: true }), mkdir(destination, { recursive: true })]);
  await Promise.all(
    Object.entries(files).map(async ([name, expected]) => {
      const cached = join(staging, name);
      const contents = await readFile(cached).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
      });
      if (!contents || digest(contents) !== expected) {
        const url =
          name === 'LICENSE-Python.txt'
            ? 'https://raw.githubusercontent.com/python/cpython/v3.13.2/LICENSE'
            : name === 'LICENSE-Pyodide.txt'
              ? `https://raw.githubusercontent.com/pyodide/pyodide/${version}/LICENSE`
              : `https://cdn.jsdelivr.net/pyodide/v${version}/full/${name}`;
        const response = await fetch(url, { signal: AbortSignal.timeout(90000) });
        if (!response.ok) throw Error(`Could not download pinned browser runtime file ${name}.`);
        const bytes = Buffer.from(await response.arrayBuffer());
        if (digest(bytes) !== expected) throw Error(`Browser runtime hash mismatch for ${name}.`);
        await writeFile(cached, bytes);
      }
      await copyFile(cached, join(destination, name));
    }),
  );
  const library = 'engineering/library/v1/';
  const assets = Object.keys(JSON.parse(await read(library + 'assets.json')));
  const paths = [
    ...['__init__', 'config', 'intake', 'models', 'pilot_model'].map(
      (module) => 'services/engineering/board_engineering/' + module + '.py',
    ),
    'scripts/engineering/pilot_sexpr.py',
    ...[...assets, 'assets.json', 'LICENSE-KiCad.md'].map((name) => library + name),
  ];
  const sources = await Promise.all(
    [...new Set(paths)].map(async (name) => [name, (await read(name)).toString('base64')]),
  );
  await writeFile(join(destination, 'sources.json'), JSON.stringify(Object.fromEntries(sources)));
}
