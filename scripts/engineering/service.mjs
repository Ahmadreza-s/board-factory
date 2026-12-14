import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
process.chdir(root);
const python = resolve('.venv-engineering/bin/python');
const mode = process.argv[2];
const env = {
  ...process.env,
  PYTHONPATH: resolve('services/engineering'),
  LANGSMITH_TRACING: 'false',
};
function sync(command, args) {
  const result = spawnSync(command, args, { env, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
if (mode === 'setup') {
  const base = existsSync('/opt/homebrew/bin/python3.12')
    ? '/opt/homebrew/bin/python3.12'
    : 'python3';
  if (!existsSync(python)) sync(base, ['-m', 'venv', '.venv-engineering']);
  sync(python, ['-m', 'pip', 'install', '-r', 'services/engineering/requirements.lock.txt']);
} else {
  if (!existsSync(python)) throw Error('Run npm run engineering:setup first.');
  if (mode === 'contracts') {
    const check = process.argv.includes('--check') ? ['--check'] : [];
    sync(python, ['scripts/engineering/export_contracts.py', ...check]);
    sync(process.execPath, ['scripts/engineering/generate-types.mjs', ...check]);
  } else if (mode === 'test') {
    sync(python, ['-m', 'pytest', '-q', 'services/engineering/tests', ...process.argv.slice(3)]);
  } else if (mode === 'evaluation') {
    sync(python, ['scripts/engineering/evaluate_pilot.py', ...process.argv.slice(3)]);
  } else if (mode === 'package-verify') {
    sync(python, ['scripts/engineering/verify_review_package.py', ...process.argv.slice(3)]);
  } else if (mode === 'altium-handoff') {
    sync(python, ['scripts/engineering/altium_handoff.py', ...process.argv.slice(3)]);
  } else if (mode === 'spice-compare') {
    sync(python, ['scripts/engineering/compare_spice_traces.py', ...process.argv.slice(3)]);
  } else if (mode === 'firmware') {
    sync(python, ['scripts/engineering/check_pilot_firmware.py', ...process.argv.slice(3)]);
  } else if (mode === 'pir-verify') {
    sync(python, ['scripts/engineering/run_pir_virtual.py', ...process.argv.slice(3)]);
  } else if (mode === 'bench-validate') {
    sync(python, ['scripts/engineering/validate_bench_record.py', ...process.argv.slice(3)]);
  } else if (mode === 'pilot-smoke') {
    sync(python, ['scripts/engineering/smoke_pilot.py', ...process.argv.slice(3)]);
  } else if (mode === 'smoke') {
    sync(python, ['scripts/engineering/smoke_service.py', ...process.argv.slice(3)]);
  } else if (mode === 'dev') {
    sync(process.execPath, ['scripts/lab/dev.mjs', ...process.argv.slice(3)]);
  } else if (mode === 'api' || mode === 'worker') {
    sync(process.execPath, ['scripts/lab/command.mjs', mode, ...process.argv.slice(3)]);
  } else {
    throw Error('Unknown native-engine command');
  }
}
