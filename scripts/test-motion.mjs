import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chromium } from 'playwright-core';
const server = spawn(process.execPath, ['scripts/serve.mjs'], {
  env: { ...process.env, PORT: '0' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
let browser;
try {
  const [line] = await once(server.stdout, 'data'),
    origin = line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROME_BIN
      ? { executablePath: process.env.CHROME_BIN }
      : { channel: 'chrome' }),
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const page = await browser.newPage({
      viewport: { width: 1120, height: 840 },
      reducedMotion: 'no-preference',
    }),
    errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(origin, { waitUntil: 'networkidle' });
  const canvas = page.locator('.board-factory-cad-canvas').first();
  await canvas.waitFor();
  await page.waitForFunction(
    () => document.querySelector('.board-factory-cad-canvas')?.dataset.renderer,
  );
  const stage = page.locator('.wb-stage'),
    button = (name) => stage.getByRole('button', { name, exact: true });
  const a = () => canvas.evaluate((el) => Number(el.dataset.azimuth));
  // Capture the actual painted state after each animation frame, including mixed poses.
  await page.evaluate(() => {
    window.poseLog = [];
    const sample = () => {
      const d = document.querySelector('.board-factory-cad-canvas').dataset;
      window.poseLog.push([
        Number(d.explosion),
        Number(d.housing),
        Number(d.azimuth),
        d.moving === 'true',
        Number(d.scale),
      ]);
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  const sequence = [
    ['Housing', 0, 1],
    ['Exploded', 1, 0],
    ['Assembled', 0, 0],
    ['Exploded', 1, 0],
    ['Housing', 0, 1],
    ['Assembled', 0, 0],
  ];
  for (const [target, e, h] of sequence) {
    await page.evaluate(() => {
      window.poseLog.length = 0;
    });
    await button(target).click();
    await page.waitForFunction(
      ([e, h]) => {
        const d = document.querySelector('.board-factory-cad-canvas').dataset;
        return Number(d.explosion) === e && Number(d.housing) === h && d.moving === 'false';
      },
      [e, h],
    );
    const states = await page.evaluate(() => window.poseLog);
    assert(
      states.some(([x, y]) => (x > 0 && x < 1) || (y > 0 && y < 1)),
      target + ' needs intermediate frames',
    );
  }
  // Reverse the housing while half closed using normal UI activation.
  const reverse = await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const timeout = setTimeout(
          () => reject(new Error('No intermediate housing pose within five seconds')),
          5000,
        );
        const root = document.querySelector('.wb-stage'),
          named = (t) =>
            [...root.querySelectorAll('button')].find((b) => b.textContent.trim() === t);
        named('Housing').click();
        const inspect = () => {
          const el = root.querySelector('.board-factory-cad-canvas'),
            h = Number(el.dataset.housing);
          if (h > 0.12 && h < 0.88) {
            clearTimeout(timeout);
            named('Assembled').click();
            resolve(h);
          } else requestAnimationFrame(inspect);
        };
        requestAnimationFrame(inspect);
      }),
  );
  assert(reverse > 0 && reverse < 1);
  await page.waitForFunction(
    () => document.querySelector('.board-factory-cad-canvas').dataset.housing === '0.000',
  );
  const start = await a();
  await button('Rotate right').click();
  await page.waitForFunction(
    (s) => Number(document.querySelector('.board-factory-cad-canvas').dataset.azimuth) > s + 0.48,
    start,
  );
  await button('Play orbit').click();
  const at = await a();
  await page.waitForFunction(
    (at) => Number(document.querySelector('.board-factory-cad-canvas').dataset.azimuth) > at + 0.07,
    at,
  );
  await page.getByLabel('Orbit speed').selectOption('2');
  await button('Pause orbit').click();
  await page.waitForFunction(
    () => document.querySelector('.board-factory-cad-canvas').dataset.moving === 'false',
  );
  const rect = await canvas.boundingBox(),
    x = rect.x + rect.width * 0.48,
    y = rect.y + rect.height * 0.45;
  const beforeDrag = await a(),
    dragScale = Number(await canvas.getAttribute('data-scale'));
  await page.evaluate(() => {
    window.poseLog.length = 0;
  });
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 48, y - 12, { steps: 6 });
  await page.mouse.wheel(0, -60);
  await page.mouse.up();
  await page.waitForFunction(
    () => document.querySelector('.board-factory-cad-canvas').dataset.moving === 'false',
  );
  assert(Math.abs((await a()) - beforeDrag) > 0.15, 'Dragging rotates the actual model');
  assert(
    (await page.evaluate(() => window.poseLog)).every((s) => s[4] === dragScale),
    'Drag and inertial rotation keep the camera scale fixed, including wheel input during the drag',
  );
  await page.mouse.wheel(0, -60);
  await page.waitForFunction(
    (s) => Number(document.querySelector('.board-factory-cad-canvas').dataset.scale) > s,
    dragScale,
  );
  await button('Fit model').click();
  await page.waitForFunction(
    () => document.querySelector('.board-factory-cad-canvas').dataset.moving === 'false',
  );
  await button('Play assembly sequence').click();
  await page.waitForFunction(
    () => document.querySelector('.board-factory-cad-canvas').dataset.mode === 'exploded',
  );
  await button('Stop assembly sequence').click();
  await button('Housing').click();
  await page.waitForFunction(
    () => document.querySelector('.board-factory-cad-canvas').dataset.housing === '1.000',
  );
  await button('Play assembly sequence').click();
  for (const target of ['exploded', 'enclosure', 'pcb'])
    await page.waitForFunction(
      (t) => document.querySelector('.board-factory-cad-canvas').dataset.mode === t,
      target,
    );
  await button('Play assembly sequence').waitFor();
  await page.waitForFunction(
    () => document.querySelector('.board-factory-cad-canvas').dataset.moving === 'false',
  );
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await button('Housing').click();
  await page.waitForFunction(
    () => document.querySelector('.board-factory-cad-canvas').dataset.housing === '1.000',
  );
  await button('Assembled').click();
  await page.waitForFunction(
    () => document.querySelector('.board-factory-cad-canvas').dataset.housing === '0.000',
  );
  assert(await button('Play orbit').isDisabled());
  assert.deepEqual(errors, []);
  console.log(
    'All 6 directed assembly transitions, mixed poses, mid-flight reversal, animated rotation, 2× orbit, inertial drag with constant scale, explicit wheel zoom, complete sequence playback, interruption and reduced motion passed in Chromium.',
  );
} finally {
  await browser?.close();
  server.kill();
}
