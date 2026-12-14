'use client';
import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  Activity,
  ArrowDownToLine,
  ArrowUpRight,
  Check,
  CircuitBoard,
  Crosshair,
  Download,
  FileUp,
  GitBranch,
  Layers3,
  Library,
  Maximize2,
  Minus,
  MousePointer2,
  Plus,
  Redo2,
  RotateCw,
  Search,
  Settings2,
  Trash2,
  Undo2,
  Unplug,
  Waypoints,
  X,
} from 'lucide-react';
import type { Project, EditProject } from '@/lib/project';
import { saveFile, Modal } from './ui';
import {
  branchCurrents,
  circuitFiles,
  eng,
  numberValue,
  parseSpice,
  simulateCircuit,
  type Circuit,
  type CircuitPart,
  type CircuitRules,
  type PartType,
} from '@/lib/labs/circuit-lab';
import { readCircuit, serializeCircuit } from '@/lib/labs/circuit-document';
import { sourceCatalog, sourceFor, type SourcedDevice } from '@/lib/labs/component-catalog';
import { deviceLibrary, deviceNames, units } from '@/lib/labs/devices';
import {
  addDevice,
  allNets,
  circuitPreset,
  connectPins,
  detachPin,
  pinKeys,
  pinName,
  pinPosition,
  position,
  symbolAngle,
  type PinKey,
  type Terminal,
} from '@/lib/labs/editor';
import { circuitBoardFiles, circuitBoardInfo, type BoardLayout } from '@/lib/cad/circuit-pcb';
import { zipFiles } from '@/lib/engineering/engineering';
import { BoardSchematic } from './BoardSchematic';
import { defaultStudyBoard, type StudyBoardId } from '@/lib/schematic/board-study';

type View = 'schematic' | 'pcb' | 'analysis';
type Snapshot = { circuit: Circuit; passiveParts: Project['passiveParts'] };
type Drag = {
  kind: 'symbol' | 'footprint';
  ref: string;
  x: number;
  y: number;
  clientX: number;
  clientY: number;
};
type XY = { x: number; y: number };
const colors = ['#81c8bd', '#e3aa74', '#a8bfe7', '#cfb487', '#88baa0', '#b4a4d3'];
const rulesList: [keyof CircuitRules, string, number, number, number][] = [
  ['width', 'Outline width', 10, 300, 0.5],
  ['height', 'Outline height', 10, 300, 0.5],
  ['track', 'Trace width', 0.2, 1, 0.05],
  ['clearance', 'Copper clearance', 0.15, 0.8, 0.05],
  ['viaDiameter', 'Via diameter', 0.55, 1.4, 0.05],
  ['viaDrill', 'Via drill', 0.25, 0.65, 0.05],
];
function symbol(type: PartType, closed = false) {
  switch (type) {
    case 'R':
      return <path d="M-44 0h21l4-8 7 16 8-16 8 16 8-16 7 16 4-8h21" />;
    case 'C':
      return <path d="M-44 0h39m0-16v32m10-32v32m0-16h39" />;
    case 'L':
      return (
        <path d="M-44 0h17c0-17 13-17 13 0 0-17 13-17 13 0 0-17 13-17 13 0 0-17 13-17 13 0h19" />
      );
    case 'V':
      return (
        <>
          <path d="M-44 0h24m40 0h24" />
          <circle r={20} />
          <path d="M-12 0h8m-4-4v8M4 0h8" />
        </>
      );
    case 'M':
      return (
        <path d="M-44 0h25m0-16v32m6-34v10m0 3v10m0 3v10m0-31h28v-14h17m-45 40h28v14h17m-38-22 -5 3 5 3" />
      );
    case 'Q':
      return (
        <>
          <path d="M-44 0h31m0-19v38m0-10 31 18h14m-45-36 31-18h14m-15 48 1 6-7-1" />
        </>
      );
    case 'D':
    case 'E':
      return (
        <>
          <path d="M-44 0h26l0-13 27 13-27 13V0m27-15v30m0-15h35" />
          {type === 'E' && <path d="m8-20 10-12m-6 1 6-1v6m8 9 9-10m-5 0h5v5" />}
        </>
      );
    case 'S':
      return (
        <>
          <path d={closed ? 'M-44 0h27m2 0h32m2 0h25' : 'M-44 0h27m2 0 28-18m6 18h25'} />
          <circle cx={-15} r={2.8} />
          <circle cx={17} r={2.8} />
        </>
      );
    case 'J':
      return (
        <>
          <path d="M-44 0h24m40 0h24" />
          <rect x={-20} y={-11} width={40} height={22} rx={3} />
          <circle cx={-9} r={3} />
          <circle cx={9} r={3} />
        </>
      );
  }
}
const valueText = (p: CircuitPart) =>
  ['R', 'C', 'L', 'V'].includes(p.type)
    ? eng(p.value, units[p.type])
    : p.type === 'S'
      ? p.value
        ? 'Closed'
        : 'Open'
      : p.type === 'Q'
        ? 'β ' + p.value
        : p.type === 'M'
          ? '2N7002'
          : p.type === 'D'
            ? '1N4148W'
            : p.type === 'E'
              ? '630 nm'
              : '1 × 2';
