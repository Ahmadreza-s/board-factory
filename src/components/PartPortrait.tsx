'use client';
import { useEffect, useRef } from 'react';
import type { Piece, V } from '@/lib/cad/cad-types';

/** Orthographic detail cut from the exact mesh used by the workbench. */
export function PartPortrait({ piece }: { piece: Piece }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current,
      ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const az = 0.52,
      el = 0.54,
      ca = Math.cos(az),
      sa = Math.sin(az),
      ce = Math.cos(el),
      se = Math.sin(el);
    const project = (v: V) => [v[0] * ca - v[2] * sa, (v[0] * sa + v[2] * ca) * se - v[1] * ce];
    const depth = (v: V) => v[0] * sa * ce + v[1] * se + v[2] * ca * ce;
    const visible = piece.faces
      .filter((f) => depth(f.n) > 0)
      .sort(
        (a, b) => (piece.depthOrder ? 0 : a.base - b.base) || depth(a.centroid) - depth(b.centroid),
      );
    if (!visible.length) return;
    const all = visible.flatMap((f) => f.points.map(project)),
      xs = all.map((v) => v[0]),
      ys = all.map((v) => v[1]);
    const l = Math.min(...xs),
      r = Math.max(...xs),
      t = Math.min(...ys),
      b = Math.max(...ys);
    function draw() {
      if (!canvas || !ctx) return;
      const { width: w, height: h } = canvas.getBoundingClientRect();
      if (w < 1 || h < 1) return;
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
      const scale = Math.min((w * 0.7) / Math.max(0.01, r - l), (h * 0.8) / Math.max(0.01, b - t));
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.translate(w / 2 - (scale * (l + r)) / 2, h / 2 - (scale * (t + b)) / 2);
      ctx.scale(scale, scale);
      const stroke = (points: V[], close: boolean) => {
        ctx.beginPath();
        points.forEach((v, i) => {
          const xy = project(v);
          if (i) ctx.lineTo(xy[0], xy[1]);
          else ctx.moveTo(xy[0], xy[1]);
        });
        if (close) ctx.closePath();
      };
      for (const f of visible) {
        stroke(f.points, true);
        ctx.fillStyle = f.fill;
        ctx.fill();
        ctx.strokeStyle = f.fill;
        ctx.lineWidth = 0.45 / scale;
        ctx.stroke();
      }
      for (const a of piece.art) {
        if (a.pts?.length) {
          stroke(a.pts, !!(a.loop || a.solid));
          if (a.solid) {
            ctx.fillStyle = a.color;
            ctx.fill();
          } else {
            ctx.strokeStyle = a.color;
            ctx.lineWidth = a.width || 0.025;
            ctx.stroke();
          }
        }
      }
    }
    draw();
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(draw);
    resize?.observe(canvas);
    return () => resize?.disconnect();
  }, [piece]);
  return (
    <div className="wb-portrait">
      <canvas ref={ref} aria-label={'Isolated geometry of ' + piece.id} role="img" />
      <small>{piece.id}</small>
    </div>
  );
}
