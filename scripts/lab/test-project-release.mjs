import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';
import { readCredentials } from '../protected-pages/lib.mjs';

const { values } = parseArgs({
  options: {
    origin: { type: 'string' },
    mode: { type: 'string' },
    project: { type: 'string' },
    credentials: { type: 'string' },
    'reference-facts': { type: 'string' },
    'reference-pdf': { type: 'string' },
    output: { type: 'string' },
  },
});
assert(
  values.origin && ['local', 'protected'].includes(values.mode),
  'Use --origin URL --mode local|protected; protected mode also requires --credentials PRIVATE_FILE.',
);
const base = values.origin.endsWith('/') ? values.origin : values.origin + '/';
const output = resolve(values.output ?? 'dist/lab/project-release-tests/' + randomUUID());
const roles = ['design', 'simulate', 'schematic', 'boq-bom', 'test-debug'];
const requiredMember = {
  design: 'electronics/sensor-control.kicad_pro',
  simulate: 'simulation/verification.json',
  schematic: 'electronics/sensor-control.kicad_sch',
  'boq-bom': 'manufacturing/bom.csv',
  'test-debug': 'firmware/verification.json',
};
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const evidence = {
  schema_version: 1,
  status: 'pending',
  mode: values.mode,
  origin: base,
  checked_at: new Date().toISOString(),
  qualifications: {
    engineering_approved: false,
    physical_testing: 'pending',
  },
  inventory: [],
  downloads: [],
  accessibility: [],
};

async function until(test, detail, timeout = 20000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await test();
    if (result) return result;
    await new Promise((done) => setTimeout(done, 75));
  }
  throw Error('Timed out: ' + detail);
}

async function json(page, path) {
  const response = await page.evaluate(
    async (url) => {
      const response = await fetch(url, { cache: 'no-store' });
      return { status: response.status, text: await response.text() };
    },
    base + 'api/lab' + path,
  );
  assert.equal(response.status, 200, 'Read-only data unavailable: ' + path);
  return JSON.parse(response.text);
}

