import { NEO_SPECS } from './engineering/engineering';
import type { FileMap } from './engineering/types';

export interface TrackerSettings {
  voc: number;
  isc: number;
  vmp: number;
  imp: number;
  alphaI: number;
  betaVoc: number;
  betaVmp: number;
  logVoltage: number;
  cellC: number;
  initialSun: number[];
  finalSun: number[];
  stepTime: number;
  duration: number;
  sampleMs: number;
  perturbV: number;
  efficiency: number;
}
type TrackerProject = { kind: string; config: { variant: number }; tracker?: TrackerSettings };
export interface ModuleCurve {
  voc: number;
  isc: number;
  vmp: number;
  imp: number;
}
type Point = { v: number; i: number; w: number };
type Band = {
  low: number;
  high: number;
  reason: string;
  curve: ModuleCurve;
  raw: Point;
  allowed: Point;
};
export interface ChannelSample {
  sun: number;
  v: number;
  i: number;
  w: number;
  rawW: number;
  allowedW: number;
  mppV: number;
  status: string;
}
export interface TrackerFrame {
  t: number;
  dt: number;
  channels: ChannelSample[];
  rawW: number;
  allowedW: number;
  trackedW: number;
  acceptedDcW: number;
  curtailDcW: number;
  conversionLossW: number;
  acW: number;
}
const { mppMinV, mppMaxV, maxDcA, shortCircuitA, maxDcV, startV } = NEO_SPECS;
const zero: Point = { v: 0, i: 0, w: 0 };
const defaults: TrackerSettings = {
  voc: 49.5,
  isc: 15.4,
  vmp: 41.5,
  imp: 14.5,
  alphaI: 0.045,
  betaVoc: -0.26,
  betaVmp: -0.32,
  logVoltage: 1.9,
  cellC: 35,
  initialSun: [1000, 930, 780, 1000],
  finalSun: [1000, 350, 620, 1000],
  stepTime: 2,
  duration: 6,
  sampleMs: 50,
  perturbV: 0.65,
  efficiency: 95,
};
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const read = (v: unknown, lo: number, hi: number, f: number) =>
  typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : clamp(f, lo, hi);
export function normalizeTracker(raw?: unknown): TrackerSettings {
  const s: Record<string, unknown> =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const get = (
    key: Exclude<keyof TrackerSettings, 'initialSun' | 'finalSun'>,
    lo: number,
    hi: number,
  ) => read(s[key], lo, hi, defaults[key]);
  const suns = (key: 'initialSun' | 'finalSun') =>
    Array.from({ length: 4 }, (_, k) =>
      read(Array.isArray(s[key]) ? s[key][k] : undefined, 0, 1200, defaults[key][k]),
    );
  const voc = get('voc', 12, 75),
    isc = get('isc', 0.1, 30),
    duration = get('duration', 2, 15);
  return {
    voc,
    isc,
    vmp: get('vmp', voc * 0.5, voc * 0.98),
    imp: get('imp', isc * 0.4, isc * 0.995),
    alphaI: get('alphaI', 0, 0.15),
    betaVoc: get('betaVoc', -0.65, -0.03),
    betaVmp: get('betaVmp', -0.8, -0.03),
    logVoltage: get('logVoltage', 0.5, 4),
    cellC: get('cellC', -30, 85),
    initialSun: suns('initialSun'),
    finalSun: suns('finalSun'),
    stepTime: get('stepTime', 0, duration),
    duration,
    sampleMs: Math.round(get('sampleMs', 20, 250)),
    perturbV: get('perturbV', 0.05, 3),
    efficiency: get('efficiency', 70, 100 * NEO_SPECS.maxEfficiency),
  };
}
/** Independent empirical fit. The two monotone sections share dI/dV = -Imp/Vmp
 * at the knee, so the four STC ratings and P'(Vmp)=0 hold simultaneously. */
