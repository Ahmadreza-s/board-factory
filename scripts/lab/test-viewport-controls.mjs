import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { setTimeout as delay } from 'node:timers/promises';

// Read-only UI acceptance against an existing real native project. No job/approval writes.
const origin = process.env.BOARD_FACTORY_VIEWPORT_ORIGIN || 'http://127.0.0.1:4173';
const output = resolve(
  process.env.BOARD_FACTORY_VIEWPORT_OUTPUT || 'dist/lab/viewport-control-tests/' + randomUUID(),
);
async function json(path) {
  const response = await fetch(origin + '/api/lab' + path);
  if (!response.ok) throw Error('Read-only viewport fixture unavailable: ' + response.status);
  return response.json();
}
const projects = await json('/projects');
const summary = projects.find((project) => project.state === 'succeeded');
assert(summary, 'Generate a real native project before running this acceptance.');
const project = await json('/projects/' + summary.id);
const run = project.runs.find((item) => item.status === 'succeeded');
assert(
  run && project.assessment?.design && project.assessment.design.revision === run.design_revision,
);
const fixture = { design: project.assessment.design, run, briefVersion: project.version };
await mkdir(output, { recursive: true });
await build({
  stdin: {
    contents: `import React from 'react';import {createRoot} from 'react-dom/client';import {DesignViewport} from './src/lab/DesignViewport';import './src/app/globals.css';const fixture=${JSON.stringify(fixture)};createRoot(document.getElementById('root')).render(<main style={{padding:24}}><h1 style={{fontSize:22,marginBottom:16}}>Viewport primitive acceptance</h1><DesignViewport {...fixture}/></main>);`,
    resolveDir: process.cwd(),
    sourcefile: 'actual-viewport-acceptance.tsx',
    loader: 'tsx',
  },
  bundle: true,
  format: 'esm',
  platform: 'browser',
  jsx: 'automatic',
  define: {
    'process.env.NODE_ENV': '"production"',
    'process.env.NEXT_PUBLIC_BASE_PATH': '""',
    'process.env.NEXT_PUBLIC_LAB_PREVIEW': '"0"',
  },
  outfile: resolve(output, 'client.js'),
});
await writeFile(
  resolve(output, 'index.html'),
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Actual viewport controls</title><link rel="stylesheet" href="/client.css"></head><body><div id="root"></div><script type="module" src="/client.js"></script></body></html>',
);
const server = createServer(async (request, response) => {
  const path = new URL(request.url, 'http://localhost').pathname;
  if (request.method !== 'GET') {
    response.writeHead(405).end();
    return;
  }
  if (path.startsWith('/api/lab/')) {
    const target = await fetch(origin + path);
    response.writeHead(
      target.status,
      Object.fromEntries(
        [...target.headers].filter(([key]) =>
          ['content-type', 'content-length', 'etag', 'x-lab-preview'].includes(key),
        ),
      ),
    );
    response.end(Buffer.from(await target.arrayBuffer()));
    return;
  }
  const name = path === '/' ? 'index.html' : path.slice(1);
  if (!['index.html', 'client.js', 'client.css'].includes(name)) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, {
    'Content-Type': name.endsWith('.js')
      ? 'application/javascript'
      : name.endsWith('.css')
        ? 'text/css'
        : 'text/html',
  });
  response.end(await readFile(resolve(output, name)));
}).listen(0, '127.0.0.1');
await once(server, 'listening');
let browser;
let page;
async function until(test, description) {
  for (let index = 0; index < 80; index++) {
    if (await test()) return;
    await delay(50);
  }
  throw Error('Timed out: ' + description);
}
const audits = [];
try {
  browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  page = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
    reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(15000);
  await page.addInitScript(() => {
    window.viewportFocusTrace = [];
    document.addEventListener('focusin', (event) => {
      window.viewportFocusTrace.push({
        type: 'focusin',
        time: performance.now(),
        target: event.target.outerHTML?.slice(0, 700),
      });
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape')
        window.viewportFocusTrace.push({
          type: 'escape',
          time: performance.now(),
          target: event.target.outerHTML?.slice(0, 700),
        });
    });
  });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('http://127.0.0.1:' + server.address().port);
  await page.getByRole('region', { name: 'Engineering design viewport', exact: true }).waitFor();
  const pcbTab = page.getByRole('tab', { name: 'Preview PCB', exact: true });
  await pcbTab.click();
  await page.getByRole('img', { name: 'Native PCB preview', exact: true }).waitFor();
  await pcbTab.focus();
  await pcbTab.press('ArrowRight');
  await until(
    () =>
      page
        .getByRole('tab', { name: 'Preview schematic', exact: true })
        .getAttribute('aria-selected')
        .then((value) => value === 'true'),
    'Base UI arrow tab activation',
  );
  await page.keyboard.press('End');
  await until(
    () =>
      page
        .getByRole('tab', { name: 'Enclosure tray', exact: true })
        .getAttribute('aria-selected')
        .then((value) => value === 'true'),
    'Base UI End tab activation',
  );
  await page.keyboard.press('Home');
  await until(
    () =>
      page
        .getByRole('tab', { name: 'Board 3D', exact: true })
        .getAttribute('aria-selected')
        .then((value) => value === 'true'),
    'Base UI Home tab activation',
  );
  await pcbTab.click();
  const expand = page.getByRole('button', { name: 'Expand design viewport', exact: true });
  await expand.click();
  const dialog = page.getByRole('dialog', { name: 'Engineering design viewport', exact: true });
  await dialog.waitFor();
  assert.equal(
    await page.getByRole('region', { name: 'Engineering design viewport', exact: true }).count(),
    1,
  );
  const component = dialog.getByRole('combobox', { name: 'Inspect component', exact: true });
  await component.click();
  const query = page.getByRole('combobox', { name: 'Search Component', exact: true });
  await query.fill('STM32F030');
  await page.getByRole('option', { name: /^U1\b/ }).waitFor();
  await query.press('Escape');
  assert(await dialog.isVisible());
  await until(
    () => component.evaluate((element) => document.activeElement === element),
    'nested component focus return',
  );
  await component.click();
  await query.fill('R1');
  await page.getByRole('option', { name: /^R1\b/ }).waitFor();
  await query.press('ArrowDown');
  await query.press('Enter');
  await until(
    () => component.innerText().then((text) => text.startsWith('R1 ·')),
    'different component selected',
  );
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  await until(
    () => component.evaluate((element) => document.activeElement === element),
    'different component selection focus return',
  );
  await dialog.getByRole('tab', { name: 'Board 3D', exact: true }).click();
  for (const [reference, method] of [
    ['U1', 'keyboard'],
    ['R1', 'keyboard'],
    ['U1', 'pointer'],
    ['R1', 'pointer'],
  ]) {
    await component.click();
    await query.fill(reference);
    const option = page.getByRole('option', { name: new RegExp('^' + reference + '\\b') });
    await option.waitFor();
    if (method === 'pointer') await option.click();
    else {
      await query.press('ArrowDown');
      await query.press('Enter');
    }
    await until(
      () => component.innerText().then((text) => text.startsWith(reference + ' ·')),
      'different 3D component selected: ' + reference,
    );
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    );
    await until(
      () => component.evaluate((element) => document.activeElement === element),
      'different 3D component selection focus return: ' + reference,
    );
  }
  const net = dialog.getByRole('combobox', { name: 'Highlight net', exact: true });
  await net.focus();
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  assert(await net.evaluate((element) => document.activeElement === element));
  await dialog.getByRole('tab', { name: 'Preview PCB', exact: true }).click();
  const side = dialog.getByRole('combobox', { name: 'PCB side', exact: true });
  await side.click();
  await page.getByRole('option', { name: 'Bottom (rear view)', exact: true }).click();
  await dialog.getByRole('img', { name: 'Native PCB bottom preview', exact: true }).waitFor();
  await side.click();
  await page.getByRole('option', { name: 'Bottom (rear view)', exact: true }).waitFor();
  await page.addScriptTag({ path: resolve('node_modules/axe-core/axe.min.js') });
  const audit = await page.evaluate(async () => {
    const guards = document.querySelectorAll('[data-base-ui-focus-guard]').length;
    const result = await window.axe.run(
      { exclude: [['[data-base-ui-focus-guard]']] },
      { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } },
    );
    return {
      guard_count: guards,
      violations: result.violations.map((item) => ({
        id: item.id,
        targets: item.nodes.map((node) => node.target),
      })),
    };
  });
  audits.push(audit);
  assert.deepEqual(audit.violations, []);
  await page.keyboard.press('Escape');
  assert(await dialog.isVisible());
  await until(
    () => side.evaluate((element) => document.activeElement === element),
    'nested PCB side focus return',
  );
  await side.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await until(
    () => expand.evaluate((element) => document.activeElement === element),
    'parent dialog focus return',
  );
  await expand.click();
  await dialog.waitFor();
  await dialog.getByRole('button', { name: 'Collapse design viewport', exact: true }).click();
  await until(
    () => expand.evaluate((element) => document.activeElement === element),
    'collapse action focus return',
  );
  assert.equal(await pcbTab.getAttribute('aria-selected'), 'true');
  await page.screenshot({ path: resolve(output, 'actual-viewport.png'), fullPage: true });
  assert.deepEqual(errors, []);
  await writeFile(
    resolve(output, 'acceptance.json'),
    JSON.stringify(
      {
        status: 'passed',
        project_id: project.id,
        run_id: run.id,
        native_design_revision: run.design_revision,
        actual_native_files: true,
        base_ui_tab_navigation: true,
        expanded_dialog_nested_search: true,
        different_component_selection_focus_preserved: true,
        different_3d_component_selection_focus_preserved: true,
        pointer_and_keyboard_component_selection: true,
        neighboring_field_focus_respected: true,
        expanded_dialog_layer_select: true,
        child_escape_preserves_parent: true,
        parent_escape_and_collapse_focus_restore: true,
        view_selection_preserved: true,
        audits,
      },
      null,
      2,
    ) + '\n',
  );
  console.log('Actual viewport primitive acceptance passed: ' + resolve(output, 'acceptance.json'));
} catch (error) {
  if (page) {
    await writeFile(resolve(output, 'failure.html'), await page.content());
    await writeFile(
      resolve(output, 'failure-focus.json'),
      JSON.stringify(
        await page.evaluate(() => ({
          active_element: document.activeElement.outerHTML,
          focus_trace: window.viewportFocusTrace,
        })),
        null,
        2,
      ),
    );
  }
  console.error('Actual viewport failure evidence: ' + output);
  throw error;
} finally {
  await browser?.close();
  await new Promise((done) => server.close(done));
}
