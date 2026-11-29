import test from 'node:test';
import assert from 'node:assert/strict';
import {
  boardCoordinates,
  emptyEvidence,
  evidenceFiles,
  imageHeader,
  normalizeEvidence,
  observationProblem,
  replacePhoto,
  validCalibration,
  type Calibration,
  type EvidenceBoard,
  type EvidencePhoto,
  type Observation,
} from '../src/lib/evidence';
import { normalizeProject, projectFile, sampleProject } from '../src/lib/project';
import { pack } from '../src/lib/package';
const generatedFixture =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA4KCw0LCQ4NDA0QDw4RFiQXFhQUFiwgIRokNC43NjMuMjI6QVNGOj1OPjIySGJJTlZYXV5dOEVmbWVabFNbXVn/2wBDAQ8QEBYTFioXFypZOzI7WVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVn/wAARCAAwAEADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFgEBAQEAAAAAAAAAAAAAAAAAAAED/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AkQEZgAAAAAAAAAAAAAAAAAAAAAP/2Q==';
const originalBytes = Uint8Array.from(Buffer.from(generatedFixture, 'base64'));
const cal: Calibration = {
  a: { x: 5, y: 20 },
  b: { x: 45, y: 20 },
  datum: { x: 5, y: 25 },
  mm: 20,
  reference: 'Fixture horizontal marks',
  instrument: 'Test caliper',
};
const photo: EvidencePhoto = {
  id: 'face-a',
  name: 'fixture.jpg',
  width: 64,
  height: 48,
  jpeg: 'data:image/jpeg;base64,' + generatedFixture,
  capturedAt: '2026-11-28T10:00:00.000Z',
  specimen: 'fixture',
  revision: 'R2',
  calibration: cal,
};
const bottom: EvidencePhoto = {
  ...photo,
  id: 'face-b',
  calibration: { ...cal, a: { x: 59, y: 20 }, b: { x: 19, y: 20 }, datum: { x: 59, y: 25 } },
};
const marker: Observation = {
  id: 'm1',
  photoId: photo.id,
  side: 'top',
  pixel: { x: 25, y: 15 },
  kind: 'component',
  recordedAt: '2026-11-28T10:10:00.000Z',
  revision: 'R2',
  instrument: 'Loupe',
  operator: 'Bench 4',
  ref: 'U1',
  marking: 'BX4',
  mpn: 'Candidate',
  mpnBasis: 'unconfirmed',
  from: '',
  to: '',
  net: '',
  continuity: 'connected',
  quantity: '',
  reading: null,
  unit: '',
  note: 'Partial text',
};
const board: EvidenceBoard = {
  ...emptyEvidence(),
  specimen: 'fixture',
  revision: 'R2',
  notes: 'Repair log belongs to this fixture.',
  photos: { top: photo, bottom },
  observations: [
    marker,
    {
      ...marker,
      id: 'm2',
      kind: 'measurement',
      quantity: 'Logic supply',
      reading: 3.28,
      unit: 'V',
      instrument: 'DMM 23',
    },
    {
      ...marker,
      id: 'm3',
      kind: 'continuity',
      from: 'U1.4',
      to: 'J2.1',
      net: 'SENSE',
      instrument: 'DMM 23',
    },
    {
      ...marker,
      id: 'm4',
      kind: 'repair',
      note: '=SUM(1+2)',
      side: 'bottom',
      photoId: bottom.id,
      pixel: { x: 39, y: 15 },
    },
    {
      ...marker,
      id: 'm5',
      kind: 'continuity',
      from: 'C1.1',
      to: 'C2.1',
      net: '',
      continuity: 'open',
      instrument: 'DMM 23',
    },
  ],
};
test('two-point scale, independently chosen physical origin and mirrored back side produce the same XY', () => {
  assert.deepEqual(boardCoordinates({ x: 25, y: 15 }, cal, 'top'), { x: 10, y: 5 });
  assert.deepEqual(boardCoordinates({ x: 39, y: 15 }, bottom.calibration!, 'bottom'), {
    x: 10,
    y: 5,
  });
  const rotated: Calibration = {
    ...cal,
    a: { x: 10, y: 7 },
    b: { x: 10, y: 47 },
    datum: { x: 20, y: 17 },
  };
  assert.deepEqual(boardCoordinates({ x: 32, y: 27 }, rotated, 'top'), { x: 5, y: 6 });
  assert(validCalibration(cal, 64, 48));
  for (const changed of [
    { mm: 0 },
    { mm: Infinity },
    { b: cal.a },
    { a: { x: -3, y: 9 } },
    { datum: { x: 1000, y: 20 } },
    { reference: '' },
  ])
    assert.equal(validCalibration({ ...cal, ...changed }, 64, 48), null);
});
test('project archive restores JPEG bytes, face calibration and typed records without inventing original board observations', () => {
  assert.equal(Object.keys(evidenceFiles(sampleProject())).length, 0);
  const p = { ...sampleProject(), evidence: board },
    restored = normalizeProject(JSON.parse(projectFile(p)).project);
  assert.equal(restored.evidence?.photos.top?.jpeg, photo.jpeg);
  assert.equal(restored.evidence?.observations.length, 5);
  assert.equal(restored.evidence?.observations[1].mpn, '');
  assert.equal(restored.evidence?.observations[3].reading, null);
  const files = evidenceFiles(restored),
    rows = JSON.parse(String(files['evidence/record.json']));
  assert.deepEqual(files['evidence/top.jpg'], originalBytes);
  assert.deepEqual(files['evidence/bottom.jpg'], originalBytes);
  assert.equal(rows.photos.top.path, 'evidence/top.jpg');
  assert(!String(files['evidence/record.json']).includes('base64,'));
  assert.equal(rows.observations[0].mpnBasis, 'unconfirmed');
  assert.deepEqual(rows.observations[3].boardMm, { x: 10, y: 5 });
  assert.match(String(files['evidence/measurements.csv']), /3.28/);
  assert.doesNotMatch(String(files['evidence/measurements.csv']), /SUM|m1|m4/);
  assert.match(String(files['evidence/continuity.csv']), /"U1\.4","J2\.1","connected","SENSE"/);
  assert.match(String(files['evidence/continuity.csv']), /"open"/);
  assert.match(String(files['evidence/repair-log.csv']), /"'=SUM/);
  assert.match(String(files['evidence/notes.txt']), /Repair log/);
  const zip = pack(restored, 'all');
  assert(zip.content instanceof Uint8Array);
  const listing = new TextDecoder().decode(zip.content);
  assert(listing.includes('evidence/top.jpg'));
  assert(listing.includes('evidence/measurements.csv'));
});
test('dropped corrupt, out-of-bounds and stale image records never acquire coordinates; replacement is face-specific', () => {
  assert.deepEqual(imageHeader(originalBytes), { width: 64, height: 48, type: 'jpeg' });
  for (const bad of [
    { width: 65 },
    { jpeg: 'data:image/svg+xml;base64,AAAA' },
    { jpeg: photo.jpeg.slice(0, -6) },
    { jpeg: 'data:image/jpeg;base64,' + 'A'.repeat(570000) },
  ]) {
    const v = normalizeEvidence({ ...board, photos: { top: { ...photo, ...bad }, bottom } });
    assert.equal(v.photos.top, undefined);
    assert.deepEqual(
      v.observations.map((r) => r.id),
      ['m4'],
    );
  }
  const cleaned = normalizeEvidence({
    ...board,
    observations: [
      marker,
      { ...marker, id: 'out', pixel: { x: 66, y: 21 } },
      { ...marker, id: 'orphan', photoId: 'old-image' },
      { ...marker, id: 'untested', kind: 'measurement' },
      marker,
    ],
  });
  assert.equal(cleaned.observations.length, 1);
  const swapped = replacePhoto(board, 'top', { ...photo, id: 'next-face', calibration: undefined });
  assert.deepEqual(
    swapped.observations.map((r) => r.id),
    ['m4'],
  );
  assert.equal(swapped.photos.bottom?.id, bottom.id);
  const plain = evidenceFiles({
    id: 'p',
    title: 'Unscaled',
    evidence: {
      ...board,
      photos: { top: { ...photo, calibration: undefined } },
      observations: [marker],
    },
  });
  assert.equal(JSON.parse(String(plain['evidence/record.json'])).observations[0].boardMm, null);
  assert(
    observationProblem({
      ...marker,
      kind: 'measurement',
      instrument: '',
      reading: 5,
      unit: 'V',
      quantity: 'supply',
    }),
  );
  assert(observationProblem({ ...marker, kind: 'continuity', from: 'x', to: 'x', net: 'ref' }));
  const input = new Uint8Array(30),
    view = new DataView(input.buffer);
  view.setUint32(0, 0x52494646);
  view.setUint32(8, 0x57454250);
  view.setUint32(12, 0x56503858);
  input[24] = 63;
  input[27] = 47;
  assert.deepEqual(imageHeader(input), { width: 64, height: 48, type: 'webp' });
});

test('React evidence tab saves a clicked image position and reloads it with its face and instrument data', async () => {
  const { parseHTML } = await import('linkedom'),
    { act, createElement, useState } = await import('react');
  const { window, document } = parseHTML('<main></main>');
  const restore = new Map<string, PropertyDescriptor | undefined>();
  const expose = (key: string, value: unknown) => {
    restore.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  };
  for (const [key, v] of Object.entries({
    window,
    document,
    HTMLElement: window.HTMLElement,
    Element: window.Element,
    Node: window.Node,
    IS_REACT_ACT_ENVIRONMENT: true,
  }))
    expose(key, v);
  Object.defineProperty(document, 'oninput', { configurable: true, value: null });
  const { createRoot } = await import('react-dom/client'),
    { BoardEvidence } = await import('../src/components/BoardEvidence');
  const host = document.querySelector('main')!,
    root = createRoot(host);
  let project = { ...sampleProject(), evidence: { ...board, observations: [] as Observation[] } };
  function Harness() {
    const [value, set] = useState(project);
    return createElement(BoardEvidence, {
      p: value,
      edit: (patch) =>
        set((prev) => {
          project = { ...prev, ...patch, evidence: patch.evidence || prev.evidence };
          return project;
        }),
    });
  }
  const button = (s: string) => {
    const btn = [...host.querySelectorAll('button')].find((b) => b.textContent.trim() === s);
    assert(btn, 'Missing ' + s);
    return btn;
  };
  const click = (s: string) =>
    act(async () => {
      button(s).click();
    });
  const field = (label: string) => {
    const el = [...host.querySelectorAll('label')].find(
      (l) => l.querySelector('span')?.textContent === label,
    );
    assert(el, 'Missing field ' + label);
    return el.querySelector('input,select,textarea') as
      HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
  };
  async function change(label: string, value: string) {
    const el = field(label);
    if (el.tagName === 'SELECT') {
      for (const option of el.querySelectorAll('option'))
        if (option.value === value) option.setAttribute('selected', '');
        else option.removeAttribute('selected');
      await act(async () => {
        el.dispatchEvent(new window.Event('change', { bubbles: true }));
      });
      return;
    }
    const proto =
      el.tagName === 'INPUT'
        ? window.HTMLInputElement.prototype
        : window.HTMLTextAreaElement.prototype;
    const set = Object.getOwnPropertyDescriptor(proto, 'value')!.set!;
    await act(async () => {
      set.call(el, value);
      el.dispatchEvent(new window.Event('input', { bubbles: true }));
    });
  }
  try {
    await act(async () => {
      root.render(createElement(Harness));
    });
    const svg = host.querySelector<SVGSVGElement>('.be-viewport svg')!;
    assert(svg);
    svg.getBoundingClientRect = () => ({ width: 128, height: 96, left: 3, top: 7 }) as DOMRect;
    await act(async () => {
      const ev = new window.Event('click', { bubbles: true });
      Object.assign(ev, { clientX: 53, clientY: 37 });
      svg.dispatchEvent(ev);
    });
    await change('Evidence type', 'measurement');
    await change('Measured quantity', 'TP7 supply');
    await change('Reading', '2.98');
    await change('Unit', 'V');
    await change('Instrument or inspection aid', 'DMM-A');
    await click('Save observation');
    const saved = project.evidence.observations[0];
    assert(
      saved,
      host.querySelector('[role=alert]')?.textContent +
        ' ' +
        host.querySelector('.be-position')?.textContent,
    );
    assert.deepEqual(saved.pixel, { x: 25, y: 15 });
    assert.equal(saved.instrument, 'DMM-A');
    assert.match(host.querySelector('.be-position')!.textContent, /X 10 · Y 5 mm/);
    await click('Bottom face');
    assert.match(host.querySelector('.be-register')!.textContent, /No observations/);
    await click('Top face');
    assert.match(host.querySelector('.be-register')!.textContent, /TP7 supply/);
    await act(async () => {
      root.render(null);
    });
    await act(async () => {
      root.render(createElement(Harness));
    });
    assert.match(host.querySelector('.be-register')!.textContent, /2.98 V/);
    await act(async () => {
      (host.querySelector('.be-rows button') as HTMLButtonElement).click();
    });
    assert.equal(field('Instrument or inspection aid').value, 'DMM-A');
  } finally {
    await act(async () => {
      root.unmount();
    });
    for (const [k, d] of restore) {
      if (d) Object.defineProperty(globalThis, k, d);
      else Reflect.deleteProperty(globalThis, k);
    }
  }
});
