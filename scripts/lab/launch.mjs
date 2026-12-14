import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../../', import.meta.url));
const port = Number(process.env.PORT || 4173);
let opened = false;
const child = spawn(
  process.execPath,
  ['--env-file-if-exists=.env', 'scripts/lab/dev.mjs', '--production'],
  { cwd: root, env: { ...process.env, PORT: String(port) }, stdio: ['inherit', 'pipe', 'inherit'] },
);
child.stdout.on('data', (chunk) => {
  process.stdout.write(chunk);
  if (!opened && chunk.toString().includes('http://127.0.0.1:' + port)) {
    opened = true;
    const browser = spawn('open', ['http://127.0.0.1:' + port], { stdio: 'ignore' });
    browser.on('error', () => console.info('Open http://127.0.0.1:' + port));
    browser.unref();
  }
});
child.on('error', (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
child.on('exit', (code) => {
  process.exitCode = code || 0;
});
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => child.kill(signal));
