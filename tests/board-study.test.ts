import test from 'node:test';
import assert from 'node:assert/strict';
import { sampleProject } from '../src/lib/project';
import { controllerLayout } from '../src/lib/engineering/engineering';
import { circuitBoardInfo } from '../src/lib/cad/circuit-pcb';
import { makeModel } from '../src/lib/cad/models';
import { circuitPreset } from '../src/lib/labs/editor';
import { exampleProject } from '../src/lib/project-catalog';
import { EXAMPLE_CATALOGS } from '../src/lib/learning/examples';
import { remoteCircuitForKey } from '../src/lib/learning/examples';
import {
  buildBoardStudy,
  studyBoardOptions,
  type BoardStudyDocument,
} from '../src/lib/schematic/board-study';
import { layoutStudy } from '../src/lib/schematic/study-layout';

function validate(doc: BoardStudyDocument) {
  assert.deepEqual(doc.sections.flatMap((s) => s.refs).sort(), doc.parts.map((p) => p.ref).sort());
  assert.equal(new Set(doc.parts.map((p) => p.ref)).size, doc.parts.length);
  const layout = layoutStudy(doc);
  assert.deepEqual(
    layout.sections.flatMap((s) => s.parts.map((p) => p.part.ref)).sort(),
    doc.parts.map((p) => p.ref).sort(),
  );
  for (const section of layout.sections)
    for (const part of section.parts) {
      assert(part.y >= section.y && part.y + part.height <= section.y + section.height);
      assert(part.x >= section.x && part.x + part.width <= section.x + section.width);
      for (const pin of part.pins) {
        assert(Number.isFinite(pin.x) && Number.isFinite(pin.y));
        assert(pin.x >= part.x && pin.x <= part.x + part.width);
        assert(pin.y >= part.y && pin.y <= part.y + part.height);
      }
    }
  for (const net of doc.nets)
    for (const endpoint of net.endpoints) {
      assert.equal(
        doc.parts.find((p) => p.ref === endpoint.ref)?.pins.find((p) => p.number === endpoint.pin)
          ?.net,
        net.name,
      );
    }
}

test('ACQ4 study preserves all physical pins, configured parts and no-connects', () => {
  const p = sampleProject();
  p.config.filters[0] = { rOhm: 2200, cNf: 47 };
  p.daqParts = { R1: { x: 19, y: 20, rotation: 90 } };
  const before = structuredClone(p),
    doc = buildBoardStudy(p, 'controller');
  const board = controllerLayout(p.daqParts, p.config.filters);
  assert.equal(doc.parts.length, 13);
  assert.equal(doc.parts.flatMap((p) => p.pins).length, 44);
  assert.equal(doc.parts.find((p) => p.ref === 'U1')?.pins.filter((p) => p.net === null).length, 6);
  assert(!doc.nets.some((n) => n.name === '' || n.name === 'NC'));
  for (const part of board.parts) {
    const actual = doc.parts.find((p) => p.ref === part.ref)!;
    assert.equal(actual.value, part.value);
    assert.equal(actual.footprint, part.footprint);
    assert.deepEqual(actual.position, { x: part.x, y: part.y, rotation: part.rotation });
    assert.deepEqual(
      actual.pins.map((p) => [p.number, p.net]),
      part.pads.map((p) => [String(p.pin), p.net || null]),
    );
  }
  assert.deepEqual(
    doc.nets
      .find((n) => n.name === 'ADC1')
      ?.endpoints.map((p) => p.ref + '.' + p.pin)
      .sort(),
    ['C1.1', 'R1.2', 'U1.2'],
  );
  validate(doc);
  assert.deepEqual(p, before);
});

test('every supported signal topology uses actual PCB reference and footprint pin mapping', () => {
  const p = sampleProject();
  for (const preset of ['lowpass', 'rlc', 'indicator', 'transistor', 'mosfet']) {
    p.circuit = circuitPreset(preset);
    const board = circuitBoardInfo(p.circuit, { placements: p.passiveParts });
    assert(board.ok, preset + ': ' + board.reason);
    const doc = buildBoardStudy(p, 'signal');
    assert.equal(doc.basis, 'pcb');
    assert.equal(doc.parts.length, board.layout.parts.length);
    for (const part of board.layout.parts) {
      const actual = doc.parts.find((p) => p.ref === part.ref)!;
      assert.equal(actual.simulatorRef, part.sim);
      assert.deepEqual(
        actual.pins.map((p) => [p.number, p.net]),
        part.pads.map((p) => [String(p.pin), p.net]),
      );
      if (part.type === 'Q')
        assert.deepEqual(
          actual.pins.map((p) => p.name),
          ['B', 'E', 'C'],
        );
      if (part.type === 'M')
        assert.deepEqual(
          actual.pins.map((p) => p.name),
          ['G', 'S', 'D'],
        );
      if (part.type === 'E' || part.type === 'D')
        assert.deepEqual(
          actual.pins.map((p) => p.name),
          ['K', 'A'],
        );
    }
    assert(doc.parts.some((p) => p.type === 'J' && p.simulatorRef === 'OUT'));
    validate(doc);
  }
  p.passiveParts = { R1: { x: -1000 } };
  const invalid = buildBoardStudy(p, 'signal');
  assert.equal(invalid.basis, 'circuit');
  assert(invalid.notes[0]);
  validate(invalid);
  p.circuit = circuitPreset('indicator');
  const diodeFallback = buildBoardStudy(p, 'signal');
  assert.equal(diodeFallback.basis, 'circuit');
  const led = p.circuit.parts.find((p) => p.type === 'E')!;
  assert.deepEqual(
    diodeFallback.parts.find((p) => p.type === 'E')?.pins.map((p) => [p.number, p.net]),
    [
      ['K', led.n],
      ['A', led.p],
    ],
  );
});