function NumberField({
  name,
  value,
  onUpdate,
  min,
  max,
  step = 'any',
}: {
  name: string;
  value: number;
  onUpdate: (n: number) => void;
  min?: number;
  max?: number;
  step?: number | string;
}) {
  return (
    <label className="ce-field">
      <span>{name}</span>
      <input
        type="number"
        aria-label={name}
        defaultValue={value}
        key={value}
        min={min}
        max={max}
        step={step}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        onBlur={(e) => {
          const n = e.currentTarget.valueAsNumber;
          if (e.currentTarget.validity.valid && Number.isFinite(n)) {
            if (n !== value) onUpdate(n);
          } else e.currentTarget.value = String(value);
        }}
      />
    </label>
  );
}
function svgPoint(e: ReactPointerEvent<SVGElement>, el: SVGSVGElement): XY {
  const pt = el.createSVGPoint();
  pt.x = e.clientX;
  pt.y = e.clientY;
  const ctm = el.getScreenCTM();
  return ctm ? pt.matrixTransform(ctm.inverse()) : { x: 0, y: 0 };
}
function LayerBoard({
  board,
  selected,
  onSelect,
  onDrop,
  visible,
  net,
}: {
  board: BoardLayout;
  selected: string;
  onSelect: (ref: string) => void;
  onDrop: (ref: string, x: number, y: number) => void;
  visible: { F: boolean; B: boolean };
  net: string;
}) {
  const viewport = useRef<SVGSVGElement>(null),
    drag = useRef<Drag | null>(null);
  const [ghost, setGhost] = useState<XY | null>(null);
  const h = board.height;
  return (
    <svg
      ref={viewport}
      className="ce-pcb-canvas"
      viewBox={[-3, -3, board.width + 6, h + 6].join(' ')}
      aria-label="PCB placement and routed copper"
      onPointerMove={(e) => {
        if (drag.current && viewport.current) setGhost(svgPoint(e, viewport.current));
      }}
      onPointerCancel={() => {
        drag.current = null;
        setGhost(null);
      }}
      onPointerUp={(e) => {
        if (!drag.current || !viewport.current) return;
        const d = drag.current,
          pt = svgPoint(e, viewport.current);
        drag.current = null;
        setGhost(null);
        if (Math.hypot(e.clientX - d.clientX, e.clientY - d.clientY) > 3)
          onDrop(d.ref, Math.round((d.x + pt.x) * 20) / 20, Math.round((d.y - pt.y) * 20) / 20);
      }}
    >
      <rect
        width={board.width}
        height={h}
        rx=".45"
        fill="var(--panel2)"
        stroke="var(--muted)"
        strokeWidth=".15"
      />
      {board.holes.map((v, i) => (
        <circle
          key={i}
          cx={v.at[0]}
          cy={h - v.at[1]}
          r={v.diameter / 2}
          fill="var(--bg)"
          stroke="var(--muted)"
          strokeWidth=".16"
        />
      ))}
      {(['B', 'F'] as const).map(
        (side) =>
          visible[side] && (
            <g key={side} stroke={side === 'F' ? '#d7a06b' : '#70afce'} strokeLinecap="round">
              {board.tracks
                .filter((t) => t.side === side)
                .map((t, i) => (
                  <path
                    key={i}
                    opacity={!net || net === t.net?.toString() ? 0.92 : 0.18}
                    strokeWidth={t.width}
                    d={'M' + t.points.map(([x, y]) => x + ' ' + (h - y)).join('L')}
                  />
                ))}
            </g>
          ),
      )}
      {board.vias.map((v, i) => (
        <g key={i}>
          <circle r={v.diameter / 2} cx={v.at[0]} cy={h - v.at[1]} fill="#d6bb88" />
          <circle r={v.drill / 2} cx={v.at[0]} cy={h - v.at[1]} fill="var(--bg)" />
        </g>
      ))}
      {board.parts.map((p) => (
        <g
          key={p.ref}
          role="button"
          tabIndex={0}
          aria-label={'Select footprint ' + p.ref}
          onKeyDown={(e) => {
            if (e.key === 'Enter') onSelect(p.ref);
          }}
          onPointerDown={(e) => {
            if (!viewport.current) return;
            e.preventDefault();
            const xy = svgPoint(e, viewport.current);
            onSelect(p.ref);
            drag.current = {
              kind: 'footprint',
              ref: p.ref,
              x: p.x - xy.x,
              y: p.y + xy.y,
              clientX: e.clientX,
              clientY: e.clientY,
            };
            viewport.current.setPointerCapture(e.pointerId);
          }}
        >
          <rect
            x={p.x - p.body[0] / 2 - 0.2}
            y={h - p.y - p.body[1] / 2 - 0.2}
            width={p.body[0] + 0.4}
            height={p.body[1] + 0.4}
            rx=".22"
            fill={p.ref === selected ? 'var(--accent-soft)' : 'var(--panel)'}
            stroke={p.ref === selected ? 'var(--accent-strong)' : 'var(--muted)'}
            strokeWidth={p.ref === selected ? '.18' : '.12'}
          />
          {p.pads.map((q) => (
            <g key={q.pin}>
              <rect
                x={q.at[0] - q.size[0] / 2}
                y={h - q.at[1] - q.size[1] / 2}
                width={q.size[0]}
                height={q.size[1]}
                rx={q.shape === 'circle' ? q.size[0] / 2 : 0.12}
                fill={net === q.net ? 'var(--accent-strong)' : '#ccac76'}
              />
              {q.thru && <circle cx={q.at[0]} cy={h - q.at[1]} r={q.drill / 2} fill="var(--bg)" />}
            </g>
          ))}
          <text
            x={p.label[0]}
            y={h - p.label[1] + 0.32}
            fontSize=".95"
            fill="var(--ink)"
            textAnchor="middle"
          >
            {p.ref}
          </text>
        </g>
      ))}
      {ghost && (
        <circle
          cx={ghost.x}
          cy={ghost.y}
          r="1.35"
          fill="none"
          stroke="var(--focus)"
          strokeWidth=".2"
        />
      )}
    </svg>
  );
}

