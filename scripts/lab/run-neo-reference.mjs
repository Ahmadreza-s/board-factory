import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
process.chdir(root);
const options = new Set(process.argv.slice(2));
if ([...options].some((option) => !['--check', '--strict'].includes(option)))
  throw Error('Usage: node scripts/lab/run-neo-reference.mjs [--check] [--strict]');
const check = options.has('--check') ? ['--check'] : [];
const project = 'engineering/projects/neo-reference';
const python = resolve('.venv-engineering/bin/python');
const steps = [
  [
    'Native schematic / PCB',
    'python3',
    [
      'scripts/lab/neo-reference-cad.py',
      '--spec',
      project + '/specification.json',
      '--output',
      project + '/cad',
      ...check,
    ],
  ],
  [
    'Executed switching simulation',
    python,
    ['scripts/lab/neo-reference-simulate.py', '--jobs', '4', '--timeout', '240', ...check],
  ],
  [
    'Target firmware and host/register tests',
    'python3',
    ['scripts/lab/neo-reference-firmware.py', '--output', project + '/firmware/build', ...check],
  ],
  [
    'PCB-bound mechanical geometry',
    python,
    ['scripts/lab/neo-reference-mechanics.py', '--project', project, ...check],
  ],
  [
    'Actual C supervisor / synthetic PV plant',
    python,
    ['scripts/lab/neo-reference-sil.py', ...check],
  ],
  [
    'Actual C grid loops / averaged LCL plant',
    python,
    ['scripts/lab/neo-reference-grid-sil.py', ...check],
  ],
  [
    'Actual C LV loops / averaged multistage plant',
    python,
    ['scripts/lab/neo-reference-lv-sil.py', ...check],
  ],
  ['Source-bound component selections', python, ['scripts/lab/neo-reference-bom.py', ...check]],
  [
    'Independent engineering acceptance',
    python,
    [
      'scripts/lab/test-neo-reference.py',
      ...(check.length
        ? ['--output', 'dist/lab/neo-reference-pipeline/acceptance-check.json']
        : []),
    ],
  ],
  [
    'Indexed reference deliveries',
    python,
    [
      'scripts/lab/assemble-neo-reference.py',
      '--source',
      project,
      '--public',
      'public/lab/neo-reference',
      '--pdf-sha256',
      '5696ad8437a15cc1371237033d75aa95bab271f761e0c069165c9ac55fee48eb',
      ...check,
    ],
  ],
];
const logDirectory = resolve('dist/lab/neo-reference-pipeline');
await mkdir(logDirectory, { recursive: true });
const results = [];
for (const [label, executable, args] of steps) {
  console.log('\n' + label);
  let log = '';
  const status = await new Promise((resolveStatus, reject) => {
    const child = spawn(executable, args, {
      cwd: root,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    for (const stream of [child.stdout, child.stderr])
      stream.on('data', (chunk) => {
        log += chunk.toString();
        process.stdout.write(chunk);
      });
    child.once('error', reject);
    child.once('exit', (code, signal) => resolveStatus({ code, signal }));
  });
  const item = { stage: label, command: [executable, ...args], ...status };
  results.push(item);
  await writeFile(resolve(logDirectory, String(results.length).padStart(2, '0') + '.log'), log);
  await writeFile(
    resolve(logDirectory, 'execution.json'),
    JSON.stringify({ mode: check.length ? 'check' : 'generate', stages: results }, null, 2) + '\n',
  );
  if (status.code !== 0) throw Error(label + ' failed; inspect ' + logDirectory);
}
const acceptance = JSON.parse(await readFile(project + '/acceptance.json', 'utf8'));
const complete = acceptance.qualifications?.digital_reference_complete === true;
console.log(
  complete
    ? '\nDigital reference acceptance passed. Physical qualification remains separate.'
    : '\nReference evidence generated and checked. Open engineering gates remain in acceptance.json.',
);
if (options.has('--strict') && !complete) process.exitCode = 2;
