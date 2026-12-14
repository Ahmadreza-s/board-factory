import { SpiceLibrary } from './spice-library';
import { readTraceEdits, type TraceEdits } from '../cad/trace-edits';
import {
  deviceNames,
  deviceTypes,
  diodeModel,
  defaults,
  transistorIs,
  units,
  VT,
  type DeviceType,
} from './devices';
export type PartType = DeviceType;
export interface CircuitRules {
  width?: number;
  height?: number;
  track?: number;
  clearance?: number;
  viaDiameter?: number;
  viaDrill?: number;
}
export interface CircuitPart {
  id: string;
  type: PartType;
  p: string;
  n: string;
  value: number;
  ac?: number;
  phase?: number;
  base?: string;
  sx?: number;
  sy?: number;
  angle?: number;
}
export interface Circuit {
  traceEdits?: TraceEdits;
  version: number;
  output: string;
  startHz: number;
  endHz: number;
  perDecade: number;
  parts: CircuitPart[];
  board?: CircuitRules;
}
export interface CircuitSample {
  hz: number;
  real: number;
  imag: number;
  mag: number;
  db: number | null;
  phase: number | null;
}
export interface CircuitResult {
  dc: Record<string, number> | null;
  samples: CircuitSample[];
  dcError: string;
  acError: string;
  error: string;
}
type InputObject = Record<string, unknown>;
function objectValue(x: unknown): InputObject {
  return x && typeof x === 'object' && !Array.isArray(x) ? (x as InputObject) : {};
}
type ScalarKey = 'value' | 'ac' | 'phase';
type GlobalKey = 'output' | 'startHz' | 'endHz' | 'perDecade';
// Modified nodal analysis includes branch-current unknowns for inductors and ideal sources.
const MAX_PARTS = 24;
const NODE = /^(?:0|[a-z0-9][a-z0-9_-]{0,15})$/i;
const REF = /^[RCLDEQMSJV][a-z0-9_]{0,13}$/i;
const DEFAULT: Circuit = {
  version: 1,
  output: 'out',
  startHz: 10,
  endHz: 1e6,
  perDecade: 20,
  parts: [
    { id: 'V1', type: 'V', p: 'in', n: '0', value: 3.3, ac: 1, phase: 0 },
    { id: 'R1', type: 'R', p: 'in', n: 'out', value: 1000 },
    { id: 'C1', type: 'C', p: 'out', n: '0', value: 100e-9 },
  ],
};
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const fa = (x: number) => Number(x).toLocaleString('en-US');
const faDigit = (x: unknown) =>
  String(x)
    .replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 1776))
    .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 1632))
    .replace(/٫/g, '.')
    .replace(/−/g, '-');
const canonicalNode = (s: unknown) =>
  String(s ?? '')
    .toLowerCase()
    .trim()
    .replace(/^gnd$/, '0');
const esc = (x: unknown) =>
  String(x).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
