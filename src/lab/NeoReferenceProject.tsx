'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Tabs } from '@base-ui/react/tabs';
import Image from 'next/image';
import {
  Activity,
  ArrowRight,
  Box,
  CheckCircle2,
  CircuitBoard,
  Download,
  FileCheck2,
  FileCode2,
  FileText,
  Layers3,
  LockKeyhole,
  Maximize2,
  Network,
  Play,
  ShieldCheck,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { Project } from './contracts.generated';
import type { DeliverableRoleId } from './deliverable-roles';
import { getProject, saveFile } from './api';
import { ProjectFrame, type ProjectTab } from './ProjectFrame';
import { NativeSvg, type NativeSvgApi } from './NativeSvg';
import { NativeScene, type NativeSceneApi, type NativeMeshInfo } from './NativeScene';
import type { SvgNavigation } from './viewport-geometry';
import { LabSelect } from './ui/Select';
import {
  checkNeoProject,
  checkNeoDownloadReceipt,
  checkNeoAssemblyBinding,
  consentNeoReference,
  fetchNeoArtifact,
  loadNeoReference,
  loadNeoSchematicRegions,
  neoStatusLabel,
  neoStatusTone,
  neoSolverTraceArtifacts,
  verifiedNeoArtifactDownload,
  verifiedNeoRole,
  verifyNeoArtifacts,
  type NeoArtifact,
  type NeoGate,
  type NeoReferenceReceipt,
  type NeoReferenceRelease,
  type NeoSchematicRegions,
  type NeoEvidenceProgress,
} from './neo-reference-data';
import './design-viewport.css';
import './reference-project.css';

function Status({ value }: { value: string }) {
  return <span className={'status-badge ' + neoStatusTone(value)}>{neoStatusLabel(value)}</span>;
}
function count(value: number | null | undefined) {
  return value === null || value === undefined ? 'Pending' : value.toLocaleString('en');
}

function useArtifact(artifact: NeoArtifact | null) {
  const [record, setRecord] = useState<{
    key: string;
    bytes: Uint8Array;
    url: string;
    error: string;
  } | null>(null);
  const key = artifact ? artifact.id + ':' + artifact.sha256 : '';
  useEffect(() => {
    if (!artifact) return;
    const controller = new AbortController();
    let active = true;
    let url = '';
    fetchNeoArtifact(artifact, controller.signal)
      .then((bytes) => {
        if (!active) return;
        url = URL.createObjectURL(
          new Blob([new Uint8Array(bytes).buffer], { type: artifact.media_type }),
        );
        setRecord({ key: artifact.id + ':' + artifact.sha256, bytes, url, error: '' });
      })
      .catch((reason) => {
        if (active)
          setRecord({
            key: artifact.id + ':' + artifact.sha256,
            bytes: new Uint8Array(),
            url: '',
            error:
              reason instanceof Error
                ? reason.message
                : 'The indexed artifact could not be verified.',
          });
      });
    return () => {
      active = false;
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [artifact]);
  return record?.key === key ? record : null;
}

function EvidenceText({ artifact }: { artifact: NeoArtifact }) {
  const loaded = useArtifact(artifact);
  if (!loaded)
    return (
      <p className="small muted" role="status">
        Checking evidence size and SHA-256…
      </p>
    );
  if (loaded.error)
    return (
      <p className="notice notice-error" role="alert">
        {loaded.error}
      </p>
    );
  const isText = /^(text\/|application\/json)/.test(artifact.media_type);
  return (
    <div>
      <p className="small muted" style={{ overflowWrap: 'anywhere' }}>
        Verified {artifact.bytes.toLocaleString('en')} bytes · SHA-256 {artifact.sha256}
      </p>
      {isText ? (
        <pre
          style={{
            whiteSpace: 'pre-wrap',
            overflowWrap: 'anywhere',
            fontSize: 11,
            lineHeight: 1.8,
            maxHeight: 420,
            overflow: 'auto',
            marginTop: 12,
          }}
          tabIndex={0}
        >
          {new TextDecoder().decode(loaded.bytes)}
        </pre>
      ) : (
        <p className="small muted">
          Binary evidence is indexed and hash-verified. Reviewed reference packages and individual
          trace downloads retain these exact file identities.
        </p>
      )}
    </div>
  );
}

function EvidenceRow({ artifact }: { artifact: NeoArtifact }) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="panel-card"
      style={{ padding: 16, marginTop: 10, minWidth: 0 }}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      data-testid="neo-evidence-row"
      data-artifact-id={artifact.id}
    >
      <summary
        style={{ fontSize: 12, color: '#335b88', cursor: 'pointer', overflowWrap: 'anywhere' }}
      >
        {artifact.source_path} · {artifact.bytes.toLocaleString('en')} bytes
      </summary>
      {open && (
        <>
          <p className="small muted" style={{ marginTop: 8, overflowWrap: 'anywhere' }}>
            {artifact.basis}
          </p>
          <EvidenceText artifact={artifact} />
        </>
      )}
    </details>
  );
}
function ResultPages({
  label,
  page,
  pages,
  total,
  previous,
  next,
}: {
  label: string;
  page: number;
  pages: number;
  total: number;
  previous: () => void;
  next: () => void;
}) {
  return (
    <div className="reference-result-pagination" aria-label={label + ' pages'}>
      <p className="small muted" role="status">
        {total.toLocaleString('en')} results · Page {page + 1} of {pages}
      </p>
      <button
        className="button"
        aria-label={'Previous ' + label.toLowerCase()}
        disabled={page === 0}
        onClick={previous}
      >
        Previous
      </button>
      <button
        className="button"
        aria-label={'Next ' + label.toLowerCase()}
        disabled={page >= pages - 1}
        onClick={next}
      >
        Next
      </button>
    </div>
  );
}
function EvidenceList({
  release,
  ids,
  label,
}: {
  release: NeoReferenceRelease;
  ids: readonly string[];
  label: string;
}) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const matched = ids
    .map((id) => release.manifest.artifacts.find((item) => item.id === id))
    .filter((item): item is NeoArtifact => !!item)
    .filter((item) =>
      (item.source_path + ' ' + item.basis + ' ' + item.media_type)
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
    );
  const pages = Math.max(1, Math.ceil(matched.length / 12));
  const current = Math.min(page, pages - 1);
  return (
    <section
      aria-label={label}
      data-testid="neo-evidence-browser"
      style={{ minWidth: 0, marginTop: 20 }}
    >
      <label className="field">
        <span>Search {label.toLowerCase()}</span>
        <input
          type="search"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setPage(0);
          }}
          placeholder="Path, type or evidence basis…"
        />
      </label>
      <div className="reference-check-list">
        {matched.slice(current * 12, (current + 1) * 12).map((artifact) => (
          <EvidenceRow key={artifact.id + ':' + artifact.sha256} artifact={artifact} />
        ))}
      </div>
      <ResultPages
        label={label}
        page={current}
        pages={pages}
        total={matched.length}
        previous={() => setPage(Math.max(0, current - 1))}
        next={() => setPage(Math.min(pages - 1, current + 1))}
      />
    </section>
  );
}

