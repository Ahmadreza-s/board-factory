'use client';

import {
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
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
  Maximize2,
  Minimize2,
  Move,
  RotateCcw,
  Workflow,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { apiUrl } from './api';
import type { LabRun } from './contracts.generated';
import type { EngineeringDesign, Part } from './engine-contracts.generated';
import {
  VIEWPORT_PADDING_MM,
  clampZoom,
  fitPerspectiveDistance,
  isCurrentModel,
  modelNetSegments,
  modelPoint,
  partConnections,
} from './viewport-geometry';
import './design-viewport.css';

type View = 'system' | 'schematic' | 'pcb' | 'mechanical';
type NativeKind = Exclude<View, 'system'>;
type Preview = {
  kind: NativeKind;
  title: string;
  available: boolean;
  download_path: string | null;
  sha256: string | null;
  bytes: number | null;
  media_type: string | null;
  inspection_only: true;
};
type PreviewList = {
  run_id: string;
  project_id: string;
  project_version: number;
  design_revision: string;
  previews: Preview[];
};
type LoadedFile = {
  key: string;
  kind: NativeKind;
  url: string;
  data: ArrayBuffer;
  sha256: string;
};
type SceneApi = { zoomBy: (amount: number) => void; reset: () => void };
type MeshInfo = { triangles: number; dimensions: [number, number, number] };
const maxPreviewBytes = 12 * 1024 * 1024;
const views = [
  { id: 'system', label: 'System model', icon: Workflow },
  { id: 'schematic', label: 'Preview schematic', icon: FileCode2 },
  { id: 'pcb', label: 'Preview PCB', icon: CircuitBoard },
  { id: 'mechanical', label: 'Enclosure tray', icon: Box },
] as const;

function previewList(
  value: unknown,
  run: Pick<LabRun, 'id' | 'project_id' | 'project_version' | 'design_revision'>,
): PreviewList {
  if (!value || typeof value !== 'object') throw Error('The inspection list is invalid.');
  const result = value as PreviewList;
  if (
    result.run_id !== run.id ||
    result.project_id !== run.project_id ||
    result.project_version !== run.project_version ||
    result.design_revision !== run.design_revision ||
    !Array.isArray(result.previews) ||
    result.previews.length !== 3
  )
    throw Error('The inspection files belong to a different project revision.');
  for (const item of result.previews) {
    if (
      !item ||
      typeof item !== 'object' ||
      !['schematic', 'pcb', 'mechanical'].includes(item.kind) ||
      item.inspection_only !== true ||
      typeof item.available !== 'boolean' ||
      typeof item.title !== 'string'
    )
      throw Error('The inspection file list is invalid.');
    if (
      item.available &&
      (item.download_path !== '/runs/' + run.id + '/previews/' + item.kind ||
        typeof item.bytes !== 'number' ||
        !Number.isSafeInteger(item.bytes) ||
        item.bytes <= 0 ||
        item.bytes > maxPreviewBytes ||
        !/^[a-f0-9]{64}$/.test(item.sha256 ?? '') ||
        item.media_type !== (item.kind === 'mechanical' ? 'model/stl' : 'image/svg+xml'))
    )
      throw Error('The inspection file failed its revision and size checks.');
  }
  if (new Set(result.previews.map((item) => item.kind)).size !== 3)
    throw Error('The inspection file list contains duplicate views.');
  return result;
}

async function checkedPreview(runId: string, item: Preview, signal: AbortSignal) {
  const response = await fetch(
    apiUrl('/runs/' + encodeURIComponent(runId) + '/previews/' + item.kind),
    {
      cache: 'no-store',
      signal,
    },
  );
  if (!response.ok)
    throw Error('The native inspection file is unavailable or has changed. Refresh the run.');
  if (response.headers.get('etag')?.replace(/^"|"$/g, '') !== item.sha256) {
    throw Error('The inspection file digest differs from the checked run.');
  }
  const chunks: Uint8Array[] = [];
  const reader = response.body?.getReader();
  if (!reader) throw Error('The inspection response has no file data.');
  let count = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      count += value.byteLength;
      if (count > maxPreviewBytes || count > (item.bytes ?? 0)) {
        await reader.cancel();
        throw Error('The inspection file exceeds its declared size.');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const data = new ArrayBuffer(count);
  const bytes = new Uint8Array(data);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  if (count !== item.bytes || digest !== item.sha256)
    throw Error('The inspection bytes did not match the recorded artifact.');
  return data;
}

const MechanicalScene = forwardRef<
  SceneApi,
  {
    data: ArrayBuffer;
    url: string;
    onReady: (info: MeshInfo) => void;
  }
>(function MechanicalScene({ data, url, onReady }, ref) {
  const mount = useRef<HTMLDivElement>(null);
  const api = useRef<SceneApi | null>(null);
  const [issue, setIssue] = useState('');
  useImperativeHandle(
    ref,
    () => ({
      zoomBy: (amount) => api.current?.zoomBy(amount),
      reset: () => api.current?.reset(),
    }),
    [],
  );
  useEffect(() => {
    let cancelled = false;
    let disposed = false;
    const disposers: (() => void)[] = [];
    const cleanup = () => {
      if (disposed) return;
      disposed = true;
      for (const dispose of disposers.reverse()) dispose();
      api.current = null;
    };
    void (async () => {
      const [THREE, { STLLoader }, { OrbitControls }] = await Promise.all([
        import('three'),
        import('three/examples/jsm/loaders/STLLoader.js'),
        import('three/examples/jsm/controls/OrbitControls.js'),
      ]);
      if (cancelled || !mount.current) return;
      const host = mount.current;
      const geometry = new STLLoader().parse(data);
      disposers.push(() => geometry.dispose());
      const positions = geometry.getAttribute('position');
      if (
        !positions ||
        positions.count < 3 ||
        positions.count % 3 !== 0 ||
        positions.count > 1_000_000 ||
        !positions.array.every(Number.isFinite)
      ) {
        throw Error('The STL contains invalid or excessive geometry.');
      }
      geometry.computeBoundingBox();
      const bounds = geometry.boundingBox!;
      const originalSize = bounds.getSize(new THREE.Vector3());
      if (Math.min(originalSize.x, originalSize.y, originalSize.z) <= 0) {
        throw Error('The STL does not contain a bounded solid.');
      }
      const center = bounds.getCenter(new THREE.Vector3());
      geometry.translate(-center.x, -center.y, -center.z);
      geometry.rotateX(-Math.PI / 2);
      geometry.computeVertexNormals();
      const scene = new THREE.Scene();
      scene.background = new THREE.Color('#0a1423');
      const span = Math.max(originalSize.x, originalSize.y, originalSize.z);
      const camera = new THREE.PerspectiveCamera(38, 1, Math.max(0.01, span / 1000), span * 25);
      const initialDirection = new THREE.Vector3(1.08, 0.95, 1.18).normalize();
      const radius = originalSize.length() / 2;
      let fittedDistance = 0;
      camera.position.copy(initialDirection).multiplyScalar(span * 2);
      let renderer: InstanceType<typeof THREE.WebGLRenderer>;
      try {
        renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'low-power' });
      } catch {
        throw Error(
          'WebGL 2 is unavailable. The verified STL remains in the FreeCAD delivery package.',
        );
      }
      disposers.push(() => {
        renderer.dispose();
        renderer.forceContextLoss();
        renderer.domElement.remove();
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.15;
      renderer.domElement.setAttribute('aria-label', 'Native enclosure tray 3D inspection');
      renderer.domElement.setAttribute('role', 'img');
      host.replaceChildren(renderer.domElement);
      const material = new THREE.MeshStandardMaterial({
        color: '#92b4d4',
        roughness: 0.65,
        metalness: 0.15,
      });
      disposers.push(() => material.dispose());
      const mesh = new THREE.Mesh(geometry, material);
      scene.add(mesh);
      scene.add(new THREE.HemisphereLight('#cfe4ff', '#2d435c', 2.2));
      const key = new THREE.DirectionalLight('#ffffff', 2.7);
      key.position.set(span, span * 1.5, span * 0.7);
      scene.add(key);
      const fill = new THREE.DirectionalLight('#75b3ff', 1.2);
      fill.position.set(-span, span * 0.3, -span);
      scene.add(fill);
      const grid = new THREE.GridHelper(span * 1.65, 16, '#385477', '#1d314b');
      disposers.push(() => {
        grid.geometry.dispose();
        for (const item of Array.isArray(grid.material) ? grid.material : [grid.material])
          item.dispose();
      });
      grid.position.y = -originalSize.z / 2 - 0.15;
      scene.add(grid);
      const controls = new OrbitControls(camera, renderer.domElement);
      disposers.push(() => controls.dispose());
      controls.enableDamping = false;
      controls.minDistance = span * 0.4;
      controls.maxDistance = span * 5;
      controls.maxPolarAngle = Math.PI * 0.49;
      const render = () => renderer.render(scene, camera);
      controls.addEventListener('change', render);
      disposers.push(() => controls.removeEventListener('change', render));
      const resize = () => {
        const width = Math.max(1, host.clientWidth),
          height = Math.max(1, host.clientHeight);
        const relativeZoom = fittedDistance
          ? camera.position.distanceTo(controls.target) / fittedDistance
          : 1;
        const direction = camera.position.clone().sub(controls.target).normalize();
        renderer.setSize(width, height, false);
        camera.aspect = width / height;
        fittedDistance = fitPerspectiveDistance(radius, camera.fov, camera.aspect);
        controls.maxDistance = Math.max(span * 5, fittedDistance * 5);
        camera.far = controls.maxDistance + radius * 3;
        camera.updateProjectionMatrix();
        const distance = THREE.MathUtils.clamp(
          fittedDistance * relativeZoom,
          controls.minDistance,
          controls.maxDistance,
        );
        camera.position.copy(controls.target).addScaledVector(direction, distance);
        controls.update();
        render();
      };
      const observer = new ResizeObserver(resize);
      disposers.push(() => observer.disconnect());
      observer.observe(host);
      api.current = {
        zoomBy: (amount) => {
          const distance = camera.position.clone().sub(controls.target);
          distance.multiplyScalar(1 / amount);
          distance.clampLength(controls.minDistance, controls.maxDistance);
          camera.position.copy(controls.target).add(distance);
          controls.update();
          render();
        },
        reset: () => {
          controls.target.set(0, 0, 0);
          camera.position.copy(initialDirection).multiplyScalar(fittedDistance || span * 2);
          controls.update();
          render();
        },
      };
      if (cancelled) {
        cleanup();
        return;
      }
      resize();
      onReady({
        triangles: positions.count / 3,
        dimensions: [originalSize.x, originalSize.y, originalSize.z],
      });
    })().catch((reason: unknown) => {
      cleanup();
      if (!cancelled)
        setIssue(reason instanceof Error ? reason.message : 'The 3D file could not be rendered.');
    });
    return () => {
      cancelled = true;
      cleanup();
    };
  }, [data, onReady]);
  return (
    <>
      <div className="dv-stl-scene" ref={mount} />
      {issue && (
        <p className="dv-scene-error" role="status">
          {issue}
          <a href={url} download="inspection-enclosure-tray.stl">
            Save inspected STL
          </a>
        </p>
      )}
    </>
  );
});

function category(part: Part) {
  if (part.reference.startsWith('U')) return 'integrated';
  if (part.reference.startsWith('J')) return 'connector';
  if (part.reference.startsWith('H')) return 'mount';
  return 'passive';
}

export function DesignViewport({
  design,
  run,
  briefVersion,
}: {
  design: EngineeringDesign | null;
  run: LabRun | null;
  briefVersion: number;
}) {
  const [view, setView] = useState<View>('system');
  const [reference, setReference] = useState('U1');
  const [netName, setNetName] = useState('');
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [expanded, setExpanded] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [files, setFiles] = useState<{ key: string; value: PreviewList } | null>(null);
  const [loaded, setLoaded] = useState<LoadedFile | null>(null);
  const [error, setError] = useState<{ key: string; message: string } | null>(null);
  const [retry, setRetry] = useState(0);
  const [meshInfo, setMeshInfo] = useState<{ data: ArrayBuffer; info: MeshInfo } | null>(null);
  const root = useRef<HTMLElement>(null);
  const expandButton = useRef<HTMLButtonElement>(null);
  const scene = useRef<SceneApi>(null);
  const drag = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const pattern = useId().replace(/:/g, '');
  const runKey = run ? run.id + ':' + run.status + ':' + (run.attempts.at(-1)?.id ?? '') : '';
  const fileKey = runKey + ':' + retry;
  const available = files?.key === fileKey ? files.value : null;
  const descriptor = available?.previews.find((item) => item.kind === view);
  const assetKey = fileKey + ':' + view + ':' + descriptor?.sha256;
  const asset = loaded?.key === assetKey ? loaded : null;
  const currentError =
    error && (error.key === assetKey || error.key === fileKey) ? error.message : '';
  const runId = run?.id,
    projectId = run?.project_id,
    projectVersion = run?.project_version,
    runRevision = run?.design_revision;
  const onMeshReady = useCallback(
    (info: MeshInfo) => {
      if (asset) setMeshInfo({ data: asset.data, info });
    },
    [asset],
  );
  const selected =
    design?.parts.find((part) => part.reference === reference) ??
    design?.parts.find((part) => part.reference === 'U1') ??
    design?.parts[0];
  const selectedNet = design?.nets.find((net) => net.name === netName);
  const compatibleInspector = view === 'system' || isCurrentModel(design, run);
  const stageName = views.find((item) => item.id === view)!.label;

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
        return previewList(await response.json(), identity);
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
    void checkedPreview(runId, descriptor, controller.signal)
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

  useEffect(() => {
    if (!expanded) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [expanded]);

  function selectView(next: View) {
    setView(next);
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }
  function selectReference(next: string) {
    setReference(next);
    setInspectorOpen(true);
  }
  function tabKey(event: KeyboardEvent<HTMLButtonElement>, current: View) {
    const index = views.findIndex((item) => item.id === current);
    const next =
      event.key === 'ArrowRight'
        ? (index + 1) % views.length
        : event.key === 'ArrowLeft'
          ? (index + views.length - 1) % views.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? views.length - 1
              : -1;
    if (next < 0) return;
    event.preventDefault();
    selectView(views[next].id);
    document.getElementById('dv-tab-' + views[next].id + '-' + pattern)?.focus();
  }
  function reset() {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    scene.current?.reset();
  }
  function changeZoom(amount: number) {
    if (view === 'mechanical') scene.current?.zoomBy(amount);
    else setZoom((value) => clampZoom(value * amount));
  }
  function pointerDown(event: PointerEvent<HTMLDivElement>) {
    if (
      view === 'mechanical' ||
      event.button !== 0 ||
      (event.pointerType === 'touch' && zoom === 1) ||
      (event.target instanceof Element &&
        event.target.closest('[role="button"],button,a,select,input,textarea'))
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
    if (!expanded) return;
    if (event.key === 'Escape') {
      setExpanded(false);
      expandButton.current?.focus();
    }
    if (event.key === 'Tab' && root.current) {
      const elements = [
        ...root.current.querySelectorAll<HTMLElement>(
          'button:not(:disabled):not([tabindex="-1"]),select,a[href],[tabindex="0"]',
        ),
      ].filter((element) => element.getClientRects().length > 0);
      const first = elements[0],
        last = elements.at(-1);
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }
  }
  function modelSelect(event: KeyboardEvent<SVGGElement>, ref: string) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      selectReference(ref);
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
  const historical = view !== 'system' && run && run.project_version !== briefVersion;

  return (
    <section
      ref={root}
      className={'dv-root' + (expanded ? ' dv-expanded' : '')}
      aria-label="Engineering design viewport"
      role={expanded ? 'dialog' : 'region'}
      aria-modal={expanded || undefined}
      onKeyDown={keyboard}
    >
      <header className="dv-heading">
        <div>
          <span className="dv-eyebrow">DESIGN STUDIO</span>
          <h2>Design inspection</h2>
        </div>
        <button
          ref={expandButton}
          type="button"
          className="dv-icon-button"
          aria-label={expanded ? 'Collapse design viewport' : 'Expand design viewport'}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </button>
      </header>
      <div className="dv-tabs" role="tablist" aria-label="Design views">
        {views.map(({ id, label, icon: Icon }) => (
          <button
            type="button"
            key={id}
            role="tab"
            tabIndex={view === id ? 0 : -1}
            aria-selected={view === id}
            id={'dv-tab-' + id + '-' + pattern}
            aria-controls={'dv-panel-' + pattern}
            onClick={() => selectView(id)}
            onKeyDown={(event) => tabKey(event, id)}
          >
            <Icon size={15} />
            <span>{label}</span>
          </button>
        ))}
      </div>
      <p
        className={'dv-source' + (historical ? ' dv-historical' : '')}
        data-testid="viewport-source"
      >
        <span className="dv-source-dot" />
        {source}
        {historical && <strong>Historical revision</strong>}
      </p>
      <div className="dv-body">
        <div className="dv-main">
          <div className="dv-toolbar">
            <span>
              {view === 'system' ? (
                <>
                  <Crosshair size={14} /> Component anchors
                </>
              ) : view === 'mechanical' ? (
                <>
                  <Box size={14} /> Native tray STL
                </>
              ) : (
                <>
                  <Move size={14} /> Native KiCad file
                </>
              )}
            </span>
            <div>
              <button
                type="button"
                className="dv-icon-button"
                aria-label="Zoom out"
                onClick={() => changeZoom(0.8)}
              >
                <ZoomOut size={15} />
              </button>
              <output aria-label="Viewport zoom">
                {view === 'mechanical' ? '3D' : Math.round(zoom * 100) + '%'}
              </output>
              <button
                type="button"
                className="dv-icon-button"
                aria-label="Zoom in"
                onClick={() => changeZoom(1.25)}
              >
                <ZoomIn size={15} />
              </button>
              <button
                type="button"
                className="dv-icon-button"
                aria-label="Reset view"
                onClick={reset}
              >
                <RotateCcw size={14} />
              </button>
            </div>
          </div>
          <div
            id={'dv-panel-' + pattern}
            role="tabpanel"
            aria-labelledby={'dv-tab-' + view + '-' + pattern}
            className={'dv-canvas dv-view-' + view}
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
            {view === 'system' && design && (
              <div
                className="dv-transform"
                style={{ transform: `translate(${pan.x}px,${pan.y}px) scale(${zoom})` }}
              >
                <svg
                  viewBox={`0 0 ${design.geometry.width_mm + VIEWPORT_PADDING_MM * 2} ${design.geometry.height_mm + VIEWPORT_PADDING_MM * 2}`}
                  role="group"
                  aria-label="Shared component placement and connectivity model"
                >
                  <defs>
                    <pattern
                      id={'dv-grid-' + pattern}
                      width="2.54"
                      height="2.54"
                      patternUnits="userSpaceOnUse"
                    >
                      <circle cx="0.12" cy="0.12" r="0.09" fill="#29445f" />
                    </pattern>
                  </defs>
                  <rect
                    x="5"
                    y="5"
                    width={design.geometry.width_mm}
                    height={design.geometry.height_mm}
                    rx="0.65"
                    fill="#101f30"
                    stroke="#486789"
                    strokeWidth="0.16"
                  />
                  <rect
                    x="5"
                    y="5"
                    width={design.geometry.width_mm}
                    height={design.geometry.height_mm}
                    fill={`url(#dv-grid-${pattern})`}
                  />
                  <text x="5" y="3.3" className="dv-board-label">
                    {design.geometry.width_mm} × {design.geometry.height_mm} mm ·{' '}
                    {design.geometry.copper_layers.length} layers
                  </text>
                  {selectedNet &&
                    modelNetSegments(selectedNet, design.geometry.placements, design.geometry).map(
                      (line, index) => (
                        <line
                          key={index}
                          x1={line.from.x}
                          y1={line.from.y}
                          x2={line.to.x}
                          y2={line.to.y}
                          className="dv-model-net"
                        />
                      ),
                    )}
                  {design.geometry.mounting_holes.map((hole) => {
                    const point = modelPoint(hole, design.geometry);
                    return (
                      <circle
                        key={hole.reference}
                        cx={point.x}
                        cy={point.y}
                        r={hole.diameter_mm / 2}
                        className="dv-mount-hole"
                      />
                    );
                  })}
                  {design.parts
                    .filter((part) => !part.reference.startsWith('H'))
                    .map((part) => {
                      const placement = design.geometry.placements.find(
                        (item) => item.reference === part.reference,
                      );
                      if (!placement) return null;
                      const point = modelPoint(placement, design.geometry),
                        group = category(part);
                      const connected = selectedNet?.terminals.some(
                        (terminal) => terminal.reference === part.reference,
                      );
                      return (
                        <g
                          key={part.reference}
                          role="button"
                          tabIndex={0}
                          aria-label={'Inspect ' + part.reference}
                          onClick={() => selectReference(part.reference)}
                          onKeyDown={(event) => modelSelect(event, part.reference)}
                          className={
                            'dv-part dv-part-' +
                            group +
                            (selected?.reference === part.reference ? ' is-selected' : '') +
                            (connected ? ' is-connected' : '')
                          }
                          transform={`translate(${point.x},${point.y})`}
                        >
                          <title>
                            {part.reference}: {part.manufacturer_part_number || part.value}
                          </title>
                          {group === 'integrated' ? (
                            <>
                              <rect x="-4" y="-4" width="8" height="8" rx="0.6" />
                              <path d="M-5-3h1M-5-1h1M-5 1h1M-5 3h1M4-3h1M4-1h1M4 1h1M4 3h1M-3-5v1M-1-5v1M1-5v1M3-5v1M-3 4v1M-1 4v1M1 4v1M3 4v1" />
                            </>
                          ) : group === 'connector' ? (
                            <>
                              <rect x="-1.6" y="-2.4" width="3.2" height="4.8" rx="0.4" />
                              <circle cx="0" cy="-1" r="0.42" />
                              <circle cx="0" cy="1" r="0.42" />
                            </>
                          ) : (
                            <>
                              <rect x="-1.4" y="-0.8" width="2.8" height="1.6" rx="0.2" />
                              <path d="M-1.4-.6v1.2M1.4-.6v1.2" />
                            </>
                          )}
                          <text
                            y={group === 'integrated' ? 0.6 : group === 'connector' ? -3.2 : -1.5}
                            textAnchor="middle"
                          >
                            {part.reference}
                          </text>
                        </g>
                      );
                    })}
                </svg>
              </div>
            )}
            {view === 'system' && !design && (
              <div className="dv-empty">
                <div className="dv-empty-icon">
                  <CircuitBoard size={33} strokeWidth={1.2} />
                </div>
                <h3>Your board, from the first requirement</h3>
                <p>
                  Review a technical brief to open its component model and electrical connections
                  here.
                </p>
                <span>Requirements → design model → checked native files</span>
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
            {view !== 'system' &&
              !currentError &&
              (!run || (available && !descriptor?.available)) && (
                <div className="dv-empty">
                  <div className="dv-empty-icon">
                    {view === 'mechanical' ? <Box size={30} strokeWidth={1.2} /> : <LayersIcon />}
                  </div>
                  <h3>
                    {view === 'mechanical'
                      ? 'The native tray appears after verification'
                      : 'Generate this design to inspect its native files'}
                  </h3>
                  <p>
                    {view === 'mechanical'
                      ? 'The enclosure view uses the generated tray STL. Its mechanical fit remains a prototype review item.'
                      : 'KiCad produces the schematic and routed PCB for the selected run. Their inspected bytes stay bound to that revision.'}
                  </p>
                </div>
              )}
            {view !== 'system' &&
              run &&
              !currentError &&
              (!available || (descriptor?.available && !asset)) && (
                <div className="dv-loading" role="status">
                  <span />
                  Loading checked inspection…
                </div>
              )}
            {asset && !currentError && view !== 'system' && view !== 'mechanical' && (
              <div
                className="dv-transform"
                style={{ transform: `translate(${pan.x}px,${pan.y}px) scale(${zoom})` }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- Native checked SVG bytes are intentionally rendered as an isolated blob image. */}
                <img
                  src={asset.url}
                  alt={view === 'pcb' ? 'Native PCB preview' : 'Native schematic preview'}
                  onError={() =>
                    setError({
                      key: assetKey,
                      message:
                        'The native SVG could not be rendered. Its recorded bytes remain in the review package.',
                    })
                  }
                />
              </div>
            )}
            {view === 'mechanical' && asset && !currentError && (
              <MechanicalScene
                ref={scene}
                data={asset.data}
                url={asset.url}
                onReady={onMeshReady}
              />
            )}
          </div>
          <footer className="dv-canvas-caption">
            {view === 'system' ? (
              <>
                <span className="dv-model-key" />
                Markers show draft component positions. Select a net to inspect connectivity; routed
                copper is in the native PCB.
              </>
            ) : view === 'mechanical' ? (
              <>
                <Box size={13} />
                {asset && meshInfo?.data === asset.data
                  ? `${meshInfo.info.triangles.toLocaleString()} triangles · ${meshInfo.info.dimensions.map((n) => n.toFixed(1)).join(' × ')} mm · `
                  : ''}
                Enclosure tray only · drag to orbit · scroll to zoom
              </>
            ) : (
              <>Checked SVG · drag to pan · zoom for detail · inspection access only</>
            )}
          </footer>
        </div>
        <aside
          className={'dv-inspector' + (inspectorOpen ? ' dv-inspector-open' : '')}
          aria-label="Component and net inspector"
        >
          <div className="dv-inspector-title">
            <span>INSPECTOR</span>
            <MousePointerIcon />
            <button
              type="button"
              className="dv-inspector-toggle"
              aria-expanded={inspectorOpen}
              aria-controls={'dv-inspector-' + pattern}
              onClick={() => setInspectorOpen((value) => !value)}
            >
              <span>{inspectorOpen ? 'Hide parts & nets' : 'Inspect parts & nets'}</span>
              <ChevronDown size={14} />
            </button>
          </div>
          <div className="dv-inspector-content" id={'dv-inspector-' + pattern}>
            {design && compatibleInspector && selected ? (
              <>
                <label className="dv-select-label">
                  Component
                  <select
                    aria-label="Inspect component"
                    value={selected.reference}
                    onChange={(event) => selectReference(event.target.value)}
                  >
                    {design.parts.map((part) => (
                      <option key={part.reference} value={part.reference}>
                        {part.reference} · {part.value}
                      </option>
                    ))}
                  </select>
                </label>
                <h3>
                  {selected.reference} <span>{selected.value}</span>
                </h3>
                <dl className="dv-facts">
                  <div>
                    <dt>Manufacturer part</dt>
                    <dd>{selected.manufacturer_part_number || 'Mechanical feature'}</dd>
                  </div>
                  <div>
                    <dt>Package</dt>
                    <dd>{selected.package || selected.footprint.split(':').at(-1)}</dd>
                  </div>
                  {(() => {
                    const placement = design.geometry.placements.find(
                      (p) => p.reference === selected.reference,
                    );
                    return placement ? (
                      <div>
                        <dt>Model position</dt>
                        <dd>
                          {placement.x_mm.toFixed(2)}, {placement.y_mm.toFixed(2)} mm ·{' '}
                          {placement.rotation_deg}°
                        </dd>
                      </div>
                    ) : null;
                  })()}
                  <div>
                    <dt>Library revision</dt>
                    <dd>
                      <code title={selected.library_revision}>
                        {selected.library_revision.slice(0, 16)}
                      </code>
                    </dd>
                  </div>
                </dl>
                <label className="dv-select-label">
                  Highlight net
                  <select
                    aria-label="Highlight net"
                    value={selectedNet?.name ?? ''}
                    onChange={(event) => {
                      setNetName(event.target.value);
                      setView('system');
                    }}
                  >
                    <option value="">Select a connection</option>
                    {design.nets.map((net) => (
                      <option key={net.name} value={net.name}>
                        {net.name} · {net.terminals.length} pins
                      </option>
                    ))}
                  </select>
                </label>
                <div className="dv-net-tags">
                  {partConnections(design, selected.reference).map((net) => (
                    <button
                      type="button"
                      key={net.name}
                      aria-label={'Highlight ' + net.name}
                      aria-pressed={netName === net.name}
                      onClick={() => {
                        setNetName(net.name);
                        setView('system');
                      }}
                    >
                      {net.name}
                    </button>
                  ))}
                </div>
                <h4>
                  Pins & connections <span>{selected.pins.length}</span>
                </h4>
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
                      {selected.pins.map((pin) => (
                        <tr key={pin.number}>
                          <td>{pin.number}</td>
                          <td>{pin.name}</td>
                          <td>{pin.no_connect ? 'NC' : pin.net || 'Unassigned'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="dv-inspector-note">
                  Exact part and pin data from the shared design model. Physical operation and
                  engineering sign-off remain open.
                </p>
              </>
            ) : (
              <div className="dv-inspector-empty">
                <Crosshair size={22} />
                <h3>{historical ? 'Historical native inspection' : 'A connected design model'}</h3>
                <p>
                  {historical
                    ? `This preview belongs to brief v${run!.project_version}. Open System model to inspect the current brief.`
                    : 'Component identity, pins, nets and source revision appear when the brief has a supported design.'}
                </p>
              </div>
            )}
          </div>
        </aside>
      </div>
      <div className="dv-bottom-bar">
        <span>{stageName}</span>
        <span>
          {view === 'system'
            ? design
              ? `${design.parts.length} components · ${design.nets.length} nets`
              : 'Waiting for a supported model'
            : asset
              ? 'SHA-256 verified · ' + asset.sha256.slice(0, 12)
              : 'Revision-bound inspection'}
        </span>
      </div>
    </section>
  );
}

function LayersIcon() {
  return <CircuitBoard size={30} strokeWidth={1.2} />;
}
function MousePointerIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <path d="M3 2 11 7 7.5 8 6 12Z" fill="none" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  );
}