export function numberValue(x: unknown) {
  if (typeof x === 'number') return x;
  const s = faDigit(x).trim().replace(/[μµ]/g, 'u');
  const match = s.match(
    /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)\s*(meg|[tgkmunpf])?\s*(?:v|hz|ohms?|Ω|farads?|F)?$/i,
  );
  if (!match || !s) return NaN;
  const factors: Record<string, number> = {
    t: 1e12,
    g: 1e9,
    meg: 1e6,
    k: 1e3,
    m: 1e-3,
    u: 1e-6,
    n: 1e-9,
    p: 1e-12,
    f: 1e-15,
  };
  return Number(match[1]) * (factors[match[2]?.toLowerCase()] ?? 1);
}
const safeNumber = (x: unknown, fallback: number) => {
  const v = numberValue(x);
  return Number.isFinite(v) && Math.abs(v) <= 1e15 ? v : fallback;
};
function nodeList(c: Pick<Circuit, 'parts'>) {
  return [
    ...new Set(
      c.parts.flatMap((p) =>
        p.type === 'Q' || p.type === 'M' ? [p.p, p.base || 'base', p.n] : [p.p, p.n],
      ),
    ),
  ].sort((a, b) => (a === '0' ? -1 : b === '0' ? 1 : a.localeCompare(b, 'en', { numeric: true })));
}
export function normalizeCircuit(input?: unknown): Circuit {
  const raw = objectValue(input);
  if (!raw || !Array.isArray(raw.parts)) return clone(DEFAULT);
  const parts = raw.parts.slice(0, MAX_PARTS).map((part: unknown, i): CircuitPart => {
    const p = objectValue(part);
    const type = deviceTypes.includes(p.type as PartType) ? (p.type as PartType) : 'R';
    const id = String(p?.id ?? '')
      .toUpperCase()
      .trim();
    const safeNode = (s: unknown, fallback: string) =>
      NODE.test(canonicalNode(s)) ? canonicalNode(s) : fallback;
    return {
      type,
      id: REF.test(id) && id[0] === type ? id : type + (i + 1),
      p: safeNode(p?.p, 'in'),
      n: safeNode(p?.n, '0'),
      value: safeNumber(p?.value, defaults[type]),
      ...(type === 'Q' || type === 'M' ? { base: safeNode(p.base, 'base') } : {}),
      ...(Number.isFinite(p.sx) && Number.isFinite(p.sy)
        ? { sx: Number(p.sx), sy: Number(p.sy) }
        : {}),
      ...([0, 90, 180, 270].includes(Number(p.angle)) ? { angle: Number(p.angle) } : {}),
      ...(type === 'V' ? { ac: safeNumber(p?.ac, 1), phase: safeNumber(p?.phase, 0) } : {}),
    };
  });
  const nodes = nodeList({ parts }),
    out = canonicalNode(raw.output);
  return {
    version: 1,
    parts,
    ...(raw.traceEdits ? { traceEdits: readTraceEdits(raw.traceEdits) } : {}),
    output: nodes.includes(out) ? out : nodes.find((n) => n !== '0') || '0',
    startHz: safeNumber(raw.startHz, DEFAULT.startHz),
    endHz: safeNumber(raw.endHz, DEFAULT.endHz),
    perDecade: Math.trunc(safeNumber(raw.perDecade, DEFAULT.perDecade)),
    ...(raw.board && typeof raw.board === 'object'
      ? {
          board: Object.fromEntries(
            Object.entries(raw.board).filter(
              ([k, v]) =>
                ['width', 'height', 'track', 'clearance', 'viaDiameter', 'viaDrill'].includes(k) &&
                typeof v === 'number' &&
                Number.isFinite(v),
            ),
          ),
        }
      : {}),
  };
}
function check(c: Circuit) {
  if (!c.parts.length) throw Error('Add a component to analyze the circuit.');
  const ids = new Set();
  for (const p of c.parts) {
    if (ids.has(p.id)) throw Error('Reference ' + p.id + ' is duplicated.');
    ids.add(p.id);
    if (p.p === p.n)
      throw Error(
        'Both terminals of ' + p.id + ' connect to the same node. Check the connections.',
      );
    if (
      p.type === 'M' &&
      (!(p.value >= 0.3 && p.value <= 4) || !p.base || [p.p, p.n].includes(p.base))
    )
      throw Error('Check the three distinct MOSFET terminals and model threshold (0.3–4 V).');
    if (
      p.type === 'Q' &&
      (!(p.value >= 1 && p.value <= 1000) || !p.base || [p.p, p.n].includes(p.base))
    )
      throw Error('Check the three distinct transistor terminals and forward gain (1–1000).');
    if (['R', 'C', 'L'].includes(p.type) && !(p.value >= 1e-15 && p.value <= 1e12))
      throw Error('Value of ' + p.id + ' must be positive and between 1e−15 and 1e12.');
    if (
      p.type === 'V' &&
      (Math.abs(p.value) > 1e9 ||
        (p.ac ?? 0) < 0 ||
        (p.ac ?? 0) > 1e9 ||
        Math.abs(p.phase ?? 0) > 3600)
    )
      throw Error('Amplitude or phase of ' + p.id + ' exceeds the supported range.');
  }
  const nodes = nodeList(c);
  if (!nodes.includes('0')) throw Error('Add a connection to reference node 0 (ground).');
  if (!(
    c.startHz >= 1e-6 &&
    c.endHz <= 1e10 &&
    c.endHz > c.startHz &&
    c.perDecade >= 1 &&
    c.perDecade <= 40
  ))
    throw Error('Use an increasing sweep between 1e−6 and 1e10 Hz with 1–40 points per decade.');
}
function solveSystem(
  ar: Float64Array,
  ai: Float64Array,
  br: Float64Array,
  bi: Float64Array,
  size: number,
) {
  const scale = new Float64Array(size);
  for (let r = 0; r < size; r++)
    for (let c = 0; c < size; c++) {
      const k = r * size + c;
      scale[r] = Math.max(scale[r], Math.hypot(ar[k], ai[k]));
    }
  const singular = () =>
    Error(
      'The matrix has no unique numerical solution. Check grounding, floating branches and loops of ideal voltage sources.',
    );
  for (let i = 0; i < size; i++) {
    let pivot = i,
      score = 0;
    for (let row = i; row < size; row++) {
      const k = row * size + i,
        weight = scale[row] ? Math.hypot(ar[k], ai[k]) / scale[row] : 0;
      if (weight > score) {
        score = weight;
        pivot = row;
      }
    }
    if (score < 1e-13) throw singular();
    if (pivot !== i) {
      for (let col = i; col < size; col++) {
        const a = i * size + col,
          b = pivot * size + col;
        [ar[a], ar[b]] = [ar[b], ar[a]];
        [ai[a], ai[b]] = [ai[b], ai[a]];
      }
      for (const vec of [br, bi, scale]) [vec[i], vec[pivot]] = [vec[pivot], vec[i]];
    }
    const k = i * size + i,
      den = ar[k] * ar[k] + ai[k] * ai[k];
    for (let r = i + 1; r < size; r++) {
      const j = r * size + i;
      if (!ar[j] && !ai[j]) continue;
      const mr = (ar[j] * ar[k] + ai[j] * ai[k]) / den,
        mi = (ai[j] * ar[k] - ar[j] * ai[k]) / den;
      for (let col = i + 1; col < size; col++) {
        const a = r * size + col,
          b = i * size + col;
        ar[a] -= mr * ar[b] - mi * ai[b];
        ai[a] -= mr * ai[b] + mi * ar[b];
      }
      br[r] -= mr * br[i] - mi * bi[i];
      bi[r] -= mr * bi[i] + mi * br[i];
    }
  }
  for (let i = size - 1; i >= 0; i--) {
    let rr = br[i],
      ii = bi[i];
    for (let col = i + 1; col < size; col++) {
      const k = i * size + col;
      rr -= ar[k] * br[col] - ai[k] * bi[col];
      ii -= ar[k] * bi[col] + ai[k] * br[col];
    }
    const k = i * size + i,
      den = ar[k] * ar[k] + ai[k] * ai[k];
    br[i] = (rr * ar[k] + ii * ai[k]) / den;
    bi[i] = (ii * ar[k] - rr * ai[k]) / den;
    if (!Number.isFinite(br[i]) || !Number.isFinite(bi[i])) throw singular();
  }
}
function prepare(c: Circuit) {
  const nodes = nodeList(c).filter((n) => n !== '0'),
    positions = new Map(nodes.map((n, i) => [n, i]));
  let size = nodes.length;
  const elements = c.parts.map((p) => ({
    ...p,
    a: positions.get(p.p) ?? -1,
    b: positions.get(p.n) ?? -1,
    base: positions.get(p.base || '') ?? -1,
    branch: p.type === 'V' || p.type === 'L' ? size++ : -1,
  }));
  return { nodes, size, elements, output: positions.get(c.output) ?? -1 };
}
function operatingDevices(p: CircuitPart, values: Record<string, number>) {
  const va = values[p.p] || 0,
    vb = values[p.n] || 0;
  const junction = (v: number, is: number, n: number) => {
    const scale = n * VT,
      limit = Math.log(100 / is),
      t = v / scale,
      ex = Math.exp(Math.min(limit, t)),
      g = (is * ex) / scale;
    return { i: is * (ex - 1) + (t > limit ? g * scale * (t - limit) : 0), g };
  };
  if (p.type === 'D' || p.type === 'E') {
    const m = diodeModel[p.type],
      j = junction(va - vb, m.is, m.n);
    return [
      { out: p.p, flow: j.i, deriv: { [p.p]: j.g, [p.n]: -j.g } },
      { out: p.n, flow: -j.i, deriv: { [p.p]: -j.g, [p.n]: j.g } },
    ];
  }
  const base = p.base!,
    vbase = values[base] || 0;
  if (p.type === 'M') {
    // Shichman–Hodges level-1 NMOS with source-tied bulk and its body diode.
    const direction = va >= vb ? 1 : -1,
      drainSource = Math.abs(va - vb),
      overdrive = vbase - Math.min(va, vb) - p.value;
    const kp = 0.08,
      lambda = 0.02,
      eff = Math.min(drainSource, Math.max(0, overdrive)),
      mod = 1 + lambda * drainSource;
    const channel = kp * (Math.max(0, overdrive) * eff - (eff * eff) / 2);
    const gm = kp * eff * mod,
      gd = kp * Math.max(0, overdrive - drainSource) * mod + channel * lambda;
    const body = junction(vb - va, 1e-14, 1),
      flow = direction * channel * mod - body.i;
    const drainDerivative = (direction === 1 ? gd : gd + gm) + body.g;
    const gateDerivative = direction * gm,
      sourceDerivative = -drainDerivative - gateDerivative;
    return [
      {
        out: p.p,
        flow,
        deriv: { [p.p]: drainDerivative, [base]: gateDerivative, [p.n]: sourceDerivative },
      },
      {
        out: p.n,
        flow: -flow,
        deriv: { [p.p]: -drainDerivative, [base]: -gateDerivative, [p.n]: -sourceDerivative },
      },
    ];
  }
  const be = junction(vbase - vb, transistorIs, 1),
    bc = junction(vbase - va, transistorIs, 1);
  const beta = p.value;
  // Ideal Gummel–Poon forward/reverse transfer, BR=1, no parasitic capacitance.
  return [
    {
      out: p.p,
      flow: be.i - 2 * bc.i,
      deriv: { [p.p]: 2 * bc.g, [base]: be.g - 2 * bc.g, [p.n]: -be.g },
    },
    {
      out: base,
      flow: be.i / beta + bc.i,
      deriv: { [p.p]: -bc.g, [base]: be.g / beta + bc.g, [p.n]: -be.g / beta },
    },
    {
      out: p.n,
      flow: -(1 + 1 / beta) * be.i + bc.i,
      deriv: { [p.p]: -bc.g, [base]: -(1 + 1 / beta) * be.g + bc.g, [p.n]: (1 + 1 / beta) * be.g },
    },
  ];
}
function solve(matrix: ReturnType<typeof prepare>, hz: number, bias: Record<string, number> = {}) {
  const { size, elements } = matrix;
  const re = new Float64Array(size * size),
    im = new Float64Array(size * size),
    vr = new Float64Array(size),
    vi = new Float64Array(size);
  const stamp = (i: number, j: number, a: number, b = 0) => {
    if (i >= 0 && j >= 0) {
      re[i * size + j] += a;
      im[i * size + j] += b;
    }
  };
  for (const e of elements) {
    const { a, b } = e;
    if (e.type === 'V' || e.type === 'L') {
      const k = e.branch;
      stamp(a, k, 1);
      stamp(b, k, -1);
      stamp(k, a, 1);
      stamp(k, b, -1);
      if (e.type === 'L') {
        stamp(k, k, 0, -2 * Math.PI * hz * e.value);
        continue;
      }
      const rad = ((e.phase ?? 0) * Math.PI) / 180;
      vr[k] = hz ? (e.ac ?? 0) * Math.cos(rad) : e.value;
      vi[k] = hz ? (e.ac ?? 0) * Math.sin(rad) : 0;
      continue;
    }
    if (e.type === 'D' || e.type === 'E' || e.type === 'Q' || e.type === 'M') {
      // Recover the base node name; prepare() stores numeric indices separately.
      const part = { ...e, base: matrix.nodes[e.base] || '0' };
      for (const j of operatingDevices(part, bias)) {
        const row = matrix.nodes.indexOf(j.out);
        if (row < 0) continue;
        let rhs = -j.flow;
        for (const [node, g] of Object.entries(j.deriv)) {
          stamp(row, matrix.nodes.indexOf(node), g);
          rhs += g * (bias[node] || 0);
        }
        if (!hz) vr[row] += rhs;
      }
      continue;
    }
    const g = e.type === 'R' ? 1 / e.value : e.type === 'S' ? (e.value >= 0.5 ? 10 : 1e-9) : 0,
      s = e.type === 'C' ? 2 * Math.PI * hz * e.value : 0;
    stamp(a, a, g, s);
    stamp(b, b, g, s);
    stamp(a, b, -g, -s);
    stamp(b, a, -g, -s);
  }
  solveSystem(re, im, vr, vi, size);
  return { vr, vi };
}

