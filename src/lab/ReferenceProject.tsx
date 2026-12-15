'use client';

import { useMemo, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Box,
  CircleHelp,
  Cpu,
  ExternalLink,
  FileCheck2,
  FileJson2,
  FileText,
  GitBranch,
  Layers3,
  ListChecks,
  LockKeyhole,
  Network,
  Radio,
  ShieldCheck,
  Sun,
  Unplug,
  Zap,
} from 'lucide-react';
import analysisData from '../../engineering/projects/neo-x2-wifi.analysis.json';
import type { Project } from './contracts.generated';
import { saveFile } from './api';
import { LabSelect } from './ui/Select';
import {
  referenceGraph,
  referenceItem,
  referenceMarkdown,
  referenceReport,
  referenceSourceBinding,
  referenceValue,
  sourceUrl,
  type ReferenceAnalysis,
  type ReferenceBlock,
} from './reference-project';
import './reference-project.css';

const analysis = analysisData as ReferenceAnalysis;
const sections = [
  'System study',
  'Source evidence',
  'Interfaces',
  'Engineering questions',
] as const;
type Section = (typeof sections)[number];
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

export function ReferenceProject({ project, onBack }: { project: Project; onBack: () => void }) {
  const [section, setSection] = useState<Section>('System study');
  const [selectedBlock, setSelectedBlock] = useState(analysis.blocks[0].id);
  const [model, setModel] = useState('overview');
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const binding = referenceSourceBinding(project, analysis);
  const variant = analysis.variants.find((item) => item.model === model);
  const selected =
    analysis.blocks.find((block) => block.id === selectedBlock) ?? analysis.blocks[0];
  const categories = [...new Set(analysis.facts.map((fact) => fact.category))];
  const filtered = analysis.facts.filter((fact) =>
    (fact.label + ' ' + fact.value + ' ' + fact.notes).toLowerCase().includes(query.toLowerCase()),
  );
  const manufacturerUrl = sourceUrl(analysis.source.product_url || analysis.source.official_url);
  function download(format: 'json' | 'markdown') {
    try {
      const name = 'neo-x2-wifi-analysis-' + project.id;
      if (format === 'json')
        saveFile(
          name + '.json',
          JSON.stringify(referenceReport(project, analysis), null, 2) + '\n',
          'application/json',
        );
      else
        saveFile(name + '.md', referenceMarkdown(project, analysis), 'text/markdown;charset=utf-8');
      setError('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The analysis could not be exported.');
    }
  }
  return (
    <div className="reference-workspace">
      <header className="reference-project-header">
        <div>
          <button className="reference-back" onClick={onBack}>
            <ArrowLeft size={15} />
            Project library
          </button>
          <div className="reference-project-eyebrow">
            <span>Document reference</span>
            <span>Brief v{project.version}</span>
          </div>
          <h1>{project.title}</h1>
          <p>{analysis.classification}</p>
        </div>
        <div className="reference-export-actions">
          <button
            className="button"
            onClick={() => download('markdown')}
            disabled={!binding.matches}
          >
            <FileText size={15} />
            Analysis Markdown
          </button>
          <button
            className="button button-primary"
            onClick={() => download('json')}
            disabled={!binding.matches}
          >
            <FileJson2 size={15} />
            Analysis JSON
          </button>
        </div>
      </header>
      {error && (
        <div className="reference-error" role="alert">
          {error}
        </div>
      )}
      {!binding.matches ? (
        <div className="reference-source-mismatch" role="alert">
          <LockKeyhole size={22} />
          <div>
            <h2>Review the source binding</h2>
            <p>{binding.reason}</p>
          </div>
        </div>
      ) : (
        <>
          <section className="reference-source-banner" aria-label="Reference source">
            <span className="reference-source-icon">
              <FileCheck2 size={23} />
            </span>
            <div>
              <strong>{analysis.source.filename}</strong>
              <span>
                {analysis.source.page_count} visually reviewed pages · manufacturer ratings are
                source claims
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
          <section
            className="reference-variant-panel reference-panel"
            aria-labelledby="reference-variant-title"
          >
            <div className="reference-variant-heading">
              <div>
                <span className="reference-overline">Five model columns</span>
                <h2 id="reference-variant-title">Keep the exact variant in view</h2>
                <p>
                  Ratings are transcribed from the source datasheet. Select a model to inspect its
                  own values.
                </p>
              </div>
              <LabSelect
                label="Datasheet model"
                value={model}
                onValueChange={setModel}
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
                  <button key={item.model} onClick={() => setModel(item.model)}>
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
          <nav className="reference-sections" aria-label="Reference study sections">
            {sections.map((name) => (
              <button
                key={name}
                onClick={() => setSection(name)}
                aria-current={section === name ? 'page' : undefined}
                className={section === name ? 'is-active' : ''}
              >
                {name === 'System study' ? (
                  <Network size={16} />
                ) : name === 'Source evidence' ? (
                  <BookOpen size={16} />
                ) : name === 'Interfaces' ? (
                  <Unplug size={16} />
                ) : (
                  <ListChecks size={16} />
                )}
                {name}
              </button>
            ))}
          </nav>
          {section === 'System study' && (
            <>
              <SystemStudy selected={selected} onSelect={setSelectedBlock} />
              <section
                className="reference-readiness-grid"
                aria-label="Engineering deliverable readiness"
              >
                {analysis.missing_deliverables.map((value) => {
                  const item = referenceItem(value);
                  return (
                    <article key={item.title}>
                      <span>
                        <LockKeyhole size={15} />
                        Source required
                      </span>
                      <h3>{item.title}</h3>
                      <p>{item.detail}</p>
                    </article>
                  );
                })}
              </section>
            </>
          )}
          {section === 'Source evidence' && (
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
          )}
          {section === 'Interfaces' && (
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
          )}
          {section === 'Engineering questions' && (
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
          )}
          <footer className="reference-study-footer">
            <div>
              <ArrowDownToLine size={17} />
              <span>
                Downloadable analysis includes page references, source fingerprints and open
                questions.
              </span>
            </div>
            <span>Physical validation: not performed · Engineering approval: pending</span>
          </footer>
        </>
      )}
    </div>
  );
}