async function probe(page, path, init = {}) {
  return page.evaluate(
    async ({ url, init }) => {
      const response = await fetch(url, { ...init, cache: 'no-store' });
      const bytes = new Uint8Array(await response.arrayBuffer());
      return {
        status: response.status,
        etag: response.headers.get('etag'),
        bytes: response.headers.get('content-length'),
        type: response.headers.get('content-type'),
        prefix: Array.from(bytes.slice(0, 4)),
      };
    },
    { url: base + path.replace(/^\//, ''), init },
  );
}

async function worker(page, request) {
  return page.evaluate(
    (request) =>
      new Promise((resolve, reject) => {
        const controller = navigator.serviceWorker?.controller;
        if (!controller) return reject(Error('The authenticated preview worker is unavailable.'));
        const channel = new MessageChannel();
        const timer = setTimeout(() => reject(Error('Preview consent did not respond.')), 15000);
        channel.port1.onmessage = ({ data }) => {
          clearTimeout(timer);
          resolve(data);
        };
        controller.postMessage(request, [channel.port2]);
      }),
    request,
  );
}

function expectedInventory(design) {
  const mounts = new Set((design.geometry.mounting_holes ?? []).map((hole) => hole.reference));
  const unique = new Map();
  for (const part of design.parts) {
    if (mounts.has(part.reference) || /(?:^|:)MountingHole(?:_|$)/i.test(part.footprint)) continue;
    if (!unique.has(part.reference)) unique.set(part.reference, part);
  }
  const groups = new Map();
  for (const part of unique.values()) {
    const key = JSON.stringify([part.manufacturer_part_number, part.value, part.footprint]);
    const group = groups.get(key) ?? {
      mpn: part.manufacturer_part_number,
      value: part.value,
      footprint: part.footprint,
      references: [],
    };
    group.references.push(part.reference);
    groups.set(key, group);
  }
  for (const group of groups.values())
    group.references.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  return { component_count: unique.size, groups: [...groups.values()] };
}

async function inventory(page, project) {
  assert(project.assessment?.design, 'A generated project needs its actual design model.');
  const design = project.assessment.design;
  const expected = expectedInventory(design);
  await page.goto(base + '?project=' + encodeURIComponent(project.id));
  await page.getByRole('heading', { name: project.title, exact: true }).waitFor();
  const region = page.getByRole('region', { name: 'Component inventory', exact: true });
  await region.waitFor();
  const quantity = region.getByRole('spinbutton', { name: 'Board quantity', exact: true });
  for (const boards of [1, 3, 10]) {
    await quantity.fill(String(boards));
    await until(
      async () =>
        Number(await region.getByTestId('inventory-purchase-total').innerText()) ===
        expected.component_count * boards,
      'actual component purchase total for ' + boards + ' boards',
    );
    assert.equal(
      Number(await region.getByTestId('inventory-component-total').innerText()),
      expected.component_count,
    );
    const rows = await region.locator('[data-inventory-row]').evaluateAll((rows) =>
      rows.map((row) => ({
        references: row.dataset.references.split(/[,\s]+/).filter(Boolean),
        per_board: Number(row.dataset.quantityPerBoard),
        purchase: Number(row.dataset.purchaseQuantity),
        text: row.textContent,
      })),
    );
    assert.equal(rows.length, expected.groups.length);
    for (const group of expected.groups) {
      const actual = rows.find(
        (row) => JSON.stringify(row.references) === JSON.stringify(group.references),
      );
      assert(actual, 'Missing exact part group: ' + group.references.join(', '));
      assert.equal(actual.per_board, group.references.length);
      assert.equal(actual.purchase, group.references.length * boards);
      assert(actual.text.includes(group.value) && actual.text.includes(group.footprint));
      if (group.mpn) assert(actual.text.includes(group.mpn));
    }
  }
  for (const invalid of ['0', '1.5', '10001']) {
    await quantity.fill(invalid);
    assert.equal(
      await quantity.getAttribute('aria-invalid'),
      'true',
      'Invalid batch quantity was silently accepted.',
    );
    assert(
      await region.getByRole('button', { name: 'Export components CSV', exact: true }).isDisabled(),
    );
  }
  await quantity.fill('3');
  const downloadWait = page.waitForEvent('download');
  await region.getByRole('button', { name: 'Export components CSV', exact: true }).click();
  const csv = await downloadWait;
  const csvPath = resolve(output, project.id + '-components.csv');
  await csv.saveAs(csvPath);
  const expectedPath = resolve(output, project.id + '-inventory-oracle.json');
  await writeFile(expectedPath, JSON.stringify(expected));
  const checkedCsv = spawnSync(
    resolve('.venv-engineering/bin/python'),
    [
      '-c',
      String.raw`
import csv,json,sys
expected=json.load(open(sys.argv[2]))
rows=list(csv.DictReader(open(sys.argv[1],encoding='utf-8-sig',newline='')))
assert len(rows)==len(expected['groups'])
for group in expected['groups']:
 row=next(r for r in rows if [s.strip() for s in r['References'].split(',')]==group['references'])
 assert row['Manufacturer part number']==(group['mpn'] or '') and row['Value']==group['value'] and row['Footprint']==group['footprint']
 assert int(row['Quantity per board'])==len(group['references']) and int(row['Board quantity'])==3
 assert int(row['Quantity for boards'])==3*len(group['references'])
print(json.dumps({'rows':len(rows),'boards':3,'components':sum(int(r['Quantity for boards']) for r in rows)}))
`,
      csvPath,
      expectedPath,
    ],
    { encoding: 'utf8' },
  );
  assert.equal(checkedCsv.status, 0, checkedCsv.stderr);
  const source = JSON.stringify(project.assessment.design);
  assert.equal(
    JSON.stringify((await json(page, '/projects/' + project.id)).assessment.design),
    source,
    'Changing board count modified the accepted design model.',
  );
  return {
    project_id: project.id,
    design_revision: design.revision,
    component_count: expected.component_count,
    part_groups: expected.groups.length,
    boards_checked: [1, 3, 10],
    invalid_inputs_rejected: ['0', '1.5', '10001'],
    csv: csvPath,
  };
}

function inspectZip(path, role, source, run) {
  const program = String.raw`
import hashlib,json,sys,zipfile
from pathlib import PurePosixPath
path,role,source,revision,input_hash,run_id,required=sys.argv[1:]
with zipfile.ZipFile(path) as archive:
 assert archive.testzip() is None
 names=archive.namelist()
 assert len(names)==len(set(names))
 assert sum(i.file_size for i in archive.infolist())<=128*1024*1024
 assert all(not PurePosixPath(n).is_absolute() and '..' not in PurePosixPath(n).parts for n in names)
 manifest=json.loads(archive.read('delivery-manifest.json'))
 assert manifest['role']==role and manifest['source_package_sha256']==source
 assert manifest['authorization']=='browser_consent_required'
 assert manifest['run_id']==run_id and manifest['design_revision']==revision and manifest['input_hash']==input_hash
 assert manifest['engineering_approved'] is False and manifest['physical_testing']=='pending'
 assert required in names
 assert set(names)=={'delivery-manifest.json'}|{row['path'] for row in manifest['files']}
 for row in manifest['files']:
  data=archive.read(row['path']); assert len(data)==row['bytes'] and hashlib.sha256(data).hexdigest()==row['sha256']
 print(json.dumps({'role':role,'files_verified':len(manifest['files']),'status':manifest['status'],'source_archive_sha256':source,'engineering_approved':False,'physical_testing':'pending'}))
`;
  const result = spawnSync(
    resolve('.venv-engineering/bin/python'),
    [
      '-c',
      program,
      path,
      role,
      source,
      run.design_revision,
      run.input_hash,
      run.id,
      requiredMember[role],
    ],
    { encoding: 'utf8' },
  );
  assert.equal(
    result.status,
    0,
    'Independent ZIP validation failed: ' + result.stderr.slice(-1500),
  );
  return JSON.parse(result.stdout);
}

async function downloadPackages(page, candidate, run) {
  const result = [];
  for (const role of roles) {
    const expected = candidate.downloads.find((download) => download.id === role);
    assert(expected && expected.sha256 && expected.bytes > 0);
    const card = page.locator('[data-deliverable-id="' + role + '"]');
    const button = card.getByRole('button', { name: /^Download / });
    await until(async () => !(await button.isDisabled()), 'approved ' + role + ' download');
    const wait = page.waitForEvent('download', { timeout: 90000 });
    await button.click();
    const download = await wait;
    const path = resolve(output, role + '.zip');
    await download.saveAs(path);
    const bytes = await readFile(path);
    assert.equal(bytes.byteLength, expected.bytes);
    assert.equal(sha256(bytes), expected.sha256);
    assert.deepEqual([...bytes.subarray(0, 4)], [80, 75, 3, 4]);
    const head = await probe(page, expected.path, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(head.etag, '"' + expected.sha256 + '"');
    assert.equal(Number(head.bytes), expected.bytes);
    result.push({
      ...inspectZip(path, role, candidate.sha256, run),
      sha256: expected.sha256,
      bytes: expected.bytes,
      path,
    });
  }
  return result;
}

async function audit(page, label) {
  if (!(await page.evaluate(() => !!window.axe)))
    await page.addScriptTag({
      content: await readFile(resolve('node_modules/axe-core/axe.min.js'), 'utf8'),
    });
  const violations = await page.evaluate(async () =>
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
  evidence.accessibility.push({ label, findings: violations });
  assert.equal(
    violations.length,
    0,
    'Accessibility findings: ' + label + ' (' + violations.map(({ id }) => id).join(', ') + ')',
  );
}

async function choose(page, label, name) {
  const control = page.getByRole('combobox', { name: label, exact: true });
  await control.click();
  const popup = page.locator('[data-lab-select-popup]').filter({ visible: true });
  await popup.getByRole('option', { name, exact: true }).click();
  await until(
    async () =>
      (await control.getAttribute('aria-expanded')) === 'false' &&
      (await page.locator('[data-lab-select-popup]').filter({ visible: true }).count()) === 0,
    'selector dismissal',
  );
}

async function referenceStudy(page, projects) {
  const analysisPath = resolve(
    values['reference-facts'] ?? 'engineering/projects/neo-x2-wifi.analysis.json',
  );
  const analysis = JSON.parse(await readFile(analysisPath, 'utf8'));
  let project;
  for (const summary of projects) {
    const candidate = await json(page, '/projects/' + summary.id);
    if (candidate.request.documents?.some((document) => document.id === analysis.document_id)) {
      project = candidate;
      break;
    }
  }
  assert(project, 'The actual imported PDF project is missing.');
  const document = project.request.documents.find(
    (document) => document.id === analysis.document_id,
  );
  assert.equal(sha256(Buffer.from(document.text)), analysis.source.text_sha256);
  assert.equal(document.text, analysis.source.extracted_text);
  assert.equal(project.runs.length, 0);
  assert.equal(project.assessment?.status, 'unsupported');
  assert(analysis.blocks.every((block) => block.quantity === null));
  assert(analysis.interfaces.every((item) => item.pins.length === 0));
  assert.equal(analysis.status.engineering_approved, false);
  assert.equal(analysis.status.manufacturing_ready, false);
  if (values['reference-pdf']) {
    const bytes = await readFile(values['reference-pdf']);
    assert.equal(sha256(bytes), analysis.source.sha256);
    assert.equal(bytes.byteLength, analysis.source.bytes);
  }
  await page.goto(base + '?project=' + project.id);
  await page.getByRole('heading', { name: project.title, exact: true }).waitFor();
  await page.getByRole('region', { name: 'Reference source', exact: true }).waitFor();
  assert(await page.locator('[title="' + analysis.source.sha256 + '"]').isVisible());
  assert.equal(await page.locator('.dv-native-scene').count(), 0);
  assert.equal(await page.getByTestId('inventory-component-total').count(), 0);
  assert(await page.getByText('Awaiting source data', { exact: true }).isVisible());
  for (const variant of analysis.variants) {
    await choose(page, 'Datasheet model', variant.model);
    const panel = page.locator('.reference-variant-values');
    await panel.waitFor();
    const text = await panel.innerText();
    assert(text.includes(variant.ac_nominal_power_w + ' W'));
    assert(text.includes(variant.max_apparent_power_va + ' VA'));
    assert(text.includes(variant.recommended_pv_module_power_label));
    assert(text.includes(variant.maximum_output_current_a + ' A'));
  }
  await page.getByRole('button', { name: 'Source evidence', exact: true }).click();
  const rows = page.locator('.reference-fact-group dl > div');
  assert.equal(await rows.count(), analysis.facts.length);
  for (const fact of analysis.facts) {
    const row = rows.filter({ has: page.locator('dt').getByText(fact.label, { exact: true }) });
    assert.equal(await row.count(), 1, 'Source claim missing: ' + fact.id);
    const text = await row.innerText();
    assert(text.includes(String(fact.value)), fact.id);
    assert(text.includes('p. ' + fact.page), 'Source page missing for ' + fact.id);
  }
  await page.screenshot({ path: resolve(output, 'pdf-source-findings.png'), fullPage: true });
  await audit(page, 'PDF source findings');
  const wait = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Analysis JSON', exact: true }).click();
  const download = await wait;
  const path = resolve(output, 'pdf-reference-analysis.json');
  await download.saveAs(path);
  const report = JSON.parse(await readFile(path, 'utf8'));
  assert.equal(report.project.id, project.id);
  assert.equal(report.source.sha256, analysis.source.sha256);
  assert.equal(report.source.text_sha256, analysis.source.text_sha256);
  for (const field of ['facts', 'variants', 'blocks', 'interfaces', 'status'])
    assert.deepEqual(report[field], analysis[field]);
  assert.equal(report.status.native_design, 'not_available');
  assert.equal(report.status.bom, 'not_available');
  assert.equal(report.status.physical_validation, 'not_performed');
  await page.setViewportSize({ width: 390, height: 1000 });
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    ),
    false,
  );
  await page.screenshot({ path: resolve(output, 'pdf-source-390.png'), fullPage: true });
  await audit(page, 'PDF reference at390px');
  await page.setViewportSize({ width: 1440, height: 1040 });
  assert.deepEqual(await json(page, '/projects/' + project.id), project);
  return {
    project_id: project.id,
    source_pdf_sha256: analysis.source.sha256,
    source_text_sha256: analysis.source.text_sha256,
    source_claims: analysis.facts.length,
    variants: analysis.variants.length,
    native_runs: 0,
    bom: 'not_available',
    engineering_approved: false,
    manufacturing_ready: false,
    report: path,
  };
}

async function protectedDownloads(page, project, otherProjects) {
  const run = project.runs.find(
    (run) => run.status === 'succeeded' && run.project_version === project.version,
  );
  assert(run);
  const before = await json(page, '/runs/' + run.id);
  assert.equal(
    before.review.export,
    null,
    'The release test requires a canonically unapproved actual run.',
  );
  await page.goto(base + '?project=' + project.id);
  await page.getByRole('heading', { name: project.title, exact: true }).waitFor();
  await page.getByRole('button', { name: 'Deliverables', exact: true }).click();
  const status = await worker(page, { type: 'protected-pages:export-status', run_id: run.id });
  assert(status.candidate && !status.receipt);
  const candidate = status.candidate;
  assert.equal(candidate.project_id, project.id);
  assert.equal(candidate.project_version, project.version);
  assert.equal(candidate.run_id, run.id);
  assert.equal(candidate.input_hash, run.input_hash);
  const archive = run.artifacts.find((artifact) => artifact.id === candidate.artifact_id);
  assert.equal(archive?.sha256, candidate.sha256);
  assert.equal(archive?.bytes, candidate.bytes);
  assert.equal(candidate.engineering_approved, false);
  assert.equal(candidate.physical_testing, 'pending');
  assert.deepEqual(candidate.downloads.map((download) => download.id).sort(), [...roles].sort());
  const refusals = [];
  for (const download of candidate.downloads) {
    assert(download.path.startsWith('/api/lab/runs/' + run.id + '/preview-deliverables/'));
    for (const path of [download.path, download.file]) {
      for (const init of [{}, { method: 'HEAD' }, { headers: { Range: 'bytes=0-9' } }]) {
        const response = await probe(page, path, init);
        assert.equal(
          response.status,
          403,
          'Unreviewed preview bytes escaped the session consent gate.',
        );
        refusals.push({
          path,
          method: init.method ?? 'GET',
          range: !!init.headers,
          status: response.status,
        });
      }
    }
  }
  const challenge = await worker(page, {
    type: 'protected-pages:export-challenge',
    run_id: run.id,
  });
  const wrong = await worker(page, {
    type: 'protected-pages:export-consent',
    challenge: challenge.challenge,
    reviewer: 'Wrong digest acceptance fixture',
    consent: true,
    run_id: run.id,
    input_hash: run.input_hash,
    artifact_id: candidate.artifact_id,
    sha256: '0'.repeat(64),
    candidate_sha256: status.candidate_sha256,
  });
  assert.equal(wrong.status, 409);
  const reviewer = page.getByRole('textbox', { name: 'Preview reviewer', exact: true });
  const checkbox = page.getByRole('checkbox', {
    name: 'I consent to download the packages derived from this exact source archive.',
    exact: true,
  });
  const approve = page.getByRole('button', { name: 'Approve preview downloads', exact: true });
  assert(await approve.isDisabled());
  for (const role of roles)
    assert(
      await page
        .locator('[data-deliverable-id="' + role + '"]')
        .getByRole('button', { name: /^Download / })
        .isDisabled(),
    );
  await reviewer.fill('Project release acceptance');
  assert(await approve.isDisabled());
  await checkbox.check();
  await approve.click();
  const approved = await until(async () => {
    const value = await worker(page, { type: 'protected-pages:export-status', run_id: run.id });
    return value.receipt ? value : null;
  }, 'named exact preview consent');
  assert.equal(approved.receipt.scope, 'preview-session');
  assert.equal(approved.receipt.reviewer, 'Project release acceptance');
  for (const field of ['run_id', 'input_hash', 'artifact_id', 'sha256'])
    assert.equal(approved.receipt[field], candidate[field]);
  assert.equal(approved.receipt.candidate_sha256, status.candidate_sha256);
  assert.equal(approved.receipt.engineering_approved, false);
  assert.equal(approved.receipt.physical_testing, 'pending');
  evidence.downloads = await downloadPackages(page, candidate, run);
  await page.screenshot({
    path: resolve(output, 'approved-preview-deliveries.png'),
    fullPage: true,
  });
  await audit(page, 'named preview consent and five native deliveries');
  const other = otherProjects.find(
    (summary) => summary.id !== project.id && summary.state === 'succeeded',
  );
  if (other) {
    const next = await json(page, '/projects/' + other.id);
    const nextRun = next.runs.find(
      (run) => run.status === 'succeeded' && run.project_version === next.version,
    );
    const nextStatus = await worker(page, {
      type: 'protected-pages:export-status',
      run_id: nextRun.id,
    });
    assert(nextStatus.candidate && !nextStatus.receipt);
    assert.equal((await probe(page, nextStatus.candidate.downloads[0].path)).status, 403);
  }
  await page.reload();
  await page.getByRole('heading', { name: project.title, exact: true }).waitFor();
  const afterReload = await worker(page, { type: 'protected-pages:export-status', run_id: run.id });
  assert.equal(afterReload.receipt?.review_id, approved.receipt.review_id);
  assert.deepEqual(await json(page, '/runs/' + run.id), before);
  const deniedWrite = await probe(page, 'api/lab/projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert.equal(deniedWrite.status, 405);
  return {
    candidate,
    candidate_sha256: status.candidate_sha256,
    receipt: approved.receipt,
    preconsent_refusals: refusals,
    wrong_digest_rejected: wrong.status,
    different_run_stays_locked: !!other,
    same_tab_reload_retains_receipt: true,
    canonical_run_unchanged: true,
    mutation_status: deniedWrite.status,
  };
}

async function main() {
  await mkdir(output, { recursive: true });
  let browser, page, login;
  try {
    if (values.mode === 'protected') {
      assert(values.credentials, 'Protected mode requires --credentials PRIVATE_FILE.');
      login = await readCredentials(values.credentials);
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
    const writes = [],
      errors = [];
    context.on('request', (request) => {
      if (!['GET', 'HEAD'].includes(request.method()))
        writes.push({ method: request.method(), path: new URL(request.url()).pathname });
    });
    page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(base);
    if (login) {
      await page.getByLabel('Username', { exact: true }).fill(login.username);
      await page.getByLabel('Password', { exact: true }).fill(login.password);
      await until(
        () => page.getByRole('button', { name: 'Open design studio', exact: true }).isEnabled(),
        'preview login ready',
      );
      await page.getByRole('button', { name: 'Open design studio', exact: true }).click();
      await page.waitForFunction(
        () => !document.querySelector('[data-protected-login]') && document.querySelector('h1'),
      );
    }
    const projects = await json(page, '/projects');
    const selected = values.project
      ? projects.find((project) => project.id === values.project)
      : projects.find((project) => project.state === 'succeeded');
    assert(selected, 'No actual generated project is available.');
    const project = await json(page, '/projects/' + selected.id);
    if (values.mode === 'protected') {
      evidence.preview_export = await protectedDownloads(page, project, projects);
      await page.getByRole('button', { name: 'Sign out of preview', exact: true }).click();
      await page.getByLabel('Username', { exact: true }).waitFor();
      await page.getByLabel('Username', { exact: true }).fill(login.username);
      await page.getByLabel('Password', { exact: true }).fill(login.password);
      await until(
        () => page.getByRole('button', { name: 'Open design studio', exact: true }).isEnabled(),
        'new login ready',
      );
      await page.getByRole('button', { name: 'Open design studio', exact: true }).click();
      await page.waitForFunction(
        () => !document.querySelector('[data-protected-login]') && document.querySelector('h1'),
      );
      const reset = await worker(page, {
        type: 'protected-pages:export-status',
        run_id: evidence.preview_export.candidate.run_id,
      });
      assert.equal(reset.receipt, null);
      evidence.preview_export.logout_and_new_login_clear_receipt = true;
    }
    for (const summary of projects.filter((item) => item.state === 'succeeded')) {
      const actual = await json(page, '/projects/' + summary.id);
      evidence.inventory.push(await inventory(page, actual));
    }
    await page.screenshot({ path: resolve(output, 'component-inventory.png'), fullPage: true });
    await audit(page, 'actual per-board component inventory');
    evidence.reference = await referenceStudy(page, projects);
    if (values.mode === 'local') {
      await page.goto(base + '?project=' + project.id);
      await page.getByRole('heading', { name: project.title, exact: true }).waitFor();
      await page.getByRole('button', { name: 'Deliverables', exact: true }).click();
      const run = project.runs.find(
        (run) => run.status === 'succeeded' && run.project_version === project.version,
      );
      assert.equal(run.review.export, null);
      for (const role of roles)
        assert(
          await page
            .locator('[data-deliverable-id="' + role + '"]')
            .getByRole('button', { name: /^Download / })
            .isDisabled(),
        );
      assert.equal(writes.length, 0, 'Read-only local inspection attempted a write.');
      evidence.canonical_local_approvals_unchanged = true;
    }
    assert.deepEqual(errors, []);
    evidence.request_writes = writes;
    evidence.status = 'passed';
  } catch (error) {
    evidence.status = 'failed';
    let detail = error instanceof Error ? error.stack : String(error);
    for (const secret of login ? [login.username, login.password] : [])
      detail = detail.split(secret).join('[redacted]');
    evidence.error = detail;
    if (page && !(await page.locator('[data-protected-login]').count()))
      await page
        .screenshot({ path: resolve(output, 'failure.png'), fullPage: true })
        .catch(() => {});
    throw error;
  } finally {
    await writeFile(resolve(output, 'acceptance.json'), JSON.stringify(evidence, null, 2) + '\n');
    await browser?.close();
    console.log('Project release acceptance evidence: ' + resolve(output, 'acceptance.json'));
  }
}

// These exported independent oracles are also useful when reviewing staged
// output bytes before the final browser flow is available.
export { expectedInventory, inspectZip, downloadPackages };
await main();
