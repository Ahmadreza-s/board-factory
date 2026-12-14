'use client';
import { sitePath } from '@/lib/site-path';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Pause, Play, Sun } from 'lucide-react';
import type { Project, EditProject } from '@/lib/project';
import {
  currentAt,
  moduleCurve,
  normalizeTracker,
  simulateTrackers,
  trackerFiles,
  TRACKER_ASSUMPTIONS,
  TRACKER_SOURCES,
  type TrackerSettings,
} from '@/lib/tracker';
import { saveFile } from './ui';
import './tracker-bench.css';

type XY = { x: number; y: number };
type Series = { points: XY[]; label: string; color: string; dash?: string };
const fmt = (n: number, digits = 2) => n.toLocaleString('en-US', { maximumFractionDigits: digits });
const curveColor = 'var(--accent)';
const referenceColor = 'var(--tk-reference)';
function Plot({
  series,
  xMax,
  yMax,
  xUnit,
  yUnit,
  cursor,
  mark,
  title,
}: {
  series: Series[];
  xMax: number;
  yMax: number;
  xUnit: string;
  yUnit: string;
  cursor?: number;
  mark?: XY;
  title: string;
}) {
  const left = 59,
    right = 485,
    top = 15,
    bottom = 170,
    yRange = yMax || 1,
    xRange = xMax || 1;
  const sx = (x: number) => left + ((right - left) * x) / xRange,
    sy = (y: number) => bottom - ((bottom - top) * y) / yRange;
  const line = (s: Series) =>
    s.points
      .map((p, i) => (i ? 'L' : 'M') + sx(p.x).toFixed(2) + ' ' + sy(p.y).toFixed(2))
      .join('');
  return (
    <div className="tk-chart">
      <h4>{title}</h4>
      <svg
        viewBox="0 0 510 208"
        role="img"
        aria-label={title + ', horizontal axis ' + xUnit + ', vertical axis ' + yUnit}
      >
        <text x={12} y={13}>
          {yUnit}
        </text>
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <g key={f}>
            <line
              className="tk-grid"
              x1={left}
              x2={right}
              y1={sy(yRange * f)}
              y2={sy(yRange * f)}
            />
            <text x={left - 6} y={sy(yRange * f) + 4} textAnchor="end">
              {fmt(yRange * f, yRange > 20 ? 0 : 1)}
            </text>
            <text x={sx(xRange * f)} y={bottom + 18} textAnchor="middle">
              {fmt(xRange * f, 1)}
            </text>
          </g>
        ))}
        {series.map((s) => (
          <path
            key={s.label}
            d={line(s)}
            fill="none"
            stroke={s.color}
            strokeWidth={2.4}
            strokeDasharray={s.dash}
          />
        ))}
        {cursor !== undefined && (
          <line
            x1={sx(cursor)}
            x2={sx(cursor)}
            y1={top}
            y2={bottom}
            stroke="var(--muted)"
            strokeDasharray="3 5"
          />
        )}
        {mark && (
          <circle
            cx={sx(mark.x)}
            cy={sy(mark.y)}
            r={4.5}
            fill="var(--ink)"
            stroke="var(--bg)"
            strokeWidth={1.5}
          />
        )}
        <text x={right} y={205} textAnchor="end">
          {xUnit}
        </text>
      </svg>
      <div className="tk-legend">
        {series.map((s) => (
          <span key={s.label}>
            <i style={{ borderTopColor: s.color, borderTopStyle: s.dash ? 'dashed' : 'solid' }} />
            {s.label}
          </span>
        ))}
      </div>
    </div>
  );
}
type Scalar = Exclude<keyof TrackerSettings, 'initialSun' | 'finalSun'>;
type Control = [Scalar, string, number, number, number];
const moduleFields: Control[] = [
  ['voc', 'Open circuit Voc (V)', 12, 75, 0.1],
  ['isc', 'Short circuit Isc (A)', 0.1, 30, 0.1],
  ['vmp', 'Peak voltage Vmp (V)', 6, 73.5, 0.1],
  ['imp', 'Peak current Imp (A)', 0.04, 29.85, 0.1],
  ['alphaI', 'Current coefficient (%/°C)', 0, 0.15, 0.005],
  ['betaVoc', 'Voc coefficient (%/°C)', -0.65, -0.03, 0.01],
  ['betaVmp', 'Vmp coefficient (%/°C)', -0.8, -0.03, 0.01],
  ['logVoltage', 'Irradiance voltage coefficient (V)', 0.5, 4, 0.1],
];
const controls: Control[] = [
  ['cellC', 'Cell temperature (°C)', -30, 85, 1],
  ['perturbV', 'P&O step (V)', 0.05, 3, 0.05],
  ['sampleMs', 'Sample period (ms)', 20, 250, 5],
  ['duration', 'Run duration (s)', 2, 15, 0.1],
  ['stepTime', 'Shade step at (s)', 0, 15, 0.1],
  ['efficiency', 'Assumed conversion efficiency (%)', 70, 96.5, 0.1],
];
function Input({
  label,
  value,
  min,
  max,
  step,
  commit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  commit: (v: number) => number;
}) {
  return (
    <label>
      {label}
      <input
        key={value}
        type="number"
        defaultValue={Number(value.toPrecision(7))}
        min={min}
        max={max}
        step={step}
        onBlur={(e) => {
          const n = e.currentTarget.valueAsNumber;
          e.currentTarget.value = String(
            Number((Number.isFinite(n) ? commit(n) : value).toPrecision(7)),
          );
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
    </label>
  );
}
export function TrackerBench({
  p,
  edit,
}: {
  p: Project & { tracker?: TrackerSettings };
  edit: EditProject;
}) {
  const run = useMemo(
      () => simulateTrackers(p.tracker, p.config.variant),
      [p.tracker, p.config.variant],
    ),
    s = run.settings;
  const [channel, setChannel] = useState(1),
    [slice, setSlice] = useState(100),
    [mode, setMode] = useState<'power' | 'current'>('power');
  const [playing, setPlaying] = useState(false),
    playStart = useRef(0);
  useEffect(() => {
    if (!playing) return;
    const offset = (playStart.current / 100) * s.duration,
      start = performance.now();
    const timer = window.setInterval(() => {
      const percent = Math.min(
        100,
        (100 * (offset + (performance.now() - start) / 1000)) / s.duration,
      );
      setSlice(percent);
      if (percent === 100) setPlaying(false);
    }, 50);
    return () => window.clearInterval(timer);
  }, [playing, s.duration]);
  const index = Math.round((slice / 100) * (run.frames.length - 1)),
    frame = run.frames[index],
    ch = frame.channels[channel];
  const curve = moduleCurve(s, ch.sun),
    plotPower = mode === 'power',
    rawPoints = Array.from({ length: 141 }, (_, i) => {
      const x = (i * curve.voc) / 140;
      return { x, y: currentAt(curve, x) * (plotPower ? x : 1) };
    });
  const curveSeries: Series[] = [
    { points: rawPoints, label: plotPower ? 'Module P–V' : 'Module I–V', color: curveColor },
  ];
  const history: Series[] = [
    {
      points: run.frames.map((f) => ({ x: f.t, y: f.channels[channel].w })),
      label: 'Tracked DC',
      color: curveColor,
    },
    {
      points: run.frames.map((f) => ({ x: f.t, y: f.channels[channel].allowedW })),
      label: 'Admissible maximum',
      color: referenceColor,
      dash: '7 4',
    },
  ];
  const energy = run.energy;
  function update(patch: Partial<TrackerSettings>) {
    const next = normalizeTracker({ ...s, ...patch });
    const projectPatch: Partial<Project> & { tracker: TrackerSettings } = { tracker: next };
    edit(projectPatch);
    return next;
  }
  const inputs = (fields: Control[]) =>
    fields.map(([key, label, low, high, step]) => {
      const min = key === 'vmp' ? s.voc * 0.5 : key === 'imp' ? s.isc * 0.4 : low,
        max =
          key === 'vmp'
            ? s.voc * 0.98
            : key === 'imp'
              ? s.isc * 0.995
              : key === 'stepTime'
                ? s.duration
                : high;
      return (
        <Input
          key={key}
          label={label}
          value={s[key]}
          min={min}
          max={max}
          step={step}
          commit={(v) => update({ [key]: v })[key]}
        />
      );
    });
  const exportOne = (name: string, type: string) => {
    const f = trackerFiles(p)['simulation/' + name];
    if (f) saveFile(name, f, type);
  };
  return (
    <div className="tracker-bench">
      <section className="tk-panel">
        <div className="tk-header">
          <div>
            <h2>
              <Sun size={19} /> Dynamic MPPT bench
            </h2>
            <p>
              Four independent input channels follow their module power peaks through a user-defined
              change in illumination.
            </p>
          </div>
          <div className="tk-actions">
            <button onClick={() => exportOne('mppt-dynamics.csv', 'text/csv')}>
              <Download size={15} /> Trace CSV
            </button>
            <button onClick={() => exportOne('mppt-model.json', 'application/json')}>
              Model JSON
            </button>
          </div>
        </div>
        <div className="tk-metrics">
          {[
            [
              'Tracking capture',
              run.capture === null ? 'No admissible input' : fmt(run.capture * 100) + '%',
            ],
            ['Tracked DC energy', fmt(energy.trackedWh, 4) + ' Wh'],
            ['AC energy', fmt(energy.acWh, 4) + ' Wh'],
            ['Curtailed DC energy', fmt(energy.curtailDcWh, 4) + ' Wh'],
          ].map(([label, value]) => (
            <div key={label}>
              <small>{label}</small>
              <strong>{value}</strong>
            </div>
          ))}
        </div>
      </section>
      <section className="tk-panel">
        <div className="tk-header">
          <div>
            <h3>Channel response</h3>
            <p>Inspect a sample to compare the actual operating point with the admissible peak.</p>
          </div>
          <div className="tk-seg" aria-label="Tracker channel">
            {[0, 1, 2, 3].map((i) => (
              <button aria-pressed={i === channel} key={i} onClick={() => setChannel(i)}>
                CH {i + 1}
              </button>
            ))}
          </div>
        </div>
        <div className="tk-sample">
          <label>
            Inspection time <output>{fmt(frame.t, 3)} s</output>
            <input
              type="range"
              min={0}
              max={100}
              step={100 / (run.frames.length - 1)}
              value={slice}
              onChange={(e) => {
                setPlaying(false);
                setSlice(Number(e.target.value));
              }}
            />
          </label>
          <div className="tk-seg">
            <button
              aria-label={playing ? 'Pause sample playback' : 'Play sample response'}
              onClick={() => {
                if (playing) setPlaying(false);
                else {
                  playStart.current = slice >= 99.999 ? 0 : slice;
                  setSlice(playStart.current);
                  setPlaying(true);
                }
              }}
            >
              {playing ? <Pause size={14} /> : <Play size={14} />}{' '}
              {playing ? 'Pause' : 'Play response'}
            </button>
          </div>
          <div className="tk-seg" aria-label="PV characteristic">
            <button aria-pressed={plotPower} onClick={() => setMode('power')}>
              P–V
            </button>
            <button aria-pressed={!plotPower} onClick={() => setMode('current')}>
              I–V
            </button>
          </div>
        </div>
        <div className="tk-plots">
          <Plot
            title={'Tracker ' + (channel + 1) + ' power over time'}
            series={history}
            xUnit="Time (s)"
            yUnit="W"
            xMax={s.duration}
            yMax={Math.max(1, ...history.flatMap((x) => x.points.map((z) => z.y))) * 1.08}
            cursor={frame.t}
          />
          <Plot
            title={'Module characteristic at ' + fmt(ch.sun, 0) + ' W/m²'}
            series={curveSeries}
            xUnit="Voltage (V)"
            yUnit={plotPower ? 'W' : 'A'}
            xMax={Math.max(1, curve.voc)}
            yMax={Math.max(1, ...rawPoints.map((z) => z.y)) * 1.1}
            mark={ch.status === 'Tracking' ? { x: ch.v, y: plotPower ? ch.w : ch.i } : undefined}
          />
        </div>
        <div className="tk-scroll">
          <table>
            <thead>
              <tr>
                {[
                  'Channel',
                  'Sun (W/m²)',
                  'Operating V',
                  'Operating A',
                  'Tracked W',
                  'Admissible W',
                  'State',
                ].map((x) => (
                  <th key={x}>{x}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {frame.channels.map((c, i) => (
                <tr key={i} className={i === channel ? 'tk-active' : ''}>
                  <td>CH {i + 1}</td>
                  {[c.sun, c.v, c.i, c.w, c.allowedW].map((n, j) => (
                    <td key={j}>{fmt(n, j === 0 ? 0 : 2)}</td>
                  ))}
                  <td>{c.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="tk-foot">
          Energy over {fmt(s.duration)} s · input envelope loss {fmt(run.windowLossWh, 4)} Wh ·
          tracking loss {fmt(run.trackingLossWh, 4)} Wh · conversion loss{' '}
          {fmt(energy.conversionLossWh, 4)} Wh. AC output is limited to {fmt(run.rating, 0)} W.
        </p>
      </section>
      <section className="tk-panel">
        <h3>Irradiance and controller settings</h3>
        <div className="tk-channels">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i}>
              <strong>Channel {i + 1}</strong>
              {(['initialSun', 'finalSun'] as const).map((key, j) => (
                <Input
                  key={key}
                  label={(j ? 'After shade' : 'Initial') + ' CH ' + (i + 1) + ' (W/m²)'}
                  min={0}
                  max={1200}
                  step={10}
                  value={s[key][i]}
                  commit={(v) => {
                    const a = [...s[key]];
                    a[i] = v;
                    return update({ [key]: a })[key][i];
                  }}
                />
              ))}
            </div>
          ))}
        </div>
        <div className="tk-inputs">{inputs(controls)}</div>
      </section>
      <details className="tk-panel">
        <summary>Module datasheet at standard test conditions</summary>
        <p>
          Enter values for one module at 1,000 W/m² and 25 °C cell temperature. Each channel uses
          the same module type under its own irradiance.
        </p>
        <div className="tk-inputs">{inputs(moduleFields)}</div>
        <p className="tk-foot">
          Peak rating {fmt(s.vmp * s.imp)} W · fill factor{' '}
          {fmt(((s.vmp * s.imp) / (s.voc * s.isc)) * 100, 1)}%. The fit accepts Vmp/Voc of 0.50–0.98
          and Imp/Isc of 0.40–0.995.
        </p>
      </details>
      <details className="tk-panel">
        <summary>Model, limits and evidence</summary>
        <ul>
          {TRACKER_ASSUMPTIONS.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
        <div className="tk-links">
          {TRACKER_SOURCES.map((link) => (
            <a href={sitePath(link.url)} key={link.url} target="_blank" rel="noreferrer">
              {link.label}
            </a>
          ))}
        </div>
      </details>
    </div>
  );
}
