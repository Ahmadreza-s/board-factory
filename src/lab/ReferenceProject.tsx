'use client';

import { useEffect, useMemo, useState } from 'react';
import { Tabs } from '@base-ui/react/tabs';
import {
  Activity,
  ArrowDownToLine,
  ArrowRight,
  BookOpen,
  Box,
  CircleHelp,
  CircuitBoard,
  CheckCircle2,
  Cpu,
  Download,
  ExternalLink,
  FileCheck2,
  FileCode2,
  FileText,
  GitBranch,
  Layers3,
  ListChecks,
  LockKeyhole,
  Network,
  Radio,
  Play,
  ShieldCheck,
  Sun,
  Unplug,
  Zap,
} from 'lucide-react';
import analysisData from '../../engineering/projects/neo-x2-wifi.analysis.json';
import studyData from '../../engineering/projects/neo-x2-wifi.study.json';
import { canonicalJson, computeReferenceStudy, sha256Text } from '../../scripts/lab/neo-study.mjs';
import type { Project } from './contracts.generated';
import { getProject, isReadOnlyPreview, saveFile } from './api';
import { ProjectFrame, type ProjectTab } from './ProjectFrame';
import { LabSelect } from './ui/Select';
import {
  consentSourceStudyExports,
  prepareSourceStudyExports,
  verifiedSourceStudyExport,
  type SourceStudyRelease,
  type SourceStudyReceipt,
} from './source-study-exports';
import {
  referenceGraph,
  referenceItem,
  referenceRoleFiles,
  referenceSourceBinding,
  referenceStudyBinding,
  referenceValue,
  sourceUrl,
  type ReferenceAnalysis,
  type ReferenceBlock,
  type ReferenceStudy,
} from './reference-project';
import './design-viewport.css';
import './reference-project.css';

const analysis = analysisData as ReferenceAnalysis;
const study = studyData as ReferenceStudy;
const categoryLabels: Record<string, string> = {
  identity: 'Product identity',
  dc: 'PV input & MPPT',
  ac: 'Grid output',
  performance: 'Performance claims',
  protection: 'Protection claims',
  mechanical: 'Enclosure & thermal',
  environment: 'Environment claims',
  architecture: 'Architecture wording',
  interface: 'Connections & monitoring',
  commercial: 'Commercial terms',
  compliance: 'Printed certification claims',
};

function Citation({ pages }: { pages: readonly number[] }) {
  return (
    <span className="reference-citation" title={analysis.source.filename}>
      <BookOpen size={12} aria-hidden="true" />
      {pages.length === 1 ? 'p. ' : 'pp. '}
      {pages.join(', ')}
    </span>
  );
}

function BlockIcon({ id }: { id: string }) {
  const Icon =
    (
      {
        pv: Sun,
        mppt: Layers3,
        conversion: Zap,
        grid: Unplug,
        control: Cpu,
        monitoring: Radio,
        enclosure: Box,
      } as Record<string, typeof Box>
    )[id] ?? Network;
  return <Icon size={20} aria-hidden="true" />;
}

