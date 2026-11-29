import type {
  ControllerBoard,
  Pad,
  Part,
  PlacementOverrides,
  Point,
  Preflight,
  Side,
} from './types';

const gap = 0.25,
  eps = 1e-6;
const round = (n: number) => Math.round(n * 1e5) / 1e5;
type Shape = { box: boolean; a: Point; b: Point; r: number; net: string; side: Side; id: string };
const rect = (x: number, y: number, w: number, h: number): Shape => ({
  box: true,
  a: [x - w / 2, y - h / 2],
  b: [x + w / 2, y + h / 2],
  r: 0,
  net: '',
  side: 'F',
  id: '',
});
const line = (a: Point, b: Point, r: number): Shape => ({
  box: false,
  a,
  b,
  r,
  net: '',
  side: 'F',
  id: '',
});
const disk = (x: number, y: number, r: number) => line([x, y], [x, y], r);
const edges = (s: Shape): Array<[Point, Point]> => {
  if (!s.box) return [[s.a, s.b]];
  const a = s.a,
    b = s.b,
    c = [b[0], a[1]],
    d = [a[0], b[1]];
  return [
    [a, c],
    [c, b],
    [b, d],
    [d, a],
  ];
};
const clamp = (v: number, a: number, b: number) => Math.min(Math.max(v, a), b);
function pointSeg(p: Point, a: Point, b: Point) {
  const x = b[0] - a[0],
    y = b[1] - a[1],
    k = x * x + y * y;
  const t = k ? clamp(((p[0] - a[0]) * x + (p[1] - a[1]) * y) / k, 0, 1) : 0;
  return Math.hypot(p[0] - a[0] - t * x, p[1] - a[1] - t * y);
}
const cross = (a: Point, b: Point, c: Point) =>
  (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
function segGap(a: Point, b: Point, c: Point, d: Point) {
  const ab = cross(a, b, c) * cross(a, b, d),
    cd = cross(c, d, a) * cross(c, d, b);
  if (ab < 0 && cd < 0) return 0;
  return Math.min(pointSeg(a, c, d), pointSeg(b, c, d), pointSeg(c, a, b), pointSeg(d, a, b));
}
function ptRect(p: Point, s: Shape) {
  return Math.hypot(
    Math.max(0, s.a[0] - p[0], p[0] - s.b[0]),
    Math.max(0, s.a[1] - p[1], p[1] - s.b[1]),
  );
}
function shapeGap(a: Shape, b: Shape) {
  if (a.box && b.box)
    return Math.hypot(
      Math.max(0, b.a[0] - a.b[0], a.a[0] - b.b[0]),
      Math.max(0, b.a[1] - a.b[1], a.a[1] - b.b[1]),
    );
  const radii = a.r + b.r;
  if (
    (a.box && (ptRect(b.a, a) === 0 || ptRect(b.b, a) === 0)) ||
    (b.box && (ptRect(a.a, b) === 0 || ptRect(a.b, b) === 0))
  )
    return -radii;
  let result = Infinity;
  for (const [a0, a1] of edges(a))
    for (const [b0, b1] of edges(b)) result = Math.min(result, segGap(a0, a1, b0, b1));
  return result - radii;
}
function bounds(s: Shape) {
  return [
    Math.min(s.a[0], s.b[0]) - s.r,
    Math.min(s.a[1], s.b[1]) - s.r,
    Math.max(s.a[0], s.b[0]) + s.r,
    Math.max(s.a[1], s.b[1]) + s.r,
  ];
}
function padShape(p: Pad, ref: string, side: Side): Shape {
  const s = p.shape === 'R' ? rect(p.x, p.y, p.w, p.h) : disk(p.x, p.y, p.w / 2);
  const id = ref + '.' + p.pin;
  return { ...s, side, net: p.net || 'NC:' + id, id };
}
function copper(b: ControllerBoard) {
  const out: Shape[] = [];
  for (const side of ['F', 'B'] as const) {
    for (const p of b.parts)
      for (const q of p.pads) if (side === 'F' || q.hole) out.push(padShape(q, p.ref, side));
    b.vias.forEach((v, i) =>
      out.push({ ...disk(v.x, v.y, v.diameter / 2), net: v.net, id: 'via' + i, side }),
    );
    for (const t of b.tracks)
      if (t.side === side)
        for (let i = 1; i < t.points.length; i++)
          out.push({ ...line(t.points[i - 1], t.points[i], t.width / 2), net: t.net, side });
  }
  return out;
}
function bodyErrors(b: ControllerBoard) {
  const errors: string[] = [];
  const shapes = b.parts.map((p) => rect(p.x, p.y, p.w, p.h));
  for (const [i, s] of shapes.entries()) {
    const p = b.parts[i],
      a = bounds(s);
    if (a[0] < 0.35 || a[1] < 0.35 || a[2] > b.width - 0.35 || a[3] > b.height - 0.35)
      errors.push(p.ref + ' body exceeds the 0.35 mm edge allowance.');
    for (const h of b.holes)
      if (shapeGap(s, disk(h.x, h.y, h.diameter / 2)) < 0.35)
        errors.push(p.ref + ' interferes with a mounting hole.');
    for (let j = 0; j < i; j++)
      if (shapeGap(s, shapes[j]) < 0.2 - eps)
        errors.push(
          p.ref +
            ' and ' +
            b.parts[j].ref +
            ' bodies overlap or have less than 0.20 mm separation.',
        );
  }
  return errors;
}

export function checkControllerLayout(b: ControllerBoard): Preflight {
  const errors = new Set([...b.placementErrors, ...bodyErrors(b)]),
    features = copper(b),
    groups = features.map((_, i) => i);
  const root = (i: number) => {
    while (groups[i] !== i) {
      groups[i] = groups[groups[i]];
      i = groups[i];
    }
    return i;
  };
  const join = (i: number, j: number) => {
    groups[root(i)] = root(j);
  };
  let minClearance = Infinity;
  for (const [i, a] of features.entries()) {
    const [x0, y0, x1, y1] = bounds(a);
    if (Math.min(x0, y0, b.width - x1, b.height - y1) < gap - eps)
      errors.add(a.net + ' is inside the PCB edge clearance.');
    if (b.holes.some((h) => shapeGap(a, disk(h.x, h.y, h.diameter / 2)) < gap - eps))
      errors.add(a.net + ' is inside a mounting-hole clearance.');
    for (let j = 0; j < i; j++) {
      const d = features[j];
      if (d.side !== a.side) {
        if (a.id && a.id === d.id) join(i, j);
        continue;
      }
      const distance = shapeGap(a, d);
      if (d.net === a.net) {
        if (distance <= eps) join(i, j);
      } else {
        minClearance = Math.min(minClearance, distance);
        if (distance < gap - eps)
          errors.add(
            [a.net, d.net].sort().join(' / ') + ' violate the 0.25 mm ' + a.side + '.Cu clearance.',
          );
      }
    }
  }
  for (const net of b.nets) {
    const islands = new Set(features.flatMap((f, i) => (f.net === net ? [root(i)] : [])));
    if (islands.size !== 1)
      errors.add(net + ' has ' + islands.size + ' disconnected copper islands.');
  }
  return {
    ok: errors.size === 0,
    errors: [...errors],
    minClearance: round(Number.isFinite(minClearance) ? minClearance : 0),
  };
}

function rotate(x: number, y: number, angle: number): Point {
  switch (((angle % 360) + 360) % 360) {
    case 90:
      return [-y, x];
    case 180:
      return [-x, -y];
    case 270:
      return [y, -x];
    default:
      return [x, y];
  }
}
function transform(p: Point, old: Part, now: Part) {
  const v = rotate(p[0] - old.x, p[1] - old.y, now.rotation - old.rotation);
  return [round(now.x + v[0]), round(now.y + v[1])];
}

/** Keep every untouched pad fixed. Elastically adjust nearby traces, sharing the
 * same mapping at branches and plated vias. For larger edits, route independent
 * nets on both copper layers and verify the result geometrically before CAM. */
export function applyPlacement(b: ControllerBoard, input: PlacementOverrides) {
  if (!Object.keys(input).length) return;
  const old = structuredClone(b.parts);
  for (const [ref, pose] of Object.entries(input)) {
    const p = b.parts.find((q) => q.ref === ref),
      prior = old.find((q) => q.ref === ref);
    if (!p || !prior) {
      b.placementErrors.push('Unknown designator ' + ref + '.');
      continue;
    }
    if (!pose || typeof pose !== 'object') {
      b.placementErrors.push('Invalid placement for ' + ref + '.');
      continue;
    }
    const { x = p.x, y = p.y, rotation = p.rotation } = pose;
    if (
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      !Number.isFinite(rotation) ||
      rotation % 90 !== 0
    ) {
      b.placementErrors.push(
        ref + ' needs finite millimetre coordinates and a rotation divisible by 90°.',
      );
      continue;
    }
    p.x = x;
    p.y = y;
    p.rotation = ((rotation % 360) + 360) % 360;
    const swap = (p.rotation - prior.rotation) % 180 !== 0;
    if (swap) [p.w, p.h] = [p.h, p.w];
    for (const q of p.pads) {
      [q.x, q.y] = transform([q.x, q.y], prior, p);
      if (swap) [q.w, q.h] = [q.h, q.w];
    }
  }
  const moved = old.map(
    (p, i) => p.x !== b.parts[i].x || p.y !== b.parts[i].y || p.rotation !== b.parts[i].rotation,
  );
  if (!moved.some(Boolean)) return;
  // Nearest pad anchors govern a smooth displacement field. Exact vertices at
  // terminals, shared branches and vias remain coincident after deformation.
  const warp = (pt: Point): Point => {
    let w = 0,
      dx = 0,
      dy = 0;
    for (const [i, p] of old.entries()) {
      const d = Math.min(...p.pads.map((q) => Math.hypot(q.x - pt[0], q.y - pt[1])));
      if (d < eps) return transform(pt, p, b.parts[i]);
      if (d >= 8) continue;
      const weight = (1 - d / 8) ** 2 / (d * d);
      w += weight;
      if (moved[i]) {
        const q = transform(pt, p, b.parts[i]);
        dx += weight * (q[0] - pt[0]);
        dy += weight * (q[1] - pt[1]);
      }
    }
    return [round(pt[0] + dx / (w + 0.015)), round(pt[1] + dy / (w + 0.015))];
  };
  for (const t of b.tracks) t.points = t.points.map(warp);
  for (const v of b.vias) [v.x, v.y] = warp([v.x, v.y]);
  if (b.placementErrors.length || bodyErrors(b).length || checkControllerLayout(b).ok) return;
  const touched = new Set<string>();
  for (const [i, changed] of moved.entries())
    if (changed) for (const q of b.parts[i].pads) if (q.net) touched.add(q.net);
  const priorTraces = b.tracks,
    priorVias = b.vias;
  const orders = [...touched, ...b.nets.filter((n) => !touched.has(n))];
  // The first retry preserves unaffected copper if possible. A full-route
  // retry can relocate other nets which conflict with a newly positioned pad.
  const priority = [...b.nets].sort((a, d) => {
    const count = (net: string) =>
      b.parts.flatMap((part) => part.pads).filter((p) => p.net === net).length;
    return count(d) - count(a);
  });
  for (const routeNets of [
    [...touched],
    orders,
    priority,
    [...priority].reverse(),
    [...orders].reverse(),
  ]) {
    const selected = new Set(routeNets);
    b.tracks = priorTraces.filter((t) => !selected.has(t.net));
    b.vias = priorVias.filter((v) => !selected.has(v.net));
    if (routeNets.every((net) => routeNet(b, net)) && checkControllerLayout(b).ok) return;
  }
  b.placementErrors.push(
    'Autorouting could not finish this placement. Adjust component spacing or restore the previous position.',
  );
}

const pitch = 0.4;
export function routeNet(
  b: ControllerBoard,
  net: string,
  rules?: { track: number; clearance: number; viaDiameter: number; viaDrill: number },
) {
  const gap = rules?.clearance ?? 0.25,
    viaRadius = (rules?.viaDiameter ?? 0.75) / 2,
    hole = rules?.viaDrill ?? 0.3;
  const nx = Math.floor(b.width / pitch) + 1,
    ny = Math.floor(b.height / pitch) + 1,
    N = nx * ny,
    width = rules?.track ?? (net === 'GND' || net === '3V3' ? 0.4 : 0.3);
  const mask = new Uint8Array(2 * N),
    viaMask = new Uint8Array(N),
    tree = new Uint8Array(2 * N);
  const xy = (id: number) => [
    round(((id % N) % nx) * pitch),
    round(Math.floor((id % N) / nx) * pitch),
  ];
  const gid = (p: Point) => Math.round(p[1] / pitch) * nx + Math.round(p[0] / pitch);
  const layer = (id: number): Side => (id < N ? 'F' : 'B');
  function stamp(s: Shape, edge: number, m: Uint8Array, off: number) {
    const [x0, y0, x1, y1] = bounds(s);
    const xe = Math.min(nx - 1, Math.ceil((x1 + edge) / pitch)),
      ye = Math.min(ny - 1, Math.ceil((y1 + edge) / pitch));
    for (let y = Math.max(0, Math.floor((y0 - edge) / pitch)); y <= ye; y++)
      for (let x = Math.max(0, Math.floor((x0 - edge) / pitch)); x <= xe; x++) {
        const p = [x * pitch, y * pitch];
        if ((s.box ? ptRect(p, s) : pointSeg(p, s.a, s.b) - s.r) <= edge) m[off + y * nx + x] = 1;
      }
  }
  // Half a grid step in the blockage dilation protects the interval between
  // neighbouring grid samples. Final DRC works on the continuous geometry.
  for (const f of copper(b)) {
    if (f.net !== net) {
      stamp(f, gap + width / 2 + pitch / 2, mask, f.side === 'F' ? 0 : N);
      stamp(f, gap + viaRadius, viaMask, 0);
    } else if (f.box || f.id) stamp(f, viaRadius + 0.1, viaMask, 0);
  }
  for (const h of b.holes) {
    const s = disk(h.x, h.y, h.diameter / 2);
    stamp(s, gap + width / 2 + pitch / 2, mask, 0);
    stamp(s, gap + width / 2 + pitch / 2, mask, N);
    stamp(s, gap + viaRadius, viaMask, 0);
  }
  for (let id = 0; id < N; id++) {
    const [x, y] = xy(id),
      d = Math.min(x, y, b.width - x, b.height - y);
    if (d < gap + width / 2) mask[id] = mask[N + id] = 1;
    if (d < gap + viaRadius) viaMask[id] = 1;
  }
  const pins = b.parts.flatMap((p) => p.pads.filter((q) => q.net === net));
  pins.sort((a, d) => a.x - d.x || a.y - d.y);
  const start = pins.shift();
  if (!start) return true;
  const sid = gid([start.x, start.y]);
  function trace(points: Point[], side: Side) {
    if (points.length > 1) b.tracks.push({ net, width, points, side });
  }
  function stub(p: Pad, side: Side) {
    const end = xy(gid([p.x, p.y]));
    if (p.x !== end[0] || p.y !== end[1]) trace([[p.x, p.y], end], side);
  }
  tree[sid] = 1;
  stub(start, 'F');
  if (start.hole) {
    tree[sid + N] = 1;
    stub(start, 'B');
  }
  // Integer bucket Dijkstra: cardinal steps cost 1 and a plated via costs 20.
  for (const pin of pins) {
    const pid = gid([pin.x, pin.y]),
      distance = new Int32Array(2 * N).fill(0x7fffffff),
      parent = new Int32Array(2 * N).fill(-1);
    const buckets: number[][] = [];
    let queued = 0,
      tick = 0,
      goal = -1;
    const add = (id: number, t: number, from: number) => {
      if (mask[id] || distance[id] <= t) return;
      distance[id] = t;
      parent[id] = from;
      (buckets[t] ??= []).push(id);
      queued++;
    };
    add(pid, 0, -1);
    if (pin.hole) add(pid + N, 0, -1);
    while (queued) {
      while (!buckets[tick]?.length) tick++;
      const id = buckets[tick].pop()!;
      queued--;
      if (distance[id] !== tick) continue;
      if (tree[id]) {
        goal = id;
        break;
      }
      const local = id % N,
        x = local % nx,
        y = Math.floor(local / nx);
      if (x > 0) add(id - 1, tick + 1, id);
      if (x < nx - 1) add(id + 1, tick + 1, id);
      if (y > 0) add(id - nx, tick + 1, id);
      if (y < ny - 1) add(id + nx, tick + 1, id);
      if (!viaMask[local]) add(id < N ? id + N : id - N, tick + 20, id);
    }
    if (goal < 0) return false;
    const ids: number[] = [];
    for (let i = goal; i !== -1; i = parent[i]) {
      ids.push(i);
      tree[i] = 1;
    }
    ids.reverse();
    stub(pin, layer(ids[0]));
    if (pin.hole) {
      tree[pid] = tree[pid + N] = 1;
      stub(pin, layer(ids[0]) === 'F' ? 'B' : 'F');
    }
    let points = [xy(ids[0])],
      prevDir = 0;
    for (let k = 1; k < ids.length; k++) {
      const a = ids[k - 1],
        z = ids[k],
        d = z - a;
      if (layer(a) !== layer(z)) {
        trace(points, layer(a));
        const [x, y] = xy(a);
        b.vias.push({ x, y, net, diameter: viaRadius * 2, hole });
        points = [xy(z)];
        prevDir = 0;
      } else {
        if (d === prevDir && points.length > 1) points.pop();
        points.push(xy(z));
        prevDir = d;
      }
    }
    trace(points, layer(ids[ids.length - 1]));
  }
  return true;
}
