import test from 'node:test';
import assert from 'node:assert/strict';
import { sampleProject, normalizeProject, projectFile } from '../src/lib/project';
import { pack, mechFiles } from '../src/lib/package';
import {
  caseParts,
  makeCaseMesh,
  defaultCase,
  binarySTL,
  type CasePart,
} from '../src/lib/mechanics';
function unpack(zip: Uint8Array) {
  const files = new Map<string, Uint8Array>(),
    view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  for (let pos = 0; pos + 30 <= zip.length && view.getUint32(pos, true) === 0x04034b50;) {
    assert.equal(view.getUint16(pos + 8, true), 0);
    const size = view.getUint32(pos + 18, true),
      n = view.getUint16(pos + 26, true),
      extra = view.getUint16(pos + 28, true),
      at = pos + 30;
    const name = new TextDecoder().decode(zip.subarray(at, at + n));
    pos = at + n + extra;
    files.set(name, zip.subarray(pos, pos + size));
    pos += size;
  }
  return files;
}
test('project restore preserves circuit, board placement, measurement and mechanical parameters', () => {
  const p = sampleProject();
  p.config.referenceMv = 3250;
  p.config.filters = [{ rOhm: 4700, cNf: 100 }, ...Array(3).fill({ rOhm: 1000, cNf: 10 })];
  p.daqParts = { U1: { x: 32, y: 18, rotation: 90 } };
  p.conceptParts = { L1: { x: 27, y: 35, rotation: 90 } };
  p.completed = [1, 4];
  p.mechanical.width = 360;
  p.seedBasis = 'Test fixture';
  const next = normalizeProject(JSON.parse(projectFile(p)).project);
  assert.deepEqual(next.daqParts, p.daqParts);
  assert.equal(next.config.filters?.[0].rOhm, 4700);
  assert.equal(next.conceptParts.L1.rotation, 90);
  assert.equal(next.mechanical.width, 360);
  assert.deepEqual(next.completed, [1, 4]);
  assert.equal(next.config.referenceMv, 3250);
});
test('default and extreme case and mold meshes are oriented, watertight and dimensionally bounded', () => {
  for (const params of [
    defaultCase,
    { width: 100, depth: 75, height: 20, wall: 5 },
    { width: 500, depth: 400, height: 95, wall: 2 },
    { width: 112, depth: 85, height: 35, wall: 3 },
  ]) {
    for (const part of Object.keys(caseParts) as CasePart[]) {
      const mesh = makeCaseMesh(part, params),
        p = mesh.positions,
        edges = new Map<string, [number, number]>();
      let volume = 0;
      const id = (v: number[]) => v.map((x) => Math.round(x * 1e4)).join(',');
      for (let i = 0; i < p.length; i += 9) {
        const [a, b, c] = [0, 3, 6].map((k) => [...p.subarray(i + k, i + k + 3)]);
        volume +=
          (a[0] * (b[1] * c[2] - b[2] * c[1]) +
            a[1] * (b[2] * c[0] - b[0] * c[2]) +
            a[2] * (b[0] * c[1] - b[1] * c[0])) /
          6;
        for (const [u, w] of [
          [a, b],
          [b, c],
          [c, a],
        ]) {
          const v = id(u),
            z = id(w),
            key = [v, z].sort().join(':');
          const e = edges.get(key) || [0, 0];
          e[0]++;
          e[1] += v < z ? 1 : -1;
          edges.set(key, e);
        }
      }
      for (const val of edges.values()) assert.deepEqual(val, [2, 0]);
      assert(volume > 0);
      assert.equal(binarySTL(mesh).byteLength, 84 + (p.length / 9) * 50);
    }
  }
});
test('complete sample ZIP includes real physical data, editable electronics and mold geometry', () => {
  const p = sampleProject();
  const out = pack(p, 'all');
  const files = unpack(out.content as Uint8Array);
  const names = [...files.keys()];
  assert(names.length > 60);
  for (const ext of [
    '.gtl',
    '.gbl',
    '.gto',
    '.gtp',
    '.gts',
    '.drl',
    '.kicad_pcb',
    '.kicad_sch',
    '.hex',
    '.c',
    '.3mf',
    '.scad',
    '.csv',
    '.json',
    '.svg',
  ])
    assert(
      names.some((n) => n.endsWith(ext)),
      ext,
    );
  const mf = JSON.parse(new TextDecoder().decode(files.get('release-manifest.json')));
  assert.deepEqual(mf.excludedOrBlocked, []);
  for (const part of Object.keys(caseParts)) {
    const zip = files.get('mechanical/' + part + '.3mf');
    assert(zip);
    const pkg = unpack(zip);
    const model = new TextDecoder().decode(pkg.get('3D/3dmodel.model'));
    assert.match(model, /unit="millimeter"/);
    const count = Array.from(model.matchAll(/<triangle /g)).length;
    const stl = files.get('mechanical/' + part + '.stl')!;
    assert.equal(new DataView(stl.buffer, stl.byteOffset).getUint32(80, true), count);
  }
  p.kind = 'generic';
  p.circuit.parts[0].value = 400;
  const project = unpack(pack(p, 'all').content as Uint8Array);
  assert(![...project.keys()].some((k) => k.startsWith('ACQ4/')));
  assert.match(new TextDecoder().decode(project.get('release-manifest.json')), /Signal PCB:/);
});
