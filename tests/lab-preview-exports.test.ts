import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import type { LabRun } from '../src/lab/contracts.generated';
import {
  checkedPreviewExportCandidate,
  checkedPreviewExportReceipt,
  consentPreviewExports,
  previewExportRoleIds,
  verifiedPreviewExportBytes,
  type PreviewExportCandidate,
} from '../src/lab/preview-exports';

const payload = Uint8Array.from([
  80,
  75,
  3,
  4,
  ...new TextEncoder().encode('content-bound staged native role'),
]);
const zipHash = createHash('sha256').update(payload).digest('hex');
const sourceHash = 'a'.repeat(64);
function fixture() {
  const run = {
    id: 'run-one',
    project_id: 'project-one',
    project_version: 2,
    design_revision: 'p3-source',
    input_hash: 'b'.repeat(64),
    status: 'succeeded',
    result: { attempt_id: 'attempt-one' },
    artifacts: [
      {
        id: 'review-one',
        attempt_id: 'attempt-one',
        path: 'attempts/attempt-one/outputs/review.zip',
        sha256: sourceHash,
        bytes: 1500,
      },
    ],
  } as unknown as LabRun;
  const candidate: PreviewExportCandidate = {
    project_id: run.project_id,
    project_version: run.project_version,
    run_id: run.id,
    design_revision: run.design_revision,
    input_hash: run.input_hash,
    attempt_id: 'attempt-one',
    artifact_id: 'review-one',
    sha256: sourceHash,
    bytes: 1500,
    downloads: previewExportRoleIds.map((id) => ({
      id,
      label: id,
      status: id === 'simulate' || id === 'schematic' ? 'partial' : 'available',
      detail: 'Verified source subset',
      path: '/api/lab/runs/run-one/preview-deliverables/' + id,
      file: 'snapshot/' + id + '.zip',
      filename: 'board-factory-' + id + '.zip',
      bytes: payload.byteLength,
      sha256: zipHash,
    })),
  };
  return { run, candidate };
}
test('browser candidates bind exact native run/attempt/input/source bytes and all five distinct role paths', () => {
  const { run, candidate } = fixture();
  assert.equal(checkedPreviewExportCandidate(candidate, run), candidate);
  for (const changed of [
    { ...candidate, input_hash: 'c'.repeat(64) },
    { ...candidate, project_version: 3 },
    { ...candidate, attempt_id: 'old-attempt' },
    { ...candidate, sha256: 'd'.repeat(64) },
    { ...candidate, downloads: [candidate.downloads[0], ...candidate.downloads.slice(0, 4)] },
  ])
    assert.throws(() => checkedPreviewExportCandidate(changed, run));
  assert.throws(
    () =>
      checkedPreviewExportCandidate(
        {
          ...candidate,
          downloads: candidate.downloads.map((item) => ({
            ...item,
            path: '/api/lab/runs/other/preview-deliverables/' + item.id,
          })),
        },
        run,
      ),
    /scope/,
  );
});
test('preview receipts cannot claim engineering approval or apply to a revised source/role fingerprint; consent is explicit', async () => {
  const { run, candidate } = fixture();
  const fingerprint = 'e'.repeat(64);
  const receipt = {
    scope: 'preview-session',
    review_id: 'receipt-one',
    reviewer: 'Actual operator',
    approved_at: new Date().toISOString(),
    run_id: run.id,
    input_hash: run.input_hash,
    artifact_id: candidate.artifact_id,
    sha256: candidate.sha256,
    candidate_sha256: fingerprint,
    release: 'sealed-release',
    engineering_approved: false,
    physical_testing: 'pending',
  };
  assert.equal(
    checkedPreviewExportReceipt(receipt, candidate, fingerprint).scope,
    'preview-session',
  );
  for (const changed of [
    { ...receipt, engineering_approved: true },
    { ...receipt, scope: 'canonical-engine' },
    { ...receipt, sha256: 'f'.repeat(64) },
    { ...receipt, reviewer: ' ' },
    { ...receipt, candidate_sha256: '1'.repeat(64) },
  ])
    assert.throws(() => checkedPreviewExportReceipt(changed, candidate, fingerprint));
  const status = { candidate, candidate_sha256: fingerprint, receipt: null };
  await assert.rejects(consentPreviewExports(run, status, '', true), /reviewer name/);
  await assert.rejects(
    consentPreviewExports(run, status, 'Actual operator', false),
    /explicitly consent/,
  );
  assert.equal(run.review, undefined);
});
test('downloaded ZIP bytes require exact size, full content digest, ETag and MIME; oversized/tampered data never passes', async () => {
  const item = fixture().candidate.downloads[0];
  const response = (body: Uint8Array, etag = '"' + zipHash + '"', type = 'application/zip') =>
    new Response(body, { headers: { ETag: etag, 'Content-Type': type } });
  assert.deepEqual(
    new Uint8Array(await verifiedPreviewExportBytes(response(payload), item)),
    payload,
  );
  await assert.rejects(
    verifiedPreviewExportBytes(response(payload, '"' + '0'.repeat(64) + '"'), item),
    /locked|digest/,
  );
  await assert.rejects(
    verifiedPreviewExportBytes(response(payload, undefined, 'text/html'), item),
    /locked|digest/,
  );
  const changed = payload.slice();
  changed[5] ^= 1;
  await assert.rejects(verifiedPreviewExportBytes(response(changed), item), /digest verification/);
  await assert.rejects(
    verifiedPreviewExportBytes(response(new Uint8Array(payload.byteLength + 1)), item),
    /exceeds/,
  );
});
