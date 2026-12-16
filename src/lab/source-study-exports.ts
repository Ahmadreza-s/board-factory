import type { Project } from './contracts.generated';
import { deliverableRoleLabels } from './deliverable-roles';
import { referenceSourceBinding, type ReferenceAnalysis } from './reference-project';

export const sourceStudyRoleIds = [
  'design',
  'simulate',
  'schematic',
  'boq-bom',
  'test-debug',
] as const;
export type SourceStudyRoleId = (typeof sourceStudyRoleIds)[number];
export const sourceStudyRoleLabels: Readonly<Record<SourceStudyRoleId, string>> =
  deliverableRoleLabels;
export type SourceStudyFileInput = { path: string; content: string; media_type: string };
export type SourceStudyRoleInput = {
  id: SourceStudyRoleId;
  label?: string;
  detail: string;
  files: readonly SourceStudyFileInput[];
};
export type SourceStudyContext = {
  project: Project;
  analysis: ReferenceAnalysis;
  study: unknown;
};
export type SourceStudyIdentity = {
  project_id: string;
  project_version: number;
  document_id: string;
  pdf_sha256: string;
  text_sha256: string;
  analysis_sha256: string;
  study_sha256: string;
  variants: string[];
};
type StudyStatus = {
  native_design: 'not_available';
  bom: 'not_available';
  pinout: 'not_provided';
  physical_validation: 'not_performed';
  engineering_approved: false;
  manufacturing_ready: false;
};
export type SourceStudyManifest = {
  schema_version: 1;
  kind: 'source-study-delivery';
  analysis_only: true;
  identity: SourceStudyIdentity;
  role: { id: SourceStudyRoleId; label: string };
  status: StudyStatus;
  inventory_scope: 'payload_files_excluding_this_manifest';
  files: { path: string; media_type: string; bytes: number; sha256: string }[];
  limitations: string[];
};
export type SourceStudyPackage = {
  id: SourceStudyRoleId;
  label: string;
  detail: string;
  status: 'partial';
  filename: string;
  bytes: number;
  sha256: string;
  manifest: SourceStudyManifest;
  archive: Uint8Array;
};
export type SourceStudyRelease = {
  schema_version: 1;
  kind: 'source-study-release';
  analysis_only: true;
  identity: SourceStudyIdentity;
  roles: SourceStudyPackage[];
  candidate_sha256: string;
  engineering_approved: false;
  manufacturing_ready: false;
  physical_validation: 'not_performed';
};
/** Acknowledges these analysis bytes only; it is neither a server review nor engineering approval. */
export type SourceStudyReceipt = {
  scope: 'source-study-download';
  review_id: string;
  reviewer: string;
  consented_at: string;
  consent: true;
  identity: SourceStudyIdentity;
  candidate_sha256: string;
  engineering_approved: false;
  manufacturing_ready: false;
  physical_validation: 'not_performed';
};

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const digestPattern = /^[a-f0-9]{64}$/;
const manifestPath = 'DELIVERY-MANIFEST.json';
const maxFileBytes = 4 * 1024 * 1024;
const maxPackageBytes = 16 * 1024 * 1024;
const maxFiles = 128;
const fileTypes: Readonly<Record<string, string>> = {
  json: 'application/json',
  md: 'text/markdown',
  csv: 'text/csv',
  svg: 'image/svg+xml',
  txt: 'text/plain',
};
const studyStatus: StudyStatus = {
  native_design: 'not_available',
  bom: 'not_available',
  pinout: 'not_provided',
  physical_validation: 'not_performed',
  engineering_approved: false,
  manufacturing_ready: false,
};

