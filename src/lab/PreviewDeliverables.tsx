'use client';

import { useEffect, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  CircuitBoard,
  Download,
  FileCheck2,
  ShieldCheck,
} from 'lucide-react';
import * as api from './api';
import type { LabRun, PreviewExportStatus, PreviewExportRoleId } from './api';
import { cn } from './ui/cn';
import './preview-exports.css';

type RoleDetails = Record<string, { title: string; subtitle: string; icon: typeof CircuitBoard }>;
export function PreviewDeliverables({
  run,
  details,
  onInspect,
}: {
  run: LabRun | null;
  details: RoleDetails;
  onInspect: () => void;
}) {
  const [record, setRecord] = useState<{
    runId: string;
    status: PreviewExportStatus | null;
    error: string;
  } | null>(null);
  const [reviewer, setReviewer] = useState('');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (!run || run.status !== 'succeeded') return;
    let active = true;
    api
      .getPreviewExportStatus(run)
      .then((status) => {
        if (active) setRecord({ runId: run.id, status, error: '' });
      })
      .catch((reason) => {
        if (active)
          setRecord({
            runId: run.id,
            status: null,
            error:
              reason instanceof Error
                ? reason.message
                : 'The staged download package could not be inspected.',
          });
      });
    return () => {
      active = false;
    };
  }, [run]);
  const current = record?.runId === run?.id ? record : null;
  const status = current?.status ?? null;
  const candidate = status?.candidate;
  const receipt = status?.receipt;
  const ready = !!run && run.status === 'succeeded';
  const loading = ready && !current;
  const canApprove =
    !!candidate &&
    !!status?.candidate_sha256 &&
    !receipt &&
    reviewer.trim().length >= 2 &&
    consent &&
    !busy;
  async function approve() {
    if (!run || !status || !canApprove) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const receipt = await api.consentPreviewExports(run, status, reviewer, consent);
      setRecord({ runId: run.id, status: { ...status, receipt }, error: '' });
      setNotice('Named download consent was recorded for this preview session only.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The preview consent was rejected.');
    } finally {
      setBusy(false);
    }
  }
  async function download(role: PreviewExportRoleId, title: string) {
    if (!run || !status) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const sha = await api.downloadPreviewExport(run, status, role);
      setNotice(title + ' package verified and downloaded. SHA-256 ' + sha);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The preview download was rejected.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="preview-deliverables" aria-busy={loading || busy}>
      {!ready && (
        <div className="notice">
          <ShieldCheck size={18} />
          <p>
            This project has no successful generated native package in this captured release.
            Source-study documents do not create PCB, firmware or manufacturing outputs.
          </p>
        </div>
      )}
      {loading && (
        <p className="small muted" role="status">
          Inspecting staged native package identities…
        </p>
      )}
      {(error || current?.error) && (
        <div className="notice notice-error" role="alert">
          {error || current?.error}
        </div>
      )}
      {notice && (
        <p className="inline-notice preview-export-notice" role="status">
          <CheckCircle2 size={16} />
          {notice}
        </p>
      )}
      {ready && current && !candidate && !current.error && (
        <div className="notice notice-warning">
          <ShieldCheck size={18} />
          <p>
            No download candidate was staged for this particular captured run. Its native inspection
            and recorded source remain available.
          </p>
        </div>
      )}
      {candidate && (
        <>
          <div className="delivery-revision">
            <span className="status-badge green">Native source checks passed</span>
            <code>{candidate.design_revision}</code>
            <button className="text-button" onClick={onInspect}>
              Inspect design
              <ArrowRight size={14} />
            </button>
          </div>
          {receipt ? (
            <div className="notice notice-success">
              <CheckCircle2 size={19} />
              <div>
                <strong>Preview download consent recorded</strong>
                <p>
                  By {receipt.reviewer} · this protected login session only. Canonical engine export
                  approval and engineering sign-off are unchanged.
                </p>
              </div>
            </div>
          ) : (
            <section className="export-review panel-card" aria-label="Preview download review">
              <div>
                <div className="panel-title">
                  <FileCheck2 size={20} />
                  <h3>Review this exact package for download</h3>
                </div>
                <p id="preview-review-scope">
                  This named consent releases the staged files for this browser login session. It
                  does not record canonical backend export approval, engineering sign-off or
                  physical qualification.
                </p>
                <div className="review-digest">
                  <span>Source review ZIP SHA-256</span>
                  <code>{candidate.sha256}</code>
                </div>
                <p className="small muted">
                  All five role ZIPs are independently bound to this source archive and verified
                  before download.
                </p>
              </div>
              <div className="export-review-actions">
                <label className="field">
                  <span>Preview reviewer</span>
                  <input
                    value={reviewer}
                    onChange={(event) => setReviewer(event.target.value)}
                    maxLength={120}
                    required
                    autoComplete="name"
                    aria-describedby="preview-review-scope"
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
                  <span>
                    I consent to download the packages derived from this exact source archive.
                  </span>
                </label>
                <button
                  className="button button-primary"
                  disabled={!canApprove}
                  onClick={() => void approve()}
                >
                  <FileCheck2 size={16} />
                  Approve preview downloads
                </button>
              </div>
            </section>
          )}
        </>
      )}
      <div className="deliverable-list">
        {Object.entries(details).map(([id, detail]) => {
          const downloadItem = candidate?.downloads.find((item) => item.id === id);
          const Icon = detail.icon;
          return (
            <article className="deliverable-card" key={id} data-deliverable-id={id}>
              <div className="deliverable-card-top">
                <span className="deliverable-icon">
                  <Icon size={23} />
                </span>
                <span
                  className={cn(
                    'status-badge',
                    downloadItem?.status === 'partial'
                      ? 'amber'
                      : receipt && downloadItem
                        ? 'green'
                        : undefined,
                  )}
                >
                  {downloadItem
                    ? downloadItem.status === 'partial'
                      ? 'Native verification pending'
                      : receipt
                        ? 'Ready to download'
                        : 'Preview consent required'
                    : 'No staged package'}
                </span>
              </div>
              <h3>{detail.title}</h3>
              <p>{detail.subtitle}</p>
              {downloadItem && (
                <>
                  <p className="deliverable-detail">{downloadItem.detail}</p>
                  <details className="preview-package-identity">
                    <summary>Package identity</summary>
                    <p>
                      {downloadItem.filename} · {downloadItem.bytes.toLocaleString('en')} bytes
                    </p>
                    <code>{downloadItem.sha256}</code>
                  </details>
                </>
              )}
              <button
                className="button"
                disabled={!receipt || !downloadItem || busy}
                onClick={() => void download(id as PreviewExportRoleId, detail.title)}
              >
                <Download size={15} />
                Download {detail.title}
              </button>
            </article>
          );
        })}
      </div>
    </div>
  );
}
