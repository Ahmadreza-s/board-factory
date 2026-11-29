import { readTraceEdits, shapeTrack, trackKey, type TraceEdits } from './trace-edits';
import { sourceFor } from '../labs/component-catalog';
import { routeNet } from '../engineering/placement';
import type { ControllerBoard } from '../engineering/types';
import {
  branchCurrents,
  normalizeCircuit,
  simulateCircuit,
  type CircuitRules,
} from '../labs/circuit-lab';
import { footprintId, libraryFiles, nativeSchematic, symbolUuid } from './passive-schematic';
// Physical synthesis of low-voltage networks using the supported two- and three-pin devices.
// All layout data below uses millimetres and a bottom-left manufacturing origin.
export type XY = [number, number];
export type Rotation = 0 | 90 | 180 | 270;
export interface Placement {
  x?: number;
  y?: number;
  rotation?: number;
}
export interface BoardOptions {
  placements?: Record<string, Placement>;
  width?: number;
  height?: number;
}
export interface CircuitInput {
  traceEdits?: TraceEdits;
  output: string;
  parts: ReadonlyArray<{
    id: string;
    type: string;
    p: string;
    n: string;
    value: number;
    ac?: number;
    phase?: number;
    base?: string;
    sx?: number;
    sy?: number;
    angle?: number;
  }>;
  board?: CircuitRules;
}
export type Side = 'F' | 'B';
export interface BoardPad {
  ref: string;
  pin: number;
  net: string;
  at: XY;
  size: XY;
  shape: 'rect' | 'circle';
  thru: boolean;
  drill: number;
}
export interface BoardPart {
  type: 'R' | 'C' | 'L' | 'D' | 'E' | 'Q' | 'M' | 'J';
  mpn?: string;
  schematicXY?: XY;
  schematicAngle?: number;
  ref: string;
  sim: string;
  value: string;
  nodes: string[];
  source?: string;
  x: number;
  y: number;
  rotation: Rotation;
  footprint: string;
  mount: string;
  body: XY;
  height: number;
  pads: BoardPad[];
  label: XY;
}
export interface BoardTrack {
  side: Side;
  net: string;
  width: number;
  points: [XY, XY];
}
export interface BoardVia {
  net: string;
  at: XY;
  diameter: number;
  drill: number;
}
export interface BoardLayout {
  unappliedTraceEdits?: string[];
  width: number;
  height: number;
  thickness: number;
  parts: BoardPart[];
  pads: BoardPad[];
  tracks: BoardTrack[];
  vias: BoardVia[];
  holes: { at: XY; diameter: number }[];
  nets: string[];
  output: string;
  minClearance: number;
  rules: { track: number; clearance: number; viaDiameter: number; viaDrill: number };
  routeMethod: 'bus' | 'grid';
}
export type BoardInfo =
  | { ok: false; reason: string; layout?: undefined }
  | {
      ok: true;
      reason: string;
      width: number;
      height: number;
      parts: number;
      nets: number;
      vias: number;
      minClearance: number;
      layout: BoardLayout;
    };
export type FileMap = Record<string, string>;
const GAP = 0.25,
  TRACK = 0.3,
  VIA = 0.76,
  VIA_DRILL = 0.35,
  PITCH = 8.0;
const nodeName = /^(0|[a-z0-9][a-z0-9_-]{0,15})$/i;
const refName = /^[RCLDEQMSJV][A-Z0-9_]{0,13}$/;
const nfmt = (n: number) => Number(n.toFixed(5));
const pt = (x: number, y: number): XY => [nfmt(x), nfmt(y)];
const sp = (p: number[]) => p.map(nfmt).join(' ');
const q = (s: unknown) => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
const gname = (s: string) => (s === '0' ? '0 (GND)' : s);
function fail(s: string): never {
  throw Error(s);
}
function formatValue(v: number, type: string) {
  if (type === 'V') return nfmt(v) + ' V';
  const units: [number, string][] =
    type === 'R'
      ? [
          [1e6, 'M'],
          [1e3, 'k'],
          [1, ''],
        ]
      : [
          [1e-6, 'u'],
          [1e-9, 'n'],
          [1e-12, 'p'],
        ];
  const [div, prefix] = units.find(([factor]) => v >= factor) || units[units.length - 1];
  return Number((v / div).toPrecision(9)) + ' ' + prefix + (type === 'R' ? 'ohm' : 'F');
}
function supported(c: CircuitInput): string[] {
  if (!Array.isArray(c?.parts) || !c.parts.length)
    fail('Add a circuit before generating its board.');
  if (c.parts.length > 16)
    fail('This router supports up to 16 elements including external sources.');
  const inputs: CircuitInput['parts'][number][] = [],
    refs = new Set<string>(),
    nodes = new Set<string>();
  for (const p of c.parts) {
    if (
      !p ||
      !['R', 'C', 'L', 'D', 'E', 'Q', 'M', 'S', 'J', 'V'].includes(p.type) ||
      !refName.test(p.id) ||
      p.id[0] !== p.type ||
      refs.has(p.id)
    )
      fail('Each circuit element must have a unique, matching reference.');
    if (
      typeof p.p !== 'string' ||
      typeof p.n !== 'string' ||
      !nodeName.test(p.p) ||
      !nodeName.test(p.n) ||
      p.p === p.n
    )
      fail('Check the two distinct node names on ' + p.id + '.');
    if (!Number.isFinite(p.value)) fail('Value for ' + p.id + ' must be numeric.');
    refs.add(p.id);
    nodes.add(p.p);
    nodes.add(p.n);
    if (p.type === 'Q' || p.type === 'M') {
      if (
        !p.base ||
        !nodeName.test(p.base) ||
        p.base === p.p ||
        p.base === p.n ||
        (p.type === 'Q' ? p.value < 1 || p.value > 1000 : p.value < 0.3 || p.value > 4)
      )
        fail('Check the three terminal nets and transistor bias parameters on ' + p.id + '.');
      nodes.add(p.base);
    }
    if (p.type === 'L' && (p.value < 1e-7 || p.value > 1e-3))
      fail('Choose a chip inductance between 100 nH and 1 mH and review its current rating.');
    if (p.type === 'S' && ![0, 1].includes(p.value))
      fail('Switch state must be 0 (open) or 1 (closed).');
    if (p.type === 'V') {
      if (p.n !== '0') fail('Connect the negative terminal of ' + p.id + ' to reference node 0.');
      if (!Number.isFinite(p.ac ?? 0) || Number(p.ac ?? 0) < 0)
        fail('Enter a finite, non-negative AC amplitude.');
      inputs.push(p);
    }
    if (p.type === 'R' && (p.value < 1 || p.value > 10e6))
      fail('Supported resistances are 1 ohm through 10 megohms.');
    if (p.type === 'C' && (p.value < 1e-12 || p.value > 1e-6))
      fail('Supported capacitances are 1 pF through 1 microfarad.');
  }
  if (inputs.length < 1 || inputs.length > 2)
    fail('Add one or two common-ground voltage sources. Each gets a physical input header.');
  if (new Set(inputs.map((p) => p.p)).size !== inputs.length)
    fail('Separate voltage sources must feed separate input nets.');
  if (!c.parts.some((p) => p.type !== 'V')) fail('Add a device or connector to the supply.');
  if (!nodes.has(c.output) || c.output === '0')
    fail('Choose an existing output node other than ground.');
  if (nodes.size > 12) fail('This router supports up to 12 named nets.');
  const amp = inputs.reduce((n, p) => n + Math.abs(p.value) + Math.abs(p.ac || 0), 0);
  if (amp > 12)
    fail('The sum of absolute DC bias and AC amplitude across the sources must be at most 12 V.');
  const delta = inputs.reduce((bound, p) => bound + Math.abs(p.value) + 2 * Math.abs(p.ac || 0), 0);
  for (const p of c.parts)
    if (p.type === 'R' && (delta * delta) / p.value > 0.125 + 1e-12)
      fail(
        'The power bound for ' +
          p.id +
          ' exceeds 125 mW. Increase its resistance or reduce the source amplitude.',
      );
  const reached = new Set(['0']);
  for (let i = 0; i < c.parts.length; i++)
    for (const p of c.parts) {
      const pins = [p.p, p.n, ...(p.type === 'Q' || p.type === 'M' ? [p.base!] : [])];
      if (pins.some((n) => reached.has(n))) pins.forEach((n) => reached.add(n));
    }
  if (reached.size !== nodes.size)
    fail('A branch is disconnected from the main network and ground reference.');
  if (c.parts.some((p) => ['D', 'E', 'Q', 'M', 'L', 'S'].includes(p.type))) {
    const normalized = normalizeCircuit(c),
      sim = simulateCircuit(normalized);
    if (!sim.dc) fail('Resolve DC bias before routing: ' + (sim.dcError || sim.error));
    const dc = sim.dc!,
      amps = branchCurrents(normalized, dc);
    for (const p of c.parts) {
      if ((p.type === 'S' || p.type === 'L') && Math.abs(amps[p.id]) > 0.1)
        fail(p.id + ' exceeds the 100 mA prototype DC limit.');
      if (['D', 'E', 'Q', 'M'].includes(p.type)) {
        const limit = p.type === 'E' ? 0.02 : p.type === 'M' ? 0.05 : 0.08;
        if (Math.abs(amps[p.id]) > limit)
          fail(
            p.id +
              ' exceeds the ' +
              limit * 1000 +
              ' mA prototype DC limit. Check its current-limiting path.',
          );
        if (p.type === 'E' && dc[p.n] - dc[p.p] > 4)
          fail(p.id + ' has excessive reverse LED bias.');
        if (
          p.type === 'M' &&
          (Math.abs(dc[p.base!] - dc[p.n]) > 8 || Math.abs(amps[p.id] * (dc[p.p] - dc[p.n])) > 0.1)
        )
          fail(p.id + ' exceeds the 8 V gate or 100 mW prototype MOSFET limit.');
        if (
          p.type === 'Q' &&
          (dc[p.n] - dc[p.base!] > 4 || Math.abs(amps[p.id] * (dc[p.p] - dc[p.n])) > 0.1)
        )
          fail(p.id + ' exceeds the reverse-bias or 100 mW transistor design limit.');
      }
    }
  }
  return [...nodes].sort((a, b) =>
    a === '0' ? -1 : b === '0' ? 1 : a.localeCompare(b, 'en', { numeric: true }),
  );
}
const footprints: Record<
  BoardPart['type'],
  { name: string; style: string; dx: number; px: number; py: number; body: XY; height: number }
