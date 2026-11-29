import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseHTML } from 'linkedom';
import { readCatalog, analyzeCatalog } from '../src/lib/catalog/importer';
import { validatedAI } from '../src/lib/catalog/core';
import { handleAI } from '../src/lib/catalog/ai-handler';
import { designSeed } from '../src/lib/catalog/design-seed';
import {
  normalizeCircuit,
  simulateCircuit,
  parseSpice,
  circuitFiles,
  mountCircuitLab,
} from '../src/lib/labs/circuit-lab';
import {
  simulatePower,
  normalizePower,
  powerFiles,
  mountPowerLab,
} from '../src/lib/labs/power-lab';

const near = (actual: number, expected: number, tol = 1e-8) =>
  assert.ok(
    Math.abs(actual - expected) <= tol * Math.max(1, Math.abs(expected)),
    actual + ' vs ' + expected,
  );
const record = (text: string, name = 'catalog.txt') => ({
  name,
  pages: [{ number: 1, text }],
  warnings: [],
});
const sense = record(
  'Thermometer T8\nSupply voltage: 3.3 V\nOLED display resolution 128 x 64 pixels\nBluetooth BLE telemetry\nTemperature sensor range: -40 to 80 °C',
  'NEO fake.txt',
);
const proposal = {
  title: 'Sensor module',
  specs: [{ label: 'Supply voltage', value: '3.3 V', page: 1, evidence: 'Supply voltage: 3.3 V' }],
  blocks: [
    { title: 'Sensor', description: 'Identify the sensing element and its electrical interface.' },
  ],
  unknowns: [],
};

