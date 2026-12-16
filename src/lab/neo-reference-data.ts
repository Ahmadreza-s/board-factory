import type { Project } from './contracts.generated';
import { deliverableRoleLabels, type DeliverableRoleId } from './deliverable-roles';
import { buildNeoReferenceZip } from './neo-reference-zip';

export const NEO_REFERENCE_DOCUMENT_ID = 'neo-reference-design-basis';
export type NeoPreviewKind =
  'schematic' | 'pcb' | 'pcb_back' | 'assembly' | 'architecture' | 'waveform';
export type NeoArtifact = {
  id: string;
  path: string;
  source_path: string;
  media_type: string;
  bytes: number;
  sha256: string;
  crc32: string;
  status: 'reference_only' | 'partial' | 'blocked';
  basis: string;
  revision: string;
  source_revision?: string;
  artifact_role?: string;
  regions_artifact_id?: string;
  preview_kind?: NeoPreviewKind;
  board_id?: string;
};
export type NeoGate = {
  id: string;
  label: string;
  status: string;
  detail: string;
  evidence: string[];
};
export type NeoRole = {
  id: DeliverableRoleId;
  label: string;
  status: 'partial';
  detail: string;
  filename: string;
  bytes: number;
  sha256: string;
  crc32: string;
  revision: string;
  source_basis_sha256: string;
  manifest_path: string;
  membership_artifact_id?: string;
  manifest_bytes?: number;
  manifest_sha256?: string;
  manifest_crc32?: string;
  files: { path: string; archive_path: string; bytes: number; sha256: string; crc32: string }[];
};
export type NeoReferenceManifest = {
  schema_version: 1;
  kind: 'reference_design';
  id: 'neo-reference';
  title: string;
  revision: string;
  source_manifest_sha256: string;
  source_basis: {
    document_id: typeof NEO_REFERENCE_DOCUMENT_ID;
    text: string;
    text_sha256: string;
    pdf_sha256: string | null;
  };
  engineering_approved: false;
  physical_testing: 'pending';
  manufacturing_status: 'blocked';
  artifacts: NeoArtifact[];
  boards: {
    id: string;
    label: string;
    purpose: string;
    status: string;
    basis: string;
    artifacts: string[];
  }[];
  sections: {
    bom: string[];
    simulation: string[];
    firmware: string[];
    mechanics: string[];
    evidence: string[];
  };
  gates: NeoGate[];
  roles: NeoRole[];
  ui_summary: 'ui-summary';
  private_artifacts?: {
    id: string;
    source_path: string;
    media_type: string;
    bytes: number;
    sha256: string;
    status: 'blocked';
    reason: string;
  }[];
};
export type NeoCheck = { id: string; label: string; status: string; detail: string };
export type NeoUiSummary = {
  schema_version: 1;
  revision: string;
  requirements: { id: string; label: string; status: string; detail: string; basis: string }[];
  agent_plan: { role: string; label: string; status: string; observations: string[] }[];
  execution: { id: string; label: string; status: string; detail: string; artifacts: string[] }[];
  boards: {
    id: string;
    label: string;
    purpose: string;
    basis: string;
    status: string;
    dimensions_mm: { width: number; height: number } | null;
    component_count: number | null;
    quantity?: number | null;
    system_component_count?: number | null;
    selected_mpn_count?: number | null;
    unresolved_count?: number | null;
    external_count?: number | null;
    system_external_count?: number | null;
    bom_categories: { label: string; count: number; system_count?: number | null }[];
    checks: NeoCheck[];
  }[];
  simulation: {
    status: string;
    summary: string;
    metrics: { label: string; value: string | number | null; unit?: string }[];
    waveforms: string[];
  };
  firmware: { status: string; summary: string; checks: NeoCheck[]; artifacts: string[] };
  gates: NeoGate[];
  inventory?: {
    board_count: number | null;
    board_instances: number | null;
    component_count: number | null;
    total_build_component_count: number | null;
    selected_mpn_count: number | null;
    unresolved_count: number | null;
    external_logical_reference_count?: number | null;
    total_build_external_logical_instances?: number | null;
    external_components?: {
      board_id: string;
      reference: string;
      value: string;
      selection_status: string;
      logical_instances: number;
      physical_quantity: null;
      basis: string;
      on_board: false;
    }[];
    categories: { label: string; count: number | null; system_count: number | null }[];
  };
  control_sil?: {
    status: string;
    summary: string;
    metrics: { label: string; value: string | number | null; unit?: string }[];
    waveforms: string[];
  };
  grid_sil?: {
    status: string;
    summary: string;
    metrics: { label: string; value: string | number | null; unit?: string }[];
    waveforms: string[];
  };
  lv_sil?: {
    status: string;
    summary: string;
    metrics: { label: string; value: string | number | null; unit?: string }[];
    waveforms: string[];
  };
};
export type NeoReferenceRelease = {
  manifest: NeoReferenceManifest;
  manifest_sha256: string;
  summary: NeoUiSummary;
};
export type NeoSchematicRegions = {
  schema_version: 1;
  board_id: string;
  design_revision: string;
  preview_sha256: string;
  schematic_sha256: string;
  paper: string;
  view_box: [number, number, number, number];
  default_region_id: string | null;
  regions: {
    id: string;
    title: string;
    bounds: [number, number, number, number];
    references: string[];
  }[];
  basis: string;
};
type NeoSourceRecord = { path: string; bytes: number; sha256: string; crc32: string };
type NeoSourceGraph = {
  schema_version: 1;
  kind: 'independent_reference_source_graph';
  id: 'neo-reference';
  pdf_sha256: string;
  revision: string;
  input_graph_sha256: string;
  input_graph: {
    schema_version: 1;
    kind: 'independent_reference_input_graph';
    id: 'neo-reference';
    pdf_sha256: string;
    files: NeoSourceRecord[];
    generators: NeoSourceRecord[];
  };
  files: (NeoSourceRecord & {
    origin: 'source' | 'derived';
    artifact?: NeoArtifact;
    private_artifact?: NonNullable<NeoReferenceManifest['private_artifacts']>[number];
  })[];
  release: {
    boards: NeoReferenceManifest['boards'];
    gates: NeoGate[];
    sections: NeoReferenceManifest['sections'];
    ui_summary: 'ui-summary';
    roles: {
      id: DeliverableRoleId;
      label: string;
      status: 'partial';
      detail: string;
      filename: string;
      membership_artifact_id: string;
    }[];
  };
};
export type NeoReferenceReceipt = {
  scope: 'neo-reference-download';
  project_id: string;
  project_version: number;
  basis_sha256: string;
  manifest_sha256: string;
  revision: string;
  reviewer: string;
  consent: true;
  consented_at: string;
  engineering_approved: false;
};

