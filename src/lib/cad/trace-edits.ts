import type { BoardTrack, XY } from './circuit-pcb';

export interface TraceEdit {
  width: number;
  offset: number;
}
export type TraceEdits = Record<string, TraceEdit>;
export function trackKey(t: BoardTrack) {
  return [t.side, t.net, ...t.points.flat().map((n) => Number(n.toFixed(5)))].join('|');
}
export function readTraceEdits(input: unknown): TraceEdits {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const entries = Object.entries(input);
  if (entries.length > 1024) throw Error('A board can store at most 1,024 manual trace changes.');
  return Object.fromEntries(
    entries.map(([key, val]) => {
      if (
        !/^[FB]\|[\w-]{1,16}(?:\|-?\d+(?:\.\d+)?){4}$/i.test(key) ||
        !val ||
        typeof val !== 'object' ||
        !Number.isFinite(val.width) ||
        val.width < 0.2 ||
        val.width > 1 ||
        !Number.isFinite(val.offset) ||
        Math.abs(val.offset) > 15
      )
        throw Error(
          'A manual trace change contains an invalid width, offset or segment reference.',
        );
      return [key, { width: val.width, offset: val.offset }];
    }),
  );
}
export function shapeTrack(track: BoardTrack, edit: TraceEdit): BoardTrack[] {
  const [a, z] = track.points,
    vertical = a[0] === z[0],
    horizontal = a[1] === z[1];
  if (!edit.offset) return [{ ...track, width: edit.width }];
  if (!vertical && !horizontal)
    throw Error(
      'Jog offsets apply to orthogonal traces. The width of a diagonal trace can be edited.',
    );
  const length = Math.abs(vertical ? z[1] - a[1] : z[0] - a[0]),
    inset = Math.min(2, length / 3);
  if (inset < 0.18) throw Error('Select a longer segment to add a jog.');
  const sign = Math.sign(vertical ? z[1] - a[1] : z[0] - a[0]),
    pts: XY[] = [a];
  const local = (along: number, offset: number): XY => [
    Number((a[0] + (vertical ? offset : sign * along)).toFixed(5)),
    Number((a[1] + (vertical ? sign * along : offset)).toFixed(5)),
  ];
  pts.push(
    local(inset, 0),
    local(inset, edit.offset),
    local(length - inset, edit.offset),
    local(length - inset, 0),
    z,
  );
  return pts.slice(1).map((point, i) => ({ ...track, width: edit.width, points: [pts[i], point] }));
}
