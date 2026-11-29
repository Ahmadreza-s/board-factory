import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import {
  createViewer,
  getViewerParts,
  boardToScreen,
  screenToBoard,
  checkConceptPlacement,
  type PartDetail,
  type Projection,
} from '../src/lib/cad/viewer';
import { makeModel } from '../src/lib/cad/models';
import { circuitBoardFiles, circuitBoardInfo } from '../src/lib/cad/circuit-pcb';
import { normalizeCircuit } from '../src/lib/labs/circuit-lab';
import { controllerLayout, makeControllerFiles } from '../src/lib/engineering/engineering';
import { mountFabView, readFabFiles } from '../src/lib/cad/fab-view';

test('component catalogue exposes distinct NEO devices and exact PCB terminals', () => {
  const parts = getViewerParts({ mode: 'pcb', variant: 2250 });
  assert.equal(new Set(parts.map((p) => p.id)).size, parts.length);
  for (const id of [
    'J1',
    'J2',
    'J3',
    'J4',
    'J5',
    'L1',
    'L2',
    'L3',
    'L4',
    'U1',
    'U2',
    'U3',
    'Q1',
    'Q2',
    'Q3',
    'Q4',
    'T1',
    'HS1',
    'C1',
    'C2',
    'C3',
    'C4',
    'MH1',
    'MH2',
  ])
    assert(
      parts.some((p) => p.id === id),
      id,
    );
  const edit = parts.find((p) => p.id === 'L1')!.position!;
  const copy = getViewerParts({
    mode: 'pcb',
    conceptPlacements: { L1: { x: edit.x + 1.5, y: edit.y + 1.5 } },
  });
  assert.equal(copy.find((p) => p.id === 'L1')!.position!.x, edit.x + 1.5);
  assert(checkConceptPlacement({ mode: 'pcb' }, 'L1', { x: -10, y: 70 }).ok === false);
  const daq = controllerLayout(),
    p = getViewerParts({ mode: 'controller', controllerLayout: daq });
  for (const physical of daq.parts) {
    const d = p.find((v) => v.id === physical.ref)!;
    assert.deepEqual(d.position, { x: physical.x, y: physical.y, rotation: physical.rotation });
    assert.deepEqual(
      d.pins.map((x) => x.net),
      physical.pads.map((x) => x.net || 'NC'),
    );
  }
  assert(p.some((x) => x.id === 'via:1'));
  assert(p.some((x) => x.id === 'net:GND'));
  assert(p.some((x) => x.id === 'U1.1'));
  const changed = controllerLayout({ R1: { x: 17.5, y: 27.2, rotation: 90 } });
  const after = makeModel({ mode: 'controller', controllerLayout: changed });
  assert.equal(after.details.find((p) => p.id === 'R1')?.position?.rotation, 90);
  assert.equal(after.scene.find((p) => p.id === 'R1')?.x, (17.5 - 31) * after.unit);
});
test('board-plane inverse projection preserves actual millimetres at positive and negative elevation', () => {
  for (const az of [-1.3, 0.47, 1.55, 2.8])
    for (const el of [-1.25, -0.36, 0.15, 0.72, 1.569]) {
      const p: Projection = {
        width: 720,
        height: 410,
        scale: 35,
        ox: 355,
        oy: 207,
        ca: Math.cos(az),
        sa: Math.sin(az),
        ce: Math.cos(el),
        se: Math.sin(el),
        unit: 0.225,
        boardW: 62,
        boardH: 38,
      };
      for (const xy of [
        [3.5, 3.5],
        [32, 19],
        [57.1, 29.2],
      ]) {
        const q = boardToScreen(p, xy[0], xy[1], 0.17),
          restored = screenToBoard(p, q[0], q[1], 0.17)!;
        assert(Math.abs(restored.x - xy[0]) < 1e-9 && Math.abs(restored.y - xy[1]) < 1e-9);
      }
    }
});
test('fabrication DOM reads and interacts with both final physical packages', () => {
  const { window, document } = parseHTML('<main></main>'),
    old = globalThis.document;
  Object.assign(globalThis, { document });
  try {
    const target = document.querySelector('main')!;
    for (const [files, w, h, rows] of [
      [makeControllerFiles(), 62, 38, 14],
      [circuitBoardFiles(normalizeCircuit(null)), 38.6, 20.1, 5],
    ] as const) {
      const data = readFabFiles(files);
      assert.deepEqual(data.extent, [0, 0, w, h]);
      assert.equal(data.bom.length, rows);
      assert.equal(data.drills.NPTH.length, 4);
      const f = mountFabView(target, files),
        select = target.querySelector('select')!;
      assert.equal(select.querySelectorAll('option').length, 7);
      select.querySelector('[value="BMask"]')!.setAttribute('selected', '');
      select.dispatchEvent(new window.Event('change'));
      assert.equal(f.getState?.().layer, 'BMask');
      const check = target.querySelector('input')!;
      check.checked = false;
      check.dispatchEvent(new window.Event('change'));
      assert(!target.querySelector('[data-drill=PTH]'));
      target.querySelector('button')!.click();
      assert(f.getState!().zoom > 1);
      (target.querySelector('[aria-label="Fit board"]') as HTMLButtonElement).click();
      assert.equal(f.getState!().zoom, 1);
      f.destroy();
      assert(!target.children.length);
    }
  } finally {
    Object.assign(globalThis, { document: old });
  }
});
test('real viewer input path picks, drags, preserves board geometry on rejection and obeys reduced motion', () => {
  const { window, document } = parseHTML('<main></main>');
  const target = document.querySelector('main')!;
  const events: PartDetail[] = [],
    moves: { ref: string; x: number; y: number }[] = [];
  const previous = {
    window: globalThis.window,
    document: globalThis.document,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
  };
  let frame: FrameRequestCallback | undefined,
    reduce = true;
  Object.assign(globalThis, {
    window,
    document,
    requestAnimationFrame: (cb: FrameRequestCallback) => {
      frame = cb;
      return 1;
    },
    cancelAnimationFrame: () => {
      frame = undefined;
    },
  });
  window.matchMedia = () => ({ matches: reduce }) as MediaQueryList;
  const context = new Proxy(
    {},
    {
      get: (o: Record<PropertyKey, unknown>, key) =>
        key in o
          ? o[key]
          : key === 'createRadialGradient'
            ? () => ({ addColorStop() {} })
            : () => {},
      set: (o: Record<PropertyKey, unknown>, key, value) => {
        o[key] = value;
        return true;
      },
    },
  );
  window.HTMLCanvasElement.prototype.getContext = (() =>
    context) as HTMLCanvasElement['getContext'];
  const tick = (ms = 0) => {
    const cb = frame;
    frame = undefined;
    if (cb) cb(performance.now() + ms);
  };
  const v = createViewer(target, {
    onSelect: (_, d) => events.push(d),
    onMove: (ref, point) => moves.push({ ref, ...point }),
  });
  try {
    const canvas = target.querySelector('canvas')!;
    canvas.getBoundingClientRect = () => ({ width: 740, height: 440, left: 0, top: 0 }) as DOMRect;
    tick();
    const info = circuitBoardInfo(normalizeCircuit(null));
    assert(info.ok);
    v.update({ mode: 'circuit', layout: info.layout, edit: true });
    v.view('top');
    tick();
    const dispatch = (type: string, x: number, y: number, id = 1) => {
      const e = new window.Event(type);
      Object.assign(e, { clientX: x, clientY: y, button: 0, pointerId: id });
      canvas.dispatchEvent(e);
    };
    let where: number[] | null = null;
    for (let y = 150; y < 340 && !where; y += 6)
      for (let x = 160; x < 550 && !where; x += 6) {
        events.length = 0;
        dispatch('pointerdown', x, y);
        dispatch('pointerup', x, y);
        if (events[0]?.id === 'R1') where = [x, y];
      }
    assert(where, 'R1 must be selectable on the actual projected meshes');
    const [x, y] = where;
    dispatch('pointerdown', x, y);
    dispatch('pointermove', x + 18, y - 8);
    dispatch('pointerup', x + 18, y - 8);
    assert.equal(moves.length, 1);
    assert.equal(moves[0].ref, 'R1');
    assert(moves[0].x > 15.3 && moves[0].y > 6.4);
    assert(circuitBoardInfo(normalizeCircuit(null), { placements: { R1: moves[0] } }).ok);
    assert.equal(info.layout.parts.find((p) => p.ref === 'R1')!.x, 15.3);
    v.update({ mode: 'pcb', edit: false });
    tick();
    v.update({ mode: 'exploded' });
    tick();
    assert.equal(Number(canvas.dataset.explosion), 1.0);
    reduce = false;
    v.update({ mode: 'pcb' });
    tick(180);
    const mid = Number(canvas.dataset.explosion);
    assert(mid > 0 && mid < 1);
    v.update({ mode: 'exploded' });
    tick(550);
    assert.equal(Number(canvas.dataset.explosion), 1.0);
    v.update({ separation: 0.43 });
    tick();
    assert.equal(Number(canvas.dataset.explosion), 0.43);
    v.update({ separation: 1 });
    tick();
    assert.equal(Number(canvas.dataset.explosion), 1.0);
    const daq = controllerLayout(),
      model = makeModel({ mode: 'controller', controllerLayout: daq });
    v.update({ mode: 'controller', controllerLayout: daq, traceNet: 'GND', showBackCopper: true });
    v.view('top');
    tick(300);
    const ground = model.features.filter((f) => f.net === 'GND');
    assert.equal(Number(canvas.dataset.traceFeatures), ground.length);
    v.update({ showBackCopper: false });
    tick();
    assert.equal(Number(canvas.dataset.traceFeatures), ground.filter((f) => f.side !== 'B').length);
    v.update({ traceNet: '' });
    tick();
    assert.equal(canvas.dataset.traceFeatures, '0');
    v.view('bottom');
    tick(280);
    v.reset();
    tick(280);
    v.rotate(0.6);
    tick();
    v.zoom(1);
    tick();
  } finally {
    v.destroy();
    Object.assign(globalThis, previous);
  }
  assert.equal(target.children.length, 0);
});