test('actual 2-page NEO PDF extraction and exact source evidence', async () => {
  for (const name of ['DOMMatrix', 'ImageData', 'Path2D'])
    if (!(name in globalThis))
      Object.defineProperty(globalThis, name, { value: class {}, configurable: true });
  const bytes = await readFile(new URL('../public/assets/neo-catalog.pdf', import.meta.url));
  const doc = await readCatalog(new File([new Uint8Array(bytes)], 'NEO.pdf'), {
    pdfBaseUrl: new URL('../public/pdfjs/', import.meta.url).href,
  });
  const result = await analyzeCatalog(doc);
  assert.equal(doc.pages.length, 2);
  assert.equal(result.kind, 'neo');
  assert.ok(result.specs.length >= 30);
  assert.ok(result.specs.some((s) => s.value === '60V' && s.page === 2));
  assert.ok(result.specs.some((s) => s.value === '1600W 1800W 2000W 2250W 2500W'));
  for (const s of result.specs)
    assert.ok(doc.pages[s.page - 1].text.replace(/\s+/g, ' ').includes(s.evidence));
});
test('offline model distinguishes product categories and abstains', async () => {
  const r = await analyzeCatalog(sense);
  assert.equal(r.kind, 'generic');
  assert.equal(r.method, 'local-model');
  for (const id of ['power', 'sense', 'display', 'wifi'])
    assert.ok(r.blocks.some((b) => b.id === id));
  const unknown = await analyzeCatalog(record('Warranty terms\nWeight, color and packaging'));
  assert.equal(unknown.method, 'local');
});
test('Persian catalog recognition gives English display and preserved original evidence', async () => {
  const source = 'موتور صنعتی\nگشتاور موتور: ۱۲ نیوتن‌متر\nولتاژ تغذیه: ۵ ولت';
  const r = await analyzeCatalog(record(source));
  assert.ok(r.blocks.some((b) => b.id === 'motor'));
  assert.match(r.title, /actuator project/i);
  assert.ok(
    r.specs.some(
      (s) => s.value === '5 V' && s.label === 'Supply voltage' && s.sourceValue === '۵ ولت',
    ),
  );
  assert.ok(r.specs.every((s) => !/[؀-ۯ]/.test(s.label + s.value)));
});
test('invalid files, sizes, encoding and pagination', async () => {
  await assert.rejects(() => readCatalog(new File(['broken'], 'x.pdf')), /valid PDF/);
  await assert.rejects(() => readCatalog(new File(['\0abc'], 'x.txt')), /UTF-8/);
  await assert.rejects(() => readCatalog(new File(['a'.repeat(110001)], 'many.txt')), /110,000/);
  await assert.rejects(() => analyzeCatalog(record('1234')), /OCR/);
  const r = await analyzeCatalog(await readCatalog(new File(['Meter\fVoltage,3 V'], 'demo.csv')));
  assert.equal(r.specs[0].page, 2);
});
test('unverifiable language-model evidence is discarded', () => {
  const res = validatedAI(
    {
      ...proposal,
      specs: [
        ...proposal.specs,
        { ...proposal.specs[0], value: '3 V' },
        { ...proposal.specs[0], page: 2 },
      ],
    },
    sense,
  );
  assert.equal(res.specs.length, 1);
  assert.match(res.warnings[0], /2 claim/);
});
test('shared API validates origins, payload and both provider protocols', async () => {
  const url = 'http://127.0.0.1:4173/api/',
    env = { OPENAI_API_KEY: 'test-only' };
  const req = (origin?: string) =>
    new Request(url + 'analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(origin ? { origin } : {}) },
      body: JSON.stringify(sense),
    });
  assert.equal((await handleAI(req()))?.status, 503);
  assert.equal((await handleAI(req('https://external.test'), env))?.status, 403);
  const status = await handleAI(new Request(url + 'status'), env);
  assert.equal((await status!.json()).available, true);
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async (_url, opts) => {
      assert.equal(JSON.parse(String(opts?.body)).text.format.type, 'json_schema');
      return Response.json({
        output: [{ content: [{ type: 'output_text', text: JSON.stringify(proposal) }] }],
      });
    };
    assert.equal((await (await handleAI(req(), env))!.json()).method, 'ai');
    globalThis.fetch = async (_url, opts) => {
      assert.equal(JSON.parse(String(opts?.body)).format.type, 'object');
      return Response.json({ message: { content: JSON.stringify(proposal) } });
    };
    assert.equal(
      (await handleAI(req(), { BOARD_FACTORY_PROVIDER: 'ollama', OLLAMA_MODEL: 'test' }))?.status,
      200,
    );
    globalThis.fetch = async () => new Response('', { status: 429 });
    assert.match((await (await handleAI(req(), env))!.json()).error, /quota/);
  } finally {
    globalThis.fetch = original;
  }
});
test('design seeds derive English E24 choices and recognize English/Persian evidence', () => {
  const rc = designSeed(record('Low-pass filter\nCutoff frequency: 1 kHz\nResistor R1: 10 kΩ'));
  assert.equal(rc?.circuit.parts[2].value, 16e-9);
  assert.match(rc!.basis, /E24/);
  const given = designSeed(record('فیلتر پایین‌گذر\nمقاومت: ۴٫۷ کیلواهم\nخازن: ۱۰۰ نانوفاراد'));
  assert.equal(given!.circuit.parts[1].value, 4700);
  near(given!.circuit.parts[2].value, 1e-7);
  const div = designSeed(record('تقسیم‌کننده ولتاژ\nولتاژ ورودی: ۵ ولت\nولتاژ خروجی: ۲٫۵ ولت'));
  near(simulateCircuit(div!.circuit).dc!.out, 2.5);
  for (const word of [
    'High-pass filter\nfc 1 kHz',
    'Voltage divider\nVin 230V\nVout 3.3V',
    'LPF\nfc:12 V',
    'LPF\nfc:1kHz\nfc:2kHz',
  ])
    assert.equal(designSeed(record(word)), null);
  assert.equal(designSeed(record('Low-pass filter\nfc: 1kHz'), { kind: 'neo' }), null);
});
test('complex MNA matches RC cutoff, DC operating point and source phase', () => {
  const c = normalizeCircuit(),
    fc = 1 / (2 * Math.PI * 1000 * 100e-9);
  const r = simulateCircuit({ ...c, startHz: fc, endHz: 10 * fc });
  near(r.samples[0].db!, -3.01029995664);
  near(r.samples[0].phase!, -45);
  near(r.dc!.out, 3.3);
  const net = parseSpice(
    'Study\nV1 in 0 DC 1 AC 2 90\nR1 in out 1k\nV2 out mid DC 0 AC 1 -90\nR2 mid 0 1k\n.print ac vm(out)\n.end',
  );
  const two = simulateCircuit(net);
  near(two.dc!.out, 0.5);
  near(two.samples[0].imag, 0.5);
});
test('DC and AC failure reporting, SPICE roundtrip and numerical CSV', () => {
  const c = normalizeCircuit(),
    files = circuitFiles(c);
  assert.deepEqual(parseSpice(files['circuit.cir']), c);
  assert.equal(files['circuit-ac.csv'].trim().split('\n').length, 102);
  const cap = parseSpice('Study\nV1 in 0 DC 1 AC 1\nC1 in out 2n\n.print ac vm(out)\n.end');
  const passive = simulateCircuit(cap);
  assert.ok(passive.dcError);
  near(passive.samples[0].mag, 1);
  const bad = simulateCircuit(parseSpice('Study\nV1 out 0 1\nV2 out 0 2\n.end'));
  assert.ok(bad.acError && bad.dcError);
  assert.throws(() => parseSpice('Title\n.include system.txt'), /supports/);
});
test('true PWM crossings and loaded-LC response versus analytic transfer', () => {
  const s = simulatePower(),
    c = s.config,
    w = 2 * Math.PI * c.fundamentalHz,
    L = c.inductorMh * 0.001,
    C = c.capacitorUf * 1e-6;
  const gain = 1 / Math.hypot(1 + 0.2 / c.loadOhm - w * w * L * C, w * (0.2 * C + L / c.loadOhm));
  near(s.fundamentalRms, ((c.modulation * c.dcLink) / Math.SQRT2) * gain, 1e-6);
  near(s.rms, 225.2231405, 2e-7);
  near(s.loadWatts, (s.rms * s.rms) / c.loadOhm);
  assert.equal(s.windowEdges.length, 1280);
  for (const t of s.windowEdges) {
    const at = t + s.start,
      q = (at * c.carrierHz) % 1;
    near(q < 0.5 ? 4 * q - 1 : 3 - 4 * q, c.modulation * Math.sin(w * at), 1e-8);
  }
  const critical = 1 / (C * (0.2 / L + 2 / Math.sqrt(L * C)));
  for (const x of [
    { loadOhm: critical },
    { carrierHz: 10037, fundamentalHz: 59.7 },
    { loadOhm: 8, capacitorUf: 0.5, inductorMh: 8 },
  ])
    assert.ok(simulatePower(x).filtered.every(Number.isFinite));
  near(
    simulatePower(c, { samplesPerCarrier: 16 }).rms,
    simulatePower(c, { samplesPerCarrier: 96 }).rms,
    1e-6,
  );
  const files = powerFiles(c);
  assert.match(files['power-stage.cir'], /\.subckt ideal_pwm_bridge/);
  assert.equal(files['power-waveform.csv'].trim().split('\n').length, s.time.length + 1);
  assert.ok(!/NaN|Infinity/.test(files['power-waveform.csv']));
});
test('English interactive benches update numerical outputs and release listeners', () => {
  const { document, window } = parseHTML('<html><body><main></main></body></html>');
  const old = globalThis.document;
  Object.defineProperty(globalThis, 'document', { value: document, configurable: true });
  Object.assign(window.HTMLInputElement.prototype, {
    setCustomValidity() {},
    reportValidity() {
      return true;
    },
  });
  try {
    const host = document.querySelector('main')!,
      states: unknown[] = [];
    const release = mountCircuitLab(host, { onChange: (data) => states.push(data) });
    assert.match(host.textContent!, /Frequency response/);
    const before = host.querySelector('[data-readout]')!.textContent;
    const field = host.querySelector<HTMLInputElement>('[data-i="1"][data-field="value"]')!;
    field.value = '2k';
    field.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.equal(states.length, 1);
    assert.notEqual(host.querySelector('[data-readout]')!.textContent, before);
    release();
    assert.equal(host.children.length, 0);
    const releasePower = mountPowerLab(host, { data: normalizePower() });
    assert.ok(host.querySelector('.pw-pwm'));
    assert.match(host.textContent!, /Carrier frequency/);
    releasePower();
    assert.equal(host.children.length, 0);
  } finally {
    Object.defineProperty(globalThis, 'document', { value: old, configurable: true });
  }
});
