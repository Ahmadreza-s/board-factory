import { spawn, spawnSync } from 'node:child_process';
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
  } else {
    const commands = {
      api: [
        python,
        [
          '-m',
          'uvicorn',
          'board_engineering.api:create_app',
          '--factory',
          '--host',
          '127.0.0.1',
          '--port',
          '8765',
        ],
      ],
      worker: [python, ['-m', 'board_engineering.worker', ...process.argv.slice(3)]],
      web: [process.execPath, ['--import', 'tsx', 'scripts/dev.ts']],
    };
    const selected = mode === 'dev' ? ['api', 'worker', 'web'] : [mode];
    const children = [];
    let closing = false;
    const close = (code = 0) => {
      if (closing) return;
      closing = true;
      process.exitCode = code;
      for (const child of children) child.kill('SIGTERM');
    };
    for (const name of selected) {
      if (!commands[name]) throw Error('Unknown engineering service mode');
      const [command, args] = commands[name];
      const child = spawn(command, args, { env, stdio: 'inherit' });
      children.push(child);
      child.on('error', (error) => {
        console.error(error.message);
        close(1);
      });
      child.on('exit', (code) => close(code ?? 1));
    }
    process.on('SIGINT', () => close());
    process.on('SIGTERM', () => close());
  }
}
