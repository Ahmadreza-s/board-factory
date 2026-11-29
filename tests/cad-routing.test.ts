import { test } from 'node:test';
import assert from 'node:assert/strict';
import { circuitBoardFiles, circuitBoardInfo } from '../src/lib/cad/circuit-pcb';
import { normalizeCircuit } from '../src/lib/labs/circuit-lab';

const demo = normalizeCircuit(null);
const file = (files, suffix) => files[Object.keys(files).find((k) => k.endsWith(suffix))];
function readCopper(text, side) {
  const apertures = new Map(),
    shapes = [];
  let aperture, at;
  for (const line of text.split(/\r?\n/)) {
    let m = line.match(/^%ADD(\d+)([CR]),([.\dX]+)\*%$/);
    if (m) {
      apertures.set(+m[1], { shape: m[2], size: m[3].split('X').map(Number) });
      continue;
    }
    m = line.match(/^D(\d+)\*$/);
    if (m) {
      aperture = apertures.get(+m[1]);
      assert(aperture);
      continue;
    }
    m = line.match(/^X(-?\d+)Y(-?\d+)D0([123])\*$/);
    if (!m) continue;
    const p = [Number(m[1]) / 1e6, Number(m[2]) / 1e6];
    if (m[3] === '1') {
      assert(at && aperture.shape === 'C');
      shapes.push({ a: at, b: p, r: aperture.size[0] / 2, side });
    } else if (m[3] === '3') {
      const [w, h] = aperture.size;
      shapes.push(
        aperture.shape === 'C'
          ? { a: p, b: p, r: w / 2, side }
          : { a: [p[0] - w / 2, p[1] - h / 2], b: [p[0] + w / 2, p[1] + h / 2], r: 0, side },
      );
    }
    at = p;
  }
  return shapes;
}
function gap(a, b) {
  const distances = [0, 1].map((axis) =>
    Math.max(
      0,
      Math.min(a.a[axis], a.b[axis]) - Math.max(b.a[axis], b.b[axis]),
      Math.min(b.a[axis], b.b[axis]) - Math.max(a.a[axis], a.b[axis]),
    ),
  );
  return Math.hypot(...distances) - a.r - b.r;
}
function sexpr(text) {
  const stack = [],
    root = [];
  for (const token of text.match(/"(?:[^"\\]|\\.)*"|\(|\)|[^\s()]+/g)) {
    if (token === '(') {
      const list = [];
      (stack.at(-1) || root).push(list);
      stack.push(list);
    } else if (token === ')') {
      assert(stack.length);
      stack.pop();
    } else stack.at(-1).push(token.startsWith('"') ? JSON.parse(token) : token);
  }
  assert.equal(stack.length, 0);
  return root[0];
}
function verifyFilms(c, options = {}) {
  const files = circuitBoardFiles(c, options),
    b = JSON.parse(file(files, 'layout.json'));
  const f = readCopper(file(files, 'F_Cu.gtl'), 'F'),
    g = readCopper(file(files, 'B_Cu.gbl'), 'B'),
    copper = f.concat(g);
  const roots = copper.map((_, i) => i);
  const root = (i) => {
    while (roots[i] !== i) i = roots[i];
    return i;
  };
  const join = (i, j) => {
    roots[root(i)] = root(j);
  };
  for (let i = 0; i < copper.length; i++)
    for (let j = i + 1; j < copper.length; j++) {
      if (copper[i].side === copper[j].side && gap(copper[i], copper[j]) <= 1e-6) join(i, j);
    }
  const drills = [...file(files, 'PTH.drl').matchAll(/^X(-?[.\d]+)Y(-?[.\d]+)$/gm)].map((m) =>
    m.slice(1).map(Number),
  );
  assert.equal(drills.length, b.vias.length + b.pads.filter((p) => p.thru).length);
  for (const at of drills) {
    const selected = copper
      .map((s, i) => (gap(s, { a: at, b: at, r: 0 }) < 1e-7 ? i : -1))
      .filter((i) => i >= 0);
    assert(
      selected.some((i) => copper[i].side === 'F') && selected.some((i) => copper[i].side === 'B'),
    );
    selected.forEach((i) => join(i, selected[0]));
  }
  const physicalNets = new Map(),
    expected = new Map(c.parts.map((p) => [p.id, [p.p, p.n]]));
  expected.set('OUT', [c.output, '0']);
  for (const part of b.parts) {
    assert.deepEqual(part.nodes, expected.get(part.sim));
    for (const [j, p] of part.pads.entries()) {
      const layerRoot = root(
        copper.findIndex((s) => s.side === 'F' && gap(s, { a: p.at, b: p.at, r: 0 }) < 1e-6),
      );
      assert.notEqual(layerRoot, undefined);
      const label = expected.get(part.sim)[j];
      if (physicalNets.has(label)) assert.equal(layerRoot, physicalNets.get(label));
      physicalNets.set(label, layerRoot);
    }
  }
  assert.equal(new Set(physicalNets.values()).size, physicalNets.size);
  assert.equal(new Set(copper.map((_, i) => root(i))).size, physicalNets.size);
  const board = sexpr(file(files, 'network.kicad_pcb'));
  assert.equal(board[0], 'kicad_pcb');
  assert.equal(board.filter((i) => i[0] === 'via').length, b.vias.length);
  assert.equal(board.filter((i) => i[0] === 'footprint').length, b.parts.length + 4);
  assert.equal(board.filter((i) => i[0] === 'segment').length, b.tracks.length);
  assert.equal(file(files, 'NPTH.drl').match(/^X/gm).length, 4);
  assert(Object.keys(files).length >= 20);
  assert.equal(sexpr(file(files, 'network.kicad_sch'))[0], 'kicad_sch');
}
test('default filter has a connected two-layer manufacturing package', () => verifyFilms(demo));
test('changed topology, nonstandard ref, two external sources, shared nets and capacitors survive Gerber readback', () => {
  const c = {
    output: 'sense',
    parts: [
      { id: 'V1', type: 'V', p: 'a', n: '0', value: 2, ac: 0.02 },
      { id: 'V2', type: 'V', p: 'b', n: '0', value: 1, ac: 0 },
      { id: 'R3', type: 'R', p: 'a', n: 'sense', value: 10000 },
      { id: 'RLOADLONGNAME', type: 'R', p: 'b', n: 'sense', value: 2200 },
      { id: 'C1', type: 'C', p: 'sense', n: '0', value: 470e-9 },
      { id: 'C2', type: 'C', p: 'a', n: 'b', value: 22e-9 },
    ],
  };
  verifyFilms(c);
  assert.deepEqual(circuitBoardFiles(c), circuitBoardFiles(c));
});
test('one to twelve different input networks yield deterministically connected output', () => {
  for (let i = 1; i <= 12; i++) {
    const parts = [{ id: 'V1', type: 'V', p: 'in', n: '0', value: 3.3, ac: 0.2 }];
    let last = 'in';
    for (let j = 0; j < i; j++) {
      const net = j === i - 1 ? 'out' : 'n' + (j % 6);
      if (net === last) continue;
      parts.push({ id: 'R' + j, type: 'R', p: last, n: net, value: 6800 + j * 10 });
      last = net;
    }
    parts.push({ id: 'C1', type: 'C', p: 'out', n: '0', value: 15e-9 });
    verifyFilms({ parts, output: 'out' });
  }
});
test('out-of-envelope and disconnected geometries never export', () => {
  for (const transform of [
    (c) => {
      c.parts[0].value = 24;
    },
    (c) => {
      c.parts[1].value = 0.1;
    },
    (c) => {
      c.parts[0].n = 'out';
    },
    (c) => {
      c.parts[1].id = 'V1';
    },
    (c) => {
      c.parts[1].n = 'in';
    },
    (c) => {
      delete c.parts[1].n;
    },
    (c) => {
      c.parts[2].value = 220e-6;
    },
    (c) => {
      c.output = '0';
    },
    (c) => {
      c.parts[1].value = 10;
    },
    (c) => {
      c.parts.push({ type: 'R', id: 'RX', p: 'left', n: 'right', value: 1000 });
    },
    (c) => {
      c.parts.push({ ...c.parts[0], id: 'V2' });
    },
    (c) => {
      c.parts.push(...c.parts, ...c.parts, ...c.parts, ...c.parts, ...c.parts);
    },
  ]) {
    const c = structuredClone(demo);
    transform(c);
    const i = circuitBoardInfo(c);
    assert.equal(i.ok, false);
    assert(i.reason.length);
    assert.throws(() => circuitBoardFiles(c));
  }
});

