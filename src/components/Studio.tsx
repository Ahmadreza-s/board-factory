'use client';
import { sitePath } from '@/lib/site-path';
import { readStored } from '@/lib/persistence';
import { useCallback, useEffect, useState, type MouseEvent } from 'react';
import dynamic from 'next/dynamic';
import {
  Activity,
  BookOpen,
  Box,
  BrainCircuit,
  ChevronDown,
  ChevronRight,
  CircuitBoard,
  FileText,
  FolderOpen,
  FolderDown,
  Layers3,
  Menu,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { MotionConfig, motion } from 'motion/react';
import {
  sampleProject,
  normalizeProject,
  projectName,
  type EditProject,
  type Project,
  type Section,
  type ViewMode,
} from '@/lib/project';
import { paths, sectionFromPath } from '@/lib/navigation';
import { Workbench } from './Workbench';
import { Mechanical, Guide, Simulation } from './ProcessLabs';
import { CatalogImport, Projects, Specs } from './Catalog';
import { Fabrication } from './Fabrication';
import { Modal } from './ui';
import { RemoteBench } from './RemoteBench';
import { PirControllerBench } from './PirControllerBench';
import { SpecialtySimulators } from './SpecialtySimulators';
const LearningLab = dynamic(() => import('./LearningLab').then((m) => m.LearningLab), {
  loading: () => (
    <p className="lab-loading" aria-busy="true">
      Loading design intelligence…
    </p>
  ),
});
const CircuitLab = dynamic(() => import('./CircuitLab').then((m) => m.CircuitLab), {
  loading: () => (
    <p className="lab-loading" aria-busy="true">
      Loading circuit lab…
    </p>
  ),
});
const destinations = [
  { id: 'design', label: 'Workbench', icon: Box, group: 'Design' },
  { id: 'circuit', label: 'Circuit lab', icon: CircuitBoard, group: 'Design' },
  { id: 'simulation', label: 'Simulation', icon: Activity, group: 'Design' },
  { id: 'mechanics', label: 'Enclosure & mold', icon: Layers3, group: 'Design' },
  { id: 'learning', label: 'Design intelligence', icon: BrainCircuit, group: 'Analysis' },
  { id: 'guide', label: 'Build guide', icon: BookOpen, group: 'Manufacturing' },
  { id: 'fabrication', label: 'Fabrication', icon: FolderDown, group: 'Manufacturing' },
] as const;
type DB = { active: string; projects: Project[] };
type Dialog = null | 'specs' | 'projects' | 'import' | 'commands';
const storageKey = 'board-factory.studio.en.v2';
export default function Studio({ initialSection = 'design' }: { initialSection?: Section } = {}) {
  const [db, setDB] = useState<DB>(() => ({ active: 'growatt-neo', projects: [sampleProject()] }));
  const [ready, setReady] = useState(false),
    [saved, setSaved] = useState(true),
    [section, setSection] = useState<Section>(initialSection);
  const [modal, setModal] = useState<Dialog>(null),
    [mobile, setMobile] = useState(false),
    [initial, setInitial] = useState<ViewMode>(),
    [toast, setToast] = useState(''),
    [query, setQuery] = useState('');
  const project = db.projects.find((p) => p.id === db.active) || db.projects[0];
  const current = destinations.find((item) => item.id === section)!;
  useEffect(() => {
    try {
      const stored = readStored(localStorage, storageKey, '.studio.en.v2', (text) => {
        const raw = JSON.parse(text);
        if (!Array.isArray(raw?.projects) || !raw.projects.length)
          throw Error('Invalid workspace.');
        const projects: Project[] = raw.projects.map(normalizeProject);
        return {
          active: projects.some((p) => p.id === raw.active) ? raw.active : projects[0].id,
          projects,
        } as DB;
      });
      // eslint-disable-next-line react-hooks/set-state-in-effect -- The server render cannot read or migrate the browser workspace.
      if (stored) setDB(stored);
    } catch {
      setToast('Saved projects could not be loaded. Restore a project JSON in Project library.');
    }
    setReady(true);
  }, []);
  useEffect(() => {
    if (ready)
      try {
        localStorage.setItem(storageKey, JSON.stringify(db));
        // eslint-disable-next-line react-hooks/set-state-in-effect -- Save status reports the result of writing to the external browser store.
        setSaved(true);
      } catch {
        setSaved(false);
      }
  }, [db, ready]);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(''), 4500);
    return () => clearTimeout(id);
  }, [toast]);
  const edit: EditProject = useCallback(
    (patch) =>
      setDB((d) => ({
        ...d,
        projects: d.projects.map((p) => (p.id === d.active ? { ...p, ...patch } : p)),
      })),
    [],
  );
  useEffect(() => {
    const pop = () => {
      setMobile(false);
      setSection(sectionFromPath(location.pathname));
      setInitial(undefined);
      setModal(null);
    };
    const keydown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setQuery('');
        setModal((m) => (m === 'commands' ? null : 'commands'));
      }
      if (e.key === 'Escape') setMobile(false);
    };
    window.addEventListener('popstate', pop);
    window.addEventListener('keydown', keydown);
    return () => {
      window.removeEventListener('popstate', pop);
      window.removeEventListener('keydown', keydown);
    };
  }, []);
  function go(id: Section, mode?: ViewMode) {
    const target = sitePath(paths[id]);
    if (location.pathname !== target) history.pushState(null, '', target);
    setMobile(false);
    setModal(null);
    setInitial(mode);
    setSection(id);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
  function nav(e: MouseEvent<HTMLAnchorElement>, id: Section) {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    go(id);
  }
  function activate(p: Project, add: boolean) {
    setDB((d) => ({
      active: p.id,
      projects: add ? [...d.projects.filter((v) => v.id !== p.id), p] : d.projects,
    }));
    go('design');
  }
  function show(dialog: Dialog) {
    setMobile(false);
    setModal(dialog);
  }
  return (
    <MotionConfig reducedMotion="user">
      <div className="app-shell">
        <a className="skip" href="#content">
          Skip to workspace
        </a>
        {mobile && (
          <button
            className="nav-veil"
            aria-label="Close navigation"
            onClick={() => setMobile(false)}
          />
        )}
        <aside className={'sidebar ' + (mobile ? 'open' : '')}>
          <div className="brand-row">
            <a
              className="brand"
              aria-label="Board Factory"
              href={sitePath('/')}
              onClick={(e) => nav(e, 'design')}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- Render the small local SVG directly on the static host. */}
              <img src={sitePath('/assets/mark.svg?v=navy')} alt="" width="34" height="34" />
              <span className="brand-name">
                Board{' '}
                <span>
                  Factory<span className="brand-period">.</span>
                </span>
              </span>
            </a>
            <button
              className="iconbtn mobile-close"
              aria-label="Close menu"
              onClick={() => setMobile(false)}
            >
              <X size={18} />
            </button>
          </div>
          <button className="project-picker" onClick={() => show('projects')}>
            <span className="project-icon">
              <CircuitBoard size={18} />
            </span>
            <span>
              <small>Active project</small>
              <b>{project.kind === 'neo' ? projectName(project) : project.title}</b>
            </span>
            <ChevronDown size={14} />
          </button>
          <nav aria-label="Workspace">
            {['Design', 'Analysis', 'Manufacturing'].map((label) => (
              <div key={label} className="nav-group">
                <span className="nav-label">{label}</span>
                {destinations
                  .filter((d) => d.group === label)
                  .map((d) => (
                    <a
                      key={d.id}
                      href={sitePath(paths[d.id])}
                      onClick={(e) => nav(e, d.id)}
                      className={'nav-item ' + (section === d.id ? 'selected' : '')}
                      aria-current={section === d.id ? 'page' : undefined}
                    >
                      {section === d.id && (
                        <motion.span
                          aria-hidden="true"
                          layoutId="nav-cursor"
                          className="nav-highlight"
                          transition={{ type: 'spring', duration: 0.27, bounce: 0 }}
                        />
                      )}
                      <d.icon size={18} />
                      <span>{d.label}</span>
                    </a>
                  ))}
              </div>
            ))}
          </nav>
          <div className="sidebar-bottom">
            <button onClick={() => show('projects')}>
              <FolderOpen size={16} />
              Project library
            </button>
            <button onClick={() => show('specs')}>
              <FileText size={16} />
              Source catalog
            </button>
          </div>
        </aside>
        <div className="page-column">
          <header className="topbar">
            <button
              className="iconbtn mobile-toggle"
              aria-label="Open navigation"
              onClick={() => setMobile(true)}
            >
              <Menu size={18} />
            </button>
            <div className="crumb">
              <Layers3 size={15} />
              <button onClick={() => show('projects')}>Workspace</button>
              <ChevronRight size={13} />
              <b>{current.label}</b>
            </div>
            <div className="top-end">
              <span className="save" data-saved={saved}>
                <i />
                {saved ? 'Saved locally' : 'Session only'}
              </span>
              <button
                className="command-trigger"
                title="Find a tool or project"
                aria-keyshortcuts="Meta+K Control+K"
                onClick={() => {
                  setQuery('');
                  show('commands');
                }}
              >
                <span className="sr-only">Find a tool or project </span>
                <Search size={15} />
                <kbd>⌘ K</kbd>
              </button>
              <button className="btn top-import" onClick={() => show('import')}>
                <Plus size={15} />
                Import catalog
              </button>
            </div>
          </header>
          <main id="content" className="content" key={project.id}>
            {section === 'design' ? (
              <Workbench
                key={initial || 'default'}
                p={project}
                edit={edit}
                initial={initial}
                go={go}
                showSpecs={() => show('specs')}
              />
            ) : section === 'circuit' ? (
              <CircuitLab
                p={project}
                edit={edit}
                onLayout={() => go('design', 'circuit')}
                onInspectBoard={(board) =>
                  go(
                    'design',
                    board === 'system' ? 'pcb' : board === 'controller' ? 'controller' : 'circuit',
                  )
                }
              />
            ) : section === 'simulation' ? (
              <>
                <a className="btn" href="#pir-controller">
                  PIR controller simulation
                </a>
                {project.exampleId === 'tv-remote' ? (
                  <RemoteBench p={project} edit={edit} />
                ) : (
                  <Simulation p={project} edit={edit} />
                )}
                <PirControllerBench />
                <SpecialtySimulators />
              </>
            ) : section === 'mechanics' ? (
              <Mechanical p={project} edit={edit} />
            ) : section === 'guide' ? (
              <Guide p={project} edit={edit} go={() => go('fabrication')} />
            ) : section === 'fabrication' ? (
              <Fabrication p={project} edit={edit} />
            ) : (
              <LearningLab p={project} edit={edit} />
            )}
          </main>
          <footer className="studio-status" data-saved={saved}>
            <span>
              <i />
              {saved ? 'Workspace saved on this device' : 'Storage unavailable'}
            </span>
            <button onClick={() => show('specs')}>
              <FileText size={12} />
              {projectName(project)}
            </button>
          </footer>
        </div>
      </div>
      {modal === 'import' && (
        <CatalogImport onAdd={(p) => activate(p, true)} onClose={() => setModal(null)} />
      )}
      {modal === 'specs' && <Specs p={project} edit={edit} onClose={() => setModal(null)} />}
      {modal === 'projects' && (
        <Projects
          active={db.active}
          list={db.projects}
          onClose={() => setModal(null)}
          onPick={(p) => activate(p, false)}
          onAdd={(p) => activate(p, true)}
          onImport={() => show('import')}
        />
      )}
      {modal === 'commands' && (
        <Modal title="Find a tool or project" onClose={() => setModal(null)}>
          <label className="palette-input">
            <Search size={17} />
            <input
              aria-label="Search tools and projects"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search workspace…"
              autoFocus
            />
          </label>
          <div className="palette-results">
            {destinations
              .filter((d) => d.label.toLowerCase().includes(query.toLowerCase()))
              .map((d) => (
                <button key={d.id} onClick={() => go(d.id)}>
                  <d.icon size={16} />
                  {d.label}
                  <span>{d.group}</span>
                </button>
              ))}
            {db.projects
              .filter((p) => p.title.toLowerCase().includes(query.toLowerCase()))
              .map((p) => (
                <button key={p.id} onClick={() => activate(p, false)}>
                  <CircuitBoard size={16} />
                  {p.title}
                  <span>Project</span>
                </button>
              ))}
            {!destinations.some((d) => d.label.toLowerCase().includes(query.toLowerCase())) &&
              !db.projects.some((p) => p.title.toLowerCase().includes(query.toLowerCase())) && (
                <p>No matching tools or projects.</p>
              )}
          </div>
        </Modal>
      )}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </MotionConfig>
  );
}
