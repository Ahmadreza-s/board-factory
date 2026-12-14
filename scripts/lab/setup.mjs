import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
const python = '.venv-engineering/bin/python';
function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}
if (!existsSync(python))
  run(existsSync('/opt/homebrew/bin/python3.12') ? '/opt/homebrew/bin/python3.12' : 'python3.12', [
    '-m',
    'venv',
    '.venv-engineering',
  ]);
run(python, ['-m', 'pip', 'install', '-r', 'services/engineering/requirements.lock.txt']);
console.log(
  'Lab API and native-worker Python dependencies are ready. Native EDA tools: npm run engineering:bootstrap, then npm run engineering:doctor.',
);
