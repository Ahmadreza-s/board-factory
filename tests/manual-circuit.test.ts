import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  branchCurrents,
  circuitFiles,
  normalizeCircuit,
  parseSpice,
  simulateCircuit,
} from '../src/lib/labs/circuit-lab';
import {
  addDevice,
  connectPins,
  detachPin,
  circuitPreset,
  pinPosition,
  symbolAngle,
} from '../src/lib/labs/editor';
import { readCircuit, serializeCircuit } from '../src/lib/labs/circuit-document';
import { circuitBoardFiles, circuitBoardInfo } from '../src/lib/cad/circuit-pcb';

test('the switch, LED and transistor have nonlinear bias and small-signal operating points', () => {
  const led = circuitPreset('indicator'),
    on = simulateCircuit(led);
  assert(on.dc);
  assert.equal(on.samples.length, 101);
  assert(Math.abs(on.dc.anode - 1.80755) < 0.00001);
  const amps = branchCurrents(led, on.dc);
  assert(Math.abs(amps.R1 - amps.E1) < 1e-11);
  assert(Math.abs(amps.E1 - amps.S1) < 1e-11);
  led.parts.find((p) => p.type === 'S')!.value = 0;
  const off = simulateCircuit(led);
  assert(off.dc);
  assert(branchCurrents(led, off.dc).E1 < 4e-9);
  assert(off.dc.anode > 3.299);
  const stage = circuitPreset('transistor'),
    bias = simulateCircuit(stage);
  assert(bias.dc);
  assert(Math.abs(bias.dc.out - 0.12499) < 0.00001);
  assert(Math.abs(bias.dc.base - 0.66502) < 0.00001);
  const currents = branchCurrents(stage, bias.dc);
  assert(Math.abs(currents.Q1 - currents.R1) < 1e-12);
  assert.match(circuitFiles(stage)['circuit.cir'], /Q1 out base 0 BL_Q1/);
});

test('RLC frequency response agrees with the loaded series transfer equation', () => {
  const f = circuitPreset('rlc'),
    r = simulateCircuit(f);
  assert(r.dc);
  assert.equal(r.dc.out, 3.3);
  assert.equal(r.samples.length, 101);
  for (const s of r.samples) {
    const omega = 2 * Math.PI * s.hz;
    const expected = 0.1 / Math.hypot(1 - omega * omega * 100e-6 * 100e-9, omega * 220 * 100e-9);
    assert(Math.abs(s.mag - expected) < 1e-12);
  }
  assert.deepEqual(parseSpice(circuitFiles(f)['circuit.cir']).parts, f.parts);
  assert.throws(() => parseSpice('My model\nV1 x 0 3\nXU1 x 0 opamp\n.end'), /supports/);
});

test('footprint pins, BOM, schematic and CAM agree for a routed active design', () => {
  const led = circuitPreset('indicator'),
    stage = circuitPreset('transistor');
  const rb = circuitBoardInfo(led);
  assert(rb.ok);
  const emitter = rb.layout.parts.find((p) => p.type === 'E')!;
  assert.deepEqual(
    emitter.pads.map((q) => q.net),
    ['gate', 'anode'],
  );
  assert.equal(emitter.mpn, 'APT2012SURCK');
  for (const [i, c] of [led, stage].entries()) {
    const cfg = {
      ...c,
      board: { height: 13.5, track: 0.25, clearance: 0.2, viaDiameter: 0.75, viaDrill: 0.3 },
    };
    const b = circuitBoardInfo(cfg);
    assert(b.ok);
    assert.equal(b.layout.routeMethod, 'grid');
    assert(b.minClearance >= 0.2);
    const data = circuitBoardFiles(cfg);
    assert.match(data['circuit-pcb/fab/F_Cu.gtl'], /%MOMM/);
    assert.equal(b.layout.rules.viaDrill, 0.3);
    if (b.vias) assert.match(data['circuit-pcb/fab/PTH.drl'], /C0.300/);
    if (i === 1) {
      const q = b.layout.parts.find((p) => p.type === 'Q')!;
      assert.equal(q.mpn, 'MMBT3904LT1G');
      assert.deepEqual(
        q.pads.map((p) => [p.pin, p.net]),
        [
          [1, 'base'],
          [2, '0'],
          [3, 'out'],
        ],
      );
      assert.match(data['circuit-pcb/schematic.svg'], /3 C · out/);
      assert.match(data['circuit-pcb/network.kicad_sch'], /number "3"/);
      assert.match(data['circuit-pcb/physical-netlist.xml'], /<node ref="Q1" pin="3"\/>/);
      assert.match(data['circuit-pcb/BOM.csv'], /"base","0","out","MMBT3904LT1G"/);
    }
  }
  const board = circuitBoardInfo(stage);
  assert(board.ok);
  const q = board.layout.parts.find((p) => p.type === 'Q')!;
  const moved = { placements: { Q1: { x: q.x, y: q.y + 1.2, rotation: 90 } } };
  const next = circuitBoardInfo(stage, moved);
  assert(next.ok);
  assert.notDeepEqual(board.layout.tracks, next.layout.tracks);
  assert.equal(next.layout.parts.find((p) => p.type === 'Q')!.rotation, 90);
  assert.notEqual(
    circuitBoardFiles(stage)['circuit-pcb/fab/F_Cu.gtl'],
    circuitBoardFiles(stage, moved)['circuit-pcb/fab/F_Cu.gtl'],
  );
});

