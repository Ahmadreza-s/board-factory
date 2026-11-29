import test from 'node:test';
import assert from 'node:assert/strict';
import {
  currentAt,
  maximumPower,
  moduleCurve,
  normalizeTracker,
  simulateTrackers,
  trackerFiles,
} from '../src/lib/tracker';
const equal = (a: number, b: number, tolerance = 1e-7) =>
  assert.ok(Math.abs(a - b) <= tolerance, `${a} ≠ ${b} (±${tolerance})`);
const base = normalizeTracker({ cellC: 25 });
const quad = (n: number) => [n, n, n, n];
test('STC four-point fit, monotonic I–V, differentiable knee and independent exhaustive MPP', () => {
  for (const d of [
    {},
    { voc: 23, isc: 4, vmp: 19.6, imp: 3.6 },
    { voc: 61, isc: 20, vmp: 33, imp: 11 },
    { voc: 68, isc: 20, vmp: 66, imp: 19.7 },
  ]) {
    const s = normalizeTracker({ ...base, ...d }),
      c = moduleCurve(s, 1000);
    equal(c.voc, s.voc);
    equal(c.isc, s.isc);
    equal(currentAt(c, 0), s.isc);
    equal(currentAt(c, s.voc), 0);
    equal(currentAt(c, s.vmp), s.imp);
    const h = 1e-5,
      sl = (currentAt(c, s.vmp) - currentAt(c, s.vmp - h)) / h,
      sr = (currentAt(c, s.vmp + h) - currentAt(c, s.vmp)) / h;
    equal(sl, -s.imp / s.vmp, 1e-4);
    equal(sr, sl, 1e-4);
    let best = 0,
      prev = s.isc;
    for (let k = 0; k <= 12000; k++) {
      const v = (s.voc * k) / 12000,
        i = currentAt(c, v);
      assert(i <= prev + 1e-10 && i >= 0);
      best = Math.max(best, v * i);
      prev = i;
    }
    const m = maximumPower(c);
    equal(m.w, s.vmp * s.imp, 1e-8);
    equal(m.v, s.vmp, 2e-5);
    assert(Math.abs(m.w - best) / best < 1e-5);
  }
});
test('temperature and irradiance create rebound on illumination; four independent channels reconverge', () => {
  const s = {
    ...base,
    initialSun: quad(1000),
    finalSun: [400, 1000, 0, 700],
    duration: 8,
    stepTime: 3,
    sampleMs: 50,
    perturbV: 0.65,
  };
  const a = simulateTrackers(s, 1600),
    uniform = simulateTrackers({ ...s, finalSun: quad(1000) }, 1600),
    before = a.frames[59],
    after = a.frames[60],
    end = a.frames.at(-1)!;
  assert.equal(before.channels[0].sun, 1000);
  assert.equal(after.channels[0].sun, 400);
  assert(after.channels[0].rawW < before.channels[0].rawW * 0.41);
  assert(end.channels[0].w / end.channels[0].allowedW > 0.985);
  assert(a.frames[0].channels[0].w / before.channels[0].w < 0.8);
  assert(end.channels[0].mppV < before.channels[0].mppV);
  a.frames.forEach((f, i) => assert.deepEqual(f.channels[1], uniform.frames[i].channels[1]));
  assert.equal(end.channels[2].w, 0);
  assert.equal(end.channels[2].status, 'Dark');
  const hot = moduleCurve({ ...base, cellC: 60 }, 1000),
    cold = moduleCurve({ ...base, cellC: 0 }, 1000);
  assert(hot.voc < cold.voc && hot.vmp < cold.vmp && hot.isc > cold.isc);
  const revived = simulateTrackers({ ...s, initialSun: quad(0), finalSun: quad(850) });
  assert(revived.frames[59].channels.every((c) => c.status === 'Dark'));
  assert(revived.frames[60].channels.every((c) => c.status === 'Tracking'));
});
test('numerical current-bound MPP stays on the PV curve and outside-rating sources are excluded', () => {
  const s = normalizeTracker({
      ...base,
      isc: 19.8,
      imp: 19,
      voc: 50,
      vmp: 40,
      initialSun: quad(1000),
      finalSun: quad(1000),
    }),
    r = simulateTrackers(s),
    c = moduleCurve(s, 1000);
  let grid = 0;
  for (let i = 0; i <= 20000; i++) {
    const v = 16 + (39 * i) / 20000,
      iA = currentAt(c, v);
    if (iA <= 18) grid = Math.max(grid, iA * v);
  }
  for (const f of r.frames)
    for (const a of f.channels) {
      assert(a.i <= 18 + 1e-9);
      equal(a.i, currentAt(c, a.v));
      assert(a.mppV > s.vmp);
      assert(a.rawW > a.allowedW);
      assert(a.allowedW >= a.w - 1e-7);
      assert(Math.abs(grid - a.allowedW) < 0.08);
    }
  for (const [patch, message] of [
    [{ voc: 64, vmp: 51 }, 'Voc exceeds'],
    [{ isc: 22, imp: 18 }, 'Isc exceeds'],
    [{ voc: 19, vmp: 16 }, 'startup threshold'],
    [{ voc: 14, vmp: 12 }, 'Below tracking window'],
  ] as const) {
    const t = simulateTrackers({ ...base, initialSun: quad(1000), finalSun: quad(1000), ...patch });
    assert(
      t.frames.every((f) =>
        f.channels.every((c) => c.status.includes(message) && c.w === 0 && c.allowedW === 0),
      ),
    );
    assert(t.energy.rawWh > 0);
  }
});
test('startup proxy allows a running channel below 20 V and enforces restart after darkness', () => {
  const s = normalizeTracker({
    ...base,
    voc: 20.6,
    vmp: 17.3,
    logVoltage: 2,
    initialSun: quad(1000),
    finalSun: quad(500),
    stepTime: 0.5,
  });
  const run = simulateTrackers(s),
    last = run.frames.at(-1)!.channels[0];
  assert(moduleCurve(s, 500).voc < 20 && moduleCurve(s, 500).voc > 16);
  assert.equal(last.status, 'Tracking');
  const cold = simulateTrackers({ ...s, initialSun: quad(0) });
  assert.equal(cold.frames.at(-1)!.channels[0].status, 'Below assumed startup threshold');
});
test('clipped energy ledger closes with an independently integrated final partial interval, including darkness', () => {
  const s = {
    ...base,
    initialSun: quad(1000),
    finalSun: [1000, 0, 0, 0],
    sampleMs: 73,
    duration: 6.1,
    stepTime: 2.01,
  };
  const r = simulateTrackers(s, 1600),
    e = r.energy;
  assert(e.curtailDcWh > 0 && e.conversionLossWh > 0);
  assert(e.trackedWh <= e.allowedWh + 1e-9);
  equal(
    r.frames.reduce((sum, f) => sum + f.dt, 0),
    s.duration,
    1e-12,
  );
  assert(r.frames.at(-1)!.dt < 0.073);
  let independently = 0;
  for (const f of r.frames) {
    const source = f.channels.reduce((a, c) => a + c.v * c.i, 0),
      metered = Math.min(1600, 0.95 * source);
    equal(f.acW, metered, 1e-8);
    equal(source, f.acW + f.conversionLossW + f.curtailDcW, 1e-8);
    independently += (metered * f.dt) / 3600;
  }
  equal(e.acWh, independently, 1e-10);
  equal(
    e.rawWh,
    r.windowLossWh + r.trackingLossWh + e.curtailDcWh + e.conversionLossWh + e.acWh,
    1e-9,
  );
  const dark = simulateTrackers({ ...s, initialSun: quad(0), finalSun: quad(0) });
  assert.equal(dark.capture, null);
  assert(Object.values(dark.energy).every((v) => v === 0));
});
test('normalization, JSON assumptions and time-resolved CSV support reproducibility', () => {
  const b = normalizeTracker({
    voc: 12,
    vmp: 100,
    isc: 1,
    imp: -2,
    cellC: NaN,
    initialSun: ['untrusted', -1, Infinity, 1999],
    sampleMs: 0,
    duration: 400,
    stepTime: 200,
  });
  assert.equal(b.vmp, 11.76);
  assert.equal(b.imp, 0.4);
  assert.equal(b.cellC, 35);
  assert.equal(b.sampleMs, 20);
  assert.equal(b.stepTime, 15);
  assert.deepEqual(b.initialSun, [1000, 0, 780, 1200]);
  assert.deepEqual(normalizeTracker(b), b);
  const p = { kind: 'neo', config: { variant: 1800 }, tracker: base },
    files = trackerFiles(p),
    model = JSON.parse(String(files['simulation/mppt-model.json'])),
    csv = String(files['simulation/mppt-dynamics.csv']).trim().split(/\r?\n/);
  const r = simulateTrackers(model.settings, model.acRatingW);
  assert.equal(csv.length, 1 + 4 * r.frames.length);
  assert(model.assumptions.length >= 7);
  assert.deepEqual(model.energy, r.energy);
  assert.deepEqual(trackerFiles({ ...p, kind: 'generic' }), {});
  const columns = csv[0].split(',');
  for (const row of csv.slice(1)) {
    const fields = row.split(',');
    assert.equal(fields.length, columns.length);
    assert(fields.every((v, i) => columns[i] === 'status' || Number.isFinite(Number(v))));
  }
});
