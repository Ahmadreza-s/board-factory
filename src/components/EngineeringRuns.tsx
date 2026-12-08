'use client';
import { useEffect, useState } from 'react';
import { Download, Play, RotateCcw, Square } from 'lucide-react';
import type { RunEvent, RunRecord } from '@/lib/engineering-service/contracts.generated';
import {
  createReferenceRun,
  engineeringUrl,
  getEvents,
  getRun,
  listRuns,
  runAction,
} from '@/lib/engineering-service/client';
import './engineering-runs.css';
import { Modal } from './ui';

const active = (run: RunRecord) => ['queued', 'running', 'cancelling'].includes(run.status);
const referenceStages = [
  'validate',
  'preflight',
  'native_design',
  'simulation',
  'firmware',
  'mechanics',
  'debugger_configuration',
];
const referenceLabels = [
  'Inputs',
  'Tools',
  'Schematic & PCB',
  'Simulation',
  'Firmware',
  'Mechanics',
  'Debug configuration',
];

export function EngineeringRuns({ initialRunId = '' }: { initialRunId?: string }) {
  const [runs, setRuns] = useState<RunRecord[]>([]);
  const [selection, setSelection] = useState(initialRunId);
  const [current, setCurrent] = useState<RunRecord | null>(null);
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [connected, setConnected] = useState(false);
  const [preview, setPreview] = useState<{ title: string; url: string } | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview.url);
    },
    [preview],
  );
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        if (!['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname))
          throw Error('Native engineering execution is available in the local workbench.');
        const history = await listRuns(controller.signal);
        if (controller.signal.aborted) return;
        setRuns(history);
        setConnected(true);
        setError('');
        const id = selection || history[0]?.id;
        if (id && !selection) setSelection(id);
        if (id) {
          const [detail, log] = await Promise.all([
            getRun(id, controller.signal),
            getEvents(id, controller.signal),
          ]);
          if (controller.signal.aborted) return;
          setCurrent(detail);
          setEvents(log);
        }
      } catch (e) {
        if (!controller.signal.aborted) {
          setConnected(false);
          setError(e instanceof Error ? e.message : 'Could not load engineering runs.');
        }
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(refresh, 2000);
      }
    }
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [selection, reload]);

  async function act(action: 'create' | 'cancel' | 'resume') {
    setBusy(true);
    setError('');
    try {
      const run =
        action === 'create'
          ? await createReferenceRun(crypto.randomUUID())
          : await runAction(selection, action);
      setSelection(run.id);
      setCurrent(run);
      setReload((value) => value + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update the run.');
    } finally {
      setBusy(false);
    }
  }
  const packageFile = current?.artifacts.find(
    (item) => item.path.endsWith('/review.zip') && item.attempt_id === current.attempts.at(-1)?.id,
  );
  const pilot = current?.skill_id === 'stm32-sensor-control';
  const functionalPilot = pilot && (!current?.result || 'mechanics' in current.result.stages);
  const stages = pilot
    ? [
        'validate',
        'preflight',
        'synthesis',
        'rules',
        'native_design',
        'simulation',
        'firmware',
        ...(functionalPilot ? ['mechanics'] : []),
      ]
    : referenceStages;
  const labels = pilot
    ? [
        'Requirements',
        'Tools',
        'Schematic',
        'Engineering rules',
        'PCB & native checks',
        'Analog simulation',
        functionalPilot ? 'Tested firmware' : 'Initial firmware',
        ...(functionalPilot ? ['Enclosure & CAM'] : []),
      ]
    : referenceLabels;
  async function showPreview(kind: 'schematic' | 'pcb') {
    const artifact = current?.artifacts.find(
      (item) =>
        item.path.includes('/preview/' + kind + '/') &&
        item.path.endsWith('.svg') &&
        item.attempt_id === current.attempts.at(-1)?.id,
    );
    if (!current) return;
    if (!artifact) {
      setError(
        'This run has no recorded native preview. Download its review package to inspect the design.',
      );
      return;
    }
    setError('');
    try {
      const response = await fetch(engineeringUrl(`/runs/${current.id}/artifacts/${artifact.id}`));
      if (!response.ok) throw Error('Could not verify or retrieve the native preview.');
      setPreview({
        title: kind === 'pcb' ? 'Native PCB preview' : 'Native schematic preview',
        url: URL.createObjectURL(await response.blob()),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load preview.');
    }
  }
  return (
    <section className="card er-panel" aria-labelledby="engineering-runs-title">
      <div className="er-heading">
        <div>
          <p className="eyebrow">Local engineering</p>
          <h2 id="engineering-runs-title">Engineering execution</h2>
          <p>
            Follow accepted design runs and fixed-reference checks. Runs continue when this page
            closes.
          </p>
        </div>
        <button className="btn primary" disabled={!connected || busy} onClick={() => act('create')}>
          <Play size={15} />
          {busy ? 'Updating…' : 'Run STM32 reference'}
        </button>
      </div>
      <p className="small muted">
        Each run has its own immutable design revision. Physical testing and engineering approval
        remain open.
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!connected && (
        <details>
          <summary>Local service setup</summary>
          <p>
            From the project directory, run <code>npm run engineering:setup</code>, then{' '}
            <code>npm run engineering:dev</code>. Native engineering tools are required. The hosted
            static site supports browser tools only.
          </p>
        </details>
      )}
      {runs.length > 0 && (
        <label className="field er-history">
          <span>Engineering run history</span>
          <select
            value={selection}
            onChange={(e) => {
              setCurrent(null);
              setSelection(e.target.value);
            }}
          >
            {runs.map((run) => (
              <option key={run.id} value={run.id}>
                {run.id.slice(0, 8)} · {run.status} · {new Date(run.created_at).toLocaleString()}
              </option>
            ))}
          </select>
        </label>
      )}
      {current && (
        <>
          <div className="er-status" role="status" aria-live="polite">
            <strong>
              {current.status === 'succeeded' ? 'Engineering checks passed' : current.status}
            </strong>
            <span>
              Attempt {current.attempts.at(-1)?.number ?? 'pending'} · {current.design_revision}
            </span>
          </div>
          <ol className="er-stages" aria-label="Engineering execution stages">
            {stages.map((stage, index) => {
              const position = stages.indexOf(current.stage || '');
              const complete = current.status === 'succeeded' || index < position;
              const running = current.status === 'running' && stage === current.stage;
              return (
                <li
                  key={stage}
                  data-state={complete ? 'complete' : running ? 'running' : 'pending'}
                >
                  <span>{index + 1}</span>
                  <div>
                    {labels[index]}
                    <small>{complete ? 'Completed' : running ? 'Running' : 'Pending'}</small>
                  </div>
                </li>
              );
            })}
          </ol>
          {current.error && <p className="error">{current.error}</p>}
          {current.result && (
            <p className="note">
              {current.result.native_warnings} native warnings retained for review. Physical
              testing: pending. Engineering approval: pending.
            </p>
          )}
          <div className="er-actions">
            {pilot && current.status === 'succeeded' && (
              <>
                <button className="btn" onClick={() => showPreview('schematic')}>
                  Preview schematic
                </button>
                <button className="btn" onClick={() => showPreview('pcb')}>
                  Preview PCB
                </button>
              </>
            )}
            {active(current) && (
              <button
                className="btn"
                disabled={busy || current.status === 'cancelling'}
                onClick={() => act('cancel')}
              >
                <Square size={14} />
                Cancel run
              </button>
            )}
            {['failed', 'cancelled'].includes(current.status) && current.attempts.length < 3 && (
              <button className="btn" disabled={busy} onClick={() => act('resume')}>
                <RotateCcw size={14} />
                Resume in new attempt
              </button>
            )}
            {packageFile && current.status === 'succeeded' && (
              <a
                className="btn"
                href={engineeringUrl(`/runs/${current.id}/artifacts/${packageFile.id}`)}
                download
              >
                <Download size={14} />
                {pilot ? 'Download design package' : 'Download reference package'}
              </a>
            )}
          </div>
          <details>
            <summary>Execution events and attempt evidence</summary>
            <ol className="er-events">
              {events.map((event) => (
                <li key={event.sequence}>
                  <time>{new Date(event.created_at).toLocaleTimeString()}</time>
                  <span>{event.message}</span>
                </li>
              ))}
            </ol>
            <ul className="er-attempts">
              {current.attempts.map((attempt) => (
                <li key={attempt.id}>
                  Attempt {attempt.number}: {attempt.status} ·{' '}
                  <code>{attempt.input_hash.slice(0, 12)}</code>
                </li>
              ))}
            </ul>
            <ul className="er-artifacts">
              {current.artifacts.map((file) => (
                <li key={file.id}>
                  <a href={engineeringUrl(`/runs/${current.id}/artifacts/${file.id}`)} download>
                    {file.path.split('/outputs/')[1] || file.path}
                  </a>
                  <span>{file.bytes.toLocaleString()} B</span>
                </li>
              ))}
            </ul>
          </details>
        </>
      )}
      {preview && (
        <Modal title={preview.title} wide onClose={() => setPreview(null)}>
          {/* eslint-disable-next-line @next/next/no-img-element -- Display the exact native CAD SVG through an image-only blob URL. */}
          <img
            className="er-native-preview"
            src={preview.url}
            alt={preview.title + ' from the checked run artifact'}
          />
          <p className="small muted">
            Generated from the native KiCad files of this run. Physical testing and engineering
            review remain open.
          </p>
        </Modal>
      )}
    </section>
  );
}
