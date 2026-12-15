import Ajv2020 from 'ajv/dist/2020';
import schema from '../../engineering/contracts/lab.schema.json';
import type {
  LabPlan,
  LabRun,
  Project,
  ProjectSummary,
  ProjectTemplate,
  SkillManifest,
  Capabilities,
  Deliverable,
  DeliverableList,
} from './contracts.generated';
import type {
  PromptAssessment,
  PromptRequest,
  RunEvent,
  Artifact,
  ExportReviewRequest,
} from './engine-contracts.generated';
import {
  fetchPreviewExport,
  type PreviewExportRoleId,
  type PreviewExportStatus,
} from './preview-exports';
export { getPreviewExportStatus, consentPreviewExports } from './preview-exports';
export type {
  PreviewExportCandidate,
  PreviewExportDownload,
  PreviewExportReceipt,
  PreviewExportRoleId,
  PreviewExportStatus,
} from './preview-exports';

export type {
  LabPlan,
  LabRun,
  Project,
  ProjectSummary,
  ProjectTemplate,
  PromptAssessment,
  PromptRequest,
  RunEvent,
  Artifact,
  SkillManifest,
  Capabilities,
  Deliverable,
};
export type PlanMode = 'local' | 'openai';
export type Deliverables = DeliverableList;
export type SupplierReport = {
  status: string;
  observed_at: string | null;
  lines: {
    mpn: string;
    status: string;
    required_quantity: number;
    supplier_offers: {
      supplier_sku: string;
      stock_quantity: number | null;
      price_breaks: {
        minimum_quantity: number;
        currency: string | null;
        unit_price: string | null;
      }[];
    }[];
  }[];
};
export type CandidateReport = {
  status: 'candidates_only';
  query: string;
  controlled_library_changed: false;
  source: {
    filename: string;
    sha256: string;
    encoding: string;
    catalog_records: number;
    rejected_source_lines: number[];
  };
  match_count: number;
  results: {
    name: string;
    description: string;
    package: string;
    manufacturer_part_number: string;
    manufacturer: string;
    library_path: string;
    kind: 'symbol' | 'footprint';
    source_line: number;
    match: string;
  }[];
};

const basePath = process.env.NEXT_PUBLIC_BASE_PATH || '';
export const isReadOnlyPreview = process.env.NEXT_PUBLIC_LAB_PREVIEW === '1';
export const previewReadOnlyMessage =
  'Design editing, tool execution and canonical engine export approval remain read-only here. Named browser download consent is available for the captured packages.';
