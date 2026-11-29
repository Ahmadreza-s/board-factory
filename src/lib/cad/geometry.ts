import type { V, Piece, Scene, Block, Bounds } from './cad-types';
export const TAU = Math.PI * 2;
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const darkBoard = '#0e573a';
const silk = '#ccdbb4';
const gold = '#cfb87c';
const edge = '#0a3020';
const tin = '#ced1cb';
const ground = '#192226';
const pigments = new Map();

export function shade(color: string, amount: number) {
  const n = Math.round(amount * 100);
  const key = color + n;
  if (pigments.has(key)) return pigments.get(key);
  const rgb = parseInt(color.slice(1), 16);
  const result =
    'rgb(' +
    [rgb >> 16, (rgb >> 8) & 255, rgb & 255]
      .map((c) => clamp(Math.round((c * n) / 100), 0, 255))
      .join(',') +
    ')';
  pigments.set(key, result);
  return result;
}
export function normal(a: V, b: V, c: V) {
  const x = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const y = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const v = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
  const d = Math.hypot(...v) || 1;
  return v.map((i) => i / d);
}
export function face(part: Piece, points: V[], color: string, n?: V) {
  const nn = n || normal(points[0], points[1], points[2]);
  const centroid = [0, 0, 0];
  for (const p of points) for (let i = 0; i < 3; i++) centroid[i] += p[i] / points.length;
  const light = 0.75 + 0.29 * nn[1] - 0.14 * nn[0] - 0.13 * nn[2];
  part.faces.push({
    points,
    n: nn,
    centroid,
    base: part.base ?? Math.min(...points.map((v) => v[1])),
    fill: shade(color, light),
    albedo: color,
  });
}
export function part(scene: Scene, x: number, y: number, z: number, id = '', layer = 3): Piece {
  const p: Piece = { x, y, z, id, layer, faces: [], art: [], opacity: 1, shadow: null };
  scene.push(p);
  return p;
}
export function rounded(w: number, d: number, r: number, steps = 3) {
  const out = [];
  for (const [x, z, start] of [
    [w / 2 - r, d / 2 - r, 0],
    [-w / 2 + r, d / 2 - r, Math.PI / 2],
    [-w / 2 + r, -d / 2 + r, Math.PI],
    [w / 2 - r, -d / 2 + r, Math.PI * 1.5],
  ]) {
    for (let i = 0; i <= steps; i++) {
      const a = start + ((Math.PI / 2) * i) / steps;
      out.push([x + r * Math.cos(a), z + r * Math.sin(a)]);
    }
  }
  return out;
}
export function extrude(
  p: Piece,
  x: number,
  y: number,
  z: number,
  outline: V[],
  h: number,
  color: string,
  side = color,
) {
  p.base = y;
  const bot = outline.map(([a, b]) => [x + a, y, z + b]);
  const top = outline.map(([a, b]) => [x + a, y + h, z + b]);
  face(p, top, color, [0, 1, 0]);
  face(p, bot, side, [0, -1, 0]);
  for (let i = 0; i < bot.length; i++) {
    const j = (i + 1) % bot.length,
      dx = bot[j][0] - bot[i][0],
      dz = bot[j][2] - bot[i][2];
    const l = Math.hypot(dx, dz) || 1;
    face(p, [bot[i], bot[j], top[j], top[i]], side, [dz / l, 0, -dx / l]);
  }
  delete p.base;
}
export function box(
  p: Piece,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  c: string,
  s = c,
) {
  extrude(
    p,
    x,
    y,
    z,
    [
      [w / 2, d / 2],
      [-w / 2, d / 2],
      [-w / 2, -d / 2],
      [w / 2, -d / 2],
    ],
    h,
    c,
    s,
  );
}
export function roundBox(
  p: Piece,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  r: number,
  c: string,
  s = c,
) {
  extrude(p, x, y, z, rounded(w, d, r), h, c, s);
}
export function cylinder(
  p: Piece,
  x: number,
  y: number,
  z: number,
  r: number,
  h: number,
  c: string,
  side = c,
  N = 20,
) {
  const out = Array.from({ length: N }, (_, i) => [
    Math.cos((i * TAU) / N) * r,
    Math.sin((i * TAU) / N) * r,
  ]);
  extrude(p, x, y, z, out, h, c, side);
}
export function line(p: Piece, pts: V[], color: string, width = 0.025, loop = false) {
  p.art.push({ pts, color, width, loop });
}
export function trace(p: Piece, xz: V[], color: string, w = 0.028, y = 0.014) {
  line(
    p,
    xz.map(([x, z]) => [x, y, z]),
    color,
    w,
  );
}
export function print(
  p: Piece,
  x: number,
  y: number,
  z: number,
  value: string,
  size = 0.16,
  color = silk,
  align: CanvasTextAlign = 'center',
  bold = false,
) {
  p.art.push({ text: String(value), point: [x, y, z], size, color, align, bold });
}
export function disk(p: Piece, x: number, y: number, z: number, r: number, color: string) {
  p.art.push({
    pts: Array.from({ length: 24 }, (_, i) => [
      x + r * Math.cos((TAU * i) / 24),
      y,
      z + r * Math.sin((TAU * i) / 24),
    ]),
    color,
    solid: true,
  });
}
export function ring(
  p: Piece,
  x: number,
  y: number,
  z: number,
  r: number,
  color: string,
  width = 0.03,
) {
  line(
    p,
    Array.from({ length: 24 }, (_, i) => [
      x + r * Math.cos((TAU * i) / 24),
      y,
      z + r * Math.sin((TAU * i) / 24),
    ]),
    color,
    width,
    true,
  );
}
export function outline(
  p: Piece,
  x: number,
  z: number,
  w: number,
  d: number,
  r = 0.13,
  c = silk,
  l = 0.028,
  y = 0.012,
) {
  line(
    p,
    rounded(w, d, r).map(([a, b]) => [x + a, y, z + b]),
    c,
    l,
    true,
  );
}
export function mounting(p: Piece, x: number, z: number, r = 0.21, metal = true) {
  (p.bores ??= []).push({ x, z, r: r * 0.69, plated: metal });
  disk(p, x, 0.022, z, r * 1.2, metal ? '#d6c68b' : '#0b382d');
  disk(p, x, 0.026, z, r * 0.79, '#0c2825');
  disk(p, x, 0.03, z - 0.012, r * 0.59, ground);
  ring(p, x, 0.035, z, r * 1.52, silk, 0.026);
  if (metal)
    for (let i = 0; i < 8; i++) {
      const t = (TAU * i) / 8;
      disk(p, x + r * 1.03 * Math.cos(t), 0.036, z + r * 1.03 * Math.sin(t), r * 0.083, '#5c684a');
    }
}
export function via(p: Piece, x: number, z: number, r = 0.046) {
  disk(p, x, 0.017, z, r, '#b7ad77');
  disk(p, x, 0.02, z, r * 0.48, '#153b32');
}
export function base(
  scene: Scene,
  w: number,
  d: number,
  { y = 0, r = 0.18, layer = 1, color = darkBoard, thick = 0.15 } = {},
) {
  const p = part(scene, 0, y, 0, '', layer);
  roundBox(p, 0, -thick, 0, w, thick, d, r, color, edge);
  outline(p, 0, 0, w - 0.18, d - 0.18, r, silk, 0.018);
  return p;
}
export function shadow(p: Piece, w: number, d: number) {
  p.shadow = { w, d };
}
export function passive(
  scene: Scene,
  x: number,
  y: number,
  z: number,
  id: string,
  vertical = false,
  c = '#9f8058',
  factor = 1,
) {
  const p = part(scene, x, y, z, id);
  p.family = 'P';
  p.role = 'Surface-mount passive';
  p.note =
    'Models a local bypass or signal-conditioning component. Its electrical value and orderable part number require a schematic.';
  const w = (vertical ? 0.17 : 0.38) * factor,
    d = (vertical ? 0.38 : 0.17) * factor;
  box(p, 0, 0, 0, w, 0.09, d, '#abbba8');
  box(p, 0, 0.05, 0, vertical ? w : w * 0.63, 0.065, vertical ? d * 0.63 : d, c);
  return p;
}
export function chip(
  scene: Scene,
  x: number,
  y: number,
  z: number,
  id: string,
  w: number,
  d: number,
  n = 8,
  label = '',
  lift = 0.2,
) {
  const p = part(scene, x, y, z, id);
  p.ref = label === 'MCU' ? 'U1' : 'U3';
  p.role = label === 'MCU' ? 'Control processor' : 'Signal-interface IC';
  shadow(p, w + 0.3, d + 0.3);
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n - 0.5;
    for (const s of [-1, 1]) {
      box(
        p,
        s * (w / 2 + 0.064),
        0.015,
        t * (d - 0.1),
        0.2,
        0.072,
        Math.max(0.035, (d / n) * 0.43),
        tin,
      );
      box(
        p,
        t * (w - 0.1),
        0.015,
        s * (d / 2 + 0.064),
        Math.max(0.035, (w / n) * 0.43),
        0.072,
        0.2,
        tin,
      );
    }
  }
  roundBox(p, 0, 0.075, 0, w, lift, d, 0.065, '#191d20', '#111518');
  disk(p, -w * 0.37, lift + 0.084, -d * 0.37, 0.051, '#79857d');
  if (label)
    print(p, 0, lift + 0.084, 0, label, Math.min(w * 0.13, 0.2), '#a1ada1', 'center', true);
  return p;
}
export function cap(scene: Scene, x: number, y: number, z: number, r: number, h: number) {
  const p = part(scene, x, y, z, 'ac');
  p.family = 'C';
  p.role = 'Filter capacitor';
  p.note =
    'Buffers changes in current at the output stage. Capacitance, voltage rating and ripple rating are open design parameters.';
  shadow(p, r * 2.1, r * 2.1);
  cylinder(p, 0, 0.02, 0, r * 1.03, 0.08, '#455352', '#222b2c');
  cylinder(p, 0, 0.075, 0, r, h - 0.09, '#bcc6bd', '#202c30', 28);
  cylinder(p, 0, h - 0.035, 0, r * 0.97, 0.035, '#c2cbbe', '#6b7974', 28);
  ring(p, 0, h + 0.005, 0, r * 0.82, '#a1aca5', 0.025);
  for (const a of [0, TAU / 3, (2 * TAU) / 3])
    trace(
      p,
      [
        [0, 0],
        [Math.cos(a) * r * 0.62, Math.sin(a) * r * 0.62],
      ],
      '#7c8d87',
      0.025,
      h + 0.009,
    );
  // Capacitor polarity stripe on the curved sleeve.
  const a = 0.82,
    b = 1.1,
    R = r * 1.012;
  face(
    p,
    [
      [R * Math.cos(a), 0.13, R * Math.sin(a)],
      [R * Math.cos(b), 0.13, R * Math.sin(b)],
      [R * Math.cos(b), h - 0.12, R * Math.sin(b)],
      [R * Math.cos(a), h - 0.12, R * Math.sin(a)],
    ],
    '#9aa9a0',
    [Math.cos(0.96), 0, Math.sin(0.96)],
  );
}
export function torus(
  p: Piece,
  major: number,
  minor: number,
  cy: number,
  color: string,
  N = 28,
  M = 8,
) {
  const at = (t: number, u: number) => [
    (major + minor * Math.cos(u)) * Math.cos(t),
    cy + minor * Math.sin(u),
    (major + minor * Math.cos(u)) * Math.sin(t),
  ];
  for (let i = 0; i < N; i++)
    for (let j = 0; j < M; j++) {
      const t = (i * TAU) / N,
        u = (j * TAU) / M,
        t1 = t + TAU / N,
        u1 = u + TAU / M,
        tm = (t + t1) / 2,
        um = (u + u1) / 2;
      face(p, [at(t, u), at(t1, u), at(t1, u1), at(t, u1)], color, [
        Math.cos(um) * Math.cos(tm),
        Math.sin(um),
        Math.cos(um) * Math.sin(tm),
      ]);
    }
}
export function coil(scene: Scene, x: number, y: number, z: number) {
  const p = part(scene, x, y, z, 'mppt');
  p.depthOrder = true;
  p.family = 'L';
  p.role = 'Input inductor';
  p.note =
    'Stores magnetic energy during switching in an illustrative MPPT stage. Core material, turns and saturation current are unspecified.';
  shadow(p, 1.49, 1.45);
  cylinder(p, 0, 0, 0, 0.7, 0.11, '#39423c');
  torus(p, 0.446, 0.213, 0.35, '#382d25', 24, 8);
  // Actual bent wire geometry catches the light separately on every turn.
  const turns = 17,
    N = 10;
  const at = (i: number, t: number, s: number) => {
    const rotor = (TAU * (i + t / TAU)) / turns;
    const core = 0.446 + 0.232 * Math.cos(t),
      y = 0.35 + 0.232 * Math.sin(t);
    const thickness = 0.057;
    return [
      Math.cos(rotor) * (core + thickness * Math.cos(s) * Math.cos(t)) -
        Math.sin(rotor) * thickness * Math.sin(s),
      y + thickness * Math.cos(s) * Math.sin(t),
      Math.sin(rotor) * (core + thickness * Math.cos(s) * Math.cos(t)) +
        Math.cos(rotor) * thickness * Math.sin(s),
    ];
  };
  for (let i = 0; i < turns; i++)
    for (let t = 0; t < N; t++)
      for (let j = 0; j < 5; j++) {
        const a = (TAU * t) / N,
          b = a + TAU / N,
          c = (TAU * j) / 5,
          d = c + TAU / 5;
        const pts = [at(i, a, c), at(i, b, c), at(i, b, d), at(i, a, d)];
        // Wire surface normal is computed from its orientation about the core.
        const r = (TAU * (i + (a + b) / 2 / TAU)) / turns,
          u = (a + b) / 2,
          v = (c + d) / 2;
        const n = [
          Math.cos(r) * Math.cos(v) * Math.cos(u) - Math.sin(r) * Math.sin(v),
          Math.cos(v) * Math.sin(u),
          Math.sin(r) * Math.cos(v) * Math.cos(u) + Math.cos(r) * Math.sin(v),
        ];
        face(p, pts, j === 0 ? '#d58245' : j === 4 ? '#b86834' : '#aa5027', n);
      }
}
export function terminal(
  scene: Scene,
  x: number,
  y: number,
  z: number,
  id: string,
  n: number,
  c: string,
) {
  const p = part(scene, x, y, z, id);
  p.family = 'J';
  p.role = id === 'pv' ? 'Photovoltaic input connector' : 'AC terminal block';
  const w = n * 0.65 + 0.15,
    d = 0.87;
  shadow(p, w, d);
  roundBox(p, 0, 0.035, 0, w, 0.6, d, 0.045, c);
  box(p, 0, 0.59, -0.12, w, 0.14, 0.56, c);
  for (let j = 0; j < n; j++) {
    const a = (j - (n - 1) / 2) * 0.65;
    cylinder(p, a, 0.71, -0.11, 0.187, 0.019, '#253a37');
    cylinder(p, a, 0.725, -0.11, 0.135, 0.025, '#b3c1af');
    trace(
      p,
      [
        [a - 0.095, -0.055],
        [a + 0.095, -0.165],
      ],
      '#505d52',
      0.038,
      0.758,
    );
    const win = [
      [a - 0.205, 0.17, d / 2 + 0.003],
      [a + 0.205, 0.17, d / 2 + 0.003],
      [a + 0.205, 0.46, d / 2 + 0.003],
      [a - 0.205, 0.46, d / 2 + 0.003],
    ];
    face(p, win, '#172525', [0, 0, 1]);
    face(
      p,
      [
        [a - 0.14, 0.2, d / 2 + 0.007],
        [a + 0.14, 0.2, d / 2 + 0.007],
        [a + 0.14, 0.25, d / 2 + 0.007],
        [a - 0.14, 0.25, d / 2 + 0.007],
      ],
      '#aabb9b',
      [0, 0, 1],
    );
  }
}
export function heatsink(
  scene: Scene,
  x: number,
  y: number,
  z: number,
  w: number,
  d: number,
  id: string,
) {
  const p = part(scene, x, y, z, id);
  p.ref = 'HS1';
  p.role = 'Finned heat sink';
  shadow(p, w, d);
  box(p, 0, 0, 0, w, 0.15, d, '#8b9a97', '#81918d');
  const n = Math.round(w / 0.245);
  for (let i = 0; i < n; i++) {
    const fx = ((i + 0.5) * w) / n - w / 2;
    box(p, fx, 0.14, 0, 0.085, 0.59, d, '#cbd0c7', '#8a9995');
  }
}
export function wifi(scene: Scene, x: number, y: number, z: number) {
  const p = part(scene, x, y, z, 'wifi');
  p.ref = 'U2';
  p.role = 'Wi-Fi radio module';
  shadow(p, 1.72, 2.15);
  roundBox(p, 0, 0, 0, 1.6, 0.125, 2.13, 0.042, '#286455');
  for (let i = 0; i < 9; i++)
    for (const s of [-1, 1]) box(p, s * 0.79, 0.055, 0.87 - i * 0.195, 0.105, 0.097, 0.1, gold);
  roundBox(p, 0, 0.138, 0.3, 1.35, 0.24, 1.25, 0.07, '#bac8bb', '#87978e');
  trace(
    p,
    [
      [-0.63, -0.39],
      [-0.63, -0.87],
      [-0.43, -0.87],
      [-0.43, -0.57],
      [-0.21, -0.57],
      [-0.21, -0.87],
      [0.02, -0.87],
      [0.02, -0.57],
      [0.25, -0.57],
      [0.25, -0.87],
      [0.56, -0.87],
    ],
    gold,
    0.079,
    0.143,
  );
  print(p, 0, 0.385, 0.2, 'RF • 2.4G', 0.2, '#54665e', 'center', true);
  print(p, 0, 0.386, 0.51, 'Wi-Fi', 0.13, '#50645a');
}
export function transformer(scene: Scene, x: number, y: number, z: number) {
  const p = part(scene, x, y, z, 'transformer');
  p.ref = 'T1';
  p.role = 'Isolation transformer';
  shadow(p, 2.28, 1.75);
  roundBox(p, 0, 0.045, 0, 2.25, 0.26, 1.7, 0.11, '#333e3c');
  roundBox(p, 0, 0.285, 0, 2.05, 0.78, 1.47, 0.13, '#cda94f', '#b89849');
  for (const s of [-1, 1]) roundBox(p, s * 0.79, 0.3, 0, 0.29, 0.9, 1.62, 0.045, '#414944');
  box(p, 0, 1.047, 0, 1.21, 0.037, 1.11, '#dccb91');
  print(p, 0, 1.09, -0.13, 'T1', 0.26, '#575645', 'center', true);
  print(p, 0, 1.091, 0.22, 'XFMR', 0.17, '#66674e');
}
export function header(
  scene: Scene,
  x: number,
  y: number,
  z: number,
  id: string,
  count: number,
  s = 0.17,
) {
  const p = part(scene, x, y, z, id);
  p.ref = 'HDR1';
  p.role = 'Service header';
  box(p, 0, 0, 0, s * (count + 0.15), s * 0.84, s * 1.1, '#313a34');
  for (let i = 0; i < count; i++)
    box(p, (i - (count - 1) / 2) * s, s * 0.78, 0, s * 0.28, s * 1.19, s * 0.28, '#d5bf82');
}
const centers = [-5.05, -2.64, -0.23, 2.18];
export const zones: Record<string, number[]> = {
  pv: [-1.41, 3.65, 9.35, 1.22],
  mppt: [-1.43, 1.48, 9.45, 1.9],
  transformer: [0.15, -2.32, 2.6, 2.02],
  ac: [5.15, 0.16, 2.44, 7.88],
  control: [-2.57, -1.44, 2.22, 2.15],
  wifi: [-5.05, -2.29, 2.0, 2.65],
};
export function bankArtwork(p: Piece, c: number, i: number) {
  // Paired signal traces link the front connector rows to the four input stages.
  for (let k = 0; k < 4; k++) {
    trace(
      p,
      [
        [c - 0.41 + k * 0.1, 3.47],
        [c - 0.41 + k * 0.1, 2.76],
        [c - 0.68 + k * 0.11, 2.48],
        [c - 0.68 + k * 0.11, 1.83],
      ],
      '#3d8060',
      0.048,
    );
    trace(
      p,
      [
        [c + 0.68 - k * 0.11, 1.42],
        [c + 0.68 - k * 0.11, 0.82],
        [c + 0.88 - k * 0.08, 0.59],
        [c + 0.88 - k * 0.08, -0.1],
        [c + 0.54 - k * 0.08, -0.46],
      ],
      '#408064',
      0.047,
    );
  }
  outline(p, c, 3.66, 1.65, 1.05, 0.04, '#a9c5a5');
  ring(p, c, 0.014, 1.64, 0.78, '#b1c9a0', 0.021);
  print(p, c, 0.023, 4.44, 'PV' + (i + 1) + '  + / −', 0.19, silk, 'center', true);
  print(p, c - 0.51, 0.024, 2.64, 'L' + (i + 1), 0.16, silk);
  print(p, c + 0.55, 0.024, 0.54, 'Q' + (i + 1), 0.115, silk);
}
export function makePCB(
  scene: Scene,
  { variant, exploded, selected }: { variant?: number; exploded?: boolean; selected?: string },
) {
  const p = base(scene, 14, 9.2);
  p.ref = 'PCB1';
  p.role = 'Conceptual inverter PCB';
  p.id = 'board';
  const lift = exploded ? 0.7 : 0;
  for (const x of [-6.53, 6.53]) for (const z of [-4.13, 4.13]) mounting(p, x, z, 0.208);
  for (let k = 0; k < 10; k++) {
    const z = -3.88 + k * 0.094;
    trace(
      p,
      [
        [-5.84, z],
        [-3.75, z],
        [-3.22 + k * 0.038, z + 0.5],
        [-2.06, z + 0.5],
        [-1.82 + k * 0.04, z + 0.82],
        [-1.18, z + 0.82],
      ],
      '#377657',
      0.036,
    );
    trace(
      p,
      [
        [-1.72 + k * 0.09, -1.5],
        [-1.72 + k * 0.09, -0.97],
        [-1.19 + k * 0.09, -0.48],
        [2.62 + k * 0.06, -0.48],
        [3.34 + k * 0.06, -1.15],
        [3.34 + k * 0.06, -3.17],
      ],
      '#43825f',
      0.036,
    );
    trace(
      p,
      [
        [3.52 + k * 0.07, 3.51],
        [3.52 + k * 0.07, 2.72],
        [3.85 + k * 0.07, 2.38],
        [3.85 + k * 0.07, 0.85],
      ],
      '#3b775a',
      0.037,
    );
  }
  centers.forEach((x, i) => {
    bankArtwork(p, x, i);
    terminal(scene, x, lift, 3.68, 'pv', 2, '#2d6850');
    coil(scene, x, lift + 0.015, 1.62);
    const mos = part(scene, x, lift, -0.03, 'mppt');
    mos.ref = 'Q' + (i + 1);
    mos.role = 'Switching transistor';
    shadow(mos, 0.66, 0.48);
    box(mos, 0, 0, 0, 0.67, 0.06, 0.5, '#a8b7a6');
    box(mos, 0, 0.065, 0.03, 0.51, 0.18, 0.38, '#202424');
    for (let j = -1; j <= 1; j++) box(mos, j * 0.16, 0.025, 0.32, 0.082, 0.06, 0.26, tin);
    for (let j = 0; j < 3; j++)
      passive(
        scene,
        x - 0.66,
        lift,
        0.05 + j * 0.31,
        'mppt',
        false,
        j === 2 ? '#34423c' : '#b3996a',
        0.76,
      );
    for (let j = 0; j < 9; j++) via(p, x - 0.89, 1.08 + j * 0.15, 0.035);
  });
  print(p, 2.05, 0.024, -4.03, 'NEO  /  X2', 0.29, '#dae1c7', 'center', true);
  if ([1600, 1800, 2000, 2250, 2500].includes(Number(variant)))
    print(p, 2.07, 0.025, -3.6, String(variant) + 'M-X2', 0.155, '#afc6ac');
  print(p, -4.03, 0.024, -4.06, 'PV MICROINVERTER', 0.17, '#a8c5a6', 'center', true);
  print(p, -2.65, 0.024, -3.45, 'CTRL • U1', 0.13, silk);
  print(p, -5.0, 0.024, -0.93, 'W1   RADIO', 0.15, silk);
  // Isolation boundary is a visual guide in the architectural model.
  for (let j = 0; j < 16; j++)
    trace(
      p,
      [
        [3.61, -4 + j * 0.49],
        [3.61, -3.75 + j * 0.49],
      ],
      '#9db58f',
      0.037,
    );
  print(p, 5.03, 0.024, -3.84, 'AC OUT', 0.25, silk, 'center', true);
  print(p, 5.22, 0.024, 4.38, 'L   N   PE', 0.18, silk);
  outline(p, -5.05, -2.29, 1.81, 2.36, 0.04, '#b5c7a2');
  wifi(scene, -5.05, lift, -2.29);
  chip(scene, -2.59, lift, -1.65, 'control', 1.44, 1.43, 12, 'MCU', 0.24);
  for (let i = 0; i < 5; i++) {
    passive(scene, -3.5 + i * 0.39, lift, -2.83, 'control', true, '#ae9368', 0.8);
    passive(scene, -3.36 + i * 0.34, lift, -0.51, 'control', true, '#444d43', 0.65);
    via(p, -3.71 + i * 0.51, -3.14);
  }
  header(scene, -3.11, lift, -3.74, 'control', 6, 0.17);
  transformer(scene, 0.16, lift, -2.45);
  outline(p, 0.16, -2.45, 2.49, 1.96, 0.06, '#afc19b');
  chip(scene, 2.26, lift, -2.07, 'control', 0.77, 0.96, 5, 'U3', 0.15);
  for (let i = 0; i < 3; i++) {
    passive(scene, 1.82 + i * 0.32, lift, -1.02, 'control', true, '#baa071', 0.78);
    passive(scene, 4.4 + i * 0.43, lift, 2.68, 'ac', false, '#b7a173', 0.76);
  }
  heatsink(scene, 5.1, lift, -2.09, 2.12, 2.54, 'ac');
  cap(scene, 4.48, lift, 0.01, 0.4, 0.91);
  cap(scene, 5.6, lift, 0.01, 0.4, 0.91);
  cap(scene, 4.48, lift, 1.23, 0.43, 1.1);
  cap(scene, 5.6, lift, 1.23, 0.43, 1.1);
  terminal(scene, 5.24, lift, 3.68, 'ac', 3, '#526d71');
  for (const [x, z] of [
    [-6.01, -0.48],
    [-1.38, -3.92],
    [2.91, -3.12],
    [5.98, 2.3],
    [-4.15, 2.86],
  ]) {
    for (let i = 0; i < 3; i++) via(p, x + i * 0.11, z + i * 0.08, 0.035);
  }
  if (selected && zones[selected]) {
    const [x, z, w, d] = zones[selected];
    outline(p, x, z, w, d, 0.1, '#d9ee92', 0.072, 0.045);
  }
}
export function rod(p: Piece, a: V, b: V, r: number, c: string, N = 9, r2 = r) {
  const v = b.map((x, i) => x - a[i]),
    len = Math.hypot(...v);
  if (!len) return;
  const vhat = v.map((x) => x / len);
  const helper = Math.abs(vhat[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  const cross = (a: V, b: V) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const u = cross(vhat, helper),
    ul = Math.hypot(...u);
  const uh = u.map((x) => x / ul),
    wh = cross(vhat, uh);
  const circle = (t: number) => uh.map((x, i) => x * Math.cos(t) + wh[i] * Math.sin(t));
  const vertex = (base: V, n: V, rad: number) => base.map((x, i) => x + rad * n[i]);
  const cap1 = [],
    cap2 = [];
  for (let i = 0; i < N; i++) {
    const n = circle((i * TAU) / N),
      n2 = circle(((i + 1) * TAU) / N);
    const a1 = vertex(a, n, r),
      b1 = vertex(b, n, r2);
    face(p, [a1, vertex(a, n2, r), vertex(b, n2, r2), b1], c, circle(((i + 0.5) * TAU) / N));
    cap1.push(a1);
    cap2.push(b1);
  }
  face(
    p,
    cap1,
    c,
    vhat.map((v) => -v),
  );
  face(p, cap2, c, vhat);
}
export function enclosure(scene: Scene, exploded: boolean) {
  const y = exploded ? -1.85 : 0;
  const frame = part(scene, 0, y, 0, 'enclosure', 0);
  frame.ref = 'BASE';
  frame.role = 'Enclosure base';
  roundBox(frame, 0, 0, 0, 14, 0.34, 9.55, 0.24, '#414e4d', '#374340');
  outline(frame, 0, 0, 13.6, 9.14, 0.24, '#66736b', 0.095, 0.355);
  if (exploded) {
    for (const x of [-6.52, 6.52])
      for (const z of [-4.13, 4.13]) {
        cylinder(frame, x, 0.35, z, 0.25, 0.25, '#9a9876', '#a39671');
        disk(frame, x, 0.61, z, 0.11, '#38453f');
      }
    for (const s of [-1, 1]) {
      box(frame, s * 6.84, 0.33, 0, 0.23, 0.5, 8.98, '#465350');
      box(frame, 0, 0.33, s * 4.6, 13.43, 0.5, 0.23, '#465350');
    }
  }
  // Upper lid pulls back and becomes translucent to expose the architecture.
  const lid = part(
    scene,
    exploded ? -1.1 : 0,
    exploded ? 3.21 : 0.34,
    exploded ? -2.1 : 0,
    '',
    exploded ? 5 : 1,
  );
  lid.id = 'enclosure';
  lid.ref = 'LID';
  lid.role = 'Finned cover';
  lid.opacity = exploded ? 0.22 : 1;
  roundBox(lid, 0, 0, 0, 13.88, exploded ? 0.33 : 1.11, 9.4, 0.24, '#444f4e', '#323c3c');
  const lidY = exploded ? 0.33 : 1.11;
  for (let i = 0; i < 31; i++) {
    const x = -6.36 + i * 0.426;
    if (exploded && i % 3) continue;
    box(lid, x, lidY, 0, 0.108, 0.14, 8.72, '#5c6866', '#3e4a49');
  }
  if (!exploded) {
    const badge = part(scene, -3.7, 1.65, -1.76, 'wifi');
    badge.ref = 'PLATE';
    badge.role = 'Product label';
    roundBox(badge, 0, 0, 0, 4.49, 0.048, 1.43, 0.09, '#1d2828');
    print(badge, 0, 0.052, -0.13, 'NEO / X2', 0.39, '#d3dccd', 'center', true);
    print(badge, 0, 0.053, 0.32, 'MICROINVERTER', 0.16, '#96ad9c');
    const led = part(scene, 3.96, 1.64, 3.65, 'control');
    led.ref = 'LED1';
    led.role = 'Status indicator';
    roundBox(led, 0, 0, 0, 1.06, 0.05, 0.3, 0.1, '#273830');
    cylinder(led, -0.25, 0.05, 0, 0.07, 0.026, '#a8ce81');
    // Rear hanger including actual open handle geometry.
    const bracket = part(scene, 0, 0.26, -5.03, 'enclosure', 0);
    bracket.ref = 'BRACKET';
    bracket.role = 'Mounting bracket';
    for (const x of [-4.1, 4.1]) roundBox(bracket, x, 0, 0, 0.64, 0.21, 1.27, 0.13, '#485451');
    roundBox(bracket, 0, 0, -0.56, 8.82, 0.21, 0.37, 0.12, '#485451');
    for (const x of [-6.42, 6.42])
      for (const z of [-4.21, 4.21]) {
        const s = part(scene, x, 1.46, z, 'enclosure', 3);
        s.family = 'S';
        s.role = 'Lid fastener';
        cylinder(s, 0, 0, 0, 0.145, 0.052, '#9da9a1', '#69746d');
        trace(
          s,
          [
            [-0.083, -0.04],
            [0.083, 0.04],
          ],
          '#45504b',
          0.032,
          0.058,
        );
      }
    const harness = (x: number, length: number, offset: number, id: string) => {
      const p = part(scene, x, 0.45, 4.54, id, 2);
      p.family = 'CBL';
      p.role = 'Solar lead';
      p.depthOrder = true;
      const last = [offset, -0.16, length];
      rod(p, [0, 0, 0], [0, -0.05, 0.49], 0.124, '#202c2b');
      rod(p, [0, -0.05, 0.49], last, 0.091, '#2e3936');
      rod(p, last, [offset, -0.16, length + 0.54], 0.166, '#293430', 10);
      for (let j = 0; j < 3; j++)
        rod(
          p,
          [offset, -0.16, length + 0.075 + j * 0.105],
          [offset, -0.16, length + 0.125 + j * 0.105],
          0.185,
          '#45504a',
          9,
        );
      rod(p, [offset, -0.16, length + 0.53], [offset, -0.16, length + 0.69], 0.107, '#27322f');
    };
    for (let i = 0; i < 4; i++) {
      harness(-5.07 + i * 2.56, 1.04 + (i % 2) * 0.12, -0.12, 'pv');
      harness(-4.44 + i * 2.56, 1.4 - (i % 2) * 0.1, 0.09, 'pv');
    }
    const ac = part(scene, -6.8, 0.6, -1.05, 'ac', 2);
    ac.ref = 'AC1';
    ac.role = 'AC harness';
    const chain = [
      [0, 0, 0],
      [-0.74, 0, -0.1],
      [-1.16, -0.09, 0.09],
      [-1.5, -0.18, 0.65],
      [-1.57, -0.24, 1.39],
      [-1.34, -0.28, 2.01],
      [-0.96, -0.29, 2.81],
    ];
    for (let i = 1; i < chain.length; i++) rod(ac, chain[i - 1], chain[i], 0.121, '#36403c', 10);
    rod(ac, chain[chain.length - 1], [-0.68, -0.31, 3.47], 0.255, '#303c36', 10);
  }
}
export function blocksScene(scene: Scene, blocks: Block[] | undefined, selected: string) {
  const items = blocks?.length
    ? blocks.slice(0, 24)
    : [
        { id: 'input', label: 'Input' },
        { id: 'control', label: 'Control' },
        { id: 'output', label: 'Output' },
      ];
  const cols = items.length < 4 ? items.length : Math.ceil(Math.sqrt(items.length * 1.5));
  const rows = Math.ceil(items.length / cols);
  const w = 3.35,
    d = 2.0,
    W = cols * (w + 0.65) + 0.45,
    D = rows * (d + 0.95) + 0.35;
  const board = base(scene, W, D, { color: '#d1ded2', r: 0.23, thick: 0.11 });
  const nodes: V[] = [];
  for (let i = 0; i < items.length; i++) {
    const a = items[i],
      col = i % cols,
      row = Math.floor(i / cols);
    const x = (col - (cols - 1) / 2) * (w + 0.65),
      z = (row - (rows - 1) / 2) * (d + 0.95);
    const id = String(a.id ?? i),
      p = part(scene, x, 0, z, id);
    shadow(p, w, d);
    roundBox(
      p,
      0,
      0.035,
      0,
      w,
      0.52,
      d,
      0.115,
      selected === id ? '#a3b77d' : ['#6a917f', '#789d92', '#7f9a8a'][i % 3],
    );
    const text = String(a.label || a.name || a.title || id);
    const words = text.split(/\s+/),
      lines = [''];
    for (const word of words) {
      const prev = lines[lines.length - 1];
      if ((prev + ' ' + word).trim().length > 18 && prev) lines.push(word);
      else lines[lines.length - 1] = (prev + ' ' + word).trim();
    }
    lines
      .slice(0, 2)
      .forEach((v, j) =>
        print(
          p,
          0,
          0.565,
          (j - (Math.min(2, lines.length) - 1) / 2) * 0.44,
          v.slice(0, 23),
          Math.min(0.33, 4.5 / Math.max(1, v.length)),
          '#eff4e5',
          'center',
          true,
        ),
      );
    nodes.push([x, z]);
    if (i > 0 && col > 0)
      trace(
        board,
        [
          [nodes[i - 1][0] + w / 2, z],
          [x - w / 2, z],
        ],
        '#86a289',
        0.085,
      );
    if (row > 0)
      trace(
        board,
        [
          [x, z - d / 2],
          [x, z - d / 2 - 0.97],
        ],
        '#86a289',
        0.085,
      );
  }
  return { w: W + 0.6, d: D + 0.6, h: 1.1 };
}
