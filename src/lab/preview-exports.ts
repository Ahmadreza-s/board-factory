import type { LabRun } from './contracts.generated';

export const previewExportRoleIds = [
  'design',
  'simulate',
  'schematic',
  'boq-bom',
  'test-debug',
] as const;
export type PreviewExportRoleId = (typeof previewExportRoleIds)[number];
export type PreviewExportDownload = {
  id: PreviewExportRoleId;
  label: string;
  status: 'available' | 'partial';
  detail: string;
  path: string;
  file: string;
  filename: string;
  bytes: number;
  sha256: string;
};
export type PreviewExportCandidate = {
  project_id: string;
  project_version: number;
  run_id: string;
  design_revision: string;
  input_hash: string;
  attempt_id: string;
  artifact_id: string;
  sha256: string;
  bytes: number;
  downloads: PreviewExportDownload[];
};
export type PreviewExportReceipt = {
  scope: 'preview-session';
  review_id: string;
  reviewer: string;
  approved_at: string;
  run_id: string;
  input_hash: string;
  artifact_id: string;
  sha256: string;
  candidate_sha256: string;
  release: string;
  engineering_approved: false;
  physical_testing: 'pending';
};
export type PreviewExportStatus = {
  candidate: PreviewExportCandidate | null;
  candidate_sha256: string | null;
  receipt: PreviewExportReceipt | null;
};
type Challenge = {
  challenge: string;
  expires_at: string;
  candidate: PreviewExportCandidate;
  candidate_sha256: string;
};
const digest = /^[a-f0-9]{64}$/;
const maxExportBytes = 64 * 1024 * 1024;
const basePath = process.env.NEXT_PUBLIC_BASE_PATH || '';

function ensure(value: unknown, detail: string): asserts value {
  if (!value) throw new Error(detail);
}
function validBytes(value: unknown): value is number {
  return (
    Number.isSafeInteger(value) && (value as number) > 0 && (value as number) <= maxExportBytes
  );
}
function validReviewer(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value === value.trim() &&
    value.length >= 2 &&
    value.length <= 120 &&
    !Array.from(value).some(
      (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
    )
  );
}

/** A browser download receipt never changes the engine's immutable review record. */
export function checkedPreviewExportCandidate(value: unknown, run: LabRun): PreviewExportCandidate {
  const candidate = value as PreviewExportCandidate;
  const source = run.artifacts.find((artifact) => artifact.id === candidate?.artifact_id);
  ensure(
    run.status === 'succeeded' &&
      run.result &&
      candidate &&
      candidate.run_id === run.id &&
      candidate.project_id === run.project_id &&
      candidate.project_version === run.project_version &&
      candidate.design_revision === run.design_revision &&
      candidate.input_hash === run.input_hash &&
      candidate.attempt_id === run.result.attempt_id &&
      source &&
      source.attempt_id === run.result.attempt_id &&
      source.path.endsWith('/outputs/review.zip') &&
      candidate.sha256 === source.sha256 &&
      candidate.bytes === source.bytes &&
      digest.test(candidate.sha256) &&
      validBytes(candidate.bytes),
    'The preview export candidate differs from the exact native run/source package.',
  );
  ensure(
    Array.isArray(candidate.downloads) &&
      candidate.downloads.length === previewExportRoleIds.length &&
      new Set(candidate.downloads.map((item) => item?.id)).size === previewExportRoleIds.length,
    'The preview release must contain five distinct role packages.',
  );
  for (const item of candidate.downloads) {
    ensure(
      item &&
        previewExportRoleIds.includes(item.id) &&
        ['available', 'partial'].includes(item.status) &&
        typeof item.label === 'string' &&
        !!item.label.trim() &&
        typeof item.detail === 'string' &&
        item.path === '/api/lab/runs/' + run.id + '/preview-deliverables/' + item.id &&
        typeof item.file === 'string' &&
        item.file.startsWith('snapshot/') &&
        !item.file.includes('..') &&
        !item.file.includes('\\') &&
        /^[A-Za-z0-9_. -]+\.zip$/.test(item.filename) &&
        digest.test(item.sha256) &&
        validBytes(item.bytes),
      'A preview role package has invalid content identity or download scope.',
    );
  }
  return candidate;
}
export function checkedPreviewExportReceipt(
  value: unknown,
  candidate: PreviewExportCandidate,
  fingerprint: string,
): PreviewExportReceipt {
  const receipt = value as PreviewExportReceipt;
  ensure(
    receipt &&
      receipt.scope === 'preview-session' &&
      typeof receipt.review_id === 'string' &&
      !!receipt.review_id &&
      validReviewer(receipt.reviewer) &&
      Number.isFinite(Date.parse(receipt.approved_at)) &&
      receipt.run_id === candidate.run_id &&
      receipt.input_hash === candidate.input_hash &&
      receipt.artifact_id === candidate.artifact_id &&
      receipt.sha256 === candidate.sha256 &&
      receipt.candidate_sha256 === fingerprint &&
      digest.test(fingerprint) &&
      typeof receipt.release === 'string' &&
      !!receipt.release &&
      receipt.engineering_approved === false &&
      receipt.physical_testing === 'pending',
    'Preview download consent does not match this captured release and source hash.',
  );
  return receipt;
}

