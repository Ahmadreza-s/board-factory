import earcut from 'earcut';
export interface CaseParameters {
  width: number;
  depth: number;
  height: number;
  wall: number;
}
export type CasePart = 'base' | 'lid' | 'cavity' | 'core';
export interface Solid {
  positions: Float32Array;
  color: string;
}
type Point = [number, number];
type V3 = [number, number, number];
type Loop = Point[];
export type MountPost = { x: number; y: number; r: number; pilot: number };
const stockMounts: MountPost[] = [
  [27.5, 15.5],
  [-27.5, 15.5],
  [-27.5, -15.5],
  [27.5, -15.5],
].map(([x, y]) => ({ x, y, r: 3.2, pilot: 1.25 }));
type Post = { x: number; y: number; top: number; r: number; pilot: number };
type FileMap = Record<string, string | Uint8Array>;

export const defaultCase = { width: 396, depth: 270, height: 45, wall: 3 };
export const caseParts: Record<CasePart, string> = {
  base: 'Housing base',
  lid: 'Cover plate',
  cavity: 'Cavity tool',
  core: 'Core tool',
};
export const limits = { width: [100, 500], depth: [75, 400], height: [20, 95], wall: [2, 5] };
export function caseValues(values: Partial<CaseParameters> = {}): CaseParameters {
  return Object.fromEntries(
    Object.entries(limits).map(([name, [min, max]]) => {
      const key = name as keyof CaseParameters;
      const value = Number(values[key]);
      return [key, Math.max(min, Math.min(max, Number.isFinite(value) ? value : defaultCase[key]))];
    }),
  ) as unknown as CaseParameters;
}
const circle = (x: number, y: number, r: number, n = 28): Loop =>
  Array.from({ length: n }, (_, i) => [
    x + r * Math.cos((2 * Math.PI * i) / n),
    y + r * Math.sin((2 * Math.PI * i) / n),
  ]);
