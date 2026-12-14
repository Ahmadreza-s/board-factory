import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { chromium } from 'playwright-core';

const require = createRequire(import.meta.url);
const root = process.cwd();
const scratch = resolve('dist/lab/browser-tests', randomUUID());
const images = process.env.BOARD_FACTORY_SCREENSHOTS;
const supplied = process.env.BOARD_FACTORY_LAB_TEST_DATA;
const nativeOnly = process.argv.includes('--native-only');
assert(!nativeOnly || supplied, '--native-only requires actual native project data');
const example =
  'Design an STM32F030K6 sensor and control board with a regulated 5 V supply, 1 analog input from 0 to 3.0 V, a nominal filter cutoff of 160 Hz, I2C at 100 kHz, UART at 9600 baud, SWD and one logic control output. Board size 80 x 55 mm.';
const oldRoutes = [
  '/workbench/',
  '/fabrication/',
  '/simulation/',
  '/circuit-lab/',
  '/mechanics/',
  '/thermal/',
  '/remote/',
  '/catalog/',
  '/inverter/',
  '/tracker/',
  '/design-intelligence/',
];
const outcomes = [];
await mkdir(scratch, { recursive: true });
if (images) await mkdir(images, { recursive: true });

async function freePort() {
  const socket = createServer();
  await new Promise((done) => socket.listen(0, '127.0.0.1', done));
  const port = socket.address().port;
  await new Promise((done) => socket.close(done));
  return port;
}

async function until(callback, detail, timeout = 20000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await callback();
    if (result) return result;
    await new Promise((done) => setTimeout(done, 100));
  }
  throw Error('Timed out: ' + detail);
}

async function kill(process) {
  if (!process || process.exitCode !== null) return;
  process.kill('SIGTERM');
  await until(() => process.exitCode !== null, 'owned process shutdown', 10000).catch(() => {
    process.kill('SIGKILL');
  });
}

