'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronRight,
  CircuitBoard,
  Download,
  FileCheck2,
  FileText,
  FolderOpen,
  Layers3,
  LoaderCircle,
  Network,
  Play,
  Plus,
  RefreshCw,
  Settings2,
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
} from './api';
import type { PromptAnswers, SourceDocument } from './engine-contracts.generated';
import { DesignViewport } from './DesignViewport';
import { samePromptRequest } from './prompt-state';
import { LibraryCandidates, ReviewedSkill } from './LibraryCandidates';

const exampleBrief =
  'Design an STM32F030K6 sensor and control board with a regulated 5 V supply, 1 analog input from 0 to 3.0 V, a nominal filter cutoff of 160 Hz, I2C at 100 kHz, UART at 9600 baud, SWD and one logic control output. Board size 80 x 55 mm.';
const tabs = ['Requirements', 'Agent plan', 'Execution', 'Deliverables'] as const;
type Tab = (typeof tabs)[number];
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
      title: 'Design',
      subtitle: 'KiCad project, schematic, PCB and manufacturing files',
      icon: CircuitBoard,
    },
    simulate: {
      title: 'Simulate',
      subtitle: 'Circuit evidence and MATLAB / Simulink model builder',
      icon: Activity,
    },
    schematic: {
      title: 'Schematic',
      subtitle: 'Altium import handoff and connectivity evidence',
      icon: Network,
    },
    'boq-bom': {
      title: 'BOQ / BOM',
      subtitle: 'FreeCAD enclosure, STEP / STL and component lists',
      icon: Layers3,
    },
    'test-debug': {
      title: 'Test & Debug',
      subtitle: 'Verification reports, firmware and board-test records',
      icon: FileCheck2,
    },
  };
const activeRun = (run: LabRun | null) =>
  !!run && ['queued', 'running', 'cancelling'].includes(run.status);
const message = (reason: unknown) =>
  reason instanceof Error ? reason.message : 'The request could not be completed.';