const digest = /^[a-f0-9]{64}$/;
const previewKinds = new Set<NeoPreviewKind>([
  'schematic',
  'pcb',
  'pcb_back',
  'assembly',
  'architecture',
  'waveform',
]);
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const verifiedReleases = new WeakSet<NeoReferenceRelease>();
const maxAssetBytes = 16 * 1024 * 1024;
const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let i = 0; i < 8; i++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});
export function neoCrc32(bytes: Uint8Array) {
  let value = 0xffffffff;
  for (const byte of bytes) value = crcTable[(value ^ byte) & 255] ^ (value >>> 8);
  return ((value ^ 0xffffffff) >>> 0).toString(16).padStart(8, '0');
}
function ensure(value: unknown, message: string): asserts value {
  if (!value) throw Error(message);
}
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function text(value: unknown, max = 10000): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max;
}
function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => text(item, 1000));
}
function checksum(value: unknown) {
  return typeof value === 'string' && digest.test(value);
}
function crc(value: unknown) {
  return typeof value === 'string' && /^[a-f0-9]{8}$/.test(value);
}
function byteSize(value: unknown): value is number {
  return (
    typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= maxAssetBytes
  );
}
function packageSize(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= 22 &&
    value <= 96 * 1024 * 1024
  );
}
export function safeNeoPath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 512 &&
    /^[A-Za-z0-9_,./-]+$/.test(value) &&
    value.split('/').every((part) => part && part !== '.' && part !== '..')
  );
}
export function neoReferenceUrl(path: string) {
  ensure(safeNeoPath(path), 'The reference artifact path is unsafe.');
  return (process.env.NEXT_PUBLIC_BASE_PATH || '') + '/lab/neo-reference/' + path;
}
function nonsharedBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const buffer = bytes.buffer;
  ensure(buffer instanceof ArrayBuffer, 'Reference bytes must use a non-shared ArrayBuffer.');
  return new Uint8Array(buffer, bytes.byteOffset, bytes.byteLength);
}
function exactPrivateBuffer(bytes: Uint8Array): ArrayBuffer {
  const view = nonsharedBytes(bytes);
  return view.byteOffset === 0 && view.byteLength === view.buffer.byteLength
    ? view.buffer
    : view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength);
}
export async function neoSha256(bytes: Uint8Array | string) {
  ensure(globalThis.crypto?.subtle, 'Reference inspection requires a secure browser context.');
  // WebCrypto snapshots the provided non-shared BufferSource before the promise
  // yields. Keep subview bounds without another full archive allocation here.
  const data = typeof bytes === 'string' ? encoder.encode(bytes) : nonsharedBytes(bytes);
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}
export function canonicalNeoJson(value: unknown): string {
  function normalize(item: unknown): unknown {
    if (Array.isArray(item)) return item.map(normalize);
    if (record(item))
      return Object.fromEntries(
        Object.keys(item)
          .sort()
          .map((key) => [key, normalize(item[key])]),
      );
    if (typeof item === 'number')
      ensure(Number.isFinite(item), 'Reference JSON has a non-finite value.');
    return item;
  }
  return JSON.stringify(normalize(value)) + '\n';
}
function equalJson(a: unknown, b: unknown) {
  return canonicalNeoJson(a) === canonicalNeoJson(b);
}
function freezeJson(value: unknown) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeJson(child);
    Object.freeze(value);
  }
}
export function neoBasisClaims(manifest: NeoReferenceManifest) {
  const lines = manifest.source_basis.text.split('\n');
  function claim(prefix: string, pattern: RegExp) {
    const matching = lines.filter((line) => line.startsWith(prefix));
    ensure(
      matching.length === 1 && pattern.test(matching[0].slice(prefix.length)),
      'The immutable design basis has an invalid or duplicate ' + prefix,
    );
    return matching[0].slice(prefix.length);
  }
  const revision = claim('Release revision: ', /^[A-Za-z0-9._-]{1,160}$/);
  const source = claim('Source graph SHA-256: ', digest);
  const pdf = claim('Original public datasheet PDF SHA-256: ', digest);
  ensure(
    !manifest.source_basis.text.includes('\r') &&
      revision === manifest.revision &&
      source === manifest.source_manifest_sha256 &&
      pdf === manifest.source_basis.pdf_sha256,
    'The reference release changed its immutable design-basis claims.',
  );
  return { revision, source_sha256: source, pdf_sha256: pdf };
}
function validateGates(value: unknown) {
  ensure(Array.isArray(value), 'The engineering gates are missing.');
  for (const gate of value)
    ensure(
      record(gate) &&
        text(gate.id) &&
        text(gate.label) &&
        text(gate.status) &&
        text(gate.detail) &&
        strings(gate.evidence),
      'An engineering gate is invalid.',
    );
}