async function session(data, action) {
  const apiPort = await freePort();
  const api = spawn(
    resolve('.venv-engineering/bin/python'),
    [
      '-m',
      'uvicorn',
      'lab_app.api:create_app',
      '--factory',
      '--host',
      '127.0.0.1',
      '--port',
      String(apiPort),
    ],
    {
      cwd: root,
      env: {
        ...process.env,
        PYTHONPATH: [resolve('services/lab'), resolve('services/engineering')].join(':'),
        BOARD_FACTORY_LAB_DATA: data,
        BOARD_FACTORY_LAB_TOKEN: '',
        OPENAI_API_KEY: '',
        BOARD_FACTORY_MOUSER_API_KEY: '',
        LANGSMITH_TRACING: 'false',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  let apiLog = '';
  api.stdout.on('data', (bytes) => (apiLog += bytes));
  api.stderr.on('data', (bytes) => (apiLog += bytes));
  let web;
  let browser;
  let page;
  let webLog = '';
  const sessionName = data.split('/').at(-1);
  try {
    await until(async () => {
      if (api.exitCode !== null) throw Error(apiLog);
      try {
        return (await fetch(`http://127.0.0.1:${apiPort}/health`)).ok;
      } catch {
        return false;
      }
    }, 'new Lab API startup');
    web = spawn(process.execPath, ['scripts/lab/serve.mjs'], {
      cwd: root,
      env: {
        ...process.env,
        PORT: '0',
        BOARD_FACTORY_BIND: '127.0.0.1',
        BOARD_FACTORY_LAB_URL: `http://127.0.0.1:${apiPort}`,
        BOARD_FACTORY_LAB_TOKEN: '',
        BOARD_FACTORY_LAB_LOGIN_USER: '',
        BOARD_FACTORY_LAB_LOGIN_PASSWORD: '',
        BOARD_FACTORY_PUBLIC_ORIGIN: '',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    web.stdout.on('data', (bytes) => (webLog += bytes));
    web.stderr.on('data', (bytes) => (webLog += bytes));
    const origin = await until(() => {
      if (web.exitCode !== null) throw Error(webLog);
      return webLog.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    }, 'new standalone web server startup');
    browser = await chromium.launch({
      headless: true,
      ...(process.env.CHROME_BIN
        ? { executablePath: process.env.CHROME_BIN }
        : { channel: 'chrome' }),
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    });
    page = await browser.newPage({
      viewport: { width: 1440, height: 1040 },
      reducedMotion: 'reduce',
    });
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    const json = async (path) => {
      const response = await fetch(origin + '/api/lab' + path);
      if (!response.ok) throw Error(`${response.status}: ${await response.text()}`);
      return response.json();
    };
    const tab = async (name) => {
      const candidate = page.getByRole('tab', { name, exact: true });
      if (await candidate.count()) await candidate.click();
      else
        await page
          .getByRole('button', { name: new RegExp('^(?:[1-4]\\s*)?' + name + '$') })
          .click();
    };
    await action({ api, page, origin, json, tab, pageErrors });
    assert.deepEqual(pageErrors, []);
  } catch (error) {
    if (page) {
      await page.screenshot({
        path: resolve(scratch, sessionName + '-failure.png'),
        fullPage: true,
      });
      await writeFile(resolve(scratch, sessionName + '-failure.html'), await page.content());
    }
    console.error('Browser acceptance evidence: ' + scratch);
    throw error;
  } finally {
    await writeFile(resolve(scratch, sessionName + '-api.log'), apiLog);
    await writeFile(resolve(scratch, sessionName + '-web.log'), webLog);
    await browser?.close();
    await kill(web);
    await kill(api);
  }
}

function noLegacy(text) {
  assert.doesNotMatch(
    text,
    /workbench|microinverter|Growatt|NEO 2000|ACQ4|Import catalog|Remote bench|Solar tracker|Thermal analysis/i,
  );
}

async function accessibility(page, label) {
  await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
  const issues = await page.evaluate(async () => {
    const result = await window.axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
    });
    return result.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      nodes: v.nodes.map((n) => n.target),
    }));
  });
  assert.deepEqual(issues, [], `${label}: ${JSON.stringify(issues)}`);
}

async function inspectModel(page) {
  const viewport = page.getByRole('region', { name: 'Engineering design viewport', exact: true });
  await viewport.getByRole('tab', { name: 'System model', exact: true }).click();
  const inspector = viewport.getByRole('complementary', { name: 'Component and net inspector' });
  await viewport.getByRole('button', { name: 'Inspect U1', exact: true }).click();
  assert.equal(await inspector.getByLabel('Inspect component', { exact: true }).inputValue(), 'U1');
  await inspector.getByLabel('Inspect component', { exact: true }).selectOption('R1');
  await inspector.getByRole('heading', { name: /^R1 / }).waitFor();
  await viewport.getByRole('button', { name: 'Inspect U1', exact: true }).focus();
  await page.keyboard.press('Enter');
  assert.equal(await inspector.getByLabel('Inspect component', { exact: true }).inputValue(), 'U1');
  const net = inspector.getByLabel('Highlight net');
  const name = await net.locator('option').nth(1).getAttribute('value');
  assert(name, 'The accepted model has no inspectable electrical connection');
  await net.selectOption(name);
  assert(
    await viewport.locator('svg[role="group"] line').count(),
    'Selecting a net draws no connectivity',
  );
  await viewport.getByRole('button', { name: 'Zoom in', exact: true }).click();
  assert.equal(await viewport.getByLabel('Viewport zoom', { exact: true }).innerText(), '125%');
  await viewport.getByRole('button', { name: 'Reset view', exact: true }).click();
  assert.equal(await viewport.getByLabel('Viewport zoom', { exact: true }).innerText(), '100%');
  await viewport.getByRole('button', { name: 'Expand design viewport', exact: true }).click();
  await page.getByRole('dialog', { name: 'Engineering design viewport', exact: true }).waitFor();
  await page.keyboard.press('Escape');
  assert.equal(
    await page.getByRole('dialog', { name: 'Engineering design viewport', exact: true }).count(),
    0,
  );
}

if (!nativeOnly)
  await session(resolve(scratch, 'fresh'), async ({ api, page, origin, json, tab }) => {
    assert.deepEqual(await json('/projects'), []);
    await page.goto(origin + '/');
    await page.getByRole('heading', { name: 'Your projects', exact: true }).waitFor();
    noLegacy(await page.locator('body').innerText());
    for (const path of oldRoutes) {
      const response = await fetch(origin + path);
      assert.equal(response.status, 404, 'Legacy route remains published: ' + path);
    }
    for (const path of [
      '/api/engineering/health',
      '/api/catalog',
      '/api/board-design',
      '/api/telemetry',
    ])
      assert.equal(
        (await fetch(origin + path)).status,
        404,
        'Legacy API remains published: ' + path,
      );
    await accessibility(page, 'empty project dashboard');
    const capabilities = await json('/capabilities');
    await page.getByRole('button', { name: 'Lab capabilities', exact: true }).click();
    const capabilityDialog = page.getByRole('dialog', { name: 'Lab capabilities', exact: true });
    await capabilityDialog.waitFor();
    assert.equal(capabilities.integrations.length, 5);
    for (const integration of capabilities.integrations)
      await capabilityDialog.getByText(integration.label, { exact: true }).waitFor();
    await accessibility(page, 'real tool and integration capabilities');
    await capabilityDialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
    if (images)
      await page.screenshot({ path: resolve(images, 'lab-dashboard.png'), fullPage: true });
    await page.getByRole('button', { name: 'New project', exact: true }).click();
    const title = 'Browser acceptance ' + randomUUID().slice(0, 8);
    await page.getByLabel('Project name', { exact: true }).fill(title);
    await page
      .getByRole('textbox', { name: 'Design brief', exact: true })
      .fill('STM32 board with 5 V supply and nominal filter cutoff 160 Hz');
    await page.getByRole('button', { name: 'Create project', exact: true }).click();
    await page.getByRole('heading', { name: title, exact: true }).waitFor();
    const id = new URL(page.url()).searchParams.get('project');
    assert(id, 'New project is not reflected in its stable URL');
    const project = () => json('/projects/' + id);
    await page.getByRole('button', { name: 'Check requirements', exact: true }).click();
    await until(
      async () => (await project()).assessment?.status === 'needs_clarification',
      'clarification persisted',
    );
    await page.getByLabel('Minimum sensor voltage (V)').fill('0');
    await page.getByLabel('Maximum sensor voltage (V)').fill('3');
    await page.getByRole('button', { name: 'Save brief', exact: true }).click();
    const revised = await until(async () => {
      const value = await project();
      return value.version > 1 ? value : null;
    }, 'explicit answers revision');
    assert.equal(revised.request.answers.adc_min_v, 0);
    assert.equal(revised.request.answers.adc_max_v, 3);
    await page.getByRole('button', { name: 'Check requirements', exact: true }).click();
    await until(async () => (await project()).assessment?.status === 'ready', 'ready assessment');
    await inspectModel(page);
    if (images)
      await page.screenshot({ path: resolve(images, 'lab-design-model.png'), fullPage: true });
    await tab('Agent plan');
    await page.getByRole('button', { name: 'Prepare agent plan', exact: true }).click();
    const planned = await until(async () => (await project()).plan, 'three-role plan');
    assert.equal(planned.agent_plan.agent_reports.length, 3);
    const generate = page.getByRole('button', { name: 'Generate design', exact: true });
    assert(await generate.isDisabled(), 'Generation is available without explicit consent');
    await page.getByLabel('Reviewer name', { exact: true }).fill('Browser generation fixture');
    for (const label of [
      'Approve the technical brief',
      'Approve the listed parts for this prototype',
      'Approve the proposed CAD actions',
    ])
      await page.getByLabel(label, { exact: true }).check();
    await generate.click();
    const queued = await until(
      async () => (await project()).runs.find((r) => r.status === 'queued'),
      'persisted queued run',
    );
    assert.equal(queued.project_version, (await project()).version);
    await tab('Execution');
    await page.getByRole('button', { name: 'Cancel run', exact: true }).click();
    await until(
      async () => (await json('/runs/' + queued.id)).status === 'cancelled',
      'cancelled run',
    );
    await page.getByRole('button', { name: 'Resume run', exact: true }).click();
    await until(
      async () => (await json('/runs/' + queued.id)).status === 'queued',
      'resumed frozen run',
    );
    await page.getByRole('button', { name: 'Cancel run', exact: true }).click();
    await until(
      async () => (await json('/runs/' + queued.id)).status === 'cancelled',
      're-cancelled run',
    );
    await page.reload();
    await page.getByRole('heading', { name: title, exact: true }).waitFor();
    assert.equal(new URL(page.url()).searchParams.get('project'), id);
    const restored = await project();
    assert.equal(restored.request.answers.adc_max_v, 3);
    assert(restored.runs.some((r) => r.id === queued.id && r.status === 'cancelled'));
    await tab('Requirements');
    await page
      .getByRole('textbox', { name: 'Design brief', exact: true })
      .fill(example + ' Add USB.');
    await page.getByRole('button', { name: 'Save brief', exact: true }).click();
    await until(
      async () => (await project()).plan === null,
      'old plan invalidated by edited brief',
    );
    await page.getByRole('button', { name: 'Check requirements', exact: true }).click();
    await until(
      async () => (await project()).assessment?.status === 'unsupported',
      'unsupported request blocked',
    );
    noLegacy(await page.locator('body').innerText());
    await accessibility(page, 'project requirements and unsupported state');
    for (const width of [390, 768]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.waitForTimeout(100);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
      assert.equal(overflow, false, `Horizontal overflow at ${width}px`);
      await accessibility(page, `project requirements at ${width}px`);
      if (images)
        await page.screenshot({
          path: resolve(images, `lab-project-${width}.png`),
          fullPage: true,
        });
    }
    await kill(api);
    await page.getByRole('button', { name: 'Check requirements', exact: true }).click();
    await page.getByRole('alert').first().waitFor();
    outcomes.push({
      name: 'fresh product journey',
      status: 'passed',
      clarification: true,
      version_invalidation: true,
      explicit_generation_review: true,
      cancel_resume: true,
      reload_persistence: true,
      unsupported_block: true,
      offline_error: true,
      responsive_widths: [390, 768],
      accessibility_findings: 0,
      legacy_routes_removed: true,
      graphical_component_and_net_inspection: true,
    });
  });

if (supplied) {
  const data = resolve(scratch, 'native-copy');
  await cp(resolve(supplied), data, { recursive: true });
  // Reset only operator export consent in an isolated copy of actual native evidence.
  // This creates a genuine pending-review UI state without inventing a successful run.
  const reset = spawnSync(
    resolve('.venv-engineering/bin/python'),
    [
      '-c',
      'import sqlite3,sys; db=sqlite3.connect(sys.argv[1]); db.execute("UPDATE run_reviews SET export=NULL"); db.commit(); db.close()',
      resolve(data, 'engine/jobs.sqlite3'),
    ],
    { encoding: 'utf8' },
  );
  assert.equal(reset.status, 0, reset.stderr);
  await session(data, async ({ page, origin, json, tab }) => {
    const summaries = await json('/projects');
    let project;
    let run;
    for (const summary of summaries) {
      const value = await json('/projects/' + summary.id);
      const match = value.runs.find((r) => r.status === 'succeeded');
      if (match) {
        project = value;
        run = match;
        break;
      }
    }
    assert(project && run, 'The supplied native fixture has no successful Lab project');
    await page.goto(origin + '/?project=' + encodeURIComponent(project.id));
    await page.getByRole('heading', { name: project.title, exact: true }).waitFor();
    await inspectModel(page);
    await tab('Execution');
    const descriptors = await json('/runs/' + run.id + '/previews');
    assert.equal(descriptors.project_version, run.project_version);
    assert.equal(descriptors.design_revision, run.design_revision);
    const previewDigests = {};
    for (const kind of ['pcb', 'schematic']) {
      await tab(kind === 'pcb' ? 'Preview PCB' : 'Preview schematic');
      const preview = page.getByRole('img', {
        name: `Native ${kind === 'pcb' ? 'PCB' : 'schematic'} preview`,
        exact: true,
      });
      await preview.waitFor();
      await until(
        () => preview.evaluate((img) => img.complete && img.naturalWidth > 0),
        'actual native ' + kind + ' image',
      );
      assert.match(await preview.getAttribute('src'), /^blob:/);
      const digest = await preview.evaluate(async (img) => {
        const bytes = await (await fetch(img.src)).arrayBuffer();
        return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) =>
          b.toString(16).padStart(2, '0'),
        ).join('');
      });
      const descriptor = descriptors.previews.find((p) => p.kind === kind);
      assert.equal(digest, descriptor.sha256);
      const inspected = await fetch(origin + '/api/lab' + descriptor.download_path);
      assert.equal(inspected.headers.get('x-lab-preview'), 'inspection-only');
      assert.equal(inspected.headers.get('etag'), '"' + digest + '"');
      assert.match(
        await page.getByTestId('viewport-source').innerText(),
        new RegExp('Run brief v' + run.project_version),
      );
      assert((await page.getByTestId('viewport-source').innerText()).includes(run.design_revision));
      previewDigests[kind] = digest;
    }
    await tab('Preview PCB');
    await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
    assert.equal(await page.getByLabel('Viewport zoom', { exact: true }).innerText(), '125%');
    await page.getByRole('button', { name: 'Reset view', exact: true }).click();
    if (images)
      await page.screenshot({ path: resolve(images, 'lab-native-pcb.png'), fullPage: true });
    await tab('Enclosure tray');
    const mechanical = await until(
      async () => {
        if (
          await page
            .getByRole('img', { name: 'Native enclosure tray 3D inspection', exact: true })
            .count()
        ) {
          const caption = await page.locator('.dv-canvas-caption').innerText();
          if (/triangles/.test(caption)) return 'native STL rendered';
        }
        if (await page.getByText(/WebGL 2 is unavailable/).count())
          return 'WebGL unavailable; verified STL retained';
        return null;
      },
      'real enclosure STL inspection',
      30000,
    );
    assert(descriptors.previews.find((p) => p.kind === 'mechanical').available);
    assert.match(await page.locator('.dv-bottom-bar').innerText(), /SHA-256 verified/);
    if (images)
      await page.screenshot({ path: resolve(images, 'lab-native-enclosure.png'), fullPage: true });
    await tab('Deliverables');
    const downloadLabels = ['Design', 'Simulate', 'Schematic', 'BOQ / BOM', 'Test & Debug'];
    for (const label of downloadLabels)
      assert(
        await page.getByRole('button', { name: 'Download ' + label, exact: true }).isDisabled(),
      );
    const approve = page.getByRole('button', { name: 'Approve export', exact: true });
    assert(await approve.isDisabled());
    await page.getByLabel('Export reviewer', { exact: true }).fill('Browser exact-package fixture');
    await approve.click();
    await until(
      async () => (await json('/runs/' + run.id)).review?.export,
      'exact package export review',
    );
    const roles = await json('/runs/' + run.id + '/deliverables');
    assert.equal(roles.roles.length, 5);
    for (const label of downloadLabels)
      await until(
        async () =>
          !(await page
            .getByRole('button', { name: 'Download ' + label, exact: true })
            .isDisabled()),
        'approved ' + label + ' download',
      );
    const design = roles.roles.find((r) => r.id === 'design');
    const downloadWait = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download Design', exact: true }).click();
    const download = await downloadWait;
    const bytes = await readFile(await download.path());
    const response = await fetch(origin + '/api/lab' + design.download_path);
    const digest = createHash('sha256').update(bytes).digest('hex');
    assert.equal(response.headers.get('etag'), '"' + digest + '"');
    assert(bytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 3, 4])));
    await accessibility(page, 'verified native deliverables');
    noLegacy(await page.locator('body').innerText());
    if (images)
      await page.screenshot({ path: resolve(images, 'lab-native-delivery.png'), fullPage: true });
    await page.setViewportSize({ width: 390, height: 1000 });
    await page.reload();
    await page.getByRole('heading', { name: project.title, exact: true }).waitFor();
    await page.getByRole('button', { name: 'Inspect parts & nets', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Inspect U1', exact: true }).click();
    await page.getByRole('button', { name: 'Hide parts & nets', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Hide parts & nets', exact: true }).click();
    for (const width of [390, 768]) {
      await page.setViewportSize({ width, height: 1000 });
      await tab('Preview PCB');
      await page.getByRole('img', { name: 'Native PCB preview', exact: true }).waitFor();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
      assert.equal(overflow, false, `Native design overflows at ${width}px`);
      await accessibility(page, `actual native project at ${width}px`);
      if (images)
        await page.screenshot({ path: resolve(images, `lab-native-${width}.png`), fullPage: true });
    }
    await page.setViewportSize({ width: 1440, height: 1040 });
    await tab('Requirements');
    await page
      .getByRole('textbox', { name: 'Design brief', exact: true })
      .fill(example + ' Add USB.');
    await page.getByRole('button', { name: 'Save brief', exact: true }).click();
    const revised = await until(async () => {
      const value = await json('/projects/' + project.id);
      return value.version > project.version ? value : null;
    }, 'revised brief retains historical native inspection');
    assert.equal(revised.plan, null);
    await tab('Preview PCB');
    await page.getByRole('img', { name: 'Native PCB preview', exact: true }).waitFor();
    assert.match(await page.getByTestId('viewport-source').innerText(), /Historical revision/);
    assert.match(
      await page.getByTestId('viewport-source').innerText(),
      new RegExp('Run brief v' + run.project_version),
    );
    await page
      .getByRole('heading', { name: 'Historical native inspection', exact: true })
      .waitFor();
    if (images)
      await page.screenshot({ path: resolve(images, 'lab-historical-pcb.png'), fullPage: true });
    outcomes.push({
      name: 'real native project evidence',
      status: 'passed',
      project_id: project.id,
      run_id: run.id,
      native_blob_preview: true,
      preview_sha256: previewDigests,
      mechanical_inspection: mechanical,
      historical_preview_source_bound: true,
      native_responsive_widths: [390, 768],
      mobile_inspector_disclosure: true,
      exact_export_review: true,
      hash_verified_download: digest,
      vendor_native_roles_partial: roles.roles
        .filter((r) => r.status === 'partial')
        .map((r) => r.id),
      physical_testing: 'pending',
    });
  });
}

await writeFile(
  resolve(scratch, 'acceptance.json'),
  JSON.stringify({ status: 'passed', tested_at: new Date().toISOString(), outcomes }, null, 2) +
    '\n',
);
console.log('Standalone Lab browser acceptance passed: ' + resolve(scratch, 'acceptance.json'));