test('NEO study covers all model references without inventing electrical connections', () => {
  const p = sampleProject();
  p.blocks = [];
  const doc = buildBoardStudy(p, 'system');
  assert.equal(doc.basis, 'concept');
  assert.deepEqual(
    doc.parts.map((p) => p.ref).sort(),
    makeModel({ mode: 'pcb', variant: p.config.variant, conceptPlacements: p.conceptParts })
      .details.map((p) => p.id)
      .sort(),
  );
  assert.equal(doc.nets.length, 0);
  assert(doc.parts.every((p) => p.pins.length === 0));
  assert(doc.notes.some((n) => n.includes('netlist')));
  validate(doc);
});

test('remote harness derives connector numbering, external supply, switches and emitter leads', () => {
  const p = sampleProject();
  p.kind = 'generic';
  p.exampleId = 'tv-remote';
  p.circuit = remoteCircuitForKey();
  assert.deepEqual(
    studyBoardOptions(p).map((o) => o.id),
    ['controller', 'signal', 'harness'],
  );
  const doc = buildBoardStudy(p, 'harness');
  assert.equal(doc.basis, 'external');
  const board = circuitBoardInfo(p.circuit);
  assert(board.ok);
  for (const part of board.layout.parts.filter((p) => p.type === 'J')) {
    const actual = doc.parts.find((p) => p.ref === 'KEYPAD.' + part.ref)!;
    assert.equal(actual.simulatorRef, part.sim);
    assert.equal(actual.pins.length, part.pads.length);
  }
  assert(
    doc.nets
      .find((n) => n.name === 'KEYPAD_ADC')
      ?.endpoints.some((e) => e.ref === 'ACQ4.J1' && e.pin === '2'),
  );
  assert.deepEqual(doc.nets.find((n) => n.name === 'IR_ANODE')?.endpoints, [
    { ref: 'EXT.R_IR', pin: '2' },
    { ref: 'EXT.D_IR', pin: 'A' },
  ]);
  assert(
    doc.nets
      .find((n) => n.name === 'GND')
      ?.endpoints.some((e) => e.ref === 'EXT.D_IR' && e.pin === 'K'),
  );
  assert.equal(doc.parts.find((p) => p.ref === 'EXT.SUPPLY')?.pins[0].net, '3V3');
  assert.equal(
    doc.parts.find((p) => p.ref === 'ACQ4.J1')?.pins.filter((p) => p.net === null).length,
    3,
  );
  validate(doc);
  p.circuit.parts = p.circuit.parts.filter((p) => p.id !== 'R2');
  const unavailable = buildBoardStudy(p, 'harness');
  assert.equal(unavailable.basis, 'unavailable');
  assert.equal(unavailable.parts.length, 0);
  assert.match(unavailable.notes[0], /reference connections/);
});

test('board selection only exposes assemblies available in the active project', () => {
  const p = sampleProject();
  assert.deepEqual(
    studyBoardOptions(p).map((o) => o.id),
    ['system', 'controller', 'signal'],
  );
  p.kind = 'generic';
  assert.deepEqual(
    studyBoardOptions(p).map((o) => o.id),
    ['signal'],
  );
  assert.throws(() => buildBoardStudy(p, 'controller'), /not part/);
});

test('all catalog examples have a complete study of their generated signal board', () => {
  for (const example of EXAMPLE_CATALOGS) {
    const p = exampleProject(example.id);
    const doc = buildBoardStudy(p, 'signal');
    const board = circuitBoardInfo(p.circuit, { placements: p.passiveParts });
    assert(board.ok, example.id);
    assert.equal(doc.basis, 'pcb');
    assert.equal(doc.parts.length, board.layout.parts.length);
    assert.equal(doc.parts.flatMap((p) => p.pins).length, board.layout.pads.length);
    validate(doc);
  }
});
