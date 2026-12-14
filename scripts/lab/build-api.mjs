import { build } from 'esbuild';
import { mkdir } from 'node:fs/promises';
await mkdir('runtime', { recursive: true });
await build({
  entryPoints: ['scripts/lab/proxy.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  outfile: 'runtime/api.mjs',
  logLevel: 'warning',
});
