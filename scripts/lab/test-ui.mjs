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
  'Design an STM32F030K6 sensor and control board with a regulated 5 V supply, 1 analog input from 0 to 3.0 V, a nominal filter cutoff of 160 Hz, I2C at 100 kHz, UART at 9600 baud, SWD and one logic control output. Board size 60 x 40 mm.';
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
const accessibilityEvidence = [];
const graphicsEvidence = [];
const schematicEvidence = [];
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
    await page.addInitScript(() => {
      const events = [];
      window.__labFocusLog = events;
      const record = (event, element) => {
        if (!(element instanceof HTMLElement)) return;
        events.push({
          time: performance.now(),
          event,
          tag: element.tagName,
          role: element.getAttribute('role'),
          label: element.getAttribute('aria-label'),
          id: element.id,
          expanded: element.getAttribute('aria-expanded'),
        });
        if (events.length > 250) events.shift();
      };
      document.addEventListener('focusin', (event) => record('focusin', event.target), true);
      document.addEventListener('focusout', (event) => record('focusout', event.target), true);
      new MutationObserver((mutations) =>
        mutations.forEach((item) => record('aria-expanded', item.target)),
      ).observe(document, { subtree: true, attributes: true, attributeFilter: ['aria-expanded'] });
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
      await writeFile(
        resolve(scratch, sessionName + '-focus.json'),
        JSON.stringify(await page.evaluate(() => window.__labFocusLog ?? []), null, 2) + '\n',
      );
    }
    await writeFile(
      resolve(scratch, sessionName + '-failure.json'),
      JSON.stringify(
        {
          status: 'failed',
          error: error instanceof Error ? error.stack : String(error),
          outcomes,
          accessibility: accessibilityEvidence,
          graphics_geometry: graphicsEvidence,
          schematic_navigation: schematicEvidence,
        },
        null,
        2,
      ) + '\n',
    );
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

async function accessibility(page, label, popup = false) {
  await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
  const observed = await page.evaluate(async (popup) => {
    const guards = [...document.querySelectorAll('[data-base-ui-focus-guard]')];
    const context = popup ? { exclude: [['[data-base-ui-focus-guard]']] } : document;
    const result = await window.axe.run(context, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
    });
    return {
      guards: guards.length,
      excluded: popup ? '[data-base-ui-focus-guard]' : null,
      issues: result.violations.map((v) => ({
        id: v.id,
        impact: v.impact,
        nodes: v.nodes.map((n) => n.target),
      })),
    };
  }, popup);
  accessibilityEvidence.push({
    label,
    vendor_focus_guard_count: observed.guards,
    exact_exclusion: observed.excluded,
    findings: observed.issues,
  });
  assert.deepEqual(observed.issues, [], `${label}: ${JSON.stringify(observed.issues)}`);
}

async function chooseSearchOption(
  page,
  label,
  query,
  expected,
  visibleLabel = label,
  outsideTarget = null,
) {
  const trigger = page.getByRole('combobox', { name: label, exact: true });
  const idleGuardCount = await page.locator('[data-base-ui-focus-guard]').count();
  const settled = async () => {
    await until(
      async () =>
        (await trigger.getAttribute('aria-expanded')) === 'false' &&
        (await page.locator('[data-lab-select-popup]').filter({ visible: true }).count()) === 0 &&
        (await page.locator('[data-base-ui-focus-guard]').count()) === idleGuardCount,
      label + ' complete popup teardown',
    );
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    );
  };
  assert.notEqual(await trigger.evaluate((element) => element.tagName), 'SELECT');
  await trigger.click();
  const popup = page.locator('[data-lab-select-popup]').filter({ visible: true });
  await popup.waitFor();
  const box = await popup.boundingBox();
  const viewport = page.viewportSize();
  assert(
    box &&
      viewport &&
      box.x >= -1 &&
      box.y >= -1 &&
      box.x + box.width <= viewport.width + 1 &&
      box.y + box.height <= viewport.height + 1,
    label + ' popup escaped the viewport',
  );
  const search = popup.getByRole('combobox', { name: 'Search ' + visibleLabel, exact: true });
  await search.fill('no-such-engineering-option-acceptance');
  await until(async () => (await popup.getByRole('option').count()) === 0, 'search empty result');
  await search.fill(query);
  await popup.getByRole('option', { name: expected }).first().waitFor();
  await accessibility(page, label + ' searchable popup', true);
  await search.press('ArrowDown');
  await search.press('Enter');
  await until(
    async () => (await trigger.innerText()).includes(query),
    label + ' keyboard selection',
  );
  await until(
    () => trigger.evaluate((element) => element === document.activeElement),
    label + ' focus restoration',
  );
  await settled();
  await trigger.click();
  await page.getByRole('combobox', { name: 'Search ' + visibleLabel, exact: true }).press('Escape');
  await until(async () => !(await popup.count()), label + ' Escape dismissal');
  await until(
    () => trigger.evaluate((element) => element === document.activeElement),
    label + ' Escape focus restoration',
  );
  await settled();
  await trigger.click();
  await popup.waitFor();
  const outsideSearch = popup.getByRole('combobox', {
    name: 'Search ' + visibleLabel,
    exact: true,
  });
  await until(
    () => outsideSearch.evaluate((element) => element === document.activeElement),
    label + ' mounted before outside dismissal',
  );
  if (outsideTarget) await outsideTarget.click();
  else await page.mouse.click(1, 1);
  await until(async () => !(await popup.count()), label + ' outside dismissal');
  await settled();
}

