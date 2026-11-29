import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkControllerLayout,
  controllerLayout,
  firmware,
  makeControllerFiles,
  simulate,
  VARIANTS,
  zipFiles,
} from '../src/lib/engineering/engineering';
import type { PlacementOverrides } from '../src/lib/engineering/types';

test('catalog model sweeps DC voltage, irradiance, AC clipping and current limits', () => {
  const initial = simulate();
  assert.equal(initial.dcW, 2400);
  assert.equal(initial.acW, 2316);
  assert.equal(simulate({ irradiance: [0, 0, 0, 0] }).status, 'dark');
  assert.equal(simulate({ irradiance: [0, 1000, 500, 250] }).acW, 1050 * 0.965);
  const statuses: Array<[number, string]> = [
    [0, 'standby'],
    [16, 'standby'],
    [19.999, 'standby'],
    [20, 'current-limit'],
    [55, 'tracking'],
    [55.001, 'outside-mpp'],
    [60, 'outside-mpp'],
    [60.001, 'overvoltage'],
  ];
  for (const [voltage, status] of statuses) assert.equal(simulate({ voltage }).status, status);
  for (const { rating } of VARIANTS) {
    for (let voltage = 0; voltage <= 70; voltage += 2)
      for (let panelW = 0; panelW <= 1000; panelW += 100) {
        const r = simulate({ variant: rating, voltage, panelW, irradiance: [500, 1200, 1000, 0] });
        assert(r.acW <= rating && r.acW <= r.dcW);
        assert(r.channels.every((c) => c.dcA >= 0 && c.dcA <= 18));
        assert(Math.abs(r.lossW - r.conversionLossW - r.clippingW) < 1e-7);
      }
  }
});

test('default copper has clearance and connectivity, and preflight catches isolated nets, shorts and invalid footprints', () => {
  const b = controllerLayout();
  assert.equal(b.parts.length, 13);
  assert.equal(b.holes.length, 4);
  assert.deepEqual(checkControllerLayout(b), { ok: true, minClearance: 0.65, errors: [] });
  const open = structuredClone(b);
  open.tracks = open.tracks.filter((t) => t.net !== 'IN1');
  assert(checkControllerLayout(open).errors.some((e) => /IN1.*disconnected/.test(e)));
  const short = structuredClone(b);
  short.tracks.push({
    net: 'ADC1',
    side: 'F',
    width: 0.32,
    points: [
      [29.3, 21.54],
      [29.3, 20.27],
    ],
  });
  assert(checkControllerLayout(short).errors.some((e) => e.includes('ADC1 / ADC2')));
  const invalid: PlacementOverrides[] = [
    { U1: { x: 17, y: 27 } },
    { J1: { x: 0, y: 0 } },
    { U1: { rotation: 45 } },
    { BAD: { x: 3 } },
  ];
  for (const overrides of invalid) {
    assert.equal(checkControllerLayout(controllerLayout(overrides)).ok, false);
    assert.throws(() => makeControllerFiles({}, overrides));
  }
});