function ensure(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function compare(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Matches the numerical study's recursive sorted-key JSON, independent of insertion order. */
export function sourceStudyCanonicalJson(value: unknown): string {
  const active = new Set<object>();
  type JsonValue = null | string | boolean | number | JsonValue[] | { [key: string]: JsonValue };
  function normalize(item: unknown): JsonValue {
    if (item === null || typeof item === 'string' || typeof item === 'boolean') return item;
    if (typeof item === 'number') {
      ensure(Number.isFinite(item), 'Study JSON cannot contain non-finite numbers.');
      return item;
    }
    ensure(typeof item === 'object' && item !== null, 'Study JSON contains an unsupported value.');
    ensure(!active.has(item), 'Study JSON cannot contain circular references.');
    active.add(item);
    let result: JsonValue;
    if (Array.isArray(item)) result = Array.from(item, normalize);
    else {
      const prototype = Object.getPrototypeOf(item);
      ensure(
        prototype === Object.prototype || prototype === null,
        'Study JSON must contain plain objects.',
      );
      result = Object.fromEntries(
        Object.keys(item)
          .sort(compare)
          .map((key) => [key, normalize((item as Record<string, unknown>)[key])]),
      );
    }
    active.delete(item);
    return result;
  }
  return JSON.stringify(normalize(value));
}

export async function sourceStudySha256(value: string | Uint8Array): Promise<string> {
  ensure(
    globalThis.crypto?.subtle,
    'Analysis download verification requires a secure browser context.',
  );
  const input = typeof value === 'string' ? encoder.encode(value) : new Uint8Array(value);
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', input)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

function containsExcerpt(value: string, excerpt: string) {
  return value.includes(excerpt) || value.includes(JSON.stringify(excerpt).slice(1, -1));
}

async function contextIdentity(context: SourceStudyContext): Promise<SourceStudyIdentity> {
  const { project, analysis, study } = context;
  const binding = referenceSourceBinding(project, analysis);
  ensure(binding.matches, binding.reason);
  ensure(
    typeof project.id === 'string' &&
      project.id.length > 0 &&
      project.id.length <= 160 &&
      Number.isSafeInteger(project.version) &&
      project.version >= 1 &&
      digestPattern.test(analysis.source.text_sha256),
    'The analysis project or source text fingerprint is invalid.',
  );
  const document = project.request.documents!.find((item) => item.id === analysis.document_id)!;
  ensure(
    (await sourceStudySha256(document.text)) === analysis.source.text_sha256,
    'The saved source text failed its exact fingerprint verification.',
  );
  const analysisHash = await sourceStudySha256(sourceStudyCanonicalJson(analysis));
  ensure(
    record(study) &&
      typeof study.method_version === 'string' &&
      study.method_version.length > 0 &&
      study.source_sha256 === analysis.source.sha256 &&
      study.source_text_sha256 === analysis.source.text_sha256 &&
      study.analysis_sha256 === analysisHash,
    'The numerical study is not bound to this exact reviewed analysis and PDF source.',
  );
  const studyJson = sourceStudyCanonicalJson(study);
  ensure(
    !containsExcerpt(studyJson, analysis.source.extracted_text),
    'Raw source text cannot be included in the analysis download.',
  );
  return {
    project_id: project.id,
    project_version: project.version,
    document_id: analysis.document_id,
    pdf_sha256: analysis.source.sha256,
    text_sha256: analysis.source.text_sha256,
    analysis_sha256: analysisHash,
    study_sha256: await sourceStudySha256(studyJson),
    variants: analysis.variants.map((variant) => variant.model),
  };
}

function checkedPath(path: unknown): asserts path is string {
  ensure(
    typeof path === 'string' &&
      path.length > 0 &&
      path.length <= 200 &&
      path.split('/').every((part) => /^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(part)),
    'An analysis file has an unsafe archive path.',
  );
}
function checkedFile(file: SourceStudyFileInput, excerpt: string) {
  checkedPath(file.path);
  ensure(file.path.toLowerCase() !== manifestPath.toLowerCase(), 'The manifest path is reserved.');
  const extension = file.path.split('.').at(-1)!;
  ensure(
    typeof fileTypes[extension] === 'string' &&
      fileTypes[extension] === file.media_type &&
      typeof file.content === 'string',
    'Analysis packages accept documented text, JSON, CSV and SVG files only.',
  );
  ensure(
    file.content.length > 0 && !containsExcerpt(file.content, excerpt),
    'An analysis file is empty or includes raw source text.',
  );
  const bytes = encoder.encode(file.content);
  ensure(bytes.byteLength <= maxFileBytes, 'An analysis file exceeds the package size limit.');
  return bytes;
}

const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});
function crc32(bytes: Uint8Array): number {
  let value = 0xffffffff;
  for (const byte of bytes) value = crcTable[(value ^ byte) & 255] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

/** ZIP method 0, UTF-8 names, fixed 1980 date; no compression, network or third-party writer. */
function storedZip(files: readonly { path: string; data: Uint8Array }[]): Uint8Array {
  ensure(
    files.length > 0 && files.length <= maxFiles + 1,
    'The analysis archive has too many files.',
  );
  const entries = files.map((file) => ({
    ...file,
    name: encoder.encode(file.path),
    crc: crc32(file.data),
    offset: 0,
  }));
  const localLength = entries.reduce(
    (sum, file) => sum + 30 + file.name.length + file.data.length,
    0,
  );
  const centralLength = entries.reduce((sum, file) => sum + 46 + file.name.length, 0);
  const bytes = new Uint8Array(localLength + centralLength + 22);
  ensure(bytes.length <= maxPackageBytes, 'The analysis archive exceeds the package size limit.');
  const view = new DataView(bytes.buffer);
  let position = 0;
  for (const file of entries) {
    file.offset = position;
    view.setUint32(position, 0x04034b50, true);
    view.setUint16(position + 4, 20, true);
    view.setUint16(position + 6, 0x0800, true);
    view.setUint16(position + 12, 33, true);
    view.setUint32(position + 14, file.crc, true);
    view.setUint32(position + 18, file.data.length, true);
    view.setUint32(position + 22, file.data.length, true);
    view.setUint16(position + 26, file.name.length, true);
    bytes.set(file.name, position + 30);
    bytes.set(file.data, position + 30 + file.name.length);
    position += 30 + file.name.length + file.data.length;
  }
  for (const file of entries) {
    view.setUint32(position, 0x02014b50, true);
    view.setUint16(position + 4, 20, true);
    view.setUint16(position + 6, 20, true);
    view.setUint16(position + 8, 0x0800, true);
    view.setUint16(position + 14, 33, true);
    view.setUint32(position + 16, file.crc, true);
    view.setUint32(position + 20, file.data.length, true);
    view.setUint32(position + 24, file.data.length, true);
    view.setUint16(position + 28, file.name.length, true);
    view.setUint32(position + 42, file.offset, true);
    bytes.set(file.name, position + 46);
    position += 46 + file.name.length;
  }
  view.setUint32(position, 0x06054b50, true);
  view.setUint16(position + 8, entries.length, true);
  view.setUint16(position + 10, entries.length, true);
  view.setUint32(position + 12, centralLength, true);
  view.setUint32(position + 16, localLength, true);
  return bytes;
}

/** Validate both ZIP directories and CRCs before exposing any package bytes for saving. */
function readStoredZip(bytes: Uint8Array): Map<string, Uint8Array> {
  ensure(
    bytes.length >= 22 && bytes.length <= maxPackageBytes,
    'The analysis ZIP size is invalid.',
  );
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  ensure(
    view.getUint32(end, true) === 0x06054b50 &&
      view.getUint32(end + 4, true) === 0 &&
      view.getUint16(end + 20, true) === 0,
    'The analysis ZIP directory is invalid.',
  );
  const count = view.getUint16(end + 8, true);
  const centralLength = view.getUint32(end + 12, true);
  const centralOffset = view.getUint32(end + 16, true);
  ensure(
    count > 0 &&
      count <= maxFiles + 1 &&
      count === view.getUint16(end + 10, true) &&
      centralOffset + centralLength === end,
    'The analysis ZIP inventory is invalid.',
  );
  const files = new Map<string, Uint8Array>();
  let local = 0;
  let central = centralOffset;
  for (let index = 0; index < count; index++) {
    ensure(local + 30 <= centralOffset && central + 46 <= end, 'The analysis ZIP is truncated.');
    const nameLength = view.getUint16(local + 26, true);
    const size = view.getUint32(local + 18, true);
    const nextLocal = local + 30 + nameLength + size;
    const nextCentral = central + 46 + nameLength;
    ensure(
      size > 0 &&
        size <= maxFileBytes &&
        nextLocal <= centralOffset &&
        nextCentral <= end &&
        view.getUint32(local, true) === 0x04034b50 &&
        view.getUint16(local + 4, true) === 20 &&
        view.getUint16(local + 6, true) === 0x0800 &&
        view.getUint16(local + 8, true) === 0 &&
        view.getUint16(local + 10, true) === 0 &&
        view.getUint16(local + 12, true) === 33 &&
        size === view.getUint32(local + 22, true) &&
        view.getUint16(local + 28, true) === 0 &&
        view.getUint32(central, true) === 0x02014b50 &&
        view.getUint16(central + 4, true) === 20 &&
        view.getUint16(central + 6, true) === 20 &&
        view.getUint16(central + 8, true) === 0x0800 &&
        view.getUint16(central + 10, true) === 0 &&
        view.getUint16(central + 12, true) === 0 &&
        view.getUint16(central + 14, true) === 33 &&
        size === view.getUint32(central + 20, true) &&
        size === view.getUint32(central + 24, true) &&
        nameLength === view.getUint16(central + 28, true) &&
        view.getUint32(central + 30, true) === 0 &&
        view.getUint32(central + 34, true) === 0 &&
        view.getUint32(central + 38, true) === 0 &&
        local === view.getUint32(central + 42, true),
      'The analysis ZIP file headers are inconsistent.',
    );
    const name = decoder.decode(bytes.subarray(local + 30, local + 30 + nameLength));
    checkedPath(name);
    ensure(
      name === decoder.decode(bytes.subarray(central + 46, nextCentral)) &&
        ![...files.keys()].some((path) => path.toLowerCase() === name.toLowerCase()),
      'The analysis ZIP contains a mismatched or duplicate path.',
    );
    const data = bytes.subarray(local + 30 + nameLength, nextLocal);
    const crc = crc32(data);
    ensure(
      crc === view.getUint32(local + 14, true) && crc === view.getUint32(central + 16, true),
      'The analysis ZIP failed its member CRC verification.',
    );
    files.set(name, data);
    local = nextLocal;
    central = nextCentral;
  }
  ensure(local === centralOffset && central === end, 'The analysis ZIP has unindexed data.');
  return files;
}

function descriptor(release: SourceStudyRelease) {
  return {
    schema_version: release.schema_version,
    kind: release.kind,
    analysis_only: release.analysis_only,
    identity: release.identity,
    roles: release.roles.map(({ id, label, detail, status, filename, bytes, sha256 }) => ({
      id,
      label,
      detail,
      status,
      filename,
      bytes,
      sha256,
    })),
    engineering_approved: release.engineering_approved,
    manufacturing_ready: release.manufacturing_ready,
    physical_validation: release.physical_validation,
  };
}

export async function prepareSourceStudyExports(
  input: SourceStudyContext & { roles: readonly SourceStudyRoleInput[] },
): Promise<SourceStudyRelease> {
  const identity = await contextIdentity(input);
  ensure(
    input.roles.length === sourceStudyRoleIds.length &&
      new Set(input.roles.map((role) => role.id)).size === sourceStudyRoleIds.length,
    'The source study requires five distinct role packages.',
  );
  const roles: SourceStudyPackage[] = [];
  for (const id of sourceStudyRoleIds) {
    const role = input.roles.find((item) => item.id === id);
    ensure(
      role &&
        (role.label === undefined || role.label === sourceStudyRoleLabels[id]) &&
        typeof role.detail === 'string' &&
        role.detail.trim().length > 0 &&
        role.files.length > 0 &&
        role.files.length <= maxFiles,
      'An analysis role is missing its truthful description or files.',
    );
    const seen = new Set<string>();
    const files = [...role.files]
      .sort((a, b) => compare(a.path, b.path))
      .map((file) => {
        const data = checkedFile(file, input.analysis.source.extracted_text);
        ensure(!seen.has(file.path.toLowerCase()), 'An analysis role has duplicate file paths.');
        seen.add(file.path.toLowerCase());
        return { ...file, data };
      });
    const manifest: SourceStudyManifest = {
      schema_version: 1,
      kind: 'source-study-delivery',
      analysis_only: true,
      identity: { ...identity },
      role: { id, label: sourceStudyRoleLabels[id] },
      status: { ...studyStatus },
      inventory_scope: 'payload_files_excluding_this_manifest',
      files: await Promise.all(
        files.map(async (file) => ({
          path: file.path,
          media_type: file.media_type,
          bytes: file.data.length,
          sha256: await sourceStudySha256(file.data),
        })),
      ),
      limitations: [
        'Source claims and conditional numerical calculations only; no recovered internal circuit.',
        'Native CAD, fabrication files, component BOM and terminal pin assignments are unavailable.',
        'Download consent is not engineering approval, certification or manufacturing release.',
      ],
    };
    const archive = storedZip(
      [
        ...files.map(({ path, data }) => ({ path, data })),
        { path: manifestPath, data: encoder.encode(sourceStudyCanonicalJson(manifest) + '\n') },
      ].sort((a, b) => compare(a.path, b.path)),
    );
    roles.push({
      id,
      label: sourceStudyRoleLabels[id],
      detail: role.detail,
      status: 'partial',
      filename: 'neo-x2-study-v' + identity.project_version + '-' + id + '.zip',
      bytes: archive.length,
      sha256: await sourceStudySha256(archive),
      manifest,
      archive,
    });
  }
  const release: SourceStudyRelease = {
    schema_version: 1,
    kind: 'source-study-release',
    analysis_only: true,
    identity,
    roles,
    candidate_sha256: '',
    engineering_approved: false,
    manufacturing_ready: false,
    physical_validation: 'not_performed',
  };
  release.candidate_sha256 = await sourceStudySha256(sourceStudyCanonicalJson(descriptor(release)));
  return release;
}

async function checkedRelease(release: SourceStudyRelease) {
  ensure(
    release.schema_version === 1 &&
      release.kind === 'source-study-release' &&
      release.analysis_only === true &&
      release.engineering_approved === false &&
      release.manufacturing_ready === false &&
      release.physical_validation === 'not_performed' &&
      release.roles.length === sourceStudyRoleIds.length &&
      digestPattern.test(release.candidate_sha256) &&
      (await sourceStudySha256(sourceStudyCanonicalJson(descriptor(release)))) ===
        release.candidate_sha256,
    'The source-study package set changed after preparation.',
  );
  for (const [index, role] of release.roles.entries()) {
    ensure(
      role.id === sourceStudyRoleIds[index] &&
        role.label === sourceStudyRoleLabels[role.id] &&
        role.status === 'partial' &&
        role.filename ===
          'neo-x2-study-v' + release.identity.project_version + '-' + role.id + '.zip' &&
        role.archive instanceof Uint8Array &&
        role.bytes === role.archive.byteLength &&
        (await sourceStudySha256(role.archive)) === role.sha256,
      'An analysis package failed its exact byte or role verification.',
    );
    const files = readStoredZip(role.archive);
    const manifest = role.manifest;
    ensure(
      manifest.schema_version === 1 &&
        manifest.kind === 'source-study-delivery' &&
        manifest.analysis_only === true &&
        manifest.role.id === role.id &&
        manifest.role.label === role.label &&
        sourceStudyCanonicalJson(manifest.identity) ===
          sourceStudyCanonicalJson(release.identity) &&
        sourceStudyCanonicalJson(manifest.status) === sourceStudyCanonicalJson(studyStatus) &&
        manifest.inventory_scope === 'payload_files_excluding_this_manifest' &&
        manifest.files.length + 1 === files.size &&
        new Set(manifest.files.map((file) => file.path.toLowerCase())).size ===
          manifest.files.length &&
        files.has(manifestPath) &&
        decoder.decode(files.get(manifestPath)!) === sourceStudyCanonicalJson(manifest) + '\n',
      'The analysis delivery manifest differs from its bound source or archive inventory.',
    );
    for (const file of manifest.files) {
      checkedPath(file.path);
      const data = files.get(file.path);
      ensure(
        file.path !== manifestPath &&
          fileTypes[file.path.split('.').at(-1)!] === file.media_type &&
          data &&
          data.length === file.bytes &&
          (await sourceStudySha256(data)) === file.sha256,
        'An analysis ZIP member failed its exact manifest fingerprint verification.',
      );
    }
  }
}

function validReviewer(value: string) {
  return (
    value === value.trim() &&
    value.length >= 2 &&
    value.length <= 120 &&
    !Array.from(value).some((character) => {
      const code = character.charCodeAt(0);
      return code < 32 || code === 127;
    })
  );
}

export function checkedSourceStudyReceipt(
  value: unknown,
  release: SourceStudyRelease,
): SourceStudyReceipt {
  const receipt = value as SourceStudyReceipt | null;
  ensure(
    receipt &&
      receipt.scope === 'source-study-download' &&
      typeof receipt.review_id === 'string' &&
      receipt.review_id.length > 0 &&
      typeof receipt.reviewer === 'string' &&
      validReviewer(receipt.reviewer) &&
      Number.isFinite(Date.parse(receipt.consented_at)) &&
      receipt.consent === true &&
      receipt.candidate_sha256 === release.candidate_sha256 &&
      sourceStudyCanonicalJson(receipt.identity) === sourceStudyCanonicalJson(release.identity) &&
      receipt.engineering_approved === false &&
      receipt.manufacturing_ready === false &&
      receipt.physical_validation === 'not_performed',
    'Review the exact current analysis package set before downloading.',
  );
  return receipt;
}

/** Keep this receipt in component memory; navigation/reload requires another explicit review. */
export async function consentSourceStudyExports(
  release: SourceStudyRelease,
  reviewer: string,
  consent: boolean,
): Promise<SourceStudyReceipt> {
  const name = reviewer.trim();
  ensure(
    validReviewer(name) && consent === true,
    'Enter a reviewer name and explicitly acknowledge the exact analysis package set.',
  );
  await checkedRelease(release);
  return {
    scope: 'source-study-download',
    review_id: crypto.randomUUID(),
    reviewer: name,
    consented_at: new Date().toISOString(),
    consent: true,
    identity: { ...release.identity },
    candidate_sha256: release.candidate_sha256,
    engineering_approved: false,
    manufacturing_ready: false,
    physical_validation: 'not_performed',
  };
}

/** Caller supplies the freshly fetched project, never a cached brief version. No server writes. */
export async function verifiedSourceStudyExport(
  release: SourceStudyRelease,
  receipt: SourceStudyReceipt | null,
  roleId: SourceStudyRoleId,
  current: SourceStudyContext,
): Promise<{ filename: string; sha256: string; bytes: ArrayBuffer }> {
  checkedSourceStudyReceipt(receipt, release);
  const identity = await contextIdentity(current);
  ensure(
    sourceStudyCanonicalJson(identity) === sourceStudyCanonicalJson(release.identity),
    'The project version, source or numerical study changed. Review the current analysis packages.',
  );
  await checkedRelease(release);
  const role = release.roles.find((item) => item.id === roleId);
  ensure(role, 'The selected analysis role package is unavailable.');
  return {
    filename: role.filename,
    sha256: role.sha256,
    bytes: new Uint8Array(role.archive).buffer,
  };
}