async function checkFittedNativeImage(page, preview, label) {
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  await until(
    () => preview.evaluate((image) => image.complete && image.naturalWidth > 0),
    label + ' image decoded',
  );
  const geometry = await preview.evaluate((image) => {
    const region = image.closest('.dv-canvas');
    const box = image.getBoundingClientRect(),
      bounds = region.getBoundingClientRect();
    let element = image,
      background = '';
    while (element) {
      const color = getComputedStyle(element).backgroundColor;
      if (color !== 'transparent' && color !== 'rgba(0, 0, 0, 0)') {
        background = color;
        break;
      }
      element = element.parentElement;
    }
    return {
      image: { x: box.x, y: box.y, width: box.width, height: box.height },
      canvas: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
      object_fit: getComputedStyle(image).objectFit,
      natural_width: image.naturalWidth,
      natural_height: image.naturalHeight,
      inspection_background: background,
    };
  });
  const { image, canvas } = geometry;
  assert(
    image.x >= canvas.x - 1 &&
      image.y >= canvas.y - 1 &&
      image.x + image.width <= canvas.x + canvas.width + 1 &&
      image.y + image.height <= canvas.y + canvas.height + 1,
    label + ' clips native artwork after Fit: ' + JSON.stringify(geometry),
  );
  assert(
    geometry.object_fit === 'contain' ||
      Math.abs(image.width / image.height - geometry.natural_width / geometry.natural_height) <
        0.005,
    label + ' distorts the native aspect ratio',
  );
  const background = geometry.inspection_background.match(/[\d.]+/g)?.map(Number);
  assert(
    background && background.slice(0, 3).every((value) => value >= 235),
    label + ' has insufficient light backing for native dark silkscreen',
  );
  graphicsEvidence.push({ label, ...geometry });
}

async function nativeSvgGeometry(preview) {
  return preview.evaluate((image) => {
    const surface = image.closest('.dv-svg-surface');
    const viewport = image.closest('.dv-canvas');
    const rect = (element) => {
      const box = element.getBoundingClientRect();
      return { x: box.x, y: box.y, width: box.width, height: box.height };
    };
    const ancestors = [];
    for (let element = image; element; element = element.parentElement) {
      const style = getComputedStyle(element);
      ancestors.push({
        tag: element.tagName,
        class: typeof element.className === 'string' ? element.className : '',
        transform: style.transform,
        will_change: style.willChange,
      });
      if (element === viewport) break;
    }
    return {
      image: rect(image),
      canvas: rect(viewport),
      css_width: Number.parseFloat(getComputedStyle(image).width),
      css_height: Number.parseFloat(getComputedStyle(image).height),
      render_width: Number(surface.dataset.renderWidth),
      render_height: Number(surface.dataset.renderHeight),
      zoom: Number(surface.dataset.svgZoom),
      region_id: surface.dataset.focusRegion,
      ancestors,
      source_url: image.src,
      device_pixel_ratio: devicePixelRatio,
    };
  });
}

async function waitForSelectDismissal(page, trigger, detail) {
  await until(
    async () =>
      (await trigger.getAttribute('aria-expanded')) === 'false' &&
      (await page.locator('[data-lab-select-popup]').filter({ visible: true }).count()) === 0 &&
      (await trigger.evaluate((element) => element === document.activeElement)),
    detail,
  );
  // Base UI can retain hidden Select measurement nodes; observe dismissal and
  // real focus restoration instead of assuming that every popup is destroyed.
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  assert(await trigger.evaluate((element) => element === document.activeElement), detail);
}

function assertNativeSvgResolution(geometry, detail) {
  assert(geometry.image.width > 0 && geometry.image.height > 0, detail);
  for (const row of geometry.ancestors) {
    assert.equal(row.transform, 'none', detail + ' scales a cached native raster');
    assert(
      !row.will_change.split(/\s*,\s*/).includes('transform'),
      detail + ' forces raster scaling',
    );
  }
  for (const [actual, declared] of [
    [geometry.image.width, geometry.css_width],
    [geometry.image.height, geometry.css_height],
    [geometry.image.width, geometry.render_width],
    [geometry.image.height, geometry.render_height],
  ])
    assert(
      Math.abs(actual - declared) < 0.1,
      detail + ' render dimensions differ from native image',
    );
}