function rectangle(width: number, depth: number, r: number): Loop {
  const points: Loop = [];
  for (let corner = 0; corner < 4; corner++) {
    const x = corner === 0 || corner === 3 ? 1 : -1,
      y = corner < 2 ? 1 : -1;
    for (let i = 0; i <= 8; i++) {
      const angle = ((corner + i / 8) * Math.PI) / 2;
      points.push([
        x * (width / 2 - r) + r * Math.cos(angle),
        y * (depth / 2 - r) + r * Math.sin(angle),
      ]);
    }
  }
  return points;
}
function meshBuilder() {
  const vertices: number[] = [];
  const face = (a: V3, b: V3, c: V3) => vertices.push(...a, ...b, ...c);
  function plane(loop: Loop, holes: Loop[], z: number, up = true) {
    const loops = [loop, ...holes],
      points = loops.flat(),
      starts: number[] = [];
    let n = loop.length;
    holes.forEach((h) => {
      starts.push(n);
      n += h.length;
    });
    const idx = earcut(points.flat(), starts);
    for (let i = 0; i < idx.length; i += 3) {
      const [a, b, c] = idx.slice(i, i + 3).map((j) => [...points[j], z] as V3);
      const normal = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (Math.abs(normal) > 1e-9) {
        if (normal > 0 === up) face(a, b, c);
        else face(a, c, b);
      }
    }
  }
  function side(bottom: Loop, top: Loop, z0: number, z1: number, inner = false) {
    bottom.forEach((p, i) => {
      const j = (i + 1) % bottom.length,
        a: V3 = [...p, z0],
        b: V3 = [...bottom[j], z0],
        c: V3 = [...top[j], z1],
        d: V3 = [...top[i], z1];
      if (inner) {
        face(a, c, b);
        face(a, d, c);
      } else {
        face(a, b, c);
        face(a, c, d);
      }
    });
  }
  return {
    plane,
    side,
    finish: () => ({ positions: new Float32Array(vertices), color: '#79978e' }),
  };
}
export function makeCaseMesh(
  part: CasePart,
  values: Partial<CaseParameters>,
  boardPosts: MountPost[] = stockMounts,
): Solid {
  if (!(part in caseParts)) throw new Error('Unknown mechanical part.');
  const { width: w, depth: d, height: h, wall: t } = caseValues(values);
  const m = meshBuilder(),
    shellH = h - t,
    floor = t,
    draft = Math.tan(Math.PI / 180);
  const outer = (z: number) =>
    rectangle(w - 2 * (shellH - z) * draft, d - 2 * (shellH - z) * draft, 7);
  const inner = (z: number) =>
    rectangle(w - 2 * t - 2 * (shellH - z) * draft, d - 2 * t - 2 * (shellH - z) * draft, 7 - t);
  const offsets = (a: number, b: number): Loop => [
    [a, b],
    [-a, b],
    [-a, -b],
    [a, -b],
  ];
  const posts = offsets(w / 2 - t - 7.5, d / 2 - t - 7.5).map(([x, y]) => ({
    x,
    y,
    top: shellH,
    r: 3.6,
    pilot: 1.3,
  }));
  const mounts = boardPosts.map((p) => ({ ...p, top: floor + 5 }));
  const all = [...posts, ...mounts];
  const post = (p: Post, z: number) => circle(p.x, p.y, p.r + (p.top - z) * draft);
  const hole = (p: Post) => circle(p.x, p.y, p.pilot);
  const border = rectangle(w + 28, d + 28, 6),
    plate = 7,
    moldH = shellH + plate;
  const regs = [
    [-w / 2 - 6.2, -d / 2 - 6.8],
    [w / 2 + 6.2, d / 2 + 6.8],
    [-w / 2 - 6.4, d / 2 + 4.5],
  ];
  const register = (r: number) => regs.map(([x, y]) => circle(x, y, r));
  if (part === 'base') {
    m.plane(outer(0), all.map(hole), 0, false);
    m.side(outer(0), outer(shellH), 0, shellH);
    m.plane(outer(shellH), [inner(shellH)], shellH);
    m.side(inner(floor), inner(shellH), floor, shellH, true);
    m.plane(
      inner(floor),
      all.map((p) => post(p, floor)),
      floor,
    );
    all.forEach((p) => {
      m.side(post(p, floor), post(p, p.top), floor, p.top);
      m.plane(post(p, p.top), [hole(p)], p.top);
      m.side(hole(p), hole(p), 0, p.top, true);
    });
  } else if (part === 'lid') {
    const outline = outer(shellH),
      holes = posts.map((p) => circle(p.x, p.y, 1.7));
    m.plane(outline, holes, 0, false);
    m.plane(outline, holes, t);
    m.side(outline, outline, 0, t);
    holes.forEach((a) => m.side(a, a, 0, t, true));
  } else if (part === 'cavity') {
    const sockets = register(2.7);
    m.plane(border, [], 0, false);
    m.side(border, border, 0, moldH);
    m.plane(border, [outer(shellH), ...sockets], moldH);
    m.plane(outer(0), [], plate);
    m.side(outer(0), outer(shellH), plate, moldH, true);
    sockets.forEach((a) => {
      m.plane(a, [], moldH - 4.5);
      m.side(a, a, moldH - 4.5, moldH, true);
    });
  } else {
    // The upper tool prints inverted, with its flat back on the print bed.
    // It is flipped about the Y axis when fitted to the cavity half.
    const gate = [
      circle(-w / 2 + t / 2, 4, Math.min(t / 2 - 0.25, 1.8)),
      circle(w / 2 - t / 2, -4, 0.65),
    ];
    const pins = register(2.45);
    m.plane(border, gate, 0, false);
    m.side(border, border, 0, plate);
    m.plane(border, [inner(shellH), ...gate, ...pins], plate);
    gate.forEach((a) => m.side(a, a, 0, plate, true));
    pins.forEach((a) => {
      m.side(a, a, plate, plate + 4);
      m.plane(a, [], plate + 4);
    });
    const tip = plate + shellH - floor;
    m.side(inner(shellH), inner(floor), plate, tip);
    m.plane(
      inner(floor),
      all.map((p) => post(p, floor)),
      tip,
    );
    all.forEach((p) => {
      const stop = plate + shellH - p.top,
        a = post(p, p.top),
        b = post(p, floor);
      m.plane(a, [], stop);
      m.side(a, b, stop, tip, true);
    });
  }
  const mesh = m.finish();
  if (part === 'core') {
    for (let i = 0; i < mesh.positions.length; i += 9) {
      const v = mesh.positions;
      v[i] *= -1;
      v[i + 3] *= -1;
      v[i + 6] *= -1;
      for (let j = 0; j < 3; j++) {
        const a = v[i + 3 + j];
        v[i + 3 + j] = v[i + 6 + j];
        v[i + 6 + j] = a;
      }
    }
  }
  return mesh;
}
export function binarySTL(mesh: Solid, name = 'Board Factory') {
  const p = mesh.positions,
    out = new Uint8Array(84 + (p.length / 9) * 50),
    v = new DataView(out.buffer);
  out.set(new TextEncoder().encode(name).slice(0, 80));
  v.setUint32(80, p.length / 9, true);
  for (let i = 0, o = 84; i < p.length; i += 9, o += 50) {
    const a = [p[i + 3] - p[i], p[i + 4] - p[i + 1], p[i + 5] - p[i + 2]],
      b = [p[i + 6] - p[i], p[i + 7] - p[i + 1], p[i + 8] - p[i + 2]];
    const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
      len = Math.hypot(...n);
    n.forEach((x, j) => v.setFloat32(o + 4 * j, x / len, true));
    for (let j = 0; j < 9; j++) v.setFloat32(o + 12 + 4 * j, p[i + j], true);
  }
  return out;
}
export function mechanicalFiles(
  values: Partial<CaseParameters>,
  boardPosts: MountPost[] = stockMounts,
): FileMap {
  const v = caseValues(values);
  const files: FileMap = {
    'mechanical/parameters.json': JSON.stringify(
      {
        units: 'mm',
        ...v,
        draftDegrees: 1,
        pcb: { origin: 'Case centre, top view', standoffMm: 5, posts: boardPosts },
        revision: 'P0',
      },
      null,
      2,
    ),
    'mechanical/README.txt': `Board Factory / MECHANICAL P0 / millimetres\nEnvelope: ${v.width} x ${v.depth} x ${v.height} mm. Wall and lid: ${v.wall} mm.\nbase.stl and lid.stl are prototype solids. Four case screw posts, ${boardPosts.length} internal board posts matching the applied PCB mounting plan. Model includes a one-degree draw. Set slicer units to mm; print at 100%. Check the full bounding box (tooling is 28 mm wider and deeper than the case).\ncavity.stl + core.stl are a prototype cold-casting tool for the base. Flip the printed core about its Y axis, match the three asymmetric keys, and check register and clearance in a dry fit. One fill opening and one vent are present. Pilot holes are drilled after casting. Validate material, release, venting and shrinkage on a test casting; embedded bores and clearance require checking. Lid is a separate directly printable part.\nThis is an editable mechanical envelope for fit checks. Power PCB mounts, cable penetrations, heat dissipation, creepage, seals, and enclosure qualification remain open engineering items. There is no IP rating or approved mains use. Do not infer the commercial case tooling from this design.\n`,
  };
  files['mechanical/case.scad'] = caseSource(v, boardPosts);
  for (const key of Object.keys(caseParts) as CasePart[])
    files['mechanical/' + key + '.stl'] = binarySTL(
      makeCaseMesh(key, v, boardPosts),
      'Board Factory ' + key + ' | mm',
    );
  return files;
}