export function parseNeoManifest(value: unknown): NeoReferenceManifest {
  ensure(
    record(value) &&
      value.schema_version === 1 &&
      value.kind === 'reference_design' &&
      value.id === 'neo-reference',
    'The independent reference manifest has an unsupported identity.',
  );
  ensure(
    text(value.title, 200) && text(value.revision, 160) && checksum(value.source_manifest_sha256),
    'The reference source revision is invalid.',
  );
  ensure(
    value.engineering_approved === false &&
      value.physical_testing === 'pending' &&
      value.manufacturing_status === 'blocked',
    'This reference cannot claim manufacturing or physical qualification.',
  );
  const basis = value.source_basis;
  ensure(
    record(basis) &&
      basis.document_id === NEO_REFERENCE_DOCUMENT_ID &&
      text(basis.text, 100000) &&
      checksum(basis.text_sha256) &&
      (basis.pdf_sha256 === null || checksum(basis.pdf_sha256)),
    'The reference design basis is invalid.',
  );
  ensure(
    Array.isArray(value.artifacts) && value.artifacts.length > 0 && value.artifacts.length <= 2000,
    'The reference artifact index is missing or excessive.',
  );
  const ids = new Set<string>();
  const paths = new Set<string>();
  for (const item of value.artifacts) {
    ensure(
      record(item) &&
        text(item.id, 200) &&
        safeNeoPath(item.path) &&
        text(item.source_path, 512) &&
        text(item.media_type, 120) &&
        byteSize(item.bytes) &&
        checksum(item.sha256) &&
        crc(item.crc32) &&
        ['reference_only', 'partial', 'blocked'].includes(String(item.status)) &&
        text(item.basis) &&
        item.revision === value.revision,
      'An indexed reference artifact is invalid.',
    );
    ensure(
      !/\.(zip|fcstd)$/i.test(item.path) && item.media_type !== 'application/zip',
      'Private native containers cannot be staged as public reference assets.',
    );
    ensure(
      !ids.has(item.id) && !paths.has(item.path.toLowerCase()),
      'Reference artifact identities must be unique.',
    );
    ids.add(item.id);
    paths.add(item.path.toLowerCase());
    ensure(
      item.preview_kind === undefined || previewKinds.has(item.preview_kind as NeoPreviewKind),
      'An artifact has an unsupported preview kind.',
    );
    ensure(
      item.board_id === undefined || text(item.board_id, 160),
      'An artifact has an invalid board identity.',
    );
    ensure(
      item.source_revision === undefined || text(item.source_revision, 160),
      'An artifact has an invalid native source revision.',
    );
    ensure(
      (item.artifact_role === undefined || text(item.artifact_role, 100)) &&
        (item.regions_artifact_id === undefined || text(item.regions_artifact_id, 200)),
      'An artifact has invalid native source metadata.',
    );
  }
  const references = (items: unknown) => strings(items) && items.every((id) => ids.has(id));
  ensure(
    Array.isArray(value.boards) && value.boards.length > 0 && value.boards.length <= 12,
    'The independent board list is invalid.',
  );
  const boardIds = new Set<string>();
  for (const board of value.boards) {
    ensure(
      record(board) &&
        text(board.id, 160) &&
        text(board.label, 200) &&
        text(board.purpose) &&
        text(board.status) &&
        text(board.basis) &&
        references(board.artifacts) &&
        !boardIds.has(board.id),
      'A reference board descriptor is invalid.',
    );
    boardIds.add(board.id);
  }
  for (const artifact of value.artifacts)
    ensure(
      artifact.board_id === undefined || boardIds.has(artifact.board_id),
      'An artifact points to an unknown reference board.',
    );
  for (const artifact of value.artifacts) {
    if (artifact.regions_artifact_id === undefined) continue;
    const region = value.artifacts.find((item) => item.id === artifact.regions_artifact_id);
    ensure(
      artifact.preview_kind === 'schematic' &&
        region &&
        region.board_id === artifact.board_id &&
        region.artifact_role === 'schematic-regions' &&
        region.media_type === 'application/json' &&
        region.bytes <= 256 * 1024,
      'A schematic region index is not bound to the same native board.',
    );
  }
  const sections = value.sections;
  ensure(
    record(sections) &&
      ['bom', 'simulation', 'firmware', 'mechanics', 'evidence'].every((section) =>
        references(sections[section]),
      ),
    'The reference evidence sections are invalid.',
  );
  validateGates(value.gates);
  ensure(
    (value.gates as NeoGate[]).every((gate) => references(gate.evidence)),
    'An engineering gate refers to missing indexed evidence.',
  );
  if (value.private_artifacts !== undefined) {
    ensure(
      Array.isArray(value.private_artifacts) &&
        value.private_artifacts.every(
          (item) =>
            record(item) &&
            text(item.id) &&
            text(item.source_path, 512) &&
            text(item.media_type, 120) &&
            typeof item.bytes === 'number' &&
            Number.isSafeInteger(item.bytes) &&
            item.bytes >= 0 &&
            checksum(item.sha256) &&
            item.status === 'blocked' &&
            text(item.reason) &&
            !('path' in item),
        ),
      'The private artifact boundaries are invalid.',
    );
  }
  ensure(
    value.ui_summary === 'ui-summary' && ids.has('ui-summary'),
    'The indexed UI evidence summary is missing.',
  );
  ensure(
    Array.isArray(value.roles) && value.roles.length === 5,
    'All five reference delivery roles are required.',
  );
  const roleIds = new Set<string>();
  for (const role of value.roles) {
    ensure(
      record(role) &&
        typeof role.id === 'string' &&
        Object.hasOwn(deliverableRoleLabels, role.id) &&
        !roleIds.has(role.id) &&
        role.label === deliverableRoleLabels[role.id as DeliverableRoleId] &&
        role.status === 'partial' &&
        text(role.detail) &&
        text(role.filename, 200) &&
        /^[A-Za-z0-9._-]+\.zip$/.test(role.filename) &&
        packageSize(role.bytes) &&
        checksum(role.sha256) &&
        crc(role.crc32) &&
        role.revision === value.revision &&
        role.source_basis_sha256 === basis.text_sha256 &&
        safeNeoPath(role.manifest_path) &&
        Array.isArray(role.files) &&
        role.files.length > 0 &&
        role.files.length <= 1000,
      'A reference role package is invalid.',
    );
    roleIds.add(role.id);
    const archivePaths = new Set<string>();
    let archiveSize = 22;
    for (const file of role.files) {
      ensure(
        record(file) &&
          safeNeoPath(file.path) &&
          safeNeoPath(file.archive_path) &&
          byteSize(file.bytes) &&
          checksum(file.sha256) &&
          crc(file.crc32) &&
          !archivePaths.has(file.archive_path.toLowerCase()),
        'A role package member is invalid.',
      );
      archivePaths.add(file.archive_path.toLowerCase());
      archiveSize += 76 + 2 * encoder.encode(file.archive_path).byteLength + file.bytes;
      const indexed = value.artifacts.find((artifact) => artifact.path === file.path);
      ensure(
        indexed &&
          indexed.bytes === file.bytes &&
          indexed.sha256 === file.sha256 &&
          indexed.crc32 === file.crc32,
        'A role member is not bound to its indexed source bytes.',
      );
    }
    ensure(
      archiveSize === role.bytes && packageSize(archiveSize),
      'The role ZIP size does not match its stored member inventory.',
    );
  }
  const manifest = value as unknown as NeoReferenceManifest;
  neoBasisClaims(manifest);
  return manifest;
}

