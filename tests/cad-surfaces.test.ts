import assert from 'node:assert/strict';
import test from 'node:test';
import { Mesh, OrthographicCamera, Raycaster, Vector3 } from 'three';
import { buildSurface, setProjectionCamera } from '../src/lib/cad/gpu-scene';
import { makeModel } from '../src/lib/cad/models';
import type { Projection } from '../src/lib/cad/cad-types';
import { controllerLayout } from '../src/lib/engineering/engineering';
import { circuitBoardInfo } from '../src/lib/cad/circuit-pcb';
import { exampleProject } from '../src/lib/project-catalog';

test('GPU world coordinates project onto the exact same face, pin and drag hit points as the Canvas picker', () => {
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 120);
  for (const az of [-2.35, -0.65, 0.47, 0, 2.7])
    for (const el of [-1.569, -0.72, 0.17, 0.72, 1.569]) {
      const p: Projection = {
        width: 730,
        height: 398,
        scale: 34.8,
        ox: 369.2,
        oy: 214.3,
        ca: Math.cos(az),
        sa: Math.sin(az),
        ce: Math.cos(el),
        se: Math.sin(el),
        unit: 1,
        boardW: 14,
        boardH: 8,
      };
      setProjectionCamera(camera, p);
      for (const [x, y, z] of [
        [-6, 0, -3],
        [6, 0.04, 3.5],
        [3, 2, 1.5],
        [-4, -0.6, -3],
      ]) {
        const screen = new Vector3(x, y, z).project(camera),
          pixel = [((screen.x + 1) * p.width) / 2, ((1 - screen.y) * p.height) / 2];
        assert(Math.abs(pixel[0] - (p.ox + p.scale * (p.ca * x - p.sa * z))) < 1e-6);
        assert(
          Math.abs(pixel[1] - (p.oy + p.scale * (p.se * (p.sa * x + p.ca * z) - p.ce * y))) < 1e-6,
        );
      }
    }
});

test('authored part surfaces produce finite, outward-wound, physically shaded material batches', () => {
  const model = makeModel({ mode: 'pcb' });
  for (const id of ['L1', 'T1', 'Q1', 'C1', 'HS1', 'U1']) {
    const part = model.scene.find((p) => p.id === id)!;
    const gpu = buildSurface({ ...part, art: [], under: [] });
    assert(gpu.group.children.length > 0);
    for (const mesh of gpu.group.children) {
      assert(mesh instanceof Mesh);
      assert.equal(mesh.material.type, 'MeshPhysicalMaterial');
      const position = mesh.geometry.getAttribute('position'),
        normal = mesh.geometry.getAttribute('normal');
      assert(position.count > 0 && position.count % 3 === 0);
      for (let i = 0; i < position.count; i += 3) {
        const a = new Vector3().fromBufferAttribute(position, i),
          b = new Vector3().fromBufferAttribute(position, i + 1),
          c = new Vector3().fromBufferAttribute(position, i + 2);
        const orientation = b
          .sub(a)
          .cross(c.sub(a))
          .dot(new Vector3().fromBufferAttribute(normal, i));
        assert(Number.isFinite(orientation) && orientation >= -1e-6, id + ' GPU triangle winding');
      }
    }
    for (const res of gpu.resources) res.dispose();
  }
});

test('pin/net highlights use the routed electrical model and include both sides and plated vias', () => {
  const board = controllerLayout(),
    model = makeModel({ mode: 'controller', controllerLayout: board });
  for (const t of board.tracks) {
    const annotated = model.features.filter(
      (f) => f.side === t.side && f.net === t.net && f.detail.id === 'net:' + t.net,
    );
    assert(annotated.length >= t.points.length - 1);
  }
  for (const part of board.parts)
    for (const pad of part.pads) {
      const f = model.features.find((x) => x.detail.id === part.ref + '.' + pad.pin);
      assert(f);
      assert.equal(f.net, pad.net || 'NC');
      assert.equal(f.side, pad.hole ? 'both' : 'F');
    }
  board.vias.forEach((v, i) => {
    const f = model.features.find((x) => x.detail.id === 'via:' + (i + 1));
    assert.equal(f?.net, v.net);
    assert.equal(f?.side, 'both');
  });
  const project = exampleProject('tv-remote'),
    info = circuitBoardInfo(project.circuit);
  assert(info.ok);
  const keypad = makeModel({ mode: 'circuit', layout: info.layout });
  const contacts = keypad.details.filter((p) => p.description.includes('normally-open switch'));
  assert.equal(contacts.length, 3);
  assert(contacts.every((c) => c.pins.length === 2));
  assert(keypad.features.some((f) => f.net === 'adc_key'));
});

test('GPU substrate slots match every manufacturing drill without opaque faces across the bore', () => {
  const daq = controllerLayout(),
    m = makeModel({ mode: 'controller', controllerLayout: daq });
  const substrate = m.scene.find((p) => p.id === 'PCB1')!,
    g = buildSurface({ ...substrate, art: [], under: [] });
  const count =
    daq.holes.length +
    daq.vias.length +
    daq.parts.flatMap((p) => p.pads).filter((p) => p.hole).length;
  assert.equal(substrate.bores?.length, count);
  const ray = new Raycaster(),
    down = new Vector3(0, -1, 0);
  g.group.updateMatrixWorld(true);
  const hits = (x: number, z: number) => {
    ray.set(new Vector3(x, 5, z), down);
    return ray.intersectObjects(g.group.children).length;
  };
  for (const b of substrate.bores!)
    assert.equal(hits(b.x, b.z), 0, 'A drilled hole must be open at its center.');
  assert(
    hits((12 - daq.width / 2) * m.unit, (daq.height / 2 - 8) * m.unit) > 0,
    'Board laminate remains between the pads.',
  );
  for (const res of g.resources) res.dispose();
});
