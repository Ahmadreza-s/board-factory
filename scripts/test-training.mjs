import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
const server = spawn(process.execPath, ['scripts/serve.mjs'], {
  env: { ...process.env, PORT: '0' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
const [line] = await once(server.stdout, 'data');
const url = line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0];
const b = await chromium.launch({
  headless: true,
  ...(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : { channel: 'chrome' }),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
try {
  const page = await b.newPage({ viewport: { width: 1380, height: 980 } });
  page.setDefaultTimeout(35000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(url + '/design-intelligence/', {
    waitUntil: 'domcontentloaded',
    timeout: 120000,
  });
  await page.getByRole('button', { name: 'NEO verification', exact: true }).click();
  const stage = page.locator('.lr-detail').filter({ hasText: 'Define each PV channel separately' });
  await stage.locator('summary').click();
  await stage.getByLabel('Report ID or file reference').fill('E2E-QA-REPORT');
  await stage.getByLabel('Reviewer').fill('QA fixture');
  await stage.getByLabel('Review state').selectOption('Reviewed');
  assert.equal(await stage.locator('em').innerText(), 'Reviewed');
  await page.getByRole('button', { name: 'Project library', exact: true }).click();
  await page.getByRole('button', { name: /1 kHz sensor input filter/ }).click();
  await page.getByRole('link', { name: 'Design intelligence' }).click();
  await page.getByLabel('Prediction target').selectOption('cutoff');
  let csv = 'unit_id,revision,nominal,measured,condition,ambient_c,instrument\n';
  for (let i = 0; i < 32; i++) {
    const n = [700, 900, 1100, 1300][i % 4],
      t = 22 + (i % 6),
      c = (0.8 + (i % 4) * 0.1).toFixed(1);
    csv +=
      'U' +
      Math.ceil((i + 1) / 4) +
      ',A,' +
      n +
      ',' +
      (n * 1.045 + 0.4 * (t - 24)) +
      ',' +
      c +
      ',' +
      t +
      ',E2E fixture meter ' +
      i +
      '\n';
  }
  await page
    .locator('.learning-lab input[type=file]')
    .setInputFiles({ name: 'test.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await page.getByText('32 readings · 8 distinct units or lots', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Train and validate', exact: true }).click();
  await page.getByRole('heading', { name: 'Held-out prototype performance' }).waitFor();
  await page
    .getByText('The correction reduced mean absolute error on these held-out units.')
    .waitFor();
  await page.getByLabel('Requested cutoff (Hz)').fill('924');
  const confirmation = page.getByRole('checkbox', { name: /equivalent source impedance/ });
  await confirmation.check();
  const revision = page
    .locator('.lr-card')
    .filter({ has: page.getByRole('heading', { name: 'Apply a calibrated component revision' }) });
  const preview = await revision.innerText();
  assert.match(preview, /16 → 18 nF/);
  await page.getByRole('button', { name: 'Apply to circuit', exact: true }).click();
  await page.waitForFunction(() => {
    const d = JSON.parse(localStorage.getItem('board-factory.studio.en.v2'));
    return (
      d.projects.find((p) => p.id === d.active)?.circuit.parts.find((x) => x.id === 'C1')?.value ===
      18e-9
    );
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByLabel('Prediction target').selectOption('cutoff');
  await page.getByRole('heading', { name: 'Held-out prototype performance' }).waitFor();
  assert.match(await page.getByLabel('Nominal model (Hz)').inputValue(), /^884/);
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export weights', exact: true }).click(),
  ]);
  assert.equal(file.suggestedFilename(), 'feedback-weights-cutoff.json');
  await page.setViewportSize({ width: 390, height: 820 });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  assert.deepEqual(errors, []);
  console.log(
    'Browser passed: NEO report evidence and review; catalog navigation; 32-row CSV import; retraining and eight held-out rows; capacitor 16 → 18 nF; updated saved nominal 884 Hz after reload; weight download; mobile width without horizontal overflow.',
  );
} finally {
  await b.close();
  server.kill();
}