export function parseNeoSummary(value: unknown, manifest: NeoReferenceManifest): NeoUiSummary {
  ensure(
    record(value) && value.schema_version === 1 && value.revision === manifest.revision,
    'The UI evidence summary does not match the reference revision.',
  );
  const ids = new Set(manifest.artifacts.map((item) => item.id));
  const refs = (items: unknown) => strings(items) && items.every((id) => ids.has(id));
  const checks = (items: unknown) =>
    Array.isArray(items) &&
    items.every(
      (item) =>
        record(item) && text(item.id) && text(item.label) && text(item.status) && text(item.detail),
    );
  ensure(
    Array.isArray(value.requirements) &&
      value.requirements.every(
        (item) =>
          record(item) &&
          text(item.id) &&
          text(item.label) &&
          text(item.status) &&
          text(item.detail) &&
          text(item.basis),
      ),
    'Reference requirements are invalid.',
  );
  ensure(
    Array.isArray(value.agent_plan) &&
      value.agent_plan.every(
        (item) =>
          record(item) &&
          text(item.role) &&
          text(item.label) &&
          text(item.status) &&
          strings(item.observations),
      ),
    'The reference agent plan is invalid.',
  );
  ensure(
    Array.isArray(value.execution) &&
      value.execution.every(
        (item) =>
          record(item) &&
          text(item.id) &&
          text(item.label) &&
          text(item.status) &&
          text(item.detail) &&
          refs(item.artifacts),
      ),
    'The recorded reference executions are invalid.',
  );
  ensure(
    Array.isArray(value.boards) && value.boards.length === manifest.boards.length,
    'The board evidence summary is incomplete.',
  );
  const boardIds = new Set<string>();
  const optionalCount = (item: unknown) =>
    item === null ||
    item === undefined ||
    (typeof item === 'number' && Number.isSafeInteger(item) && item >= 0);
  for (const board of value.boards) {
    ensure(
      record(board) &&
        text(board.id) &&
        manifest.boards.some((item) => item.id === board.id) &&
        !boardIds.has(board.id) &&
        text(board.label) &&
        text(board.purpose) &&
        text(board.basis) &&
        text(board.status),
      'The board summary is invalid.',
    );
    boardIds.add(board.id);
    ensure(
      board.component_count === null ||
        (typeof board.component_count === 'number' &&
          Number.isSafeInteger(board.component_count) &&
          board.component_count >= 0),
      'The reference component count is invalid.',
    );
    ensure(
      [
        'quantity',
        'system_component_count',
        'selected_mpn_count',
        'unresolved_count',
        'external_count',
        'system_external_count',
      ].every((key) => optionalCount(board[key])),
      'The reference assembly quantities are invalid.',
    );
    ensure(
      board.dimensions_mm === null ||
        (record(board.dimensions_mm) &&
          typeof board.dimensions_mm.width === 'number' &&
          Number.isFinite(board.dimensions_mm.width) &&
          board.dimensions_mm.width > 0 &&
          typeof board.dimensions_mm.height === 'number' &&
          Number.isFinite(board.dimensions_mm.height) &&
          board.dimensions_mm.height > 0),
      'The reference board dimensions are invalid.',
    );
    ensure(
      Array.isArray(board.bom_categories) &&
        board.bom_categories.every(
          (item) =>
            record(item) &&
            text(item.label) &&
            typeof item.count === 'number' &&
            Number.isSafeInteger(item.count) &&
            item.count >= 0 &&
            optionalCount(item.system_count),
        ) &&
        checks(board.checks),
      'The board BOM categories or checks are invalid.',
    );
  }
  ensure(
    record(value.simulation) &&
      text(value.simulation.status) &&
      text(value.simulation.summary) &&
      Array.isArray(value.simulation.metrics) &&
      value.simulation.metrics.every(
        (item) =>
          record(item) &&
          text(item.label) &&
          (item.value === null ||
            typeof item.value === 'string' ||
            (typeof item.value === 'number' && Number.isFinite(item.value))) &&
          (item.unit === undefined || typeof item.unit === 'string'),
      ) &&
      refs(value.simulation.waveforms),
    'The simulation evidence summary is invalid.',
  );
  ensure(
    record(value.firmware) &&
      text(value.firmware.status) &&
      text(value.firmware.summary) &&
      checks(value.firmware.checks) &&
      refs(value.firmware.artifacts),
    'The firmware evidence summary is invalid.',
  );
  for (const key of ['control_sil', 'grid_sil', 'lv_sil']) {
    if (value[key] === undefined) continue;
    const sil = value[key];
    ensure(
      record(sil) &&
        text(sil.status) &&
        text(sil.summary) &&
        Array.isArray(sil.metrics) &&
        sil.metrics.every(
          (item) =>
            record(item) &&
            text(item.label) &&
            (item.value === null ||
              typeof item.value === 'string' ||
              (typeof item.value === 'number' && Number.isFinite(item.value))) &&
            (item.unit === undefined || typeof item.unit === 'string'),
        ) &&
        refs(sil.waveforms),
      'The controller SIL evidence summary is invalid.',
    );
  }
  validateGates(value.gates);
  ensure(
    (value.gates as NeoGate[]).every((gate) => refs(gate.evidence)),
    'A summary gate refers to missing indexed evidence.',
  );
  if (value.inventory !== undefined) {
    const inventory = value.inventory;
    ensure(
      record(inventory) &&
        [
          'board_count',
          'board_instances',
          'component_count',
          'total_build_component_count',
          'selected_mpn_count',
          'unresolved_count',
          'external_logical_reference_count',
          'total_build_external_logical_instances',
        ].every((key) => optionalCount(inventory[key])) &&
        Array.isArray(inventory.categories) &&
        inventory.categories.every(
          (item) =>
            record(item) &&
            text(item.label) &&
            optionalCount(item.count) &&
            optionalCount(item.system_count),
        ),
      'The reference system inventory is invalid.',
    );
    if (inventory.external_components !== undefined)
      ensure(
        Array.isArray(inventory.external_components) &&
          inventory.external_components.length <= 1000 &&
          inventory.external_components.every(
            (item) =>
              record(item) &&
              text(item.board_id) &&
              manifest.boards.some((board) => board.id === item.board_id) &&
              text(item.reference, 100) &&
              typeof item.value === 'string' &&
              text(item.selection_status) &&
              typeof item.logical_instances === 'number' &&
              Number.isSafeInteger(item.logical_instances) &&
              item.logical_instances > 0 &&
              item.physical_quantity === null &&
              item.on_board === false &&
              text(item.basis),
          ),
        'The separate external assembly inventory cannot claim known physical quantities.',
      );
  }
  return value as unknown as NeoUiSummary;
}