> = {
  R: {
    name: 'Resistor_SMD:R_1206_3216Metric',
    style: 'SMD',
    dx: 1.6,
    px: 1.55,
    py: 1.75,
    body: [3.2, 1.6],
    height: 0.6,
  },
  C: {
    name: 'Capacitor_SMD:C_0805_2012Metric',
    style: 'SMD',
    dx: 0.95,
    px: 1.08,
    py: 1.36,
    body: [2, 1.25],
    height: 1.0,
  },
  L: {
    name: 'Inductor_SMD:L_1210_3225Metric',
    style: 'SMD',
    dx: 1.56,
    px: 1.5,
    py: 2.7,
    body: [3.2, 2.5],
    height: 2.1,
  },
  D: {
    name: 'Diode_SMD:D_SOD-123',
    style: 'SMD',
    dx: 1.65,
    px: 1.3,
    py: 1.15,
    body: [2.7, 1.55],
    height: 1.35,
  },
  E: {
    name: 'LED_SMD:LED_0805_2012Metric',
    style: 'SMD',
    dx: 1.0,
    px: 1.1,
    py: 1.45,
    body: [2.0, 1.25],
    height: 0.75,
  },
  M: {
    name: 'Package_TO_SOT_SMD:SOT-23',
    style: 'SMD',
    dx: 1.0,
    px: 1.45,
    py: 0.65,
    body: [1.3, 2.9],
    height: 1.12,
  },
  Q: {
    name: 'Package_TO_SOT_SMD:SOT-23',
    style: 'SMD',
    dx: 1.0,
    px: 1.45,
    py: 0.65,
    body: [1.3, 2.9],
    height: 1.12,
  },
  J: {
    name: 'Connector_PinHeader_2.54mm:PinHeader_1x02_P2.54mm_Vertical',
    style: 'THT',
    dx: 1.27,
    px: 1.75,
    py: 1.75,
    body: [5.08, 2.54],
    height: 8.54,
  },
};
type Entry = Pick<
  BoardPart,
  'type' | 'ref' | 'sim' | 'value' | 'nodes' | 'source' | 'mpn' | 'schematicXY' | 'schematicAngle'