test('orbit preserves world scale through drag, coast and presets while wheel and pinch still zoom', () => {
  const { window, document } = parseHTML('<main></main>'),
    target = document.querySelector('main')!;
  const previous = {
    window: globalThis.window,
    document: globalThis.document,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
  };
  let frame: FrameRequestCallback | undefined,
    now = performance.now(),
    width = 740;
  Object.assign(globalThis, {
    window,
    document,
    requestAnimationFrame: (cb: FrameRequestCallback) => {
      frame = cb;
      return 1;
    },
    cancelAnimationFrame: () => {
      frame = undefined;
    },
  });
  window.matchMedia = () => ({ matches: false }) as MediaQueryList;
  const context = new Proxy(
    {},
    {
      get: (_, key) => (key === 'createRadialGradient' ? () => ({ addColorStop() {} }) : () => {}),
      set: () => true,
    },
  );
  window.HTMLCanvasElement.prototype.getContext = (() =>
    context) as HTMLCanvasElement['getContext'];
  const tick = () => {
    const cb = frame;
    frame = undefined;
    now += 16;
    cb?.(now);
  };
  const v = createViewer(target);
  try {
    const canvas = target.querySelector('canvas')!;
    canvas.getBoundingClientRect = () => ({ width, height: 440, left: 0, top: 0 }) as DOMRect;
    tick();
    const scale = () => Number(canvas.dataset.scale),
      initial = scale(),
      azimuth = Number(canvas.dataset.azimuth);
    const pointer = (type: string, x: number, y: number, id = 1) => {
      const e = new window.Event(type);
      Object.assign(e, { clientX: x, clientY: y, button: 0, pointerId: id });
      canvas.dispatchEvent(e);
      tick();
    };
    const wheel = () => {
      const e = new window.Event('wheel', { cancelable: true });
      Object.assign(e, { deltaY: -40 });
      canvas.dispatchEvent(e);
      tick();
    };
    pointer('pointerdown', 300, 200);
    pointer('pointermove', 420, 230);
    assert.notEqual(Number(canvas.dataset.azimuth), azimuth);
    assert.equal(scale(), initial, 'Dragging changes the orbit without auto-fitting the camera');
    wheel();
    assert.equal(scale(), initial, 'Scrolling during a drag must not zoom');
    pointer('pointerup', 420, 230);
    for (let i = 0; i < 100; i++) {
      tick();
      assert.equal(scale(), initial, 'Inertial orbit must keep the same world scale');
    }
    v.view('top');
    for (let i = 0; i < 30; i++) {
      tick();
      assert.equal(scale(), initial, 'Camera presets must not change zoom');
    }
    wheel();
    const zoomed = scale();
    assert(zoomed > initial, 'Wheel zoom remains available outside a drag');
    pointer('pointerdown', 240, 180);
    pointer('pointerdown', 340, 180, 2);
    pointer('pointermove', 390, 180, 2);
    assert(
      Math.abs(scale() / zoomed - 1.5) < 1e-6,
      'Two-finger pinch still changes scale proportionally',
    );
    pointer('pointerup', 390, 180, 2);
    const pinched = scale();
    pointer('pointermove', 280, 195);
    assert.equal(
      scale(),
      pinched,
      'Returning to a single finger resumes orbit at the current zoom',
    );
    pointer('pointerup', 280, 195);
    width = 1000;
    window.dispatchEvent(new window.Event('resize'));
    tick();
    const resized = scale();
    assert(resized > 0);
    v.rotate(0.5);
    for (let i = 0; i < 30; i++) {
      tick();
      assert.equal(scale(), resized, 'Rotation remains stable after viewport resize');
    }
    v.reset();
    for (let i = 0; i < 30; i++) tick();
    assert(scale() < resized, 'Fit model resets explicit zoom');
  } finally {
    v.destroy();
    Object.assign(globalThis, previous);
  }
});