test('working model rejects DC overcurrent, invalid rules and overlapping footprints', () => {
  const base = normalizeCircuit({
    output: 'v',
    parts: [
      { type: 'V', id: 'V1', p: 'v', n: '0', value: 3.3, ac: 0 },
      { type: 'S', id: 'S1', p: 'v', n: '0', value: 1 },
    ],
  });
  assert.match(circuitBoardInfo(base).reason, /100 mA/);
  const led = circuitPreset('indicator');
  led.parts.find((p) => p.type === 'R')!.value = 82;
  assert.match(circuitBoardInfo(led).reason, /125 mW/);
  const r = circuitPreset('lowpass');
  assert.match(
    circuitBoardInfo({ ...r, board: { viaDiameter: 0.6, viaDrill: 0.5 } }).reason,
    /annular/,
  );
  assert.match(circuitBoardInfo(r, { placements: { R1: { x: 7.3, y: 6.4 } } }).reason, /overlap/);
});

test('pin wiring and editable project documents preserve topology, symbols, rules and PCB placements', () => {
  const base = circuitPreset('lowpass'),
    added = addDevice(base, 'Q'),
    q = added.parts.at(-1)!;
  assert(q.base);
  assert.notDeepEqual(pinPosition(q, 'base', 3), pinPosition(q, 'p', 3));
  assert.equal(symbolAngle(q), 0);
  const detached = detachPin(base, { ref: 'R1', key: 'n' });
  assert.notEqual(detached.parts[1].n, 'out');
  const wired = connectPins(detached, { ref: 'C1', key: 'p' }, { ref: 'R1', key: 'n' });
  assert.equal(wired.parts[1].n, 'out');
  assert.throws(() => connectPins(base, { ref: 'R1', key: 'p' }, { ref: 'C1', key: 'p' }), /short/);
  const doc = {
    ...added,
    board: { clearance: 0.3 },
    parts: added.parts.map((p) => ({ ...p, sx: 225, sy: 100, angle: 90 })),
  };
  const placements = { Q1: { x: 36, y: 8, rotation: 270 as const } };
  assert.deepEqual(readCircuit(serializeCircuit(doc, placements)), { circuit: doc, placements });
  assert.throws(
    () => readCircuit(serializeCircuit(doc, placements).replace('"type": "Q"', '"type": "FET"')),
    /unsupported/,
  );
});

test('the MOSFET uses a source-tied body, source-referenced threshold and routed G/S/D package', () => {
  const fixture = circuitPreset('mosfet'),
    sim = simulateCircuit(fixture);
  assert(sim.dc);
  assert(Math.abs(sim.dc.drain - 0.0406794) < 0.000001);
  assert(Math.abs(sim.dc.gate - 2.72105) < 0.00001);
  const currents = branchCurrents(fixture, sim.dc);
  assert(Math.abs(currents.M1 - currents.R1) < 1e-12);
  const files = circuitFiles(fixture);
  assert.match(files['circuit.cir'], /M1 drain gate 0 0 BL_M1 W=1u L=1u/);
  assert.match(files['circuit.cir'], /NMOS\(LEVEL=1 VTO=1.7/);
  const b = circuitBoardInfo({ ...fixture, board: { height: 13.5 } });
  assert(b.ok);
  const m = b.layout.parts.find((p) => p.type === 'M')!;
  assert.equal(m.mpn, '2N7002,215');
  assert.deepEqual(
    m.pads.map((p) => p.net),
    ['gate', '0', 'drain'],
  );
  const data = circuitBoardFiles(fixture);
  assert.match(data['circuit-pcb/schematic.svg'], /3 D · drain/);
  assert.match(data['circuit-pcb/network.kicad_sch'], /lib_id "Network:M"/);
  const off = {
    ...fixture,
    parts: fixture.parts.map((p) => (p.id === 'M1' ? { ...p, value: 3.5 } : p)),
  };
  assert(simulateCircuit(off).dc!.drain > 3.299);
});

test('part-number selections map 96 E24 resistor values and physical MLCCs without stale BOM assignments', async () => {
  const { sourceCatalog, sourceFor } = await import('../src/lib/labs/component-catalog');
  assert.equal(sourceCatalog.length, 102);
  assert.equal(new Set(sourceCatalog.map((m) => m.mpn)).size, 102);
  for (const [value, code] of [
    [100, '100R'],
    [2200, '2K20'],
    [47000, '47K0'],
    [330000, '330K'],
  ] as const) {
    assert.equal(sourceFor('R', value)?.mpn, 'CRCW1206' + code + 'FKEA');
  }
  const c = circuitPreset('lowpass'),
    bom = () => circuitBoardFiles(c)['circuit-pcb/BOM.csv'];
  assert.match(bom(), /CRCW12061K00FKEA/);
  assert.match(bom(), /GRM21BR71H104KA01L/);
  c.parts[1].value = 3600;
  c.parts[2].value = 47e-9;
  assert.match(bom(), /CRCW12063K60FKEA/);
  assert.match(bom(), /GRM21BR71H473KA01L/);
  c.parts[1].value = 3741;
  assert.equal(sourceFor('R', 3741), undefined);
  assert.doesNotMatch(bom(), /CRCW12063K60FKEA/);
});

test('exported semiconductor models and connector/state annotations survive a SPICE round trip', () => {
  for (const name of ['indicator', 'transistor', 'mosfet']) {
    const c = circuitPreset(name);
    c.parts.push({ type: 'J', id: 'J7', p: c.output, n: '0', value: 1 });
    const deck = circuitFiles(c)['circuit.cir'],
      back = parseSpice(deck);
    assert.deepEqual(back.parts, c.parts);
    assert.deepEqual(
      parseSpice(
        deck.replace('Board Factory circuit analysis', 'Previous Workbench circuit analysis'),
      ).parts,
      c.parts,
    );
    assert.deepEqual(simulateCircuit(back).dc, simulateCircuit(c).dc);
    if (name === 'mosfet')
      assert.throws(
        () => parseSpice(deck.replace('KP=0.08', 'KP=2')),
        /outside the supported library/,
      );
  }
});
