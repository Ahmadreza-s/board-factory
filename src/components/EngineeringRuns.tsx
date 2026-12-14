'use client';
import { useEffect, useState } from 'react';
import { Download, Play, RotateCcw, Square } from 'lucide-react';
import type { RunEvent, RunRecord } from '@/lib/engineering-service/contracts.generated';
import {
  approveRunExport,
  engineeringUrl,
  getEvents,
  getRun,
  listRuns,
  planReferenceRun,
  runAction,
  submitReviewedRun,
} from '@/lib/engineering-service/client';
import './engineering-runs.css';
import { SupplierBom } from './SupplierBom';
import { RunCustomerOutputs } from './RunCustomerOutputs';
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
  const [exportReviewer, setExportReviewer] = useState('');
  const [referencePlan, setReferencePlan] = useState<Awaited<
    ReturnType<typeof planReferenceRun>
  > | null>(null);
  const [referenceReviewer, setReferenceReviewer] = useState('');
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

  async function act(action: 'plan' | 'create' | 'cancel' | 'resume') {
    setBusy(true);
    setError('');
    try {
      if (action === 'plan') {
        setReferenceReviewer('');
        setReferencePlan(await planReferenceRun());
        return;
      }
      let run: RunRecord;
      if (action === 'create') {
        if (!referencePlan || !referenceReviewer.trim()) return;
        run = await submitReviewedRun(
          {
            run: referencePlan.draft,
            input_hash: referencePlan.plan.input_hash,
            reviewer: referenceReviewer.trim(),
            brief: true,
            parts: true,
            changes: true,
          },
          crypto.randomUUID(),
        );
        setReferencePlan(null);
        setRuns((history) => [run, ...history.filter((entry) => entry.id !== run.id)].slice(0, 15));
      } else {
        run = await runAction(selection, action);
      }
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
  async function approveExport() {
    if (!current || !packageFile || !exportReviewer.trim()) return;
    setBusy(true);
    setError('');
    try {
      const run = await approveRunExport(current.id, {
        reviewer: exportReviewer.trim(),
        input_hash: current.input_hash,
        artifact_id: packageFile.id,
        sha256: packageFile.sha256,
      });
      setCurrent(run);
      setExportReviewer('');
      setReload((value) => value + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not approve this export.');
    } finally {
      setBusy(false);
    }
  }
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
  function previewArtifact(kind: 'schematic' | 'pcb') {
    return current?.artifacts.find(
      (item) =>
        item.path.includes('/preview/' + kind + '/') &&
        item.path.endsWith('.svg') &&
        item.attempt_id === current.attempts.at(-1)?.id,
    );
  }
  async function showPreview(kind: 'schematic' | 'pcb') {
    if (!current) return;
    const artifact = previewArtifact(kind);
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
        <button className="btn primary" disabled={!connected || busy} onClick={() => act('plan')}>
          <Play size={15} />
          {busy ? 'Updating…' : 'Review STM32 reference'}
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
      {referencePlan && (
        <fieldset className="er-review" disabled={busy}>
          <legend>STM32 reference generation review</legend>
          <p>Review the pinned reference and its planned actions before starting.</p>
          <p>
            Design revision <code>{referencePlan.plan.design_revision}</code>
          </p>
          <ul>
            {referencePlan.plan.actions.map((action) => (
              <li key={action}>{action}</li>
            ))}
          </ul>
          <details>
            <summary>Reference parts and footprints</summary>
            <ul>
              {referencePlan.draft.design.parts.map((part) => (
                <li key={part.reference}>
                  {part.reference} · {part.manufacturer_part_number || part.value} ·{' '}
                  {part.footprint}
                </li>
              ))}
            </ul>
          </details>
          <label className="field">
            <span>Reference reviewer</span>
            <input
              maxLength={80}
              value={referenceReviewer}
              onChange={(e) => setReferenceReviewer(e.target.value)}
            />
          </label>
          <div className="er-actions">
            <button
              className="btn primary"
              disabled={!referenceReviewer.trim()}
              onClick={() => act('create')}
            >
              Approve and run STM32 reference
            </button>
            <button className="btn" onClick={() => setReferencePlan(null)}>
              Cancel reference review
            </button>
          </div>
        </fieldset>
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
              setExportReviewer('');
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
          {current.review && (
            <p className="small muted">
              Generation approved by {current.review.reviewer} for this input revision.
            </p>
          )}
          {packageFile?.export_locked && !current.review && (
            <p className="note">This historical package requires a new reviewed run for export.</p>
          )}
          {packageFile?.export_locked && current.review && current.status === 'succeeded' && (
            <fieldset className="er-review" disabled={busy}>
              <legend>Package export review</legend>
              <p>
                Inspect the native previews and verification evidence before approving this package.
              </p>
              <p>
                Package SHA-256 <code>{packageFile.sha256}</code>
              </p>
              <label className="field">
                <span>Export reviewer</span>
                <input
                  value={exportReviewer}
                  maxLength={80}
                  onChange={(e) => setExportReviewer(e.target.value)}
                />
              </label>
              <button className="btn" disabled={!exportReviewer.trim()} onClick={approveExport}>
                Approve this package for export
              </button>
            </fieldset>
          )}
          {current.review?.export && (
            <p className="small muted">
              Package export approved by {current.review.export.reviewer}.
            </p>
          )}
          <div className="er-actions">
            {current.status === 'succeeded' && previewArtifact('schematic') && (
              <button className="btn" onClick={() => showPreview('schematic')}>
                Preview schematic
              </button>
            )}
            {current.status === 'succeeded' && previewArtifact('pcb') && (
              <button className="btn" onClick={() => showPreview('pcb')}>
                Preview PCB
              </button>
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
            {current.review &&
              ['failed', 'cancelled'].includes(current.status) &&
              current.attempts.length < 3 && (
                <button className="btn" disabled={busy} onClick={() => act('resume')}>
                  <RotateCcw size={14} />
                  Resume in new attempt
                </button>
              )}
            {packageFile && !packageFile.export_locked && current.status === 'succeeded' && (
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
          {pilot && current.status === 'succeeded' && current.review && (
            <>
              <RunCustomerOutputs
                key={current.id + ':' + (current.review.export?.sha256 || '')}
                id={current.id}
              />
              <SupplierBom key={current.id} id={current.id} />
            </>
          )}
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
                  {file.export_locked ? (
                    <span>
                      {file.path.split('/outputs/')[1] || file.path} · Export approval pending
                    </span>
                  ) : (
                    <a href={engineeringUrl(`/runs/${current.id}/artifacts/${file.id}`)} download>
                      {file.path.split('/outputs/')[1] || file.path}
                    </a>
                  )}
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
