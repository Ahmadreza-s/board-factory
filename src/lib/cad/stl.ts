import { clamp, normal } from './geometry';
import type { Bounds, StlMesh, V } from './cad-types';
export interface StlModel {
  faces: { points: V[]; n: V; rgb: V }[];
  bounds: Bounds;
}
export function mechanicalScene(mesh?: StlMesh | null): StlModel {
  const verts = mesh?.positions;
  const result: StlModel = { faces: [], bounds: { w: 10, d: 7, h: 1 } };
  if (!verts?.length || verts.length % 9) return result;
  const low = [Infinity, Infinity, Infinity],
    high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < verts.length; i++) {
    const k = i % 3;
    if (!Number.isFinite(verts[i])) return result;
    low[k] = Math.min(low[k], verts[i]);
    high[k] = Math.max(high[k], verts[i]);
  }
  const span = high.map((v, i) => v - low[i]),
    unit = 14 / (Math.max(...span) || 1);
  const x0 = (low[0] + high[0]) / 2,
    y0 = (low[1] + high[1]) / 2;
  const color = /^#[0-9a-f]{6}$/i.test(mesh?.color || '')
    ? parseInt(mesh!.color!.slice(1), 16)
    : 0x8ca59a;
  result.bounds = {
    w: Math.max(0.2, span[0] * unit),
    d: Math.max(0.2, span[1] * unit),
    h: Math.max(0.03, span[2] * unit),
  };
  const convert = (i: number) => [
    (verts[i] - x0) * unit,
    (verts[i + 2] - low[2]) * unit,
    -(verts[i + 1] - y0) * unit,
  ];
  for (let i = 0; i < verts.length; i += 9) {
    const points = [convert(i), convert(i + 3), convert(i + 6)],
      n = normal(points[0], points[1], points[2]);
    const light = 0.73 + 0.37 * n[1] - 0.18 * n[0] - 0.12 * n[2];
    const rgb = [color >> 16, (color >> 8) & 255, color & 255].map((v) =>
      Math.min(255, Math.round(v * light)),
    );
    result.faces.push({ points, n, rgb });
  }
  return result;
}
// A depth buffer preserves thin walls, bores and concavities in the exact STL mesh.
export function drawMechanical(
  ctx: CanvasRenderingContext2D,
  buffer: HTMLCanvasElement,
  model: StlModel,
  project: (x: number, y: number, z: number) => V,
  depth: (x: number, y: number, z: number) => number,
  w: number,
  h: number,
  scale: number,
  dpr: number,
) {
  const ratio = Math.min(Math.max(1.45, dpr), 1.75, 1600 / w, 1100 / h);
  const W = Math.max(1, Math.round(w * ratio)),
    H = Math.max(1, Math.round(h * ratio));
  if (buffer.width !== W || buffer.height !== H) {
    buffer.width = W;
    buffer.height = H;
  }
  const surface = buffer.getContext('2d');
  if (!surface) return;
  const pixels = surface.createImageData(W, H),
    data = pixels.data;
  const depths = new Float32Array(W * H);
  depths.fill(-Infinity);
  for (const face of model.faces) {
    if (depth(face.n[0], face.n[1], face.n[2]) < 1e-5) continue;
    const [a, b, c] = face.points.map((v) => {
      const [x, y] = project(v[0], v[1], v[2]);
      return [x * ratio, y * ratio, depth(v[0], v[1], v[2]) * scale * ratio];
    });
    const x1 = b[0] - a[0],
      y1 = b[1] - a[1],
      x2 = c[0] - a[0],
      y2 = c[1] - a[1];
    const det = x1 * y2 - y1 * x2;
    if (Math.abs(det) < 1e-7) continue;
    const minX = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))),
      maxX = Math.min(W - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
    const minY = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))),
      maxY = Math.min(H - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
    const inv = 1 / det,
      dz1 = b[2] - a[2],
      dz2 = c[2] - a[2],
      color = face.rgb;
    for (let yi = minY; yi <= maxY; yi++) {
      const yy = yi + 0.5 - a[1];
      let u = ((minX + 0.5 - a[0]) * y2 - yy * x2) * inv,
        v = (x1 * yy - y1 * (minX + 0.5 - a[0])) * inv;
      const du = y2 * inv,
        dv = -y1 * inv;
      for (let xi = minX; xi <= maxX; xi++, u += du, v += dv) {
        if (u < -0.000001 || v < -0.000001 || u + v > 1.000001) continue;
        const idx = yi * W + xi,
          z = a[2] + u * dz1 + v * dz2;
        if (z <= depths[idx]) continue;
        depths[idx] = z;
        const o = idx * 4;
        data[o] = color[0];
        data[o + 1] = color[1];
        data[o + 2] = color[2];
        data[o + 3] = 255;
      }
    }
  }
  // Short-range screen-space contact shading reveals recesses and the floor of the mould.
  const step = Math.max(2, Math.round(4 * ratio));
  for (let y = step; y < H - step; y++)
    for (let x = step; x < W - step; x++) {
      const i = y * W + x,
        z = depths[i];
      if (z === -Infinity) continue;
      const near = Math.max(depths[i - step], depths[i - step * W], depths[i - step * (W + 1)]);
      const occl = clamp((near - z - step * 1.75) / (step * 3), 0, 1);
      if (occl > 0) {
        const f = 1 - 0.27 * occl,
          o = i * 4;
        data[o] *= f;
        data[o + 1] *= f;
        data[o + 2] *= f;
      }
    }
  surface.putImageData(pixels, 0, 0);
  ctx.drawImage(buffer, 0, 0, w, h);
  return { data: pixels.data, width: W, height: H };
}