async function verifyNeoSourceGraph(
  value: unknown,
  manifest: NeoReferenceManifest,
): Promise<NeoSourceGraph> {
  const claims = neoBasisClaims(manifest);
  ensure(
    record(value) &&
      value.schema_version === 1 &&
      value.kind === 'independent_reference_source_graph' &&
      value.id === 'neo-reference' &&
      value.pdf_sha256 === claims.pdf_sha256 &&
      value.revision === claims.revision &&
      checksum(value.input_graph_sha256),
    'The anchored reference source graph has an invalid identity.',
  );
  const input = value.input_graph;
  ensure(
    record(input) &&
      input.schema_version === 1 &&
      input.kind === 'independent_reference_input_graph' &&
      input.id === 'neo-reference' &&
      input.pdf_sha256 === claims.pdf_sha256 &&
      Array.isArray(input.files) &&
      Array.isArray(input.generators),
    'The immutable reference input graph is invalid.',
  );
  const sourceRecords = (rows: unknown) =>
    Array.isArray(rows) &&
    rows.length <= 10000 &&
    rows.every(
      (item) =>
        record(item) &&
        safeNeoPath(item.path) &&
        typeof item.bytes === 'number' &&
        Number.isSafeInteger(item.bytes) &&
        item.bytes >= 0 &&
        item.bytes <= 96 * 1024 * 1024 &&
        checksum(item.sha256) &&
        crc(item.crc32),
    );
  ensure(
    sourceRecords(input.files) && sourceRecords(input.generators),
    'The immutable source or generator records are invalid.',
  );
  for (const rows of [input.files, input.generators])
    ensure(
      new Set((rows as NeoSourceRecord[]).map((item) => item.path.toLowerCase())).size ===
        rows.length,
      'The immutable source graph contains duplicate paths.',
    );
  const inputHash = await neoSha256(canonicalNeoJson(input));
  ensure(
    inputHash === value.input_graph_sha256 &&
      manifest.revision === 'neo-reference-' + inputHash.slice(0, 16),
    'The reference revision no longer matches its immutable input graph.',
  );
  ensure(sourceRecords(value.files), 'The final source graph records are invalid.');
  const graph = value as unknown as NeoSourceGraph;
  const sourcePaths = new Set<string>();
  for (const item of graph.files) {
    ensure(
      !sourcePaths.has(item.path.toLowerCase()) && ['source', 'derived'].includes(item.origin),
      'The source graph has duplicate identities or invalid provenance.',
    );
    sourcePaths.add(item.path.toLowerCase());
  }
  const original = graph.files.filter((item) => item.origin === 'source');
  ensure(
    original.length === graph.input_graph.files.length &&
      graph.input_graph.files.every((input) =>
        original.some(
          (item) =>
            item.path === input.path &&
            item.bytes === input.bytes &&
            item.sha256 === input.sha256 &&
            item.crc32 === input.crc32,
        ),
      ),
    'The final native source records differ from the immutable input graph.',
  );
  const ordinary = manifest.artifacts.filter(
    (item) => !['source-manifest', 'design-basis'].includes(item.id),
  );
  const publicRecords = graph.files.filter((item) => item.artifact);
  ensure(
    ordinary.length === publicRecords.length,
    'The public artifact inventory differs from the anchored source graph.',
  );
  for (const artifact of ordinary) {
    const item = graph.files.find((row) => row.path === artifact.source_path);
    ensure(
      item &&
        item.bytes === artifact.bytes &&
        item.sha256 === artifact.sha256 &&
        item.crc32 === artifact.crc32 &&
        equalJson(item.artifact, artifact),
      'A public native artifact descriptor differs from the immutable source graph.',
    );
  }
  const privateRecords = graph.files.filter((item) => item.private_artifact);
  ensure(
    privateRecords.length === (manifest.private_artifacts?.length ?? 0),
    'The private source inventory differs from the anchored source graph.',
  );
  for (const artifact of manifest.private_artifacts ?? []) {
    const item = graph.files.find((row) => row.path === artifact.source_path);
    ensure(
      item &&
        item.bytes === artifact.bytes &&
        item.sha256 === artifact.sha256 &&
        equalJson(item.private_artifact, artifact),
      'A private artifact descriptor differs from the immutable source graph.',
    );
  }
  ensure(
    record(value.release) &&
      equalJson(value.release.boards, manifest.boards) &&
      equalJson(value.release.gates, manifest.gates) &&
      equalJson(value.release.sections, manifest.sections) &&
      value.release.ui_summary === manifest.ui_summary &&
      Array.isArray(value.release.roles) &&
      value.release.roles.length === 5,
    'The displayed board, gate or evidence metadata differs from the immutable source graph.',
  );
  for (const role of manifest.roles) {
    const pinned = graph.release.roles.find((item) => item.id === role.id);
    ensure(
      pinned &&
        ['id', 'label', 'status', 'detail', 'filename'].every(
          (key) => pinned[key as keyof typeof pinned] === role[key as keyof NeoRole],
        ) &&
        text(pinned.membership_artifact_id),
      'A delivery role differs from its immutable source definition.',
    );
  }
  return graph;
}
async function verifyNeoRoleMembership(
  manifest: NeoReferenceManifest,
  graph: NeoSourceGraph,
  signal: AbortSignal | undefined,
  request: typeof fetch,
) {
  for (const role of manifest.roles) {
    const pinned = graph.release.roles.find((item) => item.id === role.id)!;
    const artifact = manifest.artifacts.find((item) => item.id === pinned.membership_artifact_id);
    ensure(
      artifact &&
        artifact.path === role.manifest_path &&
        artifact.media_type === 'application/json' &&
        (role.membership_artifact_id === undefined ||
          role.membership_artifact_id === artifact.id) &&
        (role.manifest_bytes === undefined || role.manifest_bytes === artifact.bytes) &&
        (role.manifest_sha256 === undefined || role.manifest_sha256 === artifact.sha256) &&
        (role.manifest_crc32 === undefined || role.manifest_crc32 === artifact.crc32),
      'The graph-anchored role membership artifact is missing.',
    );
    const raw = await fetchNeoArtifact(artifact, signal, request);
    const member = JSON.parse(decoder.decode(raw)) as unknown;
    ensure(
      record(member) &&
        member.schema_version === 1 &&
        member.kind === 'reference_role_membership' &&
        member.id === role.id &&
        member.label === role.label &&
        member.status === 'partial' &&
        member.detail === role.detail &&
        member.filename === role.filename &&
        member.revision === manifest.revision &&
        member.input_graph_sha256 === graph.input_graph_sha256 &&
        member.source_pdf_sha256 === manifest.source_basis.pdf_sha256 &&
        member.engineering_approved === false &&
        member.manufacturing_ready === false &&
        member.physical_validation === 'not_performed' &&
        Array.isArray(member.files) &&
        Array.isArray(member.anchors),
      'The delivery membership does not match the anchored reference role.',
    );
    const expected = member.files as NeoRole['files'];
    const anchors = member.anchors as { id: string; path: string; archive_path: string }[];
    ensure(
      anchors.length === 2 &&
        new Set(anchors.map((item) => item.id)).size === 2 &&
        anchors.every((item) => ['source-manifest', 'design-basis'].includes(item.id)),
      'The delivery anchor inventory is invalid.',
    );
    const anchorFiles = anchors.map((anchor) => {
      const item = manifest.artifacts.find((asset) => asset.id === anchor.id);
      const path =
        anchor.id === 'source-manifest'
          ? 'release/source-manifest.json'
          : 'release/DESIGN-BASIS.md';
      ensure(
        item &&
          anchor.path === item.path &&
          anchor.path === 'assets/' + path &&
          anchor.archive_path === path,
        'A delivery anchor does not match its exact source artifact.',
      );
      return {
        path: item.path,
        archive_path: anchor.archive_path,
        bytes: item.bytes,
        sha256: item.sha256,
        crc32: item.crc32,
      };
    });
    const all = [...expected, ...anchorFiles].sort((a, b) =>
      a.archive_path < b.archive_path ? -1 : a.archive_path > b.archive_path ? 1 : 0,
    );
    ensure(
      equalJson(all, role.files),
      'The ZIP member list differs from the immutable role membership.',
    );
  }
}

