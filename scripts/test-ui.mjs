import { strict as assert } from 'node:assert';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';

const server = spawn(process.execPath, ['scripts/serve.mjs'], {
  env: { ...process.env, PORT: '0' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
let browser;
try {
  const [line] = await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(() => {
      throw Error('Build the production app before starting browser tests.');
    }),
  ]);
  const origin = line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  const images = process.env.BOARD_FACTORY_SCREENSHOTS;
  if (images) await mkdir(images, { recursive: true });
  browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROME_BIN
      ? { executablePath: process.env.CHROME_BIN }
      : { channel: 'chrome' }),
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const context = await browser.newContext({
    viewport: { width: 1480, height: 950 },
    deviceScaleFactor: 1,
    reducedMotion: 'reduce',
  });
  const page = await context.newPage(),
    errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('response', (r) => {
    if (
      r.url().startsWith(origin) &&
      r.status() >= 400 &&
      !(r.status() === 503 && new URL(r.url()).pathname.startsWith('/api/engineering/')) &&
      new URL(r.url()).pathname !== '/favicon.ico'
    )
      errors.push(r.status() + ' ' + new URL(r.url()).pathname);
  });
  page.setDefaultTimeout(10000);
  page.setDefaultNavigationTimeout(60000);
  const text = (role, name) => page.getByRole(role, { name, exact: true });
  const go = async (name) => {
    const link = text('link', name);
    await link.click();
  };
  const shot = async (name) => {
    if (images)
      await page.screenshot({ path: resolve(images, name + '.png'), animations: 'disabled' });
  };
  await page.goto(origin, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  const chrome = await page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    const selected = document.querySelector('.nav-item[aria-current="page"]');
    const primary = document.querySelector('.top-import');
    return {
      canvas: root.backgroundColor,
      accent: root.getPropertyValue('--accent').trim(),
      themeColor: document.querySelector('meta[name="theme-color"]').content,
      navigation: getComputedStyle(selected.querySelector('.nav-highlight')).backgroundColor,
      primary: getComputedStyle(primary).backgroundColor,
      primaryText: getComputedStyle(primary).color,
    };
  });
  assert.deepEqual(chrome, {
    canvas: 'rgb(10, 16, 32)',
    accent: '#83b5ff',
    themeColor: '#0a1020',
    navigation: 'rgb(33, 54, 86)',
    primary: 'rgb(131, 181, 255)',
    primaryText: 'rgb(16, 30, 53)',
  });
  await page.waitForFunction(
    () => document.querySelector('.board-factory-cad-canvas')?.dataset.mode === 'pcb',
  );
  await page.waitForFunction(
    () => document.querySelector('.board-factory-cad-canvas')?.dataset.renderer,
  );
  const renderer = await page
    .locator('.board-factory-cad-canvas')
    .first()
    .getAttribute('data-renderer');
  await shot('workbench');
  await page.keyboard.press('Tab');
  const skipFocus = await page.getByRole('link', { name: 'Skip to workspace' }).evaluate((link) => {
    const style = getComputedStyle(link);
    return {
      visible: link.matches(':focus-visible'),
      width: style.outlineWidth,
      style: style.outlineStyle,
      color: style.outlineColor,
    };
  });
  assert(
    skipFocus.visible && skipFocus.style === 'solid' && Number.parseFloat(skipFocus.width) >= 2,
  );
  assert([chrome.primary, 'rgb(170, 205, 255)'].includes(skipFocus.color));
  assert.equal(await page.locator('iframe').count(), 0);
  assert.equal(await page.getByRole('link', { name: /Arduino/ }).count(), 0);
  await text('button', 'Exploded').click();
  await page.waitForFunction(
    () => Number(document.querySelector('.board-factory-cad-canvas').dataset.explosion) > 0.95,
  );
  await text('button', 'Assembled').click();
  await page.getByLabel('Assembly to inspect').selectOption('controller');
  await page.getByLabel('Selected component').selectOption('U1');
  await text('button', 'Pins').click();
  await page.getByLabel('Trace a net').selectOption('3V3');
  await page.waitForFunction(
    () => Number(document.querySelector('.board-factory-cad-canvas').dataset.traceFeatures) > 0,
  );
  await text('button', 'Placement').click();
  await page.locator('.wb-placement select').selectOption('90');
  await page
    .getByRole('button', { name: /^Apply/ })
    .first()
    .click();
  await page.waitForFunction(
    () =>
      JSON.parse(localStorage.getItem('board-factory.studio.en.v2')).projects[0].daqParts.U1
        ?.rotation === 90,
  );
  await text('button', 'Undo').click();
  await page.waitForFunction(
    () => !JSON.parse(localStorage.getItem('board-factory.studio.en.v2')).projects[0].daqParts.U1,
  );
  await go('Circuit lab');
  await text('button', 'Edit signal circuit').click();
  await page.getByRole('heading', { name: 'Circuit editor' }).waitFor();
  await page.getByLabel('Search components').fill('diode');
  assert((await page.locator('.ce-family button').count()) >= 1);
  await page.getByLabel('Search components').fill('');
  await shot('circuit-editor');
  await text('button', 'PCB layout').click();
  await text('button', 'Analysis').click();
  await page.locator('.ce-bode').waitFor();
  const startFrequency = page.getByLabel('Start frequency · Hz');
  const initialFrequency = Number(await startFrequency.inputValue());
  const waitForFrequency = (expected) =>
    page.waitForFunction(
      (value) =>
        JSON.parse(localStorage.getItem('board-factory.studio.en.v2')).projects[0].circuit
          .startHz === value &&
        document.querySelector('input[aria-label="Start frequency · Hz"]').value === String(value),
      expected,
    );
  await startFrequency.fill(String(initialFrequency * 2));
  await startFrequency.press('Tab');
  await waitForFrequency(initialFrequency * 2);
  await text('button', 'Undo change').click();
  await waitForFrequency(initialFrequency);
  assert(await text('button', 'Undo change').isDisabled());
  await text('button', 'Redo change').click();
  await waitForFrequency(initialFrequency * 2);
  await text('button', 'Undo change').click();
  await waitForFrequency(initialFrequency);
  await go('Simulation');
  await text('button', 'Thermal budget').click();
  await page.getByLabel('Conversion efficiency (%)').fill('92');
  await page.getByLabel('Conversion efficiency (%)').press('Enter');
  await page.waitForFunction(
    () =>
      JSON.parse(localStorage.getItem('board-factory.studio.en.v2')).projects[0].study
        .efficiencyPct === 92,
  );
  await text('button', 'Tolerances').click();
  const csvWait = page.waitForEvent('download');
  await text('button', 'Export trials').click();
  assert.equal((await csvWait).suggestedFilename(), 'component-tolerance.csv');
  await go('Fabrication');
  await text('button', 'Edit signal-board copper').click();
  await page.getByLabel('Trace width (mm)').fill('0.31');
  await text('button', 'Apply trace').click();
  await page.waitForFunction(
    () =>
      Object.keys(
        JSON.parse(localStorage.getItem('board-factory.studio.en.v2')).projects[0].circuit
          .traceEdits || {},
      ).length === 1,
  );
  await page.keyboard.press('Escape');
  await go('Design intelligence');
  await text('button', 'Feedback model').click();
  await text('button', 'Synthetic example').click();
  await text('button', 'Train and validate').click();
  await page.getByRole('heading', { name: 'Held-out prototype performance' }).waitFor();
  await shot('design-intelligence');
  await text('button', 'Board analysis').click();
  await text('button', 'NEO verification').click();
  await text('button', 'Project library').click();
  await page.getByRole('button', { name: /Three-key infrared TV remote/ }).click();
  await page
    .getByRole('heading', { name: /Three-key infrared TV remote/ })
    .first()
    .waitFor();
  await go('Simulation');
  await text('button', 'Volume up').click();
  await page.getByLabel('Receiver address (0–255)').fill('2');
  await page.getByLabel('Receiver address (0–255)').press('Tab');
  assert(
    (await page.locator('.kv code').first().innerText())
      .replace(/\s+/g, ' ')
      .startsWith('02 FD 11'),
  );
  await page.reload();
  await page.getByRole('heading', { name: 'Infrared test bench' }).waitFor();
  assert.equal(await page.getByLabel('Receiver address (0–255)').inputValue(), '2');
  const mobile = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 1,
      isMobile: true,
      hasTouch: true,
      reducedMotion: 'reduce',
    }),
    m = await mobile.newPage();
  m.on('pageerror', (e) => errors.push('mobile: ' + e.message));
  const sizes = [
    [390, 844],
    [768, 950],
  ];
  for (const [width, height] of sizes) {
    await m.setViewportSize({ width, height });
    for (const route of [
      '/',
      '/circuit-lab/',
      '/simulation/',
      '/mechanics/',
      '/fabrication/',
      '/build-guide/',
      '/design-intelligence/',
    ]) {
      await m.goto(origin + route, { waitUntil: 'networkidle' });
      await m.locator('main#content h1').first().waitFor();
      const dimensions = await m.evaluate(() => ({
        available: document.documentElement.clientWidth,
        actual: document.documentElement.scrollWidth,
        mode: getComputedStyle(document.documentElement).colorScheme,
        canvas: getComputedStyle(document.documentElement).backgroundColor,
      }));
      assert(
        dimensions.actual <= dimensions.available + 2,
        route + ' overflowed at ' + width + ' px: ' + JSON.stringify(dimensions),
      );
      assert.equal(dimensions.mode, 'dark');
      assert.equal(dimensions.canvas, chrome.canvas);
      if (images && width === 390 && route === '/')
        await m.screenshot({ path: resolve(images, 'mobile-workbench.png') });
    }
  }
  await m.getByRole('button', { name: 'Open navigation' }).click();
  await m.getByRole('link', { name: 'Circuit lab', exact: true }).click();
  await m.getByRole('button', { name: 'Edit signal circuit', exact: true }).click();
  await m.getByRole('heading', { name: 'Circuit editor' }).waitFor();
  const retired = await fetch(origin + '/arduino-lab/');
  assert.equal(retired.status, 404);
  assert.deepEqual(errors, []);
  console.log(
    'Browser checks passed. Renderer: ' +
      renderer +
      '. Navy theme, Workbench, trace editing, circuit, thermal, training, remote, downloads, persistence and 14 responsive route checks.',
  );
} finally {
  await browser?.close();
  server.kill();
}