function SystemStudy({
  selected,
  onSelect,
}: {
  selected: ReferenceBlock;
  onSelect: (id: string) => void;
}) {
  const graph = useMemo(() => referenceGraph(analysis), []);
  const positions = new Map(graph.positions.map((position) => [position.block.id, position]));
  return (
    <div className="reference-system-layout">
      <section
        className="reference-panel reference-system-panel"
        aria-labelledby="reference-system-title"
      >
        <header className="reference-panel-heading">
          <div>
            <span className="reference-overline">Functional architecture</span>
            <h2 id="reference-system-title">From sunlight to grid monitoring</h2>
          </div>
          <span className="reference-system-tag">
            <GitBranch size={13} />
            System level
          </span>
        </header>
        <p className="reference-panel-intro">
          Select a block to inspect its evidence and remaining design questions. The links describe
          a candidate functional model; the datasheet does not disclose internal circuit topology.
        </p>
        <div className="reference-map-legend">
          <span>
            <i className="reference-legend-dot" />
            Documented function
          </span>
          <span>
            <i className="reference-legend-dot is-candidate" />
            Candidate internal grouping
          </span>
          <span>
            <i className="reference-legend-line" />
            Candidate relationship
          </span>
        </div>
        <div
          className="reference-map-scroll"
          tabIndex={0}
          role="region"
          aria-label="Scrollable microinverter functional system diagram"
        >
          <div className="reference-map" style={{ width: graph.width, height: graph.height }}>
            <svg
              width={graph.width}
              height={graph.height}
              aria-hidden="true"
              className="reference-map-links"
            >
              <defs>
                <marker
                  id="reference-arrow"
                  markerWidth="8"
                  markerHeight="8"
                  refX="6"
                  refY="4"
                  orient="auto"
                >
                  <path d="M 0 0 L 7 4 L 0 8" />
                </marker>
              </defs>
              {analysis.connections.map((connection) => {
                const from = positions.get(connection.from)!;
                const to = positions.get(connection.to)!;
                const start = [from.x + 190, from.y + 64];
                const end = [to.x - 3, to.y + 64];
                const bend = (start[0] + end[0]) / 2;
                return (
                  <path
                    key={connection.from + ':' + connection.to}
                    d={`M ${start[0]} ${start[1]} C ${bend} ${start[1]}, ${bend} ${end[1]}, ${end[0]} ${end[1]}`}
                    markerEnd="url(#reference-arrow)"
                  />
                );
              })}
            </svg>
            {graph.positions.map(({ block, x, y }) => (
              <button
                key={block.id}
                className={
                  'reference-block ' +
                  (block.provenance === 'candidate' ? 'is-candidate ' : '') +
                  (selected.id === block.id ? 'is-selected' : '')
                }
                style={{ left: x, top: y }}
                onClick={() => onSelect(block.id)}
                aria-pressed={selected.id === block.id}
              >
                <span className="reference-block-icon">
                  <BlockIcon id={block.id} />
                </span>
                <strong>{block.title}</strong>
                <small>
                  {block.provenance === 'source_claim'
                    ? 'Datasheet function'
                    : 'Candidate grouping'}
                </small>
                <span className="reference-block-pages">
                  {block.source_pages.map((page) => 'p. ' + page).join(' · ')}
                </span>
              </button>
            ))}
          </div>
        </div>
        <div className="reference-map-caption">
          <FileText size={14} />
          Source-backed system study · native schematic and PCB data remain unavailable
        </div>
      </section>
      <aside
        className="reference-panel reference-block-inspector"
        aria-label="Selected system block evidence"
      >
        <div className="reference-inspector-icon">
          <BlockIcon id={selected.id} />
        </div>
        <span className="reference-overline">Selected function</span>
        <h3>{selected.title}</h3>
        <span
          className={
            'reference-provenance ' + (selected.provenance === 'candidate' ? 'is-candidate' : '')
          }
        >
          {selected.provenance === 'source_claim' ? 'Documented function' : 'Engineering candidate'}
        </span>
        <p>{selected.role}</p>
        <Citation pages={selected.source_pages} />
        <dl className="reference-inspector-values">
          <div>
            <dt>Source-reported functions</dt>
            <dd>
              {selected.functional_instances === null
                ? 'Not specified'
                : selected.functional_instances}
            </dd>
          </div>
          <div>
            <dt>Physical component quantity</dt>
            <dd>Unknown</dd>
          </div>
        </dl>
        <h4>Still to establish</h4>
        <ul>
          {selected.unknown.map((unknown) => (
            <li key={unknown}>{unknown}</li>
          ))}
        </ul>
      </aside>
    </div>
  );
}

function SourceBanner() {
  const manufacturerUrl = sourceUrl(analysis.source.product_url || analysis.source.official_url);
  return (
    <section className="reference-source-banner" aria-label="Reference source">
      <span className="reference-source-icon">
        <FileCheck2 size={23} />
      </span>
      <div>
        <strong>{analysis.source.filename}</strong>
        <span>
          {analysis.source.page_count} visually reviewed pages · manufacturer ratings are source
          claims
        </span>
      </div>
      <span className="reference-source-fingerprint" title={analysis.source.sha256}>
        PDF SHA-256{' '}
        <code>
          {analysis.source.sha256.slice(0, 12)}…{analysis.source.sha256.slice(-8)}
        </code>
      </span>
      {manufacturerUrl && (
        <a href={manufacturerUrl} target="_blank" rel="noreferrer noopener">
          Manufacturer
          <ExternalLink size={13} />
        </a>
      )}
    </section>
  );
}

function StudySummary() {
  return (
    <section className="reference-overview-grid" aria-label="Reference study summary">
      <article>
        <span className="reference-stat-icon">
          <Sun size={20} />
        </span>
        <span>
          <small>Independent MPPT functions</small>
          <strong>
            4 <Citation pages={[1]} />
          </strong>
        </span>
      </article>
      <article>
        <span className="reference-stat-icon">
          <Zap size={20} />
        </span>
        <span>
          <small>AC nominal power · family</small>
          <strong>
            1600–2500 <em>W</em>
            <Citation pages={[2]} />
          </strong>
        </span>
      </article>
      <article>
        <span className="reference-stat-icon">
          <Box size={20} />
        </span>
        <span>
          <small>External enclosure · W / H / D</small>
          <strong>
            396 × 270 × 45 <em>mm</em>
            <Citation pages={[2]} />
          </strong>
        </span>
      </article>
      <article>
        <span className="reference-stat-icon is-pending">
          <CircleHelp size={20} />
        </span>
        <span>
          <small>Internal BOM / pinout</small>
          <strong className="is-pending">Awaiting source data</strong>
        </span>
      </article>
    </section>
  );
}