async function responseBytes(response: Response, limit: number) {
  ensure(
    response.ok && response.body,
    'The reference artifact is unavailable (HTTP ' + response.status + ').',
  );
  const declared = response.headers.get('content-length');
  ensure(
    !declared || (Number.isSafeInteger(Number(declared)) && Number(declared) <= limit),
    'The reference artifact exceeds its size limit.',
  );
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw Error('The reference artifact exceeds its size limit.');
      }
      chunks.push(chunk.value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}
export async function checkedNeoArtifactBytes(artifact: NeoArtifact, bytes: Uint8Array) {
  ensure(
    byteSize(bytes.byteLength) && bytes.byteLength === artifact.bytes,
    'The reference artifact byte length changed.',
  );
  ensure((await neoSha256(bytes)) === artifact.sha256, 'The reference artifact SHA-256 changed.');
  ensure(neoCrc32(bytes) === artifact.crc32, 'The reference artifact CRC32 changed.');
  return bytes;
}
export async function fetchNeoArtifact(
  artifact: NeoArtifact,
  signal?: AbortSignal,
  request: typeof fetch = fetch,
) {
  signal?.throwIfAborted();
  const bytes = await responseBytes(
    await request(neoReferenceUrl(artifact.path), { cache: 'no-store', signal }),
    artifact.bytes,
  );
  signal?.throwIfAborted();
  const checked = await checkedNeoArtifactBytes(artifact, bytes);
  signal?.throwIfAborted();
  return checked;
}

export type NeoEvidenceProgress = {
  completed: number;
  total: number;
  bytes: number;
  total_bytes: number;
};
async function mapNeoArtifacts<T>(
  artifacts: readonly NeoArtifact[],
  map: (bytes: Uint8Array) => T,
  signal: AbortSignal | undefined,
  request: typeof fetch,
  progress?: (value: NeoEvidenceProgress) => void,
): Promise<T[]> {
  signal?.throwIfAborted();
  ensure(artifacts.length <= 2000, 'The evidence batch exceeds the indexed artifact bound.');
  const controller = new AbortController();
  const cancel = () => controller.abort(signal?.reason);
  signal?.addEventListener('abort', cancel, { once: true });
  const results: T[] = new Array(artifacts.length);
  const total_bytes = artifacts.reduce((sum, item) => sum + item.bytes, 0);
  let next = 0,
    completed = 0,
    bytes = 0;
  let failed = false;
  let failure: unknown;
  async function worker() {
    while (!controller.signal.aborted) {
      const index = next++;
      if (index >= artifacts.length) return;
      try {
        const payload = await fetchNeoArtifact(artifacts[index], controller.signal, request);
        controller.signal.throwIfAborted();
        results[index] = map(payload);
        completed++;
        bytes += payload.byteLength;
        progress?.({ completed, total: artifacts.length, bytes, total_bytes });
      } catch (reason) {
        if (!failed) {
          failed = true;
          failure = reason;
          controller.abort(reason);
        }
        return;
      }
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(4, artifacts.length) }, worker));
    if (failed) throw failure;
    signal?.throwIfAborted();
    return results;
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}
export async function verifyNeoArtifacts(
  artifacts: readonly NeoArtifact[],
  signal?: AbortSignal,
  request: typeof fetch = fetch,
  progress?: (value: NeoEvidenceProgress) => void,
) {
  // Verification retains counts only, rather than a whole evidence-sized byte array.
  const lengths = await mapNeoArtifacts(
    artifacts,
    (bytes) => bytes.byteLength,
    signal,
    request,
    progress,
  );
  return { count: lengths.length, bytes: lengths.reduce((sum, length) => sum + length, 0) };
}

