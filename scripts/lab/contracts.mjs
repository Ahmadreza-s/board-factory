import { spawnSync } from 'node:child_process';
import { delimiter, resolve } from 'node:path';
const check = process.argv.includes('--check') ? ['--check'] : [];
const env = {
  ...process.env,
  PYTHONPATH: [resolve('services/lab'), resolve('services/engineering')].join(delimiter),
};
for (const args of [
  ['scripts/engineering/export_contracts.py', ...check],
  ['scripts/lab/export_contracts.py', ...check],
]) {
  const result = spawnSync(resolve('.venv-engineering/bin/python'), args, {
    env,
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}
const result = spawnSync(process.execPath, ['scripts/engineering/generate-types.mjs', ...check], {
  env,
  stdio: 'inherit',
});
if (result.error) throw result.error;
process.exitCode = result.status || 0;
