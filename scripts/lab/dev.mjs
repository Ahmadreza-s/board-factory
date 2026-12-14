import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { delimiter, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { validateWebAccess } from './access.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
process.chdir(root);
const python = resolve('.venv-engineering/bin/python');
if (!existsSync(python))
  throw Error('Run npm run setup first to install the pinned native service dependencies.');
const production = process.argv.includes('--production');
const data = resolve(process.env.BOARD_FACTORY_LAB_DATA || 'dist/lab');
const backendPort = Number(process.env.BOARD_FACTORY_LAB_PORT || 8765);
if (!Number.isInteger(backendPort) || backendPort < 1 || backendPort > 65535)
  throw Error('Configure a Lab API port between 1 and 65535.');
validateWebAccess();
const env = {
  ...process.env,
  BOARD_FACTORY_LAB_DATA: data,
  PYTHONPATH: [resolve('services/lab'), resolve('services/engineering')].join(delimiter),
  LANGSMITH_TRACING: 'false',
  BOARD_FACTORY_LAB_URL: process.env.BOARD_FACTORY_LAB_URL || 'http://127.0.0.1:' + backendPort,
};
const children = [];
let closing = false;
const close = (code = 0) => {
  if (closing) return;
  closing = true;
  process.exitCode = code;
  for (const child of children) child.kill('SIGTERM');
  const timer = setTimeout(() => {
    for (const child of children) if (child.exitCode === null) child.kill('SIGKILL');
  }, 5000);
  timer.unref();
};
function launch(command, args) {
  const child = spawn(command, args, { cwd: root, env, stdio: 'inherit' });
  children.push(child);
  child.on('error', (error) => {
    console.error(error.message);
    close(1);
  });
  child.on('exit', (code) => {
    if (!closing) close(code || 0);
  });
}
launch(python, [
  '-m',
  'uvicorn',
  'lab_app.api:create_app',
  '--factory',
  '--host',
  '127.0.0.1',
  '--port',
  String(backendPort),
]);
launch(python, ['-m', 'lab_app.worker']);
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => close());
console.log('Standalone Electronics Lab · projects, API and worker · ' + data);
const deadline = Date.now() + 30000;
let ready = false;
while (!closing && Date.now() < deadline) {
  try {
    const response = await fetch('http://127.0.0.1:' + backendPort + '/capabilities', {
      headers: env.BOARD_FACTORY_LAB_TOKEN
        ? { authorization: 'Bearer ' + env.BOARD_FACTORY_LAB_TOKEN }
        : {},
      signal: AbortSignal.timeout(1000),
    });
    if (response.ok && (await response.json()).execution.worker_connected) {
      ready = true;
      break;
    }
  } catch {
    /* API imports and worker heartbeat may still be starting. */
  }
  await delay(200);
}
if (ready && !closing)
  launch(
    process.execPath,
    production ? ['scripts/lab/serve.mjs'] : ['--import', 'tsx', 'scripts/lab/web-dev.ts'],
  );
else if (!closing) {
  console.error(
    'The Lab API and native worker did not become ready. Check the service logs above.',
  );
  close(1);
}