function operatingPoint(matrix: ReturnType<typeof prepare>, nonlinear: boolean) {
  const dc: Record<string, number> = Object.fromEntries(['0', ...matrix.nodes].map((n) => [n, 0]));
  for (let k = 0; k < (nonlinear ? 240 : 1); k++) {
    const { vr } = solve(matrix, 0, dc);
    const error = Math.max(0, ...matrix.nodes.map((n, i) => Math.abs(vr[i] - dc[n])));
    const delta = nonlinear ? Math.min(1, 0.28 / Math.max(error, 1e-24)) : 1;
    matrix.nodes.forEach((n, i) => {
      dc[n] += delta * (vr[i] - dc[n]);
    });
    if (!nonlinear || error < 1e-9) return dc;
  }
  throw Error(
    'The nonlinear operating point did not converge. Check bias resistors, floating pins and source conditions.',
  );
}
export function branchCurrents(c: Circuit, dc: Record<string, number>) {
  const matrix = prepare(c),
    solution = solve(matrix, 0, dc);
  return Object.fromEntries(
    c.parts.map((p, index) => {
      if (p.type === 'L' || p.type === 'V')
        return [p.id, solution.vr[matrix.elements[index].branch]];
      if (p.type === 'D' || p.type === 'E' || p.type === 'Q' || p.type === 'M')
        return [p.id, operatingDevices(p, dc)[0].flow];
      const v = (dc[p.p] || 0) - (dc[p.n] || 0);
      return [
        p.id,
        p.type === 'R' ? v / p.value : p.type === 'S' ? v * (p.value >= 0.5 ? 10 : 1e-9) : 0,
      ];
    }),
  );
}
export function simulateCircuit(input?: unknown): CircuitResult {
  const c = normalizeCircuit(input),
    result: CircuitResult = { dc: null, samples: [], dcError: '', acError: '', error: '' };
  try {
    check(c);
  } catch (e) {
    result.error = e instanceof Error ? e.message : String(e);
    return result;
  }
  const matrix = prepare(c),
    nonlinear = c.parts.some((p) => ['D', 'E', 'Q', 'M'].includes(p.type));
  try {
    result.dc = operatingPoint(matrix, nonlinear);
  } catch (e) {
    result.dcError = e instanceof Error ? e.message : String(e);
  }
  if (nonlinear && !result.dc) {
    result.acError = 'A valid DC bias point is required for small-signal AC analysis.';
    return result;
  }
  const span = Math.log10(c.endHz / c.startHz) * c.perDecade;
  const last = Math.floor(span + 1e-9);
  try {
    for (let i = 0; i <= last; i++) {
      const hz = c.startHz * 10 ** (i / c.perDecade);
      const { vr, vi } = solve(matrix, hz, result.dc || {});
      const real = vr[matrix.output] ?? 0,
        imag = vi[matrix.output] ?? 0,
        mag = Math.hypot(real, imag);
      result.samples.push({
        hz,
        real,
        imag,
        mag,
        db: mag ? 20 * Math.log10(mag) : null,
        phase: mag ? (Math.atan2(imag, real) * 180) / Math.PI : null,
      });
    }
  } catch (e) {
    result.acError = e instanceof Error ? e.message : String(e);
    result.samples = [];
  }
  return result;
}
const cleanNum = (n: number) => String(Number(n.toPrecision(12)));
function spice(c: Circuit) {
  return [
    'Board Factory circuit analysis',
    '* SI units. AC magnitude is voltage relative to 1 V. ngspice vp() is in radians; the app CSV exports degrees.',
    ...c.parts.map((p) => {
      if (p.type === 'D' || p.type === 'E')
        return (p.type === 'E' ? 'D_LED_' + p.id : p.id) + ' ' + p.p + ' ' + p.n + ' BL_' + p.type;
      if (p.type === 'M') return [p.id, p.p, p.base, p.n, p.n, 'BL_' + p.id, 'W=1u L=1u'].join(' ');
      if (p.type === 'Q') return p.id + ' ' + p.p + ' ' + p.base + ' ' + p.n + ' BL_' + p.id;
      if (p.type === 'J') return '* connector ' + p.id + ' ' + p.p + ' ' + p.n;
      if (p.type === 'S')
        return 'R_SWITCH_' + p.id + ' ' + p.p + ' ' + p.n + ' ' + (p.value >= 0.5 ? '0.1' : '1e9');
      return [
        p.id,
        p.p,
        p.n,
        p.type === 'V'
          ? 'DC ' + cleanNum(p.value) + ' AC ' + cleanNum(p.ac ?? 0) + ' ' + cleanNum(p.phase ?? 0)
          : cleanNum(p.value),
      ].join(' ');
    }),
    ...(['D', 'E'] as const)
      .filter((t) => c.parts.some((p) => p.type === t))
      .map((t) => '.model BL_' + t + ' D(IS=' + diodeModel[t].is + ' N=' + diodeModel[t].n + ')'),
    ...c.parts
      .filter((p) => p.type === 'M')
      .map(
        (p) =>
          '.model BL_' +
          p.id +
          ' NMOS(LEVEL=1 VTO=' +
          cleanNum(p.value) +
          ' KP=0.08 LAMBDA=0.02 IS=1e-14)',
      ),
    ...c.parts
      .filter((p) => p.type === 'Q')
      .map((p) => '.model BL_' + p.id + ' NPN(IS=1e-14 BF=' + cleanNum(p.value) + ' BR=1)'),
    '.op',
    '.ac dec ' + [c.perDecade, cleanNum(c.startHz), cleanNum(c.endHz)].join(' '),
    '.print ac vm(' + c.output + ') vp(' + c.output + ')',
    '.end',
    '',
  ].join('\n');
}
export function circuitFiles(input?: unknown): Record<string, string> {
  const c = normalizeCircuit(input),
    results = simulateCircuit(c),
    objects: Record<string, string> = {};
  if (!results.error) objects['circuit.cir'] = spice(c);
  if (results.dc)
    objects['circuit-dc.csv'] =
      'node,voltage_V\r\n' +
      Object.entries(results.dc)
        .map(([n, v]) => n + ',' + cleanNum(v))
        .join('\r\n') +
      '\r\n';
  if (results.samples.length)
    objects['circuit-ac.csv'] =
      'frequency_Hz,output_node,real_V,imag_V,magnitude_V,magnitude_dBV,phase_deg\r\n' +
      results.samples
        .map((s) =>
          [s.hz, c.output, s.real, s.imag, s.mag, s.db, s.phase]
            .map((x) => (typeof x === 'number' ? cleanNum(x) : (x ?? '')))
            .join(','),
        )
        .join('\r\n') +
      '\r\n';
  const issues = [
    results.error,
    results.dcError && 'DC — ' + results.dcError,
    results.acError && 'AC — ' + results.acError,
  ].filter(Boolean);
  if (issues.length) objects['circuit-analysis-issues.txt'] = issues.join('\n');
  return objects;
}

