'use client';
import { sitePath } from '@/lib/site-path';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowUpFromLine,
  Check,
  ChevronRight,
  CircuitBoard,
  Radio,
  AudioWaveform,
  FileText,
  FolderOpen,
  LoaderCircle,
  Plus,
  ScanText,
  Upload,
} from 'lucide-react';
import { getAIStatus, analyzeCatalog, readCatalog } from '@/lib/catalog/importer';
import { designSeed } from '@/lib/catalog/design-seed';
import type { CatalogAnalysis, CatalogRecord, ProviderStatus } from '@/lib/catalog/types';
import {
  sampleProject,
  readProject,
  projectName,
  sourceRows,
  type Project,
  type EditProject,
} from '@/lib/project';
import { VARIANTS } from '@/lib/engineering/engineering';
import { Modal, Field, Note, saveFile } from './ui';
import { projectFromCatalog, exampleProject } from '@/lib/project-catalog';
import { EXAMPLE_CATALOGS } from '@/lib/learning/examples';
export function CatalogImport({
  onAdd,
  onClose,
}: {
  onAdd: (p: Project) => void;
  onClose: () => void;
}) {
  const [file, setFile] = useState<File | null>(null),
    [text, setText] = useState(''),
    [provider, setProvider] = useState<ProviderStatus>({ available: false, provider: null }),
    [remote, setRemote] = useState(false),
    [working, setWorking] = useState(false),
    [message, setMessage] = useState(''),
    [res, setRes] = useState<CatalogAnalysis | null>(null),
    [rec, setRec] = useState<CatalogRecord | null>(null),
    [name, setName] = useState('');
  const ctrl = useRef<AbortController | null>(null),
    active = useRef(true);
  useEffect(() => {
    active.current = true;
    getAIStatus().then((s) => {
      if (active.current) setProvider(s);
    });
    return () => {
      active.current = false;
      ctrl.current?.abort();
    };
  }, []);
  const seed = rec && res ? designSeed(rec, res) : null;
  async function analyze() {
    if (!file && !text.trim()) {
      setMessage('Choose a file or enter its specifications.');
      return;
    }
    setWorking(true);
    setMessage('');
    const ab = new AbortController();
    ctrl.current = ab;
    try {
      const doc = file
        ? await readCatalog(file)
        : { name: 'Pasted requirements', pages: [{ number: 1, text }], warnings: [] };
      const result = await analyzeCatalog(doc, { useAI: remote, signal: ab.signal });
      if (active.current) {
        setRec(doc);
        setRes(result);
        setName(result.title);
      }
    } catch (e) {
      if (active.current) setMessage(e instanceof Error ? e.message : 'Catalog analysis failed.');
    } finally {
      if (active.current) setWorking(false);
    }
  }
  function add() {
    if (res && rec && name.trim()) onAdd(projectFromCatalog(rec, res, name, seed));
  }
  return (
    <Modal title={res ? 'Review extracted design' : 'Import a catalog'} onClose={onClose}>
      {res ? (
        <>
          <div className="splitline">
            <span className="badge">
              {res.method === 'ai'
                ? 'Language model'
                : res.method === 'local-model'
                  ? 'Offline classifier'
                  : 'Local extraction'}
            </span>
            <span className="muted small">
              {res.specs.length} facts · {res.blocks.length} proposed blocks
            </span>
          </div>
          <Field label="Project name">
            <input value={name} maxLength={140} onChange={(e) => setName(e.target.value)} />
          </Field>
          {res.specs.length > 0 && (
            <div className="tablewrap">
              <table>
                <thead>
                  <tr>
                    <th>Specification</th>
                    <th>Extracted value</th>
                    <th>Page</th>
                  </tr>
                </thead>
                <tbody>
                  {res.specs.slice(0, 10).map((s, i) => (
                    <tr key={i}>
                      <td>{s.label}</td>
                      <td>{s.value}</td>
                      <td>{s.page}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <h3>Proposed architecture</h3>
          <div className="tagline">
            {res.blocks.map((b) => (
              <span className="badge" key={b.id}>
                {b.title}
              </span>
            ))}
          </div>
          {seed && <Note>{seed.basis}</Note>}
          <ul>
            {[...res.warnings, ...res.unknowns].slice(0, 5).map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
          <div className="buttonline">
            <button className="btn primary" disabled={!name.trim()} onClick={add}>
              <Check size={15} />
              Create project
            </button>
            <button className="btn" onClick={() => setRes(null)}>
              Back to source
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="lede">
            Extract traceable requirements and propose a circuit architecture. Check the results
            before adding the project to your workspace.
          </p>
          <label
            className="dropzone"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const f = e.dataTransfer.files?.[0];
              if (f) setFile(f);
            }}
          >
            <Upload size={25} />
            <strong>{file?.name || 'Choose a catalog or drop it here'}</strong>
            <span>Text PDF, TXT, MD or CSV · up to 16 MB</span>
            <input
              aria-label="Catalog file"
              type="file"
              accept=".pdf,.txt,.md,.csv"
              onChange={(e) => setFile(e.target.files?.[0] || null)}
            />
          </label>
          {file && (
            <button className="textbtn" onClick={() => setFile(null)}>
              Clear selected file
            </button>
          )}
          <details open={!file && !!text}>
            <summary>Paste product specifications</summary>
            <Field label="Source text">
              <textarea
                rows={5}
                maxLength={110000}
                value={text}
                placeholder={'Low-pass sensor filter\nCutoff frequency: 1 kHz\nResistor R1: 10 kΩ'}
                onChange={(e) => setText(e.target.value)}
              />
            </Field>
            <button
              className="textbtn"
              onClick={() => {
                setFile(null);
                setText('Low-pass sensor filter\nCutoff frequency: 1 kHz\nResistor R1: 10 kΩ');
              }}
            >
              Use filter example
            </button>
          </details>
          <Field label="Analysis engine">
            <select
              value={remote ? 'server' : 'local'}
              onChange={(e) => setRemote(e.target.value === 'server')}
            >
              <option value="local">On-device functional classifier</option>
              {provider.available && (
                <option value="server">{provider.provider} · server language model</option>
              )}
            </select>
          </Field>
          <p className="small muted">
            {remote
              ? 'Extracted text is sent to the configured model provider.'
              : 'The local classifier processes source text on this device.'}
          </p>
          {message && (
            <p className="error" role="alert">
              {message}
            </p>
          )}
          <button className="btn primary" disabled={working} onClick={analyze}>
            {working ? <LoaderCircle size={16} className="spin" /> : <ScanText size={16} />}{' '}
            {working ? 'Analyzing catalog…' : 'Analyze catalog'}
          </button>
        </>
      )}
    </Modal>
  );
}
export function Specs({
  p,
  edit,
  onClose,
}: {
  p: Project;
  edit: EditProject;
  onClose: () => void;
}) {
  return (
    <Modal title="Source & specifications" onClose={onClose}>
      <span className="badge">{p.method}</span>
      <h3>{p.source}</h3>
      {p.exampleId && EXAMPLE_CATALOGS.some((e) => e.id === p.exampleId) && (
        <details>
          <summary>Read the example catalog</summary>
          <pre className="codeblock">
            {EXAMPLE_CATALOGS.find((e) => e.id === p.exampleId)!.text}
          </pre>
          <button
            className="btn"
            onClick={() =>
              saveFile(
                p.exampleId + '.txt',
                EXAMPLE_CATALOGS.find((e) => e.id === p.exampleId)!.text,
              )
            }
          >
            Download source text
          </button>
        </details>
      )}
      {p.kind === 'neo' && (
        <Field label="Product variant">
          <select
            value={p.config.variant}
            onChange={(e) => edit({ config: { ...p.config, variant: +e.target.value } })}
          >
            {VARIANTS.map((v) => (
              <option key={v.rating} value={v.rating}>
                {v.name}
              </option>
            ))}
          </select>
        </Field>
      )}
      <div className="tablewrap">
        <table>
          <thead>
            <tr>
              <th>Requirement</th>
              <th>Value</th>
              <th>Page</th>
            </tr>
          </thead>
          <tbody>
            {sourceRows(p).map((s, i) => (
              <tr key={i}>
                <td>{s.label}</td>
                <td>{s.value}</td>
                <td>{s.page}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {p.kind === 'neo' && (
        <a
          className="btn below"
          href={sitePath('/assets/neo-catalog.pdf')}
          target="_blank"
          rel="noreferrer"
        >
          <FileText size={15} />
          Open original PDF
        </a>
      )}
      {p.specs.length > 0 && (
        <details>
          <summary>Source excerpts</summary>
          {p.specs.map((s, i) => (
            <p className="source-line" key={i}>
              <b>
                {s.label} · p. {s.page}
              </b>
              <br />
              {s.evidence}
            </p>
          ))}
        </details>
      )}
      <details>
        <summary>Open engineering items</summary>
        <ul>
          {[...p.unknowns, ...p.warnings].map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ul>
      </details>
      <Field label="Review notes">
        <textarea
          rows={3}
          value={p.notes}
          maxLength={3200}
          onChange={(e) => edit({ notes: e.target.value })}
        />
      </Field>
    </Modal>
  );
}
export function Projects({
  active,
  list,
  onClose,
  onPick,
  onAdd,
  onImport,
}: {
  active: string;
  list: Project[];
  onClose: () => void;
  onPick: (p: Project) => void;
  onAdd: (p: Project) => void;
  onImport: () => void;
}) {
  const [err, setErr] = useState('');
  async function restore(f?: File) {
    if (!f) return;
    try {
      if (f.size > 3000000) throw Error('Project file is too large.');
      const p = readProject(await f.text());
      p.id = crypto.randomUUID();
      onAdd(p);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not read the project.');
    }
  }
  return (
    <Modal title="Project library" wide onClose={onClose}>
      <p className="library-subtitle">Saved projects</p>
      <div className="project-rows">
        {list.map((p) => (
          <button key={p.id} onClick={() => onPick(p)}>
            <FolderOpen size={19} />
            <span>
              <strong>{p.title}</strong>
              <small>{p.source}</small>
            </span>
            {active === p.id && <Check size={16} />}
          </button>
        ))}
      </div>
      <h3>Example catalogs</h3>
      <p className="library-intro">
        Open a working design to inspect the circuit, change a component and generate its board
        files.
      </p>
      <div className="example-list">
        {EXAMPLE_CATALOGS.map((e) => {
          const Icon =
            e.id === 'tv-remote'
              ? Radio
              : e.id === 'reference-divider'
                ? CircuitBoard
                : AudioWaveform;
          const saved = list.find((p) => p.id === 'example-' + e.id);
          return (
            <button
              className="example-card"
              key={e.id}
              onClick={() => {
                try {
                  if (saved) onPick(saved);
                  else onAdd(exampleProject(e.id));
                } catch (error) {
                  setErr((error as Error).message);
                }
              }}
            >
              <Icon size={22} />
              <span>
                <b>{e.title}</b>
                <small>{e.description}</small>
              </span>
              <ChevronRight size={16} />
            </button>
          );
        })}
      </div>
      <div className="buttonline">
        <button className="btn primary" onClick={onImport}>
          <Plus size={15} />
          Import catalog
        </button>
        <label className="btn file-button">
          <ArrowUpFromLine size={15} />
          Restore project
          <input
            type="file"
            accept=".json"
            aria-label="Restore project JSON"
            onChange={(e) => void restore(e.target.files?.[0])}
          />
        </label>
      </div>
      {err && (
        <p className="error" role="alert">
          {err}
        </p>
      )}
    </Modal>
  );
}
