/* global axe -- Injected into the browser page by axe-core. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';

const require = createRequire(import.meta.url);
const server = process.env.BOARD_FACTORY_STUDY_URL
  ? null
  : spawn(process.execPath, ['scripts/serve.mjs'], {
      env: { ...process.env, PORT: '0' },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
let browser;
try {
  const origin =
    process.env.BOARD_FACTORY_STUDY_URL ||
    (
      await Promise.race([
        once(server.stdout, 'data'),
        once(server, 'exit').then(() => {
          throw Error('Build the app before testing.');
        }),
      ])
    )[0]
      .toString()
      .match(/http:\/\/127\.0\.0\.1:\d+/)[0] + '/';
  browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROME_BIN
      ? { executablePath: process.env.CHROME_BIN }
      : { channel: 'chrome' }),
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const page = await browser.newPage({
    viewport: { width: 1480, height: 1000 },
    reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(15000);
  page.setDefaultNavigationTimeout(60000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('response', (r) => {
    if (r.url().startsWith(origin) && r.status() >= 400) errors.push(r.status() + ' ' + r.url());
  });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const board = () => page.getByLabel('Board to study');
  const svg = () => page.locator('.bs-viewport svg');
  const screenshot = async (name) => {
    if (process.env.BOARD_FACTORY_SCREENSHOTS) {
      await mkdir(process.env.BOARD_FACTORY_SCREENSHOTS, { recursive: true });
      await page.screenshot({
        path: resolve(process.env.BOARD_FACTORY_SCREENSHOTS, name + '.png'),
        fullPage: true,
      });
    }
  };
  const audit = async () => {
    await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
    const violations = await page.evaluate(async () =>
      (
        await axe.run(document, {
          runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
        })
      ).violations.map((v) => ({
        id: v.id,
        impact: v.impact,
        targets: v.nodes.map((n) => n.target),
      })),
    );
    assert.deepEqual(violations, []);
  };
  const json = async () => {
    const wait = page.waitForEvent('download');
    await button('Connection JSON').click();
    return JSON.parse(await readFile(await (await wait).path(), 'utf8'));
  };
  await page.goto(origin + 'circuit-lab/', { waitUntil: 'networkidle' });
  await board().waitFor();
  assert.equal(await board().inputValue(), 'controller');
  assert.equal(await svg().locator('[data-part]').count(), 13);
  assert.equal(await svg().locator('[data-pin]').count(), 44);
  await page
    .locator('.bs-component-list button')
    .filter({ has: page.locator('code', { hasText: /^U1$/ }) })
    .click();
  assert.equal(await page.locator('.bs-pin-list > div').count(), 14);
  assert.equal(await page.locator('.bs-pin-list small').filter({ hasText: 'NC' }).count(), 6);
  await page.getByLabel('Trace schematic net').selectOption('ADC1');
  const doc = await json();
  assert.deepEqual(
    doc.nets
      .find((n) => n.name === 'ADC1')
      .endpoints.map((p) => p.ref + '.' + p.pin)
      .sort(),
    ['C1.1', 'R1.2', 'U1.2'],
  );
  assert.equal(await page.locator('.bs-net-detail button').count(), 3);
  await button('Microcontroller & acquisition 1').click();
  assert.equal(await svg().locator('[aria-hidden="true"] [tabindex="0"]').count(), 0);
  await audit();
  const waitSvg = page.waitForEvent('download');
  await button('Download full SVG').click();
  const full = await readFile(await (await waitSvg).path(), 'utf8');
  const exported = await page.evaluate((text) => {
    const dom = new DOMParser().parseFromString(text, 'image/svg+xml');
    return {
      errors: dom.querySelectorAll('parsererror').length,
      parts: dom.querySelectorAll('[data-part]').length,
      viewBox: dom.documentElement.getAttribute('viewBox'),
    };
  }, full);
  assert.equal(exported.errors, 0);
  assert.equal(exported.parts, 13);
  assert.match(exported.viewBox, /^0 0 860 /);
  await screenshot('controller-study');
  await button('All sections 13').click();
  const viewport = page.locator('.bs-viewport');
  const bounds = await viewport.boundingBox();
  await page.mouse.move(bounds.x + 200, bounds.y + 250);
  await page.mouse.down();
  await page.mouse.move(bounds.x + 100, bounds.y + 100, { steps: 10 });
  await page.mouse.up();
  assert((await viewport.evaluate((el) => el.scrollTop)) > 50);
  assert.equal(await page.getByLabel('Schematic zoom').innerText(), '100%');
  await button('Zoom schematic in').click();
  assert.equal(await page.getByLabel('Schematic zoom').innerText(), '115%');
  await board().selectOption('signal');
  assert.equal(await svg().locator('[data-part]').count(), 4);
  await button('Edit signal circuit').click();
  await page.locator('.ce-symbol[aria-label^="R1 " ]').click();
  await page.getByLabel('Component value', { exact: true }).fill('2200');
  await page.getByLabel('Component value', { exact: true }).press('Tab');
  await button('Study board schematics').click();
  assert.equal(await board().inputValue(), 'signal');
  assert.match((await json()).parts.find((p) => p.ref === 'R1').value, /2.2/);
  await board().selectOption('system');
  const concept = await json();
  assert(concept.parts.length > 40);
  assert.equal(concept.nets.length, 0);
  assert(concept.parts.every((p) => !p.pins.length));
  assert.match(await page.locator('.bs-provenance').innerText(), /netlist unavailable/);
  await screenshot('neo-functional-study');
  await button('Project library').click();
  await page.getByRole('button', { name: /Three-key infrared TV remote/ }).click();
  await page.getByRole('link', { name: 'Circuit lab', exact: true }).click();
  await board().selectOption('harness');
  const harness = await json();
  assert.equal(harness.basis, 'external');
  assert.deepEqual(harness.nets.find((n) => n.name === 'IR_ANODE').endpoints, [
    { ref: 'EXT.R_IR', pin: '2' },
    { ref: 'EXT.D_IR', pin: 'A' },
  ]);
  await screenshot('remote-wiring');
  await audit();
  for (const width of [390, 768]) {
    await page.setViewportSize({ width, height: 950 });
    for (const choice of ['controller', 'signal', 'harness']) {
      await board().selectOption(choice);
      const size = await page.evaluate(() => ({
        actual: document.documentElement.scrollWidth,
        available: document.documentElement.clientWidth,
      }));
      assert(size.actual <= size.available + 2, JSON.stringify({ width, choice, ...size }));
    }
    if (width === 390) await screenshot('mobile-study');
  }
  await page.setViewportSize({ width: 1480, height: 1000 });
  await button('Edit signal circuit').click();
  await page.locator('.ce-symbol[aria-label^="V1 "]').click();
  await page.getByLabel('Component value', { exact: true }).fill('5');
  await page.getByLabel('Component value', { exact: true }).press('Tab');
  await button('Study board schematics').click();
  await board().selectOption('harness');
  assert.equal(await svg().locator('[data-part]').count(), 0);
  assert(await button('Download full SVG').isDisabled());
  await page.getByRole('status').filter({ hasText: 'Wiring profile needs review' }).waitFor();
  assert.equal((await json()).basis, 'unavailable');
  await button('Project library').click();
  await page.getByRole('button', { name: /1 kHz sensor input filter/ }).click();
  await page.getByRole('link', { name: 'Circuit lab', exact: true }).click();
  assert.deepEqual(
    await board()
      .locator('option')
      .evaluateAll((options) => options.map((o) => o.value)),
    ['signal'],
  );
  await button('Inspect in 3D').click();
  await page.waitForFunction(
    () => document.querySelector('.board-factory-cad-canvas')?.dataset.mode === 'circuit',
  );
  assert.deepEqual(errors, []);
  console.log(
    'Board study browser checks passed: physical pins, net tracing, section focus, full exports, pan/zoom, edit synchronization, concept boundaries, remote wiring, accessibility and responsive layouts.',
  );
} finally {
  await browser?.close();
  server?.kill();
}