export async function loadNeoSchematicRegions(
  release: NeoReferenceRelease,
  preview: NeoArtifact,
  previewBytes: Uint8Array,
  signal?: AbortSignal,
  request: typeof fetch = fetch,
): Promise<NeoSchematicRegions | null> {
  ensure(verifiedReleases.has(release), 'Schematic regions require a verified source release.');
  if (!preview.regions_artifact_id) return null;
  ensure(
    release.manifest.artifacts.includes(preview) && preview.preview_kind === 'schematic',
    'The requested schematic preview is not in this reference release.',
  );
  await checkedNeoArtifactBytes(preview, previewBytes);
  const index = release.manifest.artifacts.find((item) => item.id === preview.regions_artifact_id)!;
  const schematic = release.manifest.artifacts.find(
    (item) => item.board_id === preview.board_id && item.artifact_role === 'native-schematic',
  );
  ensure(schematic, 'The region index has no indexed native schematic source.');
  const [raw, nativeBytes] = await Promise.all([
    fetchNeoArtifact(index, signal, request),
    fetchNeoArtifact(schematic, signal, request),
  ]);
  const value: unknown = JSON.parse(decoder.decode(raw));
  const box = (value: unknown): value is [number, number, number, number] =>
    Array.isArray(value) &&
    value.length === 4 &&
    value.every(
      (item) => typeof item === 'number' && Number.isFinite(item) && Math.abs(item) <= 10000,
    ) &&
    value[2] > 0 &&
    value[3] > 0;
  ensure(
    record(value) &&
      value.schema_version === 1 &&
      value.board_id === preview.board_id &&
      value.design_revision === preview.source_revision &&
      index.source_revision === preview.source_revision &&
      schematic.source_revision === preview.source_revision &&
      value.preview_sha256 === preview.sha256 &&
      value.schematic_sha256 === schematic.sha256 &&
      ['A0', 'A1', 'A2', 'A3', 'A4', 'A5'].includes(String(value.paper)) &&
      box(value.view_box) &&
      text(value.basis) &&
      Array.isArray(value.regions) &&
      value.regions.length > 0 &&
      value.regions.length <= 128,
    'The schematic region index does not match the exact native sources.',
  );
  const view = value.view_box;
  const actual = decoder
    .decode(previewBytes)
    .match(/<svg\b[^>]*\bviewBox\s*=\s*["']([^"']+)["']/i)?.[1]
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  ensure(
    actual &&
      actual.length === 4 &&
      actual.every(
        (item, index) => Number.isFinite(item) && Math.abs(item - view[index]) < 0.00001,
      ),
    'The schematic region viewBox differs from the native SVG.',
  );
  const nativeRefs = new Set(
    Array.from(
      decoder.decode(nativeBytes).matchAll(/\(property\s+"Reference"\s+"([^"\r\n]+)"/g),
      (match) => match[1],
    ),
  );
  const ids = new Set<string>();
  for (const region of value.regions) {
    ensure(
      record(region) &&
        text(region.id, 100) &&
        /^[a-z0-9][a-z0-9-]*$/.test(region.id) &&
        !ids.has(region.id) &&
        text(region.title, 200) &&
        box(region.bounds) &&
        strings(region.references) &&
        region.references.length > 0 &&
        region.references.length <= 200 &&
        new Set(region.references).size === region.references.length &&
        region.references.every((reference) => nativeRefs.has(reference)),
      'A schematic region contains invalid coordinates, IDs or native references.',
    );
    ids.add(region.id);
    const bounds = region.bounds;
    ensure(
      bounds[0] >= view[0] &&
        bounds[1] >= view[1] &&
        bounds[0] + bounds[2] <= view[0] + view[2] + 0.00001 &&
        bounds[1] + bounds[3] <= view[1] + view[3] + 0.00001,
      'A schematic focus region lies outside the native SVG sheet.',
    );
  }
  ensure(
    value.default_region_id === null ||
      (typeof value.default_region_id === 'string' && ids.has(value.default_region_id)),
    'The schematic default focus is not an indexed region.',
  );
  return value as unknown as NeoSchematicRegions;
}

