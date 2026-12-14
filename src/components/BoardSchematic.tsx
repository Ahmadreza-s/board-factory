'use client';
import { useMemo, useRef, useState, type PointerEvent } from 'react';
import {
  CircuitBoard,
  Search,
  Download,
  Focus,
  Minus,
  Plus,
  Box,
  ChevronDown,
  Check,
  Info,
} from 'lucide-react';
import type { Project } from '@/lib/project';
import {
  buildBoardStudy,
  defaultStudyBoard,
  netLabel,
  studyBoardOptions,
  type BoardStudyDocument,
  type StudyBoardId,
  type StudyPart,
} from '@/lib/schematic/board-study';
import { layoutStudy, type DrawPart, type StudyLayout } from '@/lib/schematic/study-layout';
import { saveFile } from './ui';
import './board-schematic.css';
const palette = {
  // The downloaded SVG also uses this palette when opened outside Board Factory.
  ink: 'var(--ink, #e9f1ff)',
  muted: 'var(--muted, #a0afc8)',
  accent: 'var(--accent, #83b5ff)',
  selected: 'var(--accent-soft, #213656)',
  cyan: 'var(--cyan, #78d5da)',
  line: '#667b9e',
  sectionBorder: 'var(--line, #2a3a57)',
  surface: 'var(--bg, #0a1020)',
  panel: 'var(--panel, #121b31)',
};
const short = (s: string, n = 18) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
function activate(e: React.KeyboardEvent, fn: () => void) {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    fn();
  }
}
function PartGlyph({
  item,
  active,
  net,
  onPick,
  interactive,
}: {
  interactive: boolean;
  item: DrawPart;
  active: boolean;
  net: string;
  onPick: () => void;
}) {
  const { part, x, y, pins, width, height } = item,
    cx = x + 190,
    cy = y + 80,
    multi = pins.length > 3;
  const highlight = active || pins.some((pin) => pin.net !== null && pin.net === net);
  return (
    <g data-part={part.ref} className="bs-symbol" style={{ outline: 'none' }}>
      <title>{part.ref + ' · ' + part.value}</title>
      <g aria-hidden="true">
        <rect
          x={x + 3}
          y={y + 2}
          width={width - 6}
          height={height - 4}
          rx={8}
          fill={active ? palette.selected : 'transparent'}
          stroke={highlight ? palette.accent : 'transparent'}
          strokeWidth={1.4}
        />
        <text
          x={x + width / 2}
          y={y + 24}
          textAnchor="middle"
          fill={highlight ? palette.accent : palette.ink}
          fontSize={16}
          fontWeight={650}
        >
          {part.ref}
        </text>
        {pins.map((pin) => (
          <g key={pin.number} data-pin={part.ref + '.' + pin.number} data-net={pin.net ?? ''}>
            <path
              d={`M${pin.x} ${pin.y}L${pin.innerX} ${pin.innerY}`}
              fill="none"
              stroke={pin.net === net && net ? palette.cyan : palette.line}
              strokeWidth={pin.net === net && net ? 2.7 : 1.7}
            />
            {pin.net !== null ? (
              <circle
                cx={pin.x}
                cy={pin.y}
                r={2.6}
                fill={pin.net === net ? palette.cyan : palette.line}
              />
            ) : (
              <path
                d={`M${pin.x - 4} ${pin.y - 4}l8 8m-8 0l8-8`}
                stroke={palette.muted}
                strokeWidth={1.5}
              />
            )}
            <text
              x={pin.labelX}
              y={pin.labelY}
              textAnchor={pin.anchor}
              fill={pin.net === net && net ? palette.cyan : palette.muted}
              fontSize={12.5}
            >
              {pin.net === null ? 'NC' : short(netLabel(pin.net), 14)}
            </text>
            <text
              x={pin.numberX}
              y={pin.numberY}
              textAnchor="middle"
              fill={palette.muted}
              fontSize={11}
            >
              {pin.number}
            </text>
          </g>
        ))}
        {multi ? (
          <>
            <rect
              x={x + 120}
              y={y + 48}
              width={140}
              height={height - 86}
              rx={3}
              fill={palette.surface}
              stroke={palette.ink}
              strokeWidth={1.7}
            />
            {pins.map((pin, i) => (
              <text
                key={pin.number}
                x={part.type === 'U' && i < Math.ceil(pins.length / 2) ? x + 127 : x + 253}
                y={pin.y + 4}
                textAnchor={part.type === 'U' && i < Math.ceil(pins.length / 2) ? 'start' : 'end'}
                fill={palette.ink}
                fontSize={11.5}
              >
                {short(pin.name, 14)}
              </text>
            ))}
          </>
        ) : part.type === 'R' ? (
          <rect
            x={cx - 26}
            y={cy - 9}
            width={52}
            height={18}
            fill={palette.surface}
            stroke={palette.ink}
            strokeWidth={1.9}
          />
        ) : part.type === 'C' ? (
          <g stroke={palette.ink} strokeWidth={2} fill="none">
            <path d={`M${cx - 26} ${cy}h20m0-19v38m12-38v38m0-19h20`} />
          </g>
        ) : part.type === 'L' ? (
          <path
            d={`M${cx - 26} ${cy}h4c0-17 12-17 12 0 0-17 12-17 12 0 0-17 12-17 12 0h12`}
            fill="none"
            stroke={palette.ink}
            strokeWidth={1.9}
          />
        ) : part.type === 'D' || part.type === 'E' ? (
          <g stroke={palette.ink} strokeWidth={1.8} fill="none">
            <path d={`M${cx - 26} ${cy}h10m0-17v34m0-17 30-17v34l-30-17m30 0h12`} />
            {part.type === 'E' && (
              <path d={`M${cx - 4} ${cy - 24}l14-13m-8 0h8v8m1 2 14-13m-8 0h8v8`} />
            )}
          </g>
        ) : part.type === 'Q' || part.type === 'M' ? (
          <g fill={palette.surface} stroke={palette.ink} strokeWidth={1.8}>
            <circle cx={cx} cy={cy + 2} r={30} />
            {part.type === 'Q' ? (
              <>
                <path
                  d={`M${cx - 24} ${cy + 2}h12m0-22v44M${cx - 12} ${cy - 7}l26-15h10M${cx - 12} ${cy + 11}l26 15h10`}
                  fill="none"
                />
                <path d={`M${cx + 14} ${cy + 26}l-10-1 5-8z`} fill={palette.ink} stroke="none" />
              </>
            ) : (
              <path
                d={`M${cx - 24} ${cy + 2}h12m0-22v44M${cx - 6} ${cy - 19}v10m0 6v10m0 6v10M${cx + 24} ${cy - 22}h-12v6h-18M${cx + 24} ${cy + 26}h-12v-6h-18M${cx + 12} ${cy + 20}v-18h-18m0 0 7-4v8z`}
                fill="none"
              />
            )}
          </g>
        ) : part.type === 'S' ? (
          <g stroke={palette.ink} strokeWidth={1.9} fill="none">
            <path d={`M${cx - 26} ${cy}h8m4-1 28-18m4 19h8`} />
            <circle cx={cx - 16} cy={cy} r={2} />
            <circle cx={cx + 16} cy={cy} r={2} />
          </g>
        ) : part.type === 'V' ? (
          <g stroke={palette.ink} strokeWidth={1.8} fill={palette.surface}>
            <circle cx={cx} cy={cy} r={26} />
            <path d={`M${cx - 15} ${cy}h10m-5-5v10m15-5h10`} fill="none" />
          </g>
        ) : part.type === 'J' ? (
          <g stroke={palette.ink} strokeWidth={1.7} fill={palette.surface}>
            <rect x={cx - 26} y={cy - 16} width={52} height={32} rx={3} />
            <circle cx={cx - 12} cy={cy} r={4} />
            <circle cx={cx + 12} cy={cy} r={4} />
          </g>
        ) : (
          <g>
            <rect
              x={x + width / 2 - 20}
              y={y + 39}
              width={40}
              height={22}
              rx={3}
              stroke={palette.line}
              fill="none"
            />
            <text
              x={x + width / 2}
              y={y + 55}
              textAnchor="middle"
              fill={palette.muted}
              fontSize={12}
            >
              {part.type === 'mechanical' ? 'MECH' : '?'}
            </text>
          </g>
        )}
        <text
          x={x + width / 2}
          y={y + height - 23}
          textAnchor="middle"
          fill={palette.ink}
          fontSize={13}
        >
          {short(part.value, width < 250 ? 25 : 44)}
        </text>
        {pins.length === 0 && (
          <text
            x={x + width / 2}
            y={y + height - 7}
            textAnchor="middle"
            fill={palette.muted}
            fontSize={10.5}
          >
            {part.type === 'mechanical' ? 'Mechanical reference' : 'Pinout / value unspecified'}
          </text>
        )}
      </g>
      <rect
        className="bs-hit"
        role="button"
        tabIndex={interactive ? 0 : -1}
        aria-label={'Inspect ' + part.ref + ' ' + part.value}
        onClick={onPick}
        onKeyDown={(e) => activate(e, onPick)}
        x={x + 3}
        y={y + 2}
        width={width - 6}
        height={height - 4}
        rx={8}
        fill="transparent"
        stroke="none"
      />
    </g>
  );
}
function SchematicDrawing({
  study,
  layout,
  focus,
  selected,
  net,
  onPick,
  svgRef,
}: {
  study: BoardStudyDocument;
  layout: StudyLayout;
  focus: string;
  selected: string;
  net: string;
  onPick: (ref: string) => void;
  svgRef: React.RefObject<SVGSVGElement | null>;
}) {
  const crop = layout.sections.find((s) => s.section.id === focus),
    top = crop ? crop.y - 10 : 0,
    height = crop ? crop.height + 20 : layout.height;
  const contacts = layout.sections.flatMap((s) =>
    s.parts.flatMap((p) => p.pins.filter((pin) => pin.net === net && net)),
  );
  const lo = Math.min(...contacts.map((p) => p.y)),
    hi = Math.max(...contacts.map((p) => p.y));
  return (
    <svg
      ref={svgRef}
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 ${top} ${layout.width} ${height}`}
      width={layout.width}
      height={height}
      role="group"
      aria-label={study.title + ' schematic'}
      style={{ fontFamily: 'Geist,Arial,sans-serif', background: palette.surface }}
    >
      <title>{study.title + ' · ' + study.scope}</title>
      <desc>
        {study.source +
          '. Matching named nets are electrically connected. NC pins are unconnected.'}
      </desc>
      {layout.sections.map((s) => (
        <g key={s.section.id}>
          <rect
            x={s.x}
            y={s.y}
            width={s.width}
            height={s.height}
            rx={12}
            fill={palette.panel}
            stroke={palette.sectionBorder}
          />
          <text x={s.x + 20} y={s.y + 29} fill={palette.ink} fontSize={18} fontWeight={650}>
            {s.section.title}
          </text>
          <text x={s.x + 20} y={s.y + 49} fill={palette.muted} fontSize={12}>
            {s.parts.length} components ·{' '}
            {study.basis === 'concept'
              ? 'Functional grouping; electrical connections unknown'
              : 'Matching net labels connect across this sheet'}
          </text>
        </g>
      ))}
      {contacts.length > 1 && (
        <g
          aria-hidden="true"
          fill="none"
          stroke={palette.cyan}
          strokeWidth={1.7}
          opacity={0.7}
          strokeDasharray="5 4"
        >
          <path d={`M10 ${lo}V${hi}`} />
          {contacts.map((p, i) => (
            <path key={i} d={`M10 ${p.y}H${p.x}`} />
          ))}
        </g>
      )}
      {layout.sections.map((s) => (
        <g key={s.section.id} aria-hidden={!!focus && s.section.id !== focus}>
          {s.parts.map((item) => (
            <PartGlyph
              key={item.part.ref}
              item={item}
              active={item.part.ref === selected}
              net={net}
              onPick={() => onPick(item.part.ref)}
              interactive={!focus || s.section.id === focus}
            />
          ))}
        </g>
      ))}
    </svg>
  );
}
function Inspector({
  study,
  part,
  net,
  onNet,
  onPick,
}: {
  study: BoardStudyDocument;
  part: StudyPart | undefined;
  net: string;
  onNet: (net: string) => void;
  onPick: (ref: string) => void;
}) {
  const section = study.sections.find((s) => s.id === part?.section),
    connections = study.nets.find((n) => n.name === net);
  return (
    <aside className="bs-inspector" aria-label="Schematic inspector">
      <div className="bs-inspector-title">
        <CircuitBoard size={17} />
        <h2>Component inspector</h2>
      </div>
      {part ? (
        <>
          <div className="bs-part-title">
            <b>{part.ref}</b>
            <span>{part.value}</span>
          </div>
          <p>{part.description}</p>
          <dl>
            {part.mpn && (
              <>
                <dt>Part number</dt>
                <dd>{part.mpn}</dd>
              </>
            )}
            {part.footprint && (
              <>
                <dt>Footprint</dt>
                <dd>{part.footprint}</dd>
              </>
            )}
            {part.simulatorRef && (
              <>
                <dt>Simulator reference</dt>
                <dd>{part.simulatorRef}</dd>
              </>
            )}
            {part.position && (
              <>
                <dt>PCB position</dt>
                <dd>
                  {part.position.x.toFixed(2)}, {part.position.y.toFixed(2)} mm ·{' '}
                  {part.position.rotation ?? 0}°
                </dd>
              </>
            )}
          </dl>
          {part.pins.length ? (
            <>
              <h3>Pin connections</h3>
              <div className="bs-pin-list">
                {part.pins.map((pin) => (
                  <div key={pin.number}>
                    <code>{pin.number}</code>
                    <span>{pin.name}</span>
                    {pin.net === null ? (
                      <small>NC</small>
                    ) : (
                      <button
                        className={net === pin.net ? 'active' : ''}
                        onClick={() => onNet(pin.net!)}
                        aria-label={'Trace ' + part.ref + ' pin ' + pin.number + ' net ' + pin.net}
                      >
                        {netLabel(pin.net)}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </>
          ) : (
            <p className="bs-boundary">
              {part.type === 'mechanical'
                ? 'No electrical terminals.'
                : 'Electrical pinout and component values have not been established for this model part.'}
            </p>
          )}
          {section && (
            <div className="bs-review">
              <h3>{section.title}</h3>
              <p>{section.purpose}</p>
              <h4>Review on the bench</h4>
              <p>{section.review}</p>
            </div>
          )}
        </>
      ) : (
        <p>No component is available for this wiring profile.</p>
      )}
      {connections && (
        <div className="bs-net-detail">
          <h3>Net {netLabel(connections.name)}</h3>
          <p>
            {connections.endpoints.length} connected pins · logical connectivity, not PCB trace
            geometry.
          </p>
          {connections.endpoints.map((endpoint) => (
            <button key={endpoint.ref + '.' + endpoint.pin} onClick={() => onPick(endpoint.ref)}>
              <code>
                {endpoint.ref}.{endpoint.pin}
              </code>
              <span>Inspect</span>
            </button>
          ))}
        </div>
      )}
    </aside>
  );
}
function StudyCanvas({
  study,
  onInspect,
}: {
  study: BoardStudyDocument;
  onInspect?: (board: StudyBoardId) => void;
}) {
  const layout = useMemo(() => layoutStudy(study), [study]),
    viewport = useRef<HTMLDivElement>(null),
    svg = useRef<SVGSVGElement>(null);
  const pan = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(
    null,
  );
  const [selected, setSelected] = useState(study.parts[0]?.ref || ''),
    [focus, setFocus] = useState(''),
    [net, setNet] = useState(''),
    [zoom, setZoom] = useState(1),
    [query, setQuery] = useState('');
  const part = study.parts.find((p) => p.ref === selected) || study.parts[0],
    activeNet = study.nets.some((n) => n.name === net) ? net : '',
    activeFocus = study.sections.some((s) => s.id === focus) ? focus : '';
  const visible = study.parts.filter(
    (p) =>
      (!activeFocus || p.section === activeFocus) &&
      (!query ||
        (p.ref + ' ' + p.value + ' ' + p.mpn + ' ' + p.pins.map((pin) => pin.net).join(' '))
          .toLowerCase()
          .includes(query.toLowerCase())),
  );
  const crop = layout.sections.find((s) => s.section.id === activeFocus),
    height = crop ? crop.height + 20 : layout.height;
  function choose(ref: string) {
    setSelected(ref);
    setQuery('');
    const next = study.parts.find((p) => p.ref === ref);
    if (activeFocus && next?.section !== activeFocus) setFocus(next?.section || '');
  }
  function exportSvg() {
    if (!svg.current) return;
    const copy = svg.current.cloneNode(true) as SVGSVGElement;
    copy.setAttribute('viewBox', `0 0 ${layout.width} ${layout.height}`);
    copy.setAttribute('width', String(layout.width));
    copy.setAttribute('height', String(layout.height));
    copy.querySelectorAll('.bs-hit').forEach((node) => node.remove());
    copy.querySelectorAll('[aria-hidden]').forEach((node) => node.removeAttribute('aria-hidden'));
    copy.querySelectorAll('[tabindex]').forEach((node) => node.removeAttribute('tabindex'));
    saveFile(
      study.id + '-full-schematic.svg',
      '<?xml version="1.0" encoding="UTF-8"?>\n' + copy.outerHTML,
      'image/svg+xml',
    );
  }
  function pointerDown(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    const host = e.currentTarget;
    pan.current = {
      x: e.clientX,
      y: e.clientY,
      left: host.scrollLeft,
      top: host.scrollTop,
      moved: false,
    };
  }
  function pointerMove(e: PointerEvent<HTMLDivElement>) {
    const start = pan.current;
    if (!start) return;
    const dx = e.clientX - start.x,
      dy = e.clientY - start.y;
    if (start.moved || Math.hypot(dx, dy) > 4) {
      start.moved = true;
      e.currentTarget.setPointerCapture(e.pointerId);
      e.currentTarget.scrollLeft = start.left - dx;
      e.currentTarget.scrollTop = start.top - dy;
    }
  }
  function pointerUp(e: PointerEvent<HTMLDivElement>) {
    if (e.currentTarget.hasPointerCapture(e.pointerId))
      e.currentTarget.releasePointerCapture(e.pointerId);
    pan.current = null;
  }
  const assured = study.basis === 'pcb' || study.basis === 'external';
  return (
    <>
      <div className={'bs-provenance ' + (!assured ? 'concept' : '')}>
        <span>
          {assured ? <Check size={17} /> : <Info size={17} />} {study.scope}
        </span>
        <p>{study.notes[0]}</p>
      </div>
      <div className="bs-document-heading">
        <div>
          <h2>{study.title}</h2>
          <p>{study.subtitle}</p>
        </div>
        <div className="bs-document-actions">
          {onInspect && study.id !== 'harness' && (
            <button className="btn" onClick={() => onInspect(study.id)}>
              <Box size={15} />
              Inspect in 3D
            </button>
          )}
          <button className="btn" disabled={!study.parts.length} onClick={exportSvg}>
            <Download size={15} />
            Download full SVG
          </button>
          <button
            className="btn"
            onClick={() =>
              saveFile(
                study.id + '-connections.json',
                JSON.stringify(
                  { format: 'board-factory-board-schematic', version: 1, ...study },
                  null,
                  2,
                ),
                'application/json',
              )
            }
          >
            Connection JSON
          </button>
        </div>
      </div>
      <div className="bs-sections" aria-label="Schematic sections">
        <button
          aria-pressed={!activeFocus}
          onClick={() => {
            setFocus('');
            if (viewport.current) viewport.current.scrollTop = 0;
          }}
        >
          All sections <small>{study.parts.length}</small>
        </button>
        {study.sections.map((section) => (
          <button
            key={section.id}
            aria-pressed={activeFocus === section.id}
            onClick={() => {
              setFocus(section.id);
              if (viewport.current) viewport.current.scrollTop = 0;
            }}
          >
            {section.title}
            <small>{section.refs.length}</small>
          </button>
        ))}
      </div>
      {!study.parts.length && (
        <div className="bs-empty" role="status">
          <h3>Wiring profile needs review</h3>
          <p>{study.notes[0]}</p>
          <p>Restore the reference circuit or review its connections in the signal editor.</p>
        </div>
      )}
      <div className="bs-workspace">
        <section className="bs-drawing" aria-label="Complete board schematic">
          <div className="bs-toolbar">
            <label>
              <span>Trace net</span>
              <select
                aria-label="Trace schematic net"
                value={activeNet}
                onChange={(e) => setNet(e.target.value)}
              >
                <option value="">No net selected</option>
                {study.nets.map((net) => (
                  <option key={net.name} value={net.name}>
                    {netLabel(net.name)} · {net.endpoints.length} pins
                  </option>
                ))}
              </select>
            </label>
            <div className="bs-zoom">
              <button
                aria-label="Zoom schematic out"
                onClick={() => setZoom((z) => Math.max(0.35, z - 0.15))}
              >
                <Minus size={16} />
              </button>
              <output aria-label="Schematic zoom">{Math.round(zoom * 100)}%</output>
              <button
                aria-label="Zoom schematic in"
                onClick={() => setZoom((z) => Math.min(2.5, z + 0.15))}
              >
                <Plus size={16} />
              </button>
              <button
                aria-label="Fit schematic sheet"
                onClick={() => {
                  if (viewport.current) {
                    setZoom(
                      Math.max(
                        0.35,
                        Math.min(1.2, (viewport.current.clientWidth - 16) / layout.width),
                      ),
                    );
                    viewport.current.scrollTop = 0;
                    viewport.current.scrollLeft = 0;
                  }
                }}
              >
                <Focus size={16} />
              </button>
            </div>
          </div>
          <div
            ref={viewport}
            className="bs-viewport"
            onPointerDown={pointerDown}
            onPointerMove={pointerMove}
            onPointerUp={pointerUp}
            onPointerCancel={() => {
              pan.current = null;
            }}
          >
            <div style={{ width: layout.width * zoom, height: height * zoom }}>
              <div
                style={{
                  transform: `scale(${zoom})`,
                  transformOrigin: 'top left',
                  width: layout.width,
                }}
              >
                <SchematicDrawing
                  study={study}
                  layout={layout}
                  focus={activeFocus}
                  selected={part?.ref || ''}
                  net={activeNet}
                  onPick={choose}
                  svgRef={svg}
                />
              </div>
            </div>
          </div>
          <div className="bs-sheet-status">
            <span>
              {study.parts.length} parts · {study.nets.length}{' '}
              {study.basis === 'concept' ? 'verified electrical nets' : 'nets'}
            </span>
            <span>Drag to pan · Select a component or trace a named net</span>
          </div>
        </section>
        <Inspector study={study} part={part} net={activeNet} onNet={setNet} onPick={choose} />
      </div>
      <div className="bs-index">
        <label className="bs-search">
          <Search size={16} />
          <input
            aria-label="Find schematic component or net"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find a reference, part number or net…"
          />
        </label>
        <div className="bs-component-list" aria-label="Schematic components">
          {visible.map((part) => (
            <button
              key={part.ref}
              aria-pressed={selected === part.ref}
              onClick={() => choose(part.ref)}
            >
              <code>{part.ref}</code>
              <span>{part.value}</span>
            </button>
          ))}
          {!visible.length && <p>No matching components in this section.</p>}
        </div>
      </div>
      <details className="bs-source">
        <summary>Sources & engineering boundaries</summary>
        <p>{study.source}</p>
        <ul>
          {study.notes.map((note, i) => (
            <li key={i}>{note}</li>
          ))}
        </ul>
        <p>
          Symbol positions organize the electrical drawing. PCB coordinates and footprint rotations
          are shown separately in the inspector.
        </p>
      </details>
    </>
  );
}
export function BoardSchematic({
  p,
  onInspect,
  choice,
  onChoice,
}: {
  p: Project;
  onInspect?: (board: StudyBoardId) => void;
  choice: StudyBoardId;
  onChoice: (board: StudyBoardId) => void;
}) {
  const options = studyBoardOptions(p);
  const selected = options.some((option) => option.id === choice) ? choice : defaultStudyBoard(p);
  const study = useMemo(() => buildBoardStudy(p, selected), [p, selected]);
  return (
    <section className="bs">
      <header className="bs-header">
        <div>
          <span className="bs-eyebrow">
            <CircuitBoard size={15} />
            BOARD STUDY
          </span>
          <h1>Circuit lab</h1>
          <p>Read the whole board, follow its nets and understand each functional section.</p>
        </div>
        <label className="bs-board-select">
          <span>Board to study</span>
          <div>
            <select
              aria-label="Board to study"
              value={selected}
              onChange={(e) => onChoice(e.target.value as StudyBoardId)}
            >
              {options.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
            <ChevronDown size={15} />
          </div>
        </label>
      </header>
      <StudyCanvas key={p.id + selected} study={study} onInspect={onInspect} />
    </section>
  );
}
