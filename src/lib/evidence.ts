import type { FileMap } from './engineering/types';

export type EvidenceSide = 'top' | 'bottom';
export type EvidenceKind = 'component' | 'continuity' | 'measurement' | 'repair';
export type Pixel = { x: number; y: number };
export type Calibration = {
  a: Pixel;
  b: Pixel;
  datum: Pixel;
  mm: number;
  reference: string;
  instrument: string;
};
export type EvidencePhoto = {
  id: string;
  name: string;
  width: number;
  height: number;
  jpeg: string;
  capturedAt: string;
  specimen: string;
  revision: string;
  calibration?: Calibration;
};
export type Observation = {
  id: string;
  photoId: string;
  side: EvidenceSide;
  pixel: Pixel;
  kind: EvidenceKind;
  recordedAt: string;
  updatedAt?: string;
  revision: string;
  instrument: string;
  operator: string;
  ref: string;
  marking: string;
  mpn: string;
  mpnBasis: 'unconfirmed' | 'printed' | 'cross-reference';
  from: string;
  to: string;
  net: string;
  continuity: 'connected' | 'open' | 'intermittent';
  quantity: string;
  reading: number | null;
  unit: string;
  note: string;
};
export type EvidenceBoard = {
  version: 1;
  specimen: string;
  revision: string;
  operator: string;
  instrument: string;
  notes: string;
  photos: Partial<Record<EvidenceSide, EvidencePhoto>>;
  observations: Observation[];
};
export const evidenceLimits = {
  pixels: 1600,
  bytes: 420000,
  records: 180,
  inputBytes: 14 * 1024 * 1024,
  inputPixels: 28_000_000,
};
export const emptyEvidence = (): EvidenceBoard => ({
  version: 1,
  specimen: '',
  revision: '',
  operator: '',
  instrument: '',
  notes: '',
  photos: {},
  observations: [],
});
const obj = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const clean = (v: unknown, n = 120) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const id = (v: unknown) => (typeof v === 'string' && /^[\w-]{1,60}$/.test(v) ? v : '');
const date = (v: unknown) =>
  typeof v === 'string' &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(v) &&
  Number.isFinite(Date.parse(v))
    ? v
    : '';
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
export function imageHeader(
  data: Uint8Array,
): { width: number; height: number; type: 'jpeg' | 'png' | 'webp' } | null {
  const d = new DataView(data.buffer, data.byteOffset, data.byteLength),
    n = data.length;
  if (
    n >= 24 &&
    d.getUint32(0) === 0x89504e47 &&
    d.getUint32(4) === 0x0d0a1a0a &&
    d.getUint32(12) === 0x49484452
  )
    return { width: d.getUint32(16), height: d.getUint32(20), type: 'png' };
  if (n >= 20 && d.getUint32(0) === 0x52494646 && d.getUint32(8) === 0x57454250) {
    const tag = d.getUint32(12);
    if (tag === 0x56503858 && n >= 30)
      return {
        width: 1 + data[24] + 256 * data[25] + 65536 * data[26],
        height: 1 + data[27] + 256 * data[28] + 65536 * data[29],
        type: 'webp',
      };
    if (tag === 0x56503820 && n >= 30 && data[23] === 0x9d && data[24] === 1 && data[25] === 42)
      return {
        width: d.getUint16(26, true) & 16383,
        height: d.getUint16(28, true) & 16383,
        type: 'webp',
      };
    if (tag === 0x5650384c && n >= 25 && data[20] === 0x2f) {
      const raw = d.getUint32(21, true);
      return { width: (raw & 16383) + 1, height: ((raw >>> 14) & 16383) + 1, type: 'webp' };
    }
  }
  if (n < 12 || data[0] !== 255 || data[1] !== 216) return null;
  for (let i = 2; i + 3 < n;) {
    if (data[i++] !== 255) break;
    while (i < n && data[i] === 255) i++;
    const tag = data[i++];
    if (tag === 218 || tag === 217) break;
    if (tag === 1 || (tag >= 208 && tag <= 215)) continue;
    if (i + 2 > n) break;
    const len = d.getUint16(i);
    if (len < 2 || i + len > n) break;
    if (tag >= 192 && tag <= 207 && ![196, 200, 204].includes(tag) && len >= 8)
      return { height: d.getUint16(i + 3), width: d.getUint16(i + 5), type: 'jpeg' };
    i += len;
  }
  return null;
}
function bytesOf(jpeg: string) {
  const raw = atob(jpeg.slice('data:image/jpeg;base64,'.length));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
function pixel(v: unknown, w: number, h: number): Pixel | null {
  const p = obj(v);
  return finite(p.x) && finite(p.y) && p.x >= 0 && p.x <= w && p.y >= 0 && p.y <= h
    ? { x: p.x, y: p.y }
    : null;
}
export function validCalibration(value: unknown, w: number, h: number): Calibration | null {
  const c = obj(value),
    a = pixel(c.a, w, h),
    b = pixel(c.b, w, h),
    datum = pixel(c.datum, w, h);
  if (
    !a ||
    !b ||
    !datum ||
    !finite(c.mm) ||
    c.mm <= 0 ||
    c.mm > 10000 ||
    Math.hypot(a.x - b.x, a.y - b.y) < 8 ||
    !clean(c.reference)
  )
    return null;
  return {
    a,
    b,
    datum,
    mm: c.mm,
    reference: clean(c.reference, 200),
    instrument: clean(c.instrument),
  };
}
/** A→B defines board +X. Bottom-side photo coordinates are mirrored into the same board frame. */
export function boardCoordinates(point: Pixel, scale: Calibration, side: EvidenceSide): Pixel {
  const ax = scale.b.x - scale.a.x,
    ay = scale.b.y - scale.a.y,
    div = ax * ax + ay * ay;
  if (!(div > 0)) throw Error('The calibration points coincide.');
  const dx = point.x - scale.datum.x,
    dy = point.y - scale.datum.y;
  return {
    x: ((dx * ax + dy * ay) * scale.mm) / div,
    y: ((side === 'top' ? 1 : -1) * (dx * ay - dy * ax) * scale.mm) / div,
  };
}
function normalizePhoto(raw: unknown): EvidencePhoto | null {
  const a = obj(raw),
    jpeg = a.jpeg;
  if (
    !id(a.id) ||
    typeof jpeg !== 'string' ||
    jpeg.length > 4 * Math.ceil(evidenceLimits.bytes / 3) + 23 ||
    !/^data:image\/jpeg;base64,[\w+/]+={0,2}$/.test(jpeg)
  )
    return null;
  try {
    const bytes = bytesOf(jpeg),
      s = imageHeader(bytes);
    if (
      bytes.length > evidenceLimits.bytes ||
      !s ||
      s.type !== 'jpeg' ||
      !s.width ||
      !s.height ||
      Math.max(s.width, s.height) > evidenceLimits.pixels ||
      a.width !== s.width ||
      a.height !== s.height ||
      bytes.at(-2) !== 255 ||
      bytes.at(-1) !== 217
    )
      return null;
    const calibration = validCalibration(a.calibration, s.width, s.height);
    return {
      id: id(a.id),
      name: clean(a.name, 180),
      width: s.width,
      height: s.height,
      jpeg,
      capturedAt: date(a.capturedAt),
      specimen: clean(a.specimen),
      revision: clean(a.revision),
      ...(calibration ? { calibration } : {}),
    };
  } catch {
    return null;
  }
}
const kinds: EvidenceKind[] = ['component', 'continuity', 'measurement', 'repair'];
export function observationProblem(r: Observation): string {
  if (!r.revision.trim())
    return 'Enter the specimen revision. Use “unknown” if the marking is missing.';
  if (
    r.kind === 'component' &&
    (!r.ref.trim() || !(r.marking.trim() || r.mpn.trim() || r.note.trim()))
  )
    return 'Enter a part reference and its visible marking, part number or identification note.';
  if (
    r.kind === 'continuity' &&
    (!r.from.trim() ||
      !r.to.trim() ||
      r.from.trim() === r.to.trim() ||
      (r.continuity === 'connected' && !r.net.trim()))
  )
    return 'Enter two distinct pin references and identify the net for a confirmed connection.';
  if ((r.kind === 'measurement' || r.kind === 'continuity') && !r.instrument.trim())
    return 'Record the instrument used for this test.';
  if (r.kind === 'measurement' && (!r.quantity.trim() || !finite(r.reading) || !r.unit.trim()))
    return 'Enter the measured quantity, a finite reading and its unit.';
  if (r.kind === 'repair' && !r.note.trim())
    return 'Describe the repair or the condition observed.';
  return '';
}
export function normalizeObservation(raw: unknown, board: EvidenceBoard): Observation | null {
  const a = obj(raw),
    side = a.side;
  if ((side !== 'top' && side !== 'bottom') || !id(a.id)) return null;
  const photo = board.photos[side];
  if (!photo || a.photoId !== photo.id || !kinds.includes(a.kind as EvidenceKind)) return null;
  const xy = pixel(a.pixel, photo.width, photo.height);
  if (!xy) return null;
  const row: Observation = {
    id: id(a.id),
    photoId: photo.id,
    side,
    pixel: xy,
    kind: a.kind as EvidenceKind,
    recordedAt: date(a.recordedAt),
    ...(date(a.updatedAt) ? { updatedAt: date(a.updatedAt) } : {}),
    revision: clean(a.revision),
    instrument: clean(a.instrument),
    operator: clean(a.operator),
    ref: clean(a.ref),
    marking: clean(a.marking, 180),
    mpn: clean(a.mpn),
    mpnBasis:
      a.mpnBasis === 'printed' || a.mpnBasis === 'cross-reference' ? a.mpnBasis : 'unconfirmed',
    from: clean(a.from),
    to: clean(a.to),
    net: clean(a.net),
    continuity:
      a.continuity === 'open' || a.continuity === 'intermittent' ? a.continuity : 'connected',
    quantity: clean(a.quantity),
    reading: finite(a.reading) ? a.reading : null,
    unit: clean(a.unit, 40),
    note: clean(a.note, 1200),
  };
  if (row.kind !== 'measurement') {
    row.quantity = '';
    row.unit = '';
    row.reading = null;
  }
  if (row.kind !== 'continuity') {
    row.from = '';
    row.to = '';
    row.net = '';
  }
  if (row.kind !== 'component') {
    row.marking = '';
    row.mpn = '';
    row.mpnBasis = 'unconfirmed';
  }
  return observationProblem(row) ? null : row;
}
export function normalizeEvidence(raw: unknown): EvidenceBoard {
  const r = obj(raw),
    b = emptyEvidence();
  if (r.version !== 1) return b;
  b.specimen = clean(r.specimen);
  b.revision = clean(r.revision);
  b.instrument = clean(r.instrument);
  b.operator = clean(r.operator);
  b.notes = clean(r.notes, 6000);
  for (const side of ['top', 'bottom'] as const) {
    const image = normalizePhoto(obj(r.photos)[side]);
    if (image) b.photos[side] = image;
  }
  const ids = new Set<string>();
  if (Array.isArray(r.observations))
    for (const data of r.observations.slice(0, evidenceLimits.records)) {
      const row = normalizeObservation(data, b);
      if (row && !ids.has(row.id)) {
        ids.add(row.id);
        b.observations.push(row);
      }
    }
  return b;
}
export function replacePhoto(
  b: EvidenceBoard,
  side: EvidenceSide,
  photo: EvidencePhoto,
): EvidenceBoard {
  return {
    ...b,
    photos: { ...b.photos, [side]: photo },
    observations: b.observations.filter((r) => r.side !== side || r.photoId === photo.id),
  };
}
function table(rows: (string | number | null | undefined)[][]) {
  return (
    rows
      .map((row) =>
        row
          .map((v) => {
            if (typeof v === 'number')
              return Number.isFinite(v) ? String(Number(v.toFixed(6))) : '';
            const t = String(v ?? '');
            return '"' + (/^[\s]*[=+@-]/.test(t) ? "'" : '') + t.replace(/"/g, '""') + '"';
          })
          .join(','),
      )
      .join('\r\n') + '\r\n'
  );
}
export function evidenceFiles(p: { id: string; title: string; evidence?: EvidenceBoard }): FileMap {
  const b = normalizeEvidence(p.evidence);
  if (
    !b.notes &&
    !b.specimen &&
    !b.revision &&
    !b.operator &&
    !b.instrument &&
    !Object.keys(b.photos).length
  )
    return {};
  const files: FileMap = {},
    images: Record<string, unknown> = {},
    location = (r: Observation) => {
      const scale = b.photos[r.side]?.calibration;
      return scale ? boardCoordinates(r.pixel, scale, r.side) : null;
    };
  const observations = b.observations.map((r) => {
    const common = {
      id: r.id,
      photoId: r.photoId,
      side: r.side,
      pixel: r.pixel,
      boardMm: location(r),
      kind: r.kind,
      recordedAt: r.recordedAt,
      updatedAt: r.updatedAt,
      revision: r.revision,
      instrument: r.instrument,
      operator: r.operator,
      note: r.note,
    };
    switch (r.kind) {
      case 'component':
        return { ...common, ref: r.ref, marking: r.marking, mpn: r.mpn, mpnBasis: r.mpnBasis };
      case 'continuity':
        return { ...common, from: r.from, to: r.to, net: r.net, continuity: r.continuity };
      case 'measurement':
        return { ...common, quantity: r.quantity, reading: r.reading, unit: r.unit };
      case 'repair':
        return { ...common, ref: r.ref };
    }
  });
  for (const side of ['top', 'bottom'] as const) {
    const photo = b.photos[side];
    if (!photo) continue;
    const { jpeg, ...meta } = photo,
      path = 'evidence/' + side + '.jpg';
    files[path] = bytesOf(jpeg);
    images[side] = { ...meta, path };
  }
  files['evidence/record.json'] = JSON.stringify(
    {
      version: 1,
      project: { id: p.id, title: p.title },
      specimen: b.specimen,
      revision: b.revision,
      operator: b.operator,
      instrument: b.instrument,
      notes: b.notes,
      coordinateSystem:
        'XY in millimeters; A→B is board +X; top face is right-handed, bottom image is mirrored into this frame. Origin is the selected datum. Uncalibrated entries retain source pixels only.',
      photos: images,
      observations,
    },
    null,
    2,
  );
  const place = (r: Observation) => {
    const mm = location(r);
    return [
      r.id,
      r.photoId,
      r.side,
      r.pixel.x,
      r.pixel.y,
      mm?.x,
      mm?.y,
      b.photos[r.side]?.specimen,
      r.revision,
      r.recordedAt,
      r.updatedAt,
      r.operator,
      r.instrument,
    ];
  };
  const common = [
    'Marker',
    'Photo ID',
    'Face',
    'Image X px',
    'Image Y px',
    'Board X mm',
    'Board Y mm',
    'Specimen',
    'Board revision',
    'Recorded UTC',
    'Last updated UTC',
    'Operator',
    'Instrument',
  ];
  files['evidence/components.csv'] = table([
    [...common, 'Ref', 'Observed marking', 'MPN', 'MPN basis', 'Note'],
    ...b.observations
      .filter((r) => r.kind === 'component')
      .map((r) => [...place(r), r.ref, r.marking, r.mpn, r.mpnBasis, r.note]),
  ]);
  files['evidence/continuity.csv'] = table([
    [...common, 'Pin A', 'Pin B', 'Continuity result', 'Observed net', 'Test note'],
    ...b.observations
      .filter((r) => r.kind === 'continuity')
      .map((r) => [...place(r), r.from, r.to, r.continuity, r.net, r.note]),
  ]);
  files['evidence/measurements.csv'] = table([
    [...common, 'Quantity', 'Value', 'Unit', 'Condition or note'],
    ...b.observations
      .filter((r) => r.kind === 'measurement')
      .map((r) => [...place(r), r.quantity, r.reading, r.unit, r.note]),
  ]);
  files['evidence/repair-log.csv'] = table([
    [...common, 'Ref', 'Repair note'],
    ...b.observations.filter((r) => r.kind === 'repair').map((r) => [...place(r), r.ref, r.note]),
  ]);
  files['evidence/notes.txt'] =
    (
      'Specimen: ' +
      (b.specimen || 'Unspecified') +
      '\nRevision: ' +
      (b.revision || 'Unspecified') +
      '\n\n' +
      b.notes
    ).trimEnd() + '\n';
  return files;
}
