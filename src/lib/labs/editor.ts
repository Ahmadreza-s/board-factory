import { normalizeCircuit, type Circuit, type CircuitPart, type PartType } from './circuit-lab';
import { defaults } from './devices';
export type PinKey = 'p' | 'n' | 'base';
export type Terminal = { ref: string; key: PinKey };
export type GraphPoint = { x: number; y: number };
export const pinKeys = (p: CircuitPart): PinKey[] =>
  p.type === 'Q' || p.type === 'M' ? ['p', 'base', 'n'] : ['p', 'n'];
export const pinName = (p: CircuitPart, k: PinKey) =>
  p.type === 'M'
    ? { p: 'Drain', base: 'Gate', n: 'Source' }[k]
    : p.type === 'Q'
      ? { p: 'Collector', base: 'Base', n: 'Emitter' }[k]
      : ['D', 'E'].includes(p.type)
        ? k === 'p'
          ? 'Anode'
          : 'Cathode'
        : p.type === 'V'
          ? k === 'p'
            ? 'Positive'
            : 'Return'
          : k === 'p'
            ? 'Pin 1'
            : 'Pin 2';
export function position(p: CircuitPart, i: number): GraphPoint {
  if (Number.isFinite(p.sx) && Number.isFinite(p.sy)) return { x: p.sx!, y: p.sy! };
  if (i === 0 && p.type === 'V') return { x: 126, y: 172 };
  if (i === 1) return { x: 345, y: 97 };
  if (i === 2) return { x: 558, y: 172 };
  if (i === 3) return { x: 345, y: 251 };
  return { x: 100 + ((i - 4) % 4) * 170, y: 360 + Math.floor((i - 4) / 4) * 120 };
}
export const symbolAngle = (p: CircuitPart) =>
  p.angle ?? (['V', 'C', 'E', 'D'].includes(p.type) ? 90 : 0);
export function pinPosition(p: CircuitPart, k: PinKey, i: number): GraphPoint {
  const center = position(p, i),
    angle = (symbolAngle(p) * Math.PI) / 180;
  const [x, y] =
    p.type === 'Q' || p.type === 'M'
      ? k === 'base'
        ? [-44, 0]
        : k === 'p'
          ? [32, -27]
          : [32, 27]
      : k === 'p'
        ? [-44, 0]
        : [44, 0];
  return {
    x: center.x + Math.round(x * Math.cos(angle) - y * Math.sin(angle)),
    y: center.y + Math.round(x * Math.sin(angle) + y * Math.cos(angle)),
  };
}
export const allNets = (c: Circuit) =>
  [...new Set(c.parts.flatMap((p) => pinKeys(p).map((k) => String(p[k]))))].sort();
function freeNode(c: Circuit, stem = 'n') {
  const used = new Set(allNets(c));
  let i = 1;
  while (used.has(stem + i)) i++;
  return stem + i;
}
export function addDevice(c: Circuit, type: PartType, value = defaults[type]): Circuit {
  if (c.parts.length >= 24) throw Error('The schematic is limited to 24 devices.');
  let n = 1;
  while (c.parts.some((p) => p.id === type + n)) n++;
  const id = type + n;
  const terminals = allNets(c),
    unused = (suffix: string) => {
      let t = (id + suffix).toLowerCase();
      while (terminals.includes(t)) t += '_';
      terminals.push(t);
      return t;
    };
  const part: CircuitPart = {
    id,
    type,
    value,
    p: unused('a'),
    n: type === 'V' ? '0' : unused('b'),
    ...(type === 'Q' || type === 'M' ? { base: unused('c') } : {}),
    ...(type === 'V' ? { ac: 1, phase: 0 } : {}),
  };
  return { ...c, parts: [...c.parts, part] };
}
export function connectPins(c: Circuit, a: Terminal, b: Terminal): Circuit {
  const one = c.parts.find((p) => p.id === a.ref),
    two = c.parts.find((p) => p.id === b.ref);
  if (!one || !two) throw Error('Select two valid pins.');
  if (a.ref === b.ref) throw Error('Use pins on two different components.');
  const from = one[a.key]!,
    to = two[b.key]!;
  if (from === to) return c;
  const keep = [from, to].includes('0') ? '0' : from,
    drop = keep === from ? to : from;
  const result = {
    ...c,
    output: c.output === drop ? keep : c.output,
    parts: c.parts.map((p) => {
      const next = { ...p };
      for (const k of pinKeys(p)) if (p[k] === drop) next[k] = keep;
      return next;
    }),
  };
  if (result.parts.some((p) => new Set(pinKeys(p).map((k) => p[k])).size !== pinKeys(p).length))
    throw Error('This join would short two pins on the same component.');
  return result;
}
export function detachPin(c: Circuit, t: Terminal): Circuit {
  return { ...c, parts: c.parts.map((p) => (p.id === t.ref ? { ...p, [t.key]: freeNode(c) } : p)) };
}
export function circuitPreset(which: string): Circuit {
  if (which === 'lowpass') return normalizeCircuit();
  const supply: CircuitPart = {
    type: 'V',
    id: 'V1',
    p: 'vin',
    n: '0',
    value: 3.3,
    ac: 0.1,
    phase: 0,
  };
  const R = (id: string, p: string, n: string, value: number): CircuitPart => ({
    type: 'R',
    id,
    p,
    n,
    value,
  });
  if (which === 'indicator')
    return normalizeCircuit({
      parts: [
        supply,
        R('R1', 'vin', 'anode', 1000),
        { id: 'E1', type: 'E', p: 'anode', n: 'gate', value: 1 },
        { id: 'S1', type: 'S', p: 'gate', n: '0', value: 1 },
      ],
      output: 'anode',
    });
  if (which === 'mosfet')
    return normalizeCircuit({
      parts: [
        supply,
        R('R1', 'vin', 'drain', 1000),
        R('R2', 'vin', 'gate', 10000),
        R('R3', 'gate', '0', 47000),
        { id: 'M1', type: 'M', p: 'drain', base: 'gate', n: '0', value: 1.7 },
      ],
      output: 'drain',
    });
  if (which === 'transistor')
    return normalizeCircuit({
      parts: [
        supply,
        R('R1', 'vin', 'out', 2200),
        R('R2', 'vin', 'base', 100000),
        { id: 'Q1', type: 'Q', p: 'out', base: 'base', n: '0', value: 100 },
      ],
      output: 'out',
    });
  return normalizeCircuit({
    parts: [
      supply,
      R('R1', 'vin', 'damp', 220),
      { type: 'L', id: 'L1', p: 'damp', n: 'out', value: 100e-6 },
      { type: 'C', id: 'C1', p: 'out', n: '0', value: 100e-9 },
    ],
    output: 'out',
  });
}
