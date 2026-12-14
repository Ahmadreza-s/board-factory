import type { LabRun } from './contracts.generated';
import type { SvgBox } from './viewport-geometry';

export type SchematicRegionIndex = {
  schema_version: 1;
  run_id: string;
  project_id: string;
  project_version: number;
  design_revision: string;
  index_sha256: string;
  preview_sha256: string;
  schematic_sha256: string;
  paper: string;
  view_box: SvgBox;
  default_region_id?: string | null;
  regions: { id: string; title: string; bounds: SvgBox; references: string[] }[];
};

export type NativeKind = 'schematic' | 'pcb' | 'pcb_back' | 'mechanical' | 'assembly';
export type Preview = {
  kind: NativeKind;
  title: string;
  available: boolean;
  download_path: string | null;
  sha256: string | null;
  bytes: number | null;
  media_type: string | null;
  inspection_only: true;
  regions?: SchematicRegionIndex | null;
};
export type PreviewList = {
  run_id: string;
  project_id: string;
  project_version: number;
  design_revision: string;
  previews: Preview[];
};
export const maxPreviewBytes = 12 * 1024 * 1024;
const kinds: NativeKind[] = ['schematic', 'pcb', 'mechanical', 'assembly', 'pcb_back'];
const mediaTypes: Record<NativeKind, string> = {
  schematic: 'image/svg+xml',
  pcb: 'image/svg+xml',
  pcb_back: 'image/svg+xml',
  mechanical: 'model/stl',
  assembly: 'model/gltf-binary',
};

export function checkPreviewList(
  value: unknown,
  run: Pick<LabRun, 'id' | 'project_id' | 'project_version' | 'design_revision'>,
): PreviewList {
  if (!value || typeof value !== 'object') throw Error('The inspection list is invalid.');
  const result = value as PreviewList;
  if (
    result.run_id !== run.id ||
    result.project_id !== run.project_id ||
    result.project_version !== run.project_version ||
    result.design_revision !== run.design_revision ||
    !Array.isArray(result.previews) ||
    result.previews.length !== kinds.length
  )
    throw Error('The inspection files belong to a different project revision.');
  for (const item of result.previews) {
    if (
      !item ||
      typeof item !== 'object' ||
      !kinds.includes(item.kind) ||
      item.inspection_only !== true ||
      typeof item.available !== 'boolean' ||
      typeof item.title !== 'string'
    )
      throw Error('The inspection file list is invalid.');
    if (
      item.available &&
      (item.download_path !== '/runs/' + run.id + '/previews/' + item.kind ||
        typeof item.bytes !== 'number' ||
        !Number.isSafeInteger(item.bytes) ||
        item.bytes <= 0 ||
        item.bytes > maxPreviewBytes ||
        !/^[a-f0-9]{64}$/.test(item.sha256 ?? '') ||
        item.media_type !== mediaTypes[item.kind])
    )
      throw Error('The inspection file failed its revision and size checks.');
    if (
      !item.available &&
      [item.download_path, item.sha256, item.bytes, item.media_type].some((field) => field !== null)
    )
      throw Error('An unavailable inspection file contains unexpected data.');
    if (item.regions != null) {
      if (item.kind !== 'schematic' || !item.available)
        throw Error('Focus metadata has no native schematic.');
      checkSchematicRegions(item.regions, run, item.sha256!);
    }
  }
  if (new Set(result.previews.map((item) => item.kind)).size !== kinds.length)
    throw Error('The inspection file list contains duplicate views.');
  return result;
}

export function checkSchematicRegions(
  value: unknown,
  run: Pick<LabRun, 'id' | 'project_id' | 'project_version' | 'design_revision'>,
  previewSha256: string,
): SchematicRegionIndex {
  const index = value as SchematicRegionIndex;
  const box = (value: unknown): value is SvgBox =>
    Array.isArray(value) &&
    value.length === 4 &&
    value.every((number) => typeof number === 'number' && Number.isFinite(number)) &&
    value[2] > 0 &&
    value[3] > 0;
  if (
    !index ||
    typeof index !== 'object' ||
    index.schema_version !== 1 ||
    index.run_id !== run.id ||
    index.project_id !== run.project_id ||
    index.project_version !== run.project_version ||
    index.design_revision !== run.design_revision ||
    index.preview_sha256 !== previewSha256 ||
    !/^[a-f0-9]{64}$/.test(index.index_sha256) ||
    !/^[a-f0-9]{64}$/.test(index.schematic_sha256) ||
    typeof index.paper !== 'string' ||
    !box(index.view_box) ||
    !Array.isArray(index.regions) ||
    !index.regions.length ||
    index.regions.length > 40
  )
    throw Error('Schematic focus metadata differs from this native source.');
  for (const region of index.regions) {
    if (
      !region ||
      typeof region.id !== 'string' ||
      !/^[a-z0-9][a-z0-9_-]{0,79}$/.test(region.id) ||
      typeof region.title !== 'string' ||
      !region.title.trim() ||
      !box(region.bounds) ||
      region.bounds[0] < index.view_box[0] ||
      region.bounds[1] < index.view_box[1] ||
      region.bounds[0] + region.bounds[2] > index.view_box[0] + index.view_box[2] + 1e-7 ||
      region.bounds[1] + region.bounds[3] > index.view_box[1] + index.view_box[3] + 1e-7 ||
      !Array.isArray(region.references) ||
      !region.references.every(
        (reference) => typeof reference === 'string' && /^[A-Za-z]+\d+$/.test(reference),
      )
    )
      throw Error('Schematic focus bounds are invalid.');
  }
  if (
    new Set(index.regions.map((region) => region.id)).size !== index.regions.length ||
    (index.default_region_id != null &&
      !index.regions.some((region) => region.id === index.default_region_id))
  )
    throw Error('Schematic focus identifiers are invalid.');
  return index;
}

