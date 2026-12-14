import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { chromium } from 'playwright-core';

const data =
  process.env.BOARD_FACTORY_ENGINEERING_TEST_DATA ||
  resolve('dist/engineering/ui-tests', randomUUID());
await mkdir(data, { recursive: true });
const socket = createServer().listen(0, '127.0.0.1');
await once(socket, 'listening');
const apiPort = socket.address().port;
await new Promise((done) => socket.close(done));
const service = spawn(
  resolve('.venv-engineering/bin/python'),
  [
    '-m',
    'uvicorn',
    'board_engineering.api:create_app',
    '--factory',
    '--host',
    '127.0.0.1',
    '--port',
    String(apiPort),
  ],
  {
    env: {
      ...process.env,
      PYTHONPATH: resolve('services/engineering'),
      BOARD_FACTORY_ENGINEERING_DATA: data,
      BOARD_FACTORY_MOUSER_API_KEY: '',
      LANGSMITH_TRACING: 'false',
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  },
);
let serviceErrors = '';
service.stderr.on('data', (chunk) => {
  serviceErrors += chunk;
});
const server = spawn(process.execPath, ['scripts/serve.mjs'], {
  env: { ...process.env, PORT: '0', BOARD_FACTORY_ENGINEERING_URL: `http://127.0.0.1:${apiPort}` },
  stdio: ['ignore', 'pipe', 'inherit'],
});
let browser;
try {
  const [line] = await once(server.stdout, 'data');
  const origin = line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      ready = (await fetch(`http://127.0.0.1:${apiPort}/health`)).ok;
    } catch {
      /* Wait for the owned API. */
    }
    if (ready) break;
    if (service.exitCode !== null) throw Error(serviceErrors);
    await new Promise((done) => setTimeout(done, 100));
  }
  assert(ready, serviceErrors);
  browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROME_BIN
      ? { executablePath: process.env.CHROME_BIN }
      : { channel: 'chrome' }),
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1100 },
    reducedMotion: 'reduce',
  });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(origin + '/fabrication/');
  await page.getByRole('heading', { name: 'Engineering execution' }).waitFor();
  const runButton = page.getByRole('button', { name: 'Review STM32 reference', exact: true });
  await runButton.waitFor();
  await page.waitForFunction(() => !document.querySelector('.er-heading button').disabled);
  const history = await (await fetch(origin + '/api/engineering/runs')).json();
  const successful = history.find((run) => run.status === 'succeeded' && run.review);
  const images = process.env.BOARD_FACTORY_SCREENSHOTS;
  if (images) await mkdir(images, { recursive: true });
  if (successful) {
    await page.getByLabel('Engineering run history').selectOption(successful.id);
    await page.getByText('Engineering checks passed', { exact: true }).waitFor();
    assert.equal(
      await page.locator('.er-stages li[data-state="complete"]').count(),
      successful.skill_id === 'stm32-sensor-control' && 'mechanics' in successful.result.stages
        ? 8
        : 7,
    );
    const artifact = successful.artifacts.find((item) => item.path.endsWith('/review.zip'));
    const packageLink = page.getByRole('link', {
      name:
        successful.skill_id === 'stm32-sensor-control'
          ? 'Download design package'
          : 'Download reference package',
    });
    if (artifact.export_locked) {
      const approve = page.getByRole('button', { name: 'Approve this package for export' });
      await approve.waitFor();
      assert(await approve.isDisabled());
      assert.equal(await packageLink.count(), 0);
      await page.getByLabel('Export reviewer').fill('Browser export test');
      await approve.click();
      await page.getByText('Package export approved by Browser export test.').waitFor();
    }
    const downloadWait = page.waitForEvent('download');
    await packageLink.click();
    const download = await downloadWait;
    assert.equal(download.suggestedFilename(), 'review.zip');
    const content = await readFile(await download.path());
    assert.equal(createHash('sha256').update(content).digest('hex'), artifact.sha256);
    if (successful.artifacts.some((file) => file.path.includes('/preview/schematic/'))) {
      await page.getByRole('button', { name: 'Preview schematic', exact: true }).click();
      await page.getByRole('dialog', { name: 'Native schematic preview' }).waitFor();
      await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
    }
    if (successful.skill_id === 'stm32-sensor-control') {
      await page.getByText('Customer deliverables for this run', { exact: true }).click();
      const roleDownload = page.getByRole('link', { name: 'Download Design · KiCad' });
      await roleDownload.waitFor();
      await page.getByRole('link', { name: 'Download Simulate · MATLAB / Simulink' }).waitFor();
      await page.getByRole('link', { name: 'Download Schematic · Altium' }).waitFor();
      await page.getByRole('link', { name: 'Download BOQ / BOM · FreeCAD' }).waitFor();
      await page.getByRole('link', { name: 'Download Test & Debug' }).waitFor();
      const roleWait = page.waitForEvent('download');
      await roleDownload.click();
      const roleFile = await roleWait;
      assert.equal(roleFile.suggestedFilename(), 'board-factory-design.zip');
      assert(
        (await readFile(await roleFile.path())).includes(
          Buffer.from('electronics/sensor-control.kicad_pro'),
        ),
      );
      await page.getByText('Supplier availability and pricing', { exact: true }).click();
      await page.getByRole('button', { name: 'Check with Mouser' }).click();
      await page.getByText(/Set BOARD_FACTORY_MOUSER_API_KEY/).waitFor();
      await page.getByRole('button', { name: 'Preview PCB', exact: true }).click();
      await page
        .getByRole('img', { name: 'Native PCB preview from the checked run artifact' })
        .waitFor();
      await page.waitForFunction(
        () => document.querySelector('.er-native-preview')?.naturalWidth > 0,
      );
      if (images) await page.screenshot({ path: resolve(images, 'native-pcb-preview.png') });
      await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
    }
    if (images)
      await page.screenshot({
        path: resolve(images, 'engineering-success-desktop.png'),
        fullPage: true,
      });
  }
  const prompt = page.getByLabel('Board requirements');
  const initialPrompt = await prompt.inputValue();
  await page.getByText('Source documents', { exact: true }).click();
  await page.getByLabel('Load source documents from JSON').setInputFiles({
    name: 'test-source.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        documents: [
          { id: 'editor-source', title: 'Reviewed attachment', text: 'Pilot board wiring notes.' },
        ],
      }),
    ),
  });
  await page.getByText('Reviewed attachment', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Remove source documents' }).click();
  await page.getByText('Engineering agents', { exact: true }).click();
  await page.getByRole('button', { name: 'Run engineering agents' }).click();
  await page.getByText('Agent plan ready · local · ready', { exact: true }).waitFor();
  await page.getByText('Requirements agent · ready', { exact: true }).waitFor();
  await page.getByText('Hardware agent · planned', { exact: true }).waitFor();
  await page.getByText('Verification agent · planned', { exact: true }).waitFor();
  await prompt.fill('STM32 board with 5 V supply and nominal filter cutoff 160 Hz');
  await page.getByRole('button', { name: 'Check requirements', exact: true }).click();
  await page.getByText('Resolve these requirements before generation', { exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Generate STM32 design' }).count(), 0);
  await page.getByLabel('Minimum sensor voltage (V)').fill('0');
  await page.getByLabel('Maximum sensor voltage (V)').fill('3');
  await page.getByRole('button', { name: 'Recheck with answers', exact: true }).click();
  await page.getByText('Requirements ready for supported synthesis', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Review before generating', exact: true }).click();
  const generate = page.getByRole('button', { name: 'Generate STM32 design', exact: true });
  await generate.waitFor();
  assert(await generate.isDisabled());
  await page.getByLabel('Generation reviewer').fill('Browser review test');
  await page.getByLabel('Approve the technical brief').check();
  await page.getByLabel('Approve the listed parts for this prototype').check();
  assert(await generate.isDisabled());
  await page.getByLabel('Approve the proposed CAD actions').check();
  await generate.click();
  await page
    .locator('.er-status strong')
    .filter({ hasText: /^queued$/ })
    .waitFor();
  const promptRun = await page.getByLabel('Engineering run history').inputValue();
  const acceptedPrompt = await (await fetch(origin + '/api/engineering/runs/' + promptRun)).json();
  assert.equal(acceptedPrompt.skill_id, 'stm32-sensor-control');
  assert.equal(acceptedPrompt.review.reviewer, 'Browser review test');
  await page.getByRole('button', { name: 'Cancel run', exact: true }).click();
  await page
    .locator('.er-status strong')
    .filter({ hasText: /^cancelled$/ })
    .waitFor();
  await prompt.fill(initialPrompt + ' Add USB');
  await page.getByRole('button', { name: 'Check requirements', exact: true }).click();
  await page.getByText('Request outside the supported design family', { exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Generate STM32 design' }).count(), 0);
  await prompt.fill(initialPrompt + ' uart_tx=PA13');
  await page.getByRole('button', { name: 'Check requirements', exact: true }).click();
  await page.getByText('Resolve these requirements before generation', { exact: true }).waitFor();
  await page.getByText(/PA13 is reserved for SWD/).waitFor();
  await prompt.fill(initialPrompt);
  await page.getByRole('button', { name: 'Check requirements', exact: true }).click();
  await page.getByText('Requirements ready for supported synthesis', { exact: true }).waitFor();
  const draftWait = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download draft model' }).click();
  const draft = JSON.parse(await readFile(await (await draftWait).path(), 'utf8'));
  assert.deepEqual(draft.geometry.copper_layers, ['F.Cu', 'B.Cu']);
  assert.equal(draft.firmware.part_number, 'STM32F030K6T6TR');
  await runButton.click();
  const referenceApproval = page.getByRole('button', { name: 'Approve and run STM32 reference' });
  await referenceApproval.waitFor();
  assert(await referenceApproval.isDisabled());
  await page.getByLabel('Reference reviewer').fill('Browser reference operator');
  await referenceApproval.click();
  await page
    .locator('.er-status strong')
    .filter({ hasText: /^queued$/ })
    .waitFor();
  const selected = await page.getByLabel('Engineering run history').inputValue();
  assert(selected);
  await page.reload();
  await page
    .locator('.er-status strong')
    .filter({ hasText: /^queued$/ })
    .waitFor();
  assert.equal(await page.getByLabel('Engineering run history').inputValue(), selected);
  await page.getByRole('button', { name: 'Cancel run', exact: true }).click();
  await page
    .locator('.er-status strong')
    .filter({ hasText: /^cancelled$/ })
    .waitFor();
  await page.getByRole('button', { name: 'Resume in new attempt' }).click();
  await page
    .locator('.er-status strong')
    .filter({ hasText: /^queued$/ })
    .waitFor();
  await page.getByRole('button', { name: 'Cancel run', exact: true }).click();
  await page
    .locator('.er-status strong')
    .filter({ hasText: /^cancelled$/ })
    .waitFor();
  await page.getByText('Execution events and attempt evidence', { exact: true }).click();
  await page.getByText('Cancellation requested', { exact: true }).first().waitFor();
  const axe = await readFile('node_modules/axe-core/axe.min.js', 'utf8');
  await page.evaluate(axe);
  const violations = await page.evaluate(async () => {
    const found = [];
    for (const panel of document.querySelectorAll('.er-panel'))
      found.push(
        ...(
          await window.axe.run(panel, {
            runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
          })
        ).violations,
      );
    return found;
  });
  assert.deepEqual(
    violations.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target) })),
    [],
  );
  for (const width of [390, 768]) {
    await page.setViewportSize({ width, height: 844 });
    const dimensions = await page.evaluate(() => [
      document.documentElement.clientWidth,
      document.documentElement.scrollWidth,
    ]);
    assert(dimensions[1] <= dimensions[0] + 2, `Engineering panel overflow at ${width}px`);
  }
  if (successful) {
    await page.getByLabel('Engineering run history').selectOption(successful.id);
    await page.getByText('Engineering checks passed', { exact: true }).waitFor();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  if (images)
    await page.screenshot({ path: resolve(images, 'engineering-mobile.png'), fullPage: true });

  await page.goto(origin + '/simulation/');
  await page.getByRole('link', { name: 'PIR controller simulation' }).click();
  const pir = page.getByRole('region', { name: 'PIR mirror controller simulation' });
  await pir.getByLabel('PIR scenario', { exact: true }).selectOption('restart');
  await pir.getByRole('status').getByText('Output on for 1100 of 3400 ms.').waitFor();
  await pir.getByText('Edit timing and input states', { exact: true }).click();
  const scenarioInput = pir.getByLabel('PIR scenario JSON');
  const scenario = JSON.parse(await scenarioInput.inputValue());
  await scenarioInput.fill('{}');
  const exportTrace = pir.getByRole('button', { name: 'Export PIR trace' });
  assert(await exportTrace.isDisabled());
  await pir.getByRole('button', { name: 'Run PIR simulation' }).click();
  await pir
    .getByRole('alert')
    .getByText(/Duration must be a whole number/)
    .waitFor();
  scenario.timing.hold_ms = 900;
  await scenarioInput.fill(JSON.stringify(scenario));
  await pir.getByRole('button', { name: 'Run PIR simulation' }).click();
  await pir.getByRole('status').getByText('Output on for 1200 of 3400 ms.').waitFor();
  const traceWait = page.waitForEvent('download');
  await exportTrace.click();
  const traceFile = await traceWait;
  assert.equal(traceFile.suggestedFilename(), 'pir-controller-trace.json');
  const trace = JSON.parse(await readFile(await traceFile.path(), 'utf8'));
  assert.deepEqual(trace.relay_transitions, [
    { at_ms: 0, output: false },
    { at_ms: 750, output: true },
    { at_ms: 1050, output: false },
    { at_ms: 2230, output: true },
    { at_ms: 3130, output: false },
  ]);
  const bounds = await pir.boundingBox();
  assert(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 392);
  await page.getByRole('button', { name: 'Check local simulators' }).click();
  const simulatorInventory = page.getByRole('list', { name: 'Specialty simulator availability' });
  await simulatorInventory.getByText('Simulink', { exact: true }).waitFor();
  await simulatorInventory.getByText('Simscape Electrical', { exact: true }).waitFor();
  await simulatorInventory.getByText('Keysight ADS', { exact: true }).waitFor();
  if (images) await pir.screenshot({ path: resolve(images, 'pir-simulation-mobile.png') });
  assert.deepEqual(errors, []);
  console.log(
    'Engineering UI passed: prompt clarification, unsupported request and pin conflict, generated draft, accepted synthesis, persisted history, cancel/resume, events, accessible panels, 390/768px layout, PIR simulation and trace download' +
      (successful ? ', real success progress and hash-verified artifact download.' : '.'),
  );
} finally {
  await browser?.close();
  server.kill();
  service.kill();
}