export function checkNeoAssemblyBinding(
  release: NeoReferenceRelease,
  artifact: NeoArtifact,
  geometry: { sourcePcbSha256?: string; components: number },
) {
  const pcb = release.manifest.artifacts.find(
    (item) => item.board_id === artifact.board_id && item.artifact_role === 'native-pcb',
  );
  const board = release.summary.boards.find((item) => item.id === artifact.board_id);
  ensure(
    verifiedReleases.has(release) &&
      release.manifest.artifacts.includes(artifact) &&
      artifact.preview_kind === 'assembly' &&
      pcb &&
      board &&
      pcb.source_revision === artifact.source_revision &&
      geometry.sourcePcbSha256 === pcb.sha256 &&
      board.component_count !== null &&
      geometry.components === board.component_count,
    'The assembly geometry is not bound to this board’s native PCB and populated reference count.',
  );
}
export async function loadNeoReference(
  signal?: AbortSignal,
  request: typeof fetch = fetch,
): Promise<NeoReferenceRelease> {
  signal?.throwIfAborted();
  const responses = await Promise.all([
    request(neoReferenceUrl('manifest.json'), { cache: 'no-store', signal }),
    request(neoReferenceUrl('manifest.sha256'), { cache: 'no-store', signal }),
  ]);
  const [raw, sidecar] = await Promise.all([
    responseBytes(responses[0], 1024 * 1024),
    responseBytes(responses[1], 1024),
  ]);
  const expected = decoder.decode(sidecar).trim().split(/\s+/)[0];
  const sha = await neoSha256(raw);
  ensure(
    checksum(expected) && sha === expected,
    'The reference manifest SHA-256 did not match its release index.',
  );
  const manifest = parseNeoManifest(JSON.parse(decoder.decode(raw)));
  const sourceArtifact = manifest.artifacts.find((item) => item.id === 'source-manifest');
  const basisArtifact = manifest.artifacts.find((item) => item.id === 'design-basis');
  ensure(
    sourceArtifact &&
      sourceArtifact.path === 'assets/release/source-manifest.json' &&
      sourceArtifact.media_type === 'application/json' &&
      sourceArtifact.sha256 === manifest.source_manifest_sha256,
    'The directly anchored source-manifest artifact is invalid.',
  );
  ensure(
    basisArtifact &&
      basisArtifact.path === 'assets/release/DESIGN-BASIS.md' &&
      basisArtifact.media_type === 'text/markdown' &&
      basisArtifact.sha256 === manifest.source_basis.text_sha256,
    'The directly anchored design-basis artifact is invalid.',
  );
  const [sourceBytes, basisBytes] = await Promise.all([
    fetchNeoArtifact(sourceArtifact, signal, request),
    fetchNeoArtifact(basisArtifact, signal, request),
  ]);
  ensure(
    decoder.decode(basisBytes) === manifest.source_basis.text &&
      (await neoSha256(manifest.source_basis.text)) === manifest.source_basis.text_sha256,
    'The copied design basis differs from its immutable text.',
  );
  const graph = await verifyNeoSourceGraph(JSON.parse(decoder.decode(sourceBytes)), manifest);
  await verifyNeoRoleMembership(manifest, graph, signal, request);
  const summaryArtifact = manifest.artifacts.find((item) => item.id === manifest.ui_summary)!;
  ensure(
    summaryArtifact.media_type === 'application/json',
    'The reference summary is not an indexed JSON artifact.',
  );
  const summaryBytes = await fetchNeoArtifact(summaryArtifact, signal, request);
  const release: NeoReferenceRelease = {
    manifest,
    manifest_sha256: sha,
    summary: parseNeoSummary(JSON.parse(decoder.decode(summaryBytes)), manifest),
  };
  freezeJson(release);
  signal?.throwIfAborted();
  verifiedReleases.add(release);
  return release;
}
export async function checkNeoProject(project: Project, release: NeoReferenceRelease) {
  ensure(
    verifiedReleases.has(release),
    'This reference release does not match an immutable verified loader result.',
  );
  ensure(
    (project as { kind?: string }).kind === 'reference_design' &&
      project.runs.length === 0 &&
      Number.isSafeInteger(project.version) &&
      project.version > 0,
    'This project is not the independent reference design.',
  );
  const document = project.request.documents?.find((item) => item.id === NEO_REFERENCE_DOCUMENT_ID);
  ensure(
    document && document.text === release.manifest.source_basis.text,
    'The saved project design basis differs from the reviewed native reference.',
  );
  ensure(
    (await neoSha256(document.text)) === release.manifest.source_basis.text_sha256,
    'The saved project design-basis SHA-256 changed.',
  );
  return {
    project_id: project.id,
    project_version: project.version,
    basis_sha256: release.manifest.source_basis.text_sha256,
    manifest_sha256: release.manifest_sha256,
    revision: release.manifest.revision,
  };
}
export async function consentNeoReference(
  project: Project,
  release: NeoReferenceRelease,
  reviewer: string,
  consent: boolean,
): Promise<NeoReferenceReceipt> {
  const name = reviewer.trim();
  ensure(
    consent === true &&
      name.length >= 2 &&
      name.length <= 120 &&
      !Array.from(name).some(
        (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
      ),
    'Enter a reviewer name and explicitly consent to this exact reference release.',
  );
  const identity = await checkNeoProject(project, release);
  return {
    scope: 'neo-reference-download',
    ...identity,
    reviewer: name,
    consent: true,
    consented_at: new Date().toISOString(),
    engineering_approved: false,
  };
}
export async function checkNeoDownloadReceipt(
  project: Project,
  release: NeoReferenceRelease,
  receipt: NeoReferenceReceipt,
) {
  const identity = await checkNeoProject(project, release);
  ensure(
    receipt.scope === 'neo-reference-download' &&
      receipt.consent === true &&
      receipt.engineering_approved === false &&
      Object.entries(identity).every(
        ([key, value]) => receipt[key as keyof NeoReferenceReceipt] === value,
      ),
    'Download consent does not match this exact project version and reference release.',
  );
}
export function neoSolverTraceArtifacts(release: NeoReferenceRelease) {
  return release.manifest.artifacts.filter((artifact) =>
    /^engineering\/projects\/neo-reference\/simulation\/.+\.tsv\.gz$/.test(artifact.source_path),
  );
}
export async function verifiedNeoArtifactDownload(
  project: Project,
  release: NeoReferenceRelease,
  receipt: NeoReferenceReceipt,
  artifactId: string,
  signal?: AbortSignal,
  request: typeof fetch = fetch,
) {
  signal?.throwIfAborted();
  await checkNeoDownloadReceipt(project, release, receipt);
  signal?.throwIfAborted();
  const artifact = neoSolverTraceArtifacts(release).find((item) => item.id === artifactId);
  ensure(artifact, 'The requested solver trace is not a public indexed reference artifact.');
  const bytes = await fetchNeoArtifact(artifact, signal, request);
  signal?.throwIfAborted();
  return {
    filename: 'neo-reference-' + artifact.source_path.split('/').slice(-2).join('-'),
    sha256: artifact.sha256,
    media_type: artifact.media_type,
    bytes: exactPrivateBuffer(bytes),
  };
}
export async function verifiedNeoRole(
  project: Project,
  release: NeoReferenceRelease,
  receipt: NeoReferenceReceipt,
  roleId: DeliverableRoleId,
  signal?: AbortSignal,
  request: typeof fetch = fetch,
) {
  signal?.throwIfAborted();
  await checkNeoDownloadReceipt(project, release, receipt);
  signal?.throwIfAborted();
  const role = release.manifest.roles.find((item) => item.id === roleId);
  ensure(role, 'The requested reference role is not indexed.');
  const artifacts = role.files.map((member) => {
    const artifact = release.manifest.artifacts.find((item) => item.path === member.path);
    ensure(
      artifact && artifact.sha256 === member.sha256 && artifact.bytes === member.bytes,
      'A role member lost its indexed identity.',
    );
    return artifact;
  });
  const payloads = await mapNeoArtifacts(artifacts, (bytes) => bytes, signal, request);
  const files = role.files.map((member, index) => ({
    path: member.archive_path,
    bytes: payloads[index],
  }));
  signal?.throwIfAborted();
  const bytes = buildNeoReferenceZip(files);
  ensure(
    bytes.byteLength === role.bytes &&
      (await neoSha256(bytes)) === role.sha256 &&
      neoCrc32(bytes) === role.crc32,
    'The constructed role ZIP does not match its reviewed size and SHA-256.',
  );
  signal?.throwIfAborted();
  return { filename: role.filename, sha256: role.sha256, bytes: bytes.buffer };
}

export function neoStatusLabel(status: string) {
  return status.replaceAll('_', ' ');
}
export function neoStatusTone(status: string): '' | 'blue' | 'green' | 'amber' | 'red' {
  if (['passed', 'succeeded', 'verified', 'complete'].includes(status)) return 'green';
  if (['failed', 'error'].includes(status)) return 'red';
  if (['pending', 'blocked', 'partial', 'not_performed', 'not_available'].includes(status))
    return 'amber';
  return 'blue';
}