>;
function localPad(type: BoardPart['type'], pin: number): XY {
  if (type === 'Q' || type === 'M')
    return pin === 1 ? [-1, 0.95] : pin === 2 ? [-1, -0.95] : [1, 0];
  return [(pin === 1 ? -1 : 1) * footprints[type].dx, 0];
}
function boardRules(input: CircuitRules = {}): BoardLayout['rules'] {
  const r = {
    track: input.track ?? 0.3,
    clearance: input.clearance ?? 0.25,
    viaDiameter: input.viaDiameter ?? 0.76,
    viaDrill: input.viaDrill ?? 0.35,
  };
  if (
    !Object.values(r).every(Number.isFinite) ||
    r.track < 0.2 ||
    r.track > 1 ||
    r.clearance < 0.15 ||
    r.clearance > 0.8 ||
    r.viaDrill < 0.25 ||
    r.viaDrill > 0.65 ||
    r.viaDiameter > 1.4 ||
    r.viaDiameter - r.viaDrill < 0.3 - 1e-9
  )
    fail(
      'Check trace (0.20–1 mm), gap (0.15–0.80 mm), via drill (0.25–0.65 mm) and annular ring (at least 0.15 mm).',
    );
  return r;
}
function rotateLocal(x: number, y: number, angle: Rotation): XY {
  if (angle === 90) return pt(-y, x);
  if (angle === 180) return pt(-x, -y);
  if (angle === 270) return pt(y, -x);
  return pt(x, y);
}
function polarMark(type: BoardPart['type']): XY[] {
  if (type === 'J')
    return [
      [-1.77, 1.73],
      [-1.27, 1.4],
      [-0.77, 1.73],
    ];
  if (type === 'D' || type === 'E')
    return [
      [-0.9, 1.18],
      [-0.3, 1.18],
    ];
  if (type === 'Q' || type === 'M')
    return [
      [-1.3, 1.74],
      [-0.74, 1.74],
    ];
  return [];
}
function mark(p: BoardPart): XY[] {
  return polarMark(p.type).map(([x, y]) => {
    const [dx, dy] = rotateLocal(x, y, p.rotation);
    return pt(p.x + dx, p.y + dy);
  });
}
function boardDimension(value: number | undefined, auto: number, axis: string) {
  const result = value === undefined ? Math.ceil(auto * 10) / 10 : value;
  if (!Number.isFinite(result) || result < 10 || result > 300)
    fail('Board ' + axis + ' must be between 10 and 300 mm.');
  return nfmt(result);
}
function design(c: CircuitInput, options: BoardOptions): BoardLayout {
  const rules = boardRules(c.board);
  options = { width: c.board?.width, height: c.board?.height, ...options };
  const nets = supported(c),
    parts: BoardPart[] = [],
    pads: BoardPad[] = [];
  const first = 7.3;
  let count = 0;
  const usedRefs = new Set(c.parts.filter((p) => p.type === 'J').map((p) => p.id));
  const nextHeader = () => {
    let ref = '';
    do {
      ref = 'J' + ++count;
    } while (usedRefs.has(ref));
    usedRefs.add(ref);
    return ref;
  };
  const entries: Entry[] = c.parts.map((p) => {
    const schematicXY: XY | undefined =
      Number.isFinite(p.sx) && Number.isFinite(p.sy) ? [p.sx!, p.sy!] : undefined;
    const displayAngle = [0, 90, 180, 270].includes(p.angle ?? -1)
      ? p.angle!
      : ['C', 'E', 'D', 'V'].includes(p.type)
        ? 90
        : 0;
    const schematicAngle =
      ((p.type === 'D' || p.type === 'E' ? 180 : 0) - displayAngle + 360) % 360;
    if (['V', 'S', 'J'].includes(p.type))
      return {
        type: 'J',
        ref: p.type === 'J' ? p.id : nextHeader(),
        sim: p.id,
        schematicXY,
        schematicAngle,
        value:
          p.type === 'V' ? 'EXTERNAL ' + p.id : p.type === 'S' ? 'SPST / ' + p.id : '2-pin I/O',
        nodes: [p.p, p.n],
        mpn: 'TSW-102-07-G-S',
        source:
          p.type === 'V'
            ? p.value + ' V DC / ' + (p.ac || 0) + ' V AC'
            : p.type === 'S'
              ? 'External SPST contacts'
              : 'Auxiliary connector',
      };
    const type = p.type as BoardPart['type'];
    const sourced = sourceFor(type, p.value);
    const value = ['D', 'E', 'Q', 'M'].includes(type)
      ? sourced!.mpn
      : type === 'L'
        ? (p.value * 1e6).toPrecision(4) + ' uH'
        : formatValue(p.value, type);
    const nodes =
      type === 'Q' || type === 'M'
        ? [p.base!, p.n, p.p]
        : type === 'D' || type === 'E'
          ? [p.n, p.p]
          : [p.p, p.n];
    return {
      type,
      ref: p.id,
      sim: p.id,
      schematicXY,
      schematicAngle,
      value,
      nodes,
      mpn: sourced?.mpn,
      source: sourced?.rating,
    };
  });
  const taken = new Set(entries.filter((p) => p.ref.length <= 6).map((p) => p.ref));
  for (const e of entries)
    if (e.ref.length > 6) {
      let i = 1;
      while (taken.has(e.type + i)) i++;
      e.ref = e.type + i;
      taken.add(e.ref);
    }
  entries.push({
    type: 'J',
    ref: nextHeader(),
    mpn: 'TSW-102-07-G-S',
    sim: 'OUT',
    value: 'OUTPUT / GND',
    nodes: [c.output, '0'],
  });
  for (const [i, entry] of entries.entries()) {
    const f = footprints[entry.type],
      override = options.placements?.[entry.ref] || {};
    const angle = override.rotation ?? 0;
    if (![0, 90, 180, 270].includes(angle))
      fail(entry.ref + ' orientation must be 0, 90, 180 or 270 degrees.');
    const rotation = angle as Rotation,
      swap = rotation === 90 || rotation === 270;
    const rawX = override.x ?? first + i * PITCH,
      rawY = override.y ?? 6.4;
    if (!Number.isFinite(rawX) || !Number.isFinite(rawY))
      fail('Enter numeric X and Y coordinates for ' + entry.ref + '.');
    const x = nfmt(rawX),
      y = nfmt(rawY),
      body: XY = swap ? [f.body[1], f.body[0]] : [...f.body];
    const part: BoardPart = {
      ...entry,
      x,
      y,
      rotation,
      footprint: f.name,
      mount: f.style,
      body,
      height: entry.type === 'C' && entry.mpn ? 1.35 : f.height,
      pads: [],
      label: pt(x, y - body[1] / 2 - 1.15),
    };
    parts.push(part);
    entry.nodes.forEach((net, j) => {
      const [dx, dy] = rotateLocal(...localPad(entry.type, j + 1), rotation);
      const pad: BoardPad = {
        ref: entry.ref,
        pin: j + 1,
        net,
        at: pt(x + dx, y + dy),
        size: swap ? [f.py, f.px] : [f.px, f.py],
        shape: entry.type === 'J' && j === 1 ? 'circle' : 'rect',
        thru: entry.type === 'J',
        drill: entry.type === 'J' ? 1 : 0,
      };
      pads.push(pad);
      part.pads.push(pad);
    });
  }
  const width = boardDimension(
    options.width,
    Math.max(
      first * 2 + (entries.length - 1) * PITCH,
      ...parts.map((p) => p.x + p.body[0] / 2 + 4),
    ),
    'width',
  );
  const firstBus = Math.max(12, ...parts.map((p) => p.y + p.body[1] / 2 + 3.1));
  const height = boardDimension(options.height, firstBus + (nets.length - 1) * 1.55 + 5, 'height');

  const holes = [
    [2.25, 2.25],
    [width - 2.25, 2.25],
    [2.25, height - 2.25],
    [width - 2.25, height - 2.25],
  ].map((a) => ({ at: pt(a[0], a[1]), diameter: 2.2 }));
  const courtyards: Copper[] = [];
  for (const p of parts) {
    const [w, h] = p.body;
    let lx = p.x - w / 2,
      rx = p.x + w / 2,
      ly = p.y - h / 2,
      uy = p.y + h / 2;
    for (const pad of p.pads) {
      lx = Math.min(lx, pad.at[0] - pad.size[0] / 2);
      rx = Math.max(rx, pad.at[0] + pad.size[0] / 2);
      ly = Math.min(ly, pad.at[1] - pad.size[1] / 2);
      uy = Math.max(uy, pad.at[1] + pad.size[1] / 2);
    }
    const court = object('body', p.ref, '', pt(lx, ly), pt(rx, uy), 0, '', '');
    if (Math.min(lx, ly, width - rx, height - uy) < 0.55)
      fail(p.ref + ' would cross the component-to-edge clearance.');
    for (const hole of holes)
      if (
        clearance(court, object('hole', '', '', hole.at, hole.at, hole.diameter / 2, '', '')) < 0.5
      )
        fail(p.ref + ' would overlap a mounting hole.');
    for (const other of courtyards)
      if (clearance(court, other) < 0.5)
        fail(p.ref + ' overlaps the courtyard of ' + other.name + '.');
    courtyards.push(court);
  }
  // Select safe locations for literal top-side reference marks, in board coordinates.
  const legends: Copper[] = [];
  for (const p of parts) {
    const half = ((p.ref.length * 4 - 1) * 0.18) / 2 + 0.12,
      dy = p.body[1] / 2 + 1.15;
    const candidates = [
      pt(p.x, p.y - dy),
      pt(p.x, p.y + dy),
      pt(p.x - p.body[0] / 2 - half - 0.6, p.y),
      pt(p.x + p.body[0] / 2 + half + 0.6, p.y),
    ];
    const found = candidates.find(([x, y]) => {
      const ink = object(
        'text',
        p.ref,
        '',
        pt(x - half, y - 0.49),
        pt(x + half, y + 0.49),
        0,
        '',
        '',
      );
      if (x - half < 0.35 || x + half > width - 0.35 || y - 0.49 < 0.35 || y + 0.49 > height - 0.35)
        return false;
      if ([...courtyards, ...legends].some((other) => clearance(ink, other) < 0.16)) return false;
      if (
        holes.some(
          (h) => clearance(ink, object('hole', '', '', h.at, h.at, h.diameter / 2, '', '')) < 0.16,
        )
      )
        return false;
      legends.push(ink);
      return true;
    });
    if (!found) fail('No clear silkscreen location for ' + p.ref + '. Increase spacing around it.');
    p.label = found;
  }
  const b: BoardLayout = {
    width,
    height,
    thickness: 1.6,
    parts,
    pads,
    vias: [],
    tracks: [],
    holes,
    nets,
    output: c.output,
    minClearance: 0,
    rules,
    routeMethod: 'bus',
  };
  try {
    if (firstBus + (nets.length - 1) * 1.55 > height - 2.6) throw Error('Compact outline');
    routeBoard(b, firstBus);
    verifyBoard(b);
  } catch {
    if (!mazeRoute(b))
      fail(
        'The two-layer router could not resolve all nets. Move the footprints apart, enlarge the outline or relax design rules.',
      );
    b.routeMethod = 'grid';
    verifyBoard(b);
  }
  if (c.traceEdits && Object.keys(c.traceEdits).length) {
    const edits = readTraceEdits(c.traceEdits);
    const unused = new Set(Object.keys(edits));
    b.tracks = b.tracks.flatMap((t) => {
      const id = trackKey(t);
      if (!edits[id]) return [t];
      unused.delete(id);
      return shapeTrack(t, edits[id]);
    });
    b.unappliedTraceEdits = [...unused];
    verifyBoard(b);
  }
  return b;
}
function mazeRoute(b: BoardLayout) {
  const f: ControllerBoard = {
    width: b.width,
    height: b.height,
    thickness: b.thickness,
    placementErrors: [],
    silkPaths: [],
    nets: b.nets,
    holes: b.holes.map((h) => ({ x: h.at[0], y: h.at[1], diameter: h.diameter })),
    vias: [],
    tracks: [],
    parts: b.parts.map((p) => ({
      ref: p.ref,
      x: p.x,
      y: p.y,
      w: p.body[0],
      h: p.body[1],
      value: p.value,
      mpn: p.mpn || '',
      footprint: p.footprint,
      rotation: p.rotation,
      pads: p.pads.map((q) => ({
        pin: q.pin,
        net: q.net,
        x: q.at[0],
        y: q.at[1],
        w: q.size[0],
        h: q.size[1],
        hole: q.drill,
        shape: q.shape === 'rect' ? 'R' : 'C',
      })),
    })),
  };
  const ordered = [...b.nets].sort(
    (a, z) => b.pads.filter((q) => q.net === z).length - b.pads.filter((q) => q.net === a).length,
  );
  for (const order of [ordered, [...ordered].reverse()]) {
    f.tracks = [];
    f.vias = [];
    if (order.every((n) => routeNet(f, n, b.rules))) {
      b.tracks = f.tracks.flatMap((t) =>
        t.points
          .slice(1)
          .map((q, i) => ({
            net: t.net,
            width: t.width,
            side: t.side,
            points: [t.points[i] as XY, q as XY] as [XY, XY],
          })),
      );
      b.vias = f.vias.map((v) => ({
        net: v.net,
        at: pt(v.x, v.y),
        diameter: v.diameter,
        drill: v.hole,
      }));
      return true;
    }
  }
  return false;
}
function routeBoard(b: BoardLayout, firstBus: number) {
  const { clearance: GAP, track: TRACK, viaDiameter: VIA, viaDrill: VIA_DRILL } = b.rules;
  // Fanout on F.Cu; one B.Cu bus per electrical node. Rotated components fan
  // their upper/lower pins sideways onto independent vertical escape channels.
  const occupied = b.pads.map((p) => atPad(p, 'F'));
  const drills = b.holes.map((h) => object('hole', '', '', h.at, h.at, h.diameter / 2, '', ''));
  const valid = (wire: Copper) =>
    Math.min(wire.x0, wire.y0, b.width - wire.x1, b.height - wire.y1) - wire.r >= GAP &&
    !drills.some((h) => clearance(wire, h) < GAP) &&
    !occupied.some((other) => wire.net !== other.net && clearance(wire, other) < GAP - 1e-6);
  for (const p of b.parts) {
    for (const pad of p.pads) {
      const busY = nfmt(firstBus + b.nets.indexOf(pad.net) * 1.55),
        [px, py] = pad.at;
      const vertical = p.rotation === 90 || p.rotation === 270,
        sign = pad.pin === 1 ? -1 : 1;
      const preferred = vertical ? sign * (p.body[0] / 2 + 1.0) : 0;
      const offsets = [
        preferred,
        0,
        ...[0.8, 1.25, 1.85, 2.5, 3.3, 4.1].flatMap((n) => [sign * n, -sign * n]),
        preferred + sign * 0.8,
        preferred - sign * 0.8,
      ];
      let accepted = false;
      for (const shift of new Set(offsets)) {
        const lane = nfmt(px + shift),
          elbow = pt(lane, py),
          end = pt(lane, busY);
        const legs: [XY, XY][] = [];
        if (Math.abs(lane - px) > 1e-6) legs.push([pad.at, elbow]);
        if (Math.abs(busY - py) > 1e-6) legs.push([elbow, end]);
        const shape = legs.map(([a, z]) => object('trace', '', pad.net, a, z, TRACK / 2, 'F', ''));
        shape.push(object('via', '', pad.net, end, end, VIA / 2, 'F', ''));
        if (!shape.every(valid)) continue;
        occupied.push(...shape);
        for (const points of legs) b.tracks.push({ side: 'F', net: pad.net, width: TRACK, points });
        if (!b.vias.some((v) => v.net === pad.net && v.at[0] === end[0] && v.at[1] === end[1]))
          b.vias.push({ net: pad.net, at: end, diameter: VIA, drill: VIA_DRILL });
        accepted = true;
        break;
      }
      if (!accepted)
        fail(
          'No clear escape channel for ' +
            p.ref +
            ' pin ' +
            pad.pin +
            '. Move it sideways or increase spacing.',
        );
    }
  }
  for (const net of b.nets) {
    const ends = b.vias
      .filter((v) => v.net === net)
      .map((v) => v.at)
      .sort((a, z) => a[0] - z[0]);
    if (ends.length > 1 && ends[0][0] !== ends[ends.length - 1][0])
      b.tracks.push({ side: 'B', net, width: TRACK, points: [ends[0], ends[ends.length - 1]] });
  }
}

