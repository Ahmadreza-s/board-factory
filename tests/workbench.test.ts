import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { createElement, act, useState } from 'react';
import { exampleProject } from '../src/lib/project-catalog';
import { sampleProject, type Project } from '../src/lib/project';
import { circuitBoardFiles, circuitBoardInfo } from '../src/lib/cad/circuit-pcb';
import { boardToScreen, type Projection, type ViewerState } from '../src/lib/cad/viewer';
import { makeModel } from '../src/lib/cad/models';
import { controllerLayout, makeControllerFiles } from '../src/lib/engineering/engineering';

test('React workbench: actual canvas picking, routed placement, rejection, undo and concept scope', async () => {
  // A DOM-only renderer mounts the actual React component, controls and canvas
  // picker. Only pixel drawing and platform layout measurements are stubbed.
  const { window, document } = parseHTML(
    '<!doctype html><html><body><main id="root"></main></body></html>',
  );
  const W = 760,
    H = 440,
    frames = new Map<number, FrameRequestCallback>();
  let serial = 0,
    now = performance.now();
  const raf = (fn: FrameRequestCallback) => {
    const id = ++serial;
    frames.set(id, fn);
    return id;
  };
  const caf = (id: number) => {
    frames.delete(id);
  };
  const touched = new Map<string, PropertyDescriptor | undefined>();
  const define = (key: string, value: unknown) => {
    touched.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  };
  for (const [key, value] of Object.entries({
    window,
    document,
    HTMLElement: window.HTMLElement,
    Element: window.Element,
    SVGElement: window.SVGElement,
    Node: window.Node,
    requestAnimationFrame: raf,
    cancelAnimationFrame: caf,
    IS_REACT_ACT_ENVIRONMENT: true,
  }))
    define(key, value);
  window.requestAnimationFrame = raf;
  window.cancelAnimationFrame = caf;
  window.matchMedia = (() => ({
    matches: true,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
  })) as typeof window.matchMedia;
  window.getComputedStyle = (() => ({
    getPropertyValue: () => '',
    transform: 'none',
    opacity: '1',
  })) as typeof window.getComputedStyle;
  const dialogPrototype = Object.getPrototypeOf(document.createElement('dialog'));
  const showDialog = Object.getOwnPropertyDescriptor(dialogPrototype, 'showModal'),
    closeDialog = Object.getOwnPropertyDescriptor(dialogPrototype, 'close');
  Object.defineProperty(dialogPrototype, 'showModal', {
    configurable: true,
    value: function (this: HTMLElement) {
      this.setAttribute('open', '');
    },
  });
  Object.defineProperty(dialogPrototype, 'close', {
    configurable: true,
    value: function (this: HTMLElement) {
      this.removeAttribute('open');
    },
  });
  Object.defineProperty(document, 'oninput', { configurable: true, value: null });
  // A single-select also deselects options in sibling optgroups. LinkeDOM's
  // selected setter normally only updates siblings in the same parent.
  const originalSelected = Object.getOwnPropertyDescriptor(
    window.HTMLOptionElement.prototype,
    'selected',
  )!;
  Object.defineProperty(window.HTMLOptionElement.prototype, 'selected', {
    ...originalSelected,
    set(this: HTMLOptionElement, value: boolean) {
      if (value) {
        const select = this.closest('select');
        if (select && !select.multiple)
          for (const option of select.querySelectorAll('option[selected]'))
            if (option !== this) option.removeAttribute('selected');
      }
      originalSelected.set!.call(this, value);
    },
  });
  const noop = () => undefined;
  const context = new Proxy({} as Record<PropertyKey, unknown>, {
    get: (o, key) =>
      key in o ? o[key] : key === 'createRadialGradient' ? () => ({ addColorStop: noop }) : noop,
    set: (o, k, v) => {
      o[k] = v;
      return true;
    },
  });
  const originalContext = window.HTMLCanvasElement.prototype.getContext;
  const originalBounds = window.HTMLCanvasElement.prototype.getBoundingClientRect;
  window.HTMLCanvasElement.prototype.getContext = (() =>
    context) as HTMLCanvasElement['getContext'];
  window.HTMLCanvasElement.prototype.getBoundingClientRect = () =>
    ({ width: W, height: H, top: 0, left: 0, bottom: H, right: W, x: 0, y: 0 }) as DOMRect;

  const { createRoot } = await import('react-dom/client');
  const { Workbench } = await import('../src/components/Workbench');
  const host = document.querySelector('main')!,
    root = createRoot(host);
  let saved = sampleProject();
  function Harness() {
    const [project, set] = useState<Project>(saved);
    return createElement(Workbench, {
      p: project,
      edit: (patch) =>
        set((previous) => {
          saved = { ...previous, ...patch };
          return saved;
        }),
      go: noop,
      showSpecs: noop,
    });
  }
  async function settle() {
    await act(async () => {
      for (let i = 0; i < 6 && frames.size; i++) {
        const batch = [...frames.values()];
        frames.clear();
        now += 90;
        batch.forEach((f) => f(now));
        await Promise.resolve();
      }
    });
  }
  async function dispatch(fn: () => void) {
    await act(async () => {
      fn();
    });
    await settle();
  }
  const one = <E extends Element>(selector: string): E => {
    const node = host.querySelector(selector);
    assert(node, 'Missing ' + selector);
    return node as E;
  };
  const button = (text: string) => {
    const b = [...host.querySelectorAll('button')].find((x) => x.textContent.trim() === text);
    assert(b, 'Missing button ' + text);
    return b;
  };
  const click = (label: string) => dispatch(() => button(label).click());
  async function choose(s: HTMLSelectElement, value: string) {
    assert(
      [...s.querySelectorAll('option')].some((o) => o.value === value),
      'Missing option ' + value,
    );
    // LinkeDOM exposes value as a getter on single-select controls.
    for (const o of s.querySelectorAll('option'))
      if (o.value === value) o.setAttribute('selected', '');
      else o.removeAttribute('selected');
    await dispatch(() => s.dispatchEvent(new window.Event('change', { bubbles: true })));
  }
  async function number(index: number, value: number) {
    const input = host.querySelectorAll<HTMLInputElement>('.inspector input[type=number]')[index];
    assert(input);
    const native = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value',
    )!.set!;
    await dispatch(() => {
      native.call(input, String(value));
      input.dispatchEvent(new window.Event('input', { bubbles: true }));
    });
  }
  async function form(x: number, y: number, angle: number) {
    await number(0, x);
    await number(1, y);
    await choose(one<HTMLSelectElement>('.inspector .field select'), String(angle));
    await click('Apply');
  }
  const assembly = () => one<HTMLSelectElement>('select[aria-label="Assembly to inspect"]');
  const camera = () => one<HTMLSelectElement>('.camera-select select');
  async function chooseTop() {
    await choose(camera(), 'iso');
    await choose(camera(), 'top');
  }
  async function canvasClick(state: ViewerState, ref: string) {
    await chooseTop();
    const model = makeModel(state),
      part = model.details.find((v) => v.id === ref)!;
    assert(part?.position, 'Part has physical geometry ' + ref);
    const { w, d, h } = model.bounds,
      el = Math.PI / 2 - 0.001;
    const scale = Number(one<HTMLCanvasElement>('canvas').dataset.scale);
    assert(scale > 0, 'Read the actual camera scale when projecting a pick location');
    const p: Projection = {
      width: W,
      height: H,
      ox: W / 2,
      oy: H * 0.494 + scale * h * 0.25 * Math.cos(el),
      ca: 1,
      sa: 0,
      ce: Math.cos(el),
      se: Math.sin(el),
      scale,
      unit: model.unit,
      boardW: model.boardW,
      boardH: model.boardH,
    };
    const [x, y] = boardToScreen(p, part.position.x, part.position.y);
    const canvas = one<HTMLCanvasElement>('canvas');
    await dispatch(() => {
      for (const type of ['pointerdown', 'pointerup']) {
        const e = new window.Event(type, { bubbles: true });
        Object.assign(e, { clientX: x, clientY: y, pointerId: 7, button: 0 });
        canvas.dispatchEvent(e);
      }
    });
    assert.equal(
      one<HTMLSelectElement>('select[aria-label="Selected component"]').value,
      ref,
      'Geometry pick should update the actual React inspector',
    );
  }
  try {
    await act(async () => root.render(createElement(Harness)));
    await settle();
    assert.equal(one('.cad-kind').textContent, 'System concept');
    await canvasClick({ mode: 'pcb' }, 'L1');
    assert.match(one('.inspector .description').textContent, /magnetic energy/i);
    await click('Placement');
    assert.match(one('.inspector').textContent, /350 × 230 mm concept study/);
    await form(49.75, 75.5, 0);
    assert.deepEqual(saved.conceptParts.L1, { x: 49.75, y: 75.5, rotation: 0 });
    assert.deepEqual(saved.passiveParts, {});
    assert.deepEqual(saved.daqParts, {});
    await form(-10, 0, 90);
    assert.match(one('[role=alert]').textContent, /overhang|clearance|outside/i);
    assert.deepEqual(saved.conceptParts.L1, { x: 49.75, y: 75.5, rotation: 0 });
    await click('Undo');
    assert.deepEqual(saved.conceptParts, {});

    await choose(assembly(), 'circuit');
    assert.equal(one('.cad-kind').textContent, 'Routed PCB');
    const passive = circuitBoardInfo(saved.circuit);
    assert(passive.ok);
    await canvasClick({ mode: 'circuit', layout: passive.layout }, 'R1');
    await click('Pins');
    assert.match(one('.pin-box').textContent, /Pin 1inPin 2out/);
    await click('Placement');
    assert.match(one('.inspector').textContent, /regenerate copper and assembly files/);
    await click('Pins');
    await dispatch(() => one<HTMLButtonElement>('.pin-box [title="Highlight out"]').click());
    assert.equal(one<HTMLCanvasElement>('.board-factory-cad-canvas').dataset.trace, 'out');
    assert.match(one('.wb-net-nodes').textContent, /R1[.]2/);
    const traced = Number(
      one<HTMLCanvasElement>('.board-factory-cad-canvas').dataset.traceFeatures,
    );
    assert(traced > 1);
    await click('Edit copper routing');
    assert.match(one<HTMLSelectElement>('dialog aside select').value, /^[FB][|]out[|]/);
    const widthInput = one<HTMLInputElement>('dialog aside input[type=number]');
    const setWidth = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value',
    )!.set!;
    await dispatch(() => {
      setWidth.call(widthInput, '0.31');
      widthInput.dispatchEvent(new window.Event('input', { bubbles: true }));
    });
    await click('Apply trace');
    assert(Object.values(saved.circuit.traceEdits || {}).some((e) => e.width === 0.31));
    await click('Reset');
    await dispatch(() => one<HTMLButtonElement>('dialog [aria-label="Close dialog"]').click());
    await dispatch(() => one<HTMLButtonElement>('[aria-label="Clear highlighted net"]').click());
    assert.equal(one<HTMLCanvasElement>('.board-factory-cad-canvas').dataset.trace, '');
    await click('Placement');
    const baseline = circuitBoardFiles(saved.circuit);
    await form(17.22, 8.43, 90);
    assert.deepEqual(saved.passiveParts.R1, { x: 17.22, y: 8.43, rotation: 90 });
    const routed = circuitBoardFiles(saved.circuit, { placements: saved.passiveParts });
    assert(routed['circuit-pcb/positions.csv'].includes('"R1","17.22","8.43","Top","90"'));
    assert.notEqual(routed['circuit-pcb/fab/F_Cu.gtl'], baseline['circuit-pcb/fab/F_Cu.gtl']);
    await form(7.3, 6.4, 0);
    assert.match(one('[role=alert]').textContent, /overlap/i);
    assert.deepEqual(saved.passiveParts.R1, { x: 17.22, y: 8.43, rotation: 90 });
    await click('Undo');
    assert.deepEqual(saved.passiveParts, {});
    assert.equal(host.querySelector('[role=alert]'), null);

    await choose(assembly(), 'controller');
    assert.equal(one('.cad-over').textContent, 'ACQ4 / REV A');
    await canvasClick({ mode: 'controller', controllerLayout: controllerLayout() }, 'U1');
    await click('Pins');
    assert.equal(host.querySelectorAll('.pin-box .kv').length, 14);
    await choose(one<HTMLSelectElement>('select[aria-label="Selected component"]'), 'R1');
    await click('Placement');
    await form(17.5, 27.2, 90);
    assert.deepEqual(saved.daqParts.R1, { x: 17.5, y: 27.2, rotation: 90 });
    assert.notEqual(
      makeControllerFiles({}, saved.daqParts)['fab/ACQ4-A-F_Cu.gtl'],
      makeControllerFiles()['fab/ACQ4-A-F_Cu.gtl'],
    );
    await form(32, 19, 0);
    assert(host.querySelector('[role=alert]'));
    assert.equal(saved.daqParts.R1.x, 17.5);
    await click('Undo');
    assert.deepEqual(saved.daqParts, {});
    await choose(assembly(), 'system');
    await click('Exploded');
    assert.equal(
      Number(one<HTMLCanvasElement>('.board-factory-cad-canvas').dataset.explosion),
      1.0,
    );
    const range = one<HTMLInputElement>('[aria-label="Exploded separation"]'),
      setValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
    await dispatch(() => {
      setValue.call(range, '55');
      range.dispatchEvent(new window.Event('input', { bubbles: true }));
    });
    assert.equal(
      Number(one<HTMLCanvasElement>('.board-factory-cad-canvas').dataset.explosion),
      0.55,
    );
    await act(async () => root.render(null));
    saved = exampleProject('tv-remote');
    await act(async () => root.render(createElement(Harness)));
    await settle();
    assert.equal(assembly().value, 'circuit');
    assert.match(one('.cad-over').textContent, /THREE-KEY INPUT/);
    await choose(assembly(), 'controller');
    await canvasClick({ mode: 'controller', controllerLayout: controllerLayout() }, 'U1');
    assert.match(one('.inspector .description').textContent, /940 nm/);
    assert.doesNotMatch(one('.wb-measurements').textContent, /MPPT|Rated output/);
  } finally {
    await act(async () => root.unmount());
    frames.clear();
    if (showDialog) Object.defineProperty(dialogPrototype, 'showModal', showDialog);
    else delete dialogPrototype.showModal;
    if (closeDialog) Object.defineProperty(dialogPrototype, 'close', closeDialog);
    else delete dialogPrototype.close;
    Object.defineProperty(window.HTMLOptionElement.prototype, 'selected', originalSelected);
    window.HTMLCanvasElement.prototype.getContext = originalContext;
    window.HTMLCanvasElement.prototype.getBoundingClientRect = originalBounds;
    for (const [key, descriptor] of touched) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