export function moduleCurve(s: TrackerSettings, irradiance: number): ModuleCurve {
  const g = clamp(irradiance, 0, 1200) / 1000;
  if (!g) return { voc: 0, isc: 0, vmp: 0, imp: 0 };
  const d = s.cellC - 25,
    log = ((s.logVoltage * (s.cellC + 273.15)) / 298.15) * Math.log(g);
  const voc = Math.max(0, s.voc * (1 + (s.betaVoc * d) / 100) + log);
  if (voc <= 0) return { voc: 0, isc: 0, vmp: 0, imp: 0 };
  const vmp = clamp(
    s.vmp * (1 + (s.betaVmp * d) / 100) + (log * s.vmp) / s.voc,
    0.5 * voc,
    0.98 * voc,
  );
  const scale = g * (1 + (s.alphaI * d) / 100);
  return { voc, vmp, isc: s.isc * scale, imp: s.imp * scale };
}
export function currentAt(c: ModuleCurve, voltage: number) {
  if (!c.voc || voltage >= c.voc) return 0;
  const v = Math.max(0, voltage);
  if (v <= c.vmp) return c.isc - (c.isc - c.imp) * (v / c.vmp) ** (c.imp / (c.isc - c.imp));
  const span = c.voc - c.vmp,
    u = (v - c.vmp) / span,
    d = span / c.vmp;
  return Math.max(0, c.imp * (1 - d * u - (1 - d) * u * u));
}
const operatingPoint = (c: ModuleCurve, v: number): Point => {
  const i = currentAt(c, v);
  return { v, i, w: v * i };
};
/** Golden-section search treats the curve as a black box and evaluates
 * endpoints explicitly because a constrained MPP can occur on a boundary. */