// Geometric readback. Copper objects are centreline rectangles with rounded
// margins, so distance tests are exact for this orthogonal routing grammar.
function object(
  kind: string,
  name: string,
  net: string,
  at: XY,
  other: XY,
  r: number,
  side: string,
  id: string,
) {
  return {
    kind,
    name,
    net,
    side,
    id,
    x0: Math.min(at[0], other[0]),
    x1: Math.max(at[0], other[0]),
    y0: Math.min(at[1], other[1]),
    y1: Math.max(at[1], other[1]),
    r,
  };
}
function atPad(p: BoardPad, side: Side) {
  const [x, y] = p.at,
    [w, h] = p.size;
  return p.shape === 'rect'
    ? object(
        'pad',
        p.ref + '.' + p.pin,
        p.net,
        pt(x - w / 2, y - h / 2),
        pt(x + w / 2, y + h / 2),
        0,
        side,
        p.ref + '.' + p.pin,
      )
    : object('pad', p.ref + '.' + p.pin, p.net, p.at, p.at, w / 2, side, p.ref + '.' + p.pin);
}
type Copper = ReturnType<typeof object>;
function clearance(a: Copper, b: Copper) {
  const dx = Math.max(0, b.x0 - a.x1, a.x0 - b.x1),
    dy = Math.max(0, b.y0 - a.y1, a.y0 - b.y1);
  return Math.hypot(dx, dy) - a.r - b.r;
}
function verifyBoard(b: BoardLayout) {
  const GAP = b.rules.clearance;
  const copper: Copper[] = [];
  for (const side of ['F', 'B'] as const) {
    for (const p of b.pads) if (side === 'F' || p.thru) copper.push(atPad(p, side));
    b.vias.forEach((v, i) =>
      copper.push(object('via', 'via' + i, v.net, v.at, v.at, v.diameter / 2, side, 'via' + i)),
    );
    b.tracks.forEach((t, i) => {
      if (t.side === side)
        copper.push(
          object('trace', 'trace' + i, t.net, ...t.points, t.width / 2, side, 'trace' + i),
        );
    });
  }
  const group = copper.map((_, i) => i);
  const root = (i: number) => {
    while (group[i] !== i) {
      group[i] = group[group[i]];
      i = group[i];
    }
    return i;
  };
  const link = (i: number, j: number) => {
    group[root(i)] = root(j);
  };
  let minimum = Infinity;
  const holes = b.holes.map((h, i) =>
    object('hole', 'H' + i, '', h.at, h.at, h.diameter / 2, '', ''),
  );
  for (const [i, a] of copper.entries()) {
    if (Math.min(a.x0, a.y0, b.width - a.x1, b.height - a.y1) - a.r < GAP)
      fail('A routed copper feature violates the selected outline clearance.');
    if (holes.some((h) => clearance(a, h) < GAP))
      fail('Copper enters the mounting-hole clearance.');
    for (let j = i + 1; j < copper.length; j++) {
      const d = copper[j];
      if (a.side !== d.side) {
        if (a.id === d.id && a.kind !== 'trace') link(i, j);
        continue;
      }
      const gap = clearance(a, d);
      if (a.net === d.net) {
        if (gap < 1e-6) link(i, j);
      } else {
        minimum = Math.min(minimum, gap);
        if (gap < GAP - 1e-6) fail('Two unrelated nets violate the selected copper clearance.');
      }
    }
  }
  for (const net of b.nets) {
    const islands = new Set();
    copper.forEach((f, i) => {
      if (f.net === net) islands.add(root(i));
    });
    if (islands.size !== 1) fail('Disconnected copper on net ' + net + '.');
  }
  b.minClearance = nfmt(minimum);
}
export function circuitBoardInfo(circuit: CircuitInput, options: BoardOptions = {}): BoardInfo {
  try {
    const b = design(circuit, options);
    return {
      ok: true,
      reason: '',
      width: b.width,
      height: b.height,
      parts: b.parts.length,
      nets: b.nets.length,
      vias: b.vias.length,
      minClearance: b.minClearance,
      layout: b,
    };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : 'Board generation failed.' };
  }
}

