import { spawn } from 'node:child_process';

const root = new URL('../', import.meta.url);
const initialPort = Number(process.env.PORT || 4173);
let active;

function openStudio(url) {
  const opener = spawn('open', [url], { stdio: 'ignore' });
  opener.on('error', () => console.info('Open ' + url + ' in your browser.'));
  opener.unref();
}

async function launch(port) {
  const url = 'http://127.0.0.1:' + port;
  try {
    const response = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(600) });
    if (response.headers.get('X-Board-Factory') === '1') {
      console.info('Using the running workbench at ' + url);
      openStudio(url);
      return;
    }
  } catch {
    // No workbench is listening yet; start a local server below.
  }
  active = spawn(process.execPath, ['scripts/serve.mjs'], {
    cwd: root,
    env: { ...process.env, PORT: String(port) },
    stdio: ['inherit', 'pipe', 'inherit'],
  });
  let opened = false;
  active.stdout.on('data', (chunk) => {
    process.stdout.write(chunk);
    if (!opened && chunk.toString().includes(url)) {
      opened = true;
      openStudio(url);
    }
  });
  active.on('exit', (code) => {
    if (code === 98 && port < initialPort + 10) {
      launch(port + 1).catch((err) => {
        console.error(err.message);
        process.exitCode = 1;
      });
    } else {
      process.exitCode = code || 0;
    }
  });
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => active?.kill(sig));
await launch(initialPort);