type RecordedMetric = { label: string; value: string | number | null; unit?: string };
function MetricList({ metrics, label }: { metrics: readonly RecordedMetric[]; label: string }) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const matched = metrics.filter((item) =>
    (item.label + ' ' + String(item.value ?? 'Pending') + ' ' + (item.unit ?? ''))
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  const pages = Math.max(1, Math.ceil(matched.length / 18));
  const current = Math.min(page, pages - 1);
  return (
    <section
      aria-label={label}
      data-testid="neo-metric-browser"
      style={{ minWidth: 0, marginTop: 20 }}
    >
      <label className="field">
        <span>Search {label.toLowerCase()}</span>
        <input
          type="search"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setPage(0);
          }}
          placeholder="Case, metric, value or unit…"
        />
      </label>
      <div className="reference-requirement-list">
        {matched.slice(current * 18, (current + 1) * 18).map((metric) => (
          <article key={metric.label}>
            <span className="reference-overline">{metric.label}</span>
            <h3>
              {metric.value === null ? 'Pending' : String(metric.value)} {metric.unit ?? ''}
            </h3>
          </article>
        ))}
      </div>
      <ResultPages
        label={label}
        page={current}
        pages={pages}
        total={matched.length}
        previous={() => setPage(Math.max(0, current - 1))}
        next={() => setPage(Math.min(pages - 1, current + 1))}
      />
    </section>
  );
}
function WaveformSelector({
  release,
  ids,
  label,
}: {
  release: NeoReferenceRelease;
  ids: readonly string[];
  label: string;
}) {
  const plots = ids
    .map((id) => release.manifest.artifacts.find((item) => item.id === id))
    .filter((item): item is NeoArtifact => !!item);
  const [selectedId, setSelectedId] = useState(() => plots[0]?.id ?? '');
  const selected = plots.find((item) => item.id === selectedId) ?? plots[0];
  if (!selected)
    return <p className="small muted">No recorded waveform is indexed for this scope.</p>;
  return (
    <section style={{ minWidth: 0, marginTop: 20 }} aria-label={label + ' selection'}>
      <LabSelect
        label={label}
        value={selected.id}
        onValueChange={setSelectedId}
        options={plots.map((item) => ({
          value: item.id,
          label: item.source_path.replace('engineering/projects/neo-reference/', ''),
          description: item.basis,
        }))}
      />
      <div style={{ marginTop: 14 }}>
        <Waveform key={selected.id + ':' + selected.sha256} artifact={selected} />
      </div>
    </section>
  );
}