async function checkSchematicNavigation(page, descriptor, origin, run) {
  const regions = descriptor.regions;
  assert(regions, 'The newly generated schematic has no native region index');
  assert.equal(regions.paper, 'A4');
  assert.equal(regions.run_id, run.id);
  assert.equal(regions.project_id, run.project_id);
  assert.equal(regions.project_version, run.project_version);
  assert.equal(regions.design_revision, run.design_revision);
  assert.equal(regions.preview_sha256, descriptor.sha256);
  assert.equal(regions.regions.length, 12);
  const response = await fetch(origin + '/api/lab/runs/' + run.id + '/previews/schematic/regions');
  assert.equal(response.status, 200);
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.equal(
    response.headers.get('etag'),
    '"' + createHash('sha256').update(bytes).digest('hex') + '"',
  );
  assert.deepEqual(JSON.parse(bytes.toString()), regions);
  const preview = page.getByRole('img', { name: 'Native schematic preview', exact: true });
  const surface = page.getByRole('region', { name: 'Native SVG drawing', exact: true });
  const control = page.getByRole('combobox', { name: 'Schematic area', exact: true });
  await until(
    () => surface.getAttribute('data-focus-region').then((id) => id === regions.default_region_id),
    'source-defined readable default schematic area',
  );
  const sourceUrl = await preview.getAttribute('src');
  const referenceFonts = await preview.evaluate(async (image) => {
    const document = new DOMParser().parseFromString(
      await (await fetch(image.src)).text(),
      'image/svg+xml',
    );
    return Array.from(document.querySelectorAll('text'), (node) => ({
      text: node.textContent,
      size: Number(node.getAttribute('font-size')),
      x: Number(node.getAttribute('x')),
      y: Number(node.getAttribute('y')),
    })).filter((row) => row.size > 0);
  });
  async function inspectRegion(region, label) {
    await until(
      async () => (await nativeSvgGeometry(preview)).region_id === region.id,
      label + ' native area selected',
    );
    const geometry = await nativeSvgGeometry(preview);
    assertNativeSvgResolution(geometry, label);
    const [vx, vy, vw, vh] = regions.view_box;
    const [x, y, width, height] = region.bounds;
    const box = {
      x: geometry.image.x + ((x - vx) / vw) * geometry.image.width,
      y: geometry.image.y + ((y - vy) / vh) * geometry.image.height,
      width: (width / vw) * geometry.image.width,
      height: (height / vh) * geometry.image.height,
    };
    const canvas = geometry.canvas;
    assert(
      box.x >= canvas.x + 10 &&
        box.y >= canvas.y + 10 &&
        box.x + box.width <= canvas.x + canvas.width - 10 &&
        box.y + box.height <= canvas.y + canvas.height - 10,
      label + ' does not fit the exact native source region: ' + JSON.stringify({ box, geometry }),
    );
    const visibleFonts = referenceFonts.filter(
      (font) => font.x >= x && font.x <= x + width && font.y >= y && font.y <= y + height,
    );
    const fonts = visibleFonts
      .filter((font) => region.references.includes(font.text))
      .map((font) => (font.size * geometry.image.width) / vw);
    assert(visibleFonts.length, label + ' has no native text');
    const record = {
      label,
      region_id: region.id,
      source_bounds: region.bounds,
      screen_bounds: box,
      minimum_reference_font_px: fonts.length ? Math.min(...fonts) : null,
      minimum_visible_text_font_px: Math.min(
        ...visibleFonts.map((font) => (font.size * geometry.image.width) / vw),
      ),
      ...geometry,
    };
    schematicEvidence.push(record);
    return record;
  }
  async function chooseRegion(region) {
    await control.click();
    const popup = page.locator('[data-lab-select-popup]').filter({ visible: true });
    await popup.getByRole('option', { name: region.title, exact: true }).waitFor();
    await until(
      () => popup.evaluate((element) => element.contains(document.activeElement)),
      'schematic area keyboard navigation is ready',
    );
    const enabled = await popup
      .getByRole('option')
      .evaluateAll((options) =>
        options
          .filter((option) => option.getAttribute('aria-disabled') !== 'true')
          .map((option) => option.textContent),
      );
    const index = enabled.findIndex((label) => label.startsWith(region.title));
    assert(index >= 0);
    await page.keyboard.press('Home');
    for (let step = 0; step < index; step++) await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await waitForSelectDismissal(page, control, 'native area selection closes and restores focus');
  }
  const defaultArea = regions.regions.find((region) => region.id === regions.default_region_id);
  const defaultState = await inspectRegion(defaultArea, 'default native schematic detail');
  if (defaultState.canvas.width >= 900)
    assert(
      defaultState.minimum_reference_font_px >= 12,
      'Default native area reference text remains too small',
    );
  if (images)
    await page.screenshot({
      path: resolve(images, 'lab-schematic-default-detail.png'),
      fullPage: true,
    });
  await control.click();
  await page.getByRole('option', { name: defaultArea.title, exact: true }).waitFor();
  await accessibility(page, 'native source schematic area selector', true);
  await page.keyboard.press('Escape');
  await waitForSelectDismissal(page, control, 'source area selector dismissal settles');
  const processor = regions.regions.find((region) => region.references.includes('U1'));
  assert(processor);
  await chooseRegion(processor);
  await inspectRegion(processor, 'native MCU schematic area');
  const details = regions.regions.filter(
    (region) => region.references.includes('U1') && region.id !== processor.id,
  );
  assert.equal(details.length, 2);
  for (const detail of details) {
    await chooseRegion(detail);
    const state = await inspectRegion(detail, detail.title);
    assert(
      state.minimum_visible_text_font_px >= 12,
      detail.title + ' remains too small for detail inspection',
    );
    if (images)
      await page.screenshot({
        path: resolve(images, 'lab-schematic-' + detail.id + '.png'),
        fullPage: true,
      });
  }
  for (const region of regions.regions.filter(
    (region) =>
      region.id !== defaultArea.id && region.id !== processor.id && !details.includes(region),
  )) {
    await chooseRegion(region);
    await inspectRegion(region, 'native source area ' + region.id);
    if (images)
      await page.screenshot({
        path: resolve(images, 'lab-schematic-region-' + region.id + '.png'),
        fullPage: true,
      });
  }
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  await until(
    () => surface.getAttribute('data-focus-region').then((id) => id === 'overview'),
    'Fit returns source sheet overview',
  );
  const overview = await nativeSvgGeometry(preview);
  for (let step = 0; step < 7; step++)
    await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  const enlarged = await nativeSvgGeometry(preview);
  assertNativeSvgResolution(enlarged, 'high-zoom schematic');
  assert(enlarged.image.width > overview.image.width * 4);
  assert.equal(await preview.getAttribute('src'), sourceUrl, 'Zoom rewrote the checked native SVG');
  schematicEvidence.push({ label: 'high-zoom native raster resolution', ...enlarged });
  if (images)
    await page.screenshot({ path: resolve(images, 'lab-schematic-high-zoom.png'), fullPage: true });
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  const beforeWheel = await nativeSvgGeometry(preview);
  const anchor = {
    x: beforeWheel.canvas.x + beforeWheel.canvas.width * 0.4,
    y: beforeWheel.canvas.y + beforeWheel.canvas.height * 0.45,
  };
  await page.mouse.move(anchor.x, anchor.y);
  await page.mouse.wheel(0, -240);
  await until(
    async () => (await nativeSvgGeometry(preview)).zoom > beforeWheel.zoom,
    'cursor wheel zoom',
  );
  const afterWheel = await nativeSvgGeometry(preview);
  for (const [coordinate, dimension] of [
    ['x', 'width'],
    ['y', 'height'],
  ]) {
    const normalized =
      (anchor[coordinate] - beforeWheel.image[coordinate]) / beforeWheel.image[dimension];
    const mapped = afterWheel.image[coordinate] + normalized * afterWheel.image[dimension];
    assert(Math.abs(mapped - anchor[coordinate]) < 1.5, 'Wheel zoom lost the native cursor anchor');
  }
  await page.keyboard.down('Shift');
  await page.mouse.wheel(0, 60);
  await page.keyboard.up('Shift');
  await until(
    async () => Math.abs((await nativeSvgGeometry(preview)).image.x - afterWheel.image.x + 60) < 1,
    'Shift-wheel horizontal native pan',
  );
  const beforeKeys = await nativeSvgGeometry(preview);
  await surface.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  const afterKeys = await nativeSvgGeometry(preview);
  assert(Math.abs(afterKeys.image.x - beforeKeys.image.x + 32) < 1);
  assert(Math.abs(afterKeys.image.y - beforeKeys.image.y + 32) < 1);
  await page.mouse.move(anchor.x, anchor.y);
  await page.mouse.down();
  await page.mouse.move(anchor.x + 65, anchor.y + 40, { steps: 8 });
  await page.mouse.up();
  const afterDrag = await nativeSvgGeometry(preview);
  assert(Math.abs(afterDrag.image.x - afterKeys.image.x - 65) < 1);
  assert(Math.abs(afterDrag.image.y - afterKeys.image.y - 40) < 1);
  await surface.press('0');
  await until(async () => (await nativeSvgGeometry(preview)).zoom === 1, 'keyboard overview Fit');
  await surface.press('+');
  await until(async () => (await nativeSvgGeometry(preview)).zoom > 1, 'keyboard native zoom');
  await surface.press('0');
  await chooseRegion(defaultArea);
  await inspectRegion(defaultArea, 'restored native default detail');
  await chooseSearchOption(page, 'Inspect component', 'R1', /^R1\b/, 'Component');
  const resetArea = regions.regions.find((region) => region.references.includes('R1'));
  await inspectRegion(resetArea, 'inspected component selects actual native area');
  await page.getByRole('button', { name: 'Expand design viewport', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Engineering design viewport', exact: true });
  await dialog.waitFor();
  await chooseRegion(details[1]);
  await inspectRegion(details[1], 'expanded native MCU detail');
  await control.click();
  await page.getByRole('option', { name: defaultArea.title, exact: true }).waitFor();
  await page.keyboard.press('Escape');
  assert(await dialog.isVisible(), 'Child area Escape dismissed the entire design viewport');
  await waitForSelectDismissal(page, control, 'expanded area closes and restores focus');
  await accessibility(page, 'expanded native schematic detail', true);
  await page.keyboard.press('Escape');
  await until(() => dialog.count().then((count) => count === 0), 'expanded schematic closes');
  await until(
    () =>
      page
        .getByRole('button', { name: 'Expand design viewport', exact: true })
        .evaluate((element) => element === document.activeElement),
    'expanded schematic focus return',
  );
  await accessibility(page, 'readable native schematic detail');
  return {
    native_index_sha256: regions.index_sha256,
    native_svg_sha256: descriptor.sha256,
    default_region_id: regions.default_region_id,
    regions: regions.regions.length,
    real_pixel_size_zoom: true,
    cursor_wheel_anchor: true,
    drag_shift_wheel_and_keyboard_pan: true,
    keyboard_region_selection: true,
  };
}

async function checkMobileSchematic(page, descriptor, width) {
  const regions = descriptor.regions;
  assert(regions);
  const defaultArea = regions.regions.find((region) => region.id === regions.default_region_id);
  const control = page.getByRole('combobox', { name: 'Schematic area', exact: true });
  const preview = page.getByRole('img', { name: 'Native schematic preview', exact: true });
  const drawing = page.getByRole('region', { name: 'Native SVG drawing', exact: true });
  await preview.waitFor();
  await preview.evaluate((image) => image.decode());
  await control.click();
  await page.getByRole('option', { name: defaultArea.title, exact: true }).click();
  await until(
    () => drawing.getAttribute('data-focus-region').then((id) => id === defaultArea.id),
    width + 'px source area selection',
  );
  await waitForSelectDismissal(page, control, 'mobile source area closes');
  const fit = await nativeSvgGeometry(preview);
  assertNativeSvgResolution(fit, width + 'px native schematic');
  const source = await preview.getAttribute('src');
  if (images)
    await page.screenshot({
      path: resolve(images, 'lab-schematic-' + width + '-area.png'),
      fullPage: true,
    });
  for (let step = 0; step < 5; step++)
    await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  const detail = await nativeSvgGeometry(preview);
  assertNativeSvgResolution(detail, width + 'px high-zoom native schematic');
  assert(detail.image.width > fit.image.width * 3);
  const smallestFont = await preview.evaluate(async (image) => {
    const document = new DOMParser().parseFromString(
      await (await fetch(image.src)).text(),
      'image/svg+xml',
    );
    return Math.min(
      ...Array.from(document.querySelectorAll('text'), (node) =>
        Number(node.getAttribute('font-size')),
      ).filter((size) => size > 0),
    );
  });
  const fontPixels = (smallestFont * detail.image.width) / regions.view_box[2];
  assert(fontPixels >= 12, width + 'px enlarged source text remains too small');
  assert.equal(await preview.getAttribute('src'), source);
  if (images)
    await page.screenshot({
      path: resolve(images, 'lab-schematic-' + width + '-detail.png'),
      fullPage: true,
    });
  await drawing.focus();
  await drawing.press('ArrowLeft');
  const panned = await nativeSvgGeometry(preview);
  assert(Math.abs(panned.image.x - detail.image.x - 32) < 1);
  await drawing.press('0');
  await until(
    async () => (await nativeSvgGeometry(preview)).zoom === 1,
    width + 'px keyboard sheet Fit',
  );
  await control.click();
  const popup = page.locator('[data-lab-select-popup]').filter({ visible: true });
  await popup.getByRole('option', { name: 'Sheet overview', exact: true }).waitFor();
  await until(
    () => popup.evaluate((element) => element.contains(document.activeElement)),
    'mobile source picker focus',
  );
  await accessibility(page, width + 'px native source area picker', true);
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await until(
    () => drawing.getAttribute('data-focus-region').then((id) => id === regions.regions.at(-1).id),
    width + 'px End chooses source final area',
  );
  await waitForSelectDismissal(page, control, 'mobile keyboard source picker closes');
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  await accessibility(page, width + 'px crisp native schematic');
  schematicEvidence.push({
    label: width + 'px native schematic zoom and keyboard',
    minimum_high_zoom_font_px: fontPixels,
    fit,
    detail,
    keyboard_pan_and_fit: true,
    source_area_end_navigation: true,
  });
}

async function inspectModel(page) {
  const viewport = page.getByRole('region', { name: 'Engineering design viewport', exact: true });
  await viewport.getByRole('tab', { name: 'System model', exact: true }).click();
  const inspector = viewport.getByRole('complementary', { name: 'Component and net inspector' });
  await viewport.getByRole('button', { name: 'Inspect U1', exact: true }).click();
  assert.match(
    await inspector.getByRole('combobox', { name: 'Inspect component', exact: true }).innerText(),
    /^U1\b/,
  );
  await chooseSearchOption(page, 'Inspect component', 'R1', /^R1\b/, 'Component');
  await inspector.getByText('R1', { exact: true }).waitFor();
  await viewport.getByRole('button', { name: 'Inspect U1', exact: true }).focus();
  await page.keyboard.press('Enter');
  assert.match(
    await inspector.getByRole('combobox', { name: 'Inspect component', exact: true }).innerText(),
    /^U1\b/,
  );
  await chooseSearchOption(page, 'Highlight net', '3V3', /^3V3\b/);
  assert(
    await viewport
      .getByRole('group', { name: 'Shared functional design model', exact: true })
      .locator('svg line')
      .count(),
    'Selecting a net draws no connectivity',
  );
  await viewport.getByRole('button', { name: 'Zoom in', exact: true }).click();
  assert.equal(await viewport.getByLabel('Viewport zoom', { exact: true }).innerText(), '125%');
  await viewport.getByRole('button', { name: 'Fit', exact: true }).click();
  assert.equal(await viewport.getByLabel('Viewport zoom', { exact: true }).innerText(), '100%');
  await viewport.getByRole('button', { name: 'Expand design viewport', exact: true }).click();
  await page.getByRole('dialog', { name: 'Engineering design viewport', exact: true }).waitFor();
  await accessibility(page, 'expanded design studio', true);
  await page.keyboard.press('Escape');
  await until(
    async () =>
      (await page
        .getByRole('dialog', { name: 'Engineering design viewport', exact: true })
        .count()) === 0,
    'expanded design dialog teardown',
  );
  await until(
    () =>
      page
        .getByRole('button', { name: 'Expand design viewport', exact: true })
        .evaluate((element) => element === document.activeElement),
    'design dialog Escape focus return',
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
    const templates = await json('/project-templates');
    assert.equal(templates.length, 4);
    const templateProjects = [];
    for (const template of templates) {
      await page.getByRole('button', { name: 'Start ' + template.name, exact: true }).click();
      const templateId = await until(
        () => new URL(page.url()).searchParams.get('project'),
        'template project URL',
      );
      const created = await until(async () => {
        const value = await json('/projects/' + templateId);
        return value.assessment?.status === 'ready' ? value : null;
      }, 'template requirements are actual persisted data');
      assert.equal(created.version, 1);
      assert.deepEqual(created.request, template.request);
      assert.equal(created.plan, null);
      assert.deepEqual(created.runs, []);
      assert.equal(created.assessment.design.revision, template.design_revision);
      await page.getByRole('heading', { name: created.title, exact: true }).waitFor();
      await page.getByRole('region', { name: 'Design workspace', exact: true }).waitFor();
      await page.getByRole('button', { name: 'Inspect U1', exact: true }).waitFor();
      const viewport = await page
        .getByRole('region', { name: 'Engineering design viewport', exact: true })
        .boundingBox();
      assert(
        viewport && viewport.width >= 900 && viewport.height >= 500,
        'The primary desktop design studio is too small to inspect',
      );
      templateProjects.push({
        template_id: template.id,
        project_id: created.id,
        design_revision: template.design_revision,
      });
      await page.goto(origin + '/');
      await page.getByRole('heading', { name: 'Your projects', exact: true }).waitFor();
    }
    assert.equal(new Set(templateProjects.map((item) => item.project_id)).size, 4);
    const searchProjects = page.getByRole('searchbox', { name: 'Search projects', exact: true });
    await searchProjects.fill('Dual Acquisition');
    const savedProjects = page.getByRole('region', { name: 'Saved projects', exact: true });
    await savedProjects.getByRole('heading', { name: 'Dual Acquisition', exact: true }).waitFor();
    assert.equal(await savedProjects.getByRole('heading', { level: 3 }).count(), 1);
    await searchProjects.fill('');
    await until(
      async () => (await savedProjects.getByRole('heading', { level: 3 }).count()) === 4,
      'all persisted projects after search reset',
    );
    await accessibility(page, 'four real template projects');
    if (images)
      await page.screenshot({ path: resolve(images, 'lab-template-projects.png'), fullPage: true });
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
    await tab('Requirements');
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
    await tab('Design');
    await inspectModel(page);
    if (images)
      await page.screenshot({ path: resolve(images, 'lab-design-model.png'), fullPage: true });
    await tab('Agent plan');
    const planningMode = page.getByRole('combobox', { name: 'Planning mode', exact: true });
    await planningMode.click();
    const planningPopup = page.locator('[data-lab-select-popup]').filter({ visible: true });
    await planningPopup
      .getByRole('option', { name: 'Local engineering rules', exact: true })
      .waitFor();
    assert.equal(
      await planningPopup
        .getByRole('option', { name: 'AI-assisted planning', exact: true })
        .getAttribute('aria-disabled'),
      'true',
    );
    await accessibility(page, 'planning mode popup', true);
    await page.keyboard.press('Tab');
    const prepare = page.getByRole('button', { name: 'Prepare agent plan', exact: true });
    await until(
      () => prepare.evaluate((element) => element === document.activeElement),
      'Tab leaves hidden focus guards for actual plan action',
    );
    await page.keyboard.press('Shift+Tab');
    await until(
      () => planningMode.evaluate((element) => element === document.activeElement),
      'Shift+Tab returns to planning mode',
    );
    await planningMode.press('ArrowDown');
    await planningPopup
      .getByRole('option', { name: 'Local engineering rules', exact: true })
      .waitFor();
    await until(
      () => planningPopup.evaluate((element) => element.contains(document.activeElement)),
      'planning options receive keyboard focus',
    );
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    assert.match(await planningMode.innerText(), /Local engineering rules/);
    await page.getByRole('button', { name: 'Prepare agent plan', exact: true }).click();
    const planned = await until(async () => (await project()).plan, 'three-role plan');
    assert.equal(planned.agent_plan.agent_reports.length, 3);
    const beforeRawNormalization = await project();
    assert.equal(beforeRawNormalization.request.answers.adc_max_v, 3);
    const draftKey =
      'board-factory:editor-draft:v1:' +
      encodeURIComponent(id) +
      ':' +
      beforeRawNormalization.version;
    const rawAnswers = Object.fromEntries(
      Object.entries(beforeRawNormalization.request.answers)
        .filter(([, value]) => value !== null && value !== undefined)
        .map(([key, value]) => [
          key,
          typeof value === 'object'
            ? Object.entries(value)
                .map(([role, pin]) => role + '=' + pin)
                .join(', ')
            : String(value),
        ]),
    );
    rawAnswers.adc_max_v = '۳٫۰';
    // Seed only the operator's raw-input cache to reproduce a prior interrupted edit.
    // The actual project, reviewed plan, approval state and native results are untouched.
    await page.evaluate(({ key, value }) => localStorage.setItem(key, JSON.stringify(value)), {
      key: draftKey,
      value: {
        formatVersion: 1,
        draft: {
          projectId: id,
          baseVersion: beforeRawNormalization.version,
          title: beforeRawNormalization.title,
          brief: beforeRawNormalization.request.prompt,
          answers: rawAnswers,
          documents: beforeRawNormalization.request.documents ?? [],
          updatedAt: new Date().toISOString(),
        },
      },
    });
    await page.reload();
    await page.getByRole('heading', { name: title, exact: true }).waitFor();
    await tab('Requirements');
    const normalize = page.getByRole('button', { name: 'Save brief', exact: true });
    await until(
      async () => !(await normalize.isDisabled()),
      'raw-only edit supports explicit normalization',
    );
    await normalize.click();
    await until(
      () => page.evaluate((key) => localStorage.getItem(key) === null, draftKey),
      'accepted raw-only cache cleared',
    );
    const normalized = await project();
    assert.equal(normalized.version, beforeRawNormalization.version);
    assert.deepEqual(normalized.request, beforeRawNormalization.request);
    assert.equal(normalized.plan.id, planned.id);
    assert.equal(normalized.plan.input_hash, planned.input_hash);
    await tab('Agent plan');
    await page
      .locator('summary')
      .filter({ hasText: /^Controlled component selection/ })
      .click();
    const controlledParts = page.getByRole('region', {
      name: 'Controlled component identities',
      exact: true,
    });
    assert.equal(
      await controlledParts.locator('tbody tr').count(),
      planned.assessment.design.parts.length,
    );
    await controlledParts.focus();
    await controlledParts.press('PageDown');
    await until(
      () => controlledParts.evaluate((element) => element.scrollTop > 0),
      'keyboard scroll reaches full controlled component evidence',
    );
    await accessibility(page, 'expanded controlled component selection');
    await page
      .locator('summary')
      .filter({ hasText: /^Controlled component selection/ })
      .click();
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
    await page.getByRole('textbox', { name: 'Design brief', exact: true }).fill(example);
    await page.getByRole('button', { name: 'Save brief', exact: true }).click();
    await until(
      async () => (await project()).version > restored.version,
      'second valid brief version',
    );
    await tab('Agent plan');
    await page.getByRole('button', { name: 'Prepare agent plan', exact: true }).click();
    await until(
      async () => (await project()).plan?.version > restored.version,
      'reviewed second version plan',
    );
    await page
      .getByLabel('Reviewer name', { exact: true })
      .fill('Historical run selection fixture');
    for (const label of [
      'Approve the technical brief',
      'Approve the listed parts for this prototype',
      'Approve the proposed CAD actions',
    ])
      await page.getByLabel(label, { exact: true }).check();
    await page.getByRole('button', { name: 'Generate design', exact: true }).click();
    const secondRun = await until(
      async () =>
        (await project()).runs.find((item) => item.status === 'queued' && item.id !== queued.id),
      'actual second version run',
    );
    await tab('Execution');
    await page.getByRole('button', { name: 'Cancel run', exact: true }).click();
    await until(
      async () => (await json('/runs/' + secondRun.id)).status === 'cancelled',
      'second run stopped without a worker',
    );
    await tab('Design');
    await chooseSearchOption(
      page,
      'Design run',
      queued.id.slice(0, 8),
      new RegExp(queued.id.slice(0, 8)),
    );
    assert(
      (await page.getByRole('combobox', { name: 'Design run', exact: true }).innerText()).includes(
        'Brief v' + queued.project_version,
      ),
    );
    await tab('Requirements');
    const unsavedBrief = Array(12).fill(example).join('\n') + '\nAdd USB.';
    await page.getByRole('textbox', { name: 'Design brief', exact: true }).fill(unsavedBrief);
    const beforeLocalEdits = await project();
    await chooseSearchOption(page, 'Switch project', templates[0].name, templates[0].name);
    await until(
      () => new URL(page.url()).searchParams.get('project') === templateProjects[0].project_id,
      'switch to a real template project',
    );
    await chooseSearchOption(page, 'Switch project', title, title);
    await until(
      () => new URL(page.url()).searchParams.get('project') === id,
      'return to locally edited project',
    );
    await page.reload();
    await page.getByRole('heading', { name: title, exact: true }).waitFor();
    await tab('Requirements');
    assert.equal(
      await page.getByRole('textbox', { name: 'Design brief', exact: true }).inputValue(),
      unsavedBrief,
    );
    assert.equal(
      (await project()).version,
      beforeLocalEdits.version,
      'Local draft silently overwrote the saved brief',
    );
    const remoteTitle = title + ' external revision';
    const remoteEdit = await fetch(origin + '/api/lab/projects/' + id, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        version: beforeLocalEdits.version,
        title: remoteTitle,
        request: beforeLocalEdits.request,
      }),
    });
    assert.equal(remoteEdit.status, 200);
    const remoteProject = await remoteEdit.json();
    await page.reload();
    await page.getByRole('heading', { name: remoteTitle, exact: true }).waitFor();
    await page
      .locator('summary')
      .filter({ hasText: /local drafts? from other revisions/ })
      .click();
    await page
      .getByRole('button', { name: 'Review local draft v' + beforeLocalEdits.version, exact: true })
      .click();
    const recovery = page.getByRole('dialog', { name: 'Recover local brief', exact: true });
    await recovery.waitFor();
    const localBriefText = recovery.getByRole('region', {
      name: 'Local draft brief text',
      exact: true,
    });
    assert(await localBriefText.evaluate((element) => element.scrollHeight > element.clientHeight));
    await localBriefText.focus();
    await localBriefText.press('PageDown');
    await until(
      () => localBriefText.evaluate((element) => element.scrollTop > 0),
      'long draft preview keyboard scroll',
    );
    await accessibility(page, 'explicit stale local draft recovery');
    await recovery
      .getByRole('button', { name: 'Copy local edits to current brief', exact: true })
      .click();
    await tab('Requirements');
    assert.equal(
      await page.getByRole('textbox', { name: 'Design brief', exact: true }).inputValue(),
      unsavedBrief,
    );
    assert.equal(
      (await project()).version,
      remoteProject.version,
      'Recovering local edits silently saved over the concurrent revision',
    );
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
      template_projects: templateProjects,
      searchable_historical_runs: true,
      planning_keyboard_disabled_and_focus: true,
      local_draft_persistence: true,
      explicit_concurrent_revision_recovery: true,
      raw_answer_normalization_without_version_or_plan_churn: true,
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
    const descriptors = await json('/runs/' + run.id + '/previews');
    assert.equal(descriptors.project_version, run.project_version);
    assert.equal(descriptors.design_revision, run.design_revision);
    await page.goto(origin + '/?project=' + encodeURIComponent(project.id));
    await page.getByRole('heading', { name: project.title, exact: true }).waitFor();
    await page.getByRole('region', { name: 'Design workspace', exact: true }).waitFor();
    await until(
      async () =>
        (await page
          .getByRole('tab', { name: 'Board 3D', exact: true })
          .getAttribute('aria-selected')) === 'true',
      'successful native project defaults to its actual board assembly',
    );
    const nativeScene = page.locator(
      '.dv-native-scene[data-ready="true"][data-native-format="gltf-binary"]',
    );
    await nativeScene.waitFor();
    const componentCount = project.assessment.design.parts.filter(
      (part) => !part.reference.startsWith('H'),
    ).length;
    const boardGeometry = project.assessment.design.geometry;
    assert.deepEqual([boardGeometry.width_mm, boardGeometry.height_mm], [60, 40]);
    assert.equal(Number(await nativeScene.getAttribute('data-native-components')), componentCount);
    assert(Number(await nativeScene.getAttribute('data-native-meshes')) >= componentCount + 1);
    assert.equal(await nativeScene.getAttribute('data-design-revision'), run.design_revision);
    const nativePcb = run.artifacts.find(
      (artifact) =>
        artifact.attempt_id === run.result.attempt_id &&
        artifact.path.endsWith('/electronics/sensor-control.kicad_pcb'),
    );
    assert.equal(await nativeScene.getAttribute('data-source-pcb-sha256'), nativePcb.sha256);
    assert(Number(await nativeScene.getAttribute('data-native-packages')) > 0);
    const sceneBounds = JSON.parse(await nativeScene.getAttribute('data-bounds-mm'));
    assert(
      sceneBounds.length === 3 && sceneBounds.every((value) => Number.isFinite(value) && value > 0),
    );
    assert(Math.abs(sceneBounds[0] - boardGeometry.width_mm) < 0.1);
    assert(Math.abs(sceneBounds[1] - boardGeometry.height_mm) < 0.1);
    const assemblyBlob = await nativeScene.getAttribute('data-source-url');
    assert.match(assemblyBlob, /^blob:/);
    const assemblyDigest = await page.evaluate(async (url) => {
      const bytes = await (await fetch(url)).arrayBuffer();
      return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (byte) =>
        byte.toString(16).padStart(2, '0'),
      ).join('');
    }, assemblyBlob);
    assert.equal(
      assemblyDigest,
      descriptors.previews.find((item) => item.kind === 'assembly').sha256,
    );
    const assemblyCanvas = page.getByRole('img', {
      name: 'Native board assembly 3D inspection',
      exact: true,
    });
    const canvasHash = async () =>
      createHash('sha256')
        .update(await assemblyCanvas.screenshot())
        .digest('hex');
    const isometric = await canvasHash();
    await page.getByRole('button', { name: 'Top view', exact: true }).click();
    await page.waitForTimeout(100);
    assert.notEqual(
      await canvasHash(),
      isometric,
      'Top view did not change actual rendered geometry',
    );
    await page.getByRole('button', { name: 'Isometric view', exact: true }).click();
    await page.getByRole('checkbox', { name: 'Components', exact: true }).uncheck();
    await page.waitForTimeout(100);
    assert.notEqual(
      await canvasHash(),
      isometric,
      'Hiding components did not change actual rendered geometry',
    );
    await page.getByRole('checkbox', { name: 'Components', exact: true }).check();
    await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
    await page.waitForTimeout(100);
    const zoomed = await canvasHash();
    await page.getByRole('button', { name: 'Fit', exact: true }).click();
    await page.waitForTimeout(100);
    assert.notEqual(await canvasHash(), zoomed, 'Fit did not restore useful assembly framing');
    await page.getByRole('button', { name: 'Expand design viewport', exact: true }).click();
    const expandedStudio = page.getByRole('dialog', {
      name: 'Engineering design viewport',
      exact: true,
    });
    await expandedStudio.waitFor();
    await expandedStudio
      .locator('.dv-native-scene[data-ready="true"][data-native-format="gltf-binary"]')
      .waitFor();
    await chooseSearchOption(
      page,
      'Inspect component',
      'R1',
      /^R1\b/,
      'Component',
      expandedStudio.locator('.dv-heading h2'),
    );
    assert(
      await expandedStudio.isVisible(),
      'Closing a nested selector also closed the studio dialog',
    );
    await chooseSearchOption(
      page,
      'Inspect component',
      'U1',
      /^U1\b/,
      'Component',
      expandedStudio.locator('.dv-heading h2'),
    );
    await accessibility(page, 'expanded actual native assembly and nested controls', true);
    await expandedStudio
      .getByRole('button', { name: 'Collapse design viewport', exact: true })
      .click();
    await until(async () => !(await expandedStudio.count()), 'expanded native studio closed');
    await until(
      () =>
        page
          .getByRole('button', { name: 'Expand design viewport', exact: true })
          .evaluate((element) => element === document.activeElement),
      'native studio focus return',
    );
    await nativeScene.waitFor();
    assert.equal(await nativeScene.getAttribute('data-source-pcb-sha256'), nativePcb.sha256);
    if (images)
      await page.screenshot({ path: resolve(images, 'lab-native-board-3d.png'), fullPage: true });
    await inspectModel(page);
    const previewDigests = {};
    let schematicNavigation;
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
      if (kind === 'schematic')
        schematicNavigation = await checkSchematicNavigation(page, descriptor, origin, run);
      await checkFittedNativeImage(page, preview, 'native ' + kind + ' desktop');
      if (images && kind === 'schematic')
        await page.screenshot({
          path: resolve(images, 'lab-native-schematic.png'),
          fullPage: true,
        });
    }
    await tab('Preview PCB');
    await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
    assert.equal(await page.getByLabel('Viewport zoom', { exact: true }).innerText(), '125%');
    await page.getByRole('button', { name: 'Fit', exact: true }).click();
    if (images)
      await page.screenshot({ path: resolve(images, 'lab-native-pcb.png'), fullPage: true });
    const frontPixels = createHash('sha256')
      .update(await page.getByRole('img', { name: 'Native PCB preview', exact: true }).screenshot())
      .digest('hex');
    const side = page.getByRole('combobox', { name: 'PCB side', exact: true });
    assert.match(await side.innerText(), /Top · F\.Cu/);
    await side.click();
    const sidePopup = page.locator('[data-lab-select-popup]').filter({ visible: true });
    await sidePopup.getByRole('option', { name: 'Bottom (rear view)', exact: true }).waitFor();
    await accessibility(page, 'actual native PCB side selector', true);
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    const back = page.getByRole('img', { name: 'Native PCB bottom preview', exact: true });
    await back.waitFor();
    await until(
      () => back.evaluate((image) => image.complete && image.naturalWidth > 0),
      'real bottom copper SVG',
    );
    await checkFittedNativeImage(page, back, 'native mirrored rear copper desktop');
    assert.match(await page.locator('.dv-canvas-caption').innerText(), /Mirrored rear view/);
    previewDigests.pcb_back = await back.evaluate(async (image) => {
      const bytes = await (await fetch(image.src)).arrayBuffer();
      return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (byte) =>
        byte.toString(16).padStart(2, '0'),
      ).join('');
    });
    assert.equal(
      previewDigests.pcb_back,
      descriptors.previews.find((item) => item.kind === 'pcb_back').sha256,
    );
    assert.notEqual(previewDigests.pcb_back, previewDigests.pcb);
    assert.notEqual(
      createHash('sha256')
        .update(await back.screenshot())
        .digest('hex'),
      frontPixels,
      'The two actual copper-side views rendered the same artwork',
    );
    if (images)
      await page.screenshot({ path: resolve(images, 'lab-native-pcb-bottom.png'), fullPage: true });
    await side.click();
    await sidePopup.getByRole('option', { name: 'Top · F.Cu', exact: true }).waitFor();
    await until(
      () => sidePopup.evaluate((element) => element.contains(document.activeElement)),
      'PCB side options receive keyboard focus',
    );
    await page.keyboard.press('Home');
    await page.keyboard.press('Enter');
    await page.getByRole('img', { name: 'Native PCB preview', exact: true }).waitFor();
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
    const downloadLabels = [
      'KiCad design',
      'Simulation',
      'Altium handoff',
      'FreeCAD & BOM',
      'Test & debug',
    ];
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
    await page.getByRole('button', { name: 'Download KiCad design', exact: true }).click();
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
    // Gate only network timing, never the response bytes: a user's explicit
    // choice of the current fallback tab must survive the real list arriving.
    let releasePreviews;
    const previewGate = new Promise((done) => (releasePreviews = done));
    const previewsPath = '**/api/lab/runs/' + run.id + '/previews';
    const delayPreviews = async (route) => {
      await previewGate;
      await route.continue();
    };
    await page.route(previewsPath, delayPreviews);
    try {
      await page.reload();
      await page.getByRole('heading', { name: project.title, exact: true }).waitFor();
      await tab('System model');
      const received = page.waitForResponse(
        (response) =>
          response.url().endsWith('/runs/' + run.id + '/previews') && response.status() === 200,
      );
      releasePreviews();
      await received;
      await page.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
      );
      assert.equal(
        await page
          .getByRole('tab', { name: 'System model', exact: true })
          .getAttribute('aria-selected'),
        'true',
        'Real preview metadata replaced an explicit user view selection',
      );
    } finally {
      releasePreviews();
      await page.unroute(previewsPath, delayPreviews);
    }
    await page.getByRole('button', { name: 'Inspect parts & nets', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Inspect U1', exact: true }).click();
    await page.getByRole('button', { name: 'Hide parts & nets', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Hide parts & nets', exact: true }).click();
    await tab('Board 3D');
    await page
      .locator('.dv-native-scene[data-ready="true"][data-native-format="gltf-binary"]')
      .waitFor();
    await page.getByRole('button', { name: 'Fit', exact: true }).click();
    await accessibility(page, 'actual mobile board assembly');
    if (images)
      await page.screenshot({
        path: resolve(images, 'lab-native-board-3d-390.png'),
        fullPage: true,
      });
    for (const width of [390, 768]) {
      await page.setViewportSize({ width, height: 1000 });
      await tab('Preview PCB');
      await page.getByRole('img', { name: 'Native PCB preview', exact: true }).waitFor();
      await checkFittedNativeImage(
        page,
        page.getByRole('img', { name: 'Native PCB preview', exact: true }),
        'native top copper at ' + width,
      );
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
      assert.equal(overflow, false, `Native design overflows at ${width}px`);
      await accessibility(page, `actual native project at ${width}px`);
      if (images)
        await page.screenshot({ path: resolve(images, `lab-native-${width}.png`), fullPage: true });
      await tab('Preview schematic');
      await checkMobileSchematic(
        page,
        descriptors.previews.find((item) => item.kind === 'schematic'),
        width,
      );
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
    await tab('Design');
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
      native_board_assembly: {
        component_count: componentCount,
        source_pcb_sha256: nativePcb.sha256,
        camera_and_component_visibility_verified: true,
        expanded_dialog_and_nested_controls: true,
        glb_sha256: assemblyDigest,
        finite_bounds_mm: sceneBounds,
      },
      preview_sha256: previewDigests,
      schematic_navigation: schematicNavigation,
      mechanical_inspection: mechanical,
      historical_preview_source_bound: true,
      native_responsive_widths: [390, 768],
      explicit_view_during_preview_load: true,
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
  JSON.stringify(
    {
      status: 'passed',
      tested_at: new Date().toISOString(),
      outcomes,
      accessibility: accessibilityEvidence,
      graphics_geometry: graphicsEvidence,
      schematic_navigation: schematicEvidence,
    },
    null,
    2,
  ) + '\n',
);
console.log('Standalone Lab browser acceptance passed: ' + resolve(scratch, 'acceptance.json'));
