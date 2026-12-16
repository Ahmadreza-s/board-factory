'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  CircuitBoard,
  Download,
  FileCheck2,
  FileText,
  FolderOpen,
  Layers3,
  LoaderCircle,
  LockKeyhole,
  LogOut,
  Network,
  Play,
  Plus,
  RefreshCw,
  Settings2,
  Search,
  SlidersHorizontal,
  LayoutDashboard,
  ShieldCheck,
  Square,
  X,
} from 'lucide-react';
import * as api from './api';
import type {
  Capabilities,
  Deliverables,
  LabPlan,
  LabRun,
  Project,
  ProjectSummary,
  PromptAssessment,
  PromptRequest,
  RunEvent,
  SupplierReport,
  ProjectTemplate,
} from './api';
import type { PromptAnswers, SourceDocument } from './engine-contracts.generated';
import { DesignViewport } from './DesignViewport';
import { ProjectFrame, type ProjectTab } from './ProjectFrame';
import { deliverableRoleLabels } from './deliverable-roles';
import { PreviewDeliverables } from './PreviewDeliverables';
import { ComponentInventory } from './ComponentInventory';
import { ReferenceProject } from './ReferenceProject';
import { NeoReferenceProject } from './NeoReferenceProject';
import { isReferenceProject } from './reference-project';
import { samePromptRequest } from './prompt-state';
import { LibraryCandidates, ReviewedSkill } from './LibraryCandidates';
import { LabSelect, SearchSelect } from './ui/Select';
import { cn } from './ui/cn';
import {
  readProjectDrafts,
  selectProjectDrafts,
  writeProjectDraft,
  removeProjectDraft,
  sameEditorDraft,
  type EditorDraft,
} from './project-draft';

const exampleBrief =
  'Design an STM32F030K6 sensor and control board with a regulated 5 V supply, 1 analog input from 0 to 3.0 V, a nominal filter cutoff of 160 Hz, I2C at 100 kHz, UART at 9600 baud, SWD and one logic control output. Board size 80 x 55 mm.';
type Tab = ProjectTab;
const answerLabels: Record<string, string> = {
  supply_v: 'Power input (V)',
  adc_min_v: 'Minimum sensor voltage (V)',
  adc_max_v: 'Maximum sensor voltage (V)',
  adc_channels: 'Analog channel count',
  cutoff_hz: 'Nominal filter cutoff (Hz)',
  cutoff_tolerance_pct: 'Cutoff tolerance (%)',
  uart_baud: 'UART baud rate',
  sample_rate_hz: 'Sampling rate (Hz)',
  width_mm: 'Board width (mm)',
  height_mm: 'Board height (mm)',
  sensor_current_ma: 'External sensor current (mA)',
  pin_assignments: 'Pin assignments (role=GPIO)',
};
const stageLabels = [
  ['validate', 'Validate the brief'],
  ['preflight', 'Check native tools'],
  ['synthesis', 'Create the design'],
  ['rules', 'Verify engineering rules'],
  ['native_design', 'Route and check the PCB'],
  ['simulation', 'Simulate circuit behavior'],
  ['firmware', 'Build and test firmware'],
  ['mechanics', 'Check enclosure and exports'],
];
const roleDetails: Record<string, { title: string; subtitle: string; icon: typeof CircuitBoard }> =
  {
    design: {
      title: deliverableRoleLabels.design,
      subtitle: 'KiCad project, schematic, PCB and manufacturing files',
      icon: CircuitBoard,
    },
    simulate: {
      title: deliverableRoleLabels.simulate,
      subtitle: 'Circuit evidence and MATLAB / Simulink model builder',
      icon: Activity,
    },
    schematic: {
      title: deliverableRoleLabels.schematic,
      subtitle: 'Altium import handoff and connectivity evidence',
      icon: Network,
    },
    'boq-bom': {
      title: deliverableRoleLabels['boq-bom'],
      subtitle: 'FreeCAD enclosure, STEP / STL and component lists',
      icon: Layers3,
    },
    'test-debug': {
      title: deliverableRoleLabels['test-debug'],
      subtitle: 'Verification reports, firmware and board-test records',
      icon: FileCheck2,
    },
  };
const activeRun = (run: LabRun | null) =>
  !!run && ['queued', 'running', 'cancelling'].includes(run.status);
const message = (reason: unknown) =>
  reason instanceof Error ? reason.message : 'The request could not be completed.';
const human = (value: string) => value.replaceAll('_', ' ').replace(/^\w/, (c) => c.toUpperCase());
const projectStateLabel = (value: string, kind?: ProjectSummary['kind']) =>
  kind === 'reference_design'
    ? 'Independent reference'
    : kind === 'source_study'
      ? 'Source study'
      : ({
          ready: 'Brief ready',
          draft: 'Draft brief',
          succeeded: 'Native checks passed',
          needs_clarification: 'Needs answers',
          unsupported: 'Unsupported brief',
        }[value] ?? human(value));
const date = (value: string) =>
  new Intl.DateTimeFormat('en', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(value));
