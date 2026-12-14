import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve, sep } from 'node:path';
import { chromium } from 'playwright-core';

const [site, credentials] = process.argv.slice(2);
const [, username, password] = /^Username: (\S+)\r?\nPassword: (\S+)/.exec(
  await readFile(credentials, 'utf8'),
);
const base = '/board-factory-preview/';
let server;
let browser;
try {
  let url = site;
  if (!site.startsWith('https://')) {
    const root = resolve(site);
    server = createServer(async (request, response) => {
      const { pathname } = new URL(request.url, 'http://localhost');
      const path = resolve(root, pathname.slice(base.length) || 'index.html');
      assert(path.startsWith(root + sep));
      try {
        const type = path.endsWith('.html')
          ? 'text/html'
          : path.endsWith('.js')
            ? 'text/javascript'
            : 'application/octet-stream';
        const body = await readFile(path);
        response.writeHead(200, { 'Content-Type': type }).end(body);
      } catch {
        response
          .writeHead(404, { 'Content-Type': 'text/html' })
          .end(await readFile(resolve(root, '404.html')));
      }
    }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    url = 'http://127.0.0.1:' + server.address().port + base;
  }
  const anonymous = await fetch(url + 'simulation/');
  assert.equal(anonymous.status, 404);
  assert.match(await anonymous.text(), /Sign in to open the engineering workbench/);
  const rawAsset = await fetch(url + 'assets/mark.svg');
  assert.equal(rawAsset.status, 404);
  assert.doesNotMatch(await rawAsset.text(), /<svg/);

  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const page = await context.newPage();
  const requests = [];
  context.on('request', (request) => requests.push(request.url()));
  await page.goto(url + 'simulation/');
  const enter = page.getByRole('button', { name: 'Open workbench' });
  const login = async (name, value) => {
    await page.getByLabel('Username').fill(name);
    await page.getByLabel('Password').fill(value);
    await enter.click();
  };
  await login('another-user', password);
  await page.getByRole('alert').getByText('Check your username and password.').waitFor();
  await login(username, 'incorrect-password');
  await page.getByRole('alert').getByText('Check your username and password.').waitFor();
  await login(username, password);
  await page.getByRole('heading', { name: 'PIR mirror controller simulation' }).waitFor();
  await page.getByRole('button', { name: 'Run PIR simulation' }).click();
  assert.equal(page.url(), url + 'simulation/');
  const asset = await page.evaluate(async () => {
    const response = await fetch('../assets/mark.svg');
    return { type: response.headers.get('content-type'), text: await response.text() };
  });
  assert.match(asset.type, /image\/svg\+xml/);
  assert.match(asset.text, /<svg/);
  await page.getByRole('link', { name: 'Workbench', exact: true }).click();
  await page.getByRole('heading', { name: 'Microinverter workbench' }).waitFor();
  await page.getByRole('link', { name: 'Fabrication', exact: true }).click();
  if (process.env.BOARD_FACTORY_TEST_CUSTOMER_OUTPUTS === '1') {
    const downloads = page.getByRole('region', { name: 'Customer downloads' });
    await downloads.waitFor();
    for (const [label, filename, member] of [
      ['Download KiCad project', 'kicad.zip', 'electronics/sensor-control.kicad_pro'],
      ['Download MATLAB / Simulink', 'simulation.zip', 'build_pir_input_model.m'],
      ['Download Altium handoff', 'altium-handoff.zip', 'altium-import-project.zip'],
      ['Download FreeCAD and BOM', 'freecad-bom.zip', 'mechanical/enclosure.FCStd'],
      [
        'Download test and debug evidence',
        'test-debug.zip',
        'analog-chain/cortex-m0-emulation.json',
      ],
    ]) {
      const pending = page.waitForEvent('download');
      await downloads.getByRole('button', { name: label, exact: true }).click();
      const file = await pending;
      assert.equal(file.suggestedFilename(), filename);
      const content = await readFile(await file.path());
      assert(content.includes(Buffer.from(member)), filename);
    }
    if (process.env.BOARD_FACTORY_CUSTOMER_SCREENSHOT)
      await downloads.screenshot({ path: process.env.BOARD_FACTORY_CUSTOMER_SCREENSHOT });
  }
  const prompt = page.getByLabel('Board requirements');
  await page.getByRole('button', { name: 'Check requirements', exact: true }).click();
  await page.getByText('Requirements ready for supported synthesis', { exact: true }).waitFor({
    timeout: 90000,
  });
  const downloadWait = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download draft model' }).click();
  const draft = JSON.parse(await readFile(await (await downloadWait).path(), 'utf8'));
  assert.equal(draft.firmware.part_number, 'STM32F030K6T6TR');
  assert.deepEqual(draft.geometry.copper_layers, ['F.Cu', 'B.Cu']);
  await prompt.fill('STM32 board with 5 V supply and nominal filter cutoff 160 Hz');
  await page.getByRole('button', { name: 'Check requirements', exact: true }).click();
  await page.getByText('Resolve these requirements before generation', { exact: true }).waitFor();
  await page.getByLabel('Minimum sensor voltage (V)').fill('0');
  await page.getByLabel('Maximum sensor voltage (V)').fill('3');
  await page.getByRole('button', { name: 'Recheck with answers' }).click();
  await page.getByText('Requirements ready for supported synthesis', { exact: true }).waitFor();
  await prompt.fill(
    'یک برد STM32F030K6 با تغذیه ۵ ولت، ۲ ورودی آنالوگ از ۰ تا ۳٫۰ ولت، فیلتر با فرکانس قطع ۱۶۰۰ هرتز، I2C با فرکانس ۱۰۰ کیلوهرتز و UART ۱۱۵۲۰۰ baud. ابعاد ۹۰ x ۶۵ میلی‌متر.',
  );
  await page.getByRole('button', { name: 'Check requirements', exact: true }).click();
  await page.getByText('Requirements ready for supported synthesis', { exact: true }).waitFor();
  assert(!requests.some((request) => request.includes('/api/engineering/intake')));
  await page.setViewportSize({ width: 580, height: 900 });
  await page.getByRole('button', { name: 'Edit signal-board copper' }).click();
  const toolbar = page.locator('.cu-toolbar');
  const sizes = await toolbar.evaluate((element) => {
    const label = element.querySelector('.cu-title');
    const title = label.getBoundingClientRect();
    const icon = element.querySelector('svg').getBoundingClientRect();
    const text = document.createRange();
    text.selectNode(label.lastChild);
    return {
      width: title.width,
      height: title.height,
      iconWidth: icon.width,
      lines: text.getClientRects().length,
    };
  });
  assert(
    sizes.lines === 1 && sizes.height < 30 && Math.abs(sizes.iconWidth - 16) < 0.6,
    `Copper toolbar layout at 580px: ${JSON.stringify(sizes)}`,
  );
  const back = toolbar.getByRole('button', { name: 'Back copper' });
  await back.click();
  assert.equal(await back.getAttribute('aria-pressed'), 'true');
  await toolbar.getByRole('button', { name: 'Front copper' }).click();
  if (process.env.BOARD_FACTORY_FABRICATION_SCREENSHOT)
    await page.locator('.cu-viewport').screenshot({
      path: process.env.BOARD_FACTORY_FABRICATION_SCREENSHOT,
    });
  const other = await context.newPage();
  await other.goto(url);
  await other.getByRole('button', { name: 'Open workbench' }).waitFor();
  assert(requests.every((request) => !request.includes(password)));
  console.log(
    'Protected Pages passed: anonymous paths, credentials, navigation, English/Persian browser intake, draft export, responsive copper editor and isolated tab.',
  );
} finally {
  await browser?.close();
  server?.close();
}