export const apiUrl = (path: string) => basePath + '/api/lab' + path;
const ajv = new Ajv2020({ strict: false, allErrors: true });
ajv.addSchema(schema, 'lab-contracts');
const validators = new Map<string, ReturnType<typeof ajv.compile>>();
function checked<T>(name: string, value: unknown): T {
  let validate = validators.get(name);
  if (!validate) {
    validate = ajv.getSchema('lab-contracts#/$defs/' + name);
    if (!validate) throw new Error('The lab response contract is unavailable.');
    validators.set(name, validate);
  }
  if (!validate(value))
    throw new Error('The lab service returned an invalid ' + name + ' response.');
  return value as T;
}
export class LabError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'LabError';
  }
}
async function request(path: string, init: RequestInit = {}) {
  if (isReadOnlyPreview && !['GET', 'HEAD'].includes((init.method ?? 'GET').toUpperCase()))
    throw new LabError(previewReadOnlyMessage, 405);
  let response: Response;
  try {
    response = await fetch(apiUrl(path), {
      cache: 'no-store',
      ...init,
      signal: init.signal ?? AbortSignal.timeout(45000),
    });
  } catch (reason) {
    if (reason instanceof DOMException && reason.name === 'AbortError') throw reason;
    throw new LabError(
      isReadOnlyPreview
        ? 'The protected snapshot could not be loaded. Refresh the preview or sign in again.'
        : 'The lab service is unavailable. Start the local lab to load and generate projects.',
      503,
    );
  }
  let value: unknown;
  try {
    value = await response.json();
  } catch {
    throw new LabError(
      'The lab service did not return a valid response. Check the local service connection.',
      response.status || 503,
    );
  }
  if (!response.ok) {
    const detail =
      typeof value === 'object' && value !== null && 'detail' in value ? value.detail : null;
    throw new LabError(
      typeof detail === 'string'
        ? detail
        : 'The request could not be accepted. Check the supplied values.',
      response.status,
    );
  }
  return value;
}
const json = (value: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(value),
});
export async function getCapabilities(signal?: AbortSignal): Promise<Capabilities> {
  return checked('Capabilities', await request('/capabilities', { signal }));
}
export async function getSkills(signal?: AbortSignal): Promise<SkillManifest[]> {
  const value = await request('/skills', { signal });
  if (!Array.isArray(value)) throw new Error('The reviewed skill list is invalid.');
  return value.map((item) => checked<SkillManifest>('SkillManifest', item));
}
export async function getLibraryCandidates(query: string, kind: string): Promise<CandidateReport> {
  if (isReadOnlyPreview)
    throw new LabError('Live library search is available in the local application.', 405);
  const value = await request(
    '/library/candidates?q=' +
      encodeURIComponent(query) +
      (kind ? '&kind=' + encodeURIComponent(kind) : ''),
  );
  if (!value || typeof value !== 'object')
    throw new Error('The candidate source report is invalid.');
  const report = value as CandidateReport;
  if (
    report.status !== 'candidates_only' ||
    report.controlled_library_changed !== false ||
    !report.source ||
    typeof report.source.filename !== 'string' ||
    !/^[a-f0-9]{64}$/.test(report.source.sha256) ||
    !Number.isInteger(report.match_count) ||
    !Array.isArray(report.results) ||
    report.results.length > 50 ||
    report.results.some(
      (part) =>
        !part ||
        typeof part.name !== 'string' ||
        typeof part.description !== 'string' ||
        typeof part.manufacturer_part_number !== 'string' ||
        typeof part.library_path !== 'string' ||
        !['symbol', 'footprint'].includes(part.kind) ||
        !Number.isInteger(part.source_line) ||
        part.source_line < 1,
    )
  )
    throw new Error('The candidate source report is invalid.');
  return report;
}
export async function listProjects(signal?: AbortSignal): Promise<ProjectSummary[]> {
  const value = await request('/projects', { signal });
  if (!Array.isArray(value)) throw new Error('The project list is invalid.');
  return value.map((item) => checked<ProjectSummary>('ProjectSummary', item));
}
export async function getProjectTemplates(signal?: AbortSignal): Promise<ProjectTemplate[]> {
  const value = await request('/project-templates', { signal });
  if (!Array.isArray(value)) throw new Error('The reviewed project template list is invalid.');
  return value.map((item) => checked<ProjectTemplate>('ProjectTemplate', item));
}
export async function createProjectFromTemplate(
  id: string,
  title?: string,
  idempotencyKey: string = crypto.randomUUID(),
): Promise<Project> {
  return checked(
    'Project',
    await request('/project-templates/' + encodeURIComponent(id) + '/projects', {
      ...json(title === undefined ? {} : { title }),
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
    }),
  );
}
export async function createProject(title: string, body: PromptRequest): Promise<Project> {
  return checked('Project', await request('/projects', json({ title, request: body })));
}
export async function getProject(id: string, signal?: AbortSignal): Promise<Project> {
  return checked('Project', await request('/projects/' + encodeURIComponent(id), { signal }));
}
export async function saveProject(
  id: string,
  version: number,
  title: string,
  body: PromptRequest,
): Promise<Project> {
  return checked(
    'Project',
    await request('/projects/' + encodeURIComponent(id), {
      ...json({ version, title, request: body }),
      method: 'PATCH',
    }),
  );
}
export async function assessProject(id: string): Promise<PromptAssessment> {
  return checked(
    'PromptAssessment',
    await request('/projects/' + encodeURIComponent(id) + '/assess', json({})),
  );
}
export async function planProject(id: string, mode: PlanMode): Promise<LabPlan> {
  return checked(
    'LabPlan',
    await request('/projects/' + encodeURIComponent(id) + '/plan', json({ mode })),
  );
}
export async function startRun(
  id: string,
  review: {
    version: number;
    input_hash: string;
    reviewer: string;
    brief: true;
    parts: true;
    changes: true;
  },
): Promise<LabRun> {
  return checked(
    'LabRun',
    await request('/projects/' + encodeURIComponent(id) + '/runs', {
      ...json(review),
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    }),
  );
}
export async function getRun(id: string, signal?: AbortSignal): Promise<LabRun> {
  return checked('LabRun', await request('/runs/' + encodeURIComponent(id), { signal }));
}
export async function getEvents(id: string, signal?: AbortSignal): Promise<RunEvent[]> {
  const value = await request('/runs/' + encodeURIComponent(id) + '/events?after=0', { signal });
  if (!Array.isArray(value)) throw new Error('The run event list is invalid.');
  return value.map((item) => checked<RunEvent>('RunEvent', item));
}
export async function runAction(id: string, action: 'cancel' | 'resume'): Promise<LabRun> {
  return checked(
    'LabRun',
    await request('/runs/' + encodeURIComponent(id) + '/' + action, json({})),
  );
}
export async function approveExport(id: string, review: ExportReviewRequest): Promise<LabRun> {
  return checked(
    'LabRun',
    await request('/runs/' + encodeURIComponent(id) + '/export-review', json(review)),
  );
}
export async function getDeliverables(id: string): Promise<Deliverables> {
  return checked(
    'DeliverableList',
    await request('/runs/' + encodeURIComponent(id) + '/deliverables'),
  );
}
export async function getSupplier(id: string, quantity: number): Promise<SupplierReport> {
  return request(
    '/runs/' + encodeURIComponent(id) + '/supplier-bom?boards=' + quantity,
    json({}),
  ) as Promise<SupplierReport>;
}
export async function artifactBlob(runId: string, artifact: Artifact) {
  if (isReadOnlyPreview)
    throw new LabError('Native file downloads are unavailable in this protected preview.', 405);
  const response = await fetch(
    apiUrl('/runs/' + encodeURIComponent(runId) + '/artifacts/' + encodeURIComponent(artifact.id)),
    { cache: 'no-store', signal: AbortSignal.timeout(45000) },
  );
  if (!response.ok) throw new Error('The checked artifact could not be loaded.');
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength !== artifact.bytes || (await sha256(bytes)) !== artifact.sha256)
    throw new Error('The artifact changed after verification.');
  return new Blob([bytes], { type: artifact.media_type });
}
export async function downloadRole(role: Deliverable) {
  if (isReadOnlyPreview)
    throw new LabError('Native package downloads are unavailable in this protected preview.', 405);
  if (
    !role.download_path ||
    !/^\/runs\/[A-Za-z0-9_.:-]+\/deliverables\/[a-z-]+$/.test(role.download_path) ||
    !role.filename ||
    !/^[A-Za-z0-9_. -]+\.zip$/.test(role.filename)
  )
    throw new Error('This output is not available for download.');
  const response = await fetch(apiUrl(role.download_path), {
    cache: 'no-store',
    signal: AbortSignal.timeout(45000),
  });
  if (!response.ok)
    throw new Error(
      'Export approval is required, or this package changed. Refresh the run evidence.',
    );
  const bytes = await response.arrayBuffer();
  const signature = new Uint8Array(bytes, 0, Math.min(4, bytes.byteLength));
  if (![80, 75, 3, 4].every((n, i) => signature[i] === n))
    throw new Error('The lab did not return a valid ZIP archive.');
  const etag = response.headers.get('etag')?.replace(/^"|"$/g, '');
  if (!etag || !/^[a-f0-9]{64}$/.test(etag) || (await sha256(bytes)) !== etag)
    throw new Error('The download did not match its checked digest.');
  saveFile(role.filename, bytes, 'application/zip');
}
export async function downloadPreviewExport(
  run: LabRun,
  status: PreviewExportStatus,
  role: PreviewExportRoleId,
) {
  const result = await fetchPreviewExport(run, status, role);
  saveFile(result.filename, result.bytes, 'application/zip');
  return result.sha256;
}
async function sha256(bytes: ArrayBuffer) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (n) =>
    n.toString(16).padStart(2, '0'),
  ).join('');
}
export function saveFile(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function signOutPreview(): Promise<void> {
  if (!isReadOnlyPreview) return;
  const worker = navigator.serviceWorker?.controller;
  if (!worker) throw new Error('The protected preview session is unavailable. Reload this page.');
  await new Promise<void>((resolve, reject) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => {
      channel.port1.close();
      reject(new Error('The preview could not confirm sign-out. Reload and try again.'));
    }, 5000);
    channel.port1.onmessage = (event) => {
      if (event.data?.type !== 'protected-pages:logged-out') return;
      clearTimeout(timer);
      channel.port1.close();
      resolve();
    };
    worker.postMessage({ type: 'protected-pages:logout' }, [channel.port2]);
  });
  window.location.replace(basePath + '/');
}
