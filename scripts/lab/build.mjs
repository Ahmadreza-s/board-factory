import { rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../../', import.meta.url));
process.chdir(root);
// The exported tree belongs to this build; obsolete product routes cannot survive it.
await rm('out', { recursive: true, force: true });
const result = spawnSync(
  process.execPath,
  ['node_modules/next/dist/bin/next', 'build', '--webpack'],
  { cwd: root, env: process.env, stdio: 'inherit' },
);
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status || 1);
const runtime = spawnSync(process.execPath, ['scripts/lab/build-api.mjs'], {
  cwd: root,
  stdio: 'inherit',
});
if (runtime.error) throw runtime.error;
process.exitCode = runtime.status || 0;
