/** Run from the project root with node --import tsx scripts/verification/verify.ts.
 * See docs/verification.md for input programs and optional CAD/AVR checks. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  makeControllerFiles,
  controllerLayout,
  VARIANTS,
  filterReport,
} from '../../src/lib/engineering/engineering';
import { circuitFiles, simulateCircuit } from '../../src/lib/labs/circuit-lab';
import { circuitBoardFiles } from '../../src/lib/cad/circuit-pcb';
import { circuitPreset } from '../../src/lib/labs/editor';
import { powerFiles, simulatePower } from '../../src/lib/labs/power-lab';

const args = process.argv.slice(2);
for (const flag of args)
  if (!['--cad', '--avr', '--keep'].includes(flag)) throw Error('Unknown option ' + flag);
const work = mkdtempSync(join(tmpdir(), 'board-factory-verify-'));
const ngspice = process.env.NGSPICE || 'ngspice';
const py = process.env.PYTHON || 'python3';
function run(deck: string, name: string) {
  const file = join(work, name + '.cir'),
    log = join(work, name + '.log');
  writeFileSync(file, deck);
  execFileSync(ngspice, ['-b', '-o', log, file], { cwd: work, stdio: 'pipe' });
  const text = readFileSync(log, 'utf8');
  assert(
    !/(^|\n)(fatal error|error:|.*simulation interrupted|.*timestep too small)/im.test(text),
    name + ' simulation failed',
  );
  return text;
}
function measured(log: string, key: string) {
  const m = log.match(new RegExp('^' + key + '\\s*=\\s*([+\\-.\\deE]+)', 'im'));
  assert(m, 'Missing measurement ' + key);
  const value = Number(m[1]);
  assert(Number.isFinite(value));
  return value;
}
const percent = (a: number, b: number) => (100 * Math.abs(a - b)) / b;
const fits = [
  { rOhm: 1000, cNf: 10 },
  { rOhm: 2200, cNf: 47 },
  { rOhm: 4700, cNf: 100 },
  { rOhm: 1000, cNf: 47 },
];
function spiceChecks() {
  const cw = run(circuitFiles()['circuit.cir'], 'rc-default'),
    expected = simulateCircuit();
  assert(expected.dc && Math.abs(expected.dc.out - 3.3) < 1e-12);
  const dc = cw.match(/^\s*out\s+([\d.e+-]+)\s*$/im);
  assert(dc, 'DC output missing');
  assert(Math.abs(Number(dc[1]) - expected.dc.out) < 1e-6);
  // Standard .print table columns: index, frequency, magnitude, phase (radians).
  const ac = [
    ...cw.matchAll(/^\s*(\d+)[ \t]+([\d.e+-]+)[ \t]+([\d.e+-]+)[ \t]+([\d.e+-]+)[ \t]*$/gim),
  ];
  assert.equal(ac.length, expected.samples.length);
  let magnitudeError = 0,
    phaseError = 0;
  ac.forEach((m, i) => {
    const s = expected.samples[i];
    assert.equal(Number(m[1]), i);
    assert(Math.abs(Number(m[2]) / s.hz - 1) < 1e-6);
    magnitudeError = Math.max(magnitudeError, Math.abs(Number(m[3]) - s.mag));
    phaseError = Math.max(phaseError, Math.abs((Number(m[4]) * 180) / Math.PI - s.phase!));
  });
  assert(magnitudeError < 1e-6);
  assert(phaseError < 0.001);
  console.log('R/C circuit:', {
    dcV: Number(dc[1]),
    samples: ac.length,
    magnitudeErrorV: magnitudeError,
    phaseErrorDeg: phaseError,
  });
  for (const name of [
    'indicator',
    'open-contact',
    'signal-diode',
    'transistor',
    'rlc',
    'mosfet',
    'mosfet-saturation',
    'mosfet-off',
  ]) {
    const fixture = circuitPreset(
      name === 'open-contact' || name === 'signal-diode'
        ? 'indicator'
        : name.startsWith('mosfet')
          ? 'mosfet'
          : name,
    );
    if (name === 'mosfet-saturation') fixture.parts.find((p) => p.id === 'R3')!.value = 13000;
    if (name === 'mosfet-off') fixture.parts.find((p) => p.id === 'R3')!.value = 1000;
    if (name === 'open-contact') fixture.parts.find((p) => p.type === 'S')!.value = 0;
    if (name === 'signal-diode') {
      const led = fixture.parts.find((p) => p.type === 'E')!;
      led.id = 'D1';
      led.type = 'D';
    }
    const expected = simulateCircuit(fixture);
    assert(expected.dc);
    const log = run(circuitFiles(fixture)['circuit.cir'], 'manual-' + name);
    const rows = [
      ...log.matchAll(/^\s*(\d+)[ \t]+([\d.e+-]+)[ \t]+([\d.e+-]+)[ \t]+([\d.e+-]+)[ \t]*$/gim),
    ];
    assert.equal(rows.length, expected.samples.length);
    let dcError = 0,
      magnitudeError = 0,
      phaseError = 0;
    for (const [net, v] of Object.entries(expected.dc)) {
      if (net === '0') continue;
      const row = log.match(new RegExp('^\\s*' + net + '\\s+([+\\-.\\deE]+)\\s*$', 'im'));
      assert(row, 'Missing DC node ' + net);
      dcError = Math.max(dcError, Math.abs(v - Number(row[1])));
    }
    rows.forEach((m, i) => {
      const sample = expected.samples[i];
      assert(Math.abs(Number(m[2]) / sample.hz - 1) < 1e-6);
      magnitudeError = Math.max(magnitudeError, Math.abs(Number(m[3]) - sample.mag));
      phaseError = Math.max(phaseError, Math.abs((Number(m[4]) * 180) / Math.PI - sample.phase!));
    });
    console.log('Manual circuit ' + name, {
      dcV: expected.dc[fixture.output],
      dcErrorV: dcError,
      magnitudeErrorV: magnitudeError,
      phaseErrorDeg: phaseError,
    });
    assert(dcError < 0.0002, name + ' DC mismatch');
    assert(magnitudeError < 0.00001, name + ' AC mismatch');
    assert(phaseError < 0.001, name + ' phase mismatch');
  }
  const ts = simulatePower(),
    pw = run(powerFiles()['power-stage.cir'], 'power-default');
  const v = measured(pw, 'load_rms'),
    i = measured(pw, 'inductor_rms');
  assert(percent(v, ts.rms) < 0.1, 'PWM load RMS differs by at least 0.1%');
  assert(percent(i, ts.iRms) < 0.1, 'PWM inductor RMS differs by at least 0.1%');
  console.log('Power stage:', {
    appVrms: ts.rms,
    ngVrms: v,
    appIrms: ts.iRms,
    ngIrms: i,
    voltageErrorPercent: percent(v, ts.rms),
    currentErrorPercent: percent(i, ts.iRms),
  });
  for (const [name, filters] of [
    ['stock', undefined],
    ['custom', fits],
  ] as const) {
    const board = makeControllerFiles({ filters });
    const log = run(board['design/analog-filter.cir'], 'input-' + name);
    const target = 3.3 * (1 - Math.exp(-1));
    const voltages = filterReport(filters).map((f) => measured(log, 'tau' + f.channel + '_volts'));
    for (const v of voltages) assert(Math.abs(v - target) < 0.0002);
    console.log('Acquisition filters ' + name + ':', { targetV: target, measuredV: voltages });
  }
}
function cadChecks() {
  const check = fileURLToPath(new URL('./verify_cad.py', import.meta.url));
  for (const [name, overrides, filters] of [
    ['stock', {}, undefined],
    ['edited', { U1: { rotation: 90 }, R3: { x: 18.5, y: 16 } }, fits],
  ] as const) {
    const board = controllerLayout(overrides, filters),
      files = makeControllerFiles({ filters }, overrides),
      dir = join(work, name);
    for (const [relative, data] of Object.entries(files)) {
      const path = join(dir, relative);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, data);
    }
    writeFileSync(join(dir, 'layout.json'), JSON.stringify(board));
    execFileSync(py, [check, dir], { stdio: 'inherit' });
  }
  const manual = fileURLToPath(new URL('./verify_manual_cad.py', import.meta.url));
  for (const name of ['indicator', 'mosfet', 'transistor']) {
    const circuit = circuitPreset(name);
    if (name === 'mosfet')
      circuit.board = {
        height: 13.5,
        track: 0.25,
        clearance: 0.2,
        viaDiameter: 0.75,
        viaDrill: 0.3,
      };
    const files = circuitBoardFiles(circuit),
      dir = join(work, 'manual-' + name);
    for (const [relative, data] of Object.entries(files)) {
      const path = join(dir, relative);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, data);
    }
    execFileSync(py, [manual, join(dir, 'circuit-pcb')], { stdio: 'inherit' });
  }
}
function avrChecks() {
  const dir = join(work, 'firmware');
  mkdirSync(dir);
  function build(files: Record<string, string>) {
    writeFileSync(join(dir, 'main.c'), files['firmware/main.c']);
    writeFileSync(join(dir, 'Makefile'), files['firmware/Makefile']);
    execFileSync(
      'make',
      [
        '-B',
        'CC=' + (process.env.AVR_GCC || 'avr-gcc'),
        'OBJCOPY=' + (process.env.AVR_OBJCOPY || 'avr-objcopy'),
      ],
      { cwd: dir },
    );
    return readFileSync(join(dir, 'acq4.hex'), 'utf8').replaceAll('\r\n', '\n');
  }
  for (const { rating } of VARIANTS) {
    const files = makeControllerFiles({ variant: rating });
    assert.equal(build(files), files['firmware/acq4.hex'].replaceAll('\r\n', '\n'));
  }
  const custom = makeControllerFiles({ referenceMv: 3292, samplePeriodMs: 500 });
  assert(!('firmware/acq4.hex' in custom));
  assert(build(custom).trim().endsWith(':00000001FF'));
  console.log(
    'AVR: all five stock rebuilds match the exported HEX contents; the custom calibration source also builds.',
  );
}
try {
  spiceChecks();
  if (args.includes('--cad')) cadChecks();
  if (args.includes('--avr')) avrChecks();
  console.log('All requested external checks passed.');
} finally {
  if (args.includes('--keep')) console.log('Verification files:', work);
  else rmSync(work, { recursive: true, force: true });
}
