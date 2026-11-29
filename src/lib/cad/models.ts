import type {
  Art,
  Block,
  Bounds,
  DaqLayout,
  Feature,
  PartDetail,
  Piece,
  Scene,
  V,
  ViewerState,
} from './cad-types';
import type { BoardLayout, Placement } from './circuit-pcb';
import {
  base,
  blocksScene,
  box,
  cylinder,
  disk,
  enclosure,
  line,
  makePCB,
  outline,
  part,
  print,
  roundBox,
  shadow,
  trace,
} from './geometry';

export interface Model {
  scene: Scene;
  bounds: Bounds;
  details: PartDetail[];
  features: Feature[];
  unit: number;
  boardW: number;
  boardH: number;
}
function info(
  id: string,
  groupId: string,
  title: string,
  role: string,
  description: string,
  status: string,
): PartDetail {
  return { id, groupId, title, role, description, status, pins: [] };
}
const comments: Record<string, string> = {
  pv: 'Receives DC from one photovoltaic string. The source catalogue specifies four independent inputs. Connector series and internal layout need separate engineering.',
  mppt: 'Part of a proposed input stage that tracks the maximum-power point for a single solar input. The exact switching circuit and values are not in the catalogue.',
  transformer:
    'Illustrates magnetic energy transfer and isolation in the documented transformer topology. Turns ratio, core, insulation system and thermal limits need a detailed design.',
  ac: 'Part of a conceptual single-phase output and filtering stage. Ratings in the catalogue describe the complete product, not this individual component.',
  control:
    'Represents local measurements, control or service access. The inverter controller and commercial power-stage firmware are unspecified.',
  wifi: 'Illustrates a Wi-Fi telemetry interface. The catalogue confirms Wi-Fi, but does not identify the chipset, antenna or firmware.',
  enclosure:
    'Illustrates the external arrangement within a catalogue envelope of 396 × 270 × 45 mm. Cable geometry and internal hardware are proposed.',
  board:
    'Conceptual 350 × 230 mm design area for exploring internal placement. Component values, layer stack and power-stage routing require engineering.',
};
function physicalDetail(
  id: string,
  group: string,
  title: string,
  role: string,
  desc: string,
): PartDetail {
  return info(id, group, title, role, desc, 'Routed prototype geometry');
}
function extents(p: Piece) {
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  for (const f of p.faces)
    for (const pt of f.points)
      for (let j = 0; j < 3; j++) {
        lo[j] = Math.min(lo[j], pt[j]);
        hi[j] = Math.max(hi[j], pt[j]);
      }
  return hi.map((v, i) => (Number.isFinite(v) ? v - lo[i] : 0));
}
function turn(p: Piece, angle: number) {
  const a = (angle * Math.PI) / 180,
    c = Math.cos(a),
    s = Math.sin(a);
  const rotate = (v: V): V => [c * v[0] + s * v[2], v[1], -s * v[0] + c * v[2]];
  for (const f of p.faces) {
    f.points = f.points.map(rotate);
    f.n = rotate(f.n);
    f.centroid = rotate(f.centroid);
  }
  for (const art of p.art) {
    if (art.point) art.point = rotate(art.point);
    if (art.pts) art.pts = art.pts.map(rotate);
  }
  if (p.shadow && Math.abs(s) > 0.5) [p.shadow.w, p.shadow.d] = [p.shadow.d, p.shadow.w];
}
function labelConcept(scene: Scene, state: ViewerState, withPlacement: boolean) {
  const counts = new Map<string, number>();
  for (const p of scene) {
    if (!p.id && !p.ref && !p.family) continue;
    const group = p.id || 'enclosure',
      family = p.family || 'PART',
      n = (counts.get(family) || 0) + 1;
    counts.set(family, n);
    const id = p.ref || family + n,
      role = p.role || 'Mechanical feature';
    const [w, h, d] = extents(p);
    const detail = info(
      id,
      group,
      role,
      role,
      p.note || comments[group] || 'A conceptual part in the product study.',
      'Conceptual placement • values unverified',
    );
    if (withPlacement && p.layer >= 3 && group !== 'enclosure') {
      const override = state.conceptPlacements?.[id];
      const x = override?.x ?? 175 + p.x * 25,
        y = override?.y ?? 115 - p.z * 25,
        rotation = override?.rotation || 0;
      p.x = (x - 175) / 25;
      p.z = (115 - y) / 25;
      if (rotation) turn(p, rotation);
      detail.position = { x, y, rotation };
      detail.dimensions = {
        width: (rotation % 180 ? d : w) * 25,
        depth: (rotation % 180 ? w : d) * 25,
        height: h * 25,
      };
      p.physical = true;
    }
    p.detail = detail;
    p.id = id;
  }
}
function neoModel(state: ViewerState): Model {
  const scene: Scene = [],
    features: Feature[] = [];
  let bounds: Bounds = { w: 14.5, d: 9.7, h: 1.65 };
  if (state.mode === 'enclosure') {
    enclosure(scene, false);
    labelConcept(scene, state, false);
    bounds = { w: 16.35, d: 12.55, h: 2, ox: -0.6, oz: 0.48 };
  } else {
    makePCB(scene, { variant: state.variant, exploded: false, selected: state.selected });
    labelConcept(scene, state, true);
    for (const piece of scene) {
      if (piece.layer < 3) continue;
      const lift =
        piece.ref === 'HS1'
          ? 1.94
          : piece.ref === 'T1'
            ? 1.55
            : piece.family === 'L'
              ? 1.32
              : piece.family === 'C'
                ? 1.12
                : piece.family === 'J'
                  ? 1.02
                  : 0.79;
      piece.explode = { x: piece.x * 0.045, y: lift, z: piece.z * 0.045 };
    }
    const shell: Scene = [];
    enclosure(shell, true);
    labelConcept(shell, state, false);
    for (const p of shell) {
      p.explode = {
        x: p.ref === 'LID' ? -1.1 : 0,
        y: p.ref === 'LID' ? 2.45 : -1.3,
        z: p.ref === 'LID' ? -2.1 : 0,
        fade: p.opacity,
      };
      p.x -= p.explode.x;
      p.y -= p.explode.y;
      p.z -= p.explode.z;
    }
    scene.push(...shell);
    if (state.mode === 'exploded') bounds = { w: 15.9, d: 10.8, h: 5.4, oy: -1.6, oz: -0.67 };
    for (const [i, coordinates] of [
      [-6.53, -4.13],
      [6.53, -4.13],
      [-6.53, 4.13],
      [6.53, 4.13],
    ].entries()) {
      const det = info(
        'MH' + (i + 1),
        'board',
        'Mounting hole ' + (i + 1),
        'Mounting feature',
        'Conceptual attachment point for the proposed internal board. Verify fastener and clearances against a mechanical drawing.',
        'Conceptual geometry',
      );
      features.push({ detail: det, side: 'both', a: coordinates, b: coordinates, r: 0.28 });
    }
  }
  return {
    scene,
    bounds,
    details: [
      ...scene.flatMap((p) =>
        p.detail && (state.mode === 'exploded' || p.explode?.fade === undefined) ? [p.detail] : [],
      ),
      ...features.map((f) => f.detail),
    ],
    features,
    unit: 1 / 25,
    boardW: 350,
    boardH: 230,
  };
}
interface Pad {
  pin: string;
  net: string;
  x: number;
  y: number;
  w: number;
  h: number;
  drill: number;
  rect: boolean;
}
interface Mounted {
  ref: string;
  value: string;
  type: 'U' | 'R' | 'C' | 'J' | 'L' | 'D' | 'E' | 'Q' | 'M';
  x: number;
  y: number;
  w: number;
  d: number;
  h: number;
  rotation: number;
  footprint: string;
  mpn: string;
  label?: V;
  pads: Pad[];
  purpose?: string;
}
interface Physical {
  w: number;
  d: number;
  t: number;
  parts: Mounted[];
  tracks: { side: string; net: string; width: number; points: number[][] }[];
  vias: { x: number; y: number; hole: number; diameter: number; net: string }[];
  holes: { x: number; y: number; diameter: number }[];
  silk: number[][][];
  controller: boolean;
}
function fromPassive(b: BoardLayout): Physical {
  return {
    w: b.width,
    d: b.height,
    t: b.thickness,
    controller: false,
    parts: b.parts.map((p) => ({
      ref: p.ref,
      value: p.value,
      type: p.type,
      x: p.x,
      y: p.y,
      w: p.body[0],
      d: p.body[1],
      h: p.height,
      rotation: p.rotation || 0,
      footprint: p.footprint,
      mpn: p.mpn || '',
      label: p.label,
      purpose:
        p.type === 'J'
          ? p.source === 'External SPST contacts'
            ? 'The external normally-open switch ' +
              p.sim +
              ' connects across these two header pins.'
            : p.source === 'Auxiliary connector'
              ? 'Auxiliary two-pin connection to the named circuit nodes.'
              : p.sim === 'OUT'
                ? 'Measurement port for the selected output node and its ground reference.'
                : 'Connects the external source represented by ' + p.sim + ' to this circuit.'
          : undefined,
      pads: p.pads.map((v) => ({
        pin: String(v.pin),
        net: v.net,
        x: v.at[0],
        y: v.at[1],
        w: v.size[0],
        h: v.size[1],
        drill: v.drill,
        rect: v.shape === 'rect',
      })),
    })),
    tracks: b.tracks,
    vias: b.vias.map((v) => ({
      x: v.at[0],
      y: v.at[1],
      hole: v.drill,
      diameter: v.diameter,
      net: v.net,
    })),
    holes: b.holes.map((h) => ({ x: h.at[0], y: h.at[1], diameter: h.diameter })),
    silk: [],
  };
}
function fromDaq(b: DaqLayout): Physical {
  return {
    w: b.width,
    d: b.height,
    t: b.thickness,
    controller: true,
    parts: b.parts.map((p) => {
      const type = p.ref[0] as Mounted['type'];
      return {
        ref: p.ref,
        type,
        value: p.value,
        x: p.x,
        y: p.y,
        w: p.w,
        d: p.h,
        h: type === 'U' ? 1.75 : type === 'J' ? 8.54 : 0.95,
        rotation: p.rotation || 0,
        footprint: p.footprint || '',
        mpn: p.mpn || '',
        pads: p.pads.map((a) => ({
          pin: String(a.pin),
          net: a.net || 'NC',
          x: a.x,
          y: a.y,
          w: a.w,
          h: a.h,
          drill: a.hole,
          rect: a.shape === 'R',
        })),
      };
    }),
    holes: b.holes,
    vias: b.vias,
    tracks: b.tracks,
    silk: b.silkPaths || [],
  };
}
function physicalModel(b: Physical, selected?: string): Model {
  const scene: Scene = [],
    features: Feature[] = [],
    unit = 14 / Math.max(b.w, b.d);
  const pos = (pt: V): V => [(pt[0] - b.w / 2) * unit, (b.d / 2 - pt[1]) * unit];
  const depth = -b.t * unit;
  const board = base(scene, b.w * unit, b.d * unit, { thick: -depth, r: 0.004, color: '#0f5b41' });
  board.bores = [];
  board.art = [];
  const under: Piece = { ...board, art: [] };
  board.under = under.art;
  board.id = 'PCB1';
  board.detail = physicalDetail(
    'PCB1',
    'board',
    b.controller ? 'ACQ4 carrier' : 'Signal circuit board',
    'PCB substrate',
    'Two-layer, ' +
      b.t +
      ' mm substrate. Top and bottom copper have the same coordinates as the manufacturing export.',
  );
  board.detail.dimensions = { width: b.w, depth: b.d, height: b.t };
  for (const [i, h] of b.holes.entries()) {
    const [x, z] = pos([h.x, h.y]),
      r = (h.diameter * unit) / 2;
    board.bores.push({ x, z, r, plated: false });
    for (const [p, y] of [
      [board, 0.013],
      [under, depth - 0.013],
    ] as const) {
      disk(p, x, y, z, r, '#12392b');
      disk(p, x, y, z, r * 0.81, '#192226');
    }
    const d = physicalDetail(
      'MH' + (i + 1),
      'mechanical',
      'Mounting hole ' + (i + 1),
      'Non-plated hole',
      'An unplated ' + h.diameter + ' mm mechanical hole at (' + h.x + ', ' + h.y + ') mm.',
    );
    features.push({ detail: d, side: 'both', a: [x, z], b: [x, z], r });
  }
  for (const t of b.tracks) {
    const back = t.side === 'B',
      side = back ? 'B' : 'F',
      points = t.points.map(pos);
    trace(
      back ? under : board,
      points,
      selected === 'net:' + t.net ? '#e1de82' : '#45886a',
      t.width * unit,
      back ? depth - 0.006 : 0.006,
    );
    const d = physicalDetail(
      'net:' + t.net,
      'routing',
      t.net + ' net',
      'Copper trace',
      'This ' +
        t.width +
        ' mm trace is on ' +
        (back ? 'B.Cu' : 'F.Cu') +
        '. Select the opposite face to inspect crossings and vias.',
    );
    for (let i = 1; i < points.length; i++)
      features.push({
        detail: { ...d, segment: { side, from: t.points[i - 1], to: t.points[i] } },
        net: t.net,
        side,
        a: points[i - 1],
        b: points[i],
        r: (t.width * unit) / 2,
      });
  }
  for (const [i, v] of b.vias.entries()) {
    const [x, z] = pos([v.x, v.y]);
    board.bores.push({ x, z, r: (v.hole * unit) / 2, plated: true });
    for (const [p, y] of [
      [board, 0.015],
      [under, depth - 0.015],
    ] as const) {
      disk(p, x, y, z, (v.diameter * unit) / 2, '#689476');
      disk(p, x, y, z, (v.hole * unit) / 2, '#244534');
    }
    const d = physicalDetail(
      'via:' + String(i + 1),
      'routing',
      'Via ' + (i + 1) + ' · ' + v.net,
      'Plated interconnect',
      v.diameter +
        ' mm copper land with a ' +
        v.hole +
        ' mm plated drill connecting both layers on ' +
        v.net +
        '.',
    );
    features.push({
      detail: d,
      net: v.net,
      side: 'both',
      a: [x, z],
      b: [x, z],
      r: (v.diameter * unit) / 2,
    });
  }
  for (const item of b.parts) {
    const [x, z] = pos([item.x, item.y]),
      p = part(scene, x, 0, z, item.ref),
      w = item.w * unit,
      d = item.d * unit,
      h = item.h * unit;
    p.physical = true;
    p.family = item.type;
    shadow(p, w, d);
    const roles = {
      R: 'Resistor',
      C: 'Capacitor',
      J: 'Pin header',
      U: 'Microcontroller',
      L: 'Inductor',
      D: 'Diode',
      E: 'Red LED',
      Q: 'NPN transistor',
      M: 'N-channel MOSFET',
    };
    const desc =
      item.purpose ||
      {
        L: 'Stores energy in its magnetic field. The two pad assignments match the circuit model.',
        D: 'Silicon junction diode. Use the pin map and band marking to verify orientation.',
        E: 'Red indicator LED with a polarized land pattern. Its output depends on forward current.',
        M: 'Three-terminal N-channel MOSFET. Pin 1 is the gate, pin 2 the source and pin 3 the drain. The pin map follows the PCB footprint.',
        Q: 'Three-terminal NPN bipolar transistor. Its base, emitter and collector land assignments follow the selected device.',
        R: b.controller
          ? 'A series resistor in the conditioned analog-input RC filter.'
          : 'A two-terminal resistance between the named schematic nodes.',
        C: b.controller
          ? item.ref === 'C5' || item.ref === 'C6'
            ? 'Local supply decoupling for the controller.'
            : 'Shunts high-frequency signals in the analog-input RC filter.'
          : 'A non-polar ceramic capacitor between the assigned nodes.',
        U: 'ATtiny1614 samples four conditioned analog inputs, exposes serial telemetry and supports UPDI programming.',
        J:
          item.ref === 'J1'
            ? 'Six-pin connector for four conditioned analog inputs and their common reference.'
            : 'Power, ground, UPDI programming and serial data connector.',
      }[item.type];
    p.detail = physicalDetail(
      item.ref,
      b.controller ? 'controller' : 'circuit',
      item.ref + ' · ' + roles[item.type],
      roles[item.type],
      desc,
    );
    Object.assign(p.detail, {
      value: item.mpn && item.value !== item.mpn ? item.value + ' / ' + item.mpn : item.value,
      footprint: item.footprint,
      position: { x: item.x, y: item.y, rotation: item.rotation },
      dimensions: { width: item.w, depth: item.d, height: item.h },
      pins: item.pads.map((p) => ({ pin: p.pin, net: p.net })),
    });
    for (const pad of item.pads) {
      const [px, pz] = pos([pad.x, pad.y]),
        pw = pad.w * unit,
        pd = pad.h * unit;
      if (pad.drill) board.bores.push({ x: px, z: pz, r: (pad.drill * unit) / 2, plated: true });
      for (const [surface, y] of (pad.drill
        ? [
            [board, 0.02],
            [under, depth - 0.02],
          ]
        : [[board, 0.02]]) as [Piece, number][]) {
        if (pad.rect)
          surface.art.push({
            color: '#bdad7f',
            solid: true,
            pts: [
              [px - pw / 2, y, pz - pd / 2],
              [px + pw / 2, y, pz - pd / 2],
              [px + pw / 2, y, pz + pd / 2],
              [px - pw / 2, y, pz + pd / 2],
            ],
          });
        else disk(surface, px, y, pz, pw / 2, '#bdad7f');
        if (pad.drill) disk(surface, px, y, pz, pad.drill * unit * 0.47, '#7f8d81');
      }
      const det = physicalDetail(
        item.ref + '.' + pad.pin,
        item.ref,
        'Pad ' + item.ref + '.' + pad.pin + ' · ' + pad.net,
        'Electrical pad',
        'Pin ' +
          pad.pin +
          ' on ' +
          item.ref +
          ' connects to ' +
          pad.net +
          '. Land dimensions ' +
          pad.w +
          ' × ' +
          pad.h +
          ' mm' +
          (pad.drill ? ', drill ' + pad.drill + ' mm.' : '.'),
      );
      det.pins = [{ pin: pad.pin, net: pad.net }];
      features.push({
        detail: det,
        net: pad.net,
        side: pad.drill ? 'both' : 'F',
        a: [px, pz],
        b: [px, pz],
        r: Math.min(pw, pd) * 0.49,
      });
    }
    if (item.type === 'U') {
      for (const pad of item.pads) {
        const [px, pz] = pos([pad.x, pad.y]);
        const dx = px - x,
          dz = pz - z;
        box(
          p,
          dx,
          0.05 * unit,
          dz,
          pad.w * unit * 0.78,
          0.3 * unit,
          pad.h * unit * 0.72,
          '#b2c2b4',
        );
      }
      roundBox(p, 0, 0.3 * unit, 0, w, h - 0.3 * unit, d, 0.22 * unit, '#191e20', '#111718');
      const pin1 = pos([item.pads[0].x, item.pads[0].y]);
      disk(
        p,
        Math.sign(pin1[0] - x) * w * 0.3,
        h + 0.003,
        Math.sign(pin1[1] - z) * d * 0.35,
        0.3 * unit,
        '#a7b6a5',
      );
      print(p, 0, h + 0.006, 0, '1614', Math.min(w, d) * 0.26, '#c1ccbd', 'center', true);
    } else if (item.type === 'J') {
      for (const pad of item.pads) {
        const [px, pz] = pos([pad.x, pad.y]);
        roundBox(
          p,
          px - x,
          0.04 * unit,
          pz - z,
          2.53 * unit,
          2.48 * unit,
          2.53 * unit,
          0.17 * unit,
          '#242b2a',
          '#151d1c',
        );
        box(p, px - x, 2.49 * unit, pz - z, 0.64 * unit, 6 * unit, 0.64 * unit, '#cdb57d');
      }
    } else if (item.type === 'Q' || item.type === 'M') {
      for (const pad of item.pads) {
        const [px, pz] = pos([pad.x, pad.y]);
        box(
          p,
          px - x,
          0.04 * unit,
          pz - z,
          pad.w * unit * 0.63,
          0.27 * unit,
          pad.h * unit * 0.68,
          '#bac9c4',
        );
      }
      roundBox(p, 0, 0.23 * unit, 0, w, h - 0.22 * unit, d, 0.14 * unit, '#364143', '#1e282a');
      const pin = pos([item.pads[0].x, item.pads[0].y]);
      disk(
        p,
        Math.sign(pin[0] - x) * w * 0.31,
        h + 0.01,
        Math.sign(pin[1] - z) * d * 0.31,
        Math.min(w, d) * 0.085,
        '#999e96',
      );
    } else if (item.type === 'L') {
      box(p, 0, 0.03 * unit, 0, w, h * 0.43, d, '#c4c8bb');
      roundBox(p, 0, h * 0.17, 0, w * 0.89, h * 0.85, d * 0.96, 0.16 * unit, '#5e6160', '#494743');
      print(p, 0, h * 1.03, 0, 'L', Math.min(w, d) * 0.4, '#b8b7a9');
    } else if (item.type === 'E' || item.type === 'D') {
      box(p, 0, 0.03 * unit, 0, w, h * 0.3, d, '#b9beb2');
      roundBox(
        p,
        0,
        h * 0.24,
        0,
        w * 0.83,
        h * 0.76,
        d * 0.86,
        0.11 * unit,
        item.type === 'E' ? '#ed6358' : '#38393b',
      );
      const pad = item.pads[0];
      const [markX, markZ] = pos([pad.x, pad.y]);
      const dx = markX - x,
        dz = markZ - z;
      box(
        p,
        Math.sign(dx) * w * 0.28,
        h + 0.003,
        Math.sign(dz) * d * 0.28,
        Math.abs(dx) > Math.abs(dz) ? w * 0.088 : w * 0.72,
        0.014,
        Math.abs(dx) > Math.abs(dz) ? d * 0.72 : d * 0.088,
        item.type === 'E' ? '#b83238' : '#d3cfc2',
      );
    } else {
      box(p, 0, 0.035 * unit, 0, w, h, d, '#bec5b8');
      const horizontal = w >= d;
      box(
        p,
        0,
        0.07 * unit,
        0,
        horizontal ? w * 0.64 : w,
        h,
        horizontal ? d : d * 0.64,
        item.type === 'R' ? '#272a28' : '#b38a51',
      );
    }
    if (item.label) {
      const [lx, lz] = pos(item.label);
      print(board, lx, 0.031, lz, item.ref, 0.83 * unit, '#d4dfbf', 'center', true);
    }
    if (selected === item.ref)
      outline(board, x, z, w + 0.31, d + 0.26, 0.06, '#d3e98b', 0.053, 0.04);
  }
  for (const path of b.silk) trace(board, path.map(pos), '#cadbb5', 0.18 * unit, 0.031);
  const all = scene
    .flatMap((p) => (p.detail ? [p.detail] : []))
    .concat(features.map((f) => f.detail));
  return {
    scene,
    features,
    details: [...new Map(all.map((d) => [d.id, d])).values()],
    unit,
    boardW: b.w,
    boardH: b.d,
    bounds: { w: b.w * unit + 0.18, d: b.d * unit + 0.18, h: 8.6 * unit },
  };
}
export function makeModel(state: ViewerState): Model {
  if (state.mode === 'controller' && state.controllerLayout)
    return physicalModel(fromDaq(state.controllerLayout), state.selected);
  if (state.mode === 'circuit' && state.layout)
    return physicalModel(fromPassive(state.layout), state.selected);
  if (['pcb', 'exploded', 'enclosure'].includes(state.mode || 'pcb')) return neoModel(state);
  const scene: Scene = [],
    bounds: Bounds =
      state.mode === 'blocks'
        ? blocksScene(scene, state.blocks, state.selected || '')
        : { w: 12, d: 8, h: 1 };
  for (const p of scene)
    if (p.id) {
      const item = state.blocks?.find((b) => b.id === p.id);
      p.detail = info(
        p.id,
        p.id,
        item?.label || item?.title || item?.name || p.id,
        'Functional block',
        item?.description || 'Functional block proposed from the project specification.',
        'Architecture diagram',
      );
    }
  return {
    scene,
    bounds,
    details: scene.flatMap((p) => (p.detail ? [p.detail] : [])),
    features: [],
    unit: 0,
    boardW: 0,
    boardH: 0,
  };
}
export function mechanicalDetail(state: ViewerState): PartDetail | null {
  const mesh = state.mesh,
    v = mesh?.positions;
  if (!v?.length) return null;
  const low = [Infinity, Infinity, Infinity],
    high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < v.length; i++) {
    const k = i % 3;
    low[k] = Math.min(low[k], v[i]);
    high[k] = Math.max(high[k], v[i]);
  }
  const d = info(
    mesh?.id || 'MESH',
    'mechanical',
    mesh?.name || 'Mechanical solid',
    'Printable mesh',
    'The preview and STL export use the same ' +
      Math.floor(v.length / 9).toLocaleString('en-US') +
      ' oriented triangles. Dimensions are the actual mesh bounds in millimetres.',
    'Parametric prototype geometry',
  );
  d.dimensions = { width: high[0] - low[0], depth: high[1] - low[1], height: high[2] - low[2] };
  return d;
}
export function getViewerParts(state: ViewerState = {}): PartDetail[] {
  if (state.mode === 'mechanical') {
    const d = mechanicalDetail(state);
    return d ? [d] : [];
  }
  return makeModel(state).details;
}
export function checkConceptPlacement(state: ViewerState, id: string, place: Placement) {
  if (
    (place.x !== undefined && !Number.isFinite(place.x)) ||
    (place.y !== undefined && !Number.isFinite(place.y)) ||
    ![0, 90, 180, 270].includes(place.rotation ?? 0)
  )
    return { ok: false, reason: 'Use finite coordinates and a 90-degree rotation increment.' };
  const candidates = getViewerParts({
    ...state,
    mode: 'pcb',
    conceptPlacements: {
      ...state.conceptPlacements,
      [id]: { ...state.conceptPlacements?.[id], ...place },
    },
  });
  const part = candidates.find((p) => p.id === id);
  if (!part?.position || !part.dimensions)
    return { ok: false, reason: 'Choose a movable board component.' };
  const d = part.dimensions,
    u = part.position;
  if (
    u.x - d.width / 2 < 1.5 ||
    u.x + d.width / 2 > 348.5 ||
    u.y - d.depth / 2 < 1.5 ||
    u.y + d.depth / 2 > 228.5
  )
    return { ok: false, reason: 'The component would overhang the conceptual board.' };
  for (const p of candidates) {
    if (p === part || !p.position || !p.dimensions) continue;
    if (
      Math.abs(u.x - p.position.x) < (d.width + p.dimensions.width) / 2 - 0.05 &&
      Math.abs(u.y - p.position.y) < (d.depth + p.dimensions.depth) / 2 - 0.05
    )
      return { ok: false, reason: 'The component would overlap ' + p.id + '.' };
  }
  return { ok: true, reason: '' };
}