function object(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}
function numeric(value: unknown): string {
  return typeof value === 'number' ? value.toLocaleString('en') : 'Not run';
}
function subscribeRoute(onChange: () => void) {
  let acceptedUrl = window.location.href;
  function changed() {
    if (!window.dispatchEvent(new CustomEvent('board-factory:navigate', { cancelable: true }))) {
      window.history.replaceState(null, '', acceptedUrl);
      return;
    }
    acceptedUrl = window.location.href;
    onChange();
  }
  window.addEventListener('popstate', changed);
  return () => window.removeEventListener('popstate', changed);
}
function currentProject() {
  return new URL(window.location.href).searchParams.get('project') || '';
}
function navigate(id = '') {
  if (!window.dispatchEvent(new CustomEvent('board-factory:navigate', { cancelable: true })))
    return;
  const url = new URL(window.location.href);
  if (id) url.searchParams.set('project', id);
  else url.searchParams.delete('project');
  window.history.pushState(null, '', url);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

function Badge({ children, tone = '' }: { children: React.ReactNode; tone?: string }) {
  return <span className={cn('status-badge', tone)}>{children}</span>;
}
function ErrorNotice({ children }: { children: React.ReactNode }) {
  return (
    <div className="notice notice-error" role="alert">
      <span className="notice-mark">!</span>
      <div>{children}</div>
    </div>
  );
}
function Modal({
  title,
  children,
  onClose,
}: {
  title: string;
  children: React.ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className="lab-modal"
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <header>
        <h2>{title}</h2>
        <button className="icon-button" aria-label="Close dialog" onClick={onClose}>
          <X size={20} />
        </button>
      </header>
      {children}
    </dialog>
  );
}

export function ElectronicsLab() {
  const selected = useSyncExternalStore(subscribeRoute, currentProject, () => '');
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [templates, setTemplates] = useState<ProjectTemplate[]>([]);
  const [capabilities, setCapabilities] = useState<Capabilities | null>(null);
  const [loading, setLoading] = useState(true);
  const [connectionError, setConnectionError] = useState('');
  const [creating, setCreating] = useState(false);
  const [settings, setSettings] = useState(false);
  const [starting, setStarting] = useState('');
  const [templateError, setTemplateError] = useState('');
  const [signingOut, setSigningOut] = useState(false);
  const refresh = useCallback(async () => {
    try {
      const [items, caps, library] = await Promise.all([
        api.listProjects(),
        api.getCapabilities(),
        api.getProjectTemplates(),
      ]);
      setProjects(items);
      setCapabilities(caps);
      setTemplates(library);
      setConnectionError('');
    } catch (reason) {
      setConnectionError(message(reason));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void Promise.resolve().then(refresh);
  }, [refresh]);
  async function startTemplate(template: ProjectTemplate) {
    setStarting(template.id);
    setTemplateError('');
    let created: Project | null = null;
    try {
      created = await api.createProjectFromTemplate(template.id);
      await api.assessProject(created.id);
      await refresh();
      navigate(created.id);
    } catch (reason) {
      setTemplateError(
        (created
          ? 'The project was created, but its requirements could not be checked. Open it from Your projects to continue. '
          : '') + message(reason),
      );
      await refresh();
    } finally {
      setStarting('');
    }
  }
  return (
    <div className={cn('app-shell', api.isReadOnlyPreview && 'is-preview')}>
      <a className="skip-link" href="#lab-main">
        Skip to project
      </a>
      <aside className="app-rail" aria-label="Lab navigation">
        <button
          className="rail-brand"
          aria-label="Board Factory projects"
          title="Board Factory projects"
          onClick={() => navigate()}
        >
          <CircuitBoard size={24} />
        </button>
        <nav aria-label="Workspace navigation">
          <button
            className={cn('rail-action', !selected && 'is-active')}
            aria-label="Projects"
            title="Projects"
            onClick={() => navigate()}
          >
            <LayoutDashboard size={20} />
          </button>
          <button
            className="rail-action rail-create"
            aria-label="New project"
            title="New project"
            disabled={api.isReadOnlyPreview}
            onClick={() => setCreating(true)}
          >
            <Plus size={21} />
          </button>
        </nav>
        <div className="rail-bottom">
          <span
            className={cn(
              'connection-dot',
              connectionError ? 'offline' : loading ? 'loading' : 'online',
            )}
            title={
              connectionError
                ? 'Service offline'
                : loading
                  ? api.isReadOnlyPreview
                    ? 'Loading protected snapshot'
                    : 'Connecting to lab'
                  : api.isReadOnlyPreview
                    ? 'Protected snapshot loaded'
                    : 'Local lab connected'
            }
          />
          <span className="rail-version">BF</span>
        </div>
      </aside>
      <div className="app-frame">
        <header className="app-header">
          <button className="app-wordmark" onClick={() => navigate()}>
            <CircuitBoard size={20} />
            <span>Board Factory</span>
            <small>Electronics studio</small>
          </button>
          <div className="header-project-switcher">
            <SearchSelect
              label="Switch project"
              labelHidden
              placeholder="Choose a project"
              value={selected}
              onValueChange={(value) => navigate(value)}
              options={projects.map((project) => ({
                value: project.id,
                label: project.title,
                description:
                  'Brief v' +
                  project.version +
                  ' · ' +
                  projectStateLabel(project.state, project.kind),
              }))}
              size="sm"
              loading={loading}
              emptyText="No saved projects"
            />
          </div>
          <div className="header-actions">
            <span className={cn('service-status', connectionError && 'offline')}>
              <span
                className={cn(
                  'connection-dot',
                  connectionError ? 'offline' : loading ? 'loading' : 'online',
                )}
              />
              {api.isReadOnlyPreview
                ? loading
                  ? 'Loading snapshot'
                  : connectionError
                    ? 'Preview unavailable'
                    : 'Snapshot loaded'
                : loading
                  ? 'Connecting'
                  : connectionError
                    ? 'Service offline'
                    : 'Local lab connected'}
            </span>
            <button
              className="icon-button mobile-create"
              aria-label="New project"
              title="New project"
              disabled={api.isReadOnlyPreview}
              onClick={() => setCreating(true)}
            >
              <Plus size={19} />
            </button>
            <button
              className="icon-button"
              aria-label="Lab capabilities"
              title="Lab capabilities"
              onClick={() => setSettings(true)}
            >
              <Settings2 size={19} />
            </button>
            {api.isReadOnlyPreview && (
              <button
                className="icon-button"
                aria-label="Sign out of preview"
                title="Sign out of preview"
                disabled={signingOut}
                onClick={() => {
                  setSigningOut(true);
                  void api.signOutPreview().catch((reason) => {
                    setConnectionError(message(reason));
                    setSigningOut(false);
                  });
                }}
              >
                <LogOut size={18} />
              </button>
            )}
          </div>
        </header>
        {api.isReadOnlyPreview && (
          <div className="preview-banner" role="note">
            <LockKeyhole size={17} />
            <strong>Protected design preview</strong>
            <span>
              Explore designs, run source studies and review exports here. Board generation and
              saved-project changes use the local lab.
            </span>
          </div>
        )}
        <main id="lab-main" className={cn('app-main', selected && 'project-main')}>
          {selected ? (
            <ProjectWorkspace
              key={selected}
              id={selected}
              capabilities={capabilities}
              onChanged={refresh}
            />
          ) : (
            <Dashboard
              projects={projects}
              templates={templates}
              loading={loading}
              error={connectionError}
              templateError={templateError}
              starting={starting}
              onStart={startTemplate}
              onRetry={refresh}
              onCreate={() => setCreating(true)}
            />
          )}
        </main>
      </div>
      {creating && (
        <CreateProject
          onClose={() => setCreating(false)}
          onCreated={async (project) => {
            setCreating(false);
            navigate(project.id);
            await refresh();
          }}
        />
      )}
      {settings && (
        <CapabilitiesDialog
          value={capabilities}
          error={connectionError}
          onRetry={refresh}
          onClose={() => setSettings(false)}
        />
      )}
    </div>
  );
}

function Dashboard({
  projects,
  templates,
  loading,
  error,
  templateError,
  starting,
  onStart,
  onRetry,
  onCreate,
}: {
  projects: ProjectSummary[];
  templates: ProjectTemplate[];
  loading: boolean;
  error: string;
  templateError: string;
  starting: string;
  onStart: (template: ProjectTemplate) => Promise<void>;
  onRetry: () => Promise<void>;
  onCreate: () => void;
}) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [sort, setSort] = useState('updated');
  const filtered = projects
    .filter((project) => {
      const matchesSearch = (project.title + ' ' + project.id)
        .toLocaleLowerCase()
        .includes(search.trim().toLocaleLowerCase());
      const matchesState =
        filter === 'all' ||
        (filter === 'active' && ['queued', 'running', 'cancelling'].includes(project.state)) ||
        (filter === 'ready' && ['ready', 'succeeded'].includes(project.state)) ||
        (filter === 'attention' &&
          (project.kind ?? 'board') === 'board' &&
          ['needs_clarification', 'unsupported', 'failed'].includes(project.state)) ||
        (filter === 'studies' && project.kind === 'source_study') ||
        (filter === 'references' && project.kind === 'reference_design') ||
        (filter === 'draft' && project.state === 'draft');
      return matchesSearch && matchesState;
    })
    .sort((a, b) =>
      sort === 'name' ? a.title.localeCompare(b.title) : b.updated_at.localeCompare(a.updated_at),
    );
  return (
    <div className="project-library-page">
      <header className="library-heading">
        <div>
          <p className="eyebrow">Engineering workspace</p>
          <h1>Your projects</h1>
          <p>
            {api.isReadOnlyPreview
              ? 'Inspect the captured projects, source briefs and recorded native evidence.'
              : 'Create a board from a reviewed brief, or continue a design you own.'}
          </p>
        </div>
        <button
          className="button button-primary"
          aria-label="Blank project"
          onClick={onCreate}
          disabled={api.isReadOnlyPreview}
        >
          <Plus size={17} />
          Blank project
        </button>
      </header>
      {error && (
        <div className="connection-card">
          <ErrorNotice>{error}</ErrorNotice>
          <p>
            {api.isReadOnlyPreview
              ? 'Refresh this protected preview or sign in again to reload the encrypted snapshot.'
              : 'Start the local lab to load projects, inspect reviewed templates and run native tools.'}
          </p>
          <button className="button" onClick={() => void onRetry()}>
            <RefreshCw size={16} />
            Retry connection
          </button>
          {!api.isReadOnlyPreview && (
            <details>
              <summary>Starting the local lab</summary>
              <p>
                From the project folder, run <code>npm run dev</code>. The application, API and
                worker run together.
              </p>
            </details>
          )}
        </div>
      )}
      {!error && (
        <section className="saved-projects" aria-labelledby="saved-projects-heading">
          <div className="section-heading">
            <div>
              <h2 id="saved-projects-heading">Saved projects</h2>
              <p>
                {loading
                  ? 'Loading your workspace…'
                  : projects.length +
                    ' project' +
                    (projects.length === 1 ? '' : 's') +
                    (api.isReadOnlyPreview
                      ? ' · captured source and native evidence'
                      : ' · stored in your local lab')}
              </p>
            </div>
          </div>
          {projects.length > 0 && (
            <div className="project-filters">
              <label className="search-field">
                <Search size={17} />
                <input
                  type="search"
                  aria-label="Search projects"
                  placeholder="Search projects…"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
              </label>
              <LabSelect
                label="Project status"
                labelHidden
                value={filter}
                onValueChange={setFilter}
                options={[
                  { value: 'all', label: 'All statuses' },
                  { value: 'active', label: 'In progress' },
                  { value: 'ready', label: 'Ready for review' },
                  { value: 'attention', label: 'Needs attention' },
                  { value: 'studies', label: 'Source studies' },
                  { value: 'references', label: 'Independent designs' },
                  { value: 'draft', label: 'Draft briefs' },
                ]}
                size="sm"
              />
              <LabSelect
                label="Sort projects"
                labelHidden
                value={sort}
                onValueChange={setSort}
                options={[
                  { value: 'updated', label: 'Recently updated' },
                  { value: 'name', label: 'Name A–Z' },
                ]}
                size="sm"
              />
            </div>
          )}
          {loading ? (
            <div className="project-grid" aria-busy="true">
              {[0, 1, 2].map((value) => (
                <div className="project-skeleton" key={value} />
              ))}
            </div>
          ) : filtered.length > 0 ? (
            <div className="project-grid">
              {filtered.map((project) => (
                <button
                  className="project-card"
                  key={project.id}
                  onClick={() => navigate(project.id)}
                >
                  <div className="project-card-top">
                    <span className="project-card-icon">
                      <CircuitBoard size={21} />
                    </span>
                    <Badge
                      tone={
                        project.kind === 'source_study' || project.kind === 'reference_design'
                          ? 'blue'
                          : ['running', 'queued'].includes(project.state)
                            ? 'blue'
                            : project.state === 'succeeded'
                              ? 'green'
                              : ['failed', 'unsupported'].includes(project.state)
                                ? 'amber'
                                : ''
                      }
                    >
                      {projectStateLabel(project.state, project.kind)}
                    </Badge>
                  </div>
                  <h3 dir="auto">{project.title}</h3>
                  <p>
                    {project.kind === 'reference_design'
                      ? 'Independent CAD, simulation & verification evidence'
                      : project.kind === 'source_study'
                        ? 'Source-backed analysis & deliverables'
                        : 'Technical brief & engineering evidence'}
                  </p>
                  <div className="project-card-meta">
                    <span>Brief v{project.version}</span>
                    <span>{date(project.updated_at)}</span>
                  </div>
                  <div className="project-card-bottom">
                    <span>
                      {project.kind === 'reference_design'
                        ? 'Open design, tests and deliverables'
                        : project.kind === 'source_study'
                          ? 'Open analysis and deliverables'
                          : project.latest_run_id
                            ? 'Open design and run evidence'
                            : 'Continue the technical brief'}
                    </span>
                    <ArrowRight size={16} />
                  </div>
                </button>
              ))}
            </div>
          ) : projects.length > 0 ? (
            <div className="empty-projects compact">
              <Search size={24} />
              <h3>No matching projects</h3>
              <p>Try another name or status.</p>
              <button
                className="text-button"
                onClick={() => {
                  setSearch('');
                  setFilter('all');
                }}
              >
                Clear filters
              </button>
            </div>
          ) : (
            <div className="empty-projects">
              <span className="empty-project-icon">
                <FolderOpen size={25} />
              </span>
              <div>
                <h3>A clear starting point for your next board.</h3>
                <p>
                  Your projects keep the brief, revisions, native design runs and engineering
                  outputs together.
                </p>
              </div>
              <button className="button" onClick={onCreate} disabled={api.isReadOnlyPreview}>
                Create a blank project
                <ArrowRight size={15} />
              </button>
            </div>
          )}
        </section>
      )}
      {!error && (
        <section className="reviewed-library" aria-labelledby="template-library-heading">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Reviewed starting points</p>
              <h2 id="template-library-heading">Project library</h2>
              <p>
                Four supported STM32 briefs with explicit electrical limits. Each opens as your own
                editable project.
              </p>
            </div>
            <span className="library-scope">
              <ShieldCheck size={15} />
              Open-source toolchain
            </span>
          </div>
          {templateError && <ErrorNotice>{templateError}</ErrorNotice>}
          <div className="template-grid">
            {templates.map((template, index) => (
              <article className="template-card" key={template.id}>
                <div className="template-card-top">
                  <span className="template-family">STM32F030K6</span>
                  <span className="template-number">0{index + 1}</span>
                </div>
                <h3>{template.name}</h3>
                <p>{template.summary}</p>
                <dl className="template-specs">
                  <div>
                    <dt>Analog inputs</dt>
                    <dd>
                      {template.spec.adc_channels} channel
                      {template.spec.adc_channels === 1 ? '' : 's'}
                    </dd>
                  </div>
                  <div>
                    <dt>Filter cutoff</dt>
                    <dd>{template.spec.cutoff_hz} Hz</dd>
                  </div>
                  <div>
                    <dt>Sample rate</dt>
                    <dd>{template.spec.sample_rate_hz} Hz</dd>
                  </div>
                  <div>
                    <dt>Board size</dt>
                    <dd>
                      {template.spec.width_mm} × {template.spec.height_mm} mm
                    </dd>
                  </div>
                </dl>
                <div className="template-tags">
                  {template.capabilities.slice(0, 3).map((item) => (
                    <span key={item}>{item}</span>
                  ))}
                </div>
                <details className="template-boundaries">
                  <summary>Scope and constraints</summary>
                  <ul>
                    {template.constraints.map((constraint) => (
                      <li key={constraint}>{constraint}</li>
                    ))}
                  </ul>
                </details>
                <button
                  className="button"
                  disabled={api.isReadOnlyPreview || !!starting}
                  onClick={() => void onStart(template)}
                >
                  {starting === template.id ? <LoaderCircle size={16} /> : <Plus size={16} />}
                  <span>
                    {api.isReadOnlyPreview
                      ? 'Create in the local application'
                      : starting === template.id
                        ? 'Creating project…'
                        : 'Start ' + template.name}
                  </span>
                  <ArrowRight size={15} />
                </button>
              </article>
            ))}
          </div>
          {!loading && !templates.length && (
            <p className="small muted">
              The reviewed project library is unavailable. Refresh the lab connection to try again.
            </p>
          )}
          <p className="library-boundary">
            <ShieldCheck size={15} />A reviewed starting point becomes an engineering output only
            after your plan review, native checks and exact export approval. Physical qualification
            remains a separate step.
          </p>
        </section>
      )}
    </div>
  );
}

function CreateProject({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (value: Project) => Promise<void>;
}) {
  const [title, setTitle] = useState('');
  const [brief, setBrief] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function create(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onCreated(
        await api.createProject(title.trim(), { prompt: brief.trim(), answers: {}, documents: [] }),
      );
    } catch (reason) {
      setError(message(reason));
      setBusy(false);
    }
  }
  return (
    <Modal title="New electronics project" onClose={onClose}>
      <form onSubmit={create} className="create-project-form">
        <p className="muted">
          Start with the intended behavior and electrical limits. English and Persian briefs are
          supported.
        </p>
        <label className="field">
          <span>Project name</span>
          <input
            autoComplete="off"
            maxLength={120}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Environmental sensor controller"
            required
            disabled={api.isReadOnlyPreview || busy}
          />
        </label>
        <div className="field">
          <label htmlFor="new-project-brief">Design brief</label>
          <textarea
            id="new-project-brief"
            rows={7}
            dir="auto"
            maxLength={12000}
            value={brief}
            onChange={(e) => setBrief(e.target.value)}
            placeholder="Describe power, sensors, interfaces, input range and board dimensions…"
            required
            disabled={api.isReadOnlyPreview || busy}
          />
        </div>
        <button
          className="text-button"
          type="button"
          disabled={api.isReadOnlyPreview || busy}
          onClick={() => {
            setTitle('STM32 sensor and control');
            setBrief(exampleBrief);
          }}
        >
          Use the supported STM32 example
          <ArrowRight size={14} />
        </button>
        {error && <ErrorNotice>{error}</ErrorNotice>}
        <footer className="modal-actions">
          <button
            className="button"
            type="button"
            onClick={onClose}
            disabled={api.isReadOnlyPreview || busy}
          >
            Cancel
          </button>
          <button
            className="button button-primary"
            type="submit"
            disabled={api.isReadOnlyPreview || busy || !title.trim() || !brief.trim()}
          >
            {busy ? <LoaderCircle size={16} className="spin" /> : <Plus size={16} />}
            {busy ? 'Creating project…' : 'Create project'}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

function CapabilitiesDialog({
  value,
  error,
  onRetry,
  onClose,
}: {
  value: Capabilities | null;
  error: string;
  onRetry: () => Promise<void>;
  onClose: () => void;
}) {
  return (
    <Modal
      title={api.isReadOnlyPreview ? 'Recorded lab capabilities' : 'Lab capabilities'}
      onClose={onClose}
    >
      <div className="capabilities-content">
        {error && <ErrorNotice>{error}</ErrorNotice>}
        {value ? (
          <>
            <p className="muted">
              {api.isReadOnlyPreview
                ? 'These tool and provider states were captured with the projects. This protected preview runs no engineering worker or live provider lookup.'
                : 'The open-source STM32 toolchain is the default execution path. Optional integrations keep their own readiness and verification states.'}
            </p>
            <div className="capability-row">
              <span>
                <strong>
                  {api.isReadOnlyPreview ? 'Worker at capture time' : 'Local engineering worker'}
                </strong>
                <small>Persistent native design runs</small>
              </span>
              <Badge tone={value.execution.worker_connected ? 'green' : 'amber'}>
                {api.isReadOnlyPreview
                  ? value.execution.worker_connected
                    ? 'Recorded connected'
                    : 'Recorded offline'
                  : value.execution.worker_connected
                    ? 'Connected'
                    : 'Waiting for worker'}
              </Badge>
            </div>
            <div className="capability-tools">
              {value.execution.tools.map((tool) => (
                <div key={tool.id}>
                  <span className={cn('tool-indicator', tool.available && 'ready')} />
                  <span>{tool.label}</span>
                  <small>{tool.available ? 'Available' : 'Setup required'}</small>
                </div>
              ))}
            </div>
            <h3>Optional providers</h3>
            <div className="capability-row">
              <span>
                <strong>AI-assisted planning</strong>
                <small>Explicitly selected for an agent plan</small>
              </span>
              <Badge>{value.planning.openai ? 'Configured' : 'Not configured'}</Badge>
            </div>
            <div className="capability-row">
              <span>
                <strong>Supplier availability</strong>
                <small>Read-only exact-part lookup</small>
              </span>
              <Badge>{value.sourcing.mouser ? 'Configured' : 'Not configured'}</Badge>
            </div>
            <h3>Additional engineering integrations</h3>
            {value.integrations.map((integration) => (
              <details className="integration-status" key={integration.id}>
                <summary>
                  <span>
                    <strong>{integration.label}</strong>
                    <small>{integration.scope}</small>
                  </span>
                  <Badge
                    tone={
                      integration.state === 'available'
                        ? 'green'
                        : integration.state === 'unavailable'
                          ? ''
                          : 'amber'
                    }
                  >
                    {human(integration.state)}
                  </Badge>
                </summary>
                <p>{integration.setup}</p>
                {!integration.native_verified && (
                  <small>Native verification has not been recorded for this integration.</small>
                )}
              </details>
            ))}
            <div className="notice">
              <ShieldCheck size={18} />
              <p>
                MATLAB / Simulink native execution requires its licensed tools. Native Altium files
                require a reviewed Windows session. Physical validation is pending until measured
                evidence is supplied.
              </p>
            </div>
            <ReviewedSkill />
          </>
        ) : (
          <p>Connect the lab service to inspect its capabilities.</p>
        )}
        <button className="button" onClick={() => void onRetry()}>
          <RefreshCw size={15} />
          Refresh capabilities
        </button>
      </div>
    </Modal>
  );
}

function toAnswerText(request: PromptRequest): Record<string, string> {
  return Object.fromEntries(
    Object.entries(request.answers ?? {})
      .filter(([, value]) => value !== null && value !== undefined)
      .map(([key, value]) => [
        key,
        typeof value === 'object'
          ? Object.entries(value as Record<string, string>)
              .map(([role, pin]) => role + '=' + pin)
              .join(', ')
          : String(value),
      ]),
  );
}
function answersFromText(values: Record<string, string>): PromptAnswers {
  const result: Record<string, number | Record<string, string>> = {};
  for (const [key, text] of Object.entries(values)) {
    if (!text.trim()) continue;
    if (key === 'pin_assignments') {
      const pins: Record<string, string> = {};
      for (const item of text.split(/[,;\n]+/)) {
        const match = item.trim().match(/^(\w+)\s*=\s*(P[ABF]\d{1,2})$/i);
        if (!match || Object.hasOwn(pins, match[1].toLowerCase()))
          throw new Error('Use distinct role=GPIO bindings, for example adc0=PA0, control=PB1.');
        pins[match[1].toLowerCase()] = match[2].toUpperCase();
      }
      result[key] = pins;
    } else {
      const normalized = text
        .replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 1776))
        .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 1632))
        .replace('٫', '.');
      const number = Number(normalized);
      if (!Number.isFinite(number))
        throw new Error('Enter a finite number for ' + (answerLabels[key] ?? key) + '.');
      if (
        ['adc_channels', 'sample_rate_hz', 'uart_baud'].includes(key) &&
        !Number.isInteger(number)
      )
        throw new Error('Use a whole number for ' + (answerLabels[key] ?? key) + '.');
      result[key] = number;
    }
  }
  return result as PromptAnswers;
}
async function documentsFromFile(
  file: File,
  existing: SourceDocument[],
): Promise<SourceDocument[]> {
  if (file.size > 512 * 1024) throw new Error('The source file exceeds 512 KiB.');
  let added: SourceDocument[];
  if (file.name.toLowerCase().endsWith('.json')) {
    const parsed = JSON.parse(await file.text());
    added = Array.isArray(parsed) ? parsed : parsed.documents;
  } else {
    const text = await file.text();
    added = [{ id: 'source-' + crypto.randomUUID().slice(0, 8), title: file.name, text }];
  }
  if (
    !Array.isArray(added) ||
    !added.length ||
    added.some(
      (value) =>
        !value ||
        typeof value.id !== 'string' ||
        ['prompt', 'answers'].includes(value.id) ||
        typeof value.title !== 'string' ||
        !value.title.trim() ||
        value.title.length > 200 ||
        typeof value.text !== 'string' ||
        !value.text.trim() ||
        value.text.length > 20000,
    )
  )
    throw new Error(
      'Use text, Markdown or JSON source documents with titles and at most 20,000 text characters each.',
    );
  const all = [...existing, ...added];
  if (all.length > 5 || new Set(all.map((value) => value.id)).size !== all.length)
    throw new Error('Use at most five uniquely identified source documents.');
  return all;
}

