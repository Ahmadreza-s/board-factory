import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { setTimeout as delay } from 'node:timers/promises';

const root = resolve('.');
const scratch = resolve(
  process.env.BOARD_FACTORY_CONTROL_OUTPUT || 'dist/lab/control-tests/' + randomUUID(),
);
await mkdir(scratch, { recursive: true });
await build({
  stdin: {
    contents: `import React, {useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {LabSelect,SearchSelect} from './src/lab/ui/Select';
import {LibraryCandidates} from './src/lab/LibraryCandidates';
import {Dialog} from '@base-ui/react/dialog';
const parts=[{value:'U1',label:'U1 · STM32 controller',description:'STM32F030K6T6TR · LQFP32',group:'Controllers'},
{value:'U2',label:'U2 · unavailable regulator',description:'Not currently reviewed',group:'Controllers',disabled:true},
...Array.from({length:45},(_,i)=>({value:'R'+(i+1),label:'R'+(i+1)+' · Series resistor',description:i===44?'RC filter · last selectable part':'Reviewed passive component',group:'Passives'}))];
function Fixture(){
 const [part,setPart]=useState('U1');const [mode,setMode]=useState('local');const [expanded,setExpanded]=useState(false);const modal=useRef(null);
 const [project,setProject]=useState('reference');
 const [layer,setLayer]=useState('both');const expandTrigger=useRef(null);
 const [refreshTick,setRefreshTick]=useState(0);useEffect(()=>{const timer=setInterval(()=>setRefreshTick(t=>t+1),100);return()=>clearInterval(timer)},[]);
 return <><header data-refresh-tick={refreshTick} style={{padding:'16px',background:'white',width:'min(400px,100%)'}}><SearchSelect label='Switch project' labelHidden value={project} onValueChange={setProject} options={[{value:'reference',label:'Sensor & Control'},{value:'draft',label:'STM32 project with unsaved local edits'},{value:'dual',label:'Dual acquisition'}].map(option=>({...option,description:'Brief v1 · Ready'}))}/><output aria-label='Selected project'>{project}</output></header><main><h1>Selection controls</h1><p>Isolated control acceptance fixture.</p><div className='grid'>
 <section><LabSelect label='Planning mode' value={mode} onValueChange={setMode} options={[{value:'local',label:'Reviewed local rules',description:'Available without an account'},{value:'openai',label:'Cloud planner',description:'Requires provider configuration',disabled:true},{value:'strict',label:'Strict local rules'}]}/><output aria-label='Selected planning mode'>{mode}</output></section>
 <section><SearchSelect label='Component' ariaLabel='Inspect component' value={part} onValueChange={setPart} options={parts} clearable/><output aria-label='Selected component'>{part||'none'}</output></section>
 <section className='dark'><SearchSelect label='Signal net' value='ADC0' onValueChange={()=>{}} variant='dark' options={[{value:'ADC0',label:'ADC0',description:'2 pins · Sensor input'},{value:'GND',label:'GND',description:'Ground reference'}]}/></section>
 <section><SearchSelect label='Empty source' value='' onValueChange={()=>{}} options={[]} emptyText='No reviewed components found'/></section>
 <section><LabSelect label='Loading source' value='' onValueChange={()=>{}} options={[]} loading/></section>
 <section><LabSelect label='Invalid source' value='' onValueChange={()=>{}} options={[]} error='Choose a reviewed source'/></section>
 </div><button onClick={()=>modal.current.showModal()}>Open native modal</button>
 <dialog ref={modal} aria-label='Library inspection'><h2>Library inspection</h2><LibraryCandidates/><button onClick={()=>modal.current.close()}>Close library inspection</button></dialog>
 <Dialog.Root open={expanded} onOpenChange={setExpanded}><Dialog.Trigger ref={expandTrigger}>Open expanded inspection</Dialog.Trigger><Dialog.Portal><Dialog.Backdrop style={{position:'fixed',inset:0,background:'#14243a55',zIndex:190}}/><Dialog.Popup className='expanded' finalFocus={expandTrigger}><Dialog.Title>Expanded inspection</Dialog.Title><Dialog.Description>Inspect a design with shared component and layer selection.</Dialog.Description><SearchSelect label='Expanded component' value={part} onValueChange={setPart} options={parts}/><LabSelect label='Copper layer' value={layer} onValueChange={setLayer} options={[{value:'both',label:'Both copper layers'},{value:'front',label:'Front copper'},{value:'back',label:'Back copper'}]}/><Dialog.Close>Close expanded inspection</Dialog.Close></Dialog.Popup></Dialog.Portal></Dialog.Root>
 </main></>;
}
createRoot(document.getElementById('root')).render(<Fixture/>);`,
    resolveDir: root,
    sourcefile: 'control-acceptance.tsx',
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
  outfile: resolve(scratch, 'client.js'),
});
await writeFile(
  resolve(scratch, 'index.html'),
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Selection control acceptance</title><link rel="stylesheet" href="/client.css"><style>
*{box-sizing:border-box}body{margin:0;background:#f5f7fa;color:#17243a;font:14px Arial,sans-serif}main{max-width:900px;margin:40px auto;padding:24px}h1{font-size:28px}h2{font-size:20px}.grid{display:grid;grid-template-columns:1fr 1fr;gap:24px;margin-bottom:24px}section{min-width:0;padding:20px;border:1px solid #dbe2ea;background:white;border-radius:12px}.dark{background:#101b2b}button{font:inherit;padding:9px 12px}output{display:block;margin-top:8px}dialog{width:min(560px,calc(100vw - 32px));max-height:85dvh;padding:24px;border:1px solid #dbe2ea;border-radius:12px;overflow:auto}dialog::backdrop{background:#18243b55}.library-candidates form{display:grid;gap:16px}.field{display:grid;gap:5px}.field input{padding:10px}.expanded{position:fixed;inset:20px;background:white;border:1px solid #dbe2ea;padding:24px;z-index:200;overflow:auto}@media(max-width:600px){main{margin:0;padding:16px}.grid{grid-template-columns:1fr;gap:16px}section{padding:16px}}
</style></head><body><div id="root"></div><script type="module" src="/client.js"></script></body></html>`,
);

const server = createServer(async (request, response) => {
  const name = new URL(request.url, 'http://localhost').pathname;
  const target = name === '/' ? 'index.html' : name.slice(1);
  if (!['index.html', 'client.js', 'client.css'].includes(target)) {
    response.writeHead(404).end();
    return;
  }
  const type = target.endsWith('.js')
    ? 'application/javascript'
    : target.endsWith('.css')
      ? 'text/css'
      : 'text/html';
  response.writeHead(200, { 'Content-Type': type }).end(await readFile(resolve(scratch, target)));
}).listen(0, '127.0.0.1');
await once(server, 'listening');
let browser;
const accessibilityScopes = [];
async function focusReturned(locator) {
  for (let i = 0; i < 30; i++) {
    if (await locator.evaluate((element) => element === document.activeElement)) return true;
    await delay(25);
  }
  return false;
}
async function accessibility(page, scope) {
  // Base UI intentionally uses hidden tab sentinels to redirect keyboard focus.
  // Its maintainer documents this exact automated false positive in #5237.
  // Keep every real control audited, and test Tab/ShiftTab redirection below.
  const sentinelCount = await page.locator('[data-base-ui-focus-guard]').count();
  const findings = await page.evaluate(
    async (excludeSentinels) =>
      (
        await window.axe.run(
          excludeSentinels
            ? { include: [['html']], exclude: [['[data-base-ui-focus-guard]']] }
            : document,
          {
            runOnly: {
              type: 'tag',
              values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'],
            },
          },
        )
      ).violations,
    sentinelCount > 0,
  );
  assert.deepEqual(
    findings.map((finding) => ({
      id: finding.id,
      nodes: finding.nodes.map((node) => node.target),
    })),
    [],
    scope,
  );
  accessibilityScopes.push({
    scope,
    excluded_focus_sentinels: sentinelCount,
    actual_ui_findings: 0,
  });
}
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({
    viewport: { width: 1100, height: 850 },
    reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (error) => {
    errors.push(error.message);
    console.error(error.stack);
  });
  await page.goto('http://127.0.0.1:' + server.address().port);
  await page.getByRole('heading', { name: 'Selection controls', exact: true }).waitFor();
  await page.addScriptTag({ path: resolve('node_modules/axe-core/axe.min.js') });
  const switcher = page.getByRole('combobox', { name: 'Switch project', exact: true });
  for (let index = 0; index < 10; index++) {
    const expected =
      index % 2 === 0 ? 'STM32 project with unsaved local edits' : 'Sensor & Control';
    await switcher.click();
    const search = page.getByRole('combobox', { name: 'Search Switch project', exact: true });
    await search.fill('no-such-project');
    await page.getByText('No matching options', { exact: true }).waitFor();
    await search.fill(expected);
    await page.getByRole('option', { name: expected, exact: true }).waitFor();
    await accessibility(page, 'switcher stress ' + index);
    await search.press('ArrowDown');
    await search.press('Enter');
    assert.equal(
      await page.getByLabel('Selected project').innerText(),
      index % 2 === 0 ? 'draft' : 'reference',
    );
    assert(await focusReturned(switcher));
    await switcher.click();
    await page
      .getByRole('combobox', { name: 'Search Switch project', exact: true })
      .press('Escape');
    assert(await focusReturned(switcher));
    await switcher.click();
    await page.locator('[data-lab-select-popup]:visible').waitFor();
    assert(
      await focusReturned(
        page.getByRole('combobox', { name: 'Search Switch project', exact: true }),
      ),
    );
    await page.mouse.click(1, 1);
    await page.locator('[data-lab-select-popup]:visible').waitFor({ state: 'hidden' });
  }
  const planning = page.getByRole('combobox', { name: 'Planning mode', exact: true });
  await planning.focus();
  await planning.press('Space');
  assert.equal(
    await page
      .getByRole('option', { name: 'Cloud planner', exact: true })
      .getAttribute('aria-disabled'),
    'true',
  );
  await page.locator('.lab-choice-item[data-highlighted]').waitFor();
  await accessibility(page, 'open keyboard select');
  assert(
    await focusReturned(page.getByRole('option', { name: 'Reviewed local rules', exact: true })),
  );
  await page.evaluate(() => new Promise(requestAnimationFrame));
  await page.keyboard.press('End');
  await page
    .getByRole('option', { name: 'Strict local rules', exact: true })
    .and(page.locator('[data-highlighted]'))
    .waitFor();
  await page.keyboard.press('Enter');
  assert.equal(await page.getByLabel('Selected planning mode').innerText(), 'strict');
  assert(
    await focusReturned(planning),
    await page.evaluate(() => document.activeElement?.outerHTML),
  );

  const component = page.getByRole('combobox', { name: 'Inspect component', exact: true });
  await component.click();
  const query = page.getByRole('combobox', { name: 'Search Component', exact: true });
  await query.fill('LQFP32');
  assert.equal(await page.getByRole('option').count(), 1);
  await query.press('ArrowDown');
  await query.press('Enter');
  assert.equal(await page.getByLabel('Selected component').innerText(), 'U1');
  assert(
    await focusReturned(component),
    await page.evaluate(() => document.activeElement?.outerHTML),
  );
  await component.click();
  await query.fill('last selectable');
  await query.press('ArrowDown');
  await query.press('Enter');
  assert.equal(await page.getByLabel('Selected component').innerText(), 'R45');
  await component.click();
  await query.fill('no-exact-match-9876');
  await page.getByText('No matching options', { exact: true }).waitFor();
  assert.equal(await page.getByRole('option').count(), 0);
  await accessibility(page, 'open empty search results');
  await query.press('Escape');
  await planning.focus();
  await planning.press('Space');
  await page.getByRole('option', { name: 'Strict local rules', exact: true }).waitFor();
  assert(
    await focusReturned(page.getByRole('option', { name: 'Strict local rules', exact: true })),
  );
  await page.evaluate(() => new Promise(requestAnimationFrame));
  await page.keyboard.press('Home');
  await page
    .getByRole('option', { name: 'Reviewed local rules', exact: true })
    .and(page.locator('[data-highlighted]'))
    .waitFor();
  await page.keyboard.press('End');
  await page
    .getByRole('option', { name: 'Strict local rules', exact: true })
    .and(page.locator('[data-highlighted]'))
    .waitFor();
  await page.keyboard.press('Tab');
  assert(
    await focusReturned(component),
    'Tab must leave the closed popup for the next field: ' +
      (await page.evaluate(() => document.activeElement?.outerHTML)),
  );
  await component.press('Shift+Tab');
  assert(await focusReturned(planning), 'Shift+Tab must return to the previous field');
  await component.click();
  await query.fill('unavailable regulator');
  assert.equal(
    await page
      .getByRole('option', { name: 'U2 · unavailable regulator', exact: true })
      .getAttribute('aria-disabled'),
    'true',
  );
  await query.press('ArrowDown');
  await query.press('Enter');
  assert.equal(await page.getByLabel('Selected component').innerText(), 'R45');
  await query.press('Escape');
  await component.click();
  await page.getByRole('button', { name: 'Clear Component', exact: true }).click();
  assert.equal(await page.getByLabel('Selected component').innerText(), 'none');
  await query.press('Escape');
  await component.click();
  await page.getByRole('heading', { name: 'Selection controls', exact: true }).click();
  assert.equal(await component.getAttribute('aria-expanded'), 'false');
  await page.getByRole('combobox', { name: 'Empty source', exact: true }).click();
  await page.getByText('No reviewed components found', { exact: true }).waitFor();
  await page.getByRole('combobox', { name: 'Search Empty source', exact: true }).press('Escape');

  await page.getByRole('button', { name: 'Open native modal', exact: true }).click();
  const modal = page.getByRole('dialog', { name: 'Library inspection', exact: true });
  await modal.getByText('Inspect library candidates', { exact: true }).click();
  const type = modal.getByRole('combobox', { name: 'Library type', exact: true });
  await type.click();
  await modal.getByRole('option', { name: 'Footprints', exact: true }).click();
  assert.match(await type.innerText(), /Footprints/);
  assert(await focusReturned(type), await page.evaluate(() => document.activeElement?.outerHTML));
  await type.click();
  await modal.getByRole('option', { name: 'Footprints', exact: true }).waitFor();
  await accessibility(page, 'native modal library dropdown');
  assert.equal(
    await page
      .locator('[data-lab-select-popup]:visible')
      .evaluate((element) => element.closest('dialog')?.open),
    true,
  );
  await page.keyboard.press('Escape');
  assert(await modal.isVisible());
  await modal.getByRole('button', { name: 'Close library inspection', exact: true }).click();

  await page.getByRole('button', { name: 'Open expanded inspection', exact: true }).click();
  const expanded = page.getByRole('dialog', { name: 'Expanded inspection', exact: true });
  await expanded.getByRole('combobox', { name: 'Expanded component', exact: true }).click();
  const expandedQuery = page.getByRole('combobox', {
    name: 'Search Expanded component',
    exact: true,
  });
  await expandedQuery.fill('LQFP32');
  await accessibility(page, 'expanded inspection search');
  await expandedQuery.press('Escape');
  assert(await expanded.isVisible());
  const layer = expanded.getByRole('combobox', { name: 'Copper layer', exact: true });
  await layer.click();
  await page.getByRole('option', { name: 'Front copper', exact: true }).click();
  assert.match(await layer.innerText(), /Front copper/);
  await layer.click();
  await page.getByRole('option', { name: 'Front copper', exact: true }).waitFor();
  await accessibility(page, 'Base UI expanded layer selector');
  await page.keyboard.press('Escape');
  assert(await expanded.isVisible());
  assert(await focusReturned(layer));
  const closeExpanded = expanded.getByRole('button', {
    name: 'Close expanded inspection',
    exact: true,
  });
  await closeExpanded.focus();
  await closeExpanded.press('Tab');
  assert(
    await focusReturned(
      expanded.getByRole('combobox', { name: 'Expanded component', exact: true }),
    ),
  );
  await page.keyboard.press('Shift+Tab');
  assert(await focusReturned(closeExpanded));
  await page.keyboard.press('Escape');
  await expanded.waitFor({ state: 'hidden' });
  assert(
    await focusReturned(
      page.getByRole('button', { name: 'Open expanded inspection', exact: true }),
    ),
  );
  await page.getByRole('button', { name: 'Open expanded inspection', exact: true }).click();
  await expanded.getByRole('button', { name: 'Close expanded inspection', exact: true }).click();
  assert(
    await focusReturned(
      page.getByRole('button', { name: 'Open expanded inspection', exact: true }),
    ),
  );

  assert.equal(
    await page.getByRole('combobox', { name: 'Loading source', exact: true }).isDisabled(),
    true,
  );
  const invalid = page.getByRole('combobox', { name: 'Invalid source', exact: true });
  assert.equal(await invalid.getAttribute('aria-invalid'), 'true');
  assert.equal(
    await invalid.evaluate(
      (element) => document.getElementById(element.getAttribute('aria-describedby')).textContent,
    ),
    'Choose a reviewed source',
  );
  for (const width of [390, 768]) {
    await page.setViewportSize({ width, height: 850 });
    await component.scrollIntoViewIfNeeded();
    await component.click();
    await query.fill('Series resistor');
    const box = await page.locator('[data-lab-select-popup]:visible').boundingBox();
    assert(box && box.x >= 0 && box.x + box.width <= width, 'Dropdown is clipped at ' + width);
    await page
      .locator('[data-lab-select-popup]:visible')
      .screenshot({ path: resolve(scratch, 'search-' + width + '.png') });
    await query.press('Escape');
  }
  for (let i = 0; i < 30 && (await page.locator('[data-base-ui-focus-guard]').count()); i++)
    await delay(25);
  assert.equal(
    await page.locator('[data-base-ui-focus-guard]').count(),
    0,
    'Closed controls must have no live focus sentinels',
  );
  await accessibility(page, 'mobile closed controls');
  assert.deepEqual(errors, []);
  const report = {
    status: 'passed',
    repeated_header_switches: 10,
    options_refresh_interval_ms: 100,
    keyboard_selection: true,
    home_end_navigation: true,
    tab_and_shift_tab_order: true,
    searchable_details: true,
    disabled_options: true,
    empty_results: true,
    clear_selection: true,
    outside_dismissal: true,
    focus_restore: true,
    native_modal_portal: true,
    expanded_modal_portal: true,
    base_ui_dialog_nested_selectors: true,
    expanded_dialog_tab_trap: true,
    nested_escape_and_parent_focus_restore: true,
    field_error_association: true,
    responsive_widths: [390, 768],
    accessibility_findings: 0,
    accessibility_scans: accessibilityScopes,
    primitive: {
      package: '@base-ui/react',
      version: JSON.parse(
        await readFile(resolve('node_modules/@base-ui/react/package.json'), 'utf8'),
      ).version,
    },
    browser: { engine: 'Chromium', version: browser.version(), safari_voiceover: 'not_tested' },
    known_library_focus_sentinel_exclusion: {
      selector: '[data-base-ui-focus-guard]',
      reason:
        'Vendor-maintained focus redirection sentinels; directly verified with Tab/ShiftTab, Escape and modal tests.',
      upstream: 'https://github.com/mui/base-ui/issues/5237',
    },
  };
  await writeFile(resolve(scratch, 'acceptance.json'), JSON.stringify(report, null, 2) + '\n');
  console.log('Selection controls acceptance passed: ' + resolve(scratch, 'acceptance.json'));
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
}