export function parseSpice(source: string): Circuit {
  if (typeof source !== 'string' || source.length > 65536)
    throw Error('The netlist must be 64 KiB or smaller.');
  const data: Circuit = { ...DEFAULT, parts: [] };
  const own = /^\uFEFF?\s*[A-Za-z][A-Za-z ]{0,60} (?:circuit analysis|linear circuit)\s*$/im.test(
      source,
    ),
    library = new SpiceLibrary(own);
  let first = true,
    ended = false,
    outputRequested = false;
  for (const [index, line] of source
    .replace(/^\ufeff/, '')
    .split(/\r?\n/)
    .entries()) {
    const row = line.split(/[;$]/, 1)[0].trim();
    if (!row || (row.startsWith('*') && !(own && /^\*\s+connector\s+/i.test(row)))) continue;
    const words = row.split(/\s+/),
      head = words[0].toLowerCase();
    const fail = (message: string): never => {
      throw Error('Line ' + fa(index + 1) + ' — ' + message);
    };
    if (ended) fail('Unexpected content after .end.');
    if (first) {
      first = false;
      const maybePart =
        /^[a-z]/i.test(head) &&
        words.length >= 4 &&
        NODE.test(words[1]) &&
        NODE.test(words[2]) &&
        (Number.isFinite(numberValue(words[3])) || /^(dc|ac|sin|pulse|pwl)\b/i.test(words[3]));
      if (!head.startsWith('.') && !maybePart) continue; // Ordinary SPICE title line.
    }
    if (head === '.title') continue;
    if (head === '.end') {
      ended = true;
      continue;
    }
    if (head === '.op' && words.length === 1) continue;
    if (head === '.ac') {
      if (words.length !== 5 || words[1].toLowerCase() !== 'dec')
        fail('Use a logarithmic .ac dec sweep.');
      data.perDecade = numberValue(words[2]);
      data.startHz = numberValue(words[3]);
      data.endHz = numberValue(words[4]);
      if (!Number.isInteger(data.perDecade) || ![data.startHz, data.endHz].every(Number.isFinite))
        fail('Invalid sweep parameters.');
      continue;
    }
    if (head === '.print') {
      const chosen = row.match(/^\.print\s+ac\s+v(?:m|db)?\(([\w-]+)\)(?:\s+vp\(\1\))?$/i);
      if (!chosen) fail('Select a single AC output node in .print.');
      data.output = canonicalNode(chosen![1]);
      outputRequested = true;
      continue;
    }
    let extension: CircuitPart | null | undefined;
    try {
      extension = library.read(row);
    } catch (e) {
      fail((e as Error).message);
    }
    if (extension !== undefined) {
      if (extension) {
        if (data.parts.length >= MAX_PARTS) fail('The bench supports up to 24 components.');
        data.parts.push(extension);
      }
      continue;
    }
    if (!/^[RCLV][a-z0-9_]{0,13}$/i.test(words[0]))
      fail(
        'The SPICE importer supports R, C, L, V and the documented diode, bipolar and MOSFET models.',
      );
    if (!NODE.test(words[1] || '') || !NODE.test(words[2] || '')) fail('Invalid node name.');
    const p: CircuitPart = {
      id: words[0].toUpperCase(),
      type: words[0][0].toUpperCase() as PartType,
      p: canonicalNode(words[1]),
      n: canonicalNode(words[2]),
      value: 0,
    };
    if (p.type === 'V') {
      let i = 3;
      p.value = 0;
      p.ac = 0;
      p.phase = 0;
      if (words[i]?.toLowerCase() === 'dc') {
        i++;
        if (words[i] == null || words[i].toLowerCase() === 'ac') fail('Enter the DC source value.');
      }
      if (words[i] && words[i].toLowerCase() !== 'ac') p.value = numberValue(words[i++]);
      if (words[i]?.toLowerCase() === 'ac') {
        i++;
        p.ac = numberValue(words[i++]);
        if (words[i] != null) p.phase = numberValue(words[i++]);
      }
      if (
        words.length < 4 ||
        i !== words.length ||
        ![p.value, p.ac, p.phase].every(Number.isFinite)
      )
        fail('Expected source syntax: DC value AC magnitude phase.');
    } else {
      p.value = numberValue(words[3]);
      if (words.length !== 4 || !Number.isFinite(p.value)) fail('Enter a numeric component value.');
    }
    if (data.parts.length >= MAX_PARTS) fail('The bench supports up to 24 components.');
    data.parts.push(p);
  }
  library.resolve();
  if (outputRequested && !nodeList(data).includes(data.output))
    throw Error('The specified output node does not occur in this circuit.');
  check(data);
  return normalizeCircuit(data);
}
export function eng(v: number, unit = '') {
  if (!Number.isFinite(v)) return '—';
  if (v === 0) return '0' + (unit ? ' ' + unit : '');
  const scales: [number, string][] = [
    [1e12, 'T'],
    [1e9, 'G'],
    [1e6, 'M'],
    [1e3, 'k'],
    [1, ''],
    [1e-3, 'm'],
    [1e-6, 'µ'],
    [1e-9, 'n'],
    [1e-12, 'p'],
    [1e-15, 'f'],
  ];
  const [k, prefix] = scales.find(([s]) => Math.abs(v) >= s) || scales[scales.length - 1];
  return Number((v / k).toPrecision(4)) + ' ' + prefix + unit;
}
const symbolNames = deviceNames;
const unitOf = (p: CircuitPart) => units[p.type];
function netDiagram(c: Circuit) {
  const nodes = nodeList(c),
    n = nodes.length;
  if (!n) return '<p class="cl-empty">Add a component to draw the schematic.</p>';
  const width = Math.max(475, 80 + (n - 1) * 134),
    height = 66 + c.parts.length * 55;
  const x = (i: number) => 38 + (i * (width - 76)) / Math.max(n - 1, 1);
  let paths = nodes
    .map(
      (key, i) =>
        '<path class="cl-rail" d="M' +
        x(i) +
        ' 31V' +
        (height - 12) +
        '"/><text x="' +
        x(i) +
        '" y="20" class="cl-net">' +
        esc(key) +
        '</text>',
    )
    .join('');
  const hline = (x1: number, y: number, x2: number) =>
    '<path d="M' + x1 + ' ' + y + 'H' + x2 + '"/>';
  c.parts.forEach((p, i) => {
    const y = 64 + i * 55,
      a = x(nodes.indexOf(p.p)),
      b = x(nodes.indexOf(p.n)),
      mid = (a + b) / 2,
      left = mid - 19,
      right = mid + 19;
    if (a === b) {
      paths += '<circle cx="' + a + '" cy="' + y + '" r="4" fill="var(--error)"/>';
      return;
    }
    const ends = [a, b].sort((l, r) => l - r);
    paths += '<g class="cl-wire">' + hline(ends[0], y, left) + hline(right, y, ends[1]);
    if (p.type === 'R')
      paths += '<rect x="' + left + '" y="' + (y - 6) + '" width="38" height="12" rx="1"/>';
    if (p.type === 'C')
      paths +=
        hline(left, y, mid - 3) +
        hline(mid + 3, y, right) +
        '<path d="M' +
        (mid - 3) +
        ' ' +
        (y - 10) +
        'v20 M' +
        (mid + 3) +
        ' ' +
        (y - 10) +
        'v20"/>';
    if (p.type === 'V') {
      paths +=
        hline(left, y, mid - 11) +
        hline(mid + 11, y, right) +
        '<circle cx="' +
        mid +
        '" cy="' +
        y +
        '" r="11"/>';
      const plus = a < b ? mid - 5 : mid + 5,
        minus = a < b ? mid + 5 : mid - 5;
      paths +=
        '<path d="M' +
        (plus - 2) +
        ' ' +
        y +
        'h4 M' +
        plus +
        ' ' +
        (y - 2) +
        'v4 M' +
        (minus - 2) +
        ' ' +
        y +
        'h4"/>';
    }
    paths +=
      '<circle class="cl-junction" cx="' +
      a +
      '" cy="' +
      y +
      '" r="3.4"/><circle class="cl-junction" cx="' +
      b +
      '" cy="' +
      y +
      '" r="3.4"/></g>';
    paths +=
      '<text x="' +
      mid +
      '" y="' +
      (y - 16) +
      '" class="cl-partname">' +
      esc(p.id) +
      '</text><text x="' +
      mid +
      '" y="' +
      (y + 23) +
      '" class="cl-partvalue">' +
      esc(eng(p.value, unitOf(p))) +
      '</text>';
  });
  return (
    '<svg class="cl-schematic" style="min-width:' +
    (n <= 3 ? 310 : Math.min(width, 2000)) +
    'px" viewBox="0 0 ' +
    width +
    ' ' +
    height +
    '" role="img" aria-label="Circuit components and node connections" direction="ltr">' +
    paths +
    '</svg>'
  );
}
function chart(samples: CircuitSample[], start: number, end: number) {
  const pts = samples.filter((s) => s.db != null);
  if (!pts.length)
    return '<p class="cl-empty">There is no AC magnitude to plot. Check the output node and source excitation.</p>';
  const min = Math.min(...pts.map((s) => s.db!)),
    max = Math.max(...pts.map((s) => s.db!));
  const floor = Math.floor((min - 1) / 5) * 5,
    ceiling = Math.ceil((max + 1) / 5) * 5;
  const L = 55,
    T = 19,
    W = 500,
    H = 153,
    span = Math.log10(end / start);
  const x = (hz: number) => L + (W * Math.log10(hz / start)) / span,
    y = (db: number) => T + (H * (ceiling - db)) / (ceiling - floor);
  let marks = '';
  for (let i = 0; i <= 4; i++) {
    const db = floor + ((ceiling - floor) * i) / 4,
      yy = y(db);
    marks +=
      '<path d="M' +
      L +
      ' ' +
      yy +
      'h' +
      W +
      '" class="cl-gridline"/><text x="' +
      (L - 8) +
      '" y="' +
      (yy + 4) +
      '" text-anchor="end">' +
      Number(db.toFixed(1)) +
      '</text>';
  }
  for (let i = 0; i <= 4; i++) {
    const hz = start * 10 ** ((span * i) / 4),
      xx = x(hz);
    marks +=
      '<path d="M' +
      xx +
      ' ' +
      T +
      'v' +
      H +
      '" class="cl-gridline"/><text x="' +
      xx +
      '" y="' +
      (T + H + 22) +
      '" text-anchor="middle">' +
      esc(eng(hz, 'Hz')) +
      '</text>';
  }
  let path = '',
    pen = false;
  for (const s of samples) {
    if (s.db == null) {
      pen = false;
      continue;
    }
    path += (pen ? 'L' : 'M') + x(s.hz).toFixed(2) + ' ' + y(s.db).toFixed(2) + ' ';
    pen = true;
  }
  return (
    '<svg viewBox="0 0 595 203" role="img" aria-label="Output magnitude in dBV versus logarithmic frequency" direction="ltr">' +
    marks +
    '<path class="cl-curve" d="' +
    path +
    '"/><text x="7" y="15">dBV</text></svg>'
  );
}
function partRow(p: CircuitPart, i: number) {
  const input = (field: string, label: string, value: unknown, extra = '') =>
    '<label>' +
    label +
    '<input type="text" dir="ltr" data-i="' +
    i +
    '" data-field="' +
    field +
    '" value="' +
    esc(value) +
    '" ' +
    extra +
    '></label>';
  return (
    '<div class="cl-part"><span class="cl-badge" title="' +
    symbolNames[p.type] +
    '">' +
    p.type +
    '</span>' +
    input('id', 'Reference', p.id, 'maxlength="14"') +
    input('p', p.type === 'V' ? 'Positive node' : 'Node A', p.p, 'maxlength="16"') +
    input('n', p.type === 'V' ? 'Negative node' : 'Node B', p.n, 'maxlength="16"') +
    input(
      'value',
      p.type === 'V' ? 'DC voltage (V)' : 'Value (' + unitOf(p) + ')',
      cleanNum(p.value),
    ) +
    (p.type === 'V'
      ? input('ac', 'AC magnitude (V)', p.ac) + input('phase', 'Phase (°)', p.phase)
      : '') +
    '<button class="cl-remove" data-remove="' +
    i +
    '" aria-label="Remove ' +
    esc(p.id) +
    '">Remove</button></div>'
  );
}
function downloadText(name: string, value: string) {
  const url = URL.createObjectURL(
    new Blob([value], {
      type: name.endsWith('.csv') ? 'text/csv;charset=utf-8' : 'text/plain;charset=utf-8',
    }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
export function mountCircuitLab(
  container: HTMLElement,
  { data, onChange }: { data?: unknown; onChange?: (data: Circuit) => void } = {},
) {
  let state = normalizeCircuit(data),
    result: CircuitResult,
    cursor = 0,
    disposed = false;
  const scope = document.createElement('section');
  scope.className = 'cl-lab';
  scope.dir = 'ltr';
  container.replaceChildren(scope);
  function notify(msg: string) {
    const box = scope.querySelector('[data-notice]');
    if (box) box.textContent = msg;
  }
  function commit(next: Circuit) {
    state = normalizeCircuit(next);
    onChange?.(clone(state));
    if (!disposed) render();
  }
  function render() {
    result = simulateCircuit(state);
    const n = nodeList(state),
      samples = result.samples;
    cursor = Math.min(cursor || Math.floor(samples.length / 2), Math.max(0, samples.length - 1));
    const dc = result.dc
      ? Object.entries(result.dc)
          .map(
            ([name, v]) =>
              '<span><b>' + esc(name) + '</b><output>' + esc(eng(v, 'V')) + '</output></span>',
          )
          .join('')
      : '';
    const error = (s: string) => (s ? '<p class="cl-error">' + esc(s) + '</p>' : '');
    scope.innerHTML =
      '<div class="cl-intro"><div><h2>Circuit analysis</h2><p>Connect components by node name, then inspect the operating point and frequency response.</p></div><label class="cl-import">Import SPICE netlist<input type="file" accept=".cir,.sp,.spice,.net,.txt" data-import></label></div>' +
      '<div class="cl-panels"><section class="cl-card"><h3>Connection schematic</h3><p>Each vertical line is a node. Filled dots mark connections. Node 0 is the voltage reference.</p><div class="cl-scroll" dir="ltr">' +
      netDiagram(state) +
      '</div></section>' +
      '<section class="cl-card"><h3>Frequency response</h3><p>Output voltage in dBV, referenced to one volt.</p>' +
      error(result.error || result.acError) +
      (!result.error && !result.acError ? chart(samples, state.startHz, state.endHz) : '') +
      (samples.length
        ? '<div class="cl-reader"><label for="cl-cursor">Inspect frequency</label><input id="cl-cursor" data-cursor dir="ltr" type="range" min="0" max="' +
          (samples.length - 1) +
          '" value="' +
          cursor +
          '"><output data-readout dir="ltr"></output></div>'
        : '') +
      '</section></div>' +
      '<div class="cl-card"><div class="cl-heading"><h3>Components and connections</h3><div class="cl-buttons"><button data-add="R">+ Resistor</button><button data-add="C">+ Capacitor</button><button data-add="V">+ Voltage source</button></div></div>' +
      '<p>Terminals with the same name share a node. Enter SI values such as <bdi>1k</bdi> and <bdi>100n</bdi>. </p>' +
      '<div class="cl-parts">' +
      state.parts.map(partRow).join('') +
      '</div></div>' +
      '<section class="cl-card"><h3>Analysis settings</h3><div class="cl-controls"><label>Output node<select data-global="output" dir="ltr">' +
      n
        .map(
          (node) =>
            '<option ' + (node === state.output ? 'selected' : '') + '>' + esc(node) + '</option>',
        )
        .join('') +
      '</select></label>' +
      [
        ['startHz', 'Start frequency (Hz)'],
        ['endHz', 'End frequency (Hz)'],
        ['perDecade', 'Points per decade'],
      ]
        .map(
          ([key, label]) =>
            '<label>' +
            label +
            '<input type="text" dir="ltr" data-global="' +
            key +
            '" value="' +
            esc(cleanNum(state[key as 'startHz' | 'endHz' | 'perDecade'])) +
            '"></label>',
        )
        .join('') +
      '</div>' +
      '<h4>DC operating point</h4>' +
      error(result.error || result.dcError) +
      (dc ? '<div class="cl-dc" dir="ltr">' + dc + '</div>' : '') +
      '</section>' +
      '<section class="cl-foot"><div><h3>Export analysis</h3><p>Download the current netlist and calculated node voltages or AC samples.</p></div><div class="cl-buttons"><button data-save="circuit.cir" ' +
      (result.error ? 'disabled' : '') +
      '>SPICE netlist</button><button data-save="circuit-dc.csv" ' +
      (!result.dc ? 'disabled' : '') +
      '>DC CSV</button><button data-save="circuit-ac.csv" ' +
      (!samples.length ? 'disabled' : '') +
      '>AC CSV</button></div></section><p data-notice role="status" class="cl-notice"></p>';
    updateReader();
  }
  function updateReader() {
    const s = result.samples[cursor],
      box = scope.querySelector('[data-readout]');
    if (box && s)
      box.textContent = [
        eng(s.hz, 'Hz'),
        eng(s.mag, 'V'),
        s.db == null ? '−∞ dBV' : s.db.toFixed(2) + ' dBV',
        s.phase == null ? '—' : s.phase.toFixed(1) + '°',
      ].join('  ·  ');
  }
  function invalid(input: HTMLInputElement | HTMLSelectElement, message: string) {
    input.setCustomValidity(message);
    input.reportValidity();
    notify(message);
  }
  async function onEdit(event: Event) {
    const el = event.target as HTMLInputElement;
    if (el.matches('[data-import]')) {
      const file = el.files?.[0];
      if (!file) return;
      try {
        if (file.size > 65536) throw Error('The netlist must be 64 KiB or smaller.');
        const loaded = parseSpice(await file.text());
        if (disposed) return;
        commit(loaded);
        notify('Netlist imported and analysis updated.');
      } catch (e) {
        if (!disposed) {
          notify(e instanceof Error ? e.message : String(e));
          el.value = '';
        }
      }
      return;
    }
    if (!el.matches('[data-field],[data-global]')) return;
    el.setCustomValidity('');
    const next = clone(state),
      p = next.parts[Number(el.dataset.i)],
      field = el.dataset.field;
    if (field) {
      if (field === 'id') {
        const id = el.value.trim().toUpperCase();
        if (!REF.test(id) || id[0] !== p.type || next.parts.some((x) => x !== p && x.id === id))
          return invalid(el, 'Use a unique reference beginning with the component type.');
        p.id = id;
      } else if (field === 'p' || field === 'n') {
        const node = canonicalNode(el.value);
        if (!NODE.test(node))
          return invalid(el, 'Use ASCII letters, digits, hyphens or underscores for node names.');
        p[field] = node;
      } else {
        const value = numberValue(el.value);
        if (
          !Number.isFinite(value) ||
          (p.type !== 'V' && !(value >= 1e-15 && value <= 1e12)) ||
          (p.type === 'V' &&
            (Math.abs(value) > 1e9 ||
              (field === 'ac' && value < 0) ||
              (field === 'phase' && Math.abs(value) > 3600)))
        )
          return invalid(el, 'The component value is outside the supported range.');
        p[field as ScalarKey] = value;
      }
    } else {
      const key = el.dataset.global as GlobalKey;
      if (key === 'output') next.output = el.value;
      else {
        const value = numberValue(el.value);
        if (
          !Number.isFinite(value) ||
          (key === 'perDecade' && !(Number.isInteger(value) && value >= 1 && value <= 40)) ||
          (key === 'startHz' && !(value >= 1e-6 && value < next.endHz)) ||
          (key === 'endHz' && !(value > next.startHz && value <= 1e10))
        )
          return invalid(el, 'Enter a valid frequency range and sweep density.');
        next[key] = value;
      }
    }
    commit(next);
  }
  function onClick(event: Event) {
    const b = (event.target as Element).closest('button');
    if (!b) return;
    if (b.dataset.add) {
      if (state.parts.length >= MAX_PARTS) {
        notify('The bench supports up to 24 components.');
        return;
      }
      const type = b.dataset.add as PartType;
      let i = 1;
      while (state.parts.some((p) => p.id === type + i)) i++;
      const positive = type === 'V' ? 'v' + i : state.output === '0' ? 'out' : state.output;
      const node = type === 'V' && nodeList(state).includes(positive) ? 'vsrc' + i : positive;
      commit({
        ...state,
        parts: [
          ...state.parts,
          {
            type,
            id: type + i,
            p: node,
            n: '0',
            value: defaults[type],
            ...(type === 'V' ? { ac: 1, phase: 0 } : {}),
          },
        ],
      });
    } else if (b.hasAttribute('data-remove'))
      commit({ ...state, parts: state.parts.filter((_, i) => i !== Number(b.dataset.remove)) });
    else if (b.dataset.save) {
      const file = b.dataset.save,
        contents = circuitFiles(state)[file];
      if (contents != null) downloadText(file, contents);
    }
  }
  function onInput(event: Event) {
    const el = event.target as HTMLInputElement;
    if (el.matches('[data-cursor]')) {
      cursor = Number(el.value);
      updateReader();
    } else if (el.setCustomValidity) el.setCustomValidity('');
  }
  scope.addEventListener('change', onEdit);
  scope.addEventListener('click', onClick);
  scope.addEventListener('input', onInput);
  render();
  return () => {
    disposed = true;
    scope.removeEventListener('change', onEdit);
    scope.removeEventListener('click', onClick);
    scope.removeEventListener('input', onInput);
    scope.remove();
  };
}
