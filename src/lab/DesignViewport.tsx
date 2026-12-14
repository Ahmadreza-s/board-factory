'use client';

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import {
  Box,
  ChevronDown,
  CircuitBoard,
  Crosshair,
  FileCode2,
  Hand,
  Layers3,
  Maximize2,
  Minimize2,
  MousePointer2,
  Scan,
  ShieldCheck,
  View,
  Workflow,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { Dialog } from '@base-ui/react/dialog';
import { Tabs } from '@base-ui/react/tabs';
import { apiUrl } from './api';
import type { LabRun } from './contracts.generated';
import type { EngineeringDesign } from './engine-contracts.generated';
import { FunctionalModel } from './FunctionalModel';
import { NativeScene, type NativeMeshInfo, type NativeSceneApi } from './NativeScene';
import { NativeSvg, type NativeSvgApi } from './NativeSvg';
import {
  checkPreviewList,
  checkedPreviewBytes,
  type NativeKind,
  type PreviewList,
} from './preview-integrity';
import {
  clampZoom,
  displayDesignTitle,
  functionalGroups,
  isCurrentModel,
  partConnections,
  type SvgNavigation,
} from './viewport-geometry';
import { LabSelect, SearchSelect } from './ui/Select';
import { cn } from './ui/cn';
import './design-viewport.css';

type ViewKind = Exclude<NativeKind, 'pcb_back'> | 'system';
type LoadedFile = { key: string; kind: NativeKind; url: string; data: ArrayBuffer; sha256: string };
const views = [
  {
    id: 'assembly',
    label: 'Board 3D',
    icon: Layers3,
    detail: 'Native board + controlled component geometry',
  },
  { id: 'pcb', label: 'Preview PCB', icon: CircuitBoard, detail: 'Native routed KiCad artwork' },
  {
    id: 'schematic',
    label: 'Preview schematic',
    icon: FileCode2,
    detail: 'Native KiCad schematic',
  },
  { id: 'system', label: 'System model', icon: Workflow, detail: 'Functional design architecture' },
  { id: 'mechanical', label: 'Enclosure tray', icon: Box, detail: 'Native FreeCAD tray solid' },
] as const;

export function DesignViewport({
  design,
  run,
  briefVersion,
}: {
  design: EngineeringDesign | null;
  run: LabRun | null;
  briefVersion: number;
}) {
  const [viewChoice, setViewChoice] = useState<{ context: string; view: ViewKind } | null>(null);
  const [pcbSideChoice, setPcbSideChoice] = useState<{
    context: string;
    side: 'top' | 'bottom';
  } | null>(null);
  const [reference, setReference] = useState('U1');
  const [netName, setNetName] = useState('');
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [svgChoice, setSvgChoice] = useState<{ key: string; regionId: string | null } | null>(null);
  const [tool, setTool] = useState<'inspect' | 'pan'>('inspect');
  const [expanded, setExpanded] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [showEnvelopes, setShowEnvelopes] = useState(true);
  const [onlyHighlighted, setOnlyHighlighted] = useState(false);
  const [files, setFiles] = useState<{ key: string; value: PreviewList } | null>(null);
  const [loaded, setLoaded] = useState<LoadedFile | null>(null);
  const [error, setError] = useState<{ key: string; message: string } | null>(null);
  const [retry, setRetry] = useState(0);
  const [meshInfo, setMeshInfo] = useState<{ data: ArrayBuffer; info: NativeMeshInfo } | null>(
    null,
  );
  const expandButton = useRef<HTMLButtonElement>(null);
  const scene = useRef<NativeSceneApi>(null);
  const svg = useRef<NativeSvgApi>(null);
  const drag = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const pattern = useId().replace(/:/g, '');
  const runKey = run ? run.id + ':' + run.status + ':' + (run.attempts.at(-1)?.id ?? '') : '';
  const fileKey = runKey + ':' + retry;
  const available = files?.key === fileKey ? files.value : null;
  const context = (run?.id ?? 'draft') + ':' + briefVersion + ':' + (design?.revision ?? 'none');
  const currentNative = run?.project_version === briefVersion && isCurrentModel(design, run);
  const defaultView: ViewKind =
    currentNative && available?.previews.some((item) => item.kind === 'assembly' && item.available)
      ? 'assembly'
      : 'system';
  const view = viewChoice?.context === context ? viewChoice.view : defaultView;
  const pcbSide = pcbSideChoice?.context === context ? pcbSideChoice.side : 'top';
  const previewKind = view === 'pcb' && pcbSide === 'bottom' ? 'pcb_back' : view;
  const descriptor = available?.previews.find((item) => item.kind === previewKind);
  const assetKey = fileKey + ':' + previewKind + ':' + descriptor?.sha256;
  const asset = loaded?.key === assetKey ? loaded : null;
  const currentError =
    error && (error.key === assetKey || error.key === fileKey) ? error.message : '';
  const is3d = view === 'assembly' || view === 'mechanical';
  const isSvg = view === 'pcb' || view === 'schematic';
  const regions = view === 'schematic' ? (descriptor?.regions ?? null) : null;
  const svgRegionId = svgChoice?.key === assetKey ? svgChoice.regionId : undefined;
  const activeArea =
    svgRegionId ?? (zoom !== 1 || pan.x !== 0 || pan.y !== 0 ? 'custom' : 'overview');
  const runId = run?.id,
    projectId = run?.project_id,
    projectVersion = run?.project_version,
    runRevision = run?.design_revision;
  const selected =
    design?.parts.find((part) => part.reference === reference) ??
    design?.parts.find((part) => part.reference === design.firmware.mcu_reference) ??
    design?.parts[0];
  const selectedNet = design?.nets.find((net) => net.name === netName);
  const compatibleInspector = view === 'system' || isCurrentModel(design, run);
  const stage = views.find((item) => item.id === view)!;
  const historical = view !== 'system' && run && run.project_version !== briefVersion;
  const hasContent = view === 'system' ? !!design : !!asset;
  const groups = design ? functionalGroups(design) : [];
  const placement = design?.geometry.placements.find(
    (item) => item.reference === selected?.reference,
  );
  const connections = design && selected ? partConnections(design, selected.reference) : [];
  const pins =
    selected?.pins.filter(
      (pin) => !onlyHighlighted || !selectedNet || pin.net === selectedNet.name,
    ) ?? [];
  const onMeshReady = useCallback(
    (info: NativeMeshInfo) => {
      if (asset) setMeshInfo({ data: asset.data, info });
    },
    [asset],
  );
  const selectReference = useCallback((next: string) => {
    setReference(next);
    setInspectorOpen(true);
  }, []);
  const navigateSvg = useCallback(
    (navigation: SvgNavigation) => {
      setZoom(navigation.zoom);
      setPan(navigation.pan);
      setSvgChoice({ key: assetKey, regionId: navigation.regionId });
    },
    [assetKey],
  );

  useEffect(() => {
    if (!runId || !projectId || !projectVersion || !runRevision) return;
    const identity = {
      id: runId,
      project_id: projectId,
      project_version: projectVersion,
      design_revision: runRevision,
    };
    const controller = new AbortController();
    void fetch(apiUrl('/runs/' + encodeURIComponent(runId) + '/previews'), {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw Error('The checked inspection files could not be listed.');
        return checkPreviewList(await response.json(), identity);
      })
      .then((value) => {
        if (!controller.signal.aborted) setFiles({ key: fileKey, value });
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted)
          setError({
            key: fileKey,
            message: reason instanceof Error ? reason.message : 'Inspection could not be loaded.',
          });
      });
    return () => controller.abort();
  }, [fileKey, runId, projectId, projectVersion, runRevision]);
  useEffect(() => {
    if (!runId || view === 'system' || !descriptor?.available) return;
    const controller = new AbortController();
    let url = '';
    void fetch(apiUrl('/runs/' + encodeURIComponent(runId) + '/previews/' + descriptor.kind), {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then((response) => checkedPreviewBytes(response, descriptor))
      .then((data) => {
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(new Blob([data], { type: descriptor.media_type! }));
        setLoaded({ key: assetKey, kind: descriptor.kind, data, url, sha256: descriptor.sha256! });
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted)
          setError({
            key: assetKey,
            message:
              reason instanceof Error ? reason.message : 'The native preview could not be loaded.',
          });
      });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [runId, view, descriptor, assetKey]);

  function selectView(next: ViewKind) {
    setViewChoice({ context, view: next });
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setSvgChoice(null);
  }
  function highlightNet(next: string) {
    setNetName(next);
    selectView('system');
  }
  function reset() {
    if (isSvg) {
      svg.current?.fit();
      return;
    }
    setZoom(1);
    setPan({ x: 0, y: 0 });
    scene.current?.reset();
  }
  function changeZoom(amount: number) {
    if (is3d) scene.current?.zoomBy(amount);
    else if (isSvg) svg.current?.zoomBy(amount);
    else setZoom((value) => clampZoom(value * amount));
  }
  function pointerDown(event: PointerEvent<HTMLDivElement>) {
    if (
      is3d ||
      isSvg ||
      !hasContent ||
      (view === 'system' && tool !== 'pan') ||
      event.button !== 0 ||
      (event.pointerType === 'touch' && zoom === 1) ||
      (event.target instanceof Element &&
        event.target.closest('button,a,input,[role="combobox"],[data-lab-select-popup]'))
    )
      return;
    drag.current = { x: event.clientX, y: event.clientY, panX: pan.x, panY: pan.y };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function pointerMove(event: PointerEvent<HTMLDivElement>) {
    if (drag.current)
      setPan({
        x: drag.current.panX + event.clientX - drag.current.x,
        y: drag.current.panY + event.clientY - drag.current.y,
      });
  }
  function keyboard(event: KeyboardEvent<HTMLElement>) {
    if (event.defaultPrevented) return;
    if (
      !(event.target instanceof Element) ||
      !event.target.matches('.dv-canvas,.dv-model-scroll,.dv-svg-surface,canvas')
    )
      return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (['+', '=', '-', '0'].includes(event.key) && hasContent) {
      event.preventDefault();
      if (event.key === '0') reset();
      else changeZoom(event.key === '-' ? 0.8 : 1.25);
    }
    if (
      !is3d &&
      (tool === 'pan' || isSvg) &&
      ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)
    ) {
      event.preventDefault();
      if (isSvg) {
        svg.current?.panBy({
          x: event.key === 'ArrowLeft' ? 32 : event.key === 'ArrowRight' ? -32 : 0,
          y: event.key === 'ArrowUp' ? 32 : event.key === 'ArrowDown' ? -32 : 0,
        });
        return;
      }
      setPan((previous) => ({
        x: previous.x + (event.key === 'ArrowLeft' ? 32 : event.key === 'ArrowRight' ? -32 : 0),
        y: previous.y + (event.key === 'ArrowUp' ? 32 : event.key === 'ArrowDown' ? -32 : 0),
      }));
    }
  }
  const source =
    view === 'system'
      ? design
        ? `Draft model · brief v${briefVersion} · ${design.revision}`
        : `Brief v${briefVersion} · awaiting requirements review`
      : run
        ? `Run brief v${run.project_version} · ${run.design_revision}`
        : 'Native inspection · no run selected';
  const mesh = asset && meshInfo?.data === asset.data ? meshInfo.info : null;
  const canNavigate = hasContent && (!is3d || !!mesh);

  const canvasContent = (
    <>
      {view === 'system' && design && (
        <FunctionalModel
          key={design.revision}
          design={design}
          reference={selected?.reference ?? ''}
          net={selectedNet}
          onSelectReference={selectReference}
          zoom={zoom}
          pan={pan}
        />
      )}
      {view === 'system' && !design && (
        <div className="dv-empty">
          <div className="dv-empty-icon">
            <CircuitBoard size={38} strokeWidth={1.3} />
          </div>
          <span className="dv-empty-kicker">A CLEAR STARTING POINT</span>
          <h3>Bring your board into view.</h3>
          <p>
            Review a technical brief to explore its architecture, components and electrical
            connections.
          </p>
          <span className="dv-empty-path">Brief → reviewed design → native board</span>
        </div>
      )}
      {view !== 'system' && currentError && (
        <div className="dv-empty dv-error" role="alert">
          <h3>Inspection could not be loaded</h3>
          <p>{currentError}</p>
          <button type="button" onClick={() => setRetry((value) => value + 1)}>
            Retry inspection
          </button>
        </div>
      )}
      {view !== 'system' && !currentError && (!run || (available && !descriptor?.available)) && (
        <div className="dv-empty">
          <div className="dv-empty-icon">
            {is3d ? (
              <Box size={34} strokeWidth={1.3} />
            ) : (
              <CircuitBoard size={34} strokeWidth={1.3} />
            )}
          </div>
          <h3>
            {view === 'assembly'
              ? 'A real board assembly belongs here.'
              : view === 'mechanical'
                ? 'The generated tray belongs here.'
                : view === 'pcb' && pcbSide === 'bottom'
                  ? 'No bottom-side artwork for this run.'
                  : 'Native artwork follows the design run.'}
          </h3>
          <p>
            {view === 'assembly'
              ? 'Board 3D loads the generated PCB solid and controlled component geometry. This run has no assembly preview.'
              : view === 'mechanical'
                ? 'This view loads the generated FreeCAD tray STL. Mechanical fit remains a prototype review item.'
                : view === 'pcb' && pcbSide === 'bottom'
                  ? 'This run has no separate bottom-side SVG. Generate a new reviewed run to inspect its actual B.Cu artwork.'
                  : 'Run the reviewed design to inspect its exact KiCad schematic and routed PCB.'}
          </p>
          <span className="dv-empty-path">
            {run ? 'No native asset for this run' : 'No run selected'}
          </span>
        </div>
      )}
      {view !== 'system' &&
        run &&
        !currentError &&
        (!available || (descriptor?.available && !asset)) && (
          <div className="dv-loading" role="status">
            <span />
            Checking and loading native bytes…
          </div>
        )}
      {asset && !currentError && isSvg && (
        <NativeSvg
          key={asset.key}
          ref={svg}
          url={asset.url}
          regions={regions}
          zoom={zoom}
          pan={pan}
          regionId={svgRegionId}
          onNavigate={navigateSvg}
          alt={
            view === 'pcb'
              ? pcbSide === 'bottom'
                ? 'Native PCB bottom preview'
                : 'Native PCB preview'
              : 'Native schematic preview'
          }
          onError={() =>
            setError({
              key: assetKey,
              message:
                'The checked native SVG could not be rendered. Its bytes remain in the review package.',
            })
          }
        />
      )}
      {asset && !currentError && (view === 'assembly' || view === 'mechanical') && (
        <NativeScene
          key={asset.key}
          ref={scene}
          kind={view}
          data={asset.data}
          url={asset.url}
          designRevision={run!.design_revision}
          reference={compatibleInspector ? (selected?.reference ?? null) : null}
          showEnvelopes={showEnvelopes}
          onReady={onMeshReady}
          onSelectReference={selectReference}
        />
      )}
      {view === 'assembly' && asset && !currentError && (
        <div className="dv-scene-legend">
          <span>
            <i />
            Native PCB solid
          </span>
          <span>
            <i />
            Package models & envelopes
          </span>
        </div>
      )}
    </>
  );

  const viewport = (
    <Tabs.Root
      render={<section />}
      value={view}
      onValueChange={(value) => {
        if (views.some((item) => item.id === value)) selectView(value as ViewKind);
      }}
      className={cn('dv-root', { 'dv-expanded': expanded })}
      aria-label="Engineering design viewport"
      role="region"
      onKeyDown={keyboard}
    >
      <header className="dv-heading">
        <div>
          <span className="dv-eyebrow">DESIGN WORKSPACE</span>
          <h2>{design ? displayDesignTitle(design.title) : 'Your next board'}</h2>
        </div>
        <div className="dv-heading-actions">
          <span className={cn('dv-stage-badge', { 'is-draft': view === 'system' })}>
            {view === 'system' ? <Workflow size={14} /> : <ShieldCheck size={14} />}
            {view === 'system' ? 'Shared design model' : 'Native inspection'}
          </span>
          {expanded ? (
            <Dialog.Close className="dv-icon-button" aria-label="Collapse design viewport">
              <Minimize2 size={17} />
            </Dialog.Close>
          ) : (
            <Dialog.Trigger
              ref={expandButton}
              className="dv-icon-button"
              aria-label="Expand design viewport"
            >
              <Maximize2 size={17} />
            </Dialog.Trigger>
          )}
        </div>
      </header>
      <Tabs.List className="dv-tabs" aria-label="Design views" activateOnFocus>
        {views.map(({ id, label, icon: Icon, detail }) => (
          <Tabs.Tab
            key={id}
            value={id}
            title={detail}
            onClick={() => {
              // Base UI emits no value change for the selected tab. Remember
              // its explicit activation before native preview metadata arrives.
              if (view === id) setViewChoice({ context, view: id });
            }}
          >
            <Icon size={17} />
            <span>{label}</span>
          </Tabs.Tab>
        ))}
      </Tabs.List>
      <p className={cn('dv-source', { 'dv-historical': historical })} data-testid="viewport-source">
        <span className="dv-source-dot" />
        {source}
        {historical && <strong>Historical revision</strong>}
        <span className="dv-source-kind">
          {view === 'system'
            ? 'Logical architecture'
            : view === 'assembly'
              ? 'GLB · native PCB geometry'
              : view === 'mechanical'
                ? 'STL · tray solid'
                : view === 'pcb' && pcbSide === 'bottom'
                  ? 'Mirrored rear view · native KiCad SVG'
                  : 'SVG · native KiCad'}
        </span>
      </p>
      <div className="dv-body">
        <div className="dv-main">
          <div className="dv-toolbar">
            <div className="dv-navigation-tools">
              {is3d ? (
                <>
                  <button
                    type="button"
                    aria-label="Isometric view"
                    onClick={() => scene.current?.orient('isometric')}
                    disabled={!mesh}
                  >
                    <View size={16} />
                    <span>Isometric</span>
                  </button>
                  <button
                    type="button"
                    aria-label="Top view"
                    onClick={() => scene.current?.orient('top')}
                    disabled={!mesh}
                  >
                    <Layers3 size={16} />
                    <span>Top</span>
                  </button>
                </>
              ) : view === 'system' ? (
                <>
                  <button
                    type="button"
                    aria-label="Inspect components"
                    aria-pressed={tool === 'inspect'}
                    onClick={() => setTool('inspect')}
                  >
                    <MousePointer2 size={16} />
                    <span>Inspect</span>
                  </button>
                  <button
                    type="button"
                    aria-label="Pan canvas"
                    aria-pressed={tool === 'pan'}
                    onClick={() => setTool('pan')}
                  >
                    <Hand size={16} />
                    <span>Pan</span>
                  </button>
                </>
              ) : (
                <span className="dv-tool-hint">
                  <Hand size={15} />
                  Pan native artwork
                </span>
              )}
              {view === 'pcb' && (
                <LabSelect
                  className="dv-pcb-side"
                  label="PCB side"
                  ariaLabel="PCB side"
                  labelHidden
                  size="sm"
                  variant="light"
                  value={pcbSide}
                  onValueChange={(value) => {
                    setPcbSideChoice({ context, side: value === 'bottom' ? 'bottom' : 'top' });
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                  }}
                  options={[
                    { value: 'top', label: 'Top · F.Cu' },
                    { value: 'bottom', label: 'Bottom (rear view)' },
                  ]}
                />
              )}
              {view === 'schematic' && regions && (
                <LabSelect
                  className="dv-schematic-area"
                  label="Schematic area"
                  ariaLabel="Schematic area"
                  labelHidden
                  size="sm"
                  variant="light"
                  value={activeArea}
                  disabled={!asset}
                  onValueChange={(value) =>
                    svg.current?.focusRegion(value === 'overview' ? null : value)
                  }
                  options={[
                    {
                      value: 'overview',
                      label: 'Sheet overview',
                      description: regions.paper + ' · complete native sheet',
                    },
                    ...(activeArea === 'custom'
                      ? [{ value: 'custom', label: 'Custom view', disabled: true }]
                      : []),
                    ...regions.regions.map((region) => ({
                      value: region.id,
                      label: region.title,
                      description: region.references.join(', '),
                    })),
                  ]}
                />
              )}
            </div>
            <div className="dv-zoom-tools">
              <button
                type="button"
                className="dv-icon-button"
                aria-label="Zoom out"
                onClick={() => changeZoom(0.8)}
                disabled={!canNavigate}
              >
                <ZoomOut size={17} />
              </button>
              <output aria-label="Viewport zoom">
                {is3d ? '3D' : Math.round(zoom * 100) + '%'}
              </output>
              <button
                type="button"
                className="dv-icon-button"
                aria-label="Zoom in"
                onClick={() => changeZoom(1.25)}
                disabled={!canNavigate}
              >
                <ZoomIn size={17} />
              </button>
              <button
                type="button"
                className="dv-fit-button"
                aria-keyshortcuts="0"
                title="Fit to view (0)"
                onClick={reset}
                disabled={!canNavigate}
              >
                <Scan size={16} />
                <span>Fit</span>
              </button>
            </div>
          </div>
          {views.map(({ id }) => (
            <Tabs.Panel
              key={id}
              value={id}
              className={cn('dv-canvas', 'dv-view-' + id, {
                'dv-pan-enabled': tool === 'pan' || id !== 'system',
              })}
              data-zoomed={zoom > 1 || undefined}
              onPointerDown={pointerDown}
              onPointerMove={pointerMove}
              onPointerUp={() => {
                drag.current = null;
              }}
              onPointerCancel={() => {
                drag.current = null;
              }}
            >
              {view === id ? canvasContent : null}
            </Tabs.Panel>
          ))}
          <footer className="dv-canvas-caption">
            {view === 'system' ? (
              <>
                <Workflow size={15} />
                <span>
                  {selectedNet ? (
                    <>
                      <strong>{selectedNet.name}</strong> · {selectedNet.terminals.length} connected
                      pins.{' '}
                    </>
                  ) : null}
                  Groups reflect actual part connections. Physical placement and routed copper are
                  in the native PCB.
                </span>
              </>
            ) : is3d ? (
              <>
                <Box size={15} />
                <span>
                  {mesh
                    ? `${mesh.triangles.toLocaleString()} triangles · ${mesh.dimensions.map((value) => value.toFixed(1)).join(' × ')} mm · `
                    : ''}
                  {view === 'assembly'
                    ? `${mesh ? `${mesh.packages} generic package models · ${mesh.envelopes} declared envelopes. ` : ''}Geometry is for inspection; manufacturer fit qualification remains open.`
                    : 'Enclosure tray only · mechanical fit requires prototype review.'}
                </span>
              </>
            ) : (
              <>
                <ShieldCheck size={15} />
                <span>
                  {view === 'pcb' && pcbSide === 'bottom' ? 'Mirrored rear view · ' : ''}Exact KiCad
                  SVG · wheel to zoom · drag to pan · 0 fits sheet
                </span>
              </>
            )}
          </footer>
          {view === 'assembly' && (
            <div className="dv-assembly-options">
              <label>
                <input
                  type="checkbox"
                  checked={showEnvelopes}
                  onChange={(event) => setShowEnvelopes(event.target.checked)}
                  disabled={!mesh}
                />
                Components
              </label>
              <span>Drag to orbit · scroll to zoom · click a component to inspect</span>
            </div>
          )}
        </div>
        <aside
          className={cn('dv-inspector', { 'dv-inspector-open': inspectorOpen })}
          aria-label="Component and net inspector"
        >
          <div className="dv-inspector-title">
            <div>
              <Crosshair size={16} />
              <span>Inspector</span>
            </div>
            <button
              type="button"
              className="dv-inspector-toggle"
              aria-expanded={inspectorOpen}
              aria-controls={'dv-inspector-' + pattern}
              onClick={() => setInspectorOpen((value) => !value)}
            >
              <span>{inspectorOpen ? 'Hide parts & nets' : 'Inspect parts & nets'}</span>
              <ChevronDown size={15} />
            </button>
          </div>
          <div className="dv-inspector-content" id={'dv-inspector-' + pattern}>
            {design && compatibleInspector && selected ? (
              <>
                <SearchSelect
                  label="Component"
                  ariaLabel="Inspect component"
                  value={selected.reference}
                  onValueChange={(value) => {
                    selectReference(value);
                    if (view === 'schematic') svg.current?.focusReference(value);
                  }}
                  placeholder="Search reference, part or MPN…"
                  variant="light"
                  options={design.parts.map((part) => ({
                    value: part.reference,
                    label: part.reference + ' · ' + part.value,
                    description: part.manufacturer_part_number || part.footprint,
                    group: groups.find((group) =>
                      group.parts.some((item) => item.reference === part.reference),
                    )?.title,
                  }))}
                />
                <div className="dv-selected-part">
                  <span>{selected.reference}</span>
                  <div>
                    <h3>{selected.value}</h3>
                    <p>{selected.package || 'Mechanical feature'}</p>
                  </div>
                </div>
                <dl className="dv-facts">
                  <div>
                    <dt>Manufacturer part</dt>
                    <dd>{selected.manufacturer_part_number || 'Not specified'}</dd>
                  </div>
                  <div>
                    <dt>Footprint</dt>
                    <dd>{selected.footprint}</dd>
                  </div>
                  {placement && (
                    <div className="dv-position-fact">
                      <dt>Model placement</dt>
                      <dd>
                        <span>
                          X <strong>{placement.x_mm.toFixed(2)}</strong> mm
                        </span>
                        <span>
                          Y <strong>{placement.y_mm.toFixed(2)}</strong> mm
                        </span>
                        <span>
                          {placement.rotation_deg}° · {placement.side}
                        </span>
                      </dd>
                    </div>
                  )}
                </dl>
                <div className="dv-inspector-section">
                  <SearchSelect
                    label="Highlight net"
                    ariaLabel="Highlight net"
                    value={selectedNet?.name ?? ''}
                    onValueChange={highlightNet}
                    clearable
                    placeholder="Search a connection…"
                    variant="light"
                    options={design.nets.map((net) => ({
                      value: net.name,
                      label: net.name,
                      description:
                        net.terminals.length +
                        ' pins · ' +
                        [...new Set(net.terminals.map((terminal) => terminal.reference))].join(
                          ', ',
                        ),
                      group: ['3V3', '5V', 'GND'].includes(net.name) ? 'Power rails' : 'Signals',
                    }))}
                  />
                  <div className="dv-net-tags">
                    {connections.slice(0, 6).map((net) => (
                      <button
                        type="button"
                        key={net.name}
                        aria-label={'Highlight ' + net.name}
                        aria-pressed={netName === net.name}
                        onClick={() => highlightNet(net.name)}
                      >
                        {net.name}
                      </button>
                    ))}
                    {connections.length > 6 && <span>+{connections.length - 6} in net search</span>}
                  </div>
                </div>
                <div className="dv-pin-heading">
                  <h4>
                    Pins & connections{' '}
                    <span>
                      {pins.length}/{selected.pins.length}
                    </span>
                  </h4>
                  <label>
                    <input
                      type="checkbox"
                      checked={onlyHighlighted}
                      onChange={(event) => setOnlyHighlighted(event.target.checked)}
                      disabled={!selectedNet}
                    />
                    Only highlighted net
                  </label>
                </div>
                <div
                  className="dv-pin-table"
                  tabIndex={0}
                  role="region"
                  aria-label={selected.reference + ' pins and nets'}
                >
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">Pin</th>
                        <th scope="col">Signal</th>
                        <th scope="col">Net</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pins.map((pin) => (
                        <tr
                          key={pin.number}
                          className={cn({
                            'is-highlighted': selectedNet && pin.net === selectedNet.name,
                          })}
                        >
                          <td>{pin.number}</td>
                          <td>{pin.name}</td>
                          <td>
                            {pin.no_connect ? (
                              <span className="dv-nc">NC</span>
                            ) : (
                              pin.net || 'Unassigned'
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!pins.length && <p>No pins on the highlighted net.</p>}
                </div>
                <details className="dv-library-detail">
                  <summary>Controlled library source</summary>
                  <code>{selected.library_revision}</code>
                  <p>
                    Exact part and pin data from the shared design model. Physical operation and
                    engineering sign-off remain open.
                  </p>
                </details>
              </>
            ) : (
              <div className="dv-inspector-empty">
                <Crosshair size={25} />
                <h3>{historical ? 'Historical native inspection' : 'A connected design model'}</h3>
                <p>
                  {historical
                    ? `This preview belongs to brief v${run!.project_version}. Open System model to inspect the current brief.`
                    : 'Part identity, package, pins and electrical connections appear after the brief has a supported design.'}
                </p>
              </div>
            )}
          </div>
        </aside>
      </div>
      <div className="dv-bottom-bar">
        <span>
          <span className="dv-status-dot" />
          {stage.detail}
        </span>
        <span title={asset?.sha256}>
          {view === 'system'
            ? design
              ? `${design.parts.length} parts · ${design.nets.length} nets · model data`
              : 'Waiting for a supported model'
            : asset
              ? 'SHA-256 verified · ' + asset.sha256.slice(0, 16)
              : 'Revision-bound inspection'}
        </span>
      </div>
    </Tabs.Root>
  );
  return (
    <Dialog.Root open={expanded} onOpenChange={setExpanded}>
      {!expanded && viewport}
      <Dialog.Portal>
        <Dialog.Backdrop className="dv-dialog-backdrop" />
        <Dialog.Popup className="dv-dialog-popup" finalFocus={expandButton}>
          <Dialog.Title className="dv-sr-only">Engineering design viewport</Dialog.Title>
          <Dialog.Description className="dv-sr-only">
            Expanded workspace for inspecting the design model and native files.
          </Dialog.Description>
          {expanded && viewport}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
