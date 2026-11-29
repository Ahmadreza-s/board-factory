'use client';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Box,
  Focus,
  Maximize,
  Minimize,
  Minus,
  MousePointer2,
  Plus,
  RotateCcw,
  RotateCw,
  Play,
  Pause,
  Move,
  Layers3,
  Orbit,
  ChevronDown,
} from 'lucide-react';
import { createViewer, type CameraView, type PartDetail } from '@/lib/cad/viewer';
import type { ViewMode } from '@/lib/project';
type CAD = ReturnType<typeof createViewer>;
const cameraActions = [
  { icon: Plus, label: 'Zoom in', run: (viewer: CAD) => viewer.zoom(1) },
  { icon: Minus, label: 'Zoom out', run: (viewer: CAD) => viewer.zoom(-1) },
  { icon: RotateCcw, label: 'Rotate left', run: (viewer: CAD) => viewer.rotate(-Math.PI / 6) },
  { icon: RotateCw, label: 'Rotate right', run: (viewer: CAD) => viewer.rotate(Math.PI / 6) },
  { icon: Focus, label: 'Fit model', run: (viewer: CAD) => viewer.reset() },
];
export type StageState = Parameters<CAD['update']>[0];
type StageProps = {
  state: StageState;
  title?: string;
  model: string;
  mode: ViewMode;
  tag?: string;
  children?: React.ReactNode;
  onPick?: (id: string, info: PartDetail) => void;
  onMove?: (ref: string, p: { x: number; y: number }) => void;
  onInteraction?: () => void;
  allowEdit?: boolean;
  edit?: boolean;
  toggleEdit?: () => void;
  compact?: boolean;
};
const labels: Record<ViewMode, string> = {
  pcb: 'System concept',
  exploded: 'Exploded view',
  enclosure: 'Housing concept',
  controller: 'Routed PCB',
  circuit: 'Routed PCB',
  blocks: 'Block model',
  mechanical: 'Printable solid',
};
const cameras: Record<CameraView, string> = {
  iso: 'Isometric',
  top: 'Top',
  front: 'Front',
  back: 'Back',
  bottom: 'Bottom',
};
export function Stage({
  state,
  title = '3D viewport',
  model,
  mode,
  tag,
  children,
  onPick,
  onMove,
  onInteraction,
  edit,
  toggleEdit,
  allowEdit = false,
  compact = false,
}: StageProps) {
  const host = useRef<HTMLDivElement>(null),
    card = useRef<HTMLElement>(null),
    expandButton = useRef<HTMLButtonElement>(null),
    v = useRef<CAD | null>(null),
    callbacks = useRef({ onPick, onMove });
  const [spinning, setSpinning] = useState(false),
    [speed, setSpeed] = useState(1),
    [still, setStill] = useState(false);
  useEffect(() => {
    const q = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const sync = () => setStill(q?.matches ?? false);
    sync();
    q?.addEventListener?.('change', sync);
    return () => q?.removeEventListener?.('change', sync);
  }, []);
  const tip = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false),
    [preset, setPreset] = useState<CameraView | 'custom'>('iso'),
    [hover, setHover] = useState<PartDetail | null>(null),
    [separation, setSeparation] = useState(1);
  useLayoutEffect(() => {
    callbacks.current = { onPick, onMove };
  }, [onPick, onMove]);
  useEffect(() => {
    if (!host.current) return;
    const view = createViewer(host.current, {
      onSpinChange: setSpinning,
      onCameraChange: (p) => setPreset(p || 'custom'),
      onSelect: (id, detail) => callbacks.current.onPick?.(id, detail),
      onMove: (id, p) => callbacks.current.onMove?.(id, p),
      onHover: (detail, at) => {
        if (tip.current && host.current && at) {
          const px = Math.min(Math.max(6, at.x + 14), Math.max(6, host.current.clientWidth - 194)),
            py = Math.max(7, at.y - 51);
          tip.current.style.transform = 'translate(' + px + 'px,' + py + 'px)';
        }
        setHover((prior) => (prior?.id === detail?.id ? prior : detail));
      },
    });
    v.current = view;
    return () => {
      view.destroy();
      v.current = null;
    };
  }, []);
  useEffect(() => {
    v.current?.update({ ...state, separation: state.separation ?? separation });
  }, [state, separation]);
  const hoverSource = mode + ':' + model;
  const [previousHoverSource, setPreviousHoverSource] = useState(hoverSource);
  if (previousHoverSource !== hoverSource) {
    setPreviousHoverSource(hoverSource);
    setHover(null);
  }
  useEffect(() => {
    if (!full) return;
    const fn = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFull(false);
        expandButton.current?.focus();
      }
    };
    document.addEventListener('keydown', fn);
    card.current?.focus();
    return () => document.removeEventListener('keydown', fn);
  }, [full]);
  return (
    <section
      tabIndex={-1}
      ref={card}
      className={'wb-stage cad card ' + (full ? 'expanded ' : '') + (compact ? 'compact' : '')}
      aria-label={title}
    >
      <div className="wb-stage-head">
        <h2>
          <Box size={16} />
          {title}
        </h2>
        <div className="wb-stage-actions">
          {allowEdit && (
            <button
              className={'wb-edit-tool ' + (edit ? 'on' : '')}
              title={edit ? 'Return to orbit and inspection' : 'Place components'}
              aria-pressed={!!edit}
              onClick={toggleEdit}
            >
              {edit ? <Move size={14} /> : <MousePointer2 size={14} />} {edit ? 'Place' : 'Inspect'}
            </button>
          )}
          <button
            className="wb-expand"
            ref={expandButton}
            title={full ? 'Exit expanded viewport' : 'Expand viewport'}
            aria-label={full ? 'Exit expanded viewport' : 'Expand viewport'}
            onClick={() => setFull(!full)}
          >
            {full ? <Minimize size={15} /> : <Maximize size={15} />}
          </button>
        </div>
      </div>
      {children && <div className="wb-stage-bar cad-switches">{children}</div>}
      <div
        className="cad-field wb-cad-field"
        onPointerDown={onInteraction}
        onKeyDown={onInteraction}
      >
        <div className="wb-floor" aria-hidden="true" />
        <div ref={host} className="cad-canvas wb-canvas" />
        <div className="wb-stage-meta">
          <span className="cad-over">
            <i />
            {model}
          </span>
          <span className="cad-kind">
            <Layers3 size={12} />
            {tag || labels[mode]}
          </span>
        </div>
        <div ref={tip} className={'wb-part-tip ' + (hover ? 'visible' : '')} aria-hidden="true">
          {hover && (
            <>
              <b>{hover.id}</b>
              <span>{hover.title.replace(hover.id + ' · ', '')}</span>
            </>
          )}
        </div>
        <div className="wb-camera-tools" role="group" aria-label="Viewport navigation">
          {cameraActions.map(({ icon: Icon, label, run }) => (
            <button
              title={label}
              aria-label={label}
              onClick={() => {
                if (v.current) run(v.current);
              }}
              key={label}
            >
              <Icon size={15} />
            </button>
          ))}
        </div>
        <label className="camera-select wb-camera-select">
          <Orbit size={14} />
          <span className="sr-only">Camera preset</span>
          <select value={preset} onChange={(e) => v.current?.view(e.target.value as CameraView)}>
            {preset === 'custom' && (
              <option value="custom" disabled>
                Free orbit
              </option>
            )}
            {Object.entries(cameras).map(([p, l]) => (
              <option key={p} value={p}>
                {l}
              </option>
            ))}
          </select>
          <ChevronDown size={11} />
        </label>
        {mode === 'exploded' && (
          <label className="wb-separation">
            Separation
            <input
              aria-label="Exploded separation"
              type="range"
              min="0"
              max="100"
              step="1"
              value={Math.round(separation * 100)}
              onChange={(e) => setSeparation(Number(e.target.value) / 100)}
            />
            <output>{Math.round(separation * 100)}%</output>
          </label>
        )}
        {state.traceNet && (
          <div className="wb-trace-tag">
            <i />
            {state.traceNet} <span>F.Cu</span>
            {state.showBackCopper && <span>B.Cu</span>}
          </div>
        )}
      </div>
      <div className="wb-statusbar">
        <div className="wb-turntable">
          <button
            title={
              still
                ? 'Continuous rotation is paused by your reduced-motion setting'
                : spinning
                  ? 'Pause orbit'
                  : 'Play orbit'
            }
            aria-label={spinning ? 'Pause orbit' : 'Play orbit'}
            aria-pressed={spinning}
            disabled={still || !!edit}
            onClick={() => {
              onInteraction?.();
              v.current?.spin(!spinning, speed);
            }}
          >
            {spinning ? <Pause size={13} /> : <Play size={13} />}{' '}
            {spinning ? 'Pause orbit' : 'Play orbit'}
          </button>
          <select
            aria-label="Orbit speed"
            value={speed}
            onChange={(e) => {
              const n = Number(e.target.value);
              setSpeed(n);
              if (spinning) v.current?.spin(true, n);
            }}
          >
            {[0.5, 1, 2].map((n) => (
              <option key={n} value={n}>
                {n}×
              </option>
            ))}
          </select>
        </div>
        <span>
          <MousePointer2 size={12} />
          {edit
            ? 'Drag a component to place it'
            : 'Drag to orbit · Scroll to zoom · Click to inspect'}
        </span>
        <span>
          {['mechanical', 'controller', 'circuit'].includes(mode) ? 'mm' : 'Orthographic'}
        </span>
      </div>
    </section>
  );
}