async function workerRequest(message: Record<string, unknown>): Promise<Record<string, unknown>> {
  ensure(
    process.env.NEXT_PUBLIC_LAB_PREVIEW === '1',
    'Preview-session download consent is available only in the protected preview.',
  );
  const worker = navigator.serviceWorker?.controller;
  ensure(worker, 'Unlock the protected preview before reviewing downloads.');
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => {
      channel.port1.close();
      reject(new Error('The protected download session did not respond. Reload and review again.'));
    }, 10000);
    channel.port1.onmessage = (event) => {
      clearTimeout(timer);
      channel.port1.close();
      if (!event.data || typeof event.data !== 'object') {
        reject(new Error('The protected download session returned an invalid response.'));
        return;
      }
      if (event.data.error) {
        reject(
          new Error(
            typeof event.data.error === 'string'
              ? event.data.error
              : 'The protected download request was rejected.',
          ),
        );
        return;
      }
      if (event.data.type !== message.type) {
        reject(new Error('The protected download session returned an unrelated response.'));
        return;
      }
      resolve(event.data);
    };
    try {
      worker.postMessage(message, [channel.port2]);
    } catch (reason) {
      clearTimeout(timer);
      channel.port1.close();
      reject(reason);
    }
  });
}

export async function getPreviewExportStatus(run: LabRun): Promise<PreviewExportStatus> {
  const message = await workerRequest({ type: 'protected-pages:export-status', run_id: run.id });
  if (message.candidate == null) {
    ensure(message.receipt == null, 'A preview receipt has no staged source package.');
    return { candidate: null, candidate_sha256: null, receipt: null };
  }
  const candidate = checkedPreviewExportCandidate(message.candidate, run);
  ensure(
    typeof message.candidate_sha256 === 'string' && digest.test(message.candidate_sha256),
    'The staged role-package fingerprint is invalid.',
  );
  return {
    candidate,
    candidate_sha256: message.candidate_sha256,
    receipt:
      message.receipt == null
        ? null
        : checkedPreviewExportReceipt(message.receipt, candidate, message.candidate_sha256),
  };
}

export async function consentPreviewExports(
  run: LabRun,
  expected: PreviewExportStatus,
  reviewer: string,
  consent: boolean,
): Promise<PreviewExportReceipt> {
  const name = reviewer.trim();
  ensure(
    validReviewer(name) && consent === true,
    'Enter a reviewer name and explicitly consent to the exact source archive.',
  );
  ensure(
    expected.candidate && expected.candidate_sha256,
    'No native package was staged for this preview release.',
  );
  const challenge = (await workerRequest({
    type: 'protected-pages:export-challenge',
    run_id: run.id,
  })) as unknown as Challenge;
  const candidate = checkedPreviewExportCandidate(challenge.candidate, run);
  ensure(
    challenge.candidate_sha256 === expected.candidate_sha256 &&
      candidate.sha256 === expected.candidate.sha256 &&
      typeof challenge.challenge === 'string' &&
      !!challenge.challenge &&
      Number.isFinite(Date.parse(challenge.expires_at)) &&
      Date.parse(challenge.expires_at) > Date.now(),
    'The captured package changed or its review challenge expired. Reload and review the current release.',
  );
  const result = await workerRequest({
    type: 'protected-pages:export-consent',
    challenge: challenge.challenge,
    reviewer: name,
    consent: true,
    run_id: run.id,
    input_hash: run.input_hash,
    artifact_id: candidate.artifact_id,
    sha256: candidate.sha256,
    candidate_sha256: challenge.candidate_sha256,
  });
  return checkedPreviewExportReceipt(result.receipt, candidate, challenge.candidate_sha256);
}

export async function verifiedPreviewExportBytes(
  response: Response,
  item: PreviewExportDownload,
): Promise<ArrayBuffer> {
  ensure(
    response.ok &&
      response.status === 200 &&
      (response.headers.get('content-type') || '').split(';')[0] === 'application/zip' &&
      response.headers.get('etag') === '"' + item.sha256 + '"',
    'The preview download is locked or differs from the consented package digest.',
  );
  const declared = response.headers.get('content-length');
  ensure(
    validBytes(item.bytes) && (declared === null || Number(declared) === item.bytes),
    'The preview ZIP size differs from the staged package.',
  );
  const reader = response.body?.getReader();
  ensure(reader, 'The preview package has no download body.');
  const bytes = new Uint8Array(item.bytes);
  let position = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    if (position + chunk.value.byteLength > item.bytes) {
      await reader.cancel();
      throw new Error('The preview ZIP exceeds its consented size.');
    }
    bytes.set(chunk.value, position);
    position += chunk.value.byteLength;
  }
  const actual = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (value) =>
    value.toString(16).padStart(2, '0'),
  ).join('');
  ensure(
    position === item.bytes &&
      actual === item.sha256 &&
      [80, 75, 3, 4].every((value, index) => bytes[index] === value),
    'The downloaded ZIP failed its exact byte/digest verification.',
  );
  return bytes.buffer;
}

export async function fetchPreviewExport(
  run: LabRun,
  expected: PreviewExportStatus,
  role: PreviewExportRoleId,
) {
  const current = await getPreviewExportStatus(run);
  ensure(
    current.candidate && current.receipt && current.candidate_sha256 === expected.candidate_sha256,
    'Review this exact captured package in the current preview session before downloading.',
  );
  const item = current.candidate.downloads.find((download) => download.id === role);
  ensure(item, 'The selected role package is unavailable in this captured release.');
  const response = await fetch(basePath + item.path, {
    cache: 'no-store',
    signal: AbortSignal.timeout(60000),
  });
  return {
    filename: item.filename,
    sha256: item.sha256,
    bytes: await verifiedPreviewExportBytes(response, item),
  };
}
