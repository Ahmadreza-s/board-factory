import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import { readCredentials } from '../protected-pages/lib.mjs';

const { values } = parseArgs({
  options: {
    origin: { type: 'string' },
    mode: { type: 'string', default: 'local' },
    credentials: { type: 'string' },
    native: { type: 'string', default: 'ffea69f761834fbcad5c8ebd23b46d88' },
    reference: { type: 'string', default: '8778c73f3fc3443cbae4a549a31d3b21' },
    output: { type: 'string' },
  },
});
const base = values.origin
  ? values.origin.endsWith('/')
    ? values.origin
    : values.origin + '/'
  : '';
const output = resolve(values.output ?? 'dist/lab/studio-consistency/' + randomUUID());
const tabs = ['Design', 'Requirements', 'Agent plan', 'Execution', 'Deliverables'];
const widths = [390, 768, 1440, 1920, 2560];
const roleLabels = {
  design: 'Design',
  simulate: 'Simulation',
  schematic: 'Schematic',
  'boq-bom': 'BOQ / BOM',
  'test-debug': 'Test / Debug',
};
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const evidence = {
  schema_version: 1,
  status: 'pending',
  mode: values.mode,
  origin: base,
  checked_at: new Date().toISOString(),
  layouts: [],
  library: [],
  sidebar: [],
  native_views: [],
  study_downloads: [],
  accessibility: [],
  qualifications: { engineering_approved: false, physical_testing: 'pending' },
};

async function until(test, message, timeout = 20000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await test();
    if (value) return value;
    await new Promise((done) => setTimeout(done, 80));
  }
  throw Error('Timed out: ' + message);
}

async function settle(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  });
}

async function json(page, path) {
  const response = await page.evaluate(
    async (url) => {
      const response = await fetch(url, { cache: 'no-store' });
      return { status: response.status, body: await response.text() };
    },
    base + 'api/lab' + path,
  );
  assert.equal(response.status, 200, 'Actual project data unavailable: ' + path);
  return JSON.parse(response.body);
}

async function login(page, credentials) {
  await page.getByLabel('Username', { exact: true }).fill(credentials.username);
  await page.getByLabel('Password', { exact: true }).fill(credentials.password);
  const open = page.getByRole('button', { name: 'Open design studio', exact: true });
  await until(() => open.isEnabled(), 'protected login ready');
  await open.click();
  await page.waitForFunction(
    () => !document.querySelector('[data-protected-login]') && !!document.querySelector('h1'),
  );
}

async function openProject(page, project) {
  await page.goto(base + '?project=' + encodeURIComponent(project.id));
  await page.getByRole('heading', { name: project.title, exact: true }).waitFor();
  const navigation = page.getByTestId('project-workflow');
  assert.deepEqual(await navigation.getByRole('button').allTextContents(), tabs);
  await settle(page);
}

async function workflow(page, name) {
  await page.getByTestId('project-workflow').getByRole('button', { name, exact: true }).click();
  await until(
    async () =>
      (await page.getByTestId('project-content').getAttribute('data-project-tab')) === name,
    'workflow ' + name,
  );
  await settle(page);
  if (name === 'Deliverables') {
    await until(
      async () => (await page.locator('[data-deliverable-id]').count()) === 5,
      'five workflow deliverables',
    );
    assert.deepEqual(
      (
        await page
          .locator('[data-deliverable-id]')
          .evaluateAll((cards) => cards.map((card) => card.getAttribute('data-deliverable-id')))
      ).sort(),
      Object.keys(roleLabels).sort(),
    );
    for (const [id, label] of Object.entries(roleLabels))
      assert.equal(await page.locator('[data-deliverable-id="' + id + '"] h3').innerText(), label);
  }
}

async function choose(page, label, name, keyboard = false) {
  const trigger = page.getByRole('combobox', { name: label, exact: true });
  await trigger.click();
  const option = page
    .locator('[data-lab-select-popup]')
    .filter({ visible: true })
    .getByRole('option', { name, exact: true });
  await option.waitFor();
  if (keyboard) {
    await option.focus();
    await page.keyboard.press('Enter');
  } else await option.click();
  await until(
    async () => (await trigger.getAttribute('aria-expanded')) === 'false',
    'selector dismissal',
  );
  await settle(page);
}

async function audit(page, label) {
  if (!(await page.evaluate(() => !!window.axe)))
    await page.addScriptTag({
      content: await readFile(resolve('node_modules/axe-core/axe.min.js'), 'utf8'),
    });
  const findings = await page.evaluate(async () =>
    (
      await window.axe.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
      })
    ).violations.map(({ id, impact, nodes }) => ({
      id,
      impact,
      nodes: nodes.map(({ target, failureSummary }) => ({ target, failureSummary })),
    })),
  );
  evidence.accessibility.push({ label, findings });
  assert.equal(findings.length, 0, label + ': ' + findings.map((item) => item.id).join(', '));
}

