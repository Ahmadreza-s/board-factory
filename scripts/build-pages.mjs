import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const base = process.env.NEXT_PUBLIC_BASE_PATH ?? '/board-factory';
if (base && !/^\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/.test(base)) {
  throw new Error(
    'NEXT_PUBLIC_BASE_PATH must be empty or an absolute URL path without a trailing slash.',
  );
}
const next = fileURLToPath(new URL('node_modules/next/dist/bin/next', root));
const build = spawnSync(process.execPath, [next, 'build', '--webpack'], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, NEXT_PUBLIC_BASE_PATH: base, NEXT_PUBLIC_STATIC_HOST: '1' },
});
if (build.error) throw build.error;
if (build.status !== 0) process.exit(build.status ?? 1);
writeFileSync(new URL('out/.nojekyll', root), '');
