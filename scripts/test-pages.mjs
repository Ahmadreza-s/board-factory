import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = new URL(
  process.env.BOARD_FACTORY_PAGES_URL || 'https://ahmadreza-s.github.io/board-factory/',
);
const browser = await chromium.launch({
  ...(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : { channel: 'chrome' }),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const problems = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (
      url.origin === root.origin &&
      url.protocol.startsWith('http') &&
      !url.pathname.startsWith(root.pathname)
    )
      problems.push('Request outside project: ' + url.pathname);
  });
  page.on('response', (response) => {
    if (response.url().startsWith(root.href) && response.status() >= 400)
      problems.push(`${response.status()} ${response.url()}`);
  });
  for (const path of [
    '',
    'circuit-lab/',
    'simulation/',
    'mechanics/',
    'design-intelligence/',
    'build-guide/',
    'fabrication/',
  ]) {
    const url = new URL(path, root);
    const response = await page.goto(url.href);
    assert.equal(response.status(), 200, path);
    assert.match(await page.title(), /Board Factory/);
    await page.getByRole('link', { name: 'Board Factory', exact: true }).waitFor();
    await page.locator('#content h1').first().waitFor();
    assert.equal(
      await page.locator('nav [aria-current="page"]').getAttribute('href'),
      url.pathname,
    );
  }
  const archive = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export project bundle' }).click();
  assert.match((await archive).suggestedFilename(), /\.zip$/i);
  await page.getByRole('link', { name: 'Workbench', exact: true }).click();
  await page.waitForFunction(
    () => document.querySelector('.board-factory-cad-canvas')?.dataset.renderer === 'webgl',
  );
  const canvas = page.locator('.board-factory-cad-canvas').first();
  const scale = Number(await canvas.getAttribute('data-scale'));
  const azimuth = Number(await canvas.getAttribute('data-azimuth'));
  const rect = await canvas.boundingBox(),
    x = rect.x + rect.width / 2,
    y = rect.y + rect.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 65, y + 18, { steps: 6 });
  await page.mouse.up();
  await page.waitForFunction(
    () => document.querySelector('.board-factory-cad-canvas').dataset.moving === 'false',
  );
  assert.notEqual(Number(await canvas.getAttribute('data-azimuth')), azimuth);
  assert.equal(
    Number(await canvas.getAttribute('data-scale')),
    scale,
    'Live dragging preserves world scale',
  );
  await page.mouse.wheel(0, -60);
  await page.waitForFunction(
    (scale) => Number(document.querySelector('.board-factory-cad-canvas').dataset.scale) > scale,
    scale,
  );
  await page.getByRole('button', { name: 'Fit model', exact: true }).click();
  await page.waitForFunction(
    () => document.querySelector('.board-factory-cad-canvas').dataset.moving === 'false',
  );
  assert.match(await page.locator('.brand img').getAttribute('src'), /v=board-factory/);
  assert.match(await page.locator('link[rel="icon"]').getAttribute('href'), /v=board-factory/);
  await page.getByRole('button', { name: 'Exploded', exact: true }).click();
  await page.waitForFunction(
    () => Number(document.querySelector('.board-factory-cad-canvas')?.dataset.explosion) === 1,
  );
  await page.goBack();
  await page.getByRole('heading', { name: 'Fabrication outputs' }).waitFor();
  await page.getByRole('button', { name: 'Import catalog', exact: true }).click();
  await page
    .getByLabel('Catalog file')
    .setInputFiles(fileURLToPath(new URL('../public/assets/neo-catalog.pdf', import.meta.url)));
  await page.getByRole('button', { name: 'Analyze catalog', exact: true }).click();
  await page.getByRole('heading', { name: 'Review extracted design' }).waitFor();
  assert((await page.getByRole('dialog').locator('tbody tr').count()) > 0);
  for (const path of [
    'assets/mark.svg',
    'assets/neo-catalog.pdf',
    'analysis-skills/catalog-provenance/SKILL.md',
    'downloads/NEO-2500-engineering.zip',
    'downloads/TV-remote-engineering.zip',
    'downloads/Assembly-motion.mp4',
  ]) {
    const response = await page.request.get(new URL(path, root).href);
    assert.equal(response.status(), 200, path);
    assert(!/text\/html/i.test(response.headers()['content-type'] || ''), path);
    const body = await response.body();
    assert(body.length > 100, path);
    if (path.endsWith('.zip')) assert.equal(body.subarray(0, 2).toString(), 'PK');
  }
  assert.deepEqual(problems, []);
  console.log(
    'Verified seven direct routes, client navigation and browser history, fixed-scale WebGL drag, independent wheel zoom, new logo/favicon, explosion, real PDF import, live fabrication export and six static downloads at ' +
      root.href,
  );
} finally {
  await browser.close();
}