async function measureLayout(page, kind, tab, width) {
  const geometry = await page.evaluate(() => {
    const rectangle = (element) => {
      const rect = element.getBoundingClientRect();
      return {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        right: rect.right,
        bottom: rect.bottom,
      };
    };
    const frame = document.querySelector('[data-testid="project-frame"]');
    const style = getComputedStyle(frame);
    const navigation = document.querySelector('[data-testid="project-workflow"]');
    const content = document.querySelector('[data-testid="project-content"]');
    const page = content.querySelector('.workflow-page');
    const design = content.querySelector('.design-workspace');
    return {
      viewport: { width: innerWidth, height: innerHeight },
      frame: rectangle(frame),
      navigation: rectangle(navigation),
      content: rectangle(content),
      workflow: page ? rectangle(page) : null,
      design: design ? rectangle(design) : null,
      padding: { left: parseFloat(style.paddingLeft), right: parseFloat(style.paddingRight) },
      horizontal_overflow:
        document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
  assert.equal(geometry.viewport.width, width);
  assert(geometry.horizontal_overflow <= 1, kind + '/' + tab + ' has horizontal page overflow.');
  const expectedLeft = geometry.frame.x + geometry.padding.left;
  const expectedRight = geometry.frame.right - geometry.padding.right;
  const library = evidence.library.find((item) => item.width === width);
  assert(
    Math.abs(expectedLeft - library.heading.x) <= 2 &&
      Math.abs(expectedRight - library.heading.right) <= 2,
    'Project and library page gutters differ.',
  );
  for (const [name, rect] of [
    ['navigation', geometry.navigation],
    ['content', geometry.content],
    ['workflow', geometry.workflow],
    ['design', geometry.design],
  ]) {
    if (!rect) continue;
    assert(
      Math.abs(rect.x - expectedLeft) <= 2,
      kind + '/' + tab + '/' + name + ' left gutter differs.',
    );
    assert(
      Math.abs(rect.right - expectedRight) <= 2,
      kind + '/' + tab + '/' + name + ' does not use available width.',
    );
    assert(rect.width > Math.min(300, width - 50), 'Page content collapsed.');
  }
  evidence.layouts.push({ kind, tab, width, ...geometry });
}

async function libraryLayout(page, width) {
  await page.goto(base);
  await page.getByRole('heading', { name: 'Your projects', exact: true }).waitFor();
  await settle(page);
  const geometry = await page.evaluate(() => {
    const rect = (selector) => {
      const r = document.querySelector(selector).getBoundingClientRect();
      return { x: r.x, right: r.right, width: r.width, y: r.y, height: r.height };
    };
    return {
      main: rect('.app-main'),
      library: rect('.project-library-page'),
      heading: rect('.library-heading'),
      horizontal_overflow:
        document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
  assert(
    Math.abs(geometry.library.x - geometry.main.x) <= 2 &&
      Math.abs(geometry.library.right - geometry.main.right) <= 2,
    'The project library does not use available width.',
  );
  assert(geometry.horizontal_overflow <= 1, 'Project library has horizontal overflow.');
  evidence.library.push({ width, ...geometry });
}

async function sidebar(page, width, height, position) {
  if (width < 901) return;
  const geometry = await page.locator('.app-rail').evaluate((rail) => {
    const rect = (element) => {
      const r = element.getBoundingClientRect();
      return { x: r.x, y: r.y, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    };
    return {
      rail: rect(rail),
      controls: [...rail.querySelectorAll('button,.rail-bottom')].map((element) => ({
        label: element.getAttribute('aria-label') ?? element.textContent,
        ...rect(element),
      })),
      overflow: getComputedStyle(rail).overflow,
    };
  });
  assert(
    Math.abs(geometry.rail.y) <= 1 && Math.abs(geometry.rail.bottom - height) <= 1,
    'Complete sidebar must stay inside the viewport after ' + position,
  );
  for (const control of geometry.controls) {
    assert(
      control.y >= -1 && control.bottom <= height + 1,
      'Sidebar control clipped: ' + control.label,
    );
    assert(control.x >= -1 && control.right <= geometry.rail.right + 1);
  }
  evidence.sidebar.push({ width, height, position, ...geometry });
}

async function blobIdentity(page, selector, attribute) {
  return page.locator(selector).evaluate(async (element, attribute) => {
    const url = element.getAttribute(attribute);
    const bytes = await (await fetch(url)).arrayBuffer();
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
    return { sha256: hash, bytes: bytes.byteLength, url_kind: url.split(':')[0] };
  }, attribute);
}

async function nativeView(page, project, run, descriptor, name, width, screenshot = false) {
  await page.getByRole('tab', { name, exact: true }).click();
  const viewport = page.getByRole('region', { name: 'Engineering design viewport', exact: true });
  await viewport.waitFor();
  assert((await page.getByTestId('viewport-source').innerText()).includes(run.design_revision));
  let identity;
  if (name === 'System model') {
    await page.getByRole('region', { name: 'Functional model canvas', exact: true }).waitFor();
    assert(await page.getByRole('button', { name: 'Inspect U1', exact: true }).isVisible());
  } else if (descriptor.kind === 'assembly' || descriptor.kind === 'mechanical') {
    const scene = page.locator('.dv-native-scene[data-ready="true"]');
    await scene.waitFor();
    identity = await blobIdentity(page, '.dv-native-scene[data-ready="true"]', 'data-source-url');
    assert.equal(await scene.getAttribute('data-design-revision'), run.design_revision);
    assert(Number(await scene.getAttribute('data-native-meshes')) > 0);
    if (descriptor.kind === 'assembly') {
      assert.equal(await scene.getAttribute('data-native-format'), 'gltf-binary');
      assert(Number(await scene.getAttribute('data-native-components')) > 0);
      assert(/^[a-f0-9]{64}$/.test(await scene.getAttribute('data-source-pcb-sha256')));
    }
  } else {
    const alt =
      descriptor.kind === 'schematic'
        ? 'Native schematic preview'
        : descriptor.kind === 'pcb_back'
          ? 'Native PCB bottom preview'
          : 'Native PCB preview';
    const image = page.getByRole('img', { name: alt, exact: true });
    await image.waitFor();
    await until(
      () => image.evaluate((element) => element.complete && element.naturalWidth > 0),
      'real native SVG render',
    );
    identity = await blobIdentity(page, 'img[alt="' + alt + '"]', 'src');
    await page.getByRole('button', { name: 'Fit', exact: true }).click();
    await settle(page);
    const bounds = await image.boundingBox();
    const canvas = await page.locator('.dv-canvas').boundingBox();
    assert(
      bounds.x >= canvas.x - 2 &&
        bounds.y >= canvas.y - 2 &&
        bounds.x + bounds.width <= canvas.x + canvas.width + 2 &&
        bounds.y + bounds.height <= canvas.y + canvas.height + 2,
      'Fitted native SVG must be wholly visible.',
    );
    const crisp = await image.evaluate((element) => {
      const styles = [];
      for (let e = element; e && !e.classList.contains('dv-canvas'); e = e.parentElement)
        styles.push({
          transform: getComputedStyle(e).transform,
          willChange: getComputedStyle(e).willChange,
        });
      return styles;
    });
    assert(
      crisp.every((style) => style.transform === 'none' && style.willChange !== 'transform'),
      'SVG must rasterize at actual dimensions.',
    );
  }
  if (identity) {
    assert.equal(identity.sha256, descriptor.sha256);
    assert.equal(identity.bytes, descriptor.bytes);
    assert.equal(identity.url_kind, 'blob');
  }
  await settle(page);
  const geometry = await page.evaluate(() => {
    const rect = (selector) => {
      const r = document.querySelector(selector)?.getBoundingClientRect();
      return r
        ? { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom }
        : null;
    };
    return {
      viewport: rect('.dv-root'),
      canvas: rect('.dv-canvas'),
      inventory: rect('.ci-root'),
      screen_height: innerHeight,
    };
  });
  assert(
    geometry.viewport.height >= 400 &&
      geometry.canvas.height >= 240 &&
      geometry.canvas.width >= Math.min(300, width - 40),
    'Native design canvas collapsed.',
  );
  assert(
    geometry.canvas.bottom <= geometry.viewport.bottom + 1,
    'Canvas extends beyond its visible viewport.',
  );
  assert(
    geometry.viewport.bottom <= geometry.inventory.y + 2,
    'Inventory overlaps the native viewport.',
  );
  if (width >= 1440 && geometry.screen_height >= 1000)
    assert(
      geometry.canvas.y < geometry.screen_height - 240,
      'Native design is not visible above the inventory.',
    );
  const result = {
    project_id: project.id,
    run_id: run.id,
    name,
    native_kind: descriptor?.kind ?? 'functional-model',
    width,
    identity,
    ...geometry,
  };
  evidence.native_views.push(result);
  if (screenshot) {
    await page.locator('.dv-root').scrollIntoViewIfNeeded();
    await page.screenshot({
      path: resolve(output, 'native-' + width + '-' + (descriptor?.kind ?? 'system') + '.png'),
    });
  }
}

async function nativeInspection(page, project, width) {
  const run = project.runs.find(
    (item) => item.status === 'succeeded' && item.project_version === project.version,
  );
  assert(run, 'An actual current native run is required.');
  const list = await json(page, '/runs/' + run.id + '/previews');
  const items = list.previews;
  assert.equal(items.filter((item) => item.available).length, 5);
  const descriptor = (kind) => {
    const result = items.find((item) => item.kind === kind);
    assert(result?.available);
    return result;
  };
  await workflow(page, 'Design');
  for (const [name, kind] of [
    ['Board 3D', 'assembly'],
    ['Preview PCB', 'pcb'],
    ['Preview schematic', 'schematic'],
    ['System model', null],
    ['Enclosure tray', 'mechanical'],
  ]) {
    await nativeView(
      page,
      project,
      run,
      kind ? descriptor(kind) : null,
      name,
      width,
      width === 390 || width === 1440,
    );
    if (kind === 'pcb') {
      await choose(page, 'PCB side', 'Bottom (rear view)', width === 390);
      await nativeView(
        page,
        project,
        run,
        descriptor('pcb_back'),
        name,
        width,
        width === 390 || width === 1440,
      );
      await choose(page, 'PCB side', 'Top · F.Cu');
    }
    if (kind === 'schematic' && (width === 390 || width === 1440)) {
      const regions = descriptor('schematic').regions;
      assert(regions?.regions.length > 0, 'Actual schematic area metadata is required.');
      await choose(page, 'Schematic area', regions.regions[0].title, true);
      const surface = page.getByRole('region', { name: 'Native SVG drawing', exact: true });
      await until(
        async () => (await surface.getAttribute('data-focus-region')) === regions.regions[0].id,
        'source region focus',
      );
      await surface.focus();
      const before = Number(await surface.getAttribute('data-svg-zoom'));
      await page.keyboard.press('+');
      await until(
        async () => Number(await surface.getAttribute('data-svg-zoom')) > before,
        'schematic keyboard zoom',
      );
      const image = page.getByRole('img', { name: 'Native schematic preview', exact: true });
      const left = await image.evaluate((element) => element.style.left);
      await page.keyboard.press('ArrowRight');
      await until(
        async () => (await image.evaluate((element) => element.style.left)) !== left,
        'schematic keyboard pan',
      );
      const box = await surface.boundingBox();
      const zoom = Number(await surface.getAttribute('data-svg-zoom'));
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.wheel(0, -100);
      await until(
        async () => Number(await surface.getAttribute('data-svg-zoom')) > zoom,
        'schematic cursor wheel zoom',
      );
      await surface.focus();
      await page.keyboard.press('0');
      await until(
        async () => Number(await surface.getAttribute('data-svg-zoom')) === 1,
        'schematic keyboard fit',
      );
    }
  }
}

async function main() {
  assert(
    values.origin && ['local', 'protected'].includes(values.mode),
    'Supply --origin URL --mode local|protected.',
  );
  await mkdir(output, { recursive: true });
  let browser, page, credentials;
  const writes = [],
    errors = [];
  try {
    if (values.mode === 'protected') {
      assert(values.credentials, 'Protected mode requires --credentials PRIVATE_FILE.');
      credentials = await readCredentials(values.credentials);
    }
    browser = await chromium.launch({
      channel: 'chrome',
      headless: true,
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    });
    const context = await browser.newContext({
      viewport: { width: 1440, height: 1040 },
      reducedMotion: 'reduce',
      acceptDownloads: true,
    });
    context.on('request', (request) => {
      if (!['GET', 'HEAD'].includes(request.method()))
        writes.push({ method: request.method(), path: new URL(request.url()).pathname });
    });
    page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(base);
    if (credentials) await login(page, credentials);
    const native = await json(page, '/projects/' + values.native);
    const reference = await json(page, '/projects/' + values.reference);
    assert.equal(reference.runs.length, 0, 'The source reference must not invent native runs.');
    evidence.projects = {
      native: { id: native.id, version: native.version },
      reference: { id: reference.id, version: reference.version },
    };
    for (const width of widths) {
      await page.setViewportSize({ width, height: 1040 });
      await libraryLayout(page, width);
      for (const [kind, project] of [
        ['native', native],
        ['reference', reference],
      ]) {
        await openProject(page, project);
        for (const tab of tabs) {
          await workflow(page, tab);
          await measureLayout(page, kind, tab, width);
          if (width === 390 || width === 1440) await audit(page, kind + ' ' + tab + ' at ' + width);
        }
        await sidebar(page, width, 1040, kind + ' initial');
        await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
        await settle(page);
        await sidebar(page, width, 1040, kind + ' bottom');
        await page.evaluate(() => scrollTo(0, 0));
        if (kind === 'native') await nativeInspection(page, project, width);
      }
    }
    await page.setViewportSize({ width: 1440, height: 600 });
    await openProject(page, native);
    await sidebar(page, 1440, 600, 'short desktop top');
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await settle(page);
    await sidebar(page, 1440, 600, 'short desktop bottom');
    await page.screenshot({ path: resolve(output, 'sidebar-1440x600.png') });
    await page.setViewportSize({ width: 1440, height: 1040 });
    await openProject(page, reference);
    await referenceInspection(page, reference);
    if (credentials) {
      await page.getByRole('button', { name: 'Sign out of preview', exact: true }).click();
      await page.getByLabel('Username', { exact: true }).waitFor();
      await login(page, credentials);
      await openProject(page, reference);
      await workflow(page, 'Deliverables');
      await page.getByTestId('source-study-candidate').waitFor();
      for (const id of Object.keys(roleLabels))
        assert(
          await page
            .locator('[data-deliverable-id="' + id + '"]')
            .getByRole('button', { name: /^Download / })
            .isDisabled(),
        );
      evidence.protected_logout_and_login_recovery = true;
    }
    assert.deepEqual(
      await json(page, '/projects/' + native.id),
      native,
      'Read-only acceptance changed the native project.',
    );
    assert.deepEqual(
      await json(page, '/projects/' + reference.id),
      reference,
      'Read-only acceptance changed the reference project.',
    );
    assert.deepEqual(writes, [], 'Consistency acceptance must not write actual project data.');
    assert.deepEqual(errors, [], 'Browser JavaScript error.');
    evidence.status = 'passed';
  } catch (error) {
    evidence.status = 'failed';
    let message = error instanceof Error ? error.stack : String(error);
    for (const secret of credentials ? [credentials.username, credentials.password] : [])
      message = message.split(secret).join('[redacted]');
    evidence.error = message;
    if (page && !(await page.locator('[data-protected-login]').count()))
      await page
        .screenshot({ path: resolve(output, 'failure.png'), fullPage: true })
        .catch(() => {});
    throw error;
  } finally {
    evidence.request_writes = writes;
    evidence.page_errors = errors;
    await writeFile(resolve(output, 'acceptance.json'), JSON.stringify(evidence, null, 2) + '\n');
    await browser?.close();
    console.log('Studio consistency evidence: ' + resolve(output, 'acceptance.json'));
  }
}

function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object')
    return (
      '{' +
      Object.keys(value)
        .sort()
        .map((key) => JSON.stringify(key) + ':' + canonical(value[key]))
        .join(',') +
      '}'
    );
  return JSON.stringify(value);
}

function inspectStudyZip(path, role, identity) {
  const program = String.raw`
import csv,hashlib,io,json,sys,zipfile
from pathlib import PurePosixPath
path,role,identity=sys.argv[1:]; identity=json.loads(identity)
required={
 'design':{'analysis/source-analysis.json','analysis/design-study.md','analysis/system-architecture.json','analysis/source-findings.csv'},
 'simulate':{'analysis/numerical-study.json','analysis/calculations.csv'},
 'schematic':{'analysis/interface-analysis.json','analysis/interface-register.csv'},
 'boq-bom':{'analysis/quantity-register.csv','analysis/component-information-gaps.json'},
 'test-debug':{'analysis/verification-checks.json','analysis/verification-plan.json','analysis/requirements.csv'},
}
with zipfile.ZipFile(path) as z:
 assert z.testzip() is None
 names=z.namelist(); assert len(names)==len(set(names))
 assert sum(i.file_size for i in z.infolist())<=16*1024*1024
 assert all(not PurePosixPath(n).is_absolute() and '..' not in PurePosixPath(n).parts for n in names)
 assert all(PurePosixPath(n).suffix in {'.md','.json','.csv','.svg','.txt'} for n in names)
 m=json.loads(z.read('DELIVERY-MANIFEST.json'))
 assert m['schema_version']==1 and m['kind']=='source-study-delivery' and m['analysis_only'] is True
 assert m['role']['id']==role and m['identity']==identity
 assert m['status']=={'native_design':'not_available','bom':'not_available','pinout':'not_provided','physical_validation':'not_performed','engineering_approved':False,'manufacturing_ready':False}
 assert m['inventory_scope']=='payload_files_excluding_this_manifest'
 assert set(names)=={'DELIVERY-MANIFEST.json'}|{f['path'] for f in m['files']}
 assert required[role]<=set(names)
 for f in m['files']:
  data=z.read(f['path']); assert len(data)==f['bytes'] and hashlib.sha256(data).hexdigest()==f['sha256']
 payload={n:json.loads(z.read(n)) for n in names if n.endswith('.json') and n!='DELIVERY-MANIFEST.json'}
 if role=='simulate':
  study=payload['analysis/numerical-study.json']
  rows=list(csv.DictReader(io.StringIO(z.read('analysis/calculations.csv').decode('utf-8-sig'))))
  by_id={r['id']:r for r in rows}; assert len(rows)==len(by_id)==len(study['calculations'])
  for calc in study['calculations']:
   row=by_id[calc['id']]
   assert row['model']==calc['model'] and float(row['result'])==calc['result'] and row['unit']==calc['unit']
   assert row['status']==calc['status'] and json.loads(row['inputs'])==calc['inputs']
 if role=='boq-bom':
  rows=list(csv.DictReader(io.StringIO(z.read('analysis/quantity-register.csv').decode('utf-8-sig'))))
  assert rows and all(r['physical_component_quantity'] in {'','Unknown','Not specified'} for r in rows)
  gaps=payload['analysis/component-information-gaps.json']; assert gaps['component_count'] is None and gaps['internal_bom']=='not_available'
 if role=='schematic':
  item=payload['analysis/interface-analysis.json']; assert item['native_schematic']=='not_available' and item['terminal_pinout']=='not_provided'
  assert all(not i['pins'] for i in item['interfaces'])
 print(json.dumps({'role':role,'manifest':m,'member_hashes_verified':len(m['files']),'payload':payload}))
`;
  const result = spawnSync(
    resolve('.venv-engineering/bin/python'),
    ['-c', program, path, role, JSON.stringify(identity)],
    { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
  );
  assert.equal(
    result.status,
    0,
    'Independent source-study ZIP validation: ' + result.stderr.slice(-1500),
  );
  return JSON.parse(result.stdout);
}

function independentStudy(study, analysis) {
  assert.equal(study.method_version, 'neo-envelope-v1');
  assert.equal(study.source_sha256, analysis.source.sha256);
  assert.equal(study.source_text_sha256, analysis.source.text_sha256);
  assert.equal(study.analysis_sha256, sha256(Buffer.from(canonical(analysis))));
  for (const key of [
    'native_simulation',
    'native_design',
    'internal_bom',
    'physical_validation',
    'engineering_approved',
    'manufacturing_ready',
  ])
    assert.equal(study.scope[key], false);
  const variants = new Map(analysis.variants.map((item) => [item.model, item]));
  const scenarios = analysis.numerical_study.scenarios;
  const expectedIds = new Set();
  for (const variant of variants.values()) {
    const add = (id) => expectedIds.add(variant.model + ':' + id);
    for (const voltage of [220, 230, 240]) add('nominal-current:' + voltage);
    for (const voltage of scenarios.mpp_voltage_v)
      for (const method of ['pv-dc', 'pv-ac', 'pv-required-current']) add(method + ':' + voltage);
    add('pv-nameplate-voltage');
    add('disputed-page-loss');
    add('efficiency-loss-difference');
    for (const voltage of scenarios.grid_voltage_v)
      for (const pf of scenarios.power_factor_magnitude)
        for (const method of ['ac-apparent', 'ac-real', 'ac-reactive', 'ac-required-current'])
          add(method + ':' + voltage + ':' + pf);
    for (const eta of scenarios.conversion_efficiency)
      for (const load of scenarios.output_load_fraction) {
        add('loss:' + eta + ':' + load);
        add('dc-demand:' + eta + ':' + load);
        for (const rise of scenarios.assumed_temperature_rise_k)
          add('thermal-budget:' + eta + ':' + load + ':' + rise);
      }
  }
  assert.equal(study.calculations.length, expectedIds.size);
  const actualIds = new Set();
  let comparisons = 0;
  const close = (actual, expected, context) => {
    assert(
      Number.isFinite(actual) && Math.abs(actual - expected) <= 0.00000051,
      context + ': ' + actual + ' differs from independent ' + expected,
    );
    comparisons++;
  };
  for (const row of study.calculations) {
    assert(
      expectedIds.has(row.id) && !actualIds.has(row.id),
      'Missing, extra or duplicate numerical scenario.',
    );
    actualIds.add(row.id);
    const variant = variants.get(row.model);
    assert(variant);
    const suffix = row.id.slice(row.model.length + 1).split(':');
    const method = suffix[0];
    const input = row.inputs;
    const nominal = variant.ac_nominal_power_w;
    const apparent = variant.max_apparent_power_va;
    if (!['disputed-page-loss', 'efficiency-loss-difference'].includes(method))
      assert.equal(input.nominal_power_w, nominal);
    assert.deepEqual(row.source_pages, [2]);
    assert(row.notes.length > 20);
    let result, unit;
    if (method === 'nominal-current') {
      assert([220, 230, 240].includes(input.grid_voltage_v));
      assert.equal(Number(suffix[1]), input.grid_voltage_v);
      assert.equal(input.assumed_pf, 1);
      assert.equal(
        input.source_current_a,
        variant.nominal_ac_current_a[input.grid_voltage_v + 'V'],
      );
      result = nominal / input.grid_voltage_v;
      assert(Math.abs(result - input.source_current_a) <= 0.005 + 1e-12);
      close(
        row.absolute_difference_a,
        Math.abs(result - input.source_current_a),
        row.id + '/rounding',
      );
      assert.equal(row.status, 'consistent');
      unit = 'A';
    } else if (method.startsWith('pv-')) {
      assert.equal(input.trackers, 4);
      assert.equal(input.assumed_current_per_tracker_a, 18);
      assert.equal(input.assumed_conversion_efficiency, 0.965);
      const voltage = input.assumed_voltage_per_tracker_v;
      if (method !== 'pv-nameplate-voltage') {
        assert(scenarios.mpp_voltage_v.includes(voltage));
        assert.equal(Number(suffix[1]), voltage);
      }
      if (method === 'pv-dc') {
        result = 72 * voltage;
        unit = 'W';
      }
      if (method === 'pv-ac') {
        result = Math.min(nominal, apparent, 72 * voltage * 0.965);
        unit = 'W';
      }
      if (method === 'pv-required-current') {
        result = nominal / (4 * voltage * 0.965);
        unit = 'A per tracker';
      }
      if (method === 'pv-nameplate-voltage') {
        result = nominal / (72 * 0.965);
        unit = 'V';
      }
    } else if (method.startsWith('ac-')) {
      assert.equal(input.max_apparent_power_va, apparent);
      assert.equal(input.source_max_current_a, variant.maximum_output_current_a);
      assert(scenarios.grid_voltage_v.includes(input.grid_voltage_v));
      assert(scenarios.power_factor_magnitude.includes(input.assumed_pf));
      assert.equal(Number(suffix[1]), input.grid_voltage_v);
      assert.equal(Number(suffix[2]), input.assumed_pf);
      const cap = Math.min(apparent, input.grid_voltage_v * variant.maximum_output_current_a);
      const pf = input.assumed_pf;
      if (method === 'ac-apparent') {
        result = cap;
        unit = 'VA';
      }
      if (method === 'ac-real') {
        result = Math.min(nominal, cap * pf);
        unit = 'W';
      }
      if (method === 'ac-reactive') {
        result = cap * Math.sqrt(1 - pf ** 2);
        unit = 'var absolute';
      }
      if (method === 'ac-required-current') {
        result = nominal / (input.grid_voltage_v * pf);
        unit = 'A';
      }
    } else if (['disputed-page-loss', 'efficiency-loss-difference'].includes(method)) {
      assert.equal(input.output_power_w, nominal);
      assert.equal(input.disputed_generic_efficiency, 0.973);
      assert.deepEqual(row.external_source_ids, ['growatt-product']);
      const disputedLoss = nominal * (1 / 0.973 - 1);
      if (method === 'disputed-page-loss') {
        result = disputedLoss;
        unit = 'W';
      } else {
        assert.equal(input.wifi_source_efficiency, 0.965);
        result = nominal * (1 / 0.965 - 1) - disputedLoss;
        unit = 'W difference';
      }
    } else {
      assert(scenarios.conversion_efficiency.includes(input.assumed_efficiency));
      assert(scenarios.output_load_fraction.includes(input.assumed_output_load_fraction));
      assert.equal(Number(suffix[1]), input.assumed_efficiency);
      assert.equal(Number(suffix[2]), input.assumed_output_load_fraction);
      const power = nominal * input.assumed_output_load_fraction;
      assert.equal(input.output_power_w, power);
      const loss = power * (1 / input.assumed_efficiency - 1);
      if (method === 'loss') {
        result = loss;
        unit = 'W';
      }
      if (method === 'dc-demand') {
        result = power / input.assumed_efficiency;
        unit = 'W';
      }
      if (method === 'thermal-budget') {
        assert(scenarios.assumed_temperature_rise_k.includes(input.assumed_temperature_rise_k));
        assert.equal(Number(suffix[3]), input.assumed_temperature_rise_k);
        result = input.assumed_temperature_rise_k / loss;
        unit = 'K/W';
      }
    }
    assert.equal(row.unit, unit);
    if (method !== 'nominal-current') assert.equal(row.status, 'conditional');
    close(row.result, result, row.id);
  }
  assert.deepEqual(actualIds, expectedIds);
  for (const summary of study.variant_summaries) {
    const variant = variants.get(summary.model);
    const cap = Math.min(variant.max_apparent_power_va, 230 * variant.maximum_output_current_a);
    close(
      summary.minimum_mpp_voltage_for_nameplate_v,
      variant.ac_nominal_power_w / (72 * 0.965),
      summary.model + '/minimum-voltage',
    );
    close(
      summary.pf_08_real_power_w,
      Math.min(variant.ac_nominal_power_w, cap * 0.8),
      summary.model + '/PF0.8-power',
    );
    close(summary.pf_08_reactive_abs_var, cap * 0.6, summary.model + '/reactive');
    close(
      summary.rated_loss_at_peak_efficiency_w,
      variant.ac_nominal_power_w * (1 / 0.965 - 1),
      summary.model + '/loss',
    );
    close(
      summary.disputed_generic_page_loss_w,
      variant.ac_nominal_power_w * (1 / 0.973 - 1),
      summary.model + '/disputed-loss',
    );
    close(
      summary.efficiency_claim_loss_difference_w,
      variant.ac_nominal_power_w * (1 / 0.965 - 1 / 0.973),
      summary.model + '/efficiency-conflict',
    );
  }
  assert.equal(study.execution.calculation_count, expectedIds.size);
  assert.equal(
    study.execution.operations.reduce((count, operation) => count + operation.computed_rows, 0),
    expectedIds.size,
  );
  assert(
    study.execution.operations.every(
      (operation) => operation.scope === 'analytical_arithmetic_only',
    ),
  );
  assert.equal(study.checks.find((check) => check.id === 'engineering-evidence').status, 'open');
  return {
    method: study.method_version,
    scenarios: expectedIds.size,
    independent_numeric_comparisons: comparisons,
    variants: variants.size,
    study_sha256: sha256(Buffer.from(canonical(study))),
    native_simulation: false,
    engineering_approved: false,
  };
}

export { independentStudy, inspectStudyZip };
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();

async function staleDownload(page, project, field) {
  const fixture = structuredClone(project);
  if (field === 'version') fixture.version += 1;
  else
    fixture.request.documents.find((document) => document.id === 'neo-x2-wifi-source').text +=
      '\nChanged source test fixture.';
  const path = new URL(base + 'api/lab/projects/' + project.id).pathname;
  await page.evaluate(
    ({ path, fixture }) => {
      const original = globalThis.fetch;
      globalThis.__studioRestoreFetch = () => {
        globalThis.fetch = original;
        delete globalThis.__studioRestoreFetch;
      };
      globalThis.fetch = async (input, init) => {
        const request = input instanceof Request ? input : null;
        const url = new URL(request?.url ?? String(input), location.href);
        if (
          url.origin === location.origin &&
          url.pathname === path &&
          (init?.method ?? request?.method ?? 'GET') === 'GET'
        )
          return new Response(JSON.stringify(fixture), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        return original(input, init);
      };
    },
    { path, fixture },
  );
  const downloads = [];
  const record = (download) => downloads.push(download.suggestedFilename());
  page.on('download', record);
  try {
    await page
      .locator('[data-deliverable-id="design"]')
      .getByRole('button', { name: /^Download / })
      .click();
    const message =
      field === 'version'
        ? /project version, source or numerical study changed/i
        : /source excerpt differs/i;
    await page.getByRole('alert').filter({ hasText: message }).waitFor();
    assert.deepEqual(downloads, [], 'A stale reviewed study produced a download.');
    return {
      changed: field,
      fixture: 'isolated browser GET response, no actual project mutation',
      download_count: 0,
      visible_error: true,
    };
  } finally {
    await page.evaluate(() => globalThis.__studioRestoreFetch?.());
    page.off('download', record);
  }
}

async function referenceInspection(page, project) {
  const analysis = JSON.parse(
    await readFile(resolve('engineering/projects/neo-x2-wifi.analysis.json'), 'utf8'),
  );
  const study = JSON.parse(
    await readFile(resolve('engineering/projects/neo-x2-wifi.study.json'), 'utf8'),
  );
  const document = project.request.documents.find((item) => item.id === analysis.document_id);
  assert(document && document.text === analysis.source.extracted_text);
  assert.equal(sha256(Buffer.from(document.text)), analysis.source.text_sha256);
  assert.equal(project.runs.length, 0);
  assert.equal(project.assessment.status, 'unsupported');
  assert(analysis.blocks.every((block) => block.quantity === null));
  assert(analysis.interfaces.every((item) => item.pins.length === 0));
  evidence.numerical_study = independentStudy(study, analysis);
  const identity = {
    project_id: project.id,
    project_version: project.version,
    document_id: analysis.document_id,
    pdf_sha256: analysis.source.sha256,
    text_sha256: analysis.source.text_sha256,
    analysis_sha256: sha256(Buffer.from(canonical(analysis))),
    study_sha256: sha256(Buffer.from(canonical(study))),
    variants: analysis.variants.map((variant) => variant.model),
  };
  await workflow(page, 'Design');
  await page.getByRole('tab', { name: 'Functional architecture', exact: true }).click();
  assert.equal(await page.locator('.reference-block').count(), analysis.blocks.length);
  for (const block of analysis.blocks) {
    await page
      .locator('.reference-block')
      .filter({ has: page.locator('strong').getByText(block.title, { exact: true }) })
      .click();
    const inspector = page.getByRole('complementary', {
      name: 'Selected system block evidence',
      exact: true,
    });
    assert(await inspector.getByRole('heading', { name: block.title, exact: true }).isVisible());
    assert((await inspector.innerText()).includes('Physical component quantity\nUnknown'));
  }
  await page.screenshot({ path: resolve(output, 'reference-functional-1440.png') });
  await page.getByRole('tab', { name: 'Interface analysis', exact: true }).click();
  assert.equal(
    await page.getByText('Pin assignments not provided', { exact: true }).count(),
    analysis.interfaces.length,
  );
  for (const [label, id] of [
    ['Native schematic', 'schematic'],
    ['PCB', 'pcb'],
    ['Board 3D', 'assembly'],
  ]) {
    await page.getByRole('tab', { name: label, exact: true }).click();
    const state = page.getByTestId('reference-native-' + id);
    await state.waitFor();
    assert((await state.innerText()).includes('pending source CAD'));
    assert.equal(await page.locator('.dv-native-scene, .dv-svg-surface').count(), 0);
    assert.equal(await page.getByTestId('inventory-component-total').count(), 0);
  }
  const lastTab = page.getByRole('tab', { name: 'Board 3D', exact: true });
  await lastTab.focus();
  await page.keyboard.press('Home');
  assert.equal(
    await page
      .getByRole('tab', { name: 'Functional architecture', exact: true })
      .getAttribute('aria-selected'),
    'true',
  );
  await workflow(page, 'Requirements');
  assert.equal(await page.locator('.reference-fact-group dl > div').count(), analysis.facts.length);
  for (const variant of analysis.variants) {
    await choose(page, 'Datasheet model', variant.model, true);
    const text = await page.locator('.reference-variant-values').innerText();
    assert(text.includes(variant.ac_nominal_power_w + ' W'));
    assert(text.includes(variant.maximum_output_current_a + ' A'));
  }
  await workflow(page, 'Execution');
  await page.getByRole('button', { name: 'Run source analysis', exact: true }).click();
  const result = page.getByTestId('reference-analysis-result');
  await result.waitFor();
  const resultText = await result.innerText();
  assert(resultText.includes(String(study.calculations.length) + ' calculations reproduced'));
  assert(resultText.includes(identity.study_sha256));
  await choose(page, 'Calculation model', 'All five models');
  const sourceTable = page.getByRole('region', { name: 'Source calculation results', exact: true });
  assert.equal(await sourceTable.locator('tbody tr').count(), 25);
  assert(
    (await page.locator('.reference-result-pagination').innerText()).includes(
      'of ' + study.calculations.length + ' matching',
    ),
  );
  await choose(page, 'Calculation model', analysis.variants[4].model, true);
  const variantRows = study.calculations.filter(
    (row) => row.model === analysis.variants[4].model,
  ).length;
  assert.equal(await sourceTable.locator('tbody tr').count(), 25);
  assert(
    (await page.locator('.reference-result-pagination').innerText()).includes(
      'of ' + variantRows + ' matching',
    ),
  );
  await page.getByRole('button', { name: 'Next results', exact: true }).click();
  assert((await page.locator('.reference-result-pagination').innerText()).includes('Page 2 of'));
  await page.getByRole('button', { name: 'Previous results', exact: true }).click();
  await choose(
    page,
    'Analysis method',
    study.tools.find((tool) => tool.id === 'nominal-current').title,
    true,
  );
  assert.equal(await sourceTable.locator('tbody tr').count(), 3);
  assert(await page.getByRole('button', { name: 'Next results', exact: true }).isDisabled());
  await choose(page, 'Analysis method', 'All analysis methods');
  await page.screenshot({ path: resolve(output, 'reference-execution-1440.png') });
  await audit(page, 'actual independently checked numerical execution');
  await workflow(page, 'Deliverables');
  const candidate = page.getByTestId('source-study-candidate');
  await candidate.waitFor();
  const candidateHash = await candidate.innerText();
  assert(/^[a-f0-9]{64}$/.test(candidateHash));
  const approve = page.getByRole('button', { name: 'Approve analysis downloads', exact: true });
  const reviewer = page.getByRole('textbox', { name: 'Download reviewer', exact: true });
  const consent = page.getByRole('checkbox', {
    name: 'I consent to download these exact source-study analysis packages.',
    exact: true,
  });
  assert(await approve.isDisabled());
  for (const id of Object.keys(roleLabels))
    assert(
      await page
        .locator('[data-deliverable-id="' + id + '"]')
        .getByRole('button', { name: /^Download / })
        .isDisabled(),
    );
  await reviewer.fill('A');
  await consent.check();
  assert(await approve.isDisabled());
  await consent.uncheck();
  await reviewer.fill('Studio consistency review');
  assert(await approve.isDisabled());
  await consent.check();
  await approve.click();
  await until(async () => (await approve.count()) === 0, 'named exact analysis consent');
  for (const [id, label] of Object.entries(roleLabels)) {
    const card = page.locator('[data-deliverable-id="' + id + '"]');
    const digest = await card.getAttribute('data-package-sha256');
    const length = Number(await card.getAttribute('data-package-bytes'));
    assert(/^[a-f0-9]{64}$/.test(digest));
    const wait = page.waitForEvent('download');
    await card.getByRole('button', { name: 'Download ' + label, exact: true }).click();
    const download = await wait;
    assert.equal(
      download.suggestedFilename(),
      'neo-x2-study-v' + project.version + '-' + id + '.zip',
    );
    const path = resolve(output, 'neo-study-' + id + '.zip');
    await download.saveAs(path);
    const bytes = await readFile(path);
    assert.equal(bytes.length, length);
    assert.equal(sha256(bytes), digest);
    const checked = inspectStudyZip(path, id, identity);
    if (id === 'simulate')
      assert.deepEqual(checked.payload['analysis/numerical-study.json'], study);
    if (id === 'design') {
      const report = checked.payload['analysis/source-analysis.json'];
      assert.deepEqual(report.facts, analysis.facts);
      assert.deepEqual(report.variants, analysis.variants);
      assert.deepEqual(report.status, analysis.status);
    }
    evidence.study_downloads.push({
      id,
      label,
      sha256: digest,
      bytes: length,
      member_hashes_verified: checked.member_hashes_verified,
      source_identity: checked.manifest.identity,
      status: checked.manifest.status,
      path,
    });
  }
  assert.equal(await candidate.innerText(), candidateHash);
  await page.screenshot({
    path: resolve(output, 'reference-deliverables-1440.png'),
    fullPage: true,
  });
  await audit(page, 'five actual reviewed source-study ZIP downloads');
  evidence.stale_reviews = [await staleDownload(page, project, 'version')];
  for (const id of Object.keys(roleLabels))
    assert(
      await page
        .locator('[data-deliverable-id="' + id + '"]')
        .getByRole('button', { name: /^Download / })
        .isDisabled(),
    );
  await consent.check();
  await approve.click();
  await until(
    async () => (await approve.count()) === 0,
    'fresh named review between independent stale fixtures',
  );
  evidence.stale_reviews.push(await staleDownload(page, project, 'source'));
  for (const id of Object.keys(roleLabels))
    assert(
      await page
        .locator('[data-deliverable-id="' + id + '"]')
        .getByRole('button', { name: /^Download / })
        .isDisabled(),
    );
  await page.reload();
  await page.getByTestId('project-workflow').waitFor();
  await workflow(page, 'Deliverables');
  await page.getByTestId('source-study-candidate').waitFor();
  assert.equal(await page.getByTestId('source-study-candidate').innerText(), candidateHash);
  for (const id of Object.keys(roleLabels))
    assert(
      await page
        .locator('[data-deliverable-id="' + id + '"]')
        .getByRole('button', { name: /^Download / })
        .isDisabled(),
    );
  evidence.study_review = {
    candidate_sha256: candidateHash,
    identity,
    named_consent: true,
    download_count: 5,
    native_generation: false,
    reload_requires_review: true,
  };
  await page.setViewportSize({ width: 390, height: 1040 });
  await workflow(page, 'Design');
  await page.screenshot({ path: resolve(output, 'reference-functional-390.png'), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1040 });
}
