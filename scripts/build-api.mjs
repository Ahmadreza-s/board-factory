import { build } from 'esbuild';
import { mkdir } from 'node:fs/promises';
await mkdir('runtime', { recursive: true });
await build({
  entryPoints: ['scripts/api-server.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  outfile: 'runtime/api.mjs',
  logLevel: 'warning',
});
