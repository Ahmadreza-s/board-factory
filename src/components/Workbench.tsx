'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowDownToLine,
  ArrowUpRight,
  Box,
  Check,
  ChevronRight,
  CircuitBoard,
  Cpu,
  FileText,
  GitBranch,
  Layers3,
  NotebookPen,
  Play,
  Square,
  Radio,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sun,
  Workflow,
  X,
  Zap,
} from 'lucide-react';
import { checkConceptPlacement } from '@/lib/cad/viewer';
import { makeModel } from '@/lib/cad/models';
import type { PartDetail, ViewerState } from '@/lib/cad/cad-types';
import { circuitBoardInfo } from '@/lib/cad/circuit-pcb';
import { controllerLayout, checkControllerLayout } from '@/lib/engineering/engineering';
import type { EditProject, Project, ViewMode, Block, Section } from '@/lib/project';
import { projectName } from '@/lib/project';
import { Stage } from './Stage';
import { PartPortrait } from './PartPortrait';
import { CopperEditor } from './CopperEditor';
import { trackKey } from '@/lib/cad/trace-edits';
import { Field, Modal } from './ui';
const shapeIcons = {
  pv: Sun,
  mppt: Activity,
  transformer: Workflow,
  ac: Zap,
  control: Cpu,
  wifi: Radio,
};
const names = { pcb: 'Assembled', exploded: 'Exploded', enclosure: 'Housing' };
type Props = {
  p: Project;
  edit: EditProject;
  initial?: ViewMode;
  go: (s: Section) => void;
  showSpecs: () => void;
};
type History = {
  daq: Project['daqParts'];
  passive: Project['passiveParts'];
  concept: Project['conceptParts'];
};
const isSystem = (mode: ViewMode) => mode === 'pcb' || mode === 'enclosure' || mode === 'exploded';
export function Workbench({ p, edit, initial, go, showSpecs }: Props) {
  const [tour, setTour] = useState(false),
    timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  function stopTour() {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    setTour(false);
  }
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  function runTour() {
    if (tour) {
      stopTour();
      return;
    }
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      changeMode(mode === 'pcb' ? 'exploded' : mode === 'exploded' ? 'enclosure' : 'pcb');
      return;
    }
    stopTour();
    setTour(true);
    changeMode('pcb', true);
    timers.current = [
      setTimeout(() => changeMode('exploded', true), 420),
      setTimeout(() => changeMode('enclosure', true), 2380),
      setTimeout(() => changeMode('pcb', true), 4650),
      setTimeout(stopTour, 5550),
    ];
  }
  const remote = p.exampleId === 'tv-remote';
  const [mode, setMode] = useState<ViewMode>(
    initial || (p.kind === 'neo' ? 'pcb' : p.seedBasis || remote ? 'circuit' : 'blocks'),
  );
  const [selection, setSelection] = useState(''),
    [drag, setDrag] = useState(false),
    [pane, setPane] = useState('Overview');
  const [error, setError] = useState(''),
    [editor, setEditor] = useState<Block | null>(null),
    [history, setHistory] = useState<History[]>([]);
  const [copper, setCopper] = useState(false),
    [selectedSegment, setSelectedSegment] = useState<{ net: string; key: string } | null>(null);
  const [traceNet, setTraceNet] = useState(''),
    [through, setThrough] = useState(true),
    [query, setQuery] = useState('');
  const hardware = mode === 'controller' || mode === 'circuit',
    system = isSystem(mode);
  const da = useMemo(
    () => controllerLayout(p.daqParts, p.config.filters),
    [p.daqParts, p.config.filters],
  );
  const nw = useMemo(
    () => circuitBoardInfo(p.circuit, { placements: p.passiveParts }),
    [p.circuit, p.passiveParts],
  );
  const base = useMemo<ViewerState>(
    () => ({
      mode,
      variant: p.config.variant,
      conceptPlacements: p.conceptParts,
      controllerLayout: da,
      layout: nw.ok ? nw.layout : null,
      blocks: p.blocks,
    }),
    [mode, p.config.variant, da, nw, p.blocks, p.conceptParts],
  );
  const model = useMemo(() => makeModel(base), [base]),
    entries = model.details;
  const parts = useMemo(() => entries.filter((e) => e.position), [entries]);
  const current =
    selection ||
    (mode === 'controller'
      ? 'U1'
      : mode === 'circuit'
        ? (parts.find((e) => e.id.startsWith('R')) || parts[0])?.id
        : mode === 'enclosure'
          ? 'LID'
          : p.kind === 'neo'
            ? 'mppt'
            : p.blocks[0]?.id) ||
    '';
  const detail = entries.find((d) => d.id === current),
    group = hardware ? undefined : p.blocks.find((b) => b.id === (detail?.groupId || current));
  const modelPiece =
    model.scene.find((piece) => piece.id === current) ||
    (mode === 'pcb' || mode === 'exploded'
      ? model.scene.find(
          (piece) =>
            piece.detail?.groupId === current &&
            ['L', 'U', 'T', 'C', 'Q', 'J'].some((letter) => piece.id.startsWith(letter)),
        )
      : undefined);
  const state = useMemo(
    () => ({
      ...base,
      selected: current,
      edit: drag && (hardware || mode === 'pcb'),
      traceNet,
      showBackCopper: through,
    }),
    [base, current, drag, hardware, mode, traceNet, through],
  );
  const pos = detail?.position;
  const [x, setX] = useState(''),
    [y, setY] = useState(''),
    [rot, setRot] = useState(0);
  const placementSource = [current, pos?.x, pos?.y, pos?.rotation].join(':');
  const [previousPlacementSource, setPreviousPlacementSource] = useState<string | null>(null);
  if (previousPlacementSource !== placementSource) {
    setPreviousPlacementSource(placementSource);
    setX(String(pos?.x ?? ''));
    setY(String(pos?.y ?? ''));
    setRot(pos?.rotation ?? 0);
  }
  function select(id: string, info?: PartDetail) {
    setSelection(id);
    setError('');
    const next = info || entries.find((e) => e.id === id),
      feature = model.features.find((f) => f.detail.id === id && f.net);
    const segment = info?.segment;
    setSelectedSegment(
      feature?.net && segment
        ? {
            net: feature.net,
            key: trackKey({
              net: feature.net,
              side: segment.side,
              width: 0,
              points: [
                [segment.from[0], segment.from[1]],
                [segment.to[0], segment.to[1]],
              ],
            }),
          }
        : null,
    );
    setTraceNet(feature?.net || '');
    if (feature?.net) setPane('Pins');
    else if (pane === 'Placement' && !next?.position) {
      setPane('Overview');
      setDrag(false);
    }
  }
  function changeMode(v: ViewMode, playing = false) {
    if (!playing) stopTour();
    setMode(v);
    setSelection('');
    setPane('Overview');
    setDrag(false);
    setError('');
    setTraceNet('');
    setSelectedSegment(null);
    setQuery('');
  }
  function place(ref: string, px: number, py: number, rotation: number) {
    if (![px, py, rotation].every(Number.isFinite)) {
      setError('Enter finite coordinates in millimeters.');
      return;
    }
    const next = {
      x: Math.round(px * 100) / 100,
      y: Math.round(py * 100) / 100,
      rotation: (((rotation % 360) + 360) % 360) as 0 | 90 | 180 | 270,
    };
    const old = { daq: p.daqParts, passive: p.passiveParts, concept: p.conceptParts };
    try {
      if (mode === 'controller') {
        const overrides = { ...p.daqParts, [ref]: next };
        const check = checkControllerLayout(controllerLayout(overrides, p.config.filters));
        if (!check.ok) throw Error(check.errors.slice(0, 3).join(' '));
        edit({ daqParts: overrides });
      } else if (mode === 'circuit') {
        const overrides = { ...p.passiveParts, [ref]: next };
        const info = circuitBoardInfo(p.circuit, { placements: overrides });
        if (!info.ok) throw Error(info.reason);
        edit({ passiveParts: overrides });
      } else if (mode === 'pcb') {
        const check = checkConceptPlacement(base, ref, next);
        if (!check.ok) throw Error(check.reason);
        edit({ conceptParts: { ...p.conceptParts, [ref]: next } });
      }
      setHistory((prev) => [...prev.slice(-19), old]);
      setError('');
      setSelection(ref);
      setPane('Placement');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Routing failed. The last valid layout is active.');
    }
  }
  function undo() {
    const old = history.at(-1);
    if (old) {
      edit({ daqParts: old.daq, passiveParts: old.passive, conceptParts: old.concept });
      setHistory((a) => a.slice(0, -1));
      setError('');
    }
  }
  function editMode() {
    setDrag(!drag);
    if (!drag) {
      if (!pos && parts[0]) select(parts[0].id);
      setPane('Placement');
    } else setPane('Overview');
  }
  const pins = detail?.pins || [],
    matchedPins = traceNet
      ? parts.flatMap((c) =>
          c.pins.filter((pin) => pin.net === traceNet).map((pin) => c.id + '.' + pin.pin),
        )
      : [];
  const routedNets = hardware
    ? [...new Set(model.features.flatMap((f) => (f.net && f.net !== 'NC' ? [f.net] : [])))]
    : [];
  const blocks = hardware
    ? parts
    : system && mode === 'enclosure'
      ? entries.filter((e) => e.groupId === 'enclosure')
      : p.blocks;
  const list = blocks.filter((b) =>
    (b.id + ' ' + b.title).toLowerCase().includes(query.trim().toLowerCase()),
  );
  const extra = entries.filter((e) => !blocks.some((b) => b.id === e.id));
  const specs = pos
    ? [
        ['Footprint', detail?.footprint || 'Concept envelope'],
        ['Position', pos.x + ' × ' + pos.y + ' mm'],
        ['Rotation', pos.rotation + '°'],
        ...(detail?.value ? [['Value', detail.value]] : []),
      ]
    : group?.specs || [];
  const dim = detail?.dimensions;
  return (
    <div className="wb-shell">
      <header className="wb-heading">
        <div>
          <div className="wb-kicker">
            <Box size={13} /> Assembly studio
          </div>
          <h1>{p.kind === 'neo' ? 'Microinverter workbench' : p.title}</h1>
        </div>
        <button className="wb-action" onClick={() => go('simulation')}>
          <Activity size={15} /> Run simulation <ArrowUpRight size={13} />
        </button>
      </header>
      <div className="wb-layout">
        <div className="wb-main">
          {mode === 'circuit' && !nw.ok ? (
            <div className="wb-preflight">
              <CircuitBoard />
              <h2>Signal PCB preflight</h2>
              <p>{nw.reason}</p>
              <button className="wb-action" onClick={() => go('circuit')}>
                Edit circuit
              </button>
              <button onClick={() => changeMode(p.kind === 'neo' ? 'pcb' : 'blocks')}>
                View architecture
              </button>
            </div>
          ) : (
            <Stage
              state={state}
              mode={mode}
              onInteraction={tour ? stopTour : undefined}
              title="3D assembly"
              model={
                mode === 'controller'
                  ? 'ACQ4 / REV A'
                  : mode === 'circuit'
                    ? remote
                      ? 'THREE-KEY INPUT'
                      : 'SIGNAL PCB'
                    : projectName(p)
              }
              onPick={select}
              onMove={(ref, v) =>
                place(ref, v.x, v.y, parts.find((a) => a.id === ref)?.position?.rotation || 0)
              }
              allowEdit={hardware || mode === 'pcb'}
              edit={drag}
              toggleEdit={editMode}
            >
              <div className="wb-assembly-select">
                <CircuitBoard size={15} />
                <select
                  aria-label="Assembly to inspect"
                  value={system ? 'system' : mode}
                  onChange={(e) =>
                    changeMode(e.target.value === 'system' ? 'pcb' : (e.target.value as ViewMode))
                  }
                >
                  {p.kind === 'neo' ? (
                    <option value="system">System assembly</option>
                  ) : (
                    <option value="blocks">Functional architecture</option>
                  )}
                  {(p.kind === 'neo' || remote) && (
                    <option value="controller">
                      {remote ? 'ACQ4 · remote controller' : 'ACQ4 acquisition PCB'}
                    </option>
                  )}
                  <option disabled={!nw.ok} value="circuit">
                    {remote ? 'Three-key keypad PCB' : 'Editable signal PCB'}
                  </option>
                </select>
              </div>
              {system && (
                <button
                  className="wb-sequence"
                  aria-pressed={tour}
                  aria-label={tour ? 'Stop assembly sequence' : 'Play assembly sequence'}
                  title="Play assembly sequence"
                  onClick={runTour}
                >
                  {tour ? <Square size={12} /> : <Play size={12} />}{' '}
                  {tour ? 'Stop sequence' : 'Sequence'}
                </button>
              )}
              {system ? (
                <div className="wb-seg">
                  {(['pcb', 'exploded', 'enclosure'] as const).map((m) => (
                    <button
                      className={m === mode ? 'on' : ''}
                      aria-pressed={m === mode}
                      key={m}
                      onClick={() => changeMode(m)}
                    >
                      {names[m]}
                    </button>
                  ))}
                </div>
              ) : hardware ? (
                <div className="wb-layer-key">
                  <i /> F.Cu <i /> B.Cu
                </div>
              ) : null}
            </Stage>
          )}
          <div className="wb-measurements">
            {(hardware
              ? [
                  [model.boardW + ' × ' + model.boardH + ' mm', 'Board outline'],
                  [String(parts.length), 'Components'],
                  [String(routedNets.length), 'Routed nets'],
                ]
              : p.kind === 'neo'
                ? [
                    ['396 × 270 × 45 mm', 'Catalog envelope'],
                    [p.config.variant + ' W', 'Rated output'],
                    ['4 independent', 'MPPT inputs'],
                  ]
                : [
                    [String(p.blocks.length), 'Design blocks'],
                    [String(p.specs.length), 'Source facts'],
                    [p.mechanical.width + ' mm', 'Case width'],
                  ]
            ).map(([v, k]) => (
              <div key={k}>
                <span>{k}</span>
                <b>{v}</b>
              </div>
            ))}
          </div>
        </div>
        <aside className="wb-inspector inspector" aria-label="Part inspector">
          <div className="wb-inspector-title">
            <h2>
              <SlidersHorizontal size={15} /> Inspector
            </h2>
            <span>{hardware ? 'PCB' : 'SYSTEM'}</span>
          </div>
          <div className="wb-inspector-body">
            <label className="wb-select-label">
              Selected component
              <select
                aria-label="Selected component"
                value={current}
                onChange={(e) => select(e.target.value)}
              >
                {!blocks.some((x) => x.id === current) && !extra.some((x) => x.id === current) && (
                  <option value={current}>{current || 'Select a component'}</option>
                )}
                {blocks.map((d) => (
                  <option value={d.id} key={d.id}>
                    {d.id.toUpperCase()} · {d.title}
                  </option>
                ))}
                {extra.length > 0 && (
                  <optgroup label={hardware ? 'Pads, copper and mechanical' : 'Modeled components'}>
                    {extra.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.id} · {d.title}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </label>
            {modelPiece && modelPiece.layer >= 2 && <PartPortrait piece={modelPiece} />}
            <div className="wb-part-title">
              <code>{detail?.id || group?.code || 'PART'}</code>
              <h3>
                {detail?.title.replace(detail.id + ' · ', '') ||
                  group?.title ||
                  'Select a component'}
              </h3>
            </div>
            <div className="wb-tabs" aria-label="Inspector view">
              {[
                'Overview',
                'Pins',
                ...(pos && (hardware || mode === 'pcb')
                  ? ['Placement']
                  : group?.specs.length
                    ? ['Specs']
                    : []),
              ].map((label) => (
                <button
                  aria-pressed={pane === label}
                  className={pane === label ? 'active' : ''}
                  onClick={() => {
                    setPane(label);
                    setDrag(label === 'Placement');
                  }}
                  key={label}
                >
                  {label}
                </button>
              ))}
            </div>
            {pane === 'Overview' ? (
              <>
                <p className="description">
                  {remote && detail?.id === 'U1' && mode === 'controller'
                    ? 'ATtiny1614 executes the remote firmware. PA4 reads the keypad. PB2 modulates the external 940 nm LED through a 680 Ω series resistor.'
                    : detail?.description || group?.description}
                </p>
                <dl className="wb-properties">
                  {specs.slice(0, 2).map(([k, v]) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
                  {dim && (
                    <div>
                      <dt>Body envelope</dt>
                      <dd>
                        {[dim.width, dim.depth, dim.height]
                          .map((n) => Number(n.toFixed(2)))
                          .join(' × ')}{' '}
                        mm
                      </dd>
                    </div>
                  )}
                </dl>
                {(detail?.status || group?.source) && (
                  <div className="wb-source">
                    <i />
                    {detail?.status || group?.source}
                  </div>
                )}
              </>
            ) : pane === 'Pins' ? (
              <>
                {pins.length > 0 ? (
                  <div className="pin-box wb-pins">
                    {pins.map((pin) => (
                      <button
                        className="kv"
                        key={pin.pin}
                        disabled={!pin.net || pin.net === 'NC'}
                        aria-pressed={traceNet === pin.net}
                        title={'Highlight ' + pin.net}
                        onClick={() => setTraceNet(traceNet === pin.net ? '' : pin.net)}
                      >
                        <span>Pin {pin.pin}</span>
                        <code>{pin.net || 'NC'}</code>
                      </button>
                    ))}
                  </div>
                ) : (
                  !hardware && (
                    <p className="description">
                      {group?.pins ||
                        'Individual pin assignments are unspecified for the proposed component.'}
                    </p>
                  )
                )}
                {hardware && (
                  <div className="wb-net-controls">
                    <label className="wb-select-label">
                      Trace a net
                      <select
                        aria-label="Trace a net"
                        value={traceNet}
                        onChange={(e) => setTraceNet(e.target.value)}
                      >
                        <option value="">Choose a net</option>
                        {routedNets.map((n) => (
                          <option key={n}>{n}</option>
                        ))}
                      </select>
                    </label>
                    {traceNet && (
                      <>
                        <div className="wb-net-heading">
                          <GitBranch size={14} />
                          <strong>{traceNet}</strong>
                          <button
                            aria-label="Clear highlighted net"
                            title="Clear highlighted net"
                            onClick={() => setTraceNet('')}
                          >
                            <X size={13} />
                          </button>
                        </div>
                        <div className="wb-net-nodes">
                          {matchedPins.join(' · ') || 'Interconnect'}
                        </div>
                        <label className="wb-check">
                          <input
                            type="checkbox"
                            checked={through}
                            onChange={(e) => setThrough(e.target.checked)}
                          />{' '}
                          Include far-side copper
                        </label>
                      </>
                    )}
                    {mode === 'circuit' && (
                      <button className="wb-route-edit" onClick={() => setCopper(true)}>
                        <GitBranch size={13} />
                        Edit copper routing
                        <ArrowUpRight size={12} />
                      </button>
                    )}
                  </div>
                )}
              </>
            ) : pane === 'Placement' && pos ? (
              <>
                <p className="description">
                  {hardware
                    ? 'Coordinates in millimeters from the bottom-left corner. Edits regenerate copper and assembly files.'
                    : 'Placement on the 350 × 230 mm concept study. System power routing is unspecified.'}
                </p>
                <div className="wb-placement">
                  <div className="wb-xy">
                    <Field label="X (mm)">
                      <input
                        type="number"
                        step=".1"
                        value={x}
                        onChange={(e) => setX(e.target.value)}
                      />
                    </Field>
                    <Field label="Y (mm)">
                      <input
                        type="number"
                        step=".1"
                        value={y}
                        onChange={(e) => setY(e.target.value)}
                      />
                    </Field>
                  </div>
                  <Field label="Rotation">
                    <select value={rot} onChange={(e) => setRot(Number(e.target.value))}>
                      {[0, 90, 180, 270].map((n) => (
                        <option key={n} value={n}>
                          {n}°
                        </option>
                      ))}
                    </select>
                  </Field>
                  <div className="wb-edit-actions">
                    <button
                      className="wb-apply"
                      disabled={!x || !y}
                      onClick={() => place(current, Number(x), Number(y), rot)}
                    >
                      <Check size={14} />
                      Apply
                    </button>
                    <button disabled={!history.length} onClick={undo}>
                      <RotateCcw size={13} />
                      Undo
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <>
                <dl className="wb-properties">
                  {specs.map(([k, v]) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
                </dl>
                <p className="description">{group?.test || detail?.role}</p>
              </>
            )}
            {error && (
              <p className="wb-error" role="alert">
                {error}
              </p>
            )}
          </div>
          <button
            className="wb-inspector-foot"
            onClick={hardware ? () => go('fabrication') : showSpecs}
          >
            {hardware ? <ArrowDownToLine size={14} /> : <FileText size={14} />}{' '}
            {hardware ? 'Review fabrication files' : 'View source catalog'}
            <ChevronRight size={13} />
          </button>
        </aside>
      </div>
      <section className="wb-nav">
        <header>
          <div>
            <Layers3 size={15} />
            <h2>
              {hardware ? 'Components' : mode === 'enclosure' ? 'Housing parts' : 'System modules'}
            </h2>
            <span>{blocks.length}</span>
          </div>
          {blocks.length > 6 && (
            <label>
              <Search size={13} />
              <input
                aria-label="Find component"
                placeholder="Find component"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
          )}
        </header>
        <div className="wb-module-list">
          {list.map((b) => {
            const I =
                shapeIcons[b.id as keyof typeof shapeIcons] || (hardware ? CircuitBoard : Box),
              active = current === b.id || group?.id === b.id;
            return (
              <button
                type="button"
                key={b.id}
                aria-pressed={active}
                className={active ? 'chosen' : ''}
                onClick={() => select(b.id)}
              >
                <I size={16} />
                <span>
                  <small>{'code' in b ? b.code : b.id}</small>
                  <b>{b.title.replace(b.id + ' · ', '')}</b>
                </span>
                <ChevronRight size={12} />
              </button>
            );
          })}
        </div>
        {!list.length && <p className="wb-empty">No components match “{query}”.</p>}
      </section>
      {!hardware && group && (
        <div className="wb-note">
          <span>
            {p.kind === 'neo'
              ? 'Proposed internal geometry. Select ACQ4 to inspect the routed measurement board.'
              : 'Select a block to review its source and design brief.'}
          </span>
          <div>
            {p.kind !== 'neo' && (
              <button
                onClick={() =>
                  setEditor({
                    id: 'block-' + crypto.randomUUID().slice(0, 8),
                    title: '',
                    code: 'CUSTOM',
                    description: '',
                    source: 'User design',
                    pins: '',
                    test: '',
                    specs: [],
                  })
                }
              >
                Add block
              </button>
            )}
            <button onClick={() => setEditor({ ...group })}>
              <NotebookPen size={13} />
              Edit block
            </button>
          </div>
        </div>
      )}
      {copper && (
        <Modal title="Copper trace editor" wide onClose={() => setCopper(false)}>
          <CopperEditor
            p={p}
            edit={edit}
            initialNet={traceNet}
            initialSegment={selectedSegment?.net === traceNet ? selectedSegment.key : undefined}
          />
        </Modal>
      )}
      {editor && (
        <Modal title="Edit functional block" onClose={() => setEditor(null)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const exists = p.blocks.some((x) => x.id === editor.id);
              edit({
                blocks: exists
                  ? p.blocks.map((b) => (b.id === editor.id ? editor : b))
                  : [...p.blocks, editor],
              });
              setEditor(null);
            }}
          >
            <Field label="Name">
              <input
                required
                maxLength={100}
                value={editor.title}
                onChange={(e) => setEditor({ ...editor, title: e.target.value })}
              />
            </Field>
            <Field label="Function">
              <textarea
                required
                rows={4}
                maxLength={1000}
                value={editor.description}
                onChange={(e) =>
                  setEditor({ ...editor, description: e.target.value, source: 'User design note' })
                }
              />
            </Field>
            <Field label="Validation">
              <textarea
                rows={2}
                value={editor.test}
                onChange={(e) => setEditor({ ...editor, test: e.target.value })}
              />
            </Field>
            <button className="btn primary" type="submit">
              Save block
            </button>
          </form>
        </Modal>
      )}
    </div>
  );
}