test('placement regenerates coordinates, trace topology, native rotation, and physical films atomically', () => {
  const original = structuredClone(demo),
    options = {
      placements: { R1: { x: 17, y: 8.45, rotation: 90 }, J2: { x: 32, y: 6.4, rotation: 180 } },
    };
  const before = circuitBoardInfo(demo),
    changed = circuitBoardInfo(demo, options);
  assert(before.ok && changed.ok);
  assert.notDeepEqual(changed.layout.tracks, before.layout.tracks);
  assert.equal(changed.layout.parts.find((p) => p.ref === 'R1').pads[0].at[1], 6.85);
  assert.deepEqual(demo, original);
  verifyFilms(demo, options);
  const files = circuitBoardFiles(demo, options),
    native = sexpr(file(files, 'network.kicad_pcb'));
  const fp = native.find(
    (n) =>
      Array.isArray(n) &&
      n[0] === 'footprint' &&
      n.some((k) => Array.isArray(k) && k[0] === 'fp_text' && k[2] === 'R1'),
  );
  assert.equal(fp.find((k) => k[0] === 'at')[3], '90');
  const [cx, cy] = fp
    .find((k) => k[0] === 'at')
    .slice(1, 3)
    .map(Number);
  const local = fp
    .find((k) => k[0] === 'pad' && k[1] === '1')
    .find((k) => k[0] === 'at')
    .slice(1, 3)
    .map(Number);
  assert.deepEqual(
    [cx + local[1], +(changed.height - (cy - local[0])).toFixed(3)],
    changed.layout.parts.find((p) => p.ref === 'R1').pads[0].at,
  );
  assert(file(files, 'positions.csv').includes('"R1","17","8.45","Top","90"'));
  assert(file(files, 'network.kicad_sch').includes(fp.find((k) => k[0] === 'path')[1].slice(1)));
  const previousFiles = JSON.stringify(files);
  const compact = circuitBoardInfo(demo, { height: 10 });
  assert(compact.ok && compact.layout.routeMethod === 'grid');
  verifyFilms(demo, { height: 10 });
  for (const rejected of [
    { placements: { C1: { x: 7.3, y: 6.4 } } },
    { placements: { R1: { x: -10 } } },
    { placements: { J2: { rotation: 45 } } },
    { height: 9.9 },
    { width: 20 },
  ]) {
    assert(!circuitBoardInfo(demo, rejected).ok);
    assert.throws(() => circuitBoardFiles(demo, rejected));
  }
  assert.equal(JSON.stringify(circuitBoardFiles(demo, options)), previousFiles);
});
