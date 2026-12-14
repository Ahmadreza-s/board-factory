import {
  blend,
  goalPose,
  isAssemblyMode,
  sampleTravel,
  startTravel,
  type Travel,
} from './assembly-motion';
import type {
  Bounds,
  CameraView,
  PartDetail,
  Piece,
  Projection,
  V,
  ViewerState,
} from './cad-types';
import type { SurfaceRenderer } from './gpu-scene';
import { clamp, rounded, TAU, zones } from './geometry';
import { makeModel, mechanicalDetail, type Model } from './models';
import { drawMechanical, mechanicalScene } from './stl';
export type { ViewerState, PartDetail, CameraView, DaqLayout, Projection } from './cad-types';
export { getViewerParts, checkConceptPlacement } from './models';

export interface ViewerOptions {
  onSpinChange?: (on: boolean) => void;
  onCameraChange?: (preset: CameraView | null) => void;
  onSelect?: (id: string, detail: PartDetail) => void;
  onMove?: (ref: string, point: { x: number; y: number }) => void;
  onHover?: (detail: PartDetail | null, at?: { x: number; y: number }) => void;
}
export interface ViewerControls {
  spin: (enabled: boolean, speed?: number) => void;
  update: (state: ViewerState) => void;
  view: (preset: CameraView) => void;
  reset: () => void;
  zoom: (steps: number) => void;
  rotate: (radians: number) => void;
  destroy: () => void;
}
export function boardToScreen(p: Projection, x: number, y: number, plane = 0): V {
  const wx = (x - p.boardW / 2) * p.unit,
    wz = (p.boardH / 2 - y) * p.unit;
  return [
    p.ox + p.scale * (p.ca * wx - p.sa * wz),
    p.oy + p.scale * (p.se * (p.sa * wx + p.ca * wz) - p.ce * plane),
  ];
}
export function screenToBoard(p: Projection, x: number, y: number, plane = 0) {
  if (!p.unit || Math.abs(p.se) < 0.045) return null;
  const u = (x - p.ox) / p.scale,
    v = ((y - p.oy) / p.scale + p.ce * plane) / p.se;
  return {
    x: p.boardW / 2 + (p.ca * u + p.sa * v) / p.unit,
    y: p.boardH / 2 - (-p.sa * u + p.ca * v) / p.unit,
  };
}
const ease = (t: number) => t * t * (3 - 2 * t);
const ISO = { az: 0.47, el: 0.72 };
const presetAngles: Record<CameraView, { az: number; el: number }> = {
  iso: ISO,
  top: { az: 0, el: Math.PI / 2 - 0.001 },
  front: { az: 0, el: 0.12 },
  back: { az: Math.PI, el: 0.12 },
  bottom: { az: 0, el: -Math.PI / 2 + 0.001 },
};
function inside(x: number, y: number, poly: V[]) {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i],
      b = poly[j];
    if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0])
      hit = !hit;
  }
  return hit;
}
function pointSegment(x: number, y: number, a: V, b: V) {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    t = clamp(((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy);
}
interface DrawPiece {
  p: Piece;
  x: number;
  y: number;
  z: number;
  opacity: number;
  layer: number;
}
interface CameraMotion {
  from: { az: number; el: number };
  to: { az: number; el: number };
  start: number;
  duration: number;
}

export function createViewer(container: HTMLElement, opts: ViewerOptions = {}): ViewerControls {
  const canvas = document.createElement('canvas');
  canvas.tabIndex = 0;
  canvas.className = 'board-factory-cad-canvas';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute(
    'aria-label',
    'Interactive 3D model. Drag to orbit, scroll to zoom, use the arrow keys to rotate, and press Home to reset.',
  );
  Object.assign(canvas.style, {
    display: 'block',
    position: 'relative',
    zIndex: '1',
    width: '100%',
    height: '100%',
    touchAction: 'none',
    cursor: 'grab',
    outlineOffset: '-3px',
  });
  container.append(canvas);
  const ctx = canvas.getContext('2d');
  const stageStyle = container.ownerDocument.defaultView?.getComputedStyle?.(container);
  const accent = stageStyle?.getPropertyValue('--accent').trim() || '#83b5ff';
  const focus = stageStyle?.getPropertyValue('--focus').trim() || '#aacdff';
  const ink = stageStyle?.getPropertyValue('--ink').trim() || '#e9f1ff';
  let state: ViewerState = { mode: 'pcb', variant: 2500 },
    model = makeModel(state),
    mechanical = mechanicalScene(null);
  let az = ISO.az,
    el = ISO.el,
    zoomFactor = 1,
    stageW = 1,
    stageH = 1,
    currentPreset: CameraView | null = 'iso';
  let raf = 0,
    finished = false,
    progress = 0,
    housing = 0,
    motion: Travel | null = null,
    cameraMotion: CameraMotion | null = null;
  let closedModel: Model | null = null;
  let spinTarget = 0,
    spinVelocity = 0,
    coastAz = 0,
    coastEl = 0,
    previousFrame = 0,
    lastDragTime = 0;
  let gpuHitTest: (() => void) | null = null;
  let hits: { detail: PartDetail; points: V[] }[] = [],
    projection: Projection | null = null,
    hoverId = '';
  let meshHit: ReturnType<typeof drawMechanical>,
    meshInfo: PartDetail | null = null;
  let gpu: SurfaceRenderer | null = null;
  let meshBuffer: HTMLCanvasElement | null = null;
  let pickOrder: Model['features'] = [];
  const pointers = new Map<number, V>();
  let gesture: {
    start: V;
    last: V;
    moved: boolean;
    distance: number;
    part: PartDetail | null;
    anchor: { x: number; y: number } | null;
    ghost: { x: number; y: number } | null;
  } | null = null;
  const events: (() => void)[] = [];
  function listen<K extends keyof HTMLElementEventMap>(
    name: K,
    fn: (e: HTMLElementEventMap[K]) => void,
    options?: AddEventListenerOptions,
  ) {
    canvas.addEventListener(name, fn, options);
    events.push(() => canvas.removeEventListener(name, fn, options));
  }
  function prefersStill() {
    return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || false;
  }
  function next() {
    if (!finished && !raf) raf = requestAnimationFrame(draw);
  }
  function updateMotion(now: number) {
    if (motion) {
      const q = sampleTravel(motion, now);
      progress = q.explosion;
      housing = q.housing;
      if (q.done) motion = null;
    }
    if (cameraMotion) {
      const t = clamp((now - cameraMotion.start) / cameraMotion.duration, 0, 1),
        a = ease(t);
      az = cameraMotion.from.az + (cameraMotion.to.az - cameraMotion.from.az) * a;
      el = cameraMotion.from.el + (cameraMotion.to.el - cameraMotion.from.el) * a;
      if (t >= 1) cameraMotion = null;
    }
  }
  function draw(now: number) {
    raf = 0;
    if (finished || !ctx) return;
    updateMotion(now);
    const dt = previousFrame ? clamp((now - previousFrame) / 1000, 0, 0.08) : 0;
    previousFrame = now;
    if (!document.hidden && !prefersStill() && !cameraMotion) {
      const ramp = 1 - Math.exp(-dt * 7.5);
      spinVelocity += (spinTarget - spinVelocity) * ramp;
      if (!spinTarget && Math.abs(spinVelocity) < 0.002) spinVelocity = 0;
      az += spinVelocity * dt;
      if (!pointers.size) {
        const decay = Math.exp(-dt * 8.3),
          travel = (1 - decay) / 8.3;
        az += coastAz * travel;
        el = clamp(el + coastEl * travel, -1.569, 1.569);
        coastAz *= decay;
        coastEl *= decay;
        if (Math.abs(coastAz) + Math.abs(coastEl) < 0.008) coastAz = coastEl = 0;
      }
    }
    const { width, height } = canvas.getBoundingClientRect();
    if (width < 1 || height < 1) return;
    stageW = width;
    stageH = height;
    const dpr = Math.min(window.devicePixelRatio || 1, 2),
      pw = Math.round(width * dpr),
      ph = Math.round(height * dpr);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.clearRect(0, 0, width, height);
    const assembly = isAssemblyMode(state.mode),
      current = model;
    const outerMotion = 4 * housing * (1 - housing);
    const graphicBounds: Bounds =
      state.mode === 'mechanical'
        ? mechanical.bounds
        : assembly
          ? {
              w: 14.5 + 1.4 * progress + 1.85 * housing,
              d: 9.7 + 1.1 * progress + 2.85 * housing,
              h: 1.65 + 3.75 * progress + 0.35 * housing + 1.48 * outerMotion,
              oy: -1.6 * progress - 0.5 * outerMotion,
              ox: -0.6 * housing,
              oz: -0.67 * progress + 0.48 * housing,
            }
          : model.bounds;
    const { w, d, h, ox = 0, oy = 0, oz = 0 } = graphicBounds;
    const sa = Math.sin(az),
      ca = Math.cos(az),
      se = Math.sin(el),
      ce = Math.cos(el);
    // Frame from the reference view; live orbit angles must not change world scale.
    const fitW = w * Math.cos(ISO.az) + d * Math.sin(ISO.az),
      fitH =
        (d * Math.cos(ISO.az) + w * Math.sin(ISO.az)) * Math.sin(ISO.el) + h * Math.cos(ISO.el);
    const scale =
      Math.min(
        (width * (width < 450 ? 0.92 : 0.9)) / (fitW || 1),
        (height * ((height < 310 ? 0.86 : 0.89) - 0.03 * progress)) / (fitH || 1),
      ) * zoomFactor;
    const origin = [
      width / 2 - scale * (ca * ox - sa * oz),
      height * (0.494 + 0.055 * progress) -
        scale * ((sa * ox + ca * oz) * se - (oy + h * 0.25) * ce),
    ];
    const vx = sa * ce,
      vy = se,
      vz = ca * ce;
    const project = (x: number, y: number, z: number): V => [
      origin[0] + scale * (ca * x - sa * z),
      origin[1] + scale * (se * (sa * x + ca * z) - ce * y),
    ];
    const depth = (x: number, y: number, z: number) => x * vx + y * vy + z * vz;
    projection = {
      width,
      height,
      scale,
      ox: origin[0],
      oy: origin[1],
      ca,
      sa,
      ce,
      se,
      unit: current.unit,
      boardW: current.boardW,
      boardH: current.boardH,
    };
    function shape(pts: V[], close: boolean) {
      if (!ctx || !pts.length) return;
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      if (close) ctx.closePath();
    }
    if (se > 0 && (!gpu || state.mode === 'mechanical')) {
      const floor = -0.48 - 1.55 * progress;
      ctx.save();
      ctx.lineWidth = 0.7;
      for (let k = -26; k <= 26; k++) {
        ctx.strokeStyle = k === 0 ? 'rgba(151,183,226,.26)' : 'rgba(117,147,189,.16)';
        shape([project(k, floor, -26), project(k, floor, 26)], false);
        ctx.stroke();
        shape([project(-26, floor, k), project(26, floor, k)], false);
        ctx.stroke();
      }
      ctx.restore();
      const footprint = rounded(
        state.mode === 'enclosure' ? 13.96 : w * 0.93,
        state.mode === 'enclosure' ? 9.5 : d * 0.88,
        0.44,
        4,
      ).map(([x, z]) => project(x + 0.22, -0.45 - 1.55 * progress, z + 0.23));
      ctx.save();
      ctx.shadowColor = 'rgba(9,17,36,.38)';
      ctx.shadowBlur = Math.min(27, scale * 0.55);
      ctx.shadowOffsetY = scale * 0.2;
      shape(footprint, true);
      ctx.fillStyle = 'rgba(42,65,107,.10)';
      ctx.fill();
      ctx.restore();
    }
    hits = [];
    gpuHitTest = null;
    pickOrder = housing > 0.68 ? [] : current.features;
    if (state.mode === 'mechanical') {
      canvas.dataset.trace = '';
      canvas.dataset.traceFeatures = '0';
      gpu?.hide();
      meshBuffer ??= document.createElement('canvas');
      if (mechanical.faces.length)
        meshHit = drawMechanical(
          ctx,
          meshBuffer,
          mechanical,
          project,
          depth,
          width,
          height,
          scale,
          dpr,
        );
    } else {
      const drawList: DrawPiece[] = [];
      const bodyAlpha = 1 - blend((housing - 0.59) / 0.41);
      for (const p of current.scene) {
        if (assembly && p.explode?.fade !== undefined) continue;
        const travel = p.explode,
          delay =
            p.family === 'C' ? 0.19 : p.family === 'L' ? 0.13 : p.family === 'U' ? 0.09 : 0.05;
        const lift = blend((progress - delay) / (1 - delay));
        const opacity = assembly ? p.opacity * bodyAlpha : p.opacity;
        if (opacity > 0.001)
          drawList.push({
            p,
            x: p.x + (travel?.x || 0) * lift,
            y: p.y + (travel?.y || 0) * lift - 0.12 * housing,
            z: p.z + (travel?.z || 0) * lift,
            opacity,
            layer: p.layer,
          });
      }
      if (assembly && (progress > 0.0001 || housing > 0.0001)) {
        closedModel ??= makeModel({ ...state, mode: 'enclosure', selected: undefined });
        const openLid = 1 - blend((housing - 0.13) / 0.87),
          openBase = 1 - blend(housing / 0.76);
        for (const p of closedModel.scene) {
          const lid = p.ref === 'LID',
            base = p.ref === 'BASE',
            label = p.ref === 'PLATE' || p.ref === 'LED1',
            screw = p.family === 'S';
          const peel = lid || label || screw ? openLid : openBase;
          const alpha = lid
            ? clamp(housing + progress * 0.22, 0, 1)
            : base
              ? clamp(housing + progress, 0, 1)
              : screw
                ? clamp(housing + progress * 0.58, 0, 1)
                : blend((housing - 0.06) / 0.94);
          if (alpha < 0.001) continue;
          let x = p.x,
            y = p.y,
            z = p.z;
          if (lid || label || screw) {
            x -= peel * 1.1;
            z -= peel * 2.1;
            y += peel * (screw ? 3.5 : 2.87);
          } else {
            y -= peel * 1.85;
            if (p.family === 'CBL') z += peel * 1.1;
            if (p.ref === 'AC1') x -= peel * 0.9;
          }
          drawList.push({ p, x, y, z, opacity: alpha, layer: base ? 0 : lid ? 5 : 6 });
        }
      }
      const underside = se < 0;
      drawList.sort(
        (a, b) =>
          (underside ? -1 : 1) * (a.layer - b.layer) || depth(a.x, a.y, a.z) - depth(b.x, b.y, b.z),
      );
      if (gpu)
        try {
          gpu.render(drawList, projection, progress);
        } catch {
          gpu.destroy();
          gpu = null;
        }
      canvas.dataset.renderer = gpu ? 'webgl' : 'canvas';
      if (gpu) {
        gpuHitTest = () => {
          for (const obj of drawList) {
            if (!obj.p.detail || obj.opacity < 0.4) continue;
            const detail = obj.p.detail;
            const visible = obj.p.faces.filter(
              (f) => depth(...(f.n as [number, number, number])) > 1e-5,
            );
            for (const face of visible)
              hits.push({
                detail,
                points: face.points.map((a) => project(obj.x + a[0], obj.y + a[1], obj.z + a[2])),
              });
          }
        };
      }
      let shadowPass = !!gpu;
      for (const obj of drawList) {
        const { p } = obj;
        if (!shadowPass && obj.layer >= 3 && !underside) {
          for (const q of drawList)
            if (q.p.shadow) {
              const sh = q.p.shadow,
                [sx, sy] = project(q.x + 0.08, 0.03, q.z + 0.1);
              ctx.save();
              ctx.transform(ca, sa * se, -sa, ca * se, sx, sy);
              ctx.scale(sh.w * scale * 0.59, sh.d * scale * 0.59);
              const g = ctx.createRadialGradient(0, 0, 0.39, 0, 0, 1);
              g.addColorStop(0, 'rgba(5,26,19,.25)');
              g.addColorStop(0.73, 'rgba(5,26,19,.13)');
              g.addColorStop(1, 'rgba(5,26,19,0)');
              ctx.fillStyle = g;
              ctx.beginPath();
              ctx.arc(0, 0, 1, 0, TAU);
              ctx.fill();
              ctx.restore();
            }
          shadowPass = true;
        }
        const [ox, oy] = project(obj.x, obj.y, obj.z);
        const local = (v: V): V => [
          ox + scale * (ca * v[0] - sa * v[2]),
          oy + scale * (se * (sa * v[0] + ca * v[2]) - ce * v[1]),
        ];
        const visible = gpu
          ? []
          : p.faces
              .filter((f) => depth(f.n[0], f.n[1], f.n[2]) > 1e-5)
              .map((f) => ({ f, at: depth(f.centroid[0], f.centroid[1], f.centroid[2]) }));
        visible.sort((a, b) => (p.depthOrder ? 0 : a.f.base - b.f.base) || a.at - b.at);
        ctx.globalAlpha = obj.opacity;
        for (const { f } of visible) {
          const pts = f.points.map(local);
          if (!gpu) {
            shape(pts, true);
            ctx.fillStyle = f.fill;
            ctx.fill();
            ctx.strokeStyle = f.fill;
            ctx.lineWidth = 0.3;
            ctx.stroke();
          }
          if (p.detail && obj.opacity >= 0.4) hits.push({ detail: p.detail, points: pts });
        }
        for (const a of gpu ? [] : underside ? p.under || [] : p.art) {
          if (a.text !== undefined && a.point) {
            const [x, y] = local(a.point);
            ctx.save();
            ctx.translate(x, y);
            ctx.transform(ca, se * sa, -sa, se * ca, 0, 0);
            ctx.direction = 'ltr';
            ctx.font =
              (a.bold ? 'bold ' : '') +
              (a.size || 0.16) * scale +
              'px ui-monospace, Menlo, monospace';
            ctx.fillStyle = a.color;
            ctx.textAlign = a.align || 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(a.text, 0, 0);
            ctx.restore();
          } else if (a.pts?.length) {
            shape(a.pts.map(local), !!(a.loop || a.solid));
            if (a.solid) {
              ctx.fillStyle = a.color;
              ctx.fill();
            } else {
              ctx.lineWidth = Math.max(0.38, (a.width || 0.025) * scale);
              ctx.strokeStyle = a.color;
              ctx.stroke();
            }
          }
        }
        const active = state.selected === p.id;
        if (active && p.detail && p.layer >= 3) {
          const dim = p.detail.dimensions;
          const wx = p.shadow?.w || (dim?.width || 0) * current.unit,
            dz = p.shadow?.d || (dim?.depth || 0) * current.unit;
          if (wx && dz) {
            shape(
              rounded(wx + 0.17, dz + 0.17, 0.07).map(([x, z]) => local([x, 0.025, z])),
              true,
            );
            ctx.strokeStyle = focus;
            ctx.lineWidth = 1.35;
            ctx.stroke();
          }
        }
      }
      ctx.globalAlpha = 1;
      const zone = assembly && housing < 0.02 && state.selected ? zones[state.selected] : null;
      if (zone && se > 0) {
        const [zx, zz, zw, zd] = zone;
        shape(
          rounded(zw, zd, 0.11, 4).map(([x, z]) => project(zx + x, 0.052, zz + z)),
          true,
        );
        ctx.strokeStyle = accent;
        ctx.lineWidth = 1.3;
        ctx.stroke();
      }
      const highlight = state.traceNet || '';
      let highlighted = 0;
      if (highlight) {
        ctx.save();
        const face = se < 0 ? 'B' : 'F';
        for (const opposite of [true, false])
          for (const f of current.features) {
            if (f.net !== highlight) continue;
            const hidden = f.side !== 'both' && f.side !== face;
            if (hidden !== opposite || (hidden && !state.showBackCopper)) continue;
            const alt = f.side === 'B',
              color = alt ? '#f4ae69' : '#9bf2ca';
            const plane = alt
              ? (current.scene[0]?.faces.reduce(
                  (min, face) => Math.min(min, face.centroid[1]),
                  0,
                ) || 0) - 0.012
              : 0.04;
            const a = project(f.a[0], plane, f.a[1]),
              b = project(f.b[0], plane, f.b[1]);
            ctx.lineWidth = Math.max(1.7, Math.min(5, f.r * scale * 2 + 0.55));
            ctx.strokeStyle = color;
            ctx.shadowColor = color;
            ctx.shadowBlur = hidden ? 0 : 4;
            ctx.globalAlpha = hidden ? 0.78 : 0.97;
            ctx.setLineDash(hidden ? [4, 3] : []);
            ctx.beginPath();
            if (f.a[0] === f.b[0] && f.a[1] === f.b[1])
              ctx.arc(a[0], a[1], clamp(scale * f.r, 2.5, 12), 0, TAU);
            else {
              ctx.moveTo(a[0], a[1]);
              ctx.lineTo(b[0], b[1]);
            }
            ctx.stroke();
            highlighted++;
          }
        ctx.restore();
      }
      canvas.dataset.trace = highlight;
      canvas.dataset.traceFeatures = String(highlighted);
      if (state.running && state.mode === 'pcb') {
        const [x, y] = project(-3.59, 0.16, -1.69);
        ctx.fillStyle = '#d0ed90';
        ctx.beginPath();
        ctx.arc(x, y, Math.max(1.4, 0.07 * scale), 0, TAU);
        ctx.fill();
      }
      const ghost = gesture?.ghost,
        det = gesture?.part;
      if (ghost && det?.dimensions && projection) {
        const { width: w, depth: d } = det.dimensions;
        const box = [
          [-w / 2, -d / 2],
          [w / 2, -d / 2],
          [w / 2, d / 2],
          [-w / 2, d / 2],
        ].map(([dx, dy]) => boardToScreen(projection!, ghost.x + dx, ghost.y + dy, 0.07));
        shape(box, true);
        ctx.save();
        ctx.fillStyle = accent;
        ctx.globalAlpha = 0.26;
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.strokeStyle = focus;
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 4]);
        ctx.stroke();
        ctx.restore();
        const [x, y] = boardToScreen(projection, ghost.x, ghost.y, 0.08);
        ctx.save();
        ctx.font = 'bold 12px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillStyle = ink;
        ctx.shadowColor = '#101e35';
        ctx.shadowBlur = 3;
        ctx.fillText(
          det.id + '  ' + ghost.x.toFixed(1) + ', ' + ghost.y.toFixed(1) + ' mm',
          x,
          y - 15,
        );
        ctx.restore();
      }
    }
    // The triad uses the camera basis, including an orbit between named views.
    ctx.save();
    ctx.font = 'bold 9px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const tx = 35,
      ty = height - 28;
    const axes = [
      { name: 'X', v: [1, 0, 0], c: '#f3aa7c' },
      { name: 'Y', v: [0, 0, -1], c: '#a8d686' },
      { name: 'Z', v: [0, 1, 0], c: '#84cce0' },
    ].sort(
      (a, b) =>
        depth(...(a.v as [number, number, number])) - depth(...(b.v as [number, number, number])),
    );
    for (const axis of axes) {
      const [dx, dy, dz] = axis.v,
        x = ca * dx - sa * dz,
        y = se * (sa * dx + ca * dz) - ce * dy;
      ctx.strokeStyle = axis.c;
      ctx.fillStyle = axis.c;
      ctx.lineWidth = 1.45;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(tx + x * 15, ty + y * 15);
      ctx.stroke();
      if (Math.hypot(x, y) > 0.18) ctx.fillText(axis.name, tx + x * 22, ty + y * 22);
    }
    ctx.restore();
    canvas.dataset.mode = state.mode || 'pcb';
    canvas.dataset.explosion = progress.toFixed(2);
    canvas.dataset.housing = housing.toFixed(3);
    canvas.dataset.azimuth = az.toFixed(5);
    canvas.dataset.elevation = el.toFixed(5);
    canvas.dataset.scale = scale.toFixed(6);
    canvas.dataset.moving = String(
      !!motion ||
        !!cameraMotion ||
        !!spinTarget ||
        !!spinVelocity ||
        Math.abs(coastAz) + Math.abs(coastEl) > 0.008,
    );
    if (
      !document.hidden &&
      (motion ||
        cameraMotion ||
        spinTarget ||
        spinVelocity ||
        (!pointers.size && (coastAz || coastEl)))
    )
      next();
  }

  function featureAt(x: number, y: number) {
    const p = projection;
    if (!p) return null;
    const pos = screenToBoard(p, x, y);
    if (!pos) return null;
    const wx = (pos.x - p.boardW / 2) * p.unit,
      wz = (p.boardH / 2 - pos.y) * p.unit;
    const side = p.se < 0 ? 'B' : 'F';
    for (let i = pickOrder.length - 1; i >= 0; i--) {
      const f = pickOrder[i];
      if (f.side !== 'both' && f.side !== side) continue;
      if (pointSegment(wx, wz, f.a, f.b) < Math.max(f.r, 2 / p.scale)) return f.detail;
    }
    return null;
  }
  function pick(x: number, y: number) {
    if (gpuHitTest) {
      gpuHitTest();
      gpuHitTest = null;
    }
    if (state.mode === 'mechanical' && meshHit && meshInfo) {
      const xi = Math.floor((x / stageW) * meshHit.width),
        yi = Math.floor((y / stageH) * meshHit.height);
      if (
        xi >= 0 &&
        yi >= 0 &&
        xi < meshHit.width &&
        yi < meshHit.height &&
        meshHit.data[(yi * meshHit.width + xi) * 4 + 3] > 0
      )
        return meshInfo;
    }
    for (let i = hits.length - 1; i >= 0; i--)
      if (inside(x, y, hits[i].points)) {
        const d = hits[i].detail;
        return d.id === 'PCB1' ? featureAt(x, y) || d : d;
      }
    return null;
  }
  function relative(e: PointerEvent) {
    const r = canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }
  function onDown(e: PointerEvent) {
    if (e.button !== 0) return;
    if (hoverId) {
      opts.onHover?.(null);
      hoverId = '';
    }
    const xy = relative(e);
    pointers.set(e.pointerId, xy);
    canvas.setPointerCapture?.(e.pointerId);
    if (pointers.size === 1) {
      cancelOrbit();
      cameraMotion = null;
      lastDragTime = performance.now();
      let part = pick(xy[0], xy[1]);
      if (part && !part.position && state.edit)
        part = model.details.find((v) => v.id === part?.groupId && v.position) || part;
      const anchor =
        state.edit && part?.position && projection ? screenToBoard(projection, xy[0], xy[1]) : null;
      gesture = { start: xy, last: xy, moved: false, distance: 0, part, anchor, ghost: null };
      canvas.style.cursor = anchor ? 'move' : 'grabbing';
    } else if (gesture) {
      const [a, b] = [...pointers.values()];
      gesture.distance = Math.hypot(a[0] - b[0], a[1] - b[1]);
      gesture.moved = true;
      gesture.ghost = null;
      gesture.anchor = null;
    }
  }
  function onMove(e: PointerEvent) {
    const xy = relative(e);
    if (!pointers.has(e.pointerId)) {
      if (!pointers.size) {
        const d = pick(xy[0], xy[1]);
        canvas.style.cursor = d ? (state.edit && d.position ? 'move' : 'pointer') : 'grab';
        if (d || hoverId) {
          hoverId = d?.id || '';
          opts.onHover?.(d, { x: xy[0], y: xy[1] });
        }
      }
      return;
    }
    pointers.set(e.pointerId, xy);
    if (!gesture) return;
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()],
        dist = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (gesture.distance > 0)
        zoomFactor = clamp((zoomFactor * dist) / gesture.distance, 0.45, 4.75);
      gesture.distance = dist;
      next();
      return;
    }
    if (pointers.size !== 1) return;
    if (Math.hypot(xy[0] - gesture.start[0], xy[1] - gesture.start[1]) > 3) gesture.moved = true;
    if (gesture.moved) {
      if (gesture.anchor && projection && gesture.part?.position) {
        const latest = screenToBoard(projection, xy[0], xy[1]);
        if (latest) {
          const pos = gesture.part.position;
          gesture.ghost = {
            x: Math.round((pos.x + latest.x - gesture.anchor.x) * 20) / 20,
            y: Math.round((pos.y + latest.y - gesture.anchor.y) * 20) / 20,
          };
        }
      } else {
        const now = performance.now(),
          seconds = clamp((now - lastDragTime) / 1000, 0.008, 0.1);
        const da = (-(xy[0] - gesture.last[0]) * 4.6) / Math.max(340, stageW),
          de = ((xy[1] - gesture.last[1]) * 2.9) / Math.max(320, stageH);
        az += da;
        el = clamp(el + de, -1.569, 1.569);
        changePreset(null);
        if (!prefersStill()) {
          coastAz = 0.35 * coastAz + 0.65 * clamp(da / seconds, -3.25, 3.25);
          coastEl = 0.35 * coastEl + 0.65 * clamp(de / seconds, -2.2, 2.2);
        }
        lastDragTime = now;
      }
      next();
    }
    gesture.last = xy;
  }
  function onUp(e: PointerEvent) {
    if (!pointers.delete(e.pointerId) || !gesture) return;
    if (pointers.size) {
      const remaining = [...pointers.values()][0];
      gesture.start = remaining;
      gesture.last = remaining;
      gesture.moved = true;
      gesture.anchor = null;
      gesture.ghost = null;
      return;
    }
    const done = gesture;
    gesture = null;
    canvas.style.cursor = 'grab';
    next();
    if (e.type !== 'pointerup' || performance.now() - lastDragTime > 85 || done.anchor)
      coastAz = coastEl = 0;
    if (e.type === 'pointerup') {
      if (done.ghost && done.part) {
        opts.onSelect?.(done.part.id, done.part);
        opts.onMove?.(done.part.id, done.ghost);
      } else if (!done.moved && done.part) opts.onSelect?.(done.part.id, done.part);
    }
  }
  function zoom(steps: number) {
    zoomFactor = clamp(zoomFactor * Math.exp(steps * 0.145), 0.45, 4.75);
    next();
  }
  function changePreset(preset: CameraView | null) {
    if (currentPreset === preset) return;
    currentPreset = preset;
    opts.onCameraChange?.(preset);
  }
  function cancelOrbit() {
    if (spinTarget) opts.onSpinChange?.(false);
    spinTarget = spinVelocity = coastAz = coastEl = 0;
  }
  function spin(enabled: boolean, speed = 1) {
    const active = enabled && !prefersStill();
    spinTarget = active ? clamp(speed, 0.25, 3) * 0.45 : 0;
    coastAz = coastEl = 0;
    if (active) {
      changePreset(null);
      cameraMotion = null;
    }
    opts.onSpinChange?.(active);
    previousFrame = performance.now();
    next();
  }
  function orbitBy(horizontal: number, vertical = 0) {
    cancelOrbit();
    const now = performance.now();
    updateMotion(now);
    const to = {
      az: (cameraMotion?.to.az ?? az) + horizontal,
      el: clamp((cameraMotion?.to.el ?? el) + vertical, -1.569, 1.569),
    };
    changePreset(null);
    if (prefersStill()) {
      az = to.az;
      el = to.el;
      cameraMotion = null;
    } else cameraMotion = { from: { az, el }, to, start: now, duration: 360 };
    next();
  }
  function rotate(radians: number) {
    orbitBy(radians);
  }
  function view(preset: CameraView) {
    const target = presetAngles[preset];
    if (!target) return;
    cancelOrbit();
    updateMotion(performance.now());
    changePreset(preset);
    const shortest = ((((target.az - az + 3 * Math.PI) % TAU) + TAU) % TAU) - Math.PI;
    if (prefersStill()) {
      az = target.az;
      el = target.el;
      cameraMotion = null;
    } else
      cameraMotion = {
        from: { az, el },
        to: { az: az + shortest, el: target.el },
        start: performance.now(),
        duration: 380,
      };
    next();
  }
  function reset() {
    zoomFactor = 1;
    view('iso');
  }
  listen('pointerdown', onDown);
  listen('pointermove', onMove);
  listen('pointerup', onUp);
  listen('pointercancel', onUp);
  listen('pointerleave', () => {
    if (!pointers.size) {
      canvas.style.cursor = 'grab';
      if (hoverId) opts.onHover?.(null);
      hoverId = '';
    }
  });
  listen(
    'wheel',
    (e) => {
      e.preventDefault();
      if (!pointers.size) zoom(-clamp(e.deltaY, -140, 140) * 0.014);
    },
    { passive: false },
  );
  listen('dblclick', reset);
  listen('keydown', (e) => {
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', '+', '=', '-', 'Home'].includes(e.key))
      e.preventDefault();
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
      rotate(e.key === 'ArrowLeft' ? -0.13 : 0.13);
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') orbitBy(0, e.key === 'ArrowUp' ? 0.1 : -0.1);
    if (e.key === '+' || e.key === '=') zoom(1);
    if (e.key === '-') zoom(-1);
    if (e.key === 'Home') reset();
  });
  const obs = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(next) : null;
  obs?.observe(container);
  if (ctx && typeof window.WebGL2RenderingContext !== 'undefined') {
    void import('./gpu-scene')
      .then(({ createSurfaceRenderer }) => {
        if (finished) return;
        try {
          gpu = createSurfaceRenderer(container, canvas);
          next();
        } catch {
          container.querySelector('.board-factory-gpu-surface')?.remove();
        }
      })
      .catch(() => {});
  }
  const visibility = () => {
    previousFrame = performance.now();
    if (!document.hidden) next();
  };
  const preference = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const reduce = () => {
    if (!prefersStill()) return;
    cancelOrbit();
    if (motion) {
      progress = motion.to.explosion;
      housing = motion.to.housing;
      motion = null;
    }
    if (cameraMotion) {
      az = cameraMotion.to.az;
      el = cameraMotion.to.el;
      cameraMotion = null;
    }
    next();
  };
  document.addEventListener('visibilitychange', visibility);
  preference?.addEventListener?.('change', reduce);
  window.addEventListener('resize', next);
  next();
  return {
    update(change) {
      const old = state;
      state = { ...state, ...change };
      const now = performance.now();
      updateMotion(now);
      const group = isAssemblyMode(state.mode),
        oldGroup = isAssemblyMode(old.mode);
      const rebuild =
        (old.mode !== state.mode && !(group && oldGroup)) ||
        (state.mode === 'blocks' && old.selected !== state.selected) ||
        old.variant !== state.variant ||
        old.blocks !== state.blocks ||
        old.layout !== state.layout ||
        old.controllerLayout !== state.controllerLayout ||
        old.conceptPlacements !== state.conceptPlacements;
      if (rebuild) {
        gpu?.clear();
        closedModel = null;
      }
      if (rebuild)
        model = makeModel(
          state.mode === 'blocks'
            ? state
            : { ...state, mode: group ? 'pcb' : state.mode, selected: undefined },
        );
      if (old.mesh !== state.mesh) {
        mechanical = mechanicalScene(state.mesh);
        meshInfo = mechanicalDetail(state);
        meshHit = undefined;
      }
      if (
        old.mode !== state.mode ||
        (state.mode === 'exploded' && old.separation !== state.separation)
      ) {
        const goal = goalPose(state.mode, state.separation);
        if (group && oldGroup && old.mode !== state.mode && !prefersStill())
          motion = startTravel({ explosion: progress, housing }, goal, now);
        else {
          motion = null;
          progress = goal.explosion;
          housing = goal.housing;
        }
        if (!group || !oldGroup) {
          cancelOrbit();
          zoomFactor = 1;
          az = ISO.az;
          el = ISO.el;
          cameraMotion = null;
          changePreset('iso');
        }
      }
      if (state.edit && !old.edit) cancelOrbit();
      next();
    },
    view,
    reset,
    zoom,
    rotate,
    spin,
    destroy() {
      finished = true;
      document.removeEventListener('visibilitychange', visibility);
      preference?.removeEventListener?.('change', reduce);
      cancelAnimationFrame(raf);
      obs?.disconnect();
      window.removeEventListener('resize', next);
      events.forEach((f) => f());
      hits = [];
      pointers.clear();
      gpu?.destroy();
      canvas.remove();
    },
  };
}
