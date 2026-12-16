import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { spawnSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import { readCredentials } from '../protected-pages/lib.mjs';

const { values } = parseArgs({
  options: {
    origin: { type: 'string' },
    project: { type: 'string' },
    output: { type: 'string' },
    credentials: { type: 'string' },
    'transfer-timeout-ms': { type: 'string' },
    scope: { type: 'string', default: 'full' },
    role: { type: 'string' },
  },
});
assert(
  values.origin && values.project && values.output,
  'Use --origin URL --project ID --output ABSOLUTE_PATH [--credentials PRIVATE_FILE].',
);
const base = values.origin.replace(/\/?$/, '/');
const output = resolve(values.output);
assert(
  ['full', 'transfers', 'deliveries'].includes(values.scope),
  'Use --scope full|transfers|deliveries.',
);
assert(
  !values.role ||
    ['design', 'simulate', 'schematic', 'boq-bom', 'test-debug'].includes(values.role),
  'Use an indexed deliverable role.',
);
const transferTimeout = values['transfer-timeout-ms']
  ? Number(values['transfer-timeout-ms'])
  : null;
assert(
  transferTimeout === null ||
    (Number.isSafeInteger(transferTimeout) &&
      transferTimeout >= 30000 &&
      transferTimeout <= 900000),
  'Use a transfer budget between 30000 and 900000 milliseconds.',
);
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const evidence = {
  status: 'pending',
  scope: values.scope,
  role: values.role ?? null,
  origin: base,
  project_id: values.project,
  layouts: [],
  native_views: [],
  downloads: [],
  accessibility: [],
  errors: [],
  writes: [],
  transfer_timeout_ms: transferTimeout,
};
await mkdir(output, { recursive: true });
async function progress(phase, detail) {
  await writeFile(
    resolve(output, 'progress.json'),
    JSON.stringify({
      phase,
      detail,
      layouts: evidence.layouts.length,
      native_views: evidence.native_views.length,
      downloads: evidence.downloads.length,
      checked_at: new Date().toISOString(),
    }) + '\n',
  );
}
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const context = await browser.newContext({
  viewport: { width: 1440, height: 1000 },
  reducedMotion: 'reduce',
  acceptDownloads: true,
});
const page = await context.newPage();
page.on('pageerror', (error) => evidence.errors.push(error.message));
context.on('request', (request) => {
  if (!['GET', 'HEAD'].includes(request.method()))
    evidence.writes.push({ method: request.method(), path: new URL(request.url()).pathname });
});
async function until(test, label, timeout = 30000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await test()) return;
    await new Promise((done) => setTimeout(done, 80));
  }
  throw Error('Timed out: ' + label);
}
async function get(path) {
  return page.evaluate(async (url) => {
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok) throw Error('HTTP ' + response.status);
    return response.json();
  }, base + path);
}
async function tab(label) {
  await page
    .getByTestId('project-workflow')
    .getByRole('button', { name: label, exact: true })
    .click();
  await until(
    async () =>
      (await page.getByTestId('project-content').getAttribute('data-project-tab')) === label,
    'workflow ' + label,
  );
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  });
}
async function fillReview() {
  await page.getByLabel('Download reviewer', { exact: true }).fill('Independent release review');
  await page
    .getByRole('checkbox', {
      name: 'I consent to download these exact independent reference packages.',
      exact: true,
    })
    .check();
}
async function approve() {
  await fillReview();
  await page.getByRole('button', { name: 'Approve reference downloads', exact: true }).click();
  await until(
    async () => await page.locator('[data-deliverable-id] button').first().isEnabled(),
    'reference download consent',
  );
}
async function chooseBoard(label) {
  await choose('Reference board', label);
}
async function choose(label, option, expectedCount) {
  await page.getByRole('combobox', { name: label, exact: true }).click();
  const popup = page.locator('[data-lab-select-popup]').filter({ visible: true });
  await popup.getByRole('option').first().waitFor();
  if (expectedCount !== undefined)
    assert.equal(
      await popup.getByRole('option').count(),
      expectedCount,
      label + ' indexed choices',
    );
  await popup.getByRole('option', { name: option, exact: true }).click();
}
async function verifiedJson(artifact) {
  const result = await page.evaluate(
    async (url) => {
      const response = await fetch(url, { cache: 'no-store' });
      if (!response.ok) throw Error('HTTP ' + response.status);
      const bytes = await response.arrayBuffer();
      return {
        bytes: bytes.byteLength,
        sha256: Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (byte) =>
          byte.toString(16).padStart(2, '0'),
        ).join(''),
        value: JSON.parse(new TextDecoder().decode(bytes)),
      };
    },
    base + 'lab/neo-reference/' + artifact.path,
  );
  assert.equal(result.bytes, artifact.bytes);
  assert.equal(result.sha256, artifact.sha256);
  return result.value;
}
async function blockFetch(pathname) {
  await page.evaluate((path) => {
    const original = window.fetch;
    window.__neoOriginalFetch = original;
    window.__neoBlocked = false;
    window.__neoAbortObserved = false;
    window.fetch = async (...args) => {
      const url = new URL(
        typeof args[0] === 'string'
          ? args[0]
          : args[0] instanceof Request
            ? args[0].url
            : String(args[0]),
        location.href,
      );
      if (url.pathname.endsWith(path)) {
        window.__neoBlocked = true;
        const signal = args[1]?.signal ?? (args[0] instanceof Request ? args[0].signal : undefined);
        await new Promise((resolve, reject) => {
          window.__neoReleaseBlocked = resolve;
          const abort = () => {
            window.__neoAbortObserved = true;
            reject(new DOMException('Acceptance cancellation', 'AbortError'));
          };
          if (signal?.aborted) abort();
          else signal?.addEventListener('abort', abort, { once: true });
        });
      }
      return original(...args);
    };
  }, pathname);
}
async function restoreFetch() {
  await page.evaluate(() => {
    window.fetch = window.__neoOriginalFetch;
    window.__neoReleaseBlocked?.();
    delete window.__neoOriginalFetch;
    delete window.__neoReleaseBlocked;
  });
}
async function assertUnmountCancellation(label, unexpectedDownloads) {
  await until(() => page.evaluate(() => window.__neoBlocked === true), label + ' started');
  await tab('Design');
  await until(
    () => page.evaluate(() => window.__neoAbortObserved === true),
    label + ' unmount cancellation',
  );
  await restoreFetch();
  assert.equal(unexpectedDownloads.length, 0, label + ' must not save after leaving Deliverables.');
  await tab('Deliverables');
  assert.equal(await page.locator('[data-deliverable-id] button').first().isEnabled(), false);
}
async function changeProjectAfterFetch(pathname, projectId, mode) {
  await page.evaluate(
    ({ path, id, mode }) => {
      const original = window.fetch;
      window.__neoOriginalFetch = original;
      window.__neoMemberFetched = false;
      window.fetch = async (...args) => {
        const response = await original(...args);
        const url = new URL(
          typeof args[0] === 'string'
            ? args[0]
            : args[0] instanceof Request
              ? args[0].url
              : String(args[0]),
          location.href,
        );
        if (url.pathname.endsWith(path) && response.ok) window.__neoMemberFetched = true;
        if (
          window.__neoMemberFetched &&
          url.pathname.endsWith('/api/lab/projects/' + id) &&
          response.ok
        ) {
          const body = await response.json();
          if (mode === 'version') body.version += 1;
          else
            body.request.documents.find((item) => item.id === 'neo-reference-design-basis').text +=
              '\nAcceptance stale source fixture';
          return new Response(JSON.stringify(body), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return response;
      };
    },
    { path: pathname, id: projectId, mode },
  );
}
async function layout(label, width) {
  const result = await page.evaluate(() => {
    const rect = (element) => {
      const r = element.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right };
    };
    return {
      document: document.documentElement.scrollWidth,
      viewport: innerWidth,
      frame: rect(document.querySelector('[data-testid="project-frame"]')),
      content: rect(document.querySelector('[data-testid="project-content"]')),
    };
  });
  assert(result.document <= width + 1, label + ' horizontal overflow');
  assert(result.frame.width > Math.min(300, width - 32), label + ' collapsed project frame');
  assert(result.content.right <= width + 1, label + ' clipped workflow');
  evidence.layouts.push({ label, width, ...result });
}
async function audit(label) {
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
      targets: nodes.map((node) => node.target),
    })),
  );
  evidence.accessibility.push({ label, violations });
  assert.equal(
    violations.length,
    0,
    label + ' accessibility violations: ' + JSON.stringify(violations),
  );
}
try {
  await page.goto(base);
  if (values.credentials) {
    const credentials = await readCredentials(values.credentials);
    await page.getByLabel('Username', { exact: true }).fill(credentials.username);
    await page.getByLabel('Password', { exact: true }).fill(credentials.password);
    await until(
      () => page.getByRole('button', { name: 'Open design studio', exact: true }).isEnabled(),
      'login ready',
    );
    await page.getByRole('button', { name: 'Open design studio', exact: true }).click();
    await until(
      async () => (await page.locator('[data-protected-login]').count()) === 0,
      'protected sign-in',
    );
  }
  const project = await get('api/lab/projects/' + encodeURIComponent(values.project));
  const manifest = await get('lab/neo-reference/manifest.json');
  evidence.manifest_bytes = await page.evaluate(async (url) => {
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok) throw Error('HTTP ' + response.status);
    return (await response.arrayBuffer()).byteLength;
  }, base + 'lab/neo-reference/manifest.json');
  assert.equal(project.kind, 'reference_design');
  assert.equal(project.runs.length, 0);
  assert.equal(manifest.engineering_approved, false);
  assert.equal(manifest.manufacturing_status, 'blocked');
  const basis = project.request.documents.find((item) => item.id === 'neo-reference-design-basis');
  assert.equal(hash(Buffer.from(basis.text)), manifest.source_basis.text_sha256);
  evidence.revision = manifest.revision;
  await page.goto(base + '?project=' + encodeURIComponent(values.project));
  await page.getByRole('heading', { name: project.title, exact: true }).waitFor();
  await page.getByRole('combobox', { name: 'Reference board', exact: true }).waitFor();
  const tabs = ['Design', 'Requirements', 'Agent plan', 'Execution', 'Deliverables'];
  for (const width of values.scope === 'full' ? [390, 768, 1440, 2560] : []) {
    await page.setViewportSize({ width, height: 1000 });
    for (const label of tabs) {
      await tab(label);
      await layout(label, width);
      if ([390, 1440].includes(width)) await audit(label + '@' + width);
      await progress('layouts', label + '@' + width);
    }
  }
  for (const width of values.scope === 'full' ? [390, 1440] : []) {
    await page.setViewportSize({ width, height: 1000 });
    await tab('Design');
    for (const board of manifest.boards) {
      await chooseBoard(board.label);
      for (const [kind, label] of [
        ['schematic', 'Native schematic'],
        ['pcb', 'PCB layout'],
        ['pcb_back', 'PCB layout'],
        ['assembly', 'Board 3D'],
      ]) {
        const artifact = manifest.artifacts.find(
          (item) => item.board_id === board.id && item.preview_kind === kind,
        );
        await page.getByRole('tab', { name: label, exact: true }).click();
        if (kind === 'pcb' || kind === 'pcb_back')
          await choose('PCB copper side', kind === 'pcb' ? 'Top copper' : 'Bottom copper');
        if (!artifact) {
          await page.getByTestId('neo-preview-pending').waitFor();
          evidence.native_views.push({ board: board.id, kind, width, status: 'explicit_pending' });
          continue;
        }
        const preview = page.getByTestId('neo-native-preview');
        await until(
          async () => (await preview.getAttribute('data-artifact-sha256')) === artifact.sha256,
          'indexed native identity',
        );
        if (kind === 'assembly')
          await until(
            async () =>
              (await preview.locator('canvas').count()) === 1 &&
              !(await preview.locator('.dv-scene-loading').count()),
            'native3D ready',
            60000,
          );
        else
          await until(
            async () =>
              await preview
                .locator('img')
                .evaluateAll(
                  (images) =>
                    images.length === 1 &&
                    images.every((image) => image.complete && image.naturalWidth > 0),
                ),
            'native SVG ready',
          );
        assert.equal(await preview.getByRole('alert').count(), 0, 'native rendering error');
        const box = await preview.boundingBox();
        assert(box.width > 250 && box.height >= 400, 'native viewport collapsed');
        const rendered = await preview.evaluate(async (surface) => {
          const image = surface.querySelector('img');
          const url =
            image?.src ??
            surface.querySelector('[data-source-url]')?.getAttribute('data-source-url');
          if (!url?.startsWith('blob:'))
            throw Error('Native renderer must use checked local bytes.');
          const bytes = await (await fetch(url)).arrayBuffer();
          const sha256 = Array.from(
            new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
            (byte) => byte.toString(16).padStart(2, '0'),
          ).join('');
          return { sha256, bytes: bytes.byteLength };
        });
        assert.equal(rendered.sha256, artifact.sha256);
        assert.equal(rendered.bytes, artifact.bytes);
        let focus = null;
        if (kind === 'schematic' && artifact.regions_artifact_id) {
          const descriptor = manifest.artifacts.find(
            (item) => item.id === artifact.regions_artifact_id,
          );
          assert(descriptor, 'Schematic regions must be indexed.');
          const index = await verifiedJson(descriptor);
          assert.equal(index.board_id, board.id);
          assert.equal(index.preview_sha256, artifact.sha256);
          const native = manifest.artifacts.find(
            (item) => item.board_id === board.id && item.artifact_role === 'native-schematic',
          );
          assert(native, 'Schematic regions need their actual source.');
          assert.equal(index.schematic_sha256, native.sha256);
          const surface = preview.getByRole('region', { name: 'Native SVG drawing', exact: true });
          if (index.default_region_id)
            await until(
              async () =>
                (await surface.getAttribute('data-focus-region')) === index.default_region_id,
              'producer default schematic focus',
            );
          const selected =
            index.regions.find((item) => item.id !== index.default_region_id) ?? index.regions[0];
          assert(selected, 'Native source index must declare at least one real region.');
          await choose('Schematic region', selected.title);
          await until(
            async () => (await surface.getAttribute('data-focus-region')) === selected.id,
            'selected native schematic region',
          );
          focus = {
            index_sha256: descriptor.sha256,
            default_region_id: index.default_region_id,
            selected_region_id: selected.id,
            references: selected.references,
          };
        }
        await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
        await page.getByRole('button', { name: 'Fit', exact: true }).click();
        let pan = null;
        if (kind !== 'assembly') {
          const surface = preview.getByRole('region', { name: 'Native SVG drawing', exact: true });
          await until(
            async () => (await surface.getAttribute('data-focus-region')) === 'overview',
            'full-sheet Fit',
          );
          await surface.scrollIntoViewIfNeeded();
          const original = await surface.locator('img').evaluate((image) => ({
            left: parseFloat(image.style.left),
            top: parseFloat(image.style.top),
          }));
          const area = await surface.boundingBox();
          assert(area && area.width > 200 && area.height > 200);
          const x = area.x + area.width * 0.45,
            y = area.y + area.height * 0.5;
          await page.mouse.move(x, y);
          await page.mouse.down();
          await page.mouse.move(x + 31, y + 23, { steps: 4 });
          await page.mouse.up();
          await until(async () => {
            const moved = await surface.locator('img').evaluate((image) => ({
              left: parseFloat(image.style.left),
              top: parseFloat(image.style.top),
            }));
            return (
              Math.abs(moved.left - original.left) > 15 && Math.abs(moved.top - original.top) > 10
            );
          }, 'native SVG pointer pan');
          pan = await surface.locator('img').evaluate((image) => ({
            left: parseFloat(image.style.left),
            top: parseFloat(image.style.top),
          }));
          await page.getByRole('button', { name: 'Fit', exact: true }).click();
          await until(
            async () => (await surface.getAttribute('data-focus-region')) === 'overview',
            'restore native Fit',
          );
        }
        evidence.native_views.push({
          board: board.id,
          kind,
          width,
          sha256: artifact.sha256,
          box,
          status: 'rendered',
          focus,
          pan,
        });
        await progress('native', board.id + '/' + kind + '@' + width);
      }
    }
    await page.screenshot({ path: resolve(output, 'native-' + width + '.png'), fullPage: true });
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  if (values.scope !== 'deliveries') {
    const executionRequests = [];
    const recordExecutionRequest = (request) => executionRequests.push(request.url());
    page.on('request', recordExecutionRequest);
    await tab('Execution');
    const evidenceBrowsers = page.getByTestId('neo-evidence-browser');
    assert.equal(await evidenceBrowsers.count(), 3);
    for (const list of await evidenceBrowsers.all())
      assert((await list.getByTestId('neo-evidence-row').count()) <= 12);
    for (const list of await page.getByTestId('neo-metric-browser').all())
      assert((await list.locator('article').count()) <= 18);
    const indexed = evidenceBrowsers.first();
    const firstEvidence = indexed.getByTestId('neo-evidence-row').first();
    const firstId = await firstEvidence.getAttribute('data-artifact-id');
    const firstArtifact = manifest.artifacts.find((item) => item.id === firstId);
    assert(firstArtifact);
    const firstPath = new URL('lab/neo-reference/' + firstArtifact.path, base).pathname;
    assert(!executionRequests.some((url) => new URL(url).pathname === firstPath));
    assert.equal(await firstEvidence.locator('pre').count(), 0);
    await firstEvidence.locator('summary').click();
    await until(
      async () =>
        (await firstEvidence.innerText()).includes(
          'Verified ' + firstArtifact.bytes.toLocaleString('en') + ' bytes',
        ),
      'lazy checked evidence inspection',
    );
    await firstEvidence.locator('summary').click();
    await until(async () => (await firstEvidence.locator('pre').count()) === 0, 'evidence cleanup');
    await indexed.getByRole('button', { name: 'Next engineering evidence', exact: true }).click();
    assert.notEqual(
      await indexed.getByTestId('neo-evidence-row').first().getAttribute('data-artifact-id'),
      firstId,
    );
    const lastEvidence = manifest.artifacts.find(
      (item) => item.id === manifest.sections.evidence.at(-1),
    );
    await indexed.getByRole('searchbox').fill(lastEvidence.source_path);
    await indexed.locator('[data-artifact-id="' + lastEvidence.id + '"]').waitFor();
    await indexed.getByRole('searchbox').fill('');
    const metrics = page.getByTestId('neo-metric-browser').first();
    const firstMetric = await metrics.locator('article').first().innerText();
    await metrics.getByRole('button', { name: 'Next switching metrics', exact: true }).click();
    assert.notEqual(await metrics.locator('article').first().innerText(), firstMetric);
    const summaryArtifact = manifest.artifacts.find((item) => item.id === manifest.ui_summary);
    const summary = await get('lab/neo-reference/' + summaryArtifact.path);
    const secondPlot = manifest.artifacts.find(
      (item) => item.id === summary.simulation.waveforms[1],
    );
    await page.getByRole('combobox', { name: 'Switching waveform', exact: true }).click();
    await page
      .locator('[data-lab-select-popup]')
      .filter({ visible: true })
      .getByRole('option', {
        name: secondPlot.source_path.replace('engineering/projects/neo-reference/', ''),
        exact: true,
      })
      .click();
    await until(
      async () =>
        (await page.getByAltText('Recorded simulation waveform ' + secondPlot.id).count()) === 1,
      'selected exact waveform',
    );
    page.off('request', recordExecutionRequest);
    evidence.execution_navigation = {
      lazy_evidence: firstId,
      last_searchable_evidence: lastEvidence.id,
      bounded_pages: true,
      switching_waveform: secondPlot.id,
    };
    await progress('evidence', 'Verifying all indexed report bytes');
    await page.getByRole('button', { name: 'Verify evidence files', exact: true }).click();
    await until(
      async () => {
        const alerts = (await page.getByRole('alert').allTextContents())
          .map((text) => text.trim())
          .filter(Boolean);
        if (alerts.length) throw Error('Evidence inspection: ' + alerts.join('; '));
        return page.getByTestId('neo-evidence-result').isVisible();
      },
      'complete indexed evidence inspection',
      transferTimeout ?? 60000,
    );
    evidence.evidence_verification = await page.getByTestId('neo-evidence-result').innerText();
  }
  await tab('Deliverables');
  assert.equal(await page.locator('[data-deliverable-id]').count(), 5);
  for (const button of await page.locator('[data-deliverable-id] button').all())
    assert.equal(await button.isEnabled(), false);
  await approve();
  for (const role of manifest.roles.filter((item) => !values.role || item.id === values.role)) {
    await progress('downloads', role.id);
    const card = page.locator('[data-deliverable-id="' + role.id + '"]');
    const pending = page.waitForEvent('download', { timeout: transferTimeout ?? 90000 });
    await card.getByRole('button', { name: 'Download ' + role.label, exact: true }).click();
    const download = await pending;
    const path = resolve(output, role.filename);
    await download.saveAs(path);
    const bytes = await readFile(path);
    assert.equal(bytes.length, role.bytes);
    assert.equal(hash(bytes), role.sha256);
    const expected = resolve(output, role.id + '-expected.json');
    await writeFile(expected, JSON.stringify(role.files));
    const check = spawnSync(
      'python3',
      [
        '-c',
        'import sys,json,zipfile,hashlib; z=zipfile.ZipFile(sys.argv[1]); m=json.load(open(sys.argv[2])); assert z.testzip() is None; assert sorted(z.namelist())==sorted(i["archive_path"] for i in m); [None for i in m if len(z.read(i["archive_path"]))==i["bytes"] and hashlib.sha256(z.read(i["archive_path"])).hexdigest()==i["sha256"] or (_ for _ in ()).throw(ValueError("member identity"))]; print(len(m))',
        path,
        expected,
      ],
      { encoding: 'utf8' },
    );
    assert.equal(check.status, 0, check.stderr);
    evidence.downloads.push({
      id: role.id,
      bytes: bytes.length,
      sha256: role.sha256,
      members: Number(check.stdout.trim()),
    });
  }
  const traceButton = page.getByTestId('neo-solver-trace-download');
  const traceRecords = manifest.artifacts.filter((item) =>
    /^engineering\/projects\/neo-reference\/simulation\/.+\.tsv\.gz$/.test(item.source_path),
  );
  assert(
    traceRecords.length > 0,
    'The actual switching reference must retain its indexed raw solver traces.',
  );
  assert.equal(
    await traceButton.count(),
    1,
    'Indexed solver traces need their reviewed download control.',
  );
  const initialTraceId = await traceButton.getAttribute('data-artifact-id');
  const selectedTrace = traceRecords.find((item) => item.id !== initialTraceId);
  assert(selectedTrace, 'The actual multi-case dataset must allow choosing a second solver trace.');
  await choose(
    'Additional solver trace',
    selectedTrace.source_path.replace('engineering/projects/neo-reference/simulation/', ''),
    traceRecords.length,
  );
  await until(
    async () => (await traceButton.getAttribute('data-artifact-id')) === selectedTrace.id,
    'second indexed trace selection',
  );
  assert.equal(await traceButton.getAttribute('data-artifact-sha256'), selectedTrace.sha256);
  assert.equal(Number(await traceButton.getAttribute('data-artifact-bytes')), selectedTrace.bytes);
  assert.equal(
    await traceButton.isEnabled(),
    true,
    'Selecting a trace retains the exact whole-release consent.',
  );
  {
    const artifact = selectedTrace;
    const pending = page.waitForEvent('download', { timeout: 90000 });
    await traceButton.click();
    const download = await pending;
    const path = resolve(output, 'selected-solver-trace.tsv.gz');
    await download.saveAs(path);
    const bytes = await readFile(path);
    assert.equal(bytes.length, artifact.bytes);
    assert.equal(hash(bytes), artifact.sha256);
    evidence.additional_trace = {
      id: artifact.id,
      initial_id: initialTraceId,
      indexed_count: traceRecords.length,
      bytes: bytes.length,
      sha256: artifact.sha256,
    };
  }
  await page.reload();
  await page.getByRole('heading', { name: project.title, exact: true }).waitFor();
  await tab('Deliverables');
  assert.equal(await page.locator('[data-deliverable-id] button').first().isEnabled(), false);
  evidence.reload_revoked_consent = true;
  const member = manifest.roles
    .find((role) => role.id === 'design')
    .files.find((item) => item.archive_path.endsWith('.kicad_pcb'));
  assert(member, 'Design package must contain actual editable native PCB bytes.');
  const unexpectedDownloads = [];
  const catchUnexpectedDownload = (download) =>
    unexpectedDownloads.push(download.suggestedFilename());
  page.on('download', catchUnexpectedDownload);

  await blockFetch('/api/lab/projects/' + project.id);
  await fillReview();
  await page.getByRole('button', { name: 'Approve reference downloads', exact: true }).click();
  await assertUnmountCancellation('In-flight named approval', unexpectedDownloads);
  evidence.leaving_view_aborted_approval = true;

  await approve();
  await blockFetch('/lab/neo-reference/' + member.path);
  await page
    .locator('[data-deliverable-id="design"]')
    .getByRole('button', { name: 'Download Design', exact: true })
    .click();
  await assertUnmountCancellation('Native ZIP transfer', unexpectedDownloads);
  evidence.leaving_view_aborted_transfer = true;

  await approve();
  await choose(
    'Additional solver trace',
    selectedTrace.source_path.replace('engineering/projects/neo-reference/simulation/', ''),
  );
  await blockFetch('/lab/neo-reference/' + selectedTrace.path);
  await traceButton.click();
  await assertUnmountCancellation('Individual solver trace transfer', unexpectedDownloads);
  evidence.leaving_view_aborted_trace = true;

  await approve();
  await changeProjectAfterFetch('/lab/neo-reference/' + member.path, project.id, 'version');
  await page
    .locator('[data-deliverable-id="design"]')
    .getByRole('button', { name: 'Download Design', exact: true })
    .click();
  await until(
    async () => (await page.getByRole('alert').filter({ hasText: 'changed' }).count()) > 0,
    'stale project during ZIP transfer rejection',
    90000,
  );
  assert.equal(await page.locator('[data-deliverable-id] button').first().isEnabled(), false);
  await restoreFetch();
  evidence.stale_version_revoked_consent = true;
  evidence.stale_version_during_transfer_rejected = true;
  assert.equal(
    unexpectedDownloads.length,
    0,
    'A version change during transfer must not save stale bytes.',
  );

  await approve();
  await choose(
    'Additional solver trace',
    selectedTrace.source_path.replace('engineering/projects/neo-reference/simulation/', ''),
  );
  await changeProjectAfterFetch('/lab/neo-reference/' + selectedTrace.path, project.id, 'source');
  await traceButton.click();
  await until(
    async () => (await page.getByRole('alert').filter({ hasText: 'basis differs' }).count()) > 0,
    'stale source during trace transfer rejection',
    90000,
  );
  assert.equal(await traceButton.isEnabled(), false);
  await restoreFetch();
  evidence.stale_source_during_trace_transfer_rejected = true;
  assert.equal(
    unexpectedDownloads.length,
    0,
    'A source change during transfer must not save stale trace bytes.',
  );
  page.off('download', catchUnexpectedDownload);
  assert.equal(evidence.errors.length, 0, JSON.stringify(evidence.errors));
  assert.equal(evidence.writes.length, 0, JSON.stringify(evidence.writes));
  evidence.status = 'passed';
} catch (error) {
  evidence.status = 'failed';
  evidence.failure = error instanceof Error ? error.message : String(error);
  process.exitCode = 1;
  await page.screenshot({ path: resolve(output, 'failure.png'), fullPage: true }).catch(() => {});
} finally {
  await writeFile(resolve(output, 'acceptance.json'), JSON.stringify(evidence, null, 2) + '\n');
  await browser.close();
}
console.log(
  JSON.stringify(
    {
      status: evidence.status,
      layouts: evidence.layouts.length,
      native_views: evidence.native_views.length,
      downloads: evidence.downloads.length,
      audits: evidence.accessibility.length,
      failure: evidence.failure,
    },
    null,
    2,
  ),
);