function CircuitEditor({
  p,
  edit,
  onLayout,
}: {
  p: Project;
  edit: EditProject;
  onLayout?: () => void;
}) {
  const c = p.circuit,
    placements = p.passiveParts;
  const [view, setView] = useState<View>('schematic'),
    [selected, setSelected] = useState(
      c.parts.find((x) => x.type === 'R')?.id || c.parts[0]?.id || '',
    ),
    [tool, setTool] = useState<'select' | 'wire'>('select'),
    [wire, setWire] = useState<Terminal | null>(null);
  const [search, setSearch] = useState(''),
    [message, setMessage] = useState(''),
    [pending, setPending] = useState(''),
    [inspect, setInspect] = useState(''),
    [layer, setLayer] = useState({ F: true, B: true }),
    [cursor, setCursor] = useState(0),
    [zoom, setZoom] = useState(1),
    [showRules, setShowRules] = useState(false);
  const [catalog, setCatalog] = useState(false);
  const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false });
  const past = useRef<Snapshot[]>([]),
    future = useRef<Snapshot[]>([]),
    surface = useRef<SVGSVGElement>(null),
    drag = useRef<Drag | null>(null),
    file = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<(XY & { ref: string }) | null>(null),
    [importError, setImportError] = useState('');
  const analysis = useMemo(() => simulateCircuit(c), [c]),
    nets = useMemo(() => allNets(c), [c]),
    physical = useMemo(() => circuitBoardInfo(c, { placements }), [c, placements]);
  const part = c.parts.find((x) => x.id === selected),
    phys = physical.ok
      ? physical.layout.parts.find((x) => x.ref === selected || x.sim === selected)
      : undefined;
  const visibleParts = useMemo(
    () =>
      c.parts.map((item) =>
        preview && preview.ref === item.id ? { ...item, sx: preview.x, sy: preview.y } : item,
      ),
    [c.parts, preview],
  );
  const connections = new Map<string, Array<{ x: number; y: number; ref: string; key: PinKey }>>();
  visibleParts.forEach((item, i) =>
    pinKeys(item).forEach((k) => {
      const net = item[k]!;
      connections.set(net, [
        ...(connections.get(net) || []),
        { ...pinPosition(item, k, i), ref: item.id, key: k },
      ]);
    }),
  );
  const sheetW = Math.max(715, ...visibleParts.map((item, i) => position(item, i).x + 90)),
    sheetH = Math.max(310, ...visibleParts.map((item, i) => position(item, i).y + 69));
  function commit(circuit: Circuit, passiveParts = placements) {
    past.current.push({ circuit: c, passiveParts: placements });
    if (past.current.length > 45) past.current.shift();
    future.current = [];
    edit({ circuit, passiveParts });
    setHistoryState({ canUndo: past.current.length > 0, canRedo: future.current.length > 0 });
  }
  function history(back: boolean) {
    const from = back ? past.current : future.current,
      to = back ? future.current : past.current;
    const next = from.pop();
    if (next) {
      to.push({ circuit: c, passiveParts: placements });
      edit(next);
      setWire(null);
      setHistoryState({ canUndo: past.current.length > 0, canRedo: future.current.length > 0 });
    }
  }
  const change = (id: string, patch: Partial<CircuitPart>) =>
    commit({ ...c, parts: c.parts.map((x) => (x.id === id ? { ...x, ...patch } : x)) });
  function notify(fn: () => void) {
    try {
      setMessage('');
      fn();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    }
  }
  function insert(type: PartType, value: number) {
    const next = addDevice(c, type, value);
    commit(next);
    setSelected(next.parts.at(-1)!.id);
    setView('schematic');
    setTool('wire');
    setWire(null);
  }
  function choosePin(t: Terminal) {
    notify(() => {
      setSelected(t.ref);
      if (tool !== 'wire') {
        setInspect(String(c.parts.find((x) => x.id === t.ref)?.[t.key] || ''));
        return;
      }
      if (!wire) {
        setWire(t);
        return;
      }
      const next = connectPins(c, wire, t);
      if (next !== c) commit(next);
      setWire(null);
    });
  }
  function move(ref: string, x: number, y: number, rotation?: number) {
    notify(() => {
      const pi = physical.ok ? physical.layout.parts.find((i) => i.ref === ref) : undefined;
      if (!pi) return;
      const patch = {
          ...placements,
          [ref]: { x, y, rotation: (rotation ?? pi.rotation) as 0 | 90 | 180 | 270 },
        },
        check = circuitBoardInfo(c, { placements: patch });
      if (!check.ok) throw Error(check.reason);
      commit(c, patch);
    });
  }
  function exportZip() {
    notify(() => {
      const data = circuitBoardFiles(c, { placements });
      saveFile(
        'signal-board.zip',
        zipFiles({
          ...data,
          ...circuitFiles(c),
          'signal-circuit.json': serializeCircuit(c, placements),
        }),
        'application/zip',
      );
    });
  }
  async function load(f: File) {
    try {
      if (f.size > 262144) throw Error('Choose a netlist or circuit file smaller than 256 KiB.');
      const s = await f.text();
      const { circuit: next, placements: restored } = f.name.toLowerCase().endsWith('.json')
        ? readCircuit(s)
        : { circuit: parseSpice(s), placements: {} };
      commit(next, restored);
      setSelected(next.parts[0]?.id || '');
      setMessage('Imported ' + f.name + '.');
      setImportError('');
    } catch (e) {
      setImportError(String((e as Error).message));
    } finally {
      if (file.current) file.current.value = '';
    }
  }
  const snap = analysis.samples[Math.min(cursor, analysis.samples.length - 1)];
  const electricalErr = analysis.error || analysis.dcError || analysis.acError;
  return (
    <section className="ce">
      <header className="ce-head">
        <div>
          <div className="ce-crumb">
            <CircuitBoard size={14} /> Electrical design
          </div>
          <h1>Circuit editor</h1>
          <p>Connect devices, test the circuit and route the board.</p>
        </div>
        <div className="ce-head-actions">
          <button className="btn" onClick={() => file.current?.click()}>
            <FileUp size={15} />
            Import
          </button>
          <button className="btn primary" disabled={!physical.ok} onClick={exportZip}>
            <Download size={15} />
            Export PCB
          </button>
          <input
            ref={file}
            hidden
            type="file"
            accept=".cir,.sp,.spice,.net,.txt,.json"
            onChange={(e) => {
              if (e.target.files?.[0]) void load(e.target.files[0]);
            }}
          />
        </div>
      </header>
      {importError && (
        <p className="ce-error" role="alert">
          {importError}
        </p>
      )}
      <div className="ce-studio">
        <div className="ce-tabs" aria-label="Editor views">
          {(
            [
              ['schematic', GitBranch, 'Schematic'],
              ['pcb', Layers3, 'PCB layout'],
              ['analysis', Activity, 'Analysis'],
            ] as const
          ).map(([v, Icon, label]) => (
            <button
              key={v}
              aria-pressed={view === v}
              onClick={() => {
                setView(v);
                setWire(null);
                setMessage('');
              }}
            >
              <Icon size={16} />
              {label}
            </button>
          ))}
          <span className="ce-stat">
            {c.parts.length} devices <i /> {nets.length} nets
          </span>
        </div>
        <div className="ce-columns">
          <aside className="ce-library">
            <h2>
              <Library size={16} />
              Parts library
            </h2>
            <label className="ce-search">
              <Search size={14} />
              <input
                aria-label="Search components"
                placeholder="Find component"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            {['Passives', 'Semiconductors', 'Interfaces'].map((g) => {
              const rows = deviceLibrary.filter(
                (x) =>
                  x.family === g &&
                  (x.label + ' ' + x.model).toLowerCase().includes(search.toLowerCase()),
              );
              return (
                rows.length > 0 && (
                  <div key={g} className="ce-family">
                    <h3>{g}</h3>
                    {rows.map((d) => (
                      <button
                        key={d.type}
                        title={d.model}
                        onClick={() =>
                          notify(() => {
                            insert(d.type, d.value);
                          })
                        }
                      >
                        <svg viewBox="-47 -28 94 56" aria-hidden="true">
                          <g>{symbol(d.type)}</g>
                        </svg>
                        <span>{d.label}</span>
                        <Plus size={12} />
                      </button>
                    ))}
                  </div>
                )
              );
            })}
            <button className="ce-browse" onClick={() => setCatalog(true)}>
              <Library size={14} /> Browse part numbers
            </button>
            <label className="ce-preset">
              <span>Load example</span>
              <select
                aria-label="Load circuit example"
                value=""
                onChange={(e) => {
                  if (e.target.value) setPending(e.target.value);
                }}
              >
                <option value="">Choose a circuit…</option>
                <option value="lowpass">RC low-pass</option>
                <option value="indicator">Switched LED</option>
                <option value="transistor">NPN bias stage</option>
                <option value="rlc">RLC low-pass</option>
                <option value="mosfet">MOSFET switch</option>
              </select>
            </label>
          </aside>
          <section className="ce-work">
            <div className="ce-tools">
              <div>
                {view === 'schematic' ? (
                  <>
                    <button
                      className={tool === 'select' ? 'active' : ''}
                      title="Select and move symbols"
                      aria-label="Select and move symbols"
                      onClick={() => {
                        setTool('select');
                        setWire(null);
                      }}
                    >
                      <MousePointer2 size={16} />
                    </button>
                    <button
                      className={tool === 'wire' ? 'active' : ''}
                      aria-label="Connect pins"
                      title="Connect pins"
                      onClick={() => {
                        setTool('wire');
                        setWire(null);
                      }}
                    >
                      <Waypoints size={17} />
                    </button>
                    <span />
                    <button
                      title="Zoom out"
                      aria-label="Zoom out"
                      onClick={() => setZoom((z) => Math.max(0.6, z - 0.2))}
                    >
                      <Minus size={15} />
                    </button>
                    <button
                      title="Zoom in"
                      aria-label="Zoom in"
                      onClick={() => setZoom((z) => Math.min(2.4, z + 0.2))}
                    >
                      <Plus size={15} />
                    </button>
                    <button
                      title="Fit schematic"
                      aria-label="Fit schematic"
                      onClick={() => setZoom(1)}
                    >
                      <Maximize2 size={15} />
                    </button>
                  </>
                ) : view === 'pcb' ? (
                  <>
                    {(['F', 'B'] as const).map((side) => (
                      <button
                        key={side}
                        className={layer[side] ? 'active' : ''}
                        onClick={() => setLayer({ ...layer, [side]: !layer[side] })}
                      >
                        {side}.Cu
                      </button>
                    ))}
                    <button
                      title="Board design rules"
                      aria-label="Board design rules"
                      onClick={() => setShowRules(true)}
                    >
                      <Settings2 size={16} />
                    </button>
                  </>
                ) : (
                  <span className="ce-mode">DC / small-signal AC</span>
                )}
              </div>
              <div>
                <button
                  aria-label="Undo change"
                  title="Undo change"
                  disabled={!historyState.canUndo}
                  onClick={() => history(true)}
                >
                  <Undo2 size={15} />
                </button>
                <button
                  aria-label="Redo change"
                  title="Redo change"
                  disabled={!historyState.canRedo}
                  onClick={() => history(false)}
                >
                  <Redo2 size={15} />
                </button>
              </div>
            </div>
            {view === 'schematic' ? (
              <div className="ce-sheet-scroll">
                <svg
                  ref={surface}
                  className="ce-sheet"
                  style={{
                    minWidth: Math.max(420, 640 * zoom),
                    width: zoom >= 1 ? zoom * 100 + '%' : '100%',
                    minHeight: Math.min(730, sheetH * 0.87),
                  }}
                  viewBox={'0 0 ' + sheetW + ' ' + sheetH}
                  aria-label="Interactive circuit schematic"
                  onPointerCancel={() => {
                    drag.current = null;
                    setPreview(null);
                  }}
                  onPointerMove={(e) => {
                    if (!drag.current || !surface.current) return;
                    const t = svgPoint(e, surface.current);
                    setPreview({
                      ref: drag.current.ref,
                      x: Math.max(65, Math.min(1120, Math.round((drag.current.x + t.x) / 5) * 5)),
                      y: Math.max(62, Math.min(1120, Math.round((drag.current.y + t.y) / 5) * 5)),
                    });
                  }}
                  onPointerUp={(e) => {
                    if (
                      drag.current &&
                      preview &&
                      Math.hypot(
                        e.clientX - drag.current.clientX,
                        e.clientY - drag.current.clientY,
                      ) > 3
                    )
                      change(drag.current.ref, { sx: preview.x, sy: preview.y });
                    drag.current = null;
                    setPreview(null);
                  }}
                >
                  {[...connections].map(([net, pts], i) => {
                    const sorted = [...pts].sort((a, b) => a.x - b.x),
                      tone = net === '0' ? 'var(--muted)' : colors[i % colors.length];
                    const picked =
                      inspect === net ||
                      (wire && c.parts.find((v) => v.id === wire.ref)?.[wire.key] === net);
                    return (
                      <g
                        key={net}
                        className="ce-net"
                        stroke={picked ? 'var(--accent-strong)' : tone}
                        strokeWidth={picked ? 2.5 : 1.65}
                        fill="none"
                      >
                        {sorted.slice(1).map((b, j) => {
                          const a = sorted[j],
                            sameY = Math.abs(a.y - b.y) < 1,
                            mid =
                              net === '0'
                                ? Math.max(a.y, b.y) + 32
                                : Math.min(a.y, b.y) - 19 - (i % 3) * 8;
                          return (
                            <path
                              key={j}
                              d={
                                sameY && net !== '0'
                                  ? 'M' + a.x + ' ' + a.y + 'H' + b.x
                                  : 'M' + a.x + ' ' + a.y + 'V' + mid + 'H' + b.x + 'V' + b.y
                              }
                            />
                          );
                        })}
                        {net === '0' && (
                          <path
                            d={'M' + pts[0].x + ' ' + pts[0].y + 'v25m-8 0h16m-13 4h10m-7 4h4'}
                          />
                        )}
                        <text
                          x={sorted[0].x + 6}
                          y={sorted[0].y - 5}
                          stroke="none"
                          fill={picked ? 'var(--accent-strong)' : tone}
                          fontSize="10"
                        >
                          {net === '0' ? 'GND' : net}
                        </text>
                      </g>
                    );
                  })}
                  {visibleParts.map((item, i) => {
                    const loc = position(item, i),
                      a = symbolAngle(item);
                    return (
                      <g key={item.id}>
                        <g
                          className={'ce-symbol ' + (item.id === selected ? 'chosen' : '')}
                          transform={'translate(' + loc.x + ' ' + loc.y + ')'}
                          role="button"
                          tabIndex={0}
                          aria-label={
                            item.id + ' ' + valueText(item) + ' · ' + deviceNames[item.type]
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') setSelected(item.id);
                          }}
                          onPointerDown={(e) => {
                            e.preventDefault();
                            setSelected(item.id);
                            if (tool === 'wire' || !surface.current) return;
                            const t = svgPoint(e, surface.current);
                            drag.current = {
                              kind: 'symbol',
                              ref: item.id,
                              x: loc.x - t.x,
                              y: loc.y - t.y,
                              clientX: e.clientX,
                              clientY: e.clientY,
                            };
                            surface.current.setPointerCapture(e.pointerId);
                          }}
                        >
                          <rect className="ce-hit" x={-48} y={-32} width={96} height={64} rx={6} />
                          <g transform={'rotate(' + a + ')'} className="ce-mark">
                            {symbol(item.type, item.value >= 0.5)}
                          </g>
                          <text
                            x={a % 180 ? 28 : 0}
                            y={a % 180 ? -9 : -28}
                            textAnchor={a % 180 ? 'start' : 'middle'}
                            className="ce-ref"
                          >
                            {item.id + ' '}
                          </text>
                          <text
                            x={a % 180 ? 28 : 0}
                            y={a % 180 ? 10 : 35}
                            textAnchor={a % 180 ? 'start' : 'middle'}
                            className="ce-val"
                          >
                            {valueText(item)}
                          </text>
                        </g>
                        {pinKeys(item).map((k) => {
                          const pos = pinPosition(item, k, i),
                            pin = { ref: item.id, key: k };
                          return (
                            <g
                              className={
                                'ce-pin ' + (wire?.ref === item.id && wire.key === k ? 'first' : '')
                              }
                              key={k}
                              role="button"
                              tabIndex={0}
                              aria-label={item.id + ' ' + pinName(item, k) + ' pin ' + item[k]}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  choosePin(pin);
                                }
                              }}
                              onClick={(e) => {
                                e.stopPropagation();
                                choosePin(pin);
                              }}
                            >
                              <title>
                                {item.id} · {pinName(item, k)} · {item[k]}
                              </title>
                              <circle cx={pos.x} cy={pos.y} r={10} fill="transparent" />
                              <circle cx={pos.x} cy={pos.y} r={3.4} className="ce-contact" />
                            </g>
                          );
                        })}
                      </g>
                    );
                  })}
                </svg>
              </div>
            ) : view === 'pcb' ? (
              <div className="ce-boardzone">
                {physical.ok ? (
                  <LayerBoard
                    board={physical.layout}
                    selected={phys?.ref || selected}
                    visible={layer}
                    net={inspect}
                    onSelect={(ref) => {
                      const v = physical.layout.parts.find((v) => v.ref === ref);
                      setSelected(v?.sim === 'OUT' ? ref : v?.sim || ref);
                    }}
                    onDrop={move}
                  />
                ) : (
                  <div className="ce-issue">
                    <CircuitBoard size={32} />
                    <h3>Routing needs attention</h3>
                    <p>{physical.reason}</p>
                    <button className="btn" onClick={() => setShowRules(true)}>
                      Edit board rules
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="ce-analysis">
                <h2>Frequency response</h2>
                {analysis.samples.length > 0 ? (
                  <>
                    <Bode samples={analysis.samples} index={cursor} />
                    <label>
                      Inspect frequency
                      <input
                        type="range"
                        aria-label="Inspect frequency"
                        min="0"
                        max={analysis.samples.length - 1}
                        value={Math.min(cursor, analysis.samples.length - 1)}
                        onChange={(e) => setCursor(+e.target.value)}
                      />
                    </label>
                    <div className="ce-values">
                      <span>{eng(snap.hz, 'Hz')}</span>
                      <span>{snap.db?.toFixed(2) ?? '−∞'} dBV</span>
                      <span>{snap.phase?.toFixed(2) ?? '—'}°</span>
                    </div>
                  </>
                ) : (
                  <p className="ce-error">{analysis.acError || analysis.error}</p>
                )}
                <h3>DC operating point</h3>
                {analysis.dc ? (
                  <div className="ce-dc">
                    {Object.entries(analysis.dc).map(([n, v]) => (
                      <span key={n}>
                        <i>{n === '0' ? 'GND' : n}</i>
                        <b>{eng(v, 'V')}</b>
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="ce-error">{analysis.dcError || analysis.error}</p>
                )}
              </div>
            )}
            <div className="ce-status">
              <span className={physical.ok ? 'good' : 'bad'}>
                {physical.ok ? <Check size={13} /> : <Crosshair size={13} />}{' '}
                {physical.ok ? physical.nets + ' routed nets' : 'Layout needs review'}
              </span>
              <span>
                {view === 'schematic'
                  ? tool === 'wire'
                    ? wire
                      ? 'Select destination terminal'
                      : 'Select first terminal'
                    : 'Drag a symbol to move'
                  : view === 'pcb'
                    ? 'Drag a footprint to reroute'
                    : 'Magnitude relative to 1 V'}
              </span>
            </div>
          </section>
          <aside className="ce-inspect">
            <h2>
              <Settings2 size={15} />
              {view === 'analysis' ? 'Analysis setup' : 'Inspector'}
            </h2>
            {view === 'analysis' ? (
              <>
                <label className="ce-field">
                  <span>Probe node</span>
                  <select
                    value={c.output}
                    onChange={(e) => commit({ ...c, output: e.target.value })}
                  >
                    {nets.map((n) => (
                      <option key={n}>{n}</option>
                    ))}
                  </select>
                </label>
                <NumberField
                  key="Start frequency · Hz"
                  name="Start frequency · Hz"
                  value={c.startHz}
                  onUpdate={(v) => commit({ ...c, startHz: v })}
                  min={0.000001}
                  max={c.endHz}
                />
                <NumberField
                  key="Stop frequency · Hz"
                  name="Stop frequency · Hz"
                  value={c.endHz}
                  onUpdate={(v) => commit({ ...c, endHz: v })}
                  min={c.startHz}
                  max={1e10}
                />
                <NumberField
                  key="Points per decade"
                  name="Points per decade"
                  value={c.perDecade}
                  onUpdate={(v) => commit({ ...c, perDecade: v })}
                  min={1}
                  max={40}
                  step={1}
                />
                <p className="ce-help">
                  AC uses the DC bias point for diode, LED and transistor gain. The MOSFET uses a
                  level-1 model. These models omit switching charge and thermal effects.
                </p>
                <button
                  className="ce-link"
                  disabled={!analysis.samples.length}
                  onClick={() =>
                    saveFile('frequency-response.csv', circuitFiles(c)['circuit-ac.csv'])
                  }
                >
                  <Download size={14} /> AC samples
                </button>
              </>
            ) : view === 'pcb' ? (
              <>
                <div className="ce-part-heading">
                  <small>Footprint</small>
                  <strong>{phys?.ref || 'Board outline'}</strong>
                  <span>{phys?.value || 'Two-layer FR-4'}</span>
                </div>
                {phys && (
                  <>
                    <NumberField
                      key="X position · mm"
                      name="X position · mm"
                      value={phys.x}
                      onUpdate={(v) => move(phys.ref, v, phys.y)}
                      min={0}
                      max={300}
                      step={0.05}
                    />
                    <NumberField
                      key="Y position · mm"
                      name="Y position · mm"
                      value={phys.y}
                      onUpdate={(v) => move(phys.ref, phys.x, v)}
                      min={0}
                      max={300}
                      step={0.05}
                    />
                    <button
                      className="ce-link"
                      onClick={() => move(phys.ref, phys.x, phys.y, (phys.rotation + 90) % 360)}
                    >
                      <RotateCw size={14} /> Rotate {phys.rotation}°
                    </button>
                    <small className="ce-mono">{phys.footprint}</small>
                  </>
                )}
                {physical.ok && (
                  <dl className="ce-keyvals">
                    <div>
                      <dt>Outline</dt>
                      <dd>
                        {physical.width} × {physical.height} mm
                      </dd>
                    </div>
                    <div>
                      <dt>Minimum gap</dt>
                      <dd>{physical.minClearance} mm</dd>
                    </div>
                    <div>
                      <dt>Vias</dt>
                      <dd>{physical.vias}</dd>
                    </div>
                  </dl>
                )}
                <label className="ce-field">
                  <span>Highlight copper net</span>
                  <select value={inspect} onChange={(e) => setInspect(e.target.value)}>
                    <option value="">All nets</option>
                    {nets.map((n) => (
                      <option key={n}>{n}</option>
                    ))}
                  </select>
                </label>
                <button className="ce-link" onClick={() => setShowRules(true)}>
                  <Settings2 size={14} /> Rules & outline
                </button>
                {physical.ok && onLayout && (
                  <button className="ce-link" onClick={onLayout}>
                    <ArrowUpRight size={14} /> Inspect in 3D
                  </button>
                )}
              </>
            ) : part ? (
              <>
                <div className="ce-part-heading">
                  <small>{deviceNames[part.type]}</small>
                  <strong>{part.id}</strong>
                  <span>{valueText(part)}</span>
                </div>
                {['R', 'C', 'L', 'V', 'Q', 'M'].includes(part.type) && (
                  <label className="ce-field">
                    <span>
                      {part.type === 'Q'
                        ? 'Forward gain'
                        : part.type === 'M'
                          ? 'Model threshold · V'
                          : part.type === 'V'
                            ? 'DC bias · V'
                            : 'Value · ' + units[part.type]}
                    </span>
                    <input
                      key={part.id + '-' + part.value}
                      aria-label="Component value"
                      defaultValue={part.value}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') e.currentTarget.blur();
                      }}
                      onBlur={(e) => {
                        const v = numberValue(e.target.value);
                        if (!Number.isFinite(v) || (part.type !== 'V' && v <= 0)) {
                          setMessage('Enter a positive SI component value, such as 1k or 100n.');
                          e.target.value = String(part.value);
                          return;
                        }
                        if (v !== part.value) change(part.id, { value: v });
                      }}
                    />
                  </label>
                )}
                {sourceFor(part.type, part.value) && (
                  <SourceSpec part={sourceFor(part.type, part.value)!} />
                )}
                {part.type === 'V' && (
                  <>
                    <NumberField
                      key="AC magnitude · V"
                      name="AC magnitude · V"
                      value={part.ac ?? 0}
                      onUpdate={(v) => change(part.id, { ac: v })}
                      min={0}
                      max={1e9}
                    />
                    <NumberField
                      key="Phase · degrees"
                      name="Phase · degrees"
                      value={part.phase ?? 0}
                      onUpdate={(v) => change(part.id, { phase: v })}
                      min={-3600}
                      max={3600}
                    />
                  </>
                )}
                {part.type === 'S' && (
                  <button
                    className={'ce-switch ' + (part.value ? 'on' : '')}
                    aria-pressed={Boolean(part.value)}
                    onClick={() => change(part.id, { value: part.value ? 0 : 1 })}
                  >
                    <i />
                    {part.value ? 'Switch closed' : 'Switch open'}
                  </button>
                )}
                <h3>Terminal nets</h3>
                <datalist id="ce-node-list">
                  {nets.map((n) => (
                    <option key={n} value={n} />
                  ))}
                </datalist>
                {pinKeys(part).map((k) => (
                  <div className="ce-pinfield" key={part.id + k}>
                    <label>
                      {pinName(part, k)}
                      <input
                        aria-label={part.id + ' ' + pinName(part, k) + ' net'}
                        list="ce-node-list"
                        key={part[k]}
                        defaultValue={part[k]}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') e.currentTarget.blur();
                        }}
                        onBlur={(e) => {
                          const v = e.target.value.trim().toLowerCase();
                          if (!/^[a-z0-9][a-z0-9_-]{0,15}$/.test(v)) {
                            setMessage(
                              'Use a 1–16 character node name with letters, numbers, hyphens or underscores.',
                            );
                            e.currentTarget.value = part[k]!;
                            return;
                          }
                          if (v !== part[k]) change(part.id, { [k]: v });
                        }}
                      />
                    </label>
                    <button
                      aria-label={'Detach ' + part.id + ' ' + pinName(part, k)}
                      title="Detach terminal"
                      onClick={() => commit(detachPin(c, { ref: part.id, key: k }))}
                    >
                      <Unplug size={13} />
                    </button>
                  </div>
                ))}
                <div className="ce-miniactions">
                  <button
                    className="ce-link"
                    onClick={() => change(part.id, { angle: (symbolAngle(part) + 90) % 360 })}
                  >
                    <RotateCw size={13} />
                    Rotate symbol
                  </button>
                  <button
                    aria-label={'Remove ' + part.id}
                    title={'Remove ' + part.id + ' (undo available)'}
                    onClick={() => {
                      commit({ ...c, parts: c.parts.filter((x) => x.id !== part.id) });
                      setWire(null);
                      setSelected(c.parts.find((x) => x.id !== part.id)?.id || '');
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
                {analysis.dc && ['R', 'D', 'E', 'Q', 'M', 'S', 'L', 'V'].includes(part.type) && (
                  <dl className="ce-keyvals">
                    <div>
                      <dt>
                        {part.type === 'Q'
                          ? 'Collector current'
                          : part.type === 'M'
                            ? 'Drain current'
                            : 'DC current'}
                      </dt>
                      <dd>{eng(branchCurrents(c, analysis.dc)[part.id], 'A')}</dd>
                    </div>
                  </dl>
                )}
              </>
            ) : (
              <p className="ce-help">Select a symbol to inspect its value and connections.</p>
            )}
          </aside>
        </div>
      </div>
      {message && (
        <div className="ce-notice" role="status">
          {message}
          <button aria-label="Dismiss message" onClick={() => setMessage('')}>
            <X size={13} />
          </button>
        </div>
      )}
      <div className="ce-bottom">
        <section>
          <h2>
            <Crosshair size={16} />
            Design checks
          </h2>
          <p className={electricalErr ? 'ce-warning' : 'ce-ok'}>
            {electricalErr || 'DC operating point and AC sweep solved.'}
          </p>
          <p>
            {physical.ok
              ? 'Copper connectivity, clearances, courtyards and mounting-hole spacing passed.'
              : physical.reason}
          </p>
        </section>
        <section>
          <h2>
            <ArrowDownToLine size={16} />
            Engineering files
          </h2>
          <div className="ce-file-actions">
            <button
              onClick={() =>
                saveFile('signal-circuit.json', serializeCircuit(c, placements), 'application/json')
              }
            >
              Circuit JSON
            </button>
            <button
              disabled={Boolean(analysis.error)}
              onClick={() => saveFile('signal-circuit.cir', circuitFiles(c)['circuit.cir'])}
            >
              SPICE deck
            </button>
            <button disabled={!physical.ok} onClick={exportZip}>
              CAM package
            </button>
          </div>
          <p>KiCad sources, Gerber layers, drills, BOM, placements and netlist.</p>
        </section>
      </div>
      {pending && (
        <Modal title="Load circuit example" onClose={() => setPending('')}>
          <p>
            This replaces the current circuit and footprint positions. Undo restores your previous
            design.
          </p>
          <div className="buttonline">
            <button className="btn" onClick={() => setPending('')}>
              Cancel
            </button>
            <button
              className="btn primary"
              onClick={() => {
                const next = circuitPreset(pending);
                commit(next, {});
                setSelected(next.parts[1].id);
                setPending('');
                setWire(null);
                setMessage('');
              }}
            >
              Load example
            </button>
          </div>
        </Modal>
      )}
      {catalog && (
        <CatalogDialog
          onClose={() => setCatalog(false)}
          onPick={(part) =>
            notify(() => {
              insert(part.type, part.value);
              setCatalog(false);
            })
          }
        />
      )}
      {showRules && (
        <RulesDialog
          rules={c.board || {}}
          physical={physical.ok ? physical.layout : undefined}
          onClose={() => setShowRules(false)}
          onApply={(rules) => {
            const next = { ...c, board: rules };
            const r = circuitBoardInfo(next, { placements });
            if (!r.ok) throw Error(r.reason);
            commit(next);
            setShowRules(false);
          }}
        />
      )}
    </section>
  );
}
function Bode({
  samples,
  index,
}: {
  samples: ReturnType<typeof simulateCircuit>['samples'];
  index: number;
}) {
  const valid = samples.filter((s) => s.db !== null);
  if (!valid.length)
    return <p className="ce-help">The output amplitude is zero across this sweep.</p>;
  const low = Math.floor(Math.min(...valid.map((s) => s.db!)) / 10) * 10,
    high = Math.max(low + 10, Math.ceil(Math.max(...valid.map((s) => s.db!)) / 10) * 10);
  const x = (v: number) =>
      48 +
      (500 * Math.log(v / samples[0].hz)) /
        Math.max(0.00001, Math.log(samples.at(-1)!.hz / samples[0].hz)),
    y = (v: number) => 24 + (161 * (high - v)) / (high - low);
  const cursor = samples[Math.min(samples.length - 1, index)];
  return (
    <svg className="ce-bode" viewBox="0 0 580 222" aria-label="Output frequency response in dBV">
      {[0, 1, 2, 3, 4].map((i) => {
        const yy = 24 + i * 40.25;
        return (
          <g key={i}>
            <path d={'M48 ' + yy + 'h500'} stroke="var(--line)" strokeDasharray="3 5" />
            <text x="40" y={yy + 4} textAnchor="end">
              {Number((high - ((high - low) * i) / 4).toFixed(1))}
            </text>
          </g>
        );
      })}
      <path
        d={'M' + valid.map((s) => x(s.hz) + ' ' + y(s.db!)).join('L')}
        fill="none"
        stroke="var(--accent)"
        strokeWidth="2.5"
      />
      {cursor.db !== null && (
        <g>
          <path d={'M' + x(cursor.hz) + ' 24V186'} stroke="var(--muted)" strokeDasharray="3 3" />
          <circle cx={x(cursor.hz)} cy={y(cursor.db)} r={4} fill="var(--accent-strong)" />
        </g>
      )}
      <text x="48" y="207">
        {eng(samples[0].hz, 'Hz')}
      </text>
      <text x="548" y="207" textAnchor="end">
        {eng(samples.at(-1)!.hz, 'Hz')}
      </text>
    </svg>
  );
}
function RulesDialog({
  rules,
  physical,
  onClose,
  onApply,
}: {
  rules: CircuitRules;
  physical?: BoardLayout;
  onClose: () => void;
  onApply: (rules: CircuitRules) => void;
}) {
  const [draft, setDraft] = useState<CircuitRules>({ ...rules }),
    [error, setError] = useState('');
  const ref = {
    width: physical?.width ?? 45,
    height: physical?.height ?? 22,
    track: 0.3,
    clearance: 0.25,
    viaDiameter: 0.76,
    viaDrill: 0.35,
  };
  return (
    <Modal title="Board outline and routing rules" onClose={onClose}>
      <p>
        Dimensions are in millimetres. Applying rules regenerates the copper and checks the updated
        layout.
      </p>
      <div className="ce-ruleform">
        {rulesList.map(([k, label, min, max, step]) => (
          <NumberField
            key={label}
            name={label}
            value={draft[k] ?? ref[k]}
            onUpdate={(v) => setDraft((o) => ({ ...o, [k]: v }))}
            min={min}
            max={max}
            step={step}
          />
        ))}
      </div>
      {error && (
        <p className="ce-error" role="alert">
          {error}
        </p>
      )}
      <div className="buttonline">
        <button className="btn" onClick={() => setDraft({})}>
          Restore automatic sizing
        </button>
        <button
          className="btn primary"
          onClick={() => {
            try {
              onApply(draft);
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        >
          Apply & route
        </button>
      </div>
    </Modal>
  );
}

function SourceSpec({ part }: { part: SourcedDevice }) {
  return (
    <div className="ce-source-spec">
      <b>{part.mpn}</b>
      <span>
        {part.maker} · {part.rating}
      </span>
      <a href={part.datasheet} target="_blank" rel="noreferrer">
        Manufacturer datasheet ↗
      </a>
    </div>
  );
}
function CatalogDialog({
  onClose,
  onPick,
}: {
  onClose: () => void;
  onPick: (p: SourcedDevice) => void;
}) {
  const [q, setQuery] = useState(''),
    [family, setFamily] = useState('All');
  const filtered = useMemo(() => {
    const search = q.toLowerCase().trim();
    return sourceCatalog
      .filter(
        (p) =>
          (family === 'All' || p.type === family) &&
          [p.label, p.mpn, p.maker, p.rating, partFamily(p)].some((t) =>
            t.toLowerCase().includes(search),
          ),
      )
      .sort((a, b) => (a.type === 'R' ? 1 : 0) - (b.type === 'R' ? 1 : 0));
  }, [q, family]);
  return (
    <Modal title="Component catalog" onClose={onClose} wide>
      <div className="ce-catalog">
        <div className="ce-catalog-tools">
          <label>
            Search parts
            <input
              aria-label="Search part numbers"
              placeholder="Value, manufacturer or MPN"
              value={q}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <label>
            Device family
            <select
              aria-label="Catalog device family"
              value={family}
              onChange={(e) => setFamily(e.target.value)}
            >
              <option>All</option>
              {(['R', 'C', 'D', 'E', 'Q', 'M'] as const).map((t) => (
                <option key={t} value={t}>
                  {deviceNames[t]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p>
          {filtered.length} {filtered.length === 1 ? 'part' : 'parts'}
        </p>
        <div className="ce-catalog-list">
          {filtered.map((item) => (
            <div key={item.mpn}>
              <div>
                <strong>{item.label}</strong>
                <b>{item.mpn}</b>
                <small>
                  {item.maker} · {item.rating}
                </small>
              </div>
              <button className="btn" aria-label={'Add ' + item.mpn} onClick={() => onPick(item)}>
                <Plus size={15} />
                Add
              </button>
            </div>
          ))}
        </div>
        {filtered.length === 0 && <p>Try a resistance, capacitance or part number.</p>}
      </div>
    </Modal>
  );
}
function partFamily(part: SourcedDevice) {
  return deviceNames[part.type];
}

export function CircuitLab({
  p,
  edit,
  onLayout,
  onInspectBoard,
}: {
  p: Project;
  edit: EditProject;
  onLayout?: () => void;
  onInspectBoard?: (board: StudyBoardId) => void;
}) {
  const [mode, setMode] = useState<'study' | 'editor'>('study');
  const [studyBoard, setStudyBoard] = useState<StudyBoardId>(() => defaultStudyBoard(p));
  return (
    <div>
      <div className="circuit-mode-switch" role="group" aria-label="Circuit lab mode">
        <button aria-pressed={mode === 'study'} onClick={() => setMode('study')}>
          <CircuitBoard size={16} />
          Study board schematics
        </button>
        <button
          aria-pressed={mode === 'editor'}
          onClick={() => {
            setStudyBoard('signal');
            setMode('editor');
          }}
        >
          <GitBranch size={16} />
          Edit signal circuit
        </button>
      </div>
      {mode === 'study' ? (
        <BoardSchematic
          p={p}
          onInspect={onInspectBoard}
          choice={studyBoard}
          onChoice={setStudyBoard}
        />
      ) : (
        <CircuitEditor p={p} edit={edit} onLayout={onLayout} />
      )}
    </div>
  );
}