function VariantPanel({
  model,
  onModelChange,
}: {
  model: string;
  onModelChange: (model: string) => void;
}) {
  const variant = analysis.variants.find((item) => item.model === model);
  return (
    <section
      className="reference-variant-panel reference-panel"
      aria-labelledby="reference-variant-title"
    >
      <div className="reference-variant-heading">
        <div>
          <span className="reference-overline">Five model columns</span>
          <h2 id="reference-variant-title">Keep the exact variant in view</h2>
          <p>
            Ratings are transcribed from the source datasheet. Select a model to inspect its own
            values.
          </p>
        </div>
        <LabSelect
          label="Datasheet model"
          value={model}
          onValueChange={onModelChange}
          options={[
            {
              value: 'overview',
              label: 'Family overview',
              description: 'All five source model columns',
            },
            ...analysis.variants.map((item) => ({
              value: item.model,
              label: item.model,
              description: item.ac_nominal_power_w + ' W nominal AC output · p. 2',
            })),
          ]}
        />
      </div>
      {variant ? (
        <div className="reference-variant-values" aria-live="polite">
          <div>
            <small>Nominal AC output</small>
            <strong>{variant.ac_nominal_power_w} W</strong>
          </div>
          <div>
            <small>Maximum apparent power</small>
            <strong>{variant.max_apparent_power_va} VA</strong>
          </div>
          <div>
            <small>Recommended PV module label</small>
            <strong>{variant.recommended_pv_module_power_label}</strong>
          </div>
          <div>
            <small>Maximum output current</small>
            <strong>{variant.maximum_output_current_a} A</strong>
          </div>
          <div className="reference-current-row">
            <small>Nominal AC current by voltage</small>
            <strong>
              {Object.entries(variant.nominal_ac_current_a).map(([voltage, current]) => (
                <span key={voltage}>
                  {voltage}: <b>{current} A</b>
                </span>
              ))}
            </strong>
            <Citation pages={[variant.page]} />
          </div>
        </div>
      ) : (
        <div className="reference-variant-cards">
          {analysis.variants.map((item) => (
            <button key={item.model} onClick={() => onModelChange(item.model)}>
              <small>{item.model}</small>
              <strong>
                {item.ac_nominal_power_w}
                <span>W</span>
              </strong>
              <span>
                Inspect ratings
                <ArrowRight size={13} />
              </span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

function InterfaceStudy() {
  return (
    <section
      className="reference-interface-grid"
      aria-label="Known interfaces and missing terminal assignments"
    >
      {analysis.interfaces.map((item) => (
        <article className="reference-panel" key={item.id}>
          <header>
            <span className="reference-inspector-icon">
              <Unplug size={20} />
            </span>
            <h2>{item.name}</h2>
          </header>
          <dl>
            {item.known.map((fact) => (
              <div key={fact.label}>
                <dt>{fact.label}</dt>
                <dd>
                  {referenceValue(fact.value)} <Citation pages={[fact.page]} />
                </dd>
              </div>
            ))}
          </dl>
          <div className="reference-pinout-status">
            <LockKeyhole size={14} />
            Pin assignments not provided
          </div>
          <h3>Information still required</h3>
          <ul>
            {item.unknown.map((value) => (
              <li key={value}>{value}</li>
            ))}
          </ul>
        </article>
      ))}
    </section>
  );
}

const designViews = [
  { id: 'architecture', label: 'Functional architecture', icon: Network },
  { id: 'interfaces', label: 'Interface analysis', icon: Unplug },
  { id: 'schematic', label: 'Native schematic', icon: FileCode2 },
  { id: 'pcb', label: 'PCB', icon: CircuitBoard },
  { id: 'assembly', label: 'Board 3D', icon: Layers3 },
] as const;

function ReferenceDesign({ onPlan }: { onPlan: () => void }) {
  const [view, setView] = useState('architecture');
  const [selectedId, setSelectedId] = useState(analysis.blocks[0].id);
  const selected = analysis.blocks.find((item) => item.id === selectedId) ?? analysis.blocks[0];
  return (
    <section className="design-workspace reference-design-workspace" aria-label="Design workspace">
      <div className="design-context">
        <span className="draft-context">
          <FileCheck2 size={15} />
          Source-backed microinverter study <span className="context-separator" />{' '}
          {analysis.source.page_count} reviewed pages
        </span>
        <span className="status-badge amber">Native design pending</span>
      </div>
      <Tabs.Root
        className="reference-design-viewport"
        value={view}
        onValueChange={(value) => setView(String(value))}
      >
        <header className="dv-heading">
          <div>
            <span className="dv-eyebrow">Design workspace</span>
            <h2>NEO X2-WiFi · system and circuit boundaries</h2>
          </div>
          <span className="reference-system-tag">
            <GitBranch size={13} />
            Source study
          </span>
        </header>
        <Tabs.List className="dv-tabs" aria-label="Design views" activateOnFocus>
          {designViews.map(({ id, label, icon: Icon }) => (
            <Tabs.Tab key={id} value={id}>
              <Icon size={17} />
              <span>{label}</span>
            </Tabs.Tab>
          ))}
        </Tabs.List>
        <p className="reference-design-source">
          PDF SHA-256 {analysis.source.sha256.slice(0, 16)}… · functional relationships are
          candidate models; terminal pinout and internal topology remain unknown.
        </p>
        <Tabs.Panel value="architecture" className="reference-design-content">
          <SystemStudy selected={selected} onSelect={setSelectedId} />
        </Tabs.Panel>
        <Tabs.Panel value="interfaces" className="reference-design-content">
          <div className="reference-view-intro">
            <h3>Source-defined circuit interfaces</h3>
            <p>
              Documented external electrical limits and unresolved connections. These records do not
              establish a pin-level schematic.
            </p>
          </div>
          <InterfaceStudy />
        </Tabs.Panel>
        {designViews
          .filter((item) => ['schematic', 'pcb', 'assembly'].includes(item.id))
          .map(({ id, label, icon: Icon }) => (
            <Tabs.Panel key={id} value={id} className="reference-design-content">
              <section className="reference-native-state" data-testid={'reference-native-' + id}>
                <span className="reference-native-icon">
                  <Icon size={36} />
                </span>
                <span className="status-badge amber">Native source required</span>
                <h3>{label} is pending source CAD</h3>
                <p>
                  {id === 'schematic'
                    ? 'The datasheet supplies product ratings and external interface names. It does not supply circuit connectivity, device models, component values or terminal assignments.'
                    : id === 'pcb'
                      ? 'The 396 × 270 × 45 mm dimensions describe the external enclosure. Board count, PCB outlines, stackup, placement, routing and manufacturing data are not provided.'
                      : 'No native board assembly or verified internal component geometry is available. Enclosure dimensions cannot establish internal PCB geometry or part heights.'}
                </p>
                <ul>
                  <li>Native schematic / PCB: not available</li>
                  <li>Internal BOM and pinout: not provided</li>
                  <li>Engineering approval and physical validation: pending</li>
                </ul>
                <button className="button" onClick={onPlan}>
                  Review missing engineering inputs
                  <ArrowRight size={15} />
                </button>
              </section>
            </Tabs.Panel>
          ))}
      </Tabs.Root>
    </section>
  );
}

function Requirements({
  project,
  model,
  onModelChange,
}: {
  project: Project;
  model: string;
  onModelChange: (model: string) => void;
}) {
  const [query, setQuery] = useState('');
  const categories = [...new Set(analysis.facts.map((fact) => fact.category))];
  const filtered = analysis.facts.filter((fact) =>
    (fact.label + ' ' + fact.value + ' ' + fact.notes).toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <section className="workflow-page requirements-page" aria-label="Technical brief">
      <div className="workflow-page-heading">
        <div>
          <p className="eyebrow">Requirements</p>
          <h2>Source requirements and product limits</h2>
          <p>
            Review the saved brief, exact model column and cited manufacturer claims before planning
            the next engineering work.
          </p>
        </div>
        <span className="status-badge blue">Source matched</span>
      </div>
      <SourceBanner />
      <StudySummary />
      <section className="reference-panel reference-saved-brief">
        <span className="reference-overline">Saved project brief · v{project.version}</span>
        <h3>Study scope</h3>
        <p>{project.request.prompt}</p>
      </section>
      <VariantPanel model={model} onModelChange={onModelChange} />
      <section
        className="reference-panel reference-evidence"
        aria-labelledby="reference-evidence-title"
      >
        <header className="reference-panel-heading">
          <div>
            <span className="reference-overline">Traceable findings</span>
            <h2 id="reference-evidence-title">
              {analysis.facts.length} source claims, with page references
            </h2>
          </div>
          <label className="reference-search">
            <span>Filter source findings</span>
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search voltage, protection, topology…"
            />
          </label>
        </header>
        {categories.map((category) => {
          const rows = filtered.filter((fact) => fact.category === category);
          return rows.length ? (
            <div className="reference-fact-group" key={category}>
              <h3>{categoryLabels[category] ?? category}</h3>
              <dl>
                {rows.map((fact) => (
                  <div key={fact.id}>
                    <dt>{fact.label}</dt>
                    <dd>
                      <strong>{referenceValue(fact.value, fact.unit)}</strong>
                      <Citation pages={[fact.page]} />
                      {fact.notes && <p>{fact.notes}</p>}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          ) : null;
        })}
        {filtered.length === 0 && (
          <p className="reference-empty">No source findings match this search.</p>
        )}
      </section>
      <section className="reference-panel reference-traceability">
        <span className="reference-overline">Engineering acceptance criteria</span>
        <h2>Requirements to evidence</h2>
        <div className="reference-requirement-list">
          {study.requirements.map((item) => (
            <article key={item.id}>
              <header>
                <code>{item.id}</code>
                <span className="status-badge amber">{item.status.replaceAll('_', ' ')}</span>
              </header>
              <h3>{item.title}</h3>
              <p>{item.decision}</p>
              <dl>
                <div>
                  <dt>Verification method</dt>
                  <dd>{item.verification_method}</dd>
                </div>
                <div>
                  <dt>Evidence outputs</dt>
                  <dd>{item.evidence_outputs.join(' · ')}</dd>
                </div>
                <div>
                  <dt>Missing inputs</dt>
                  <dd>{item.gap_ids.join(' · ') || 'None for this document check'}</dd>
                </div>
              </dl>
            </article>
          ))}
        </div>
      </section>
    </section>
  );
}

function AgentPlan({ onExecute }: { onExecute: () => void }) {
  return (
    <section className="workflow-page plan-page" aria-label="Engineering review">
      <div className="workflow-page-heading">
        <div>
          <p className="eyebrow">Agent plan</p>
          <h2>Advance the source study with explicit gates</h2>
          <p>
            A deterministic source-study plan assigns evidence gathering, engineering analysis and
            verification. Native generation remains blocked by missing circuit data.
          </p>
        </div>
        <span className="status-badge amber">Inputs required for native design</span>
      </div>
      <div className="reference-plan-grid">
        {study.plan.map((item) => (
          <article className="panel-card" key={item.role}>
            <span className="reference-inspector-icon">
              <Network size={22} />
            </span>
            <header>
              <h3>{item.role}</h3>
              <span className="status-badge blue">{item.status.replaceAll('_', ' ')}</span>
            </header>
            <h4>Planned work</h4>
            <ol>
              {item.tasks.map((task) => (
                <li key={task}>{task}</li>
              ))}
            </ol>
            <h4>Required engineering inputs</h4>
            <ul>
              {item.required_inputs.map((input) => (
                <li key={input}>{input}</li>
              ))}
            </ul>
          </article>
        ))}
      </div>
      <section className="reference-panel reference-tools">
        <span className="reference-overline">Component information register</span>
        <h2>Turn missing parts data into engineering tasks</h2>
        <div className="reference-requirement-list">
          {study.part_information_gaps.map((gap) => (
            <article key={gap.id}>
              <header>
                <code>{gap.id}</code>
                <span className="status-badge amber">Source required</span>
              </header>
              <h3>{gap.title}</h3>
              <dl>
                <div>
                  <dt>Physical component quantity</dt>
                  <dd>Unknown</dd>
                </div>
                <div>
                  <dt>Selected manufacturer part</dt>
                  <dd>Not supplied</dd>
                </div>
              </dl>
              <ul className="reference-gap-inputs">
                {gap.needed.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </section>
      <div className="reference-plan-action panel-card">
        <div>
          <h3>Run the analysis that the source can support</h3>
          <p>
            Recompute the numerical study and compare it with the reviewed results. This executes
            source analysis, not a native CAD, SPICE or hardware job.
          </p>
        </div>
        <button className="button button-primary" onClick={onExecute}>
          <Play size={16} />
          Open source analysis
        </button>
      </div>
      <div className="reference-question-layout">
        <section className="reference-panel">
          <header className="reference-panel-heading">
            <div>
              <span className="reference-overline">Next engineering decisions</span>
              <h2>Resolve the project boundary</h2>
            </div>
            <CircleHelp size={23} />
          </header>
          <ol className="reference-question-list">
            {analysis.questions.map((value, index) => {
              const item = referenceItem(value);
              return (
                <li key={item.title}>
                  <span>{String(index + 1).padStart(2, '0')}</span>
                  <div>
                    <h3>{item.title}</h3>
                    {item.detail && <p>{item.detail}</p>}
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
        <aside className="reference-panel reference-decision-panel">
          <span className="reference-inspector-icon">
            <ShieldCheck size={21} />
          </span>
          <h2>Study decisions</h2>
          <ul>
            {analysis.decisions.map((value) => (
              <li key={referenceItem(value).title}>{referenceItem(value).title}</li>
            ))}
          </ul>
          <div className="reference-source-conflict">
            <strong>Source discrepancy retained</strong>
            {analysis.external_sources.map((source) => (
              <p key={source.id}>{source.finding}</p>
            ))}
          </div>
        </aside>
      </div>
    </section>
  );
}

function Execution({ project }: { project: Project }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{
    projectId: string;
    version: number;
    digest: string;
    completedAt: string;
    count: number;
  } | null>(null);
  const [model, setModel] = useState('NEO 2000M-X2');
  const [method, setMethod] = useState('all');
  const [page, setPage] = useState(0);
  const visible = study.calculations.filter(
    (item) =>
      (model === 'all' || item.model === model) && (method === 'all' || item.tool_id === method),
  );
  const pageSize = 25;
  const pageCount = Math.max(1, Math.ceil(visible.length / pageSize));
  const currentPage = Math.min(page, pageCount - 1);
  const rows = visible.slice(currentPage * pageSize, (currentPage + 1) * pageSize);
  const current =
    result?.projectId === project.id && result.version === project.version ? result : null;
  async function run() {
    setBusy(true);
    setError('');
    try {
      const latest = await getProject(project.id);
      const binding = referenceSourceBinding(latest, analysis);
      if (!binding.matches || latest.version !== project.version)
        throw new Error(
          'The saved source or brief version changed. Reload this project before running its study.',
        );
      const computed = (await computeReferenceStudy(analysis)) as ReferenceStudy;
      if (
        !referenceStudyBinding(analysis, computed) ||
        canonicalJson(computed) !== canonicalJson(study)
      )
        throw new Error(
          'Recomputed analysis differs from the reviewed numerical study. Download and engineering gates remain pending.',
        );
      const digest = await sha256Text(canonicalJson(computed));
      setResult({
        projectId: project.id,
        version: project.version,
        digest,
        completedAt: new Date().toISOString(),
        count: computed.calculations.length,
      });
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : 'Source analysis could not be completed.',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="workflow-page execution-page" aria-label="Source analysis execution">
      <div className="workflow-page-heading">
        <div>
          <p className="eyebrow">Execution</p>
          <h2>Reproducible source analysis</h2>
          <p>
            Review the methods, rerun the deterministic calculations and inspect the exact results.
            Conditional scenarios do not establish the product operating envelope.
          </p>
        </div>
        <span className="status-badge blue">{study.method_version}</span>
      </div>
      <section className="reference-execution-control panel-card">
        <div>
          <span className="reference-inspector-icon">
            <Activity size={22} />
          </span>
          <h3>Run source analysis</h3>
          <p>
            {study.calculations.length} calculations across {study.variant_summaries.length} models.
            The saved document identity is rechecked before execution; results must match the
            reviewed study byte for byte after canonical serialization.
          </p>
          <code>node scripts/lab/analyze-neo.mjs --check</code>
        </div>
        <button className="button button-primary" disabled={busy} onClick={() => void run()}>
          <Play size={16} />
          {busy ? 'Running source analysis…' : 'Run source analysis'}
        </button>
      </section>
      {error && (
        <div className="notice notice-error" role="alert">
          {error}
        </div>
      )}
      {current && (
        <section
          className="notice notice-success reference-analysis-result"
          data-testid="reference-analysis-result"
          role="status"
        >
          <CheckCircle2 size={20} />
          <div>
            <strong>{current.count} calculations reproduced · reviewed study matched</strong>
            <p>
              Completed {current.completedAt} in this browser session. No native run was created.
            </p>
            <code>Study SHA-256 {current.digest}</code>
          </div>
        </section>
      )}
      <div className="reference-execution-summary">
        <article className="panel-card">
          <span className="reference-overline">Document checks</span>
          <strong>{study.checks.filter((check) => check.status === 'passed').length} passed</strong>
          <p>Source identity and defined arithmetic checks only.</p>
        </article>
        <article className="panel-card">
          <span className="reference-overline">Open verification gates</span>
          <strong>{study.checks.filter((check) => check.status === 'open').length} open</strong>
          <p>Native design, operating-envelope and physical evidence remain pending.</p>
        </article>
        <article className="panel-card">
          <span className="reference-overline">Native engine jobs</span>
          <strong>{project.runs.length}</strong>
          <p>CAD / SPICE / firmware generation unavailable for this source study.</p>
        </article>
      </div>
      <section className="reference-panel reference-tools">
        <span className="reference-overline">Methods and assumptions</span>
        <h2>Source-analysis tools</h2>
        <div className="reference-tool-grid">
          {study.tools.map((tool) => (
            <article key={tool.id}>
              <h3>{tool.title}</h3>
              <code>{tool.formula}</code>
              <p>{referenceValue(tool.limitations)}</p>
              <small>Source facts: {tool.source_fact_ids.join(' · ')}</small>
            </article>
          ))}
        </div>
        <details>
          <summary>Review all {study.assumptions.length} assumptions</summary>
          <dl className="reference-assumption-list">
            {study.assumptions.map((item) => (
              <div key={item.id}>
                <dt>{item.label}</dt>
                <dd>
                  <strong>{referenceValue(item.value, item.unit)}</strong>
                  <span>{item.provenance.replaceAll('_', ' ')}</span>
                  <p>{referenceValue(item.limitations)}</p>
                </dd>
              </div>
            ))}
          </dl>
        </details>
      </section>
      <section className="reference-panel reference-calculations">
        <header className="reference-panel-heading">
          <div>
            <span className="reference-overline">Numerical results · page 2</span>
            <h2>Inspect every calculation</h2>
          </div>
          <div className="reference-result-filters">
            <LabSelect
              label="Calculation model"
              value={model}
              onValueChange={(value) => {
                setModel(value);
                setPage(0);
              }}
              options={[
                { value: 'all', label: 'All five models' },
                ...analysis.variants.map((item) => ({ value: item.model, label: item.model })),
              ]}
            />
            <LabSelect
              label="Analysis method"
              value={method}
              onValueChange={(value) => {
                setMethod(value);
                setPage(0);
              }}
              options={[
                { value: 'all', label: 'All analysis methods' },
                ...study.tools.map((tool) => ({ value: tool.id, label: tool.title })),
              ]}
            />
          </div>
        </header>
        <div
          className="reference-table-scroll"
          tabIndex={0}
          role="region"
          aria-label="Source calculation results"
        >
          <table>
            <caption>
              Derived arithmetic and conditional scenarios; not measured device performance.
            </caption>
            <thead>
              <tr>
                <th scope="col">Model / method</th>
                <th scope="col">Calculated result</th>
                <th scope="col">Scope and limitations</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((item) => (
                <tr key={item.id}>
                  <th scope="row">
                    <strong>{item.model}</strong>
                    <span>
                      {study.tools.find((tool) => tool.id === item.tool_id)?.title ?? item.tool_id}
                    </span>
                  </th>
                  <td>
                    <strong>
                      {Number(item.result.toFixed(6)).toLocaleString('en', {
                        maximumFractionDigits: 6,
                      })}{' '}
                      {item.unit}
                    </strong>
                    <span
                      className={
                        'status-badge ' + (item.status === 'consistent' ? 'green' : 'amber')
                      }
                    >
                      {item.status}
                    </span>
                  </td>
                  <td>
                    <p>{item.notes}</p>
                    <details>
                      <summary>Calculation inputs and citation</summary>
                      <pre>{JSON.stringify(item.inputs, null, 2)}</pre>
                      <Citation pages={item.source_pages} />
                    </details>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <div className="reference-result-pagination" aria-label="Calculation result pages">
        <p aria-live="polite">
          Showing {currentPage * pageSize + 1}–
          {Math.min((currentPage + 1) * pageSize, visible.length)} of {visible.length} matching
          results. All {study.calculations.length} are included in the Simulation ZIP.
        </p>
        <div>
          <button
            className="button"
            disabled={currentPage === 0}
            onClick={() => setPage(currentPage - 1)}
          >
            Previous results
          </button>
          <span>
            Page {currentPage + 1} of {pageCount}
          </span>
          <button
            className="button"
            disabled={currentPage === pageCount - 1}
            onClick={() => setPage(currentPage + 1)}
          >
            Next results
          </button>
        </div>
      </div>
      <section className="reference-panel reference-tools">
        <span className="reference-overline">Evidence checks</span>
        <h2>Analysis checks and open gates</h2>
        <div className="reference-check-list">
          {study.checks.map((check) => (
            <article key={check.id}>
              <span className={'status-badge ' + (check.status === 'passed' ? 'green' : 'amber')}>
                {check.status === 'passed' ? 'Analysis passed' : 'Evidence required'}
              </span>
              <div>
                <h3>{check.title}</h3>
                <p>{check.detail}</p>
              </div>
            </article>
          ))}
        </div>
      </section>
    </section>
  );
}

function ReferenceDeliverables({ project }: { project: Project }) {
  const [record, setRecord] = useState<{
    projectId: string;
    version: number;
    release: SourceStudyRelease | null;
    error: string;
  } | null>(null);
  const [reviewer, setReviewer] = useState('');
  const [consent, setConsent] = useState<{ candidate: string; checked: boolean } | null>(null);
  const [approved, setApproved] = useState<{
    candidate: string;
    receipt: SourceStudyReceipt;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let active = true;
    prepareSourceStudyExports({
      project,
      analysis,
      study,
      roles: referenceRoleFiles(project, analysis, study),
    })
      .then((release) => {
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
                : 'The analysis package could not be prepared.',
          });
      });
    return () => {
      active = false;
    };
  }, [project]);
  const current =
    record?.projectId === project.id && record.version === project.version ? record : null;
  const release = current?.release ?? null;
  const receipt = approved?.candidate === release?.candidate_sha256 ? approved?.receipt : null;
  const checked = consent?.candidate === release?.candidate_sha256 && !!consent?.checked;
  async function approve() {
    if (!release || !checked || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const latest = await getProject(project.id);
      const fresh = await prepareSourceStudyExports({
        project: latest,
        analysis,
        study,
        roles: referenceRoleFiles(latest, analysis, study),
      });
      if (fresh.candidate_sha256 !== release.candidate_sha256)
        throw new Error(
          'The saved brief or package changed. Reload and review its new exact content.',
        );
      const receipt = await consentSourceStudyExports(release, reviewer, checked);
      setApproved({ candidate: release.candidate_sha256, receipt });
      setNotice(
        'Named consent recorded for these exact analysis packages in this open Deliverables view.',
      );
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : 'Analysis download consent was rejected.',
      );
    } finally {
      setBusy(false);
    }
  }
  async function download(id: SourceStudyRelease['roles'][number]['id']) {
    if (!release || !receipt || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const latest = await getProject(project.id);
      const file = await verifiedSourceStudyExport(release, receipt, id, {
        project: latest,
        analysis,
        study,
      });
      saveFile(file.filename, file.bytes, 'application/zip');
      setNotice(file.filename + ' verified and downloaded. SHA-256 ' + file.sha256);
    } catch (reason) {
      setApproved(null);
      setConsent(null);
      setError(reason instanceof Error ? reason.message : 'The analysis download was rejected.');
    } finally {
      setBusy(false);
    }
  }
  const roles = release?.roles ?? referenceRoleFiles(project, analysis, study);
  return (
    <section className="workflow-page deliverables-page" aria-label="Engineering delivery">
      <div className="workflow-page-heading">
        <div>
          <p className="eyebrow">Deliverables</p>
          <h2>Five source-study packages</h2>
          <p>
            Download the analysis each role can support: Markdown, JSON and CSV documents in real
            verified ZIPs. Native manufacturing artifacts remain pending.
          </p>
        </div>
        <span className="status-badge amber">Analysis only · native pending</span>
      </div>
      <SourceBanner />
      {(error || current?.error) && (
        <div className="notice notice-error" role="alert">
          {error || current?.error}
        </div>
      )}
      {notice && (
        <p className="inline-notice reference-download-notice" role="status">
          <CheckCircle2 size={16} />
          {notice}
        </p>
      )}
      {!current && (
        <p className="small muted" role="status">
          Preparing source-bound analysis packages…
        </p>
      )}
      {release && (
        <section
          className="export-review panel-card reference-download-review"
          aria-label="Analysis download review"
        >
          <div>
            <div className="panel-title">
              <FileCheck2 size={20} />
              <h3>Review these exact analysis packages</h3>
            </div>
            <p id="reference-review-scope">
              This named consent permits downloads in this open{' '}
              {isReadOnlyPreview ? 'protected ' : ''}Deliverables view. Leaving or reloading
              requires a new review. It does not approve native generation, manufacturing,
              engineering sign-off or physical qualification.
            </p>
            <div className="review-digest">
              <span>Analysis candidate SHA-256</span>
              <code data-testid="source-study-candidate">{release.candidate_sha256}</code>
            </div>
            <p className="small muted">
              All five archives have source and project identities, per-member SHA-256 manifests and
              independent package hashes.
            </p>
            {receipt && (
              <p className="inline-notice">
                <CheckCircle2 size={16} />
                Analysis download consent recorded for {reviewer.trim()}.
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
                  aria-describedby="reference-review-scope"
                  disabled={busy}
                />
              </label>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(event) =>
                    setConsent({
                      candidate: release.candidate_sha256,
                      checked: event.target.checked,
                    })
                  }
                  disabled={busy}
                />
                <span>I consent to download these exact source-study analysis packages.</span>
              </label>
              <button
                className="button button-primary"
                disabled={!checked || reviewer.trim().length < 2 || busy}
                onClick={() => void approve()}
              >
                <FileCheck2 size={16} />
                Approve analysis downloads
              </button>
            </div>
          )}
        </section>
      )}
      <div className="deliverable-list">
        {roles.map((role, index) => {
          const native = referenceItem(analysis.missing_deliverables[index]);
          const prepared = release?.roles.find((item) => item.id === role.id);
          const icons = [CircuitBoard, Activity, FileCode2, ListChecks, ShieldCheck];
          const Icon = icons[index];
          return (
            <article
              className="deliverable-card"
              key={role.id}
              data-deliverable-id={role.id}
              data-study-role={role.id}
              data-package-sha256={prepared?.sha256}
              data-package-bytes={prepared?.bytes}
            >
              <div className="deliverable-card-top">
                <span className="deliverable-icon">
                  <Icon size={23} />
                </span>
                <span className="status-badge amber">
                  {receipt ? 'Analysis ready · native pending' : 'Download consent required'}
                </span>
              </div>
              <h3>{role.label}</h3>
              <p>{role.detail}</p>
              <p className="deliverable-detail">
                <strong>Native output pending.</strong> {native.detail}
              </p>
              {prepared && (
                <details className="reference-package-identity">
                  <summary>Package identity and files</summary>
                  <p>
                    {prepared.filename} · {prepared.bytes.toLocaleString('en')} bytes
                  </p>
                  <code>{prepared.sha256}</code>
                  <ul>
                    {prepared.manifest.files.map((file) => (
                      <li key={file.path}>{file.path}</li>
                    ))}
                  </ul>
                </details>
              )}
              <button
                className="button"
                disabled={!prepared || !receipt || busy}
                onClick={() => void download(role.id)}
              >
                <Download size={15} />
                Download {role.label}
              </button>
            </article>
          );
        })}
      </div>
      <div className="reference-delivery-limit panel-card">
        <LockKeyhole size={20} />
        <div>
          <h3>Engineering release remains pending</h3>
          <p>
            No PCB fabrication files, native schematic, internal component BOM, device simulation or
            physical test results are included. Unknown quantities remain unknown. Source-study
            download consent never changes the canonical project assessment or export approval.
          </p>
        </div>
      </div>
    </section>
  );
}

export function ReferenceProject({ project, onBack }: { project: Project; onBack: () => void }) {
  const [tab, setTab] = useState<ProjectTab>('Design');
  const [model, setModel] = useState('overview');
  const binding = referenceSourceBinding(project, analysis);
  const studyMatches = referenceStudyBinding(analysis, study);
  return (
    <ProjectFrame
      title={project.title}
      version={project.version}
      statusLabel="Source study · native pending"
      statusTone="amber"
      selectedTab={tab}
      onTabChange={setTab}
      onBack={onBack}
      revisionLabel="Reviewed source document"
      profileLabel="Grid-connected microinverter reference"
      className="reference-project-workspace"
    >
      <div className="reference-workspace">
        {!binding.matches || !studyMatches ? (
          <div className="reference-source-mismatch" role="alert">
            <LockKeyhole size={22} />
            <div>
              <h2>Review the source binding</h2>
              <p>
                {!binding.matches
                  ? binding.reason
                  : 'The numerical study does not match the reviewed source.'}
              </p>
            </div>
          </div>
        ) : (
          <>
            {tab === 'Design' && <ReferenceDesign onPlan={() => setTab('Agent plan')} />}
            {tab === 'Requirements' && (
              <Requirements project={project} model={model} onModelChange={setModel} />
            )}
            {tab === 'Agent plan' && <AgentPlan onExecute={() => setTab('Execution')} />}
            {tab === 'Execution' && <Execution project={project} />}
            {tab === 'Deliverables' && <ReferenceDeliverables project={project} />}
            <footer className="reference-study-footer">
              <div>
                <ArrowDownToLine size={17} />
                <span>
                  Source-backed analysis · PDF page references and package fingerprints retained.
                </span>
              </div>
              <span>
                Native CAD / BOM: pending · Physical validation: not performed · Engineering
                approval: pending
              </span>
            </footer>
          </>
        )}
      </div>
    </ProjectFrame>
  );
}
