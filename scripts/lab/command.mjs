import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../../', import.meta.url));
process.chdir(root);
const mode = process.argv[2];
const python = resolve('.venv-engineering/bin/python');
const env = {
  ...process.env,
  PYTHONPATH: [resolve('services/lab'), resolve('services/engineering')].join(delimiter),
  LANGSMITH_TRACING: 'false',
};
const commands = {
  test: ['-m', 'pytest', '-q', 'services/lab/tests'],
  contracts: ['scripts/lab/export_contracts.py'],
  smoke: ['scripts/lab/smoke.py'],
  api: [
    '-m',
    'uvicorn',
    'lab_app.api:create_app',
    '--factory',
    '--host',
    '127.0.0.1',
    '--port',
    String(process.env.BOARD_FACTORY_LAB_PORT || 8765),
  ],
  worker: ['-m', 'lab_app.worker'],
};
if (!existsSync(python)) throw Error('Run npm run setup first.');
if (!commands[mode]) throw Error('Unknown Lab command.');
const result = spawnSync(python, [...commands[mode], ...process.argv.slice(3)], {
  env,
  stdio: 'inherit',
});
if (result.error) throw result.error;
process.exitCode = result.status || 0;