function footprintBody(p: BoardPart, standalone: boolean, netIndex?: (net: string) => number) {
  const f = footprints[p.type],
    rotation = standalone ? 0 : p.rotation;
  const offset = rotateLocal(
    p.label[0] - p.x,
    p.label[1] - p.y,
    ((360 - p.rotation) % 360) as Rotation,
  );
  const label = standalone ? [0, 2.4] : [offset[0], -offset[1]],
    body = f.body;
  const o = [
    '    (descr ' + q('Land pattern for ' + p.footprint) + ')',
    '    (attr ' + (p.mount === 'SMD' ? 'smd' : 'through_hole') + ')',
    '    (fp_text reference ' +
      q(standalone ? 'REF**' : p.ref) +
      ' (at ' +
      sp(label) +
      ' ' +
      (standalone ? 0 : -rotation) +
      ') (layer "F.SilkS") (effects (font (size 0.80 0.80) (thickness 0.14))))',
    '    (fp_text value ' +
      q(standalone ? footprintId(p.type).split(':')[1] : p.value) +
      ' (at 0 -2.3) (layer "F.Fab") (effects (font (size 0.80 0.80) (thickness 0.14))))',
    '    (fp_rect (start ' +
      sp(body.map((v) => -v / 2)) +
      ') (end ' +
      sp(body.map((v) => v / 2)) +
      ') (stroke (width 0.10) (type solid)) (fill none) (layer "F.Fab"))',
  ];
  const tips = polarMark(p.type).map(([x, y]) => [x, -y]);
  for (let i = 1; i < tips.length; i++)
    o.push(
      '    (fp_line (start ' +
        sp(tips[i - 1]) +
        ') (end ' +
        sp(tips[i]) +
        ') (stroke (width 0.17) (type solid)) (layer "F.SilkS"))',
    );
  for (const pad of p.pads)
    o.push(
      '    (pad ' +
        q(pad.pin) +
        ' ' +
        (pad.thru ? 'thru_hole' : 'smd') +
        ' ' +
        pad.shape +
        ' (at ' +
        sp([localPad(p.type, pad.pin)[0], -localPad(p.type, pad.pin)[1]]) +
        ' ' +
        rotation +
        ') (size ' +
        sp([f.px, f.py]) +
        ') ' +
        (pad.thru ? '(drill ' + pad.drill + ') ' : '') +
        '(layers ' +
        (pad.thru ? '"*.Cu" "*.Mask"' : '"F.Cu" "F.Paste" "F.Mask"') +
        ') ' +
        (netIndex ? '(net ' + netIndex(pad.net) + ' ' + q(pad.net) + ')' : '') +
        ')',
    );
  return o.join('\n');
}
function kicad(b: BoardLayout) {
  const o = [
    '(kicad_pcb (version 20221018) (generator board_factory)',
    '  (general (thickness 1.6))',
    '  (paper "A4")',
    '  (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (34 "B.Paste" user) (35 "F.Paste" user) (36 "B.SilkS" user) (37 "F.SilkS" user) (38 "B.Mask" user) (39 "F.Mask" user) (44 "Edge.Cuts" user) (49 "F.Fab" user))',
    '  (setup (pad_to_mask_clearance 0.06))',
    '  (net 0 "")',
  ];
  const coord = ([x, y]: number[]) => sp([x, b.height - y]);
  const net = (n: string) => b.nets.indexOf(n) + 1;
  b.nets.forEach((n) => o.push('  (net ' + net(n) + ' ' + q(n) + ')'));
  for (const p of b.parts) {
    o.push(
      '  (footprint ' +
        q(footprintId(p.type)) +
        ' (layer "F.Cu") (at ' +
        coord([p.x, p.y]) +
        ' ' +
        p.rotation +
        ') (path "/' +
        symbolUuid(p.ref) +
        '")',
      footprintBody(p, false, net),
      '  )',
    );
  }
  for (const [i, h] of b.holes.entries())
    o.push(
      '  (footprint "BoardFactory:MountingHole" (layer "F.Cu") (at ' +
        coord(h.at) +
        ') (attr exclude_from_pos_files exclude_from_bom) (fp_text reference "H' +
        (i + 1) +
        '" (at 0 0) (layer "F.Fab") hide (effects (font (size 1 1) (thickness 0.15)))) (pad "" np_thru_hole circle (at 0 0) (size ' +
        h.diameter +
        ' ' +
        h.diameter +
        ') (drill ' +
        h.diameter +
        ') (layers "*.Cu" "*.Mask")))',
    );
  o.push(
    '  (gr_rect (start 0 0) (end ' +
      sp([b.width, b.height]) +
      ') (stroke (width 0.05) (type solid)) (fill none) (layer "Edge.Cuts"))',
  );
  for (const t of b.tracks)
    o.push(
      '  (segment (start ' +
        coord(t.points[0]) +
        ') (end ' +
        coord(t.points[1]) +
        ') (width ' +
        t.width +
        ') (layer "' +
        t.side +
        '.Cu") (net ' +
        net(t.net) +
        '))',
    );
  for (const v of b.vias)
    o.push(
      '  (via (at ' +
        coord(v.at) +
        ') (size ' +
        v.diameter +
        ') (drill ' +
        v.drill +
        ') (layers "F.Cu" "B.Cu") (net ' +
        net(v.net) +
        '))',
    );
  return o.join('\n') + '\n)\n';
}

