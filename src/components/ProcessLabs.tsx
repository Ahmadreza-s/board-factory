'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowDownToLine,
  BookOpen,
  Box,
  Check,
  CheckCircle2,
  ChevronRight,
  CircuitBoard,
  Download,
  FlaskConical,
  Layers3,
  RotateCcw,
  SlidersHorizontal,
  Sun,
  SunDim,
  Waves,
} from 'lucide-react';
import type { Project, EditProject, ViewMode } from '@/lib/project';
import { lessons, projectName } from '@/lib/project';
import {
  DEFAULT_CONFIG,
  MODEL_NOTES,
  simulate,
  VARIANTS,
  controllerLayout,
  zipFiles,
} from '@/lib/engineering/engineering';
import { circuitBoardInfo } from '@/lib/cad/circuit-pcb';
import { filterReport, FILTER_RESISTORS, FILTER_CAPACITORS } from '@/lib/engineering/filters';

import { mountPowerLab } from '@/lib/labs/power-lab';
import {
  caseParts,
  caseValues,
  limits,
  makeCaseMesh,
  binarySTL,
  threeMF,
  type CasePart,
  type CaseParameters,
} from '@/lib/mechanics';
import { mountingPlan } from '@/lib/mounting';
import { TrackerBench } from './TrackerBench';
import { AnalysisBench } from './AnalysisBench';
import { Stage } from './Stage';
import { Field, Note, saveFile } from './ui';
export function Heading({
  category,
  title,
  desc,
  action,
}: {
  category: string;
  title: string;
  desc: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="view-heading">
      <div>
        <span className="kicker">
          <i />
          {category.toUpperCase()}
        </span>
        <h1>{title}</h1>
        <p>{desc}</p>
      </div>
      {action}
    </div>
  );
}
function PowerLab({ p, edit }: { p: Project; edit: EditProject }) {
  const r = useRef<HTMLDivElement>(null),
    initial = useRef(p.power),
    cb = useRef(edit);
  cb.current = edit;
  useEffect(() => {
    if (!r.current) return;
    return mountPowerLab(r.current, {
      data: initial.current,
      onChange: (power) => cb.current({ power }),
    });
  }, []);
  return <div ref={r} />;
}
function Range({
  title,
  value,
  unit,
  min,
  max,
  step = 1,
  onValue,
}: {
  title: string;
  value: number;
  unit: string;
  min: number;
  max: number;
  step?: number;
  onValue: (v: number) => void;
}) {
  return (
    <label className="range">
      <span>
        {title}
        <output>
          {value} {unit}
        </output>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onValue(+e.target.value)}
      />
    </label>
  );
}
const status: Record<string, string> = {
  tracking: 'Tracking',
  dark: 'No irradiance',
  clipped: 'AC clipping',
  'current-limit': 'Current limited',
  standby: 'Below startup',
  overvoltage: 'DC overvoltage',
  'outside-mpp': 'Outside MPP range',
};
export function Simulation({ p, edit }: { p: Project; edit: EditProject }) {
  const [page, switchPage] = useState('solar'),
    c = p.config,
    r = useMemo(() => simulate(c), [c]);
  const set = (k: string, v: number | number[]) => edit({ config: { ...c, [k]: v } });
  const maxI = Math.max(1, ...c.irradiance),
    pts = Array.from({ length: 81 }, (_, i) => {
      const g = i * 15,
        res = simulate({ ...c, irradiance: c.irradiance.map((v) => (v / maxI) * g) });
      return (40 + i * 6.15).toFixed(2) + ' ' + (150 - (res.acW / c.variant) * 125).toFixed(2);
    });
  const hdr = (
    <Heading
      category="Behavioral analysis"
      title="Simulation bench"
      desc={
        p.kind === 'neo'
          ? 'Explore the solar power envelope and an independent switching-stage model.'
          : 'Estimate the DC current budget from the proposed functional blocks.'
      }
    />
  );
  if (p.kind !== 'neo') {
    const b = p.budget,
      w = Object.values(b.loads).reduce((a, v) => a + v, 0);
    return (
      <>
        {hdr}
        <section className="card pad">
          <h2>Shared DC bus</h2>
          <div className="form-grid">
            <Field label="Bus voltage (V)">
              <input
                type="number"
                min=".1"
                max="1000"
                step=".1"
                value={b.voltage}
                onChange={(e) => {
                  if (e.target.validity.valid && +e.target.value > 0)
                    edit({ budget: { ...b, voltage: +e.target.value } });
                }}
              />
            </Field>
            {p.blocks.map((k) => (
              <Field label={k.title + ' (mW)'} key={k.id}>
                <input
                  type="number"
                  min={0}
                  max={1e6}
                  value={b.loads[k.id] || 0}
                  onChange={(e) => {
                    if (e.target.validity.valid)
                      edit({ budget: { ...b, loads: { ...b.loads, [k.id]: +e.target.value } } });
                  }}
                />
              </Field>
            ))}
          </div>
          <div className="readouts">
            <Metric name="Power demand" value={String(w)} unit="mW" />
            <Metric name="Bus current" value={(w / b.voltage).toFixed(2)} unit="mA" />
          </div>
        </section>
        <AnalysisBench p={p} edit={edit} />
      </>
    );
  }
  return (
    <>
      {hdr}
      <div className="bench-tabs seg">
        <button className={page === 'solar' ? 'on' : ''} onClick={() => switchPage('solar')}>
          <Sun size={15} /> Solar envelope
        </button>
        <button className={page === 'tracker' ? 'on' : ''} onClick={() => switchPage('tracker')}>
          Tracker dynamics
        </button>
        <button className={page === 'power' ? 'on' : ''} onClick={() => switchPage('power')}>
          <Waves size={15} /> Switching stage
        </button>
        <button className={page === 'thermal' ? 'on' : ''} onClick={() => switchPage('thermal')}>
          Thermal budget
        </button>
        <button
          className={page === 'tolerance' ? 'on' : ''}
          onClick={() => switchPage('tolerance')}
        >
          Tolerances
        </button>
      </div>
      {page === 'tracker' ? (
        <TrackerBench p={p} edit={edit} />
      ) : page === 'thermal' || page === 'tolerance' ? (
        <AnalysisBench p={p} edit={edit} thermal={page === 'thermal'} />
      ) : page === 'power' ? (
        <PowerLab p={p} edit={edit} />
      ) : (
        <div className="lab-split">
          <section className="card pad">
            <h2 className="ic-heading">
              <SlidersHorizontal size={17} />
              Input conditions
            </h2>
            <Field label="Inverter variant">
              <select value={c.variant} onChange={(e) => set('variant', +e.target.value)}>
                {VARIANTS.map((v) => (
                  <option key={v.rating} value={v.rating}>
                    {v.name}
                  </option>
                ))}
              </select>
            </Field>
            <Range
              title="Panel STC rating"
              min={0}
              max={1100}
              value={c.panelW}
              step={5}
              unit="W"
              onValue={(v) => set('panelW', v)}
            />
            <Range
              title="DC operating voltage"
              min={0}
              max={70}
              value={c.voltage}
              unit="V"
              onValue={(v) => set('voltage', v)}
            />
            <Field label="Nominal AC voltage">
              <select value={c.acVoltage} onChange={(e) => set('acVoltage', +e.target.value)}>
                {[220, 230, 240].map((v) => (
                  <option key={v} value={v}>
                    {v} V
                  </option>
                ))}
              </select>
            </Field>
            <div className="sub-head">
              <h3>Irradiance</h3>
              <button
                className="textbtn"
                onClick={() => set('irradiance', [250, ...c.irradiance.slice(1)])}
              >
                <SunDim size={14} />
                Shade CH1
              </button>
            </div>
            {c.irradiance.map((v, i) => (
              <Range
                key={i}
                title={'Channel 0' + (i + 1)}
                min={0}
                max={1200}
                step={10}
                value={v}
                unit="W/m²"
                onValue={(n) =>
                  set(
                    'irradiance',
                    c.irradiance.map((v, j) => (j === i ? n : v)),
                  )
                }
              />
            ))}
            <button
              className="btn"
              onClick={() => edit({ config: { ...c, ...DEFAULT_CONFIG, variant: c.variant } })}
            >
              <RotateCcw size={14} />
              Reference inputs
            </button>
          </section>
          <section className="card">
            <div className="panel-head">
              <span className="panel-title">
                <Activity size={17} />
                Power response
              </span>
              <span className="badge">{status[r.status] || r.status}</span>
            </div>
            <div className="pad">
              <div className="readouts">
                <Metric name="AC output" value={r.acW.toFixed(1)} unit="W" />
                <Metric name="DC input" value={r.dcW.toFixed(0)} unit="W" />
                <Metric name="Line current" value={r.acA.toFixed(2)} unit="A" />
              </div>
              <h3 className="chart-title">AC power vs. irradiance</h3>
              <svg
                className="plot"
                viewBox="0 0 560 183"
                role="img"
                aria-label="AC power in watts versus peak incident irradiance in watts per square meter"
              >
                <g stroke="#334046" strokeDasharray="3 4">
                  {[25, 66, 108, 150].map((y) => (
                    <path key={y} d={'M40 ' + y + 'h492'} />
                  ))}
                </g>
                <g fill="#a0adb0" fontFamily="monospace" fontSize={10}>
                  {[0, 400, 800, 1200].map((v, i) => (
                    <text key={v} x={40 + i * 164} y={170} textAnchor="middle">
                      {v}
                    </text>
                  ))}
                  {[0, c.variant / 2, c.variant].map((v, i) => (
                    <text key={v} x={33} y={153 - i * 62.5} textAnchor="end">
                      {v}
                    </text>
                  ))}
                </g>
                <path d={'M' + pts.join(' L') + ' L532 150 L40 150Z'} fill="#274139" />
                <path d={'M' + pts.join(' L')} stroke="#b6eb80" strokeWidth={3} fill="none" />
                <circle
                  cx={40 + (Math.max(...c.irradiance) / 1200) * 492}
                  cy={150 - (r.acW / c.variant) * 125}
                  r={5}
                  fill="#bcf188"
                  stroke="#131c18"
                  strokeWidth={2}
                />
              </svg>
              <div className="chart-labels">
                <span>AC output (W)</span>
                <span>Peak irradiance (W/m²)</span>
              </div>
              <h3>Tracker contributions</h3>
              {r.channels.map((x, i) => (
                <div className="channel" key={i}>
                  <code>MPPT 0{i + 1}</code>
                  <div>
                    <i
                      style={{
                        width: Math.min(100, (x.dcW / Math.max(1, c.panelW * 1.2)) * 100) + '%',
                      }}
                    />
                  </div>
                  <b>{x.dcW.toFixed(1)} W</b>
                </div>
              ))}
              <details>
                <summary>Model and assumptions</summary>
                <ul>
                  {MODEL_NOTES.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              </details>
            </div>
          </section>
        </div>
      )}
    </>
  );
}
export function Metric({ name, value, unit }: { name: string; value: string; unit: string }) {
  return (
    <div className="readout">
      <span>{name}</span>
      <strong>
        {value} <small>{unit}</small>
      </strong>
    </div>
  );
}
export function Mechanical({ p, edit }: { p: Project; edit: EditProject }) {
  const [selectedSolid, setSelectedSolid] = useState(''),
    [part, setPart] = useState<CasePart>('base'),
    [bed, setBed] = useState(256),
    v = p.mechanical,
    plan = useMemo(() => mountingPlan(p), [p]),
    mesh = useMemo(() => makeCaseMesh(part, v, plan.problem ? [] : plan.posts), [part, v, plan]);
  const state = useMemo(() => ({ mode: 'mechanical' as const, mesh }), [mesh]);
  const tool = ['core', 'cavity'].includes(part),
    w = v.width + (tool ? 28 : 0),
    d = v.depth + (tool ? 28 : 0),
    fits = Math.max(w, d) <= bed;
  return (
    <>
      <Heading
        category="Mechanical design"
        title="Enclosure & tooling"
        desc="Edit the prototype envelope and inspect the exact mesh used for print export."
      />
      <div className="work-grid">
        <Stage
          state={state}
          mode="mechanical"
          model={caseParts[part]}
          title="Solid inspection"
          onPick={(_, detail) => setSelectedSolid(detail.description)}
          tag={tool ? 'Cold-casting tool' : 'Fit prototype'}
        >
          <div className="seg wrap">
            {(Object.keys(caseParts) as CasePart[]).map((k) => (
              <button
                className={k === part ? 'on' : ''}
                key={k}
                onClick={() => {
                  setPart(k);
                  setSelectedSolid('');
                }}
              >
                {caseParts[k]}
              </button>
            ))}
          </div>
        </Stage>
        <section className="card pad">
          <h2 className="ic-heading">
            <Box size={17} />
            Housing dimensions
          </h2>
          <div className="form-grid">
            {(Object.keys(limits) as (keyof CaseParameters)[]).map((k) => (
              <Field key={k} label={k[0].toUpperCase() + k.slice(1) + ' (mm)'}>
                <input
                  key={p.id + k + v[k]}
                  type="number"
                  step=".1"
                  min={limits[k][0]}
                  max={limits[k][1]}
                  defaultValue={v[k]}
                  onBlur={(e) => {
                    const n = Number(e.target.value);
                    if (e.target.value && Number.isFinite(n)) {
                      const next = caseValues({ ...v, [k]: n });
                      edit({ mechanical: next });
                      e.target.value = String(next[k]);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                  }}
                />
              </Field>
            ))}
          </div>
          <Field label="Square printer bed (mm)">
            <input
              type="number"
              min={50}
              max={1600}
              value={bed}
              onChange={(e) => setBed(+e.target.value)}
            />
          </Field>
          <Note warn={!fits}>
            {w} × {d} mm footprint.{' '}
            {fits
              ? 'Fits the selected bed in this orientation.'
              : 'Choose a larger bed or revise the envelope.'}
          </Note>
          <div className="buttonline wrap">
            <button
              className="btn primary"
              disabled={!!plan.problem}
              onClick={() =>
                saveFile(
                  part + '.stl',
                  binarySTL(mesh, 'Board Factory ' + part + ' mm'),
                  'model/stl',
                )
              }
            >
              <Download size={15} />
              STL
            </button>
            <button
              className="btn"
              disabled={!!plan.problem}
              onClick={() =>
                saveFile(part + '.3mf', threeMF(part, v, zipFiles, plan.posts), 'model/3mf')
              }
            >
              3MF
            </button>
          </div>
        </section>
      </div>
      <section className="card pad below">
        <h2>Mechanical interfaces</h2>
        {selectedSolid && <Note>{selectedSolid}</Note>}
        {plan.problem ? (
          <Note warn>{plan.problem} The viewport shows the shell without board posts.</Note>
        ) : (
          <p>
            <strong>{plan.name}</strong> uses {plan.posts.length} mounting posts located from the
            board holes. Post height is 5 mm. Check screw fit and connector access on a first
            article.
          </p>
        )}
        <p>
          The two-part tool makes a fit prototype of the base. Allow for print tolerance and casting
          shrinkage. Cable glands, production sealing and power-stage heat transfer need independent
          design.
        </p>
      </section>
    </>
  );
}
export function Guide({ p, edit, go }: { p: Project; edit: EditProject; go: () => void }) {
  const [picked, setPicked] = useState('');
  const stages = lessons(p),
    i = Math.min(p.step, stages.length - 1),
    s = stages[i];
  const net = useMemo(
    () => circuitBoardInfo(p.circuit, { placements: p.passiveParts }),
    [p.circuit, p.passiveParts],
  );
  const state = useMemo(
    () => ({
      mode: s[1] === 'circuit' && !net.ok ? ('blocks' as ViewMode) : s[1],
      selected: s[2],
      variant: p.config.variant,
      blocks: p.blocks,
      controllerLayout: controllerLayout(p.daqParts, p.config.filters),
      conceptPlacements: p.conceptParts,
      layout: net.ok ? net.layout : null,
      mesh:
        s[1] === 'mechanical'
          ? makeCaseMesh('base', p.mechanical, mountingPlan(p).problem ? [] : mountingPlan(p).posts)
          : null,
    }),
    [s, net, p],
  );
  return (
    <>
      <Heading
        category="Guided assembly"
        title="Build guide"
        desc="Follow the project from catalog evidence to a first-article review."
      />
      <div className="lab-split">
        <section className="card pad">
          <div className="sub-head">
            <h2>Procedure</h2>
            <code>
              {p.completed.length}/{stages.length}
            </code>
          </div>
          <div className="progress">
            <span style={{ width: (100 * p.completed.length) / stages.length + '%' }} />
          </div>
          <div className="steps">
            {stages.map(([title], k) => (
              <button
                key={k}
                className={k === i ? 'active' : ''}
                onClick={() => {
                  edit({ step: k });
                  setPicked('');
                }}
              >
                <span>
                  {p.completed.includes(k) ? <Check size={15} /> : String(k + 1).padStart(2, '0')}
                </span>
                {title}
              </button>
            ))}
          </div>
        </section>
        <div>
          <Stage
            compact
            mode={state.mode}
            state={state}
            model={projectName(p)}
            title="Step preview"
            onPick={(_, detail) => setPicked(detail.title + ' — ' + detail.description)}
          />
          {picked && <Note>{picked}</Note>}
          <section className="card pad below">
            <h2>{s[0]}</h2>
            <p>{s[3]}</p>
            <Note>{s[4]}</Note>
            <div className="splitline">
              <label className="checkline">
                <input
                  type="checkbox"
                  checked={p.completed.includes(i)}
                  onChange={(e) =>
                    edit({
                      completed: e.target.checked
                        ? [...p.completed, i]
                        : p.completed.filter((n) => n !== i),
                    })
                  }
                />{' '}
                Mark reviewed
              </label>
              <button
                className="btn"
                onClick={() => {
                  setPicked('');
                  if (i < stages.length - 1) edit({ step: i + 1 });
                  else go();
                }}
              >
                {i < stages.length - 1 ? 'Next step' : 'Review outputs'}
                <ChevronRight size={15} />
              </button>
            </div>
          </section>
        </div>
      </div>
    </>
  );
}