export function threeMF(
  part: CasePart,
  values: Partial<CaseParameters>,
  zip: (files: FileMap) => Uint8Array,
  boardPosts: MountPost[] = stockMounts,
) {
  const mesh = makeCaseMesh(part, values, boardPosts),
    p = mesh.positions,
    points: number[][] = [],
    faces: number[][] = [],
    index = new Map<string, number>();
  let minX = Infinity,
    minY = Infinity;
  for (let i = 0; i < p.length; i += 3) {
    minX = Math.min(minX, p[i]);
    minY = Math.min(minY, p[i + 1]);
  }
  for (let i = 0; i < p.length; i += 9) {
    const face: number[] = [];
    for (let j = 0; j < 9; j += 3) {
      const v = [p[i + j] - minX, p[i + j + 1] - minY, p[i + j + 2]].map((x) =>
        Number(x.toFixed(5)),
      );
      const key = v.join(',');
      if (!index.has(key)) {
        index.set(key, points.length);
        points.push(v);
      }
      face.push(index.get(key)!);
    }
    faces.push(face);
  }
  const model =
    '<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><metadata name="Title">Board Factory ' +
    part +
    '</metadata><resources><object id="1" type="model" name="' +
    part +
    '"><mesh><vertices>' +
    points.map(([x, y, z]) => '<vertex x="' + x + '" y="' + y + '" z="' + z + '"/>').join('') +
    '</vertices><triangles>' +
    faces.map(([a, b, c]) => '<triangle v1="' + a + '" v2="' + b + '" v3="' + c + '"/>').join('') +
    '</triangles></mesh></object></resources><build><item objectid="1"/></build></model>';
  return zip({
    '[Content_Types].xml':
      '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>',
    '_rels/.rels':
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel" Target="/3D/3dmodel.model"/></Relationships>',
    '3D/3dmodel.model': model,
  });
}
export function caseSource(values: Partial<CaseParameters>, boardPosts: MountPost[] = stockMounts) {
  const v = caseValues(values);
  return `// Board Factory P0 — parametrically editable fit prototype; dimensions in millimetres.
part = "base";  // base, lid, cavity, core
w = ${v.width}; d = ${v.depth}; height = ${v.height}; t = ${v.wall};
shellH=height-t; plate=7; draft=tan(1); eps=0.015; $fn=40;
function four(a,b)=[[a,b],[-a,b],[-a,-b],[a,-b]];
caseposts=four(w/2-t-7.5,d/2-t-7.5);
boardposts=${JSON.stringify(boardPosts.map((p) => [p.x, p.y, p.r, p.pilot]))};
keys=[[-w/2-6.2,-d/2-6.8],[w/2+6.2,d/2+6.8],[-w/2-6.4,d/2+4.5]];
module rounded(W,D,R) { offset(r=R) square([W-2*R,D-2*R],center=true); }
module ringSlice(z,inside=false) {
  f=inside?t:0;
  translate([0,0,z]) linear_extrude(eps)
    rounded(w-2*f-2*(shellH-z)*draft,d-2*f-2*(shellH-z)*draft,7-f);
}
module tapered(z0,z1,inside=false) { hull() {ringSlice(z0,inside);ringSlice(z1-eps,inside);} }
module post(p,top,r) {
  translate([p[0],p[1],t-eps]) cylinder(h=top-t+eps,r1=r+(top-t)*draft,r2=r);
}
module postset() {
  for(p=caseposts)post(p,shellH,3.6);
  for(p=boardposts)post(p,t+5,p[2]);
}
module base() { difference(){
  union(){difference(){tapered(0,shellH);tapered(t,shellH+eps,true);} postset();}
  for(p=caseposts)translate([p[0],p[1],-eps]) cylinder(h=shellH+2*eps,r=1.3);
  for(p=boardposts)translate([p[0],p[1],-eps]) cylinder(h=t+5+2*eps,r=p[3]);
}}
module lid(){difference(){linear_extrude(t)rounded(w,d,7);
  for(p=caseposts)translate([p[0],p[1],-eps]) cylinder(h=t+2*eps,r=1.7);
}}
module toolPlate(h){linear_extrude(h)rounded(w+28,d+28,6);}
module cavity(){difference(){
  toolPlate(plate+shellH);
  translate([0,0,plate])tapered(0,shellH+eps);
  for(p=keys)translate([p[0],p[1],plate+shellH-4.5]) cylinder(h=4.5+eps,r=2.7);
}}
module core(){rotate([0,180,0]) translate([0,0,-shellH-plate]) union(){
  difference(){
    translate([0,0,shellH])toolPlate(plate);
    translate([-w/2+t/2,4,shellH-eps])cylinder(h=plate+2*eps,r=min(t/2-.25,1.8));
    translate([w/2-t/2,-4,shellH-eps])cylinder(h=plate+2*eps,r=.65);
  }
  difference(){tapered(t,shellH+eps,true);postset();}
  for(p=keys)translate([p[0],p[1],shellH-4])cylinder(h=4+eps,r=2.45);
}}
if(part=="base")base();else if(part=="lid")lid();else if(part=="cavity")cavity();else if(part=="core")core();
`;
}