function NativeArtifact({
  artifact,
  release,
}: {
  artifact: NeoArtifact;
  release: NeoReferenceRelease;
}) {
  const loaded = useArtifact(artifact);
  const modelData = useMemo(() => (loaded ? new Uint8Array(loaded.bytes).buffer : null), [loaded]);
  const svg = useRef<NativeSvgApi>(null);
  const scene = useRef<NativeSceneApi>(null);
  const [navigation, setNavigation] = useState<SvgNavigation | null>(null);
  const [regionResult, setRegionResult] = useState<{
    index: NeoSchematicRegions | null;
    error: string;
  } | null>(null);
  const [renderError, setRenderError] = useState(false);
  const [info, setInfo] = useState<NativeMeshInfo | null>(null);
  const [reference, setReference] = useState<string | null>(null);
  const assembly = artifact.preview_kind === 'assembly';
  const image = artifact.media_type === 'image/svg+xml';
  useEffect(() => {
    if (!loaded || loaded.error || !artifact.regions_artifact_id) return;
    const controller = new AbortController();
    let active = true;
    loadNeoSchematicRegions(release, artifact, loaded.bytes, controller.signal)
      .then((index) => {
        if (active) setRegionResult({ index, error: '' });
      })
      .catch((reason) => {
        if (active)
          setRegionResult({
            index: null,
            error:
              reason instanceof Error
                ? reason.message
                : 'The indexed native schematic regions could not be verified.',
          });
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [artifact, loaded, release]);
  const onAssemblyReady = useCallback(
    (geometry: NativeMeshInfo) => {
      try {
        checkNeoAssemblyBinding(release, artifact, geometry);
        setInfo(geometry);
      } catch {
        setRenderError(true);
      }
    },
    [artifact, release],
  );
  const waitingRegions = !!artifact.regions_artifact_id && !regionResult;
  const error =
    loaded?.error ||
    regionResult?.error ||
    (renderError
      ? 'The verified native preview could not be rendered or paired with its native PCB.'
      : '');
  return (
    <>
      <div className="dv-toolbar">
        <span className="dv-tool-hint">
          <ShieldCheck size={14} />
          {loaded && !error && !waitingRegions
            ? 'Indexed bytes verified'
            : 'Checking native artifact'}
        </span>
        <div className="dv-zoom-tools">
          <button
            className="dv-icon-button"
            aria-label="Zoom out"
            disabled={!loaded || !!error || waitingRegions}
            onClick={() => (assembly ? scene.current?.zoomBy(0.8) : svg.current?.zoomBy(0.8))}
          >
            <ZoomOut size={17} />
          </button>
          <output aria-label="Preview zoom">
            {assembly ? '3D' : Math.round((navigation?.zoom ?? 1) * 100) + '%'}
          </output>
          <button
            className="dv-icon-button"
            aria-label="Zoom in"
            disabled={!loaded || !!error || waitingRegions}
            onClick={() => (assembly ? scene.current?.zoomBy(1.25) : svg.current?.zoomBy(1.25))}
          >
            <ZoomIn size={17} />
          </button>
          <button
            className="dv-fit-button"
            disabled={!loaded || !!error || waitingRegions}
            onClick={() => (assembly ? scene.current?.reset() : svg.current?.fit())}
          >
            <Maximize2 size={14} />
            Fit
          </button>
          {assembly && (
            <button
              className="dv-fit-button"
              disabled={!loaded || !!error}
              onClick={() => scene.current?.orient('top')}
            >
              Top view
            </button>
          )}
        </div>
      </div>
      {regionResult?.index && !error && (
        <div className="dv-toolbar">
          <LabSelect
            label="Schematic region"
            value={
              navigation?.regionId ??
              (navigation ? 'sheet' : (regionResult.index.default_region_id ?? 'sheet'))
            }
            onValueChange={(id) => svg.current?.focusRegion(id === 'sheet' ? null : id)}
            options={[
              { value: 'sheet', label: 'Full native sheet' },
              ...regionResult.index.regions.map((region) => ({
                value: region.id,
                label: region.title,
                description: region.references.join(', '),
              })),
            ]}
          />
        </div>
      )}
      <div
        className="dv-canvas"
        style={{ flex: '1 1 auto', minHeight: 420 }}
        data-testid="neo-native-preview"
        data-artifact-sha256={artifact.sha256}
        data-artifact-id={artifact.id}
        data-preview-kind={artifact.preview_kind}
      >
        {(!loaded || (waitingRegions && !error)) && (
          <div className="reference-native-state" role="status">
            <FileCheck2 size={30} />
            <h3>Checking the indexed native preview</h3>
            <p>Its exact bytes and SHA-256 must match the reference release before rendering.</p>
          </div>
        )}
        {error && (
          <div className="reference-native-state" role="alert">
            <LockKeyhole size={30} />
            <h3>Native preview unavailable</h3>
            <p>{error}</p>
          </div>
        )}
        {loaded && !error && !waitingRegions && image && (
          <NativeSvg
            ref={svg}
            url={loaded.url}
            alt={
              (artifact.board_id ?? 'Independent reference') +
              ' ' +
              artifact.preview_kind +
              ' engineering preview'
            }
            regions={regionResult?.index ?? null}
            zoom={navigation?.zoom ?? 1}
            pan={navigation?.pan ?? { x: 0, y: 0 }}
            regionId={navigation?.regionId}
            onNavigate={setNavigation}
            onError={() => setRenderError(true)}
          />
        )}
        {loaded &&
          modelData &&
          !error &&
          assembly &&
          artifact.media_type === 'model/gltf-binary' && (
            <NativeScene
              ref={scene}
              kind="assembly"
              data={modelData}
              url={loaded.url}
              designRevision={artifact.source_revision ?? release.manifest.revision}
              reference={reference}
              showEnvelopes={true}
              onReady={onAssemblyReady}
              onSelectReference={setReference}
            />
          )}
        {loaded && !error && !image && !assembly && (
          <div className="reference-native-state">
            <FileText size={30} />
            <h3>Indexed evidence file</h3>
            <p>
              This artifact has no graphical renderer. Inspect its evidence record or the reviewed
              native package.
            </p>
          </div>
        )}
      </div>
      <div className="reference-map-caption" style={{ flexWrap: 'wrap', overflowWrap: 'anywhere' }}>
        <FileCheck2 size={14} />
        <span>{artifact.source_path}</span>
        <span>SHA-256 {artifact.sha256.slice(0, 16)}…</span>
        {info && (
          <span>
            {info.components} component nodes · {info.triangles.toLocaleString('en')} triangles
          </span>
        )}
        {reference && <span>Selected native reference: {reference}</span>}
      </div>
    </>
  );
}

const designViews = [
  { id: 'schematic', label: 'Native schematic', icon: FileCode2 },
  { id: 'pcb', label: 'PCB layout', icon: CircuitBoard },
  { id: 'assembly', label: 'Board 3D', icon: Layers3 },
  { id: 'architecture', label: 'Architecture', icon: Network },
] as const;
function Design({ release }: { release: NeoReferenceRelease }) {
  const [boardId, setBoardId] = useState(
    () =>
      release.manifest.boards.find((board) =>
        release.manifest.artifacts.some(
          (artifact) => artifact.board_id === board.id && artifact.preview_kind === 'schematic',
        ),
      )?.id ?? release.manifest.boards[0].id,
  );
  const [view, setView] = useState('schematic');
  const [side, setSide] = useState('pcb');
  const board = release.summary.boards.find((item) => item.id === boardId)!;
  const kind = view === 'pcb' ? side : view;
  const asset =
    release.manifest.artifacts.find(
      (item) =>
        item.preview_kind === kind &&
        (view === 'architecture'
          ? !item.board_id || item.board_id === boardId
          : item.board_id === boardId),
    ) ?? null;
  return (
    <section className="design-workspace" aria-label="Design workspace">
      <div className="design-context" style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div className="draft-context">
          <FileCheck2 size={15} />
          <span>Independent reference · {release.manifest.revision}</span>
        </div>
        <div style={{ width: 300, maxWidth: '100%' }}>
          <LabSelect
            label="Reference board"
            value={boardId}
            onValueChange={setBoardId}
            options={release.manifest.boards.map((item) => ({
              value: item.id,
              label: item.label,
              description: item.purpose,
            }))}
          />
        </div>
      </div>
      <Tabs.Root className="dv-root" value={view} onValueChange={(value) => setView(String(value))}>
        <header className="dv-heading">
          <div>
            <h2>{board.label}</h2>
          </div>
          <Status value={board.status} />
        </header>
        <Tabs.List className="dv-tabs" aria-label="Design views" activateOnFocus>
          {designViews.map(({ id, label, icon: Icon }) => (
            <Tabs.Tab value={id} key={id}>
              <Icon size={17} />
              <span>{label}</span>
            </Tabs.Tab>
          ))}
        </Tabs.List>
        <p className="reference-design-source">
          {board.purpose} · {board.basis} · Native reference geometry does not establish hardware
          qualification.
        </p>
        {view === 'pcb' && (
          <div className="dv-toolbar">
            <LabSelect
              label="PCB copper side"
              value={side}
              onValueChange={setSide}
              options={[
                { value: 'pcb', label: 'Top copper' },
                { value: 'pcb_back', label: 'Bottom copper' },
              ]}
            />
          </div>
        )}
        <Tabs.Panel
          value={view}
          style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}
        >
          {asset ? (
            <NativeArtifact
              key={asset.id + ':' + asset.sha256}
              artifact={asset}
              release={release}
            />
          ) : (
            <div className="reference-native-state" data-testid="neo-preview-pending">
              <Box size={34} />
              <span className="status-badge amber">Artifact pending</span>
              <h3>This native view is not available for this board</h3>
              <p>
                The release contains no verified{' '}
                {designViews.find((item) => item.id === view)?.label.toLowerCase()} asset for{' '}
                {board.label}. Missing geometry is not replaced with a mockup.
              </p>
              <p>{board.basis}</p>
            </div>
          )}
        </Tabs.Panel>
      </Tabs.Root>
      <div className="reference-execution-summary">
        <article className="panel-card">
          <span className="reference-overline">Board outline</span>
          <strong>
            {board.dimensions_mm
              ? board.dimensions_mm.width + ' × ' + board.dimensions_mm.height + ' mm'
              : 'Pending'}
          </strong>
          <p>Dimensions of this independent native reference.</p>
        </article>
        <article className="panel-card">
          <span className="reference-overline">Parts per board / assembly quantity</span>
          <strong>
            {count(board.component_count)} / {count(board.quantity)}
          </strong>
          <p>
            {count(board.system_component_count)} documented component instances in this board
            group.
          </p>
        </article>
        <article className="panel-card">
          <span className="reference-overline">Part selection</span>
          <strong>{count(board.selected_mpn_count)} MPNs</strong>
          <p>
            {count(board.unresolved_count)} unresolved part records. Selection is not physical
            validation.
          </p>
        </article>
      </div>
      <div className="reference-panel reference-tools">
        <h3>BOM categories · {board.label}</h3>
        <div className="reference-check-list">
          {board.bom_categories.map((category) => (
            <article key={category.label}>
              <span className="status-badge blue">{category.count} per board</span>
              <div>
                <h3>{category.label}</h3>
                <p>
                  {count(category.system_count)} instances across the declared assembly quantity.
                </p>
              </div>
            </article>
          ))}
        </div>
        {board.checks.length > 0 && (
          <>
            <h3 style={{ marginTop: 20 }}>Native board evidence</h3>
            <Checks items={board.checks} />
          </>
        )}
      </div>
    </section>
  );
}

function Checks({
  items,
}: {
  items: { id: string; label: string; status: string; detail: string }[];
}) {
  return (
    <div className="reference-check-list">
      {items.map((item) => (
        <article key={item.id}>
          <Status value={item.status} />
          <div>
            <h3>{item.label}</h3>
            <p>{item.detail}</p>
          </div>
        </article>
      ))}
    </div>
  );
}
function Gates({ gates }: { gates: NeoGate[] }) {
  return (
    <section
      className="reference-panel reference-tools"
      aria-label="Engineering qualification gates"
    >
      <span className="reference-overline">Qualification gates</span>
      <h2>Evidence still required before an engineering release</h2>
      <Checks items={gates} />
    </section>
  );
}

function Requirements({ project, release }: { project: Project; release: NeoReferenceRelease }) {
  const inventory = release.summary.inventory;
  return (
    <section className="workflow-page requirements-page" aria-label="Technical brief">
      <div className="workflow-page-heading">
        <div>
          <p className="eyebrow">Requirements</p>
          <h2>Independent design basis and requirements</h2>
          <p>
            This is an independently authored engineering reference. Its native files are separate
            from the unchanged manufacturer datasheet study and do not claim to reconstruct the OEM
            product.
          </p>
        </div>
        <span className="status-badge amber">Physical qualification pending</span>
      </div>
      <section className="panel-card">
        <span className="reference-overline">Saved brief · v{project.version}</span>
        <h3>{project.title}</h3>
        <p style={{ fontSize: 12, lineHeight: 1.9, marginTop: 12, whiteSpace: 'pre-wrap' }}>
          {project.request.prompt}
        </p>
        <div className="review-digest">
          <span>Design-basis SHA-256</span>
          <code>{release.manifest.source_basis.text_sha256}</code>
        </div>
        <details>
          <summary style={{ fontSize: 12, cursor: 'pointer' }}>
            Inspect the exact independent design basis
          </summary>
          <pre
            style={{
              whiteSpace: 'pre-wrap',
              overflowWrap: 'anywhere',
              fontSize: 11,
              lineHeight: 1.8,
              marginTop: 12,
            }}
          >
            {release.manifest.source_basis.text}
          </pre>
        </details>
      </section>
      {inventory && (
        <div className="reference-execution-summary">
          <article className="panel-card">
            <span className="reference-overline">Assembly structure</span>
            <strong>{count(inventory.board_instances)} boards</strong>
            <p>{count(inventory.board_count)} distinct board designs.</p>
          </article>
          <article className="panel-card">
            <span className="reference-overline">Documented build quantities</span>
            <strong>{count(inventory.total_build_component_count)} placed references</strong>
            <p>
              {count(inventory.component_count)} references across distinct designs, weighted by
              declared board multiplicities. External logical assemblies are separate.
            </p>
          </article>
          <article className="panel-card">
            <span className="reference-overline">Remaining selections</span>
            <strong>{count(inventory.unresolved_count)} unresolved</strong>
            <p>{count(inventory.selected_mpn_count)} documented selected MPN records.</p>
          </article>
        </div>
      )}
      {!!inventory?.external_components?.length && (
        <section
          className="reference-panel reference-tools"
          aria-label="External logical assemblies"
        >
          <span className="reference-overline">Separate from placed PCB references</span>
          <h2>External logical assemblies · physical quantities unresolved</h2>
          <p>
            {count(inventory.external_logical_reference_count)} distinct external references
            represent {count(inventory.total_build_external_logical_instances)} logical instances.
            Capacitor-bank construction, windings and other external assemblies require actual part
            selection; their physical part counts are unknown.
          </p>
          <div className="reference-check-list">
            {inventory.external_components.map((part) => (
              <article key={part.board_id + ':' + part.reference}>
                <span className="status-badge amber">Quantity unknown</span>
                <div>
                  <h3>
                    {part.reference} · {part.value}
                  </h3>
                  <p>
                    {part.board_id} · {part.logical_instances} logical instance
                    {part.logical_instances === 1 ? '' : 's'} ·{' '}
                    {neoStatusLabel(part.selection_status)}
                  </p>
                  <p>{part.basis}</p>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}
      <section className="reference-panel reference-tools">
        <h2>Requirements and evidence boundaries</h2>
        <div className="reference-requirement-list">
          {release.summary.requirements.map((item) => (
            <article key={item.id}>
              <header>
                <code>{item.id}</code>
                <Status value={item.status} />
              </header>
              <h3>{item.label}</h3>
              <p>{item.detail}</p>
              <p>
                <strong>Basis:</strong> {item.basis}
              </p>
            </article>
          ))}
        </div>
      </section>
      <Gates gates={release.summary.gates} />
    </section>
  );
}

function AgentPlan({
  release,
  onExecute,
}: {
  release: NeoReferenceRelease;
  onExecute: () => void;
}) {
  return (
    <section className="workflow-page plan-page" aria-label="Engineering review">
      <div className="workflow-page-heading">
        <div>
          <p className="eyebrow">Agent plan</p>
          <h2>Recorded engineering roles and remaining work</h2>
          <p>
            Work status comes from the reference producer and indexed evidence. Native design
            checks, stage simulation, firmware software tests and physical qualification remain
            distinct.
          </p>
        </div>
        <span className="status-badge amber">Reference scope</span>
      </div>
      <div className="reference-plan-grid">
        {release.summary.agent_plan.map((item) => (
          <article className="panel-card" key={item.role}>
            <span className="reference-inspector-icon">
              <Network size={22} />
            </span>
            <header>
              <h3>{item.label}</h3>
              <Status value={item.status} />
            </header>
            <ul style={{ marginTop: 20 }}>
              {item.observations.map((value) => (
                <li key={value}>{value}</li>
              ))}
            </ul>
          </article>
        ))}
      </div>
      <div className="reference-plan-action panel-card">
        <div>
          <h3>Inspect the recorded engineering execution</h3>
          <p>
            Read actual native generation, simulation and firmware results, then verify their
            indexed output bytes.
          </p>
        </div>
        <button className="button button-primary" onClick={onExecute}>
          <ArrowRight size={16} />
          Inspect execution evidence
        </button>
      </div>
      <Gates gates={release.summary.gates} />
    </section>
  );
}

function Waveform({ artifact }: { artifact: NeoArtifact }) {
  const loaded = useArtifact(artifact);
  return (
    <article className="panel-card">
      <h3 style={{ fontSize: 14, marginBottom: 12, overflowWrap: 'anywhere' }}>
        {artifact.source_path.replace('engineering/projects/neo-reference/', '')}
      </h3>
      {loaded?.error ? (
        <p className="notice notice-error" role="alert">
          {loaded.error}
        </p>
      ) : loaded && artifact.media_type === 'image/svg+xml' ? (
        <Image
          src={loaded.url}
          width={1200}
          height={650}
          unoptimized
          alt={'Recorded simulation waveform ' + artifact.id}
          style={{ display: 'block', width: '100%', height: 'auto', minHeight: 100 }}
        />
      ) : (
        <p className="small muted" role="status">
          Checking actual waveform bytes…
        </p>
      )}
      <p
        className="small muted"
        style={{ fontSize: 10, lineHeight: 1.7, marginTop: 12, overflowWrap: 'anywhere' }}
      >
        {artifact.basis} · SHA-256 {artifact.sha256}
      </p>
    </article>
  );
}
function Execution({ project, release }: { project: Project; release: NeoReferenceRelease }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState('');
  const [progress, setProgress] = useState<NeoEvidenceProgress | null>(null);
  const lifetime = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => {
      controller.abort();
      if (lifetime.current === controller) lifetime.current = null;
    };
  }, []);
  const active = (controller: AbortController) =>
    lifetime.current === controller && !controller.signal.aborted;
  async function verify() {
    const controller = lifetime.current;
    if (busy || !controller || !active(controller)) return;
    function requireActive() {
      controller!.signal.throwIfAborted();
      if (!active(controller!))
        throw new DOMException('The Execution view was closed.', 'AbortError');
    }
    async function fresh() {
      requireActive();
      const [latest, current] = await Promise.all([
        getProject(project.id, controller!.signal),
        loadNeoReference(controller!.signal),
      ]);
      requireActive();
      await checkNeoProject(latest, current);
      requireActive();
      if (latest.version !== project.version || current.manifest_sha256 !== release.manifest_sha256)
        throw Error(
          'The saved brief version or reference release changed. Reload this reference before checking its evidence.',
        );
      return current;
    }
    setBusy(true);
    setError('');
    setResult('');
    setProgress(null);
    try {
      const current = await fresh();
      const ids = [
        ...new Set(
          current.summary.execution
            .flatMap((item) => item.artifacts)
            .concat(current.manifest.sections.evidence),
        ),
      ];
      const artifacts = ids.map((id) => current.manifest.artifacts.find((item) => item.id === id)!);
      setProgress({
        completed: 0,
        total: artifacts.length,
        bytes: 0,
        total_bytes: artifacts.reduce((sum, item) => sum + item.bytes, 0),
      });
      const checked = await verifyNeoArtifacts(artifacts, controller.signal, fetch, (value) => {
        if (active(controller)) setProgress(value);
      });
      requireActive();
      await fresh();
      requireActive();
      setResult(
        checked.count +
          ' indexed evidence artifacts verified · ' +
          checked.bytes.toLocaleString('en') +
          ' bytes matched exact SHA-256 values. This inspection did not execute a new native or physical job.',
      );
    } catch (reason) {
      if (!active(controller)) return;
      setError(reason instanceof Error ? reason.message : 'Evidence verification failed.');
    } finally {
      if (active(controller)) setBusy(false);
    }
  }
  return (
    <section
      className="workflow-page execution-page"
      aria-label="Reference execution evidence"
      style={{ overflowWrap: 'anywhere' }}
    >
      <div className="workflow-page-heading">
        <div>
          <p className="eyebrow">Execution</p>
          <h2>Recorded native and stage-level results</h2>
          <p>
            Inspect real producer outputs and their assumptions. Artifact integrity and software
            tests do not establish closed-loop hardware behavior, safety or manufacturing
            qualification.
          </p>
        </div>
        <span className="status-badge amber">Physical testing pending</span>
      </div>
      <section className="reference-execution-control panel-card">
        <div>
          <h3>Verify the indexed engineering evidence</h3>
          <p>
            Re-read the saved design basis and check the recorded reports against their exact byte
            lengths and SHA-256 identities. No new native tool or physical test is implied.
          </p>
        </div>
        <button className="button button-primary" disabled={busy} onClick={() => void verify()}>
          <Play size={16} />
          {busy ? 'Checking evidence…' : 'Verify evidence files'}
        </button>
      </section>
      {busy && progress && (
        <div
          className="notice"
          role="status"
          data-testid="neo-evidence-progress"
          style={{ flexDirection: 'column', alignItems: 'stretch' }}
        >
          <p>
            {progress.completed.toLocaleString('en')} / {progress.total.toLocaleString('en')} files
            verified · {progress.bytes.toLocaleString('en')} /{' '}
            {progress.total_bytes.toLocaleString('en')} bytes matched.{' '}
            {progress.completed === progress.total
              ? 'Confirming the current project and release…'
              : 'Up to four files are checked concurrently.'}
          </p>
          <progress
            value={progress.completed}
            max={Math.max(1, progress.total)}
            aria-label="Verified evidence files"
            style={{ width: '100%', marginTop: 8 }}
          />
        </div>
      )}
      {error && (
        <p className="notice notice-error" role="alert">
          {error}
        </p>
      )}
      {result && (
        <p className="notice notice-success" role="status" data-testid="neo-evidence-result">
          {result}
        </p>
      )}
      <section className="reference-panel reference-tools">
        <h2>Native generation and engineering checks</h2>
        <Checks items={release.summary.execution} />
        <EvidenceList
          release={release}
          ids={release.manifest.sections.evidence}
          label="Engineering evidence"
        />
      </section>
      <section className="reference-panel reference-tools">
        <header className="reference-panel-heading">
          <div>
            <span className="reference-overline">Actual recorded simulation</span>
            <h2>Stage-level simulation</h2>
          </div>
          <Status value={release.summary.simulation.status} />
        </header>
        <p className="reference-panel-intro" style={{ marginLeft: 0, marginRight: 0 }}>
          {release.summary.simulation.summary}
        </p>
        <MetricList metrics={release.summary.simulation.metrics} label="Switching metrics" />
        <WaveformSelector
          release={release}
          ids={release.summary.simulation.waveforms}
          label="Switching waveform"
        />
        <EvidenceList
          release={release}
          label="Simulation files"
          ids={release.manifest.sections.simulation.filter(
            (id) => !release.summary.simulation.waveforms.includes(id),
          )}
        />
      </section>
      <section className="reference-panel reference-tools">
        <header className="reference-panel-heading">
          <div>
            <span className="reference-overline">Firmware / test and debug</span>
            <h2>Software outputs and remaining hardware tests</h2>
          </div>
          <Status value={release.summary.firmware.status} />
        </header>
        <p className="reference-panel-intro" style={{ marginLeft: 0, marginRight: 0 }}>
          {release.summary.firmware.summary}
        </p>
        <Checks items={release.summary.firmware.checks} />
        <EvidenceList
          release={release}
          ids={release.summary.firmware.artifacts}
          label="Firmware files"
        />
      </section>
      {(['control_sil', 'grid_sil', 'lv_sil'] as const).map((kind) => {
        const sil = release.summary[kind];
        if (!sil) return null;
        return (
          <section className="reference-panel reference-tools" key={kind}>
            <header className="reference-panel-heading">
              <div>
                <span className="reference-overline">Recorded controller software-in-the-loop</span>
                <h2>
                  {kind === 'control_sil'
                    ? 'C-supervisor PV model'
                    : kind === 'grid_sil'
                      ? 'Grid algorithms · averaged plant'
                      : 'LV loops · averaged multistage plant'}
                </h2>
              </div>
              <Status value={sil.status} />
            </header>
            <p className="reference-panel-intro" style={{ marginLeft: 0, marginRight: 0 }}>
              {sil.summary}
            </p>
            <p className="small muted">
              {kind === 'control_sil'
                ? 'This supervisory PV model distinguishes an upper power permission from measured PV power. It is separate from grid PLL / PR control, DC-bus regulation and physical power-stage qualification.'
                : kind === 'grid_sil'
                  ? 'Recorded C algorithms run against an averaged RK4 LCL plant. Target ADC calibration, ISR / PWM execution and physical power-stage behavior remain unverified.'
                  : 'Recorded C low-voltage control loops run against an averaged multistage plant with RC and delay assumptions. Cold start, device switching, calibrated target execution and physical power-stage stability remain unverified.'}
            </p>
            <MetricList
              metrics={sil.metrics}
              label={
                kind === 'control_sil'
                  ? 'PV supervisor metrics'
                  : kind === 'grid_sil'
                    ? 'Grid control metrics'
                    : 'LV control metrics'
              }
            />
            <WaveformSelector
              release={release}
              ids={sil.waveforms}
              label={
                kind === 'control_sil'
                  ? 'PV supervisor waveform'
                  : kind === 'grid_sil'
                    ? 'Grid control waveform'
                    : 'LV control waveform'
              }
            />
          </section>
        );
      })}
      <Gates gates={release.summary.gates} />
    </section>
  );
}

function Deliverables({ project, release }: { project: Project; release: NeoReferenceRelease }) {
  const traces = useMemo(() => neoSolverTraceArtifacts(release), [release]);
  const [traceId, setTraceId] = useState(() => traces[0]?.id ?? '');
  const selectedTrace = traces.find((item) => item.id === traceId);
  const [reviewer, setReviewer] = useState('');
  const [consent, setConsent] = useState(false);
  const [receipt, setReceipt] = useState<NeoReferenceReceipt | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const lifetime = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => {
      controller.abort();
      if (lifetime.current === controller) lifetime.current = null;
    };
  }, []);
  function active(controller: AbortController) {
    return lifetime.current === controller && !controller.signal.aborted;
  }
  function requireActive(controller: AbortController) {
    controller.signal.throwIfAborted();
    if (!active(controller))
      throw new DOMException('The Deliverables view was closed.', 'AbortError');
  }
  async function fresh(controller: AbortController) {
    requireActive(controller);
    const [latest, current] = await Promise.all([
      getProject(project.id, controller.signal),
      loadNeoReference(controller.signal),
    ]);
    requireActive(controller);
    await checkNeoProject(latest, current);
    requireActive(controller);
    if (
      latest.version !== project.version ||
      current.manifest_sha256 !== release.manifest_sha256 ||
      current.manifest.revision !== release.manifest.revision
    )
      throw Error(
        'The saved brief or reference release changed. Reload and review its new exact content.',
      );
    return { latest, current };
  }
  async function approve() {
    const controller = lifetime.current;
    if (!consent || busy || !controller || !active(controller)) return;
    setBusy(true);
    setError('');
    try {
      const { latest, current } = await fresh(controller);
      const approved = await consentNeoReference(latest, current, reviewer, consent);
      requireActive(controller);
      setReceipt(approved);
      setNotice(
        'Named review recorded for this exact reference release in this open Deliverables view.',
      );
    } catch (reason) {
      if (!active(controller)) return;
      setReceipt(null);
      setConsent(false);
      setError(
        reason instanceof Error ? reason.message : 'The reference download review was rejected.',
      );
    } finally {
      if (active(controller)) setBusy(false);
    }
  }
  async function download(id: DeliverableRoleId) {
    const controller = lifetime.current;
    if (!receipt || busy || !controller || !active(controller)) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const { latest, current } = await fresh(controller);
      const file = await verifiedNeoRole(latest, current, receipt, id, controller.signal);
      requireActive(controller);
      const final = await fresh(controller);
      await checkNeoDownloadReceipt(final.latest, final.current, receipt);
      requireActive(controller);
      saveFile(file.filename, file.bytes, 'application/zip');
      setNotice(file.filename + ' verified and downloaded. SHA-256 ' + file.sha256);
    } catch (reason) {
      if (!active(controller)) return;
      setReceipt(null);
      setConsent(false);
      setError(
        reason instanceof Error ? reason.message : 'The native reference download was rejected.',
      );
    } finally {
      if (active(controller)) setBusy(false);
    }
  }
  async function downloadTrace() {
    const controller = lifetime.current;
    if (!receipt || busy || !selectedTrace || !controller || !active(controller)) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const { latest, current } = await fresh(controller);
      const file = await verifiedNeoArtifactDownload(
        latest,
        current,
        receipt,
        selectedTrace.id,
        controller.signal,
      );
      requireActive(controller);
      const final = await fresh(controller);
      await checkNeoDownloadReceipt(final.latest, final.current, receipt);
      requireActive(controller);
      saveFile(file.filename, file.bytes, file.media_type);
      setNotice(file.filename + ' verified and downloaded. SHA-256 ' + file.sha256);
    } catch (reason) {
      if (!active(controller)) return;
      setReceipt(null);
      setConsent(false);
      setError(
        reason instanceof Error
          ? reason.message
          : 'The indexed solver trace download was rejected.',
      );
    } finally {
      if (active(controller)) setBusy(false);
    }
  }
  return (
    <section className="workflow-page deliverables-page" aria-label="Engineering delivery">
      <div className="workflow-page-heading">
        <div>
          <p className="eyebrow">Deliverables</p>
          <h2>Five independent reference packages</h2>
          <p>
            Real native files, simulation records and software outputs are included where indexed.
            Partial reference packages retain explicit unresolved selections and qualification
            gates.
          </p>
        </div>
        <span className="status-badge amber">Manufacturing blocked</span>
      </div>
      {error && (
        <p className="notice notice-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="inline-notice reference-download-notice" role="status">
          <CheckCircle2 size={16} />
          {notice}
        </p>
      )}
      <section className="export-review panel-card" aria-label="Reference download review">
        <div>
          <div className="panel-title">
            <FileCheck2 size={20} />
            <h3>Review this exact independent reference release</h3>
          </div>
          <p id="neo-reference-review-scope">
            Named consent permits these five packages and individually indexed solver traces in this
            open Deliverables view. Leaving or reloading requires review again. It does not record
            backend export approval, engineering sign-off or physical qualification.
          </p>
          <div className="review-digest">
            <span>Reference manifest SHA-256</span>
            <code data-testid="neo-reference-candidate">{release.manifest_sha256}</code>
          </div>
          <p className="small muted" style={{ overflowWrap: 'anywhere' }}>
            {release.manifest.revision} · Design-basis SHA-256{' '}
            {release.manifest.source_basis.text_sha256}
          </p>
          {receipt && (
            <p className="inline-notice">
              <CheckCircle2 size={16} />
              Download review recorded for {receipt.reviewer}.
            </p>
          )}
        </div>
        {!receipt && (
          <div className="export-review-actions">
            <label className="field">
              <span>Download reviewer</span>
              <input
                value={reviewer}
                onChange={(event) => setReviewer(event.target.value)}
                maxLength={120}
                required
                autoComplete="name"
                aria-describedby="neo-reference-review-scope"
                disabled={busy}
              />
            </label>
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={consent}
                onChange={(event) => setConsent(event.target.checked)}
                disabled={busy}
              />
              <span>I consent to download these exact independent reference packages.</span>
            </label>
            <button
              className="button button-primary"
              disabled={!consent || reviewer.trim().length < 2 || busy}
              onClick={() => void approve()}
            >
              <FileCheck2 size={16} />
              Approve reference downloads
            </button>
          </div>
        )}
      </section>
      <div className="deliverable-list">
        {release.manifest.roles.map((role, index) => {
          const Icon = [CircuitBoard, Activity, FileCode2, Box, ShieldCheck][index];
          return (
            <article
              className="deliverable-card"
              key={role.id}
              data-deliverable-id={role.id}
              data-package-sha256={role.sha256}
              data-package-bytes={role.bytes}
            >
              <div className="deliverable-card-top">
                <span className="deliverable-icon">
                  <Icon size={23} />
                </span>
                <span className="status-badge amber">Partial reference</span>
              </div>
              <h3>{role.label}</h3>
              <p>{role.detail}</p>
              <details className="reference-package-identity">
                <summary>Package identity and native files</summary>
                <p>
                  {role.filename} · {role.bytes.toLocaleString('en')} bytes
                </p>
                <code>{role.sha256}</code>
                <ul>
                  {role.files.map((file) => (
                    <li key={file.archive_path}>{file.archive_path}</li>
                  ))}
                </ul>
              </details>
              <button
                className="button"
                disabled={!receipt || busy}
                onClick={() => void download(role.id)}
              >
                <Download size={15} />
                Download {role.label}
              </button>
            </article>
          );
        })}
      </div>
      {traces.length > 0 && (
        <section className="reference-panel reference-tools" aria-label="Additional solver traces">
          <span className="reference-overline">Exact source-bound numerical data</span>
          <h2>Additional solver traces</h2>
          <p>
            Large raw ngspice solver traces are downloaded individually. The Simulation package
            retains the plotted CSV/SVG data, original decks, logs and metrics; its indexed delivery
            notes identify these separate trace files.
          </p>
          <LabSelect
            label="Additional solver trace"
            value={traceId}
            onValueChange={setTraceId}
            disabled={busy}
            options={traces.map((trace) => ({
              value: trace.id,
              label: trace.source_path.replace(
                'engineering/projects/neo-reference/simulation/',
                '',
              ),
              description: trace.bytes.toLocaleString('en') + ' bytes · SHA-256 ' + trace.sha256,
            }))}
          />
          {selectedTrace && (
            <div className="review-digest" style={{ marginTop: 16 }}>
              <span>{selectedTrace.bytes.toLocaleString('en')} compressed bytes · SHA-256</span>
              <code>{selectedTrace.sha256}</code>
            </div>
          )}
          <button
            className="button"
            disabled={!receipt || busy || !selectedTrace}
            onClick={() => void downloadTrace()}
            data-testid="neo-solver-trace-download"
            data-artifact-id={selectedTrace?.id}
            data-artifact-sha256={selectedTrace?.sha256}
            data-artifact-bytes={selectedTrace?.bytes}
          >
            <Download size={15} />
            Download selected trace
          </button>
        </section>
      )}
      {release.manifest.private_artifacts?.length ? (
        <section className="reference-panel reference-tools">
          <h3>Private native containers</h3>
          <p className="small muted" style={{ marginTop: 10 }}>
            Container files are not staged as public preview assets. Published reproduction sources
            and supported geometry remain listed in the role packages.
          </p>
          <Checks
            items={release.manifest.private_artifacts.map((item) => ({
              id: item.id,
              label: item.source_path,
              status: item.status,
              detail: item.reason,
            }))}
          />
        </section>
      ) : null}
      <Gates gates={release.summary.gates} />
    </section>
  );
}