export async function checkedPreviewBytes(response: Response, item: Preview): Promise<ArrayBuffer> {
  if (!response.ok)
    throw Error('The native inspection file is unavailable or has changed. Refresh the run.');
  if (response.headers.get('etag')?.replace(/^"|"$/g, '') !== item.sha256)
    throw Error('The inspection file digest differs from the checked run.');
  const chunks: Uint8Array[] = [];
  const reader = response.body?.getReader();
  if (!reader) throw Error('The inspection response has no file data.');
  let count = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      count += value.byteLength;
      if (count > maxPreviewBytes || count > (item.bytes ?? 0)) {
        await reader.cancel();
        throw Error('The inspection file exceeds its declared size.');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const data = new ArrayBuffer(count);
  const bytes = new Uint8Array(data);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  if (count !== item.bytes || digest !== item.sha256)
    throw Error('The inspection bytes did not match the recorded artifact.');
  return data;
}

export type AssemblyMetadata = {
  modelKind: 'board-assembly';
  designRevision: string;
  sourcePcbSha256: string;
  contractHash: string;
  boardDimensionsMm: [number, number, number];
  componentCount: number;
  packageModelCount?: number;
  envelopeCount?: number;
  units: 'metres';
  upAxis: '+Y';
  scope: string;
};

export function checkAssemblyGlb(data: ArrayBuffer, revision: string): AssemblyMetadata {
  const bytes = new DataView(data);
  if (
    data.byteLength < 28 ||
    data.byteLength > maxPreviewBytes ||
    bytes.getUint32(0, true) !== 0x46546c67 ||
    bytes.getUint32(4, true) !== 2 ||
    bytes.getUint32(8, true) !== data.byteLength
  )
    throw Error('The board assembly is not a complete GLB 2 file.');
  const jsonLength = bytes.getUint32(12, true);
  if (
    jsonLength % 4 !== 0 ||
    bytes.getUint32(16, true) !== 0x4e4f534a ||
    20 + jsonLength + 8 > data.byteLength
  )
    throw Error('The board assembly has invalid embedded model data.');
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 20, jsonLength))) as {
    asset?: { version?: string; extras?: AssemblyMetadata };
    buffers?: { uri?: string; byteLength?: number }[];
    images?: unknown[];
    nodes?: { name?: string; extras?: { kind?: string; reference?: string } }[];
  };
  const binOffset = 20 + jsonLength;
  const binLength = bytes.getUint32(binOffset, true);
  if (
    bytes.getUint32(binOffset + 4, true) !== 0x004e4942 ||
    binOffset + 8 + binLength !== data.byteLength ||
    binLength % 4 !== 0 ||
    json.asset?.version !== '2.0' ||
    json.buffers?.length !== 1 ||
    json.buffers[0].uri !== undefined ||
    !Number.isSafeInteger(json.buffers[0].byteLength) ||
    (json.buffers[0].byteLength ?? 0) <= 0 ||
    (json.buffers[0].byteLength ?? Infinity) > binLength ||
    (json.images?.length ?? 0) > 0
  )
    throw Error('The board assembly must contain only its own geometry and materials.');
  const meta = json.asset.extras;
  const components =
    json.nodes?.filter((node) =>
      ['component-envelope', 'package-model'].includes(node.extras?.kind ?? ''),
    ) ?? [];
  if (
    !meta ||
    meta.modelKind !== 'board-assembly' ||
    meta.designRevision !== revision ||
    !/^[a-f0-9]{64}$/.test(meta.sourcePcbSha256) ||
    !/^[a-f0-9]{64}$/.test(meta.contractHash) ||
    meta.units !== 'metres' ||
    meta.upAxis !== '+Y' ||
    typeof meta.scope !== 'string' ||
    !Array.isArray(meta.boardDimensionsMm) ||
    meta.boardDimensionsMm.length !== 3 ||
    !meta.boardDimensionsMm.every((value) => Number.isFinite(value) && value > 0) ||
    !Number.isSafeInteger(meta.componentCount) ||
    meta.componentCount < 1 ||
    components.length !== meta.componentCount ||
    (meta.packageModelCount !== undefined &&
      meta.packageModelCount !==
        components.filter((node) => node.extras?.kind === 'package-model').length) ||
    (meta.envelopeCount !== undefined &&
      meta.envelopeCount !==
        components.filter((node) => node.extras?.kind === 'component-envelope').length) ||
    !components.every((node) => node.name === node.extras?.reference && !!node.name) ||
    new Set(components.map((node) => node.name)).size !== components.length ||
    !json.nodes?.some((node) => node.name === 'PCB')
  )
    throw Error('The board assembly does not match this design revision.');
  return meta;
}