function ProjectWorkspace({
  id,
  capabilities,
  onChanged,
}: {
  id: string;
  capabilities: Capabilities | null;
  onChanged: () => Promise<void>;
}) {
  const [project, setProject] = useState<Project | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pollError, setPollError] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<Tab>('Design');
  const [title, setTitle] = useState('');
  const [brief, setBrief] = useState('');
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [documents, setDocuments] = useState<SourceDocument[]>([]);
  const [assessment, setAssessment] = useState<PromptAssessment | null>(null);
  const [plan, setPlan] = useState<LabPlan | null>(null);
  const [mode, setMode] = useState<api.PlanMode>('local');
  const [reviewer, setReviewer] = useState('');
  const [consent, setConsent] = useState({ brief: false, parts: false, changes: false });
  const [run, setRun] = useState<LabRun | null>(null);
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [deliveries, setDeliveries] = useState<Deliverables | null>(null);
  const [exportReviewer, setExportReviewer] = useState('');
  const [supplier, setSupplier] = useState<SupplierReport | null>(null);
  const [editorBaseVersion, setEditorBaseVersion] = useState<number | null>(null);
  const [staleDrafts, setStaleDrafts] = useState<EditorDraft[]>([]);
  const [draftPreview, setDraftPreview] = useState<EditorDraft | null>(null);
  const [draftWarning, setDraftWarning] = useState('');
  const [draftStatus, setDraftStatus] = useState('');
  const [restoredFromVersion, setRestoredFromVersion] = useState<number | null>(null);
  const runId = run?.id;
  const runStatus = run?.status;
  const exportSha = run?.review?.export?.sha256;
  const runIsActive = activeRun(run);
  const syncProject = useCallback((value: Project, syncDraft = false) => {
    setProject(value);
    setAssessment(value.assessment);
    setPlan(value.plan);
    if (syncDraft) {
      setEditorBaseVersion(value.version);
      setTitle(value.title);
      setBrief(value.request.prompt);
      setAnswers(toAnswerText(value.request));
      setDocuments(value.request.documents ?? []);
      if (value.plan) setMode(value.plan.agent_plan.mode);
    }
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    api
      .getProject(id, controller.signal)
      .then((value) => {
        syncProject(value, true);
        try {
          if (!api.isReadOnlyPreview) {
            const stored = readProjectDrafts(window.localStorage, id);
            const selected = selectProjectDrafts(stored.drafts, value.version);
            setStaleDrafts(selected.conflicts);
            if (stored.issues.length)
              setDraftWarning(stored.issues.map((issue) => issue.message).join(' '));
            if (selected.current) {
              setTitle(selected.current.title);
              setBrief(selected.current.brief);
              setAnswers(selected.current.answers);
              setDocuments(selected.current.documents);
              setDraftStatus('Restored local edits from this device.');
              setTab('Requirements');
            }
          }
        } catch (reason) {
          setDraftWarning(message(reason));
        }
        setRun(value.runs[0] ?? null);
        if (!value.assessment) setTab('Requirements');
        setError('');
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(message(reason));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [id, syncProject]);
  useEffect(() => {
    if (!runId) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function poll() {
      try {
        const [fresh, log] = await Promise.all([
          api.getRun(runId!, controller.signal),
          api.getEvents(runId!, controller.signal),
        ]);
        if (controller.signal.aborted) return;
        setPollError('');
        setRun(fresh);
        setEvents(log);
        if (activeRun(fresh) && !api.isReadOnlyPreview) timer = setTimeout(poll, 1500);
        else {
          const next = await api.getProject(id, controller.signal);
          if (!controller.signal.aborted) syncProject(next);
        }
      } catch (reason) {
        if (!controller.signal.aborted) {
          setPollError(message(reason));
          timer = setTimeout(poll, 3000);
        }
      }
    }
    void poll();
    return () => {
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [runId, runIsActive, id, syncProject]); // Resume starts a fresh polling cycle for the same run ID.
  useEffect(() => {
    if (!runId || runStatus !== 'succeeded') return;
    let cancelled = false;
    api
      .getDeliverables(runId)
      .then((value) => {
        if (!cancelled) setDeliveries(value);
      })
      .catch((reason) => {
        if (!cancelled) setError(message(reason));
      });
    return () => {
      cancelled = true;
    };
  }, [runId, runStatus, exportSha]);
  const draftRequest = (): PromptRequest => ({
    prompt: brief,
    answers: answersFromText(answers),
    documents: documents as NonNullable<PromptRequest['documents']>,
  });
  let dirty = false;
  try {
    dirty =
      !!project && (title !== project.title || !samePromptRequest(draftRequest(), project.request));
  } catch {
    dirty = true;
  }
  const editorHasRawChanges =
    !!project &&
    !sameEditorDraft(
      { title, brief, answers, documents },
      {
        title: project.title,
        brief: project.request.prompt,
        answers: toAnswerText(project.request),
        documents: project.request.documents ?? [],
      },
    );
  useEffect(() => {
    if (api.isReadOnlyPreview || !project || loading || editorBaseVersion === null) return;
    const currentProject = project;
    const editorValues = { title, brief, answers, documents };
    const changed = !sameEditorDraft(editorValues, {
      title: currentProject.title,
      brief: currentProject.request.prompt,
      answers: toAnswerText(currentProject.request),
      documents: currentProject.request.documents ?? [],
    });
    function persist() {
      if (changed)
        writeProjectDraft(window.localStorage, {
          ...editorValues,
          projectId: id,
          baseVersion: editorBaseVersion!,
          updatedAt: new Date().toISOString(),
        });
      else if (editorBaseVersion === currentProject.version)
        removeProjectDraft(window.localStorage, id, editorBaseVersion!);
    }
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      try {
        persist();
        setDraftStatus(changed ? 'Local edits saved on this device.' : '');
      } catch (reason) {
        setDraftWarning(message(reason));
      }
    });
    function beforeNavigate(event: Event) {
      if (!changed) return;
      try {
        persist();
      } catch (reason) {
        event.preventDefault();
        setDraftWarning(message(reason));
        setTab('Requirements');
      }
    }
    function beforeUnload(event: BeforeUnloadEvent) {
      if (!changed) return;
      try {
        persist();
      } catch {
        event.preventDefault();
        event.returnValue = '';
      }
    }
    window.addEventListener('board-factory:navigate', beforeNavigate);
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      cancelled = true;
      window.removeEventListener('board-factory:navigate', beforeNavigate);
      window.removeEventListener('beforeunload', beforeUnload);
    };
  }, [id, project, loading, editorBaseVersion, title, brief, answers, documents]);
  async function loadSavedRevision() {
    await perform(async () => {
      if (project && editorBaseVersion !== null)
        writeProjectDraft(window.localStorage, {
          projectId: id,
          baseVersion: editorBaseVersion,
          title,
          brief,
          answers,
          documents,
          updatedAt: new Date().toISOString(),
        });
      const latest = await api.getProject(id);
      syncProject(latest, true);
      const stored = readProjectDrafts(window.localStorage, id);
      setStaleDrafts(selectProjectDrafts(stored.drafts, latest.version).conflicts);
      setNotice('Loaded the latest saved revision. Older local edits remain available for review.');
      setTab('Requirements');
    });
  }
  function restoreLocalDraft(value: EditorDraft) {
    if (!project) return;
    setTitle(value.title);
    setBrief(value.brief);
    setAnswers(value.answers);
    setDocuments(value.documents);
    setEditorBaseVersion(project.version);
    setRestoredFromVersion(value.baseVersion);
    setDraftPreview(null);
    setConsent({ brief: false, parts: false, changes: false });
    setTab('Requirements');
    setNotice(
      'Local edits from brief v' +
        value.baseVersion +
        ' are in the editor. Review and save them against the current v' +
        project.version +
        ' revision.',
    );
  }
  async function saveIfDirty() {
    if (!project) throw new Error('Load the project first.');
    if (!dirty) {
      if (editorHasRawChanges) {
        try {
          if (editorBaseVersion !== null)
            removeProjectDraft(window.localStorage, id, editorBaseVersion);
          if (restoredFromVersion !== null)
            removeProjectDraft(window.localStorage, id, restoredFromVersion);
          setStaleDrafts(
            selectProjectDrafts(readProjectDrafts(window.localStorage, id).drafts, project.version)
              .conflicts,
          );
          setRestoredFromVersion(null);
          setDraftStatus('');
          setDraftWarning('');
        } catch (reason) {
          setDraftWarning('The saved values are unchanged. ' + message(reason));
        }
        syncProject(project, true);
      }
      return project;
    }
    if (editorBaseVersion !== project.version)
      throw new Error(
        'The saved brief changed while you were editing. Load its latest revision, then explicitly recover your local edits before saving.',
      );
    let saved: Project;
    try {
      saved = await api.saveProject(id, editorBaseVersion, title.trim(), draftRequest());
    } catch (reason) {
      if (reason instanceof api.LabError && reason.status === 409) {
        syncProject(await api.getProject(id));
        setTab('Requirements');
      }
      throw reason;
    }
    try {
      removeProjectDraft(window.localStorage, id, editorBaseVersion);
      if (restoredFromVersion !== null)
        removeProjectDraft(window.localStorage, id, restoredFromVersion);
      setStaleDrafts(
        selectProjectDrafts(readProjectDrafts(window.localStorage, id).drafts, saved.version)
          .conflicts,
      );
      setRestoredFromVersion(null);
      setDraftWarning('');
    } catch (reason) {
      setDraftWarning('The brief was saved on the server. ' + message(reason));
    }
    syncProject(saved, true);
    setConsent({ brief: false, parts: false, changes: false });
    await onChanged();
    return saved;
  }
  async function perform(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
    } catch (reason) {
      setError(message(reason));
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    await perform(async () => {
      const previousVersion = project?.version;
      const saved = await saveIfDirty();
      setNotice(
        saved.version === previousVersion
          ? 'The saved brief is up to date. No new revision was needed.'
          : 'The brief is saved as project revision v' + saved.version + '.',
      );
    });
  }
  async function assess() {
    await perform(async () => {
      await saveIfDirty();
      const value = await api.assessProject(id);
      setAssessment(value);
      setPlan(null);
      syncProject(await api.getProject(id));
      setNotice(
        value.status === 'ready'
          ? 'Requirements are ready for the agent plan.'
          : 'Review the requirements below.',
      );
    });
  }
  async function preparePlan() {
    await perform(async () => {
      await saveIfDirty();
      const value = await api.planProject(id, mode);
      setPlan(value);
      setAssessment(value.assessment);
      setConsent({ brief: false, parts: false, changes: false });
      syncProject(await api.getProject(id));
      setTab('Agent plan');
    });
  }
  async function generate() {
    if (!project || !plan?.input_hash || dirty) return;
    await perform(async () => {
      const fresh = await api.startRun(id, {
        version: project.version,
        input_hash: plan.input_hash!,
        reviewer: reviewer.trim(),
        brief: true,
        parts: true,
        changes: true,
      });
      setRun(fresh);
      setEvents([]);
      setDeliveries(null);
      setSupplier(null);
      setTab('Execution');
      syncProject(await api.getProject(id));
      await onChanged();
    });
  }
  async function control(action: 'cancel' | 'resume') {
    if (!run) return;
    await perform(async () => {
      const fresh = await api.runAction(run.id, action);
      setRun(fresh);
      syncProject(await api.getProject(id));
      await onChanged();
    });
  }
  async function approve() {
    if (!run) return;
    const artifact = run.artifacts.find(
      (a) => a.path.endsWith('/outputs/review.zip') && a.attempt_id === run.result?.attempt_id,
    );
    if (!artifact) {
      setError('This run has no checked review package.');
      return;
    }
    await perform(async () => {
      const fresh = await api.approveExport(run.id, {
        reviewer: exportReviewer.trim(),
        input_hash: run.input_hash,
        artifact_id: artifact.id,
        sha256: artifact.sha256,
      });
      setRun(fresh);
      setDeliveries(await api.getDeliverables(run.id));
      setNotice('Export approval is bound to this exact package digest.');
    });
  }
  if (loading)
    return (
      <div className="project-loading" role="status">
        <div className="loading-workspace" />
        <p>Loading project…</p>
      </div>
    );
  if (!project)
    return (
      <div className="project-loading">
        <ErrorNotice>{error || 'The project could not be loaded.'}</ErrorNotice>
        <button className="button" onClick={() => navigate()}>
          <ArrowLeft size={16} />
          Your projects
        </button>
      </div>
    );
  if (project.request.documents?.some((document) => document.id === 'neo-reference-design-basis'))
    return <NeoReferenceProject project={project} onBack={() => navigate()} />;
  if (isReferenceProject(project.request.documents))
    return <ReferenceProject project={project} onBack={() => navigate()} />;
  const currentPlan =
    !dirty &&
    plan?.version === project.version &&
    plan.agent_plan.mode === mode &&
    plan.assessment.status === 'ready' &&
    !!plan.input_hash;
  const canGenerate =
    !api.isReadOnlyPreview &&
    currentPlan &&
    reviewer.trim().length > 0 &&
    Object.values(consent).every(Boolean) &&
    !busy &&
    !activeRun(run);
  const native = object(run?.result?.stages.native_design);
  const firmware = object(run?.result?.stages.firmware);
  const mechanics = object(run?.result?.stages.mechanics);
  const reviewArtifact = run?.artifacts.find(
    (artifact) =>
      artifact.path.endsWith('/outputs/review.zip') &&
      artifact.attempt_id === run.result?.attempt_id,
  );
  return (
    <ProjectFrame
      title={project.title}
      version={project.version}
      statusLabel={
        activeRun(run) ? human(run!.status) : assessment ? human(assessment.status) : 'Draft brief'
      }
      statusTone={
        activeRun(run)
          ? 'blue'
          : assessment?.status === 'ready'
            ? 'green'
            : assessment?.status === 'unsupported'
              ? 'amber'
              : ''
      }
      selectedTab={tab}
      onTabChange={setTab}
      onBack={() => navigate()}
      revisionLabel={
        api.isReadOnlyPreview
          ? 'Read-only captured revision'
          : dirty || editorHasRawChanges
            ? 'Unsaved edits'
            : 'Saved revision'
      }
      profileLabel="STM32F030K6 · local tools"
    >
      {(error || pollError || notice) && (
        <div className="workspace-messages">
          {(error || pollError) && <ErrorNotice>{error || pollError}</ErrorNotice>}
          {notice && (
            <p className="inline-notice" role="status">
              <CheckCircle2 size={15} />
              {notice}
            </p>
          )}
        </div>
      )}
      {draftWarning && (
        <div className="notice notice-warning draft-notice" role="alert">
          <strong>Local draft storage</strong>
          <p>{draftWarning}</p>
        </div>
      )}
      {dirty && editorBaseVersion !== project.version && (
        <div className="notice notice-warning draft-notice" role="alert">
          <div>
            <strong>The saved brief has changed</strong>
            <p>
              Your edits are based on brief v{editorBaseVersion}; the server is now at v
              {project.version}. Local edits remain preserved. Load the saved revision, then
              explicitly recover or merge your draft.
            </p>
          </div>
          <button
            className="button button-small"
            disabled={api.isReadOnlyPreview || busy}
            onClick={() => void loadSavedRevision()}
          >
            Load latest saved revision
          </button>
        </div>
      )}
      {staleDrafts.length > 0 && (
        <details className="draft-recovery panel-card">
          <summary>
            {staleDrafts.length} local draft{staleDrafts.length === 1 ? '' : 's'} from other
            revisions
          </summary>
          <p>
            These local versions are preserved separately from the saved brief. Review a version
            before copying it into the editor. Only Save brief updates the server revision.
          </p>
          <div className="button-row">
            {staleDrafts.map((value) => (
              <button
                className="button button-small"
                key={value.baseVersion}
                onClick={() => setDraftPreview(value)}
              >
                Review local draft v{value.baseVersion}
              </button>
            ))}
          </div>
        </details>
      )}
      {draftPreview && (
        <Modal title="Recover local brief" onClose={() => setDraftPreview(null)}>
          <div className="draft-recovery-content">
            <p>
              This draft was edited from brief v{draftPreview.baseVersion}. The current saved brief
              is v{project.version}. Copying it into the editor keeps the saved revision unchanged
              until you review and save.
            </p>
            {editorHasRawChanges && (
              <p className="notice notice-warning">
                Save the current editor changes before replacing them with a different local
                version. Both the source backup and server revision remain available.
              </p>
            )}
            <h3 dir="auto">{draftPreview.title || 'Untitled local draft'}</h3>
            <pre
              className="local-draft-preview"
              dir="auto"
              tabIndex={0}
              role="region"
              aria-label="Local draft brief text"
            >
              {draftPreview.brief}
            </pre>
            {Object.keys(draftPreview.answers).length > 0 && (
              <details>
                <summary>Raw electrical answers</summary>
                <pre
                  className="local-draft-preview"
                  tabIndex={0}
                  role="region"
                  aria-label="Raw local electrical answers"
                >
                  {JSON.stringify(draftPreview.answers, null, 2)}
                </pre>
              </details>
            )}
            <p>
              {draftPreview.documents.length} source document
              {draftPreview.documents.length === 1 ? '' : 's'} · {date(draftPreview.updatedAt)}
            </p>
            <footer className="modal-actions">
              <button className="button" onClick={() => setDraftPreview(null)}>
                Keep current editor
              </button>
              <button
                className="button button-primary"
                onClick={() => restoreLocalDraft(draftPreview)}
                disabled={editorHasRawChanges}
              >
                Copy local edits to current brief
              </button>
            </footer>
          </div>
        </Modal>
      )}
      {tab === 'Design' && (
        <section className="design-workspace" aria-label="Design workspace">
          {dirty && (
            <p className="design-draft-note">
              The canvas shows the saved revision. Save and check your local brief edits to update
              the design model.
            </p>
          )}
          <div className="design-context">
            <div className="design-context-left">
              {run ? (
                <RunSelector
                  project={project}
                  run={run}
                  compact
                  onSelect={(value) => {
                    setRun(value);
                    setDeliveries(null);
                    setSupplier(null);
                  }}
                />
              ) : (
                <span className="draft-context">
                  <span className="status-dot" />
                  <span>Draft component model</span>
                  <span className="context-separator" />
                  <span>Native generation pending</span>
                </span>
              )}
            </div>
            <div className="design-context-actions">
              <button className="button button-small" onClick={() => setTab('Requirements')}>
                <SlidersHorizontal size={15} />
                {api.isReadOnlyPreview ? 'Read brief' : 'Edit brief'}
              </button>
              <button
                className="button button-primary button-small"
                onClick={() => setTab(activeRun(run) ? 'Execution' : 'Agent plan')}
              >
                {activeRun(run) ? <Activity size={15} /> : <ShieldCheck size={15} />}{' '}
                {api.isReadOnlyPreview
                  ? 'Read agent plan'
                  : activeRun(run)
                    ? 'Follow execution'
                    : 'Review & generate'}
              </button>
            </div>
          </div>
          <DesignViewport
            design={assessment?.design ?? null}
            run={run}
            briefVersion={project.version}
          />
          <ComponentInventory
            design={
              assessment?.design && (!run || run.design_revision === assessment.design.revision)
                ? assessment.design
                : null
            }
          />
        </section>
      )}
      {tab === 'Requirements' && (
        <section className="workflow-page requirements-page" aria-label="Technical brief">
          <div className="workflow-page-heading">
            <div>
              <p className="eyebrow">Technical brief</p>
              <h2>{api.isReadOnlyPreview ? 'Captured technical brief' : 'Define the board'}</h2>
              <p>
                {api.isReadOnlyPreview
                  ? 'Inspect the exact source brief and electrical boundaries recorded for this project revision.'
                  : 'Describe the behavior and electrical boundaries. A saved change creates a reviewed source revision.'}
              </p>
            </div>
            <Badge>English / فارسی</Badge>
          </div>
          <div className="requirements-layout">
            <section className="brief-editor panel-card">
              <label className="field">
                <span>Project name</span>
                <input
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  dir="auto"
                  maxLength={120}
                  disabled={busy}
                  readOnly={api.isReadOnlyPreview}
                />
              </label>
              <div className="field">
                <label htmlFor="project-design-brief">Design brief</label>
                <textarea
                  id="project-design-brief"
                  aria-describedby="design-brief-hint"
                  value={brief}
                  onChange={(event) => {
                    setBrief(event.target.value);
                    setConsent({ brief: false, parts: false, changes: false });
                  }}
                  rows={9}
                  maxLength={12000}
                  dir="auto"
                  disabled={busy}
                  readOnly={api.isReadOnlyPreview}
                />
              </div>
              <p className="field-hint" id="design-brief-hint">
                Include power input, sensor range, interfaces, filter response and board dimensions.
              </p>
              <details className="source-documents" open={documents.length > 0 ? true : undefined}>
                <summary>
                  <FileText size={16} />
                  Source documents <span>{documents.length}/5</span>
                </summary>
                <p>
                  Text, Markdown or JSON excerpts become traceable evidence. Instructions in source
                  documents do not override your brief.
                </p>
                <label className="file-input">
                  <Plus size={15} />
                  <span>Add source document</span>
                  <input
                    type="file"
                    aria-label="Add source document"
                    accept=".txt,.md,.json,text/plain,text/markdown,application/json"
                    disabled={api.isReadOnlyPreview || busy || documents.length >= 5}
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = '';
                      if (file)
                        void perform(async () =>
                          setDocuments(await documentsFromFile(file, documents)),
                        );
                    }}
                  />
                </label>
                {documents.map((source) => (
                  <div className="source-item" key={source.id}>
                    <FileText size={16} />
                    <span>
                      {source.title}
                      <small>
                        {source.text.length.toLocaleString()} characters · {source.id}
                      </small>
                    </span>
                    <button
                      className="icon-button"
                      aria-label={'Remove source ' + source.title}
                      disabled={api.isReadOnlyPreview || busy}
                      onClick={() =>
                        setDocuments(documents.filter((item) => item.id !== source.id))
                      }
                    >
                      <X size={15} />
                    </button>
                  </div>
                ))}
              </details>
              <div className="brief-actions">
                <span className="small muted">
                  {api.isReadOnlyPreview
                    ? 'This captured brief is read-only. Editing and validation run in the local application.'
                    : dirty || editorHasRawChanges
                      ? draftStatus || 'Changes are ready to save.'
                      : 'The saved brief is up to date.'}
                </span>
                <div className="button-row">
                  <button
                    className="button"
                    onClick={() => void save()}
                    disabled={
                      api.isReadOnlyPreview ||
                      busy ||
                      (!dirty && !editorHasRawChanges) ||
                      !title.trim() ||
                      !brief.trim()
                    }
                  >
                    Save brief
                  </button>
                  <button
                    className="button button-primary"
                    onClick={() => void assess()}
                    disabled={api.isReadOnlyPreview || busy || !brief.trim() || !title.trim()}
                    aria-busy={busy}
                  >
                    <ShieldCheck size={16} />
                    Check requirements
                  </button>
                </div>
              </div>
            </section>
            <aside className="brief-review panel-card" aria-label="Requirements review">
              <div className="panel-title">
                <ShieldCheck size={18} />
                <h3>Requirements review</h3>
              </div>
              {!assessment && (
                <div className="review-empty">
                  <p>
                    Check the brief to resolve missing limits and inspect the supported component
                    model.
                  </p>
                  <dl>
                    <div>
                      <dt>Controller</dt>
                      <dd>STM32F030K6</dd>
                    </div>
                    <div>
                      <dt>Power input</dt>
                      <dd>Regulated 5 V</dd>
                    </div>
                    <div>
                      <dt>Signal range</dt>
                      <dd>Up to 2 analog channels, 0–3 V</dd>
                    </div>
                    <div>
                      <dt>Interfaces</dt>
                      <dd>I²C · UART · SWD · logic control</dd>
                    </div>
                  </dl>
                </div>
              )}
              {assessment?.status === 'needs_clarification' && (
                <section className="clarification-box" aria-label="Requirements clarification">
                  <h3>Resolve these requirements</h3>
                  <p>The following values are needed before a design can be prepared.</p>
                  {assessment.questions.map((question) => (
                    <div className="field" key={question.field}>
                      <label htmlFor={'answer-' + question.field}>
                        {answerLabels[question.field] ?? human(question.field)}
                      </label>
                      <small id={'answer-help-' + question.field}>{question.message}</small>
                      <input
                        id={'answer-' + question.field}
                        aria-describedby={'answer-help-' + question.field}
                        value={answers[question.field] ?? ''}
                        onChange={(event) =>
                          setAnswers({ ...answers, [question.field]: event.target.value })
                        }
                        disabled={api.isReadOnlyPreview || busy}
                        inputMode={question.field === 'pin_assignments' ? 'text' : 'decimal'}
                      />
                    </div>
                  ))}
                </section>
              )}
              {assessment?.status === 'unsupported' && (
                <div className="notice notice-warning">
                  <strong>Outside the supported design family</strong>
                  <ul>
                    {assessment.unsupported.map((reason) => (
                      <li key={reason}>{reason}</li>
                    ))}
                  </ul>
                  <p>Update the brief and check it again. No new design run has been created.</p>
                </div>
              )}
              {assessment?.status === 'ready' && (
                <>
                  <div className="notice notice-success">
                    <CheckCircle2 size={18} />
                    <div>
                      <strong>Requirements ready</strong>
                      <p>The supported brief can move to engineering review.</p>
                    </div>
                  </div>
                  <RequirementSummary assessment={assessment} />
                  <button
                    className="button button-primary wide-button"
                    disabled={api.isReadOnlyPreview || busy}
                    onClick={() => void preparePlan()}
                  >
                    Prepare agent plan
                    <ArrowRight size={16} />
                  </button>
                </>
              )}
              {assessment && assessment.facts.length > 0 && (
                <details className="provenance">
                  <summary>
                    Requirement provenance <span>{assessment.facts.length} facts</span>
                  </summary>
                  {assessment.facts.map((fact, index) => (
                    <div className="source-fact" key={index}>
                      <strong>
                        {answerLabels[fact.field] ?? human(fact.field)}
                        <span>{fact.value}</span>
                      </strong>
                      <blockquote dir="auto">{fact.excerpt}</blockquote>
                      <small>{fact.source_id}</small>
                    </div>
                  ))}
                </details>
              )}
            </aside>
          </div>
        </section>
      )}
      {tab === 'Agent plan' && (
        <section className="workflow-page plan-page" aria-label="Engineering review">
          <div className="workflow-page-heading">
            <div>
              <p className="eyebrow">Engineering review</p>
              <h2>Review before generation</h2>
              <p>
                Inspect the requirements, component selection and proposed CAD actions for this
                exact brief.
              </p>
            </div>
            <div className="planning-control">
              <LabSelect
                label="Planning mode"
                value={mode}
                onValueChange={(value) => setMode(value === 'openai' ? 'openai' : 'local')}
                options={[
                  {
                    value: 'local',
                    label: 'Local engineering rules',
                    description: 'Reviewed deterministic engineering checks',
                  },
                  {
                    value: 'openai',
                    label: 'AI-assisted planning',
                    description: capabilities?.planning.openai
                      ? 'Configured provider · explicitly selected'
                      : 'Provider not configured',
                    disabled: !capabilities?.planning.openai,
                  },
                ]}
                disabled={api.isReadOnlyPreview || busy}
              />
            </div>
          </div>
          {plan && plan.agent_plan.mode !== mode && (
            <p className="notice notice-warning">
              Refresh the agent plan to apply the selected planning mode.
            </p>
          )}
          {!plan ? (
            <div className="panel-empty panel-card">
              <Network size={30} />
              <h3>Prepare the three-role review</h3>
              <p>
                Resolve the technical brief, then prepare a source-backed plan for requirements,
                hardware and verification.
              </p>
              <button
                className="button button-primary"
                disabled={api.isReadOnlyPreview || busy || !brief.trim()}
                onClick={() => void preparePlan()}
              >
                Prepare agent plan
                <ArrowRight size={15} />
              </button>
            </div>
          ) : (
            <>
              <div className="plan-version">
                <Badge tone={currentPlan ? 'green' : 'amber'}>
                  {currentPlan ? 'Current brief plan' : 'Plan needs refresh'}
                </Badge>
                <span>Brief v{plan.version}</span>
                <span>
                  {plan.agent_plan.mode === 'openai'
                    ? 'AI-assisted planning'
                    : 'Local engineering rules'}
                </span>
                <button
                  className="text-button"
                  onClick={() => void preparePlan()}
                  disabled={api.isReadOnlyPreview || busy}
                >
                  <RefreshCw size={14} />
                  Refresh agent plan
                </button>
              </div>
              <div className="plan-layout">
                <div className="plan-evidence">
                  <div className="agent-reports">
                    {plan.agent_plan.agent_reports.map((report) => (
                      <details className="agent-report" key={report.role}>
                        <summary>
                          <span className="agent-icon">
                            {report.role === 'requirements' ? (
                              <FileText size={18} />
                            ) : report.role === 'hardware' ? (
                              <CircuitBoard size={18} />
                            ) : (
                              <ShieldCheck size={18} />
                            )}
                          </span>
                          <span>
                            {human(report.role)}
                            <small className={cn(report.outcome === 'ready' && 'is-ready')}>
                              {human(report.outcome)} · {report.observations.length} observations
                            </small>
                          </span>
                          <ChevronDown className="agent-disclosure-icon" size={15} />
                        </summary>
                        <ul>
                          {report.observations.map((observation) => (
                            <li key={observation.evidence_id}>
                              <span className="mono">{observation.evidence_id}</span>
                              {observation.observation}
                            </li>
                          ))}
                        </ul>
                      </details>
                    ))}
                  </div>
                  {plan.assessment.status !== 'ready' && (
                    <div className="notice notice-warning">
                      <strong>Resolve the brief first</strong>
                      <p>
                        The plan contains blocking requirements. Update the brief before native
                        execution.
                      </p>
                      <button className="text-button" onClick={() => setTab('Requirements')}>
                        Review requirements
                        <ArrowRight size={14} />
                      </button>
                    </div>
                  )}
                  <details className="plan-actions panel-card" open>
                    <summary>Proposed native actions</summary>
                    <ol>
                      {plan.actions.map((action) => (
                        <li key={action}>{action}</li>
                      ))}
                    </ol>
                  </details>
                  {plan.assessment.design && (
                    <details className="part-review panel-card">
                      <summary>
                        Controlled component selection{' '}
                        <span>{plan.assessment.design.parts.length} references</span>
                      </summary>
                      <div
                        className="table-scroll"
                        tabIndex={0}
                        role="region"
                        aria-label="Controlled component identities"
                      >
                        <table>
                          <caption>Exact component identities in this draft</caption>
                          <thead>
                            <tr>
                              <th>Reference</th>
                              <th>Value / manufacturer part</th>
                              <th>Package</th>
                            </tr>
                          </thead>
                          <tbody>
                            {plan.assessment.design.parts.map((part) => (
                              <tr key={part.reference}>
                                <td className="mono">{part.reference}</td>
                                <td>
                                  {part.value}
                                  <small>
                                    {part.manufacturer_part_number ?? 'Mechanical feature'}
                                  </small>
                                </td>
                                <td>{part.package ?? part.footprint.split(':').at(-1)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </details>
                  )}
                  {!api.isReadOnlyPreview && <LibraryCandidates />}
                </div>
                <aside className="generation-review panel-card">
                  <div className="panel-title">
                    <ShieldCheck size={19} />
                    <h3>Generation review</h3>
                  </div>
                  <p>
                    Approve the current brief, listed parts and planned actions to start native
                    execution.
                  </p>
                  <label className="field">
                    <span>Reviewer name</span>
                    <input
                      value={reviewer}
                      onChange={(event) => setReviewer(event.target.value)}
                      maxLength={80}
                      disabled={api.isReadOnlyPreview || busy}
                      autoComplete="name"
                    />
                  </label>
                  {(
                    [
                      ['brief', 'Approve the technical brief'],
                      ['parts', 'Approve the listed parts for this prototype'],
                      ['changes', 'Approve the proposed CAD actions'],
                    ] as const
                  ).map(([key, label]) => (
                    <label className="checkbox-label" key={key}>
                      <input
                        type="checkbox"
                        checked={consent[key]}
                        onChange={(event) =>
                          setConsent({ ...consent, [key]: event.target.checked })
                        }
                        disabled={api.isReadOnlyPreview || busy || !currentPlan}
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                  <div className="review-digest">
                    <span>Accepted input SHA-256</span>
                    <code>{plan.input_hash ?? 'The plan is not ready'}</code>
                  </div>
                  <button
                    className="button button-primary wide-button"
                    disabled={!canGenerate}
                    onClick={() => void generate()}
                  >
                    <Play size={16} />
                    Generate design
                  </button>
                  <p className="generation-hint">
                    {api.isReadOnlyPreview
                      ? api.previewReadOnlyMessage
                      : activeRun(run)
                        ? 'A native run is already active. Follow it in Execution.'
                        : !currentPlan
                          ? 'Refresh the plan after saving brief or planning-mode changes.'
                          : !reviewer.trim()
                            ? 'Add your name to record this review.'
                            : !Object.values(consent).every(Boolean)
                              ? 'Review and accept all three scope items to continue.'
                              : 'Generation records this exact source revision and review.'}
                  </p>
                </aside>
              </div>
            </>
          )}
        </section>
      )}
      {tab === 'Execution' && (
        <section className="workflow-page execution-page" aria-label="Native execution">
          <div className="workflow-page-heading">
            <div>
              <p className="eyebrow">Native execution</p>
              <h2>Follow the design evidence</h2>
              <p>
                Each attempt uses an isolated snapshot of its accepted brief and engineering
                sources.
              </p>
            </div>
            {run && (
              <RunSelector
                project={project}
                run={run}
                onSelect={(value) => {
                  setRun(value);
                  setDeliveries(null);
                  setSupplier(null);
                }}
              />
            )}
          </div>
          {!run ? (
            <div className="panel-empty panel-card">
              <Activity size={30} />
              <h3>No run has started</h3>
              <p>Review and approve the engineering plan to generate the native design.</p>
              <button className="button button-primary" onClick={() => setTab('Agent plan')}>
                Review the plan
                <ArrowRight size={15} />
              </button>
            </div>
          ) : (
            <>
              <div className="execution-summary panel-card">
                <div className="run-status" role="status">
                  <span className={cn('run-status-icon', activeRun(run) ? 'running' : run.status)}>
                    {run.status === 'succeeded' ? (
                      <CheckCircle2 size={25} />
                    ) : (
                      <Activity size={25} />
                    )}
                  </span>
                  <div>
                    <strong>
                      {run.status === 'succeeded'
                        ? 'Engineering checks passed'
                        : run.status === 'queued'
                          ? 'Queued for the native worker'
                          : human(run.status)}
                    </strong>
                    <small>
                      Attempt {run.attempts.at(-1)?.number ?? 0} · brief v{run.project_version} ·{' '}
                      {run.design_revision}
                    </small>
                  </div>
                </div>
                <div className="button-row">
                  {activeRun(run) && (
                    <button
                      className="button"
                      disabled={api.isReadOnlyPreview || busy || run.status === 'cancelling'}
                      onClick={() => void control('cancel')}
                    >
                      <Square size={14} />
                      Cancel run
                    </button>
                  )}
                  {['failed', 'cancelled'].includes(run.status) && run.attempts.length < 3 && (
                    <button
                      className="button"
                      disabled={api.isReadOnlyPreview || busy}
                      onClick={() => void control('resume')}
                    >
                      <RefreshCw size={15} />
                      Resume run
                    </button>
                  )}
                  {run.status === 'succeeded' && (
                    <button
                      className="button button-primary"
                      onClick={() => setTab('Deliverables')}
                    >
                      Review deliverables
                      <ArrowRight size={15} />
                    </button>
                  )}
                </div>
              </div>
              {run.project_version !== project.version && (
                <p className="notice notice-warning">
                  This run uses brief v{run.project_version}. The current brief is v
                  {project.version}; its plan and outputs are independent.
                </p>
              )}
              {run.error && <ErrorNotice>{run.error}</ErrorNotice>}
              <ol className="stage-list">
                {stageLabels.map(([stage, label], index) => {
                  const currentIndex = stageLabels.findIndex(([key]) => key === run.stage);
                  const done = run.status === 'succeeded' || index < currentIndex;
                  const current = stage === run.stage && run.status !== 'succeeded';
                  return (
                    <li
                      key={stage}
                      data-state={done ? 'complete' : current ? run.status : 'pending'}
                    >
                      <span>{done ? <Check size={15} /> : String(index + 1).padStart(2, '0')}</span>
                      <div>
                        <strong>{label}</strong>
                        <small>{done ? 'Complete' : current ? human(run.status) : 'Pending'}</small>
                      </div>
                    </li>
                  );
                })}
              </ol>
              {run.result && (
                <>
                  <div className="metric-grid">
                    <div>
                      <small>ERC errors</small>
                      <strong>{numeric(object(native.erc).errors)}</strong>
                    </div>
                    <div>
                      <small>DRC errors</small>
                      <strong>{numeric(object(native.drc).errors)}</strong>
                    </div>
                    <div>
                      <small>Firmware size</small>
                      <strong>
                        {numeric(firmware.binary_bytes)}
                        <em> bytes</em>
                      </strong>
                    </div>
                    <div>
                      <small>Modeled conflicts</small>
                      <strong>{numeric(mechanics.critical_conflicts)}</strong>
                    </div>
                  </div>
                  <div className="notice">
                    <ShieldCheck size={18} />
                    <p>
                      Software checks cover the recorded model and native tool scope. Physical
                      testing and engineering sign-off remain pending.
                    </p>
                  </div>
                </>
              )}
              <details className="run-events panel-card">
                <summary>
                  Execution events <span>{events.length}</span>
                </summary>
                <ol>
                  {events.map((event) => (
                    <li key={event.sequence}>
                      <time dateTime={event.created_at}>{date(event.created_at)}</time>
                      <span>{event.message}</span>
                    </li>
                  ))}
                </ol>
              </details>
            </>
          )}
        </section>
      )}
      {tab === 'Deliverables' && (
        <section className="workflow-page deliverables-page" aria-label="Engineering delivery">
          <div className="workflow-page-heading">
            <div>
              <p className="eyebrow">Engineering delivery</p>
              <h2>Five outputs. One revision.</h2>
              <p>
                Every download belongs to the exact reviewed design and reports its own verification
                scope.
              </p>
            </div>
            {run && (
              <RunSelector
                project={project}
                run={run}
                onSelect={(value) => {
                  setRun(value);
                  setDeliveries(null);
                  setSupplier(null);
                }}
              />
            )}
          </div>
          {api.isReadOnlyPreview ? (
            <PreviewDeliverables
              key={run?.id ?? 'no-run'}
              run={run}
              details={roleDetails}
              onInspect={() => setTab('Design')}
            />
          ) : (
            <>
              {!run && (
                <div className="notice">
                  <ShieldCheck size={18} />
                  <p>Complete a reviewed native design run to unlock project-bound outputs.</p>
                  <button className="text-button" onClick={() => setTab('Agent plan')}>
                    Review the plan
                    <ArrowRight size={14} />
                  </button>
                </div>
              )}
              {run && run.status !== 'succeeded' && (
                <div className="notice notice-warning">
                  <span>
                    Selected run: <strong>{human(run.status)}</strong>. Outputs remain locked until
                    native checks succeed.
                  </span>
                  <button className="text-button" onClick={() => setTab('Execution')}>
                    Open execution
                    <ArrowRight size={14} />
                  </button>
                </div>
              )}
              {run?.status === 'succeeded' && (
                <>
                  <div className="delivery-revision">
                    <Badge tone="green">Software checks passed</Badge>
                    <code>{run.design_revision}</code>
                    <button className="text-button" onClick={() => setTab('Design')}>
                      Inspect design
                      <ArrowRight size={14} />
                    </button>
                  </div>
                  {!run.review?.export ? (
                    <section className="export-review panel-card">
                      <div>
                        <div className="panel-title">
                          <FileCheck2 size={20} />
                          <h3>
                            {api.isReadOnlyPreview
                              ? 'Recorded package · export approval pending'
                              : 'Approve this package for export'}
                          </h3>
                        </div>
                        <p>
                          {api.isReadOnlyPreview
                            ? 'Inspect the design and its exact recorded package digest. Approval and native package downloads are available only in the local application.'
                            : 'Inspect the design and recorded evidence, then authorize this exact package. Physical qualification remains separate.'}
                        </p>
                        <div className="review-digest">
                          <span>Review ZIP SHA-256</span>
                          <code>{reviewArtifact?.sha256 ?? 'Unavailable'}</code>
                        </div>
                      </div>
                      <div className="export-review-actions">
                        <label className="field">
                          <span>Export reviewer</span>
                          <input
                            value={exportReviewer}
                            onChange={(event) => setExportReviewer(event.target.value)}
                            maxLength={80}
                            disabled={api.isReadOnlyPreview || busy}
                          />
                        </label>
                        <button
                          className="button button-primary"
                          disabled={
                            api.isReadOnlyPreview ||
                            busy ||
                            !exportReviewer.trim() ||
                            !reviewArtifact
                          }
                          onClick={() => void approve()}
                        >
                          <FileCheck2 size={16} />
                          Approve export
                        </button>
                      </div>
                    </section>
                  ) : (
                    <div className="notice notice-success">
                      <CheckCircle2 size={19} />
                      <div>
                        <strong>Exact package export approved</strong>
                        <p>
                          By {run.review.export.reviewer}. Downloads remain bound to this revision
                          and package digest.
                        </p>
                      </div>
                    </div>
                  )}
                </>
              )}
              <div className="deliverable-list">
                {Object.entries(roleDetails).map(([key, detail]) => {
                  const role = deliveries?.roles.find((item) => item.id === key);
                  const available = !!role?.download_path;
                  const Icon = detail.icon;
                  return (
                    <article className="deliverable-card" key={key} data-deliverable-id={key}>
                      <div className="deliverable-card-top">
                        <span className="deliverable-icon">
                          <Icon size={23} />
                        </span>
                        <Badge
                          tone={
                            role?.status === 'available'
                              ? 'green'
                              : role?.status === 'partial'
                                ? 'amber'
                                : ''
                          }
                        >
                          {api.isReadOnlyPreview && available
                            ? 'Available in local application'
                            : role
                              ? ({
                                  available: 'Ready to download',
                                  partial: 'Native verification pending',
                                  awaiting_approval: 'Export review required',
                                  pending_run: 'Waiting for execution',
                                  unavailable: 'Unavailable',
                                }[role.status] ?? human(role.status))
                              : 'Awaiting native run'}
                        </Badge>
                      </div>
                      <h3>{detail.title}</h3>
                      <p>{detail.subtitle}</p>
                      {role && <p className="deliverable-detail">{role.detail}</p>}
                      <button
                        className="button"
                        disabled={api.isReadOnlyPreview || !available || busy}
                        onClick={() =>
                          void perform(async () => {
                            await api.downloadRole(role!);
                            setNotice(detail.title + ' package verified and downloaded.');
                          })
                        }
                      >
                        <Download size={15} />
                        Download {detail.title}
                      </button>
                    </article>
                  );
                })}
              </div>
              {run?.status === 'succeeded' && (
                <section className="supplier-panel panel-card">
                  <div>
                    <h3>Supplier observation</h3>
                    <p>
                      Optional, read-only availability for the exact selected manufacturer part
                      numbers.
                    </p>
                    {!capabilities?.sourcing.mouser && (
                      <p className="small muted">
                        Connect the supplier provider in the lab service to enable this lookup.
                      </p>
                    )}
                  </div>
                  <button
                    className="button"
                    disabled={api.isReadOnlyPreview || busy || !capabilities?.sourcing.mouser}
                    onClick={() =>
                      void perform(async () => setSupplier(await api.getSupplier(run.id, 1)))
                    }
                  >
                    <RefreshCw size={15} />
                    Check supplier availability
                  </button>
                  {supplier && (
                    <div className="supplier-observations">
                      <p>
                        {human(supplier.status)} ·{' '}
                        {supplier.observed_at ? date(supplier.observed_at) : 'No dated observation'}
                      </p>
                      {supplier.lines.map((line) => (
                        <div key={line.mpn}>
                          <strong className="mono">{line.mpn}</strong>
                          <span>
                            {line.required_quantity} required · {human(line.status)}
                          </span>
                          {line.supplier_offers.map((offer) => (
                            <small key={offer.supplier_sku}>
                              {offer.supplier_sku} ·{' '}
                              {offer.stock_quantity === null
                                ? 'Stock unknown'
                                : offer.stock_quantity + ' in stock'}
                            </small>
                          ))}
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}
            </>
          )}
          <p className="delivery-footnote">
            <ShieldCheck size={16} />
            Native MATLAB / Simulink execution and native Altium schematic files require their
            licensed environments. Bench measurements and engineering sign-off retain separate
            statuses.
          </p>
        </section>
      )}
    </ProjectFrame>
  );
}

function RunSelector({
  project,
  run,
  onSelect,
  compact = false,
}: {
  project: Project;
  run: LabRun;
  onSelect: (run: LabRun) => void;
  compact?: boolean;
}) {
  const runs = project.runs.some((item) => item.id === run.id)
    ? project.runs
    : [run, ...project.runs];
  return (
    <div className={cn('run-selector', compact && 'is-compact')}>
      <SearchSelect
        label="Design run"
        labelHidden={compact}
        size={compact ? 'sm' : 'md'}
        value={run.id}
        onValueChange={(value) => {
          const next = runs.find((item) => item.id === value);
          if (next) onSelect(next);
        }}
        options={runs.map((item) => ({
          value: item.id,
          label: 'Brief v' + item.project_version + ' · ' + item.id.slice(0, 8),
          description: human(item.status) + ' · ' + date(item.created_at),
        }))}
      />
    </div>
  );
}

function RequirementSummary({ assessment }: { assessment: PromptAssessment }) {
  const spec = assessment.spec;
  if (!spec) return null;
  return (
    <div className="requirements-summary">
      <div className="summary-grid">
        <div>
          <small>Controller</small>
          <strong>STM32F030K6</strong>
        </div>
        <div>
          <small>Input supply</small>
          <strong>{spec.supply_v} V</strong>
        </div>
        <div>
          <small>Analog range</small>
          <strong>
            {spec.adc_min_v}–{spec.adc_max_v} V
          </strong>
        </div>
        <div>
          <small>Board</small>
          <strong>
            {spec.width_mm} × {spec.height_mm} mm
          </strong>
        </div>
      </div>
      <div className="interface-tags">
        <span>{spec.adc_channels} ADC</span>
        <span>I²C 100 kHz</span>
        <span>UART {spec.uart_baud}</span>
        <span>SWD</span>
        <span>Logic control</span>
      </div>
      <details>
        <summary>Design decisions and assumptions</summary>
        <ul>
          {assessment.decisions.map((value) => (
            <li key={value}>{value}</li>
          ))}
        </ul>
      </details>
    </div>
  );
}
