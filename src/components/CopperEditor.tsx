'use client';
import { useMemo, useState } from 'react';
import { Check, RotateCcw, ScanLine } from 'lucide-react';
import type { Project, EditProject } from '@/lib/project';
import { circuitBoardInfo, type BoardTrack } from '@/lib/cad/circuit-pcb';
import { shapeTrack, trackKey } from '@/lib/cad/trace-edits';
import { Field } from './ui';

export function CopperEditor({
  p,
  edit,
  initialNet,
  initialSegment,
}: {
  p: Project;
  edit: EditProject;
  initialNet?: string;
  initialSegment?: string;
}) {
  const options = useMemo(() => ({ placements: p.passiveParts }), [p.passiveParts]);
  const base = useMemo(
    () => circuitBoardInfo({ ...p.circuit, traceEdits: undefined }, options),
    [p.circuit, options],
  );
  const [first] = useState(() => {
    if (!base.ok) return undefined;
    const tracks = base.layout.tracks;
    return (
      (initialSegment &&
        tracks.find((t) => {
          const key = trackKey(t),
            saved = p.circuit.traceEdits?.[key];
          return (
            key === initialSegment ||
            (!!saved &&
              shapeTrack(t, saved).some((segment) => trackKey(segment) === initialSegment))
          );
        })) ||
      (initialNet && tracks.find((t) => t.net === initialNet)) ||
      undefined
    );
  });
  const [selected, select] = useState(first ? trackKey(first) : ''),
    [side, setSide] = useState<'F' | 'B'>(first?.side || 'F');
  const tracks = base.ok ? base.layout.tracks.filter((t) => t.side === side) : [],
    t = tracks.find((t) => trackKey(t) === selected) || tracks[0],
    id = t ? trackKey(t) : '';
  const [width, setWidth] = useState('0.3'),
    [offset, setOffset] = useState('0'),
    [status, setStatus] = useState(''),
    values = p.circuit.traceEdits?.[id];
  const [draftSource, setDraftSource] = useState<{
    id: string;
    values: typeof values;
    width: number | undefined;
  } | null>(null);
  if (
    !draftSource ||
    draftSource.id !== id ||
    draftSource.values !== values ||
    draftSource.width !== t?.width
  ) {
    setDraftSource({ id, values, width: t?.width });
    setWidth(String(values?.width ?? t?.width ?? 0.3));
    setOffset(String(values?.offset ?? 0));
    setStatus('');
  }
  if (!base.ok) return <p className="error">Signal-board layout unavailable. {base.reason}</p>;
  const board = base.layout;
  function apply(reset = false) {
    if (!t) return;
    const edits = { ...p.circuit.traceEdits };
    if (reset) delete edits[id];
    else
      edits[id] = {
        width: width.trim() ? Number(width) : NaN,
        offset: offset.trim() ? Number(offset) : NaN,
      };
    const circuit = { ...p.circuit, traceEdits: edits };
    const result = circuitBoardInfo(circuit, options);
    if (!result.ok) {
      setStatus('Edit rejected. ' + result.reason);
      return;
    }
    edit({ circuit });
    setStatus('Saved. Copper connectivity and clearances passed.');
  }
  function pick(track: BoardTrack) {
    select(trackKey(track));
    setStatus('');
  }
  const projected = (track: BoardTrack) => {
    const saved = p.circuit.traceEdits?.[trackKey(track)];
    if (
      trackKey(track) === id &&
      width &&
      offset &&
      Number.isFinite(+width) &&
      Number.isFinite(+offset) &&
      +width >= 0.2 &&
      +width <= 1 &&
      Math.abs(+offset) <= 15
    ) {
      try {
        return shapeTrack(track, { width: +width, offset: +offset });
      } catch {
        return [track];
      }
    }
    return saved ? shapeTrack(track, saved) : [track];
  };
  const path = (track: BoardTrack) =>
    'M' + track.points[0].join(' ') + ' L' + track.points[1].join(' ');
  const missing = Object.keys(p.circuit.traceEdits || {}).filter(
    (k) => !board.tracks.some((t) => trackKey(t) === k),
  );
  return (
    <div className="cu-editor">
      <div className="cu-viewport">
        <div className="cu-toolbar">
          <span className="cu-title">
            <ScanLine size={16} /> Signal board
          </span>
          <div className="seg">
            {(['F', 'B'] as const).map((s) => (
              <button
                key={s}
                className={s === side ? 'on' : ''}
                aria-pressed={s === side}
                onClick={() => {
                  setSide(s);
                  select('');
                }}
              >
                {s === 'F' ? 'Front' : 'Back'} copper
              </button>
            ))}
          </div>
        </div>
        <svg
          viewBox={[-3, -3, board.width + 6, board.height + 6].join(' ')}
          preserveAspectRatio="xMidYMid meet"
          aria-label="Select a copper segment from the board or the segment list"
        >
          <g transform={'translate(0 ' + board.height + ') scale(1 -1)'}>
            <rect
              width={board.width}
              height={board.height}
              rx="0.6"
              fill="var(--panel2)"
              stroke="var(--muted)"
              strokeWidth=".24"
            />
            {tracks.map((track, i) => (
              <g key={i} onClick={() => pick(track)} className="cu-hit">
                <title>{track.net + ' · ' + track.side + '.Cu'}</title>
                {projected(track).map((s, j) => (
                  <path
                    key={j}
                    d={path(s)}
                    fill="none"
                    stroke={
                      trackKey(track) === id
                        ? 'var(--accent-strong)'
                        : side === 'F'
                          ? '#df9b6a'
                          : '#66cbd0'
                    }
                    strokeWidth={s.width}
                    strokeLinecap="round"
                  />
                ))}
                <path d={path(track)} fill="none" stroke="transparent" strokeWidth="1.4" />
              </g>
            ))}
            {board.vias.map((v, i) => (
              <circle
                key={i}
                cx={v.at[0]}
                cy={v.at[1]}
                r={v.diameter / 2}
                fill="var(--muted)"
                stroke="var(--bg)"
                strokeWidth={v.drill / 2}
                pointerEvents="none"
              />
            ))}
            {board.pads
              .filter((v) => side === 'F' || v.thru)
              .map((v) => (
                <rect
                  key={v.ref + ':' + v.pin}
                  x={v.at[0] - v.size[0] / 2}
                  y={v.at[1] - v.size[1] / 2}
                  width={v.size[0]}
                  height={v.size[1]}
                  rx={v.shape === 'circle' ? v.size[0] / 2 : 0.15}
                  fill="#c1ad78"
                  pointerEvents="none"
                />
              ))}
          </g>
        </svg>
      </div>
      <aside>
        <Field label="Routed segment">
          <select value={id} onChange={(e) => select(e.target.value)}>
            {tracks.map((r, i) => (
              <option key={i} value={trackKey(r)}>
                {r.net} · {r.points[0].join(', ')} → {r.points[1].join(', ')}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Trace width (mm)">
          <input
            type="number"
            min=".2"
            max="1"
            step=".01"
            value={width}
            onChange={(e) => setWidth(e.target.value)}
          />
        </Field>
        <Field label="Perpendicular jog (mm)">
          <input
            type="number"
            min="-15"
            max="15"
            step=".05"
            value={offset}
            onChange={(e) => setOffset(e.target.value)}
          />
        </Field>
        <p className="small muted">
          Select a trace to preview a local jog or width change. Apply checks every copper net
          before updating the plotted layers.
        </p>
        <div className="buttonline">
          <button className="btn primary" onClick={() => apply()} disabled={!t}>
            <Check size={14} />
            Apply trace
          </button>
          <button className="btn" disabled={!values} onClick={() => apply(true)}>
            <RotateCcw size={14} />
            Reset
          </button>
        </div>
        {status && (
          <p role="status" className={status.startsWith('Edit rejected') ? 'error' : 'note'}>
            {status}
          </p>
        )}
        {missing.length > 0 && (
          <div className="note amber">
            {missing.length} stored edits have different endpoints after rerouting and are inactive.
            <button
              className="textbtn"
              onClick={() =>
                edit({
                  circuit: {
                    ...p.circuit,
                    traceEdits: Object.fromEntries(
                      Object.entries(p.circuit.traceEdits || {}).filter(
                        ([k]) => !missing.includes(k),
                      ),
                    ),
                  },
                })
              }
            >
              Discard inactive edits
            </button>
          </div>
        )}
      </aside>
    </div>
  );
}