export function maximumPower(c: ModuleCurve, low = 0, high = c.voc): Point {
  if (!c.voc || high < low) return { ...zero };
  let l = low,
    h = high;
  const ratio = (Math.sqrt(5) - 1) / 2;
  let a = h - ratio * (h - l),
    b = l + ratio * (h - l),
    pa = operatingPoint(c, a),
    pb = operatingPoint(c, b);
  for (let k = 0; k < 62; k++) {
    if (pa.w < pb.w) {
      l = a;
      a = b;
      pa = pb;
      b = l + ratio * (h - l);
      pb = operatingPoint(c, b);
    } else {
      h = b;
      b = a;
      pb = pa;
      a = h - ratio * (h - l);
      pa = operatingPoint(c, a);
    }
  }
  return [pa, pb, operatingPoint(c, low), operatingPoint(c, high)].reduce((best, x) =>
    x.w > best.w ? x : best,
  );
}
function channelBand(s: TrackerSettings, sun: number): Band {
  const curve = moduleCurve(s, sun),
    raw = maximumPower(curve);
  const blocked = (reason: string): Band => ({
    curve,
    raw,
    allowed: { ...zero },
    low: 0,
    high: 0,
    reason,
  });
  if (!sun || !curve.voc) return blocked('Dark');
  if (curve.voc > maxDcV) return blocked('Voc exceeds input rating');
  if (curve.isc > shortCircuitA) return blocked('Isc exceeds input rating');
  const high = Math.min(mppMaxV, curve.voc);
  if (high <= mppMinV) return blocked('Below tracking window');
  if (currentAt(curve, high) > maxDcA) return blocked('No admissible current point');
  let low: number = mppMinV;
  if (currentAt(curve, low) > maxDcA) {
    let a = low,
      b = high;
    for (let k = 0; k < 50; k++) {
      const mid = (a + b) / 2;
      if (currentAt(curve, mid) > maxDcA) a = mid;
      else b = mid;
    }
    low = b;
  }
  return { low, high, allowed: maximumPower(curve, low, high), raw, curve, reason: '' };
}
interface TrackerState {
  on: boolean;
  v: number;
  direction: number;
  previous: number | null;
}
function advance(b: Band, sun: number, state: TrackerState, perturb: number): ChannelSample {
  const status =
    b.reason || (!state.on && b.curve.voc < startV ? 'Below assumed startup threshold' : '');
  if (status) {
    state.on = false;
    state.previous = null;
    return { sun, v: 0, i: 0, w: 0, rawW: b.raw.w, allowedW: 0, mppV: 0, status };
  }
  if (!state.on) {
    state.v = b.low + 0.28 * (b.high - b.low);
    state.direction = 1;
    state.previous = null;
    state.on = true;
  }
  state.v = clamp(state.v, b.low, b.high);
  const p = operatingPoint(b.curve, state.v);
  if (state.previous !== null && p.w < state.previous) state.direction *= -1;
  if (
    (state.v >= b.high - 1e-10 && state.direction > 0) ||
    (state.v <= b.low + 1e-10 && state.direction < 0)
  )
    state.direction *= -1;
  state.v = clamp(state.v + state.direction * perturb, b.low, b.high);
  state.previous = p.w;
  return { sun, ...p, rawW: b.raw.w, allowedW: b.allowed.w, mppV: b.allowed.v, status: 'Tracking' };
}
export const TRACKER_ASSUMPTIONS = [
  'Each independent channel has one uniformly illuminated module. The model covers a single I–V knee; substring bypass diodes, mixed illumination within one module, spectral effects and ageing require additional device data.',
  'The piecewise empirical STC curve matches Isc, Voc and (Vmp, Imp) with dI/dV = −Imp/Vmp at the knee. The numerical MPP reference independently searches the generated I–V curve over the admissible voltage interval.',
  'Current scales with incident irradiance and the stated current temperature coefficient. Voc and Vmp use their respective linear cell-temperature coefficients and a temperature-scaled logarithmic irradiance term. Vmp/Voc is bounded to 0.50–0.98 outside STC. Module temperature is fixed by the user.',
  'Each proposed P&O controller samples instantaneous settled PV voltage and current once per interval and perturbs voltage. The initial voltage is 28% across the admissible interval. This independent model omits converter dynamics, sensor noise and firmware timing.',
  'Catalog limits are 16–55 V during tracking, 20 V startup, 60 V maximum PV open-circuit voltage, 18 A operating current and 20 A short-circuit current per tracker. A source outside either absolute current/voltage rating is excluded here. This assumption does not predict hardware protection behavior.',
  'Startup uses open-circuit voltage as a proxy. A running channel may continue above 16 V until its admissible window closes. The current limit moves the feasible source voltage upward along the I–V curve. The irradiance step begins at the first sample at or after its set time.',
  'Energy uses a zero-order hold over each reported dt, including any final partial interval. The independent trackers probe available DC power. A separate downstream accounting stage curtails excess DC before applying the chosen constant efficiency and AC rating. Actual converter/curtailment controls are unspecified.',
  'Tracking capture is integrated probed DC energy divided by the integrated admissible maximum. The published 99.5% tracking and 96.5% peak conversion values are catalog figures, not calibration data for the proposed controller.',
];
export const TRACKER_SOURCES = [
  { label: 'Supplied NEO catalog · page 2', url: '/assets/neo-catalog.pdf#page=2' },
  {
    label: 'Sandia PVPMC · irradiance and temperature dependence',
    url: 'https://pvpmc.sandia.gov/modeling-guide/2-dc-module-iv/point-value-models/sandia-pv-array-performance-model/',
  },
  {
    label: 'Microchip · perturb and observe',
    url: 'https://onlinedocs.microchip.com/oxy/GUID-F80AA73C-1C58-40AB-B5B0-A8C6E9696AAA-en-US-1/GUID-F3E1A08E-6C4F-43C6-8C07-39365B4068C1.html',
  },
];
export function simulateTrackers(input?: unknown, acRating = 2500) {
  const s = normalizeTracker(input),
    rating = read(acRating, 1, 10000, 2500),
    dt = s.sampleMs / 1000,
    n = Math.ceil(s.duration / dt - 1e-9);
  const before = s.initialSun.map((g) => channelBand(s, g)),
    after = s.finalSun.map((g) => channelBand(s, g));
  const state: TrackerState[] = Array.from({ length: 4 }, () => ({
    on: false,
    v: 0,
    direction: 1,
    previous: null,
  }));
  const frames: TrackerFrame[] = [],
    energy = {
      rawWh: 0,
      allowedWh: 0,
      trackedWh: 0,
      acceptedDcWh: 0,
      curtailDcWh: 0,
      conversionLossWh: 0,
      acWh: 0,
    };
  for (let i = 0; i < n; i++) {
    const t = i * dt,
      duration = Math.min(dt, s.duration - t),
      post = t + 1e-10 >= s.stepTime,
      curves = post ? after : before,
      suns = post ? s.finalSun : s.initialSun;
    const channels = curves.map((b, j) => advance(b, suns[j], state[j], s.perturbV));
    const sum = (field: 'rawW' | 'allowedW' | 'w') =>
      channels.reduce((acc, c) => acc + c[field], 0);
    const rawW = sum('rawW'),
      allowedW = sum('allowedW'),
      trackedW = sum('w'),
      eta = s.efficiency / 100;
    const acceptedDcW = Math.min(trackedW, rating / eta),
      curtailDcW = trackedW - acceptedDcW,
      acW = acceptedDcW * eta,
      conversionLossW = acceptedDcW - acW;
    const sample = {
      t,
      dt: duration,
      channels,
      rawW,
      allowedW,
      trackedW,
      acceptedDcW,
      curtailDcW,
      conversionLossW,
      acW,
    };
    frames.push(sample);
    const h = duration / 3600;
    energy.rawWh += rawW * h;
    energy.allowedWh += allowedW * h;
    energy.trackedWh += trackedW * h;
    energy.acceptedDcWh += acceptedDcW * h;
    energy.curtailDcWh += curtailDcW * h;
    energy.conversionLossWh += conversionLossW * h;
    energy.acWh += acW * h;
  }
  return {
    settings: s,
    rating,
    frames,
    energy,
    capture: energy.allowedWh ? energy.trackedWh / energy.allowedWh : null,
    windowLossWh: Math.max(0, energy.rawWh - energy.allowedWh),
    trackingLossWh: Math.max(0, energy.allowedWh - energy.trackedWh),
  };
}
export type TrackerRun = ReturnType<typeof simulateTrackers>;
export function trackerFiles(p: TrackerProject): FileMap {
  if (p.kind !== 'neo') return {};
  const run = simulateTrackers(p.tracker, p.config.variant),
    csv = [
      'time_s,interval_s,channel,irradiance_W_m2,pv_V,pv_A,tracked_W,unrestricted_mpp_W,admissible_mpp_W,admissible_mpp_V,status,total_accepted_dc_W,total_curtailed_dc_W,total_conversion_loss_W,total_ac_W',
    ];
  const fmt = (n: number) => Number(n.toPrecision(10)).toString();
  for (const f of run.frames)
    f.channels.forEach((c, i) =>
      csv.push(
        [
          f.t,
          f.dt,
          i + 1,
          c.sun,
          c.v,
          c.i,
          c.w,
          c.rawW,
          c.allowedW,
          c.mppV,
          c.status,
          f.acceptedDcW,
          f.curtailDcW,
          f.conversionLossW,
          f.acW,
        ]
          .map((n) => (typeof n === 'string' ? n : fmt(n)))
          .join(','),
      ),
    );
  return {
    'simulation/mppt-dynamics.csv': csv.join('\r\n') + '\r\n',
    'simulation/mppt-model.json': JSON.stringify(
      {
        model: 'Board Factory independent empirical four-channel PV/P&O bench',
        version: 1,
        settings: run.settings,
        acRatingW: run.rating,
        limits: { mppMinV, mppMaxV, maxDcA, shortCircuitA, maxDcV, startV },
        energy: run.energy,
        capture: run.capture,
        windowLossWh: run.windowLossWh,
        trackingLossWh: run.trackingLossWh,
        assumptions: TRACKER_ASSUMPTIONS,
        sources: TRACKER_SOURCES,
      },
      null,
      2,
    ),
  };
}