const human = (value: string) => value.replaceAll('_', ' ').replace(/^\w/, (c) => c.toUpperCase());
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
  window.addEventListener('popstate', onChange);
  return () => window.removeEventListener('popstate', onChange);
}
function currentProject() {
  return new URL(window.location.href).searchParams.get('project') || '';
}
function navigate(id = '') {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set('project', id);
  else url.searchParams.delete('project');
  window.history.pushState(null, '', url);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

function Badge({ children, tone = '' }: { children: React.ReactNode; tone?: string }) {
  return <span className={'status-badge ' + tone}>{children}</span>;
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
  const [capabilities, setCapabilities] = useState<Capabilities | null>(null);
  const [loading, setLoading] = useState(true);
  const [connectionError, setConnectionError] = useState('');
  const [creating, setCreating] = useState(false);
  const [settings, setSettings] = useState(false);
  const refresh = useCallback(async () => {
    try {
      const [items, caps] = await Promise.all([api.listProjects(), api.getCapabilities()]);
      setProjects(items);
      setCapabilities(caps);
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
  return (
    <div className="lab-shell">
      <a className="skip-link" href="#lab-main">
        Skip to project
      </a>
      <aside className="lab-sidebar" aria-label="Lab navigation">
        <button className="brand" onClick={() => navigate()}>
          <span className="brand-symbol">
            <CircuitBoard size={23} />
          </span>
          <span>
            Board Factory<small>AI Electronics Lab</small>
          </span>
        </button>
        <button className="button button-primary new-project" onClick={() => setCreating(true)}>
          <Plus size={17} />
          New project
        </button>
        <button
          className={'sidebar-link ' + (!selected ? 'selected' : '')}
          onClick={() => navigate()}
        >
          <FolderOpen size={17} />
          Projects<span className="sidebar-count">{loading ? '—' : projects.length}</span>
        </button>
        <div className="sidebar-section-label">Recent projects</div>
        <nav className="project-nav" aria-label="Recent projects">
          {projects.slice(0, 8).map((project) => (
            <button
              key={project.id}
              onClick={() => navigate(project.id)}
              className={'project-nav-item ' + (project.id === selected ? 'selected' : '')}
            >
              <span className="project-dot" />
              <span>
                {project.title}
                <small>Brief v{project.version}</small>
              </span>
              <ChevronRight size={13} />
            </button>
          ))}
          {!loading && !connectionError && !projects.length && (
            <p className="sidebar-empty">Your design projects will appear here.</p>
          )}
        </nav>
        <footer className="sidebar-footer">
          <button className="sidebar-link" onClick={() => setSettings(true)}>
            <Settings2 size={17} />
            Lab capabilities
          </button>
          <div className="connection-status">
            <span
              className={
                'connection-dot ' + (connectionError ? 'offline' : loading ? 'loading' : 'online')
              }
            />
            <span>
              {loading
                ? 'Connecting to lab'
                : connectionError
                  ? 'Service offline'
                  : 'Local lab connected'}
            </span>
          </div>
          <small>Persistent projects · native execution</small>
        </footer>
      </aside>
      <main id="lab-main" className={'lab-main ' + (selected ? 'project-main' : '')}>
        <div className="topbar">
          <span className="topbar-title">
            <Network size={15} />
            Engineering workspace
          </span>
          <span className="topbar-scope">
            STM32 sensor & control
            <span className="topbar-divider" />
            <span>Open-source toolchain</span>
          </span>
          <button
            className="icon-button mobile-capabilities"
            aria-label="Lab capabilities"
            onClick={() => setSettings(true)}
          >
            <Settings2 size={18} />
          </button>
        </div>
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
            loading={loading}
            error={connectionError}
            onRetry={refresh}
            onCreate={() => setCreating(true)}
          />
        )}
      </main>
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
  loading,
  error,
  onRetry,
  onCreate,
}: {
  projects: ProjectSummary[];
  loading: boolean;
  error: string;
  onRetry: () => Promise<void>;
  onCreate: () => void;
}) {
  return (
    <div className="dashboard">
      <header className="dashboard-intro">
        <div>
          <p className="eyebrow">From an idea to an engineering package</p>
          <h1>AI Electronics Lab</h1>
          <p className="lead">
            Describe a board. Resolve the requirements.
            <br />
            Review the design and follow its evidence to delivery.
          </p>
        </div>
        <div className="lab-identity" aria-hidden="true">
          <div className="identity-grid" />
          <div className="identity-chip">
            <CircuitBoard size={52} strokeWidth={1.1} />
            <span>STM32</span>
            <small>SENSOR / CONTROL</small>
          </div>
          <span className="identity-node node-a" />
          <span className="identity-node node-b" />
          <span className="identity-node node-c" />
        </div>
      </header>
      <div className="journey-strip" aria-label="Design workflow">
        {[
          ['01', 'Requirements', 'A traceable technical brief'],
          ['02', 'Engineering plan', 'Three specialist roles'],
          ['03', 'Native execution', 'Real tools and recorded checks'],
          ['04', 'Five deliverables', 'A reviewed design revision'],
        ].map(([n, title, detail]) => (
          <div key={n}>
            <span>{n}</span>
            <div>
              <strong>{title}</strong>
              <small>{detail}</small>
            </div>
          </div>
        ))}
      </div>
      <section className="projects-section" aria-labelledby="projects-title">
        <div className="section-heading">
          <div>
            <p className="eyebrow">Your lab</p>
            <h2 id="projects-title">Your projects</h2>
          </div>
          <span className="muted">
            {loading
              ? 'Loading projects…'
              : !error
                ? projects.length + ' saved project' + (projects.length === 1 ? '' : 's')
                : 'Connection required'}
          </span>
        </div>
        {error ? (
          <div className="connection-card">
            <ErrorNotice>{error}</ErrorNotice>
            <p>
              Projects live in the local lab service. Connect it to create designs and resume saved
              work.
            </p>
            <button className="button" onClick={() => void onRetry()}>
              <RefreshCw size={16} />
              Retry connection
            </button>
            <details>
              <summary>Starting the local lab</summary>
              <p>
                From the project folder, run <code>npm run dev</code>. The application, API and
                worker run together.
              </p>
            </details>
          </div>
        ) : loading ? (
          <div className="project-grid" aria-busy="true">
            {[0, 1, 2].map((i) => (
              <div className="project-skeleton" key={i} />
            ))}
          </div>
        ) : projects.length ? (
          <div className="project-grid">
            {projects.map((project) => (
              <button
                className="project-card"
                key={project.id}
                onClick={() => navigate(project.id)}
              >
                <div className="project-card-top">
                  <span className="project-card-icon">
                    <CircuitBoard size={23} />
                  </span>
                  <Badge
                    tone={
                      ['running', 'queued'].includes(project.state)
                        ? 'blue'
                        : project.state === 'succeeded'
                          ? 'green'
                          : ''
                    }
                  >
                    {human(project.state)}
                  </Badge>
                </div>
                <h3>{project.title}</h3>
                <p>STM32 sensor and control</p>
                <div className="project-card-bottom">
                  <span>Brief v{project.version}</span>
                  <time dateTime={project.updated_at}>{date(project.updated_at)}</time>
                  <ArrowRight size={16} />
                </div>
              </button>
            ))}
          </div>
        ) : (
          <div className="empty-projects">
            <span className="empty-project-icon">
              <CircuitBoard size={33} />
            </span>
            <h3>Start with the board you need.</h3>
            <p>
              A project keeps its brief, agent plan, design runs and five deliverables together.
            </p>
            <button className="button button-primary" onClick={onCreate}>
              Create your first project
              <ArrowRight size={16} />
            </button>
            <div className="scope-line">
              STM32F030K6 · regulated 5 V · 1–2 analog channels · I²C / UART / SWD
            </div>
          </div>
        )}
      </section>
      <div className="dashboard-note">
        <ShieldCheck size={18} />
        <p>
          Software checks, simulation and measured hardware evidence keep distinct statuses.
          Engineering sign-off remains a separate review.
        </p>
      </div>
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
            disabled={busy}
          />
        </label>
        <label className="field">
          <span>Design brief</span>
          <textarea
            rows={7}
            dir="auto"
            maxLength={12000}
            value={brief}
            onChange={(e) => setBrief(e.target.value)}
            placeholder="Describe power, sensors, interfaces, input range and board dimensions…"
            required
            disabled={busy}
          />
        </label>
        <button
          className="text-button"
          type="button"
          disabled={busy}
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
          <button className="button" type="button" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            className="button button-primary"
            type="submit"
            disabled={busy || !title.trim() || !brief.trim()}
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
    <Modal title="Lab capabilities" onClose={onClose}>
      <div className="capabilities-content">
        {error && <ErrorNotice>{error}</ErrorNotice>}
        {value ? (
          <>
            <p className="muted">
              The open-source STM32 toolchain is the default execution path. Optional integrations
              keep their own readiness and verification states.
            </p>
            <div className="capability-row">
              <span>
                <strong>Local engineering worker</strong>
                <small>Persistent native design runs</small>
              </span>
              <Badge tone={value.execution.worker_connected ? 'green' : 'amber'}>
                {value.execution.worker_connected ? 'Connected' : 'Waiting for worker'}
              </Badge>
            </div>
            <div className="capability-tools">
              {value.execution.tools.map((tool) => (
                <div key={tool.id}>
                  <span className={'tool-indicator ' + (tool.available ? 'ready' : '')} />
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
  const [tab, setTab] = useState<Tab>('Requirements');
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
  const runId = run?.id;
  const runStatus = run?.status;
  const exportSha = run?.review?.export?.sha256;
  const runIsActive = activeRun(run);
  const syncProject = useCallback((value: Project, syncDraft = false) => {
    setProject(value);
    setAssessment(value.assessment);
    setPlan(value.plan);
    if (syncDraft) {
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
        setRun(value.runs[0] ?? null);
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
        if (activeRun(fresh)) timer = setTimeout(poll, 1500);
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
  async function saveIfDirty() {
    if (!project) throw new Error('Load the project first.');
    if (!dirty) return project;
    const saved = await api.saveProject(id, project.version, title.trim(), draftRequest());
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
      await saveIfDirty();
      setNotice('The brief is saved as a project revision.');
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
      <div className="project-loading">
        <LoaderCircle className="spin" size={25} />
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
  const currentPlan =
    !dirty &&
    plan?.version === project.version &&
    plan.agent_plan.mode === mode &&
    plan.assessment.status === 'ready' &&
    !!plan.input_hash;
  const canGenerate =
    currentPlan && reviewer.trim().length > 0 && Object.values(consent).every(Boolean) && !busy;
  const native = object(run?.result?.stages.native_design);
  const firmware = object(run?.result?.stages.firmware);
  const mechanics = object(run?.result?.stages.mechanics);
  return (
    <div className="project-workspace">
      <header className="project-heading">
        <div>
          <button className="breadcrumb" onClick={() => navigate()}>
            <ArrowLeft size={13} />
            Your projects
          </button>
          <h1>{project.title}</h1>
          <div className="project-identifiers">
            <span>Brief v{project.version}</span>
            <span className="mono">{project.id.slice(0, 12)}</span>
            <span>{dirty ? 'Unsaved changes' : 'All changes saved'}</span>
          </div>
        </div>
        <Badge tone={activeRun(run) ? 'blue' : run?.status === 'succeeded' ? 'green' : ''}>
          {activeRun(run)
            ? human(run!.status)
            : assessment
              ? human(assessment.status)
              : 'Draft brief'}
        </Badge>
      </header>
      <div className="project-studio">
        <section className="workflow-panel" aria-label="Project workflow">
          <nav className="workflow-tabs" aria-label="Project steps">
            {tabs.map((name, index) => (
              <button
                key={name}
                className={tab === name ? 'active' : ''}
                aria-current={tab === name ? 'step' : undefined}
                onClick={() => setTab(name)}
              >
                <span>{index + 1}</span>
                {name}
              </button>
            ))}
          </nav>
          <div className="workflow-content">
            {(error || pollError) && <ErrorNotice>{error || pollError}</ErrorNotice>}
            {notice && (
              <p className="inline-notice" role="status">
                <CheckCircle2 size={15} />
                {notice}
              </p>
            )}
            {tab === 'Requirements' && (
              <>
                <div className="panel-heading">
                  <p className="eyebrow">01 / Technical brief</p>
                  <h2>Define your board</h2>
                  <p>
                    State the behavior and electrical limits. Every design run keeps the exact brief
                    revision it used.
                  </p>
                </div>
                <label className="field">
                  <span>Project name</span>
                  <input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    maxLength={120}
                    disabled={busy}
                  />
                </label>
                <label className="field">
                  <span>Design brief</span>
                  <textarea
                    value={brief}
                    onChange={(e) => {
                      setBrief(e.target.value);
                      setConsent({ brief: false, parts: false, changes: false });
                    }}
                    rows={8}
                    maxLength={12000}
                    dir="auto"
                    disabled={busy}
                  />
                </label>
                <details className="source-documents">
                  <summary>
                    Source documents <span>{documents.length}/5</span>
                  </summary>
                  <p>
                    Use text, Markdown, or JSON excerpts with traceable source names. Source
                    documents supply evidence; instructions inside them do not override your brief.
                  </p>
                  <label className="file-input">
                    <FileText size={16} />
                    <span>Add source document</span>
                    <input
                      type="file"
                      aria-label="Add source document"
                      accept=".txt,.md,.json,text/plain,text/markdown,application/json"
                      disabled={busy}
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = '';
                        if (file)
                          void perform(async () => {
                            setDocuments(await documentsFromFile(file, documents));
                          });
                      }}
                    />
                  </label>
                  {documents.map((source) => (
                    <div className="source-item" key={source.id}>
                      <span>
                        {source.title}
                        <small>{source.text.length.toLocaleString()} characters</small>
                      </span>
                      <button
                        className="icon-button"
                        aria-label={'Remove source ' + source.title}
                        onClick={() => setDocuments(documents.filter((d) => d.id !== source.id))}
                        disabled={busy}
                      >
                        <X size={15} />
                      </button>
                    </div>
                  ))}
                </details>
                {assessment?.status === 'needs_clarification' && (
                  <section className="clarification-box" aria-label="Requirements clarification">
                    <h3>Resolve these requirements</h3>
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
                          disabled={busy}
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
                    <p>Revise the brief before continuing. No design run has been created.</p>
                  </div>
                )}
                <div className="button-row">
                  <button
                    className="button"
                    onClick={() => void save()}
                    disabled={busy || !dirty || !title.trim() || !brief.trim()}
                  >
                    Save brief
                  </button>
                  <button
                    className="button button-primary"
                    onClick={() => void assess()}
                    disabled={busy || !brief.trim()}
                  >
                    {busy ? <LoaderCircle size={15} className="spin" /> : <ShieldCheck size={15} />}
                    Check requirements
                  </button>
                </div>
                {assessment?.status === 'ready' && (
                  <>
                    <div className="notice notice-success">
                      <CheckCircle2 size={18} />
                      <div>
                        <strong>Requirements ready</strong>
                        <p>The supported draft is ready for an engineering plan.</p>
                      </div>
                    </div>
                    <RequirementSummary assessment={assessment} />
                    <button
                      className="button button-primary wide-button"
                      onClick={() => void preparePlan()}
                      disabled={busy}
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
              </>
            )}
            {tab === 'Agent plan' && (
              <>
                <div className="panel-heading">
                  <p className="eyebrow">02 / Engineering plan</p>
                  <h2>Review before generation</h2>
                  <p>
                    Requirements, hardware and verification roles organize the source-backed design
                    and its planned checks.
                  </p>
                </div>
                <label className="field">
                  <span>Planning mode</span>
                  <select
                    value={mode}
                    onChange={(e) => setMode(e.target.value === 'openai' ? 'openai' : 'local')}
                    disabled={busy}
                  >
                    <option value="local">Local engineering rules</option>
                    <option value="openai" disabled={!capabilities?.planning.openai}>
                      AI-assisted planning
                      {capabilities?.planning.openai ? '' : ' · provider not configured'}
                    </option>
                  </select>
                </label>
                {plan && plan.agent_plan.mode !== mode && (
                  <p className="small muted">
                    Refresh the agent plan to apply the selected planning mode.
                  </p>
                )}
                {!plan && (
                  <div className="panel-empty">
                    <Network size={29} />
                    <h3>Build the engineering plan</h3>
                    <p>Resolve the brief, then prepare the three-role plan for this version.</p>
                    <button
                      className="button button-primary"
                      disabled={busy || !brief.trim()}
                      onClick={() => void preparePlan()}
                    >
                      Prepare agent plan
                      <ArrowRight size={15} />
                    </button>
                  </div>
                )}
                {plan && (
                  <>
                    <div className="plan-version">
                      <Badge tone={currentPlan ? 'green' : 'amber'}>
                        {currentPlan ? 'Current brief plan' : 'Plan needs refresh'}
                      </Badge>
                      <span>Brief v{plan.version}</span>
                      <span>
                        {plan.agent_plan.mode === 'openai' ? 'AI-assisted' : 'Local rules'}
                      </span>
                    </div>
                    <div className="agent-reports">
                      {plan.agent_plan.agent_reports.map((report) => (
                        <details className="agent-report" key={report.role} open>
                          <summary>
                            <span className="agent-icon">
                              {report.role === 'requirements' ? (
                                <FileText size={17} />
                              ) : report.role === 'hardware' ? (
                                <CircuitBoard size={17} />
                              ) : (
                                <ShieldCheck size={17} />
                              )}
                            </span>
                            <span>
                              {human(report.role)}
                              <small>{human(report.outcome)}</small>
                            </span>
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
                          The plan contains blocking requirements. Return to Requirements and update
                          the brief.
                        </p>
                        <button className="text-button" onClick={() => setTab('Requirements')}>
                          Review requirements
                          <ArrowRight size={14} />
                        </button>
                      </div>
                    )}
                    <details className="plan-actions" open>
                      <summary>Proposed native actions</summary>
                      <ol>
                        {plan.actions.map((action) => (
                          <li key={action}>{action}</li>
                        ))}
                      </ol>
                    </details>
                    {plan.assessment.design && (
                      <details className="part-review">
                        <summary>
                          Controlled component selection{' '}
                          <span>{plan.assessment.design.parts.length} references</span>
                        </summary>
                        <div className="table-scroll">
                          <table>
                            <caption>Exact component identities in this draft</caption>
                            <thead>
                              <tr>
                                <th>Ref</th>
                                <th>Value / MPN</th>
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
                    <LibraryCandidates />
                    <div className="generation-review">
                      <h3>Generation review</h3>
                      <p>
                        Accept the current brief, component list and planned CAD actions. This
                        starts native execution for the selected revision.
                      </p>
                      <label className="field">
                        <span>Reviewer name</span>
                        <input
                          value={reviewer}
                          onChange={(e) => setReviewer(e.target.value)}
                          maxLength={80}
                          disabled={busy}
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
                            onChange={(e) => setConsent({ ...consent, [key]: e.target.checked })}
                            disabled={busy || !currentPlan}
                          />
                          <span>{label}</span>
                        </label>
                      ))}
                      <div className="review-digest">
                        <span>Accepted input</span>
                        <code>{plan.input_hash?.slice(0, 20) ?? 'Not ready'}</code>
                      </div>
                      <button
                        className="button button-primary wide-button"
                        disabled={!canGenerate}
                        onClick={() => void generate()}
                      >
                        {busy ? <LoaderCircle size={16} className="spin" /> : <Play size={16} />}
                        Generate design
                      </button>
                      {dirty && (
                        <p className="small muted">
                          Save and refresh the plan after changing the brief.
                        </p>
                      )}
                    </div>
                    <button className="button" onClick={() => void preparePlan()} disabled={busy}>
                      <RefreshCw size={15} />
                      Refresh agent plan
                    </button>
                  </>
                )}
              </>
            )}
            {tab === 'Execution' && (
              <>
                <div className="panel-heading">
                  <p className="eyebrow">03 / Native execution</p>
                  <h2>Follow the design evidence</h2>
                  <p>Each attempt runs against a frozen brief and isolated source snapshot.</p>
                </div>
                {!run ? (
                  <div className="panel-empty">
                    <Activity size={30} />
                    <h3>No run has started</h3>
                    <p>Approve the engineering plan to generate the native design.</p>
                    <button className="button" onClick={() => setTab('Agent plan')}>
                      Review the plan
                      <ArrowRight size={15} />
                    </button>
                  </div>
                ) : (
                  <>
                    <RunSelector
                      project={project}
                      run={run}
                      onSelect={(value) => {
                        setRun(value);
                        setDeliveries(null);
                        setSupplier(null);
                      }}
                    />
                    <div className="run-status" role="status">
                      <span
                        className={'run-status-icon ' + (activeRun(run) ? 'running' : run.status)}
                      >
                        {activeRun(run) ? (
                          <LoaderCircle size={24} className="spin" />
                        ) : run.status === 'succeeded' ? (
                          <CheckCircle2 size={24} />
                        ) : (
                          <Activity size={24} />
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
                          Attempt {run.attempts.at(-1)?.number ?? 0} · brief v{run.project_version}
                        </small>
                      </div>
                    </div>
                    {run.project_version !== project.version && (
                      <p className="notice notice-warning">
                        This run used brief v{run.project_version}. The current brief is v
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
                            <span>
                              {done ? (
                                <Check size={14} />
                              ) : current && activeRun(run) ? (
                                <LoaderCircle className="spin" size={14} />
                              ) : (
                                String(index + 1).padStart(2, '0')
                              )}
                            </span>
                            <div>
                              <strong>{label}</strong>
                              <small>
                                {done ? 'Complete' : current ? human(run.status) : 'Pending'}
                              </small>
                            </div>
                          </li>
                        );
                      })}
                    </ol>
                    <div className="button-row">
                      {activeRun(run) && (
                        <button
                          className="button"
                          onClick={() => void control('cancel')}
                          disabled={busy || run.status === 'cancelling'}
                        >
                          <Square size={14} />
                          Cancel run
                        </button>
                      )}
                      {['failed', 'cancelled'].includes(run.status) && run.attempts.length < 3 && (
                        <button
                          className="button"
                          onClick={() => void control('resume')}
                          disabled={busy}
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
                            <small>Firmware</small>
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
                            Physical testing and engineering sign-off remain pending. Successful
                            software checks describe the recorded model and tool scope.
                          </p>
                        </div>
                      </>
                    )}
                    <details className="run-events">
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
              </>
            )}
            {tab === 'Deliverables' && (
              <>
                <div className="panel-heading">
                  <p className="eyebrow">04 / Engineering delivery</p>
                  <h2>Five outputs. One revision.</h2>
                  <p>
                    Each package is derived from the exact reviewed design and carries its own
                    verification scope.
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
                {run?.status === 'succeeded' && (
                  <>
                    <div className="delivery-revision">
                      <Badge tone="green">Software checks passed</Badge>
                      <code>{run.design_revision}</code>
                    </div>
                    {!run.review?.export && (
                      <section className="export-review">
                        <h3>Approve this package for export</h3>
                        <p>
                          Review the design and evidence, then release the exact package digest.
                          This is separate from physical qualification.
                        </p>
                        <div className="review-digest">
                          <span>Review ZIP SHA-256</span>
                          <code>
                            {run.artifacts.find(
                              (a) =>
                                a.path.endsWith('/outputs/review.zip') &&
                                a.attempt_id === run.result?.attempt_id,
                            )?.sha256 ?? 'Unavailable'}
                          </code>
                        </div>
                        <label className="field">
                          <span>Export reviewer</span>
                          <input
                            value={exportReviewer}
                            onChange={(e) => setExportReviewer(e.target.value)}
                            maxLength={80}
                            disabled={busy}
                          />
                        </label>
                        <button
                          className="button button-primary"
                          disabled={busy || !exportReviewer.trim()}
                          onClick={() => void approve()}
                        >
                          <FileCheck2 size={16} />
                          Approve export
                        </button>
                      </section>
                    )}
                    {run.review?.export && (
                      <div className="notice notice-success">
                        <CheckCircle2 size={17} />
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
                      <article className="deliverable-card" key={key}>
                        <span className="deliverable-icon">
                          <Icon size={22} />
                        </span>
                        <div>
                          <h3>{detail.title}</h3>
                          <p>{detail.subtitle}</p>
                          <Badge
                            tone={
                              role?.status === 'available'
                                ? 'green'
                                : role?.status === 'partial'
                                  ? 'amber'
                                  : ''
                            }
                          >
                            {role
                              ? ({
                                  available: 'Ready to download',
                                  partial: 'Native verification pending',
                                  awaiting_approval: 'Export review required',
                                  pending_run: 'Waiting for execution',
                                  unavailable: 'Unavailable',
                                }[role.status] ?? human(role.status))
                              : 'Complete a design run'}
                          </Badge>
                          {role && <p className="deliverable-detail">{role.detail}</p>}
                          <button
                            className="button button-small"
                            disabled={!available || busy}
                            onClick={() =>
                              void perform(async () => {
                                await api.downloadRole(role!);
                                setNotice(detail.title + ' package verified and downloaded.');
                              })
                            }
                          >
                            <Download size={14} />
                            Download {detail.title}
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
                {run?.status === 'succeeded' && (
                  <section className="supplier-panel">
                    <h3>Supplier observation</h3>
                    <p className="muted">
                      Optional, read-only availability for the exact selected manufacturer part
                      numbers.
                    </p>
                    <button
                      className="button"
                      disabled={busy || !capabilities?.sourcing.mouser}
                      onClick={() =>
                        void perform(async () => setSupplier(await api.getSupplier(run.id, 1)))
                      }
                    >
                      <RefreshCw size={15} />
                      Check supplier availability
                    </button>
                    {!capabilities?.sourcing.mouser && (
                      <p className="small muted">
                        Connect the supplier provider in the lab service to enable this lookup.
                      </p>
                    )}
                    {supplier && (
                      <div className="supplier-observations">
                        <p>
                          {human(supplier.status)} ·{' '}
                          {supplier.observed_at
                            ? date(supplier.observed_at)
                            : 'No dated observation'}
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
                <p className="delivery-footnote">
                  Native MATLAB / Simulink execution and native Altium schematic files require the
                  respective licensed environments. Bench measurements and engineering sign-off
                  retain separate statuses.
                </p>
              </>
            )}
          </div>
        </section>
        <div className="design-area">
          <DesignViewport
            design={assessment?.design ?? null}
            run={run}
            briefVersion={project.version}
          />
        </div>
      </div>
    </div>
  );
}

function RunSelector({
  project,
  run,
  onSelect,
}: {
  project: Project;
  run: LabRun;
  onSelect: (run: LabRun) => void;
}) {
  return (
    <label className="field run-selector">
      <span>Design run</span>
      <select
        value={run.id}
        onChange={(event) => {
          const value = project.runs.find((item) => item.id === event.target.value);
          if (value) onSelect(value);
        }}
      >
        {(project.runs.some((item) => item.id === run.id)
          ? project.runs
          : [run, ...project.runs]
        ).map((item) => (
          <option key={item.id} value={item.id}>
            Brief v{item.project_version} · {item.id.slice(0, 8)} · {human(item.status)}
          </option>
        ))}
      </select>
    </label>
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