export function NeoReferenceProject({ project, onBack }: { project: Project; onBack: () => void }) {
  const [tab, setTab] = useState<ProjectTab>('Design');
  const [record, setRecord] = useState<{
    projectId: string;
    version: number;
    release: NeoReferenceRelease | null;
    error: string;
  } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    loadNeoReference(controller.signal)
      .then(async (release) => {
        await checkNeoProject(project, release);
        if (active)
          setRecord({ projectId: project.id, version: project.version, release, error: '' });
      })
      .catch((reason) => {
        if (active)
          setRecord({
            projectId: project.id,
            version: project.version,
            release: null,
            error:
              reason instanceof Error
                ? reason.message
                : 'The independent reference release could not be verified.',
          });
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [project]);
  const current =
    record?.projectId === project.id && record.version === project.version ? record : null;
  const release = current?.release;
  return (
    <ProjectFrame
      title={project.title}
      version={project.version}
      statusLabel="Reference · gates pending"
      statusTone="amber"
      selectedTab={tab}
      onTabChange={setTab}
      onBack={onBack}
      revisionLabel="Independent engineering basis"
      profileLabel="Native reference / not OEM source CAD"
      className="reference-project-workspace"
    >
      <div className="reference-workspace">
        {!current && (
          <div className="panel-card" role="status">
            <h2>Loading the independent engineering reference</h2>
            <p className="small muted" style={{ marginTop: 10 }}>
              Checking the release manifest, design-basis identity and indexed evidence summary.
            </p>
          </div>
        )}
        {current?.error && (
          <div className="reference-source-mismatch" role="alert">
            <LockKeyhole size={24} />
            <div>
              <h2>Reference release verification required</h2>
              <p>{current.error}</p>
            </div>
          </div>
        )}
        {release && (
          <>
            {tab === 'Design' && <Design release={release} />}{' '}
            {tab === 'Requirements' && <Requirements project={project} release={release} />}{' '}
            {tab === 'Agent plan' && (
              <AgentPlan release={release} onExecute={() => setTab('Execution')} />
            )}{' '}
            {tab === 'Execution' && <Execution project={project} release={release} />}{' '}
            {tab === 'Deliverables' && <Deliverables project={project} release={release} />}
            <footer className="reference-study-footer">
              <span>
                Independent reference revision {release.manifest.revision} · native evidence and
                partial stages remain explicit.
              </span>
              <span>
                Engineering approval: pending · Physical testing: pending · Manufacturing: blocked
              </span>
            </footer>
          </>
        )}
      </div>
    </ProjectFrame>
  );
}