const coords = ([x, y]: number[]) => 'X' + Math.round(x * 1e6) + 'Y' + Math.round(y * 1e6);
interface PlotPen {
  flash(shape: string, size: number[], at: XY): void;
  line(w: number, points: XY[]): void;
}
function gerber(title: string, plot: (pen: PlotPen) => void) {
  const defs = new Map<string, number>(),
    commands: string[] = [];
  const select = (shape: string, size: number[]) => {
    const def = shape + ',' + size.map(nfmt).join('X');
    if (!defs.has(def)) defs.set(def, 10 + defs.size);
    commands.push('D' + defs.get(def) + '*');
  };
  const pen: PlotPen = {
    flash(shape, size, at) {
      select(shape, size);
      commands.push(coords(at) + 'D03*');
    },
    line(w, points) {
      select('C', [w]);
      commands.push(...points.map((p, i) => coords(p) + (i ? 'D01*' : 'D02*')));
    },
  };
  plot(pen);
  return [
    'G04 Board Factory editable circuit / ' + title + '*',
    '%FSLAX46Y46*%',
    '%MOMM*%',
    ...Array.from(defs, ([def, id]) => '%ADD' + id + def + '*%'),
    '%LPD*%',
    'G01*',
    ...commands,
    'M02*',
    '',
  ].join('\n');
}
function copperFilms(b: BoardLayout, side: Side) {
  return gerber(side + ' copper', (p) => {
    for (const t of b.tracks) if (t.side === side) p.line(t.width, t.points);
    for (const pad of b.pads)
      if (side === 'F' || pad.thru)
        p.flash(
          pad.shape === 'rect' ? 'R' : 'C',
          pad.shape === 'rect' ? pad.size : [pad.size[0]],
          pad.at,
        );
    for (const v of b.vias) p.flash('C', [v.diameter], v.at);
  });
}
function padFilm(b: BoardLayout, side: Side, paste: boolean) {
  return gerber(side + (paste ? ' paste' : ' mask openings'), (p) => {
    for (const pad of b.pads) {
      if (paste ? pad.thru : side === 'B' && !pad.thru) continue;
      const d = paste ? 0 : 0.12;
      p.flash(
        pad.shape === 'rect' ? 'R' : 'C',
        (pad.shape === 'rect' ? pad.size : [pad.size[0]]).map((x) => x + d),
        pad.at,
      );
    }
    if (!paste) for (const h of b.holes) p.flash('C', [h.diameter + 0.12], h.at);
  });
}
const alphabet: Record<string, number[]> = {
  '0': [7, 5, 5, 5, 7],
  '1': [2, 6, 2, 2, 7],
  '2': [7, 1, 7, 4, 7],
  '3': [7, 1, 7, 1, 7],
  '4': [5, 5, 7, 1, 1],
  '5': [7, 4, 7, 1, 7],
  '6': [7, 4, 7, 5, 7],
  '7': [7, 1, 1, 1, 1],
  '8': [7, 5, 7, 5, 7],
  '9': [7, 5, 7, 1, 7],
  A: [2, 5, 7, 5, 5],
  B: [6, 5, 6, 5, 6],
  C: [7, 4, 4, 4, 7],
  D: [6, 5, 5, 5, 6],
  E: [7, 4, 6, 4, 7],
  F: [7, 4, 6, 4, 4],
  G: [7, 4, 5, 5, 7],
  H: [5, 5, 7, 5, 5],
  I: [7, 2, 2, 2, 7],
  J: [1, 1, 1, 5, 7],
  K: [5, 5, 6, 5, 5],
  L: [4, 4, 4, 4, 7],
  M: [5, 7, 7, 5, 5],
  N: [5, 7, 7, 7, 5],
  O: [7, 5, 5, 5, 7],
  P: [7, 5, 7, 4, 4],
  Q: [7, 5, 5, 7, 1],
  R: [6, 5, 6, 5, 5],
  S: [7, 4, 7, 1, 7],
  T: [7, 2, 2, 2, 2],
  U: [5, 5, 5, 5, 7],
  V: [5, 5, 5, 5, 2],
  W: [5, 5, 7, 7, 5],
  X: [5, 5, 2, 5, 5],
  Y: [5, 5, 2, 2, 2],
  Z: [7, 1, 2, 4, 7],
  _: [0, 0, 0, 0, 7],
};
function silk(b: BoardLayout) {
  return gerber('top silkscreen', (p) => {
    for (const part of b.parts) {
      const step = 0.18,
        text = part.ref;
      let x0 = part.label[0] - ((4 * text.length - 2) * step) / 2;
      for (const ch of text) {
        const rows = alphabet[ch] || alphabet._;
        for (let y = 0; y < 5; y++)
          for (let x = 0; x < 3; x++)
            if (rows[y] & (4 >> x))
              p.flash('C', [0.2], [x0 + x * step, part.label[1] + 2 * step - y * step]);
        x0 += 4 * step;
      }
      const index = mark(part);
      if (index.length) p.line(0.17, index);
    }
  });
}
function drill(b: BoardLayout, plated: boolean) {
  const tools = new Map<number, XY[]>();
  const add = (diam: number, at: XY) => {
    if (!tools.has(diam)) tools.set(diam, []);
    tools.get(diam)!.push(at);
  };
  if (plated) {
    for (const p of b.pads) if (p.thru) add(p.drill, p.at);
    for (const v of b.vias) add(v.drill, v.at);
  } else for (const h of b.holes) add(h.diameter, h.at);
  const entries = [...tools];
  return [
    'M48',
    '; Board Factory ' + (plated ? 'PLATED' : 'NON-PLATED') + ' / metric explicit decimal',
    'METRIC,TZ',
    ...entries.map(([d], i) => 'T' + (i + 1) + 'C' + d.toFixed(3)),
    'G90',
    '%',
    'G05',
    ...entries.flatMap(([, points], i) => [
      'T' + (i + 1),
      ...points.map(([x, y]) => 'X' + x.toFixed(4) + 'Y' + y.toFixed(4)),
    ]),
    'M30',
    '',
  ].join('\n');
}
const entities: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
};
const xesc = (s: unknown) => String(s).replace(/[&<>"']/g, (ch) => entities[ch]);
function connectionDrawing(b: BoardLayout) {
  const width = 810,
    row = 82,
    height = 70 + b.parts.length * row;
  const xml = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' +
      width +
      ' ' +
      height +
      '"><title>Physical schematic and named connections</title><rect width="100%" height="100%" fill="white"/><g font-family="sans-serif" fill="#173e33"><text x="24" y="34" font-size="22">Assembly schematic</text>',
  ];
  for (const [i, p] of b.parts.entries()) {
    const y = 78 + i * row;
    const names =
      p.type === 'M'
        ? ['1 G', '2 S', '3 D']
        : p.type === 'Q'
          ? ['1 B', '2 E', '3 C']
          : p.type === 'E' || p.type === 'D'
            ? ['1 K', '2 A']
            : ['1', '2'];
    xml.push(
      '<g transform="translate(0 ' +
        y +
        ')"><text x="24" font-size="16">' +
        xesc(p.ref) +
        '</text><text x="24" y="18" font-size="13">' +
        xesc(p.value) +
        '</text><g fill="none" stroke="#225a48" stroke-width="2">',
    );
    if (p.type === 'Q' || p.type === 'M') {
      if (p.type === 'M')
        xml.push(
          '<path d="M228 0h112m0-12v24m8-27v8m0 4v6m0 4v8m0-26h40v-11h29m-69 33h40v11h29"/><circle cx="228" cy="0" r="3"/><circle cx="417" cy="24" r="3"/><circle cx="417" cy="-24" r="3"/></g>',
        );
      else
        xml.push(
          '<path d="M228 0h122m0 -13v26m0 -7 38 18h29m-67-30 38-18h29m-42 40 13 8-6-12"/><circle cx="228" cy="0" r="3"/><circle cx="417" cy="24" r="3"/><circle cx="417" cy="-24" r="3"/></g>',
        );
      xml.push(
        '<text x="224" y="-7">' +
          xesc(names[0] + ' · ' + gname(p.nodes[0])) +
          '</text><text x="425" y="28">' +
          xesc(names[1] + ' · ' + gname(p.nodes[1])) +
          '</text><text x="425" y="-20">' +
          xesc(names[2] + ' · ' + gname(p.nodes[2])) +
          '</text>',
      );
    } else {
      xml.push('<path d="M228 0h96m68 0h72"/><circle cx="228" r="3"/><circle cx="464" r="3"/>');
      if (p.type === 'R') xml.push('<path d="M324 0h12v-7h44v14h-44v-7m44 0h12"/>');
      else if (p.type === 'C') xml.push('<path d="M324 0h30m0-12v24m8-24v24m0-12h30"/>');
      else if (p.type === 'L')
        xml.push(
          '<path d="M324 0h5c0-13 14-13 14 0 0-13 14-13 14 0 0-13 14-13 14 0 0-13 14-13 14 0h7"/>',
        );
      else if (p.type === 'D' || p.type === 'E') {
        xml.push('<path d="M324 0h21m0-11v22m0-11 23-11v22l-23-11m23 0h24"/>');
        if (p.type === 'E') xml.push('<path d="m351-12 -8-11m0 5v-5h5m12 8-8-11m0 5v-5h5"/>');
      } else
        xml.push(
          '<path d="M324 0h15m39 0h14"/><circle cx="344" r="5"/><circle cx="373" r="5"/><rect x="334" y="-12" width="49" height="24"/>',
        );
      xml.push(
        '</g><text x="224" y="-10">' +
          xesc(names[0] + ' · ' + gname(p.nodes[0])) +
          '</text><text x="464" y="-10">' +
          xesc(names[1] + ' · ' + gname(p.nodes[1])) +
          '</text>',
      );
    }
    xml.push('</g>');
  }
  return xml.join('\n') + '</g></svg>\n';
}
function physicalNetlist(b: BoardLayout) {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<export version="D"><design><source>Board Factory circuit</source><tool>Board Factory</tool></design><components>',
    ...b.parts.map(
      (p) =>
        '<comp ref="' +
        xesc(p.ref) +
        '"><value>' +
        xesc(p.value) +
        '</value><footprint>' +
        xesc(p.footprint) +
        '</footprint></comp>',
    ),
    '</components><nets>',
    ...b.nets.map(
      (n, i) =>
        '<net code="' +
        (i + 1) +
        '" name="' +
        xesc(n) +
        '">' +
        b.pads
          .filter((p) => p.net === n)
          .map((p) => '<node ref="' + xesc(p.ref) + '" pin="' + p.pin + '"/>')
          .join('') +
        '</net>',
    ),
    '</nets></export>',
    '',
  ].join('\n');
}
const csv = (header: string[], rows: unknown[][]) =>
  [header, ...rows]
    .map((row) => row.map((s) => '"' + String(s).replace(/"/g, '""') + '"').join(','))
    .join('\r\n') + '\r\n';
function notes(b: BoardLayout) {
  return `Board Factory – small-signal circuit P0
Board: ${b.width} × ${b.height} mm, two copper layers, nominal FR-4 thickness 1.6 mm.
The PCB, Gerbers and drill files all describe the same current netlist. All manufacturing coordinates are in millimetres from the board's bottom left. KiCad display Y increases downwards.
Connectivity check: all ${b.nets.length} physical nets form one connected island each across both layers. Minimum measured clearance between different nets: ${b.minClearance} mm. Track width ${b.rules.track} mm, vias ${b.rules.viaDiameter} / ${b.rules.viaDrill} mm. Copper-to-NPTH and copper-to-outline checked at ${b.rules.clearance} mm.
Routing method: ${b.routeMethod === 'bus' ? 'front fanouts and back-side net buses' : 'obstacle-aware two-layer grid routing'}. Solder-mask openings expand 0.06 mm around component pads. Vias are tented. Paste is plotted for SMD pads only.
Use the external-source headers in the BOM with a suitable isolated low-voltage current-limited laboratory supply or signal generator. Pin 1 follows the first net in the BOM (square pad). The output header is a measurement port. Operating input combines DC and AC amplitude. Support is limited to two grounded sources and a summed source envelope of 12 V; the board is a small-signal prototype.
Populate 1206 resistors with rated power ≥0.25 W and 0805 non-polar ceramic capacitors rated ≥25 V. NPN pads follow B, E, C. MOSFET pads follow G, S, D. The MOSFET model omits charge, capacitances, temperature effects and avalanche. A short silk bar identifies the pin-1 side of polarized surface-mount devices. Diode/LED pad 1 is K, pad 2 is A. Switches use external contact headers. Inspect semiconductor power and current margins, source impedance and transient faults. For passives without an assigned procurement number, match the value, footprint and electrical ratings to the chosen part; separately verify inductor DCR, saturation, RMS and self-resonant frequency. Maximum calculated dissipation was bounded at 0.125 W per resistor. Ideal sources and SPICE sweep amplitudes are external test conditions.
The 2.54 mm connector pads accept standard 1×2 straight headers; the square pad is pin 1. Position-file rotations are counterclockwise from the embedded, horizontal pin-1-left pattern. PCB footprints are embedded and editable. Open network.kicad_sch and network.kicad_pcb together. Their symbol identifiers, footprint assignments and pin/net mappings are linked. The included BoardFactoryPassive.pretty library resolves their land patterns.
Include fab/ when requesting a bare-board quote. PTH.drl contains plated component and via holes; NPTH.drl contains four unplated mounting holes. All Gerbers are positive image/metric; mask files describe openings.
Review Gerbers and PCB in CAD, check against your fabricator's design rules, and measure the first physical build before repeated production. No high-frequency impedance, thermal, EMC or product certification is inferred.
Reference documentation:
Vishay E24 resistors: https://www.vishay.com/docs/20035/dcrcwe3.pdf
2N7002,215: https://assets.nexperia.com/documents/data-sheet/2N7002.pdf
MMBT3904LT1G: https://www.onsemi.com/pdf/datasheet/mmbt3904lt1-d.pdf
APT2012SURCK: https://www.kingbrightusa.com/images/catalog/SPEC/APT2012SURCK.pdf
1N4148W-7-F: https://www.diodes.com/datasheet/download/1N4148W.pdf
KiCad board format: https://dev-docs.kicad.org/en/file-formats/sexpr-pcb/
`;
}
export function circuitBoardFiles(circuit: CircuitInput, options: BoardOptions = {}): FileMap {
  const b = design(circuit, options),
    root = 'circuit-pcb/',
    fab = root + 'fab/';
  const files = {
    [root + 'network.kicad_pcb']: kicad(b),
    [root + 'network.kicad_sch']: nativeSchematic(b),
    ...libraryFiles(b, footprintBody),
    [root + 'BOM.csv']: csv(
      [
        'Reference',
        'Simulation ID',
        'Value / port',
        'Mount',
        'Footprint family',
        'Pin 1 net',
        'Pin 2 net',
        'Pin 3 net',
        'MPN',
        'Selection',
      ],
      b.parts.map((p) => [
        p.ref,
        p.sim,
        p.value,
        p.mount,
        p.footprint,
        p.nodes[0],
        p.nodes[1],
        p.nodes[2] || '',
        p.mpn || 'Select for prototype',
        p.source ||
          (p.type === 'R'
            ? '1206, >= 0.25 W'
            : p.type === 'C'
              ? '0805 non-polar MLCC, >= 25 V'
              : 'Check rated part and land pattern'),
      ]),
    ),
    [root + 'positions.csv']: csv(
      ['Ref', 'X_mm', 'Y_mm', 'Side', 'Rotation_deg'],
      b.parts.map((p) => [p.ref, p.x, p.y, 'Top', p.rotation]),
    ),
    [root + 'physical-netlist.xml']: physicalNetlist(b),
    [root + 'schematic.svg']: connectionDrawing(b),
    [root + 'layout.json']: JSON.stringify(b, null, 2),
    [root + 'README.txt']: notes(b),
    [fab + 'F_Cu.gtl']: copperFilms(b, 'F'),
    [fab + 'B_Cu.gbl']: copperFilms(b, 'B'),
    [fab + 'F_Mask.gts']: padFilm(b, 'F', false),
    [fab + 'B_Mask.gbs']: padFilm(b, 'B', false),
    [fab + 'F_Paste.gtp']: padFilm(b, 'F', true),
    [fab + 'F_Silk.gto']: silk(b),
    [fab + 'Edge_Cuts.gko']: gerber('profile', (p) =>
      p.line(0.05, [
        [0, 0],
        [b.width, 0],
        [b.width, b.height],
        [0, b.height],
        [0, 0],
      ]),
    ),
    [fab + 'PTH.drl']: drill(b, true),
    [fab + 'NPTH.drl']: drill(b, false),
  };
  return files;
}