test('all populated parts support changed physical placement and produce regenerated CAM', () => {
  const initial = controllerLayout();
  for (const p of initial.parts) {
    const patch = { x: p.x + 0.75, y: p.y + 0.5 };
    const moved = controllerLayout({ [p.ref]: patch }),
      q = moved.parts.find((q) => q.ref === p.ref)!;
    assert.equal(q.x, patch.x);
    assert.equal(q.y, patch.y);
    assert(checkControllerLayout(moved).ok, p.ref + ' cannot be repositioned');
  }
  const poses: PlacementOverrides[] = [
    { U1: { rotation: 90 } },
    { C5: { x: 37, y: 28, rotation: 90 } },
    { J2: { rotation: 90 } },
  ];
  const initialFiles = makeControllerFiles();
  for (const overrides of poses) {
    const b = controllerLayout(overrides);
    const drc = checkControllerLayout(b);
    assert(drc.ok, drc.errors.join(' '));
    const files = makeControllerFiles({}, overrides);
    assert.notEqual(files['fab/ACQ4-A-F_Cu.gtl'], initialFiles['fab/ACQ4-A-F_Cu.gtl']);
    assert.notEqual(files['assembly/placement.csv'], initialFiles['assembly/placement.csv']);
    assert.notEqual(files['design/ACQ4-A.kicad_pcb'], initialFiles['design/ACQ4-A.kicad_pcb']);
    assert.equal(Object.keys(files).filter((k) => k.endsWith('.kicad_mod')).length, 13);
    assert.equal(files['design/ACQ4-A.kicad_sch'].match(/\(no_connect /g)?.length, 6);
    assert.equal(JSON.parse(files['design/preflight.json']).ok, true);
  }
});

test('AVR Intel HEX matches the selected standard build; edited calibration requests a rebuild', () => {
  const images = new Set<string>();
  for (const { rating } of VARIANTS) {
    const files = makeControllerFiles({ variant: rating }),
      hex = files['firmware/acq4.hex'];
    assert(files['firmware/main.c'].includes('#define NEO_RATING_W ' + rating + 'U'));
    let bytesTotal = 0;
    for (const record of hex.trim().split(/\s+/)) {
      assert.equal(record[0], ':');
      const bytes = Buffer.from(record.slice(1), 'hex');
      assert.equal(bytes.length, bytes[0] + 5);
      assert.equal(bytes.reduce((a, b) => a + b, 0) % 256, 0);
      if (bytes[3] === 0) bytesTotal += bytes[0];
    }
    assert.equal(bytesTotal, 750);
    images.add(hex);
  }
  assert.equal(images.size, 5);
  const calibration = { referenceMv: 3292, samplePeriodMs: 500 };
  const custom = makeControllerFiles(calibration);
  assert(!('firmware/acq4.hex' in custom));
  assert(custom['firmware/build-manifest.txt'].includes('Rebuild'));
  assert(firmware(calibration).includes('#define REF_MV 3292UL'));
  assert(firmware(calibration).includes('_delay_ms(500)'));
});
test('ZIP stores original binary bytes and uses UTF-8 filenames', () => {
  const data = Uint8Array.of(0, 255, 33);
  const zip = zipFiles({ 'µ.dat': data, 'readme.txt': 'hello' });
  const d = new DataView(zip.buffer);
  assert.equal(d.getUint32(0, true), 0x04034b50);
  assert.equal(d.getUint16(6, true), 0x0800);
  assert.deepEqual(zip.slice(30 + d.getUint16(26, true), 33 + d.getUint16(26, true)), data);
  assert.equal(d.getUint16(zip.length - 12, true), 2);
});

test('fitted channel values select actual part numbers and update all electrical deliverables', () => {
  const filters = [
    { rOhm: 4700, cNf: 100 },
    { rOhm: 2200, cNf: 47 },
    { rOhm: 1000, cNf: 10 },
    { rOhm: 4700, cNf: 47 },
  ];
  const b = controllerLayout({}, filters);
  assert.equal(b.parts.find((p) => p.ref === 'R1')!.mpn, 'RC0805FR-074K7L');
  assert.equal(b.parts.find((p) => p.ref === 'C1')!.mpn, 'CC0805KRX7R9BB104');
  const pack = makeControllerFiles({ filters }),
    stock = makeControllerFiles();
  for (const key of [
    'design/ACQ4-A.kicad_sch',
    'design/ACQ4-A.kicad_pcb',
    'assembly/BOM.csv',
    'assembly/filter-sourcing.csv',
    'assembly/Top-assembly.svg',
    'test/input-filters.csv',
  ]) {
    assert(pack[key].includes('RC0805FR-074K7L'));
    assert(pack[key].includes('CC0805KRX7R9BB104'));
  }
  assert(pack['design/analog-filter.cir'].includes('R1 IN1 ADC1 4700'));
  assert(pack['design/analog-filter.cir'].includes('C2 ADC2 0 47n'));
  assert(pack['design/schematic.svg'].includes('R1 4.7 kΩ'));
  assert(pack['design/schematic.svg'].includes('C2 47 nF'));
  assert(pack['README.txt'].includes('338.63 Hz'));
  assert(pack['firmware/analog-inputs.txt'].includes('470.00 µs'));
  assert.equal(pack['firmware/acq4.hex'], stock['firmware/acq4.hex']);
  assert.equal(pack['fab/ACQ4-A-F_Cu.gtl'], stock['fab/ACQ4-A-F_Cu.gtl']);
  assert.throws(() =>
    makeControllerFiles({ filters: [{ rOhm: 999, cNf: 47 }, ...filters.slice(1)] }),
  );
  const ipc = pack['test/ACQ4-A.d356'].split('\n').filter((l) => /^3[12]7/.test(l));
  assert.equal(ipc.length, b.parts.flatMap((p) => p.pads).length + b.vias.length);
  assert(
    ipc.some(
      (l) =>
        l.startsWith('327ADC1') &&
        l.slice(20, 26).trim() === 'U1' &&
        l.slice(27, 31).trim() === '2',
    ),
  );
});
