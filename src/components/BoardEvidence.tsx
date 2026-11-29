'use client';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  Camera,
  Check,
  Crosshair,
  Focus,
  ImagePlus,
  Layers3,
  MapPin,
  Minus,
  Plus,
  Ruler,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  boardCoordinates,
  emptyEvidence,
  evidenceFiles,
  evidenceLimits,
  imageHeader,
  normalizeObservation,
  observationProblem,
  replacePhoto,
  validCalibration,
  type Calibration,
  type EvidenceBoard,
  type EvidenceKind,
  type EvidencePhoto,
  type EvidenceSide,
  type Observation,
  type Pixel,
} from '@/lib/evidence';
import type { Project, EditProject } from '@/lib/project';
import { zipFiles } from '@/lib/engineering/engineering';
import { Field, saveFile } from './ui';

const labels: Record<EvidenceKind, string> = {
  component: 'Part identification',
  continuity: 'Pin continuity',
  measurement: 'Instrument reading',
  repair: 'Repair note',
};
const colors: Record<EvidenceKind, string> = {
  component: '#d4f989',
  continuity: '#80e9d2',
  measurement: '#8dcdf6',
  repair: '#f3ad79',
};
type Action = 'marker' | 'a' | 'b' | 'datum';
type PhotoState = Pick<
  EvidenceBoard,
  'specimen' | 'revision' | 'instrument' | 'operator' | 'notes'
>;
type Draft = Pick<
  Observation,
  | 'kind'
  | 'ref'
  | 'marking'
  | 'mpn'
  | 'mpnBasis'
  | 'from'
  | 'to'
  | 'net'
  | 'continuity'
  | 'quantity'
  | 'unit'
  | 'note'
  | 'revision'
  | 'operator'
  | 'instrument'
> & { reading: string };
const metaOf = (b: EvidenceBoard): PhotoState => ({
  specimen: b.specimen,
  revision: b.revision,
  instrument: b.instrument,
  operator: b.operator,
  notes: b.notes,
});
const blank = (b: EvidenceBoard): Draft => ({
  kind: 'component',
  ref: '',
  marking: '',
  mpn: '',
  mpnBasis: 'unconfirmed',
  from: '',
  to: '',
  net: '',
  continuity: 'connected',
  quantity: '',
  reading: '',
  unit: '',
  note: '',
  revision: b.revision,
  operator: b.operator,
  instrument: b.instrument,
});
const f2 = (v: number) => Number(v.toFixed(2));
function loadImage(url: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(Error('The browser could not decode this image.'));
    img.src = url;
  });
}
async function encodePhoto(file: File, meta: PhotoState): Promise<EvidencePhoto> {
  if (file.size > evidenceLimits.inputBytes)
    throw Error('Choose a JPEG, PNG or WebP photo under 14 MiB.');
  const head = imageHeader(new Uint8Array(await file.arrayBuffer()));
  if (
    !head ||
    head.width < 1 ||
    head.height < 1 ||
    head.width * head.height > evidenceLimits.inputPixels
  )
    throw Error('Use a JPEG, PNG or WebP image of up to 28 megapixels.');
  const url = URL.createObjectURL(file);
  try {
    const image = await loadImage(url);
    const canvas = document.createElement('canvas'),
      ctx = canvas.getContext('2d');
    if (!ctx) throw Error('Image processing is unavailable in this browser.');
    const ratio = Math.min(
      1,
      evidenceLimits.pixels / Math.max(image.naturalWidth, image.naturalHeight),
    );
    let width = Math.max(1, Math.round(image.naturalWidth * ratio)),
      height = Math.max(1, Math.round(image.naturalHeight * ratio));
    while (width >= 1 && height >= 1) {
      canvas.width = width;
      canvas.height = height;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(image, 0, 0, width, height);
      for (const q of [0.89, 0.78, 0.65, 0.53]) {
        const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', q));
        if (!blob || blob.type !== 'image/jpeg')
          throw Error('This browser could not encode a JPEG.');
        if (blob.size > evidenceLimits.bytes) continue;
        const jpeg = await new Promise<string>((ok, bad) => {
          const reader = new FileReader();
          reader.onerror = () => bad(Error('Could not read the compressed photo.'));
          reader.onload = () => ok(String(reader.result));
          reader.readAsDataURL(blob);
        });
        return {
          id: crypto.randomUUID(),
          name: file.name.slice(0, 180),
          width,
          height,
          jpeg,
          capturedAt: new Date().toISOString(),
          specimen: meta.specimen,
          revision: meta.revision,
        };
      }
      if (Math.max(width, height) <= 250) break;
      width = Math.max(1, Math.floor(width * 0.75));
      height = Math.max(1, Math.floor(height * 0.75));
    }
    throw Error('Could not retain this image within the project storage limit.');
  } finally {
    URL.revokeObjectURL(url);
  }
}
type CalDraft = {
  a?: Pixel;
  b?: Pixel;
  datum?: Pixel;
  mm: string;
  reference: string;
  instrument: string;
};
function calDraft(c: Calibration | undefined, ins: string): CalDraft {
  return {
    a: c?.a,
    b: c?.b,
    datum: c?.datum,
    mm: c ? String(c.mm) : '',
    reference: c?.reference || '',
    instrument: c?.instrument || ins,
  };
}
export function BoardEvidence({ p, edit }: { p: Project; edit: EditProject }) {
  const [empty] = useState(emptyEvidence),
    b = p.evidence || empty,
    bref = useRef(b);
  bref.current = b;
  const [side, setSide] = useState<EvidenceSide>('top'),
    photo = b.photos[side];
  const [meta, setMeta] = useState<PhotoState>(() => metaOf(b)),
    [draft, setDraft] = useState<Draft>(() => blank(b));
  const [action, setAction] = useState<Action>('marker'),
    [cal, setCal] = useState<CalDraft>(() => calDraft(photo?.calibration, b.instrument)),
    [calOpen, setCalOpen] = useState(false);
  const [point, setPoint] = useState<Pixel | null>(null),
    [editId, setEditId] = useState(''),
    [selected, setSelected] = useState(''),
    [zoom, setZoom] = useState(1);
  const [manualX, setManualX] = useState(''),
    [manualY, setManualY] = useState(''),
    [msg, setMsg] = useState(''),
    [err, setErr] = useState(''),
    [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<'replace' | 'delete' | null>(null);
  const upload = useRef<HTMLInputElement>(null),
    token = useRef(0),
    pid = useRef(p.id);
  pid.current = p.id;
  const rows = b.observations.filter((r) => r.side === side),
    sel = rows.find((r) => r.id === selected),
    xy = point && photo?.calibration ? boardCoordinates(point, photo.calibration, side) : null;
  const say = (s: string) => {
      setErr('');
      setMsg(s);
    },
    fail = (s: string) => {
      setMsg('');
      setErr(s);
    };
  useEffect(() => {
    setMeta(metaOf(bref.current));
  }, [p.id]);
  useEffect(() => {
    setAction('marker');
    setPoint(null);
    setSelected('');
    setEditId('');
    setConfirm(null);
    setZoom(1);
    setCalOpen(false);
    setManualX('');
    setManualY('');
    setDraft(blank(bref.current));
    setCal(calDraft(bref.current.photos[side]?.calibration, bref.current.instrument));
    setErr('');
    setMsg('');
  }, [side, p.id, photo?.id]);
  useEffect(
    () => () => {
      token.current++;
    },
    [],
  );
  function metadata() {
    const m = { ...meta };
    for (const key of Object.keys(m) as (keyof PhotoState)[]) m[key] = m[key].trim();
    return m;
  }
  function saveMeta() {
    const m = metadata();
    edit({ evidence: { ...b, ...m } });
    setDraft((v) => ({
      ...v,
      revision: m.revision,
      operator: m.operator,
      instrument: m.instrument,
    }));
    say('Specimen details saved.');
  }
  function updateDraft<K extends keyof Draft>(k: K, v: Draft[K]) {
    setDraft((prev) => ({ ...prev, [k]: v }));
  }
  function setLocation(q: Pixel) {
    setPoint(q);
    setManualX(String(f2(q.x)));
    setManualY(String(f2(q.y)));
  }
  function resetMarker() {
    setPoint(null);
    setEditId('');
    setSelected('');
    setConfirm(null);
    setDraft({ ...blank(b), revision: photo?.revision || b.revision });
    setManualX('');
    setManualY('');
    setAction('marker');
  }
  function choose(q: Pixel) {
    if (!photo) return;
    const pos = {
      x: Math.max(0, Math.min(photo.width, f2(q.x))),
      y: Math.max(0, Math.min(photo.height, f2(q.y))),
    };
    if (action === 'marker') {
      setLocation(pos);
      setConfirm(null);
      say(
        editId
          ? 'Marker position updated in draft.'
          : 'Position selected. Record an observation below.',
      );
      return;
    }
    setCal((c) => ({ ...c, [action]: pos }));
    setAction(action === 'a' ? 'b' : action === 'b' ? 'datum' : 'marker');
    say(
      action === 'a'
        ? 'Choose the second reference point on the board +X axis.'
        : action === 'b'
          ? 'Choose the physical datum on this face.'
          : 'Datum selected. Enter the known length and save calibration.',
    );
  }
  function selectRow(r: Observation) {
    setSelected(r.id);
    setEditId(r.id);
    setLocation(r.pixel);
    setAction('marker');
    setCalOpen(false);
    setConfirm(null);
    setDraft({
      kind: r.kind,
      ref: r.ref,
      marking: r.marking,
      mpn: r.mpn,
      mpnBasis: r.mpnBasis,
      from: r.from,
      to: r.to,
      net: r.net,
      continuity: r.continuity,
      quantity: r.quantity,
      reading: r.reading === null ? '' : String(r.reading),
      unit: r.unit,
      note: r.note,
      revision: r.revision,
      operator: r.operator,
      instrument: r.instrument,
    });
    setErr('');
    setMsg('');
  }
  async function readFile(file: File) {
    const n = ++token.current,
      identity = p.id;
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const m = metadata(),
        newPhoto = await encodePhoto(file, m);
      if (token.current !== n || pid.current !== identity) return;
      edit({ evidence: replacePhoto({ ...bref.current, ...m }, side, newPhoto) });
      setConfirm(null);
      say('Photo stored in the project.');
    } catch (e) {
      if (token.current === n && pid.current === identity)
        fail(e instanceof Error ? e.message : 'Unable to store this photo.');
    } finally {
      if (token.current === n) setBusy(false);
    }
  }
  function startUpload() {
    if (!meta.specimen.trim() || !meta.revision.trim()) {
      fail('Identify this specimen and revision first. Use “unknown” for an unreadable revision.');
      return;
    }
    if (photo && confirm !== 'replace') {
      setConfirm('replace');
      return;
    }
    upload.current?.click();
  }
  function commitCalibration() {
    if (!photo) return;
    const c = validCalibration({ ...cal, mm: Number(cal.mm) }, photo.width, photo.height);
    if (!c) {
      fail(
        'Choose A, B and the datum. Separate A and B by at least 8 pixels and enter their known positive length and reference.',
      );
      return;
    }
    edit({ evidence: { ...b, photos: { ...b.photos, [side]: { ...photo, calibration: c } } } });
    setAction('marker');
    setCalOpen(false);
    say('Calibration saved. Marker coordinates now use this datum.');
  }
  function saveMarker() {
    if (!photo || !point) {
      fail('Choose a point on the photograph.');
      return;
    }
    if (!editId && b.observations.length >= evidenceLimits.records) {
      fail('This specimen has reached its 180-observation limit.');
      return;
    }
    const record: Observation = {
      ...draft,
      id: editId || crypto.randomUUID(),
      photoId: photo.id,
      kind: draft.kind,
      side,
      pixel: point,
      recordedAt: sel?.recordedAt || new Date().toISOString(),
      ...(editId ? { updatedAt: new Date().toISOString() } : {}),
      reading: draft.reading.trim() ? Number(draft.reading) : null,
    };
    for (const key of [
      'ref',
      'marking',
      'mpn',
      'from',
      'to',
      'net',
      'quantity',
      'unit',
      'note',
      'revision',
      'operator',
      'instrument',
    ] as const)
      record[key] = record[key].trim();
    const problem = observationProblem(record);
    if (problem) {
      fail(problem);
      return;
    }
    const row = normalizeObservation(record, b);
    if (!row) {
      fail('The selected photo or marker no longer matches this record. Select the point again.');
      return;
    }
    const observations = editId
      ? b.observations.map((x) => (x.id === editId ? row : x))
      : [...b.observations, row];
    edit({ evidence: { ...b, observations } });
    setEditId(record.id);
    setSelected(record.id);
    say(editId ? 'Observation updated.' : 'Observation saved.');
  }
  function remove() {
    if (!sel) return;
    if (confirm !== 'delete') {
      setConfirm('delete');
      return;
    }
    edit({ evidence: { ...b, observations: b.observations.filter((r) => r.id !== sel.id) } });
    resetMarker();
    say('Observation removed.');
  }
  function exportZip() {
    const files = evidenceFiles(p);
    if (!Object.keys(files).length) {
      fail('Record a specimen or photo before exporting.');
      return;
    }
    saveFile('board-evidence.zip', zipFiles(files), 'application/zip');
    say('Evidence package prepared.');
  }
  const metaField = (key: keyof PhotoState, label: string) => (
    <Field label={label}>
      <input
        type="text"
        maxLength={120}
        value={meta[key]}
        onChange={(e) => setMeta({ ...meta, [key]: e.target.value })}
      />
    </Field>
  );
  const input = (
    key:
      | 'ref'
      | 'marking'
      | 'mpn'
      | 'from'
      | 'to'
      | 'net'
      | 'quantity'
      | 'unit'
      | 'revision'
      | 'operator'
      | 'instrument',
    label: string,
  ) => (
    <Field label={label}>
      <input
        type="text"
        value={draft[key]}
        maxLength={key === 'marking' ? 180 : key === 'unit' ? 40 : 120}
        onChange={(e) => updateDraft(key, e.target.value)}
      />
    </Field>
  );
  const markerScale = photo ? Math.max(photo.width, photo.height) / 84 : 14;
  return (
    <section className="be-studio" aria-label="As-built board evidence">
      <header className="be-head">
        <div>
          <h3>
            <Camera size={19} /> As-built board evidence
          </h3>
          <p>
            Record what you can identify or measure on a specific physical board. Each observation
            links to a point on the retained face photograph.
          </p>
        </div>
        <button onClick={exportZip}>
          <ArrowDownToLine size={15} />
          Export evidence
        </button>
      </header>
      <details className="be-meta" open={!b.specimen || undefined}>
        <summary>
          Specimen and repair notebook{' '}
          <span>
            {b.specimen || 'Identify board'}
            {b.revision ? ' / ' + b.revision : ''}
          </span>
        </summary>
        <div className="be-meta-grid">
          {metaField('specimen', 'Specimen ID')}
          {metaField('revision', 'Revision')}
          {metaField('operator', 'Operator')}
          {metaField('instrument', 'Default instrument')}
        </div>
        <Field label="Repair notebook">
          <textarea
            maxLength={6000}
            rows={2}
            value={meta.notes}
            onChange={(e) => setMeta({ ...meta, notes: e.target.value })}
            placeholder="Condition on arrival, prior repairs and work performed"
          />
        </Field>
        <button onClick={saveMeta}>
          <Check size={14} />
          Save specimen details
        </button>
      </details>
      <div className="be-grid">
        <div className="be-photo-panel">
          <header>
            <div className="be-faces" role="group" aria-label="Photograph face">
              {(['top', 'bottom'] as const).map((s) => (
                <button
                  aria-pressed={s === side}
                  disabled={busy}
                  key={s}
                  onClick={() => setSide(s)}
                >
                  <Layers3 size={14} />
                  {s === 'top' ? 'Top face' : 'Bottom face'}
                  {b.photos[s] && <i />}
                </button>
              ))}
            </div>
            <button onClick={startUpload} disabled={busy}>
              <Upload size={13} />
              {busy ? 'Processing…' : photo ? 'Replace photo' : 'Add photo'}
            </button>
            <input
              ref={upload}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void readFile(f);
              }}
            />
          </header>
          {confirm === 'replace' && photo && (
            <div className="be-confirm" role="status">
              Replacing this face clears its calibration and {rows.length} linked observations.
              <button onClick={startUpload}>Select replacement</button>
              <button onClick={() => setConfirm(null)}>Cancel</button>
            </div>
          )}
          {photo ? (
            <>
              <div className="be-viewport" aria-label="Scroll to pan the enlarged photograph">
                <svg
                  role="group"
                  tabIndex={0}
                  aria-label={
                    side +
                    ' photograph. Click a position, or use the image coordinate controls below.'
                  }
                  viewBox={'0 0 ' + photo.width + ' ' + photo.height}
                  style={{ width: zoom * 100 + '%', aspectRatio: photo.width + '/' + photo.height }}
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    if (r.width && r.height)
                      choose({
                        x: ((e.clientX - r.left) * photo.width) / r.width,
                        y: ((e.clientY - r.top) * photo.height) / r.height,
                      });
                  }}
                >
                  <image href={photo.jpeg} width={photo.width} height={photo.height} />
                  {(calOpen ? cal.a : photo.calibration?.a) &&
                    (calOpen ? cal.b : photo.calibration?.b) && (
                      <line
                        x1={(calOpen ? cal.a : photo.calibration?.a)!.x}
                        y1={(calOpen ? cal.a : photo.calibration?.a)!.y}
                        x2={(calOpen ? cal.b : photo.calibration?.b)!.x}
                        y2={(calOpen ? cal.b : photo.calibration?.b)!.y}
                        stroke="#84d9f6"
                        strokeWidth={markerScale * 0.24}
                        strokeDasharray={markerScale * 0.75 + ' ' + markerScale * 0.45}
                      />
                    )}
                  {(['a', 'b', 'datum'] as const).map((k) => {
                    const v = calOpen ? cal[k] : photo.calibration?.[k];
                    return v ? (
                      <g
                        key={k}
                        transform={'translate(' + v.x + ' ' + v.y + ')'}
                        style={{ pointerEvents: 'none' }}
                      >
                        <path
                          d={
                            'M -' +
                            markerScale +
                            ' 0 H ' +
                            markerScale +
                            ' M 0 -' +
                            markerScale +
                            ' V ' +
                            markerScale
                          }
                          fill="none"
                          stroke="#82dcff"
                          strokeWidth={markerScale * 0.25}
                        />
                        <text
                          x={markerScale * 0.8}
                          y={-markerScale * 0.7}
                          fontSize={markerScale * 1.25}
                          stroke="#18232a"
                          paintOrder="stroke"
                          strokeWidth={markerScale * 0.23}
                          fill="#c4efff"
                        >
                          {k === 'datum' ? 'O' : k.toUpperCase()}
                        </text>
                      </g>
                    ) : null;
                  })}
                  {rows.map((r, i) => (
                    <g
                      key={r.id}
                      transform={'translate(' + r.pixel.x + ' ' + r.pixel.y + ')'}
                      onClick={(e) => {
                        if (action === 'marker' && !calOpen) {
                          e.stopPropagation();
                          selectRow(r);
                        }
                      }}
                      style={{ cursor: 'pointer' }}
                    >
                      <title>
                        {labels[r.kind] + ' ' + (r.ref || r.net || r.quantity || '#' + (i + 1))}
                      </title>
                      <circle
                        r={markerScale * 0.9}
                        fill="#111b20"
                        stroke={colors[r.kind]}
                        strokeWidth={markerScale * (r.id === selected ? 0.36 : 0.18)}
                      />
                      <text
                        fill={colors[r.kind]}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontSize={markerScale * 1.06}
                      >
                        {i + 1}
                      </text>
                    </g>
                  ))}
                  {point && (
                    <circle
                      cx={point.x}
                      cy={point.y}
                      r={markerScale * 1.45}
                      fill="none"
                      pointerEvents="none"
                      stroke="#fff"
                      strokeWidth={markerScale * 0.15}
                      strokeDasharray={markerScale * 0.5 + ' ' + markerScale * 0.28}
                    />
                  )}
                </svg>
              </div>
              <div className="be-photo-info">
                <span>
                  {photo.specimen} / {photo.revision} · {photo.name} · {photo.width} ×{' '}
                  {photo.height} px
                </span>
                <div>
                  <button
                    aria-label="Zoom photo out"
                    disabled={zoom === 1}
                    onClick={() => setZoom((v) => Math.max(1, v - 0.5))}
                  >
                    <Minus size={13} />
                  </button>
                  <button
                    title="Fit photograph"
                    aria-label="Fit photograph"
                    onClick={() => setZoom(1)}
                  >
                    <Focus size={14} />
                  </button>
                  <button
                    aria-label="Zoom photo in"
                    disabled={zoom === 4}
                    onClick={() => setZoom((v) => Math.min(4, v + 0.5))}
                  >
                    <Plus size={13} />
                  </button>
                </div>
              </div>
              <div className="be-tool-row">
                <button
                  aria-pressed={calOpen}
                  onClick={() => {
                    setCalOpen(!calOpen);
                    setAction(calOpen ? 'marker' : photo.calibration ? 'marker' : 'a');
                    setCal(calDraft(photo.calibration, b.instrument));
                  }}
                >
                  <Ruler size={14} />
                  {photo.calibration ? 'Edit calibration' : 'Calibrate photo'}
                </button>
                <button
                  onClick={() => {
                    resetMarker();
                    setCalOpen(false);
                    say('Choose the marker position.');
                  }}
                >
                  <MapPin size={14} />
                  New marker
                </button>
                <span>
                  {photo.calibration
                    ? f2(
                        Math.hypot(
                          photo.calibration.b.x - photo.calibration.a.x,
                          photo.calibration.b.y - photo.calibration.a.y,
                        ) / photo.calibration.mm,
                      ) + ' px/mm'
                    : 'Pixels only'}
                </span>
              </div>
              {calOpen && (
                <div className="be-calibration">
                  <h4>Scale and board datum</h4>
                  <p>
                    Choose A and B along board +X, then the common origin. Use the same physical
                    direction and datum on both faces. Keep the camera square to the board. Tilt and
                    lens distortion affect the coordinate estimate.
                  </p>
                  <div className="be-picks">
                    {(['a', 'b', 'datum'] as const).map((key, i) => (
                      <button
                        key={key}
                        aria-pressed={action === key}
                        onClick={() => setAction(key)}
                      >
                        {i + 1} · {key === 'datum' ? 'Datum' : key.toUpperCase()}
                        {cal[key] && <Check size={12} />}
                      </button>
                    ))}
                  </div>
                  <div className="be-pair">
                    <Field label="A–B length (mm)">
                      <input
                        type="number"
                        min=".001"
                        max="10000"
                        step="any"
                        value={cal.mm}
                        onChange={(e) => setCal({ ...cal, mm: e.target.value })}
                      />
                    </Field>
                    <Field label="Reference feature">
                      <input
                        type="text"
                        maxLength={200}
                        value={cal.reference}
                        onChange={(e) => setCal({ ...cal, reference: e.target.value })}
                        placeholder="e.g. hole centers"
                      />
                    </Field>
                  </div>
                  <Field label="Scale instrument or drawing">
                    <input
                      type="text"
                      maxLength={120}
                      value={cal.instrument}
                      onChange={(e) => setCal({ ...cal, instrument: e.target.value })}
                    />
                  </Field>
                  <button onClick={commitCalibration}>
                    <Check size={13} />
                    Save calibration
                  </button>
                </div>
              )}
              <details className="be-coords">
                <summary>Enter an image point by coordinates</summary>
                <div className="be-pair">
                  <Field label="Image X (px)">
                    <input
                      type="number"
                      min={0}
                      max={photo.width}
                      step="any"
                      value={manualX}
                      onChange={(e) => setManualX(e.target.value)}
                    />
                  </Field>
                  <Field label="Image Y (px)">
                    <input
                      type="number"
                      min={0}
                      max={photo.height}
                      step="any"
                      value={manualY}
                      onChange={(e) => setManualY(e.target.value)}
                    />
                  </Field>
                </div>
                <button
                  onClick={() => {
                    const x = Number(manualX),
                      y = Number(manualY);
                    if (
                      !manualX ||
                      !manualY ||
                      !Number.isFinite(x) ||
                      !Number.isFinite(y) ||
                      x < 0 ||
                      y < 0 ||
                      x > photo.width ||
                      y > photo.height
                    ) {
                      fail('Enter a point inside the photograph.');
                      return;
                    }
                    choose({ x, y });
                  }}
                >
                  <Crosshair size={13} />
                  Use coordinates{' '}
                  {action === 'marker' ? 'for marker' : 'for ' + action.toUpperCase()}
                </button>
              </details>
            </>
          ) : (
            <div className="be-empty">
              <ImagePlus size={32} />
              <h4>Add the {side} photograph</h4>
              <p>
                Photograph the whole board face straight on, including a recognizable datum and a
                known reference distance.
              </p>
              <small>JPEG, PNG or WebP · Local JPEG copy up to 1600 px</small>
            </div>
          )}
        </div>
        <aside className="be-editor">
          <header>
            <h4>
              <MapPin size={15} />
              {editId ? 'Edit observation' : 'Record an observation'}
            </h4>
            {editId && (
              <button aria-label="Clear marker selection" onClick={resetMarker}>
                <X size={13} />
              </button>
            )}
          </header>
          <p className="be-position">
            {point
              ? xy
                ? 'X ' + f2(xy.x) + ' · Y ' + f2(xy.y) + ' mm'
                : f2(point.x) + ', ' + f2(point.y) + ' px · uncalibrated'
              : 'Choose a position on the photograph.'}
          </p>
          <Field label="Evidence type">
            <select
              value={draft.kind}
              onChange={(e) => updateDraft('kind', e.target.value as EvidenceKind)}
            >
              {Object.entries(labels).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
          </Field>
          {draft.kind === 'component' ? (
            <>
              <div className="be-pair">
                {input('ref', 'Reference')}
                {input('marking', 'Visible marking')}
              </div>
              {input('mpn', 'Manufacturer part number')}
              <Field label="Identification basis">
                <select
                  value={draft.mpnBasis}
                  onChange={(e) => updateDraft('mpnBasis', e.target.value as Draft['mpnBasis'])}
                >
                  <option value="unconfirmed">Unconfirmed identification</option>
                  <option value="printed">Printed on part</option>
                  <option value="cross-reference">Marking cross-reference</option>
                </select>
              </Field>
            </>
          ) : draft.kind === 'continuity' ? (
            <>
              <div className="be-pair">
                {input('from', 'Pin A (e.g. U1.4)')}
                {input('to', 'Pin B (e.g. J2.1)')}
              </div>
              <Field label="Continuity result">
                <select
                  value={draft.continuity}
                  onChange={(e) => updateDraft('continuity', e.target.value as Draft['continuity'])}
                >
                  <option value="connected">Continuity confirmed</option>
                  <option value="open">Open circuit</option>
                  <option value="intermittent">Intermittent</option>
                </select>
              </Field>
              {input('net', 'Observed net name')}
            </>
          ) : draft.kind === 'measurement' ? (
            <>
              {input('quantity', 'Measured quantity')}
              <div className="be-pair">
                <Field label="Reading">
                  <input
                    type="number"
                    step="any"
                    value={draft.reading}
                    onChange={(e) => updateDraft('reading', e.target.value)}
                  />
                </Field>
                {input('unit', 'Unit')}
              </div>
            </>
          ) : (
            input('ref', 'Affected part or area')
          )}
          <Field
            label={
              draft.kind === 'repair'
                ? 'Repair note'
                : draft.kind === 'measurement'
                  ? 'Test conditions and note'
                  : 'Observation note'
            }
          >
            <textarea
              maxLength={1200}
              rows={2}
              value={draft.note}
              onChange={(e) => updateDraft('note', e.target.value)}
            />
          </Field>
          <div className="be-pair">
            {input('revision', 'Board revision')}
            {input('operator', 'Operator')}
          </div>
          {input('instrument', 'Instrument or inspection aid')}
          <div className="be-tool-row">
            <button className="be-primary" disabled={!photo} onClick={saveMarker}>
              <Check size={13} />
              {editId ? 'Update observation' : 'Save observation'}
            </button>
            {sel && (
              <button title="Remove observation" aria-label="Remove observation" onClick={remove}>
                <Trash2 size={14} />
              </button>
            )}
          </div>
          {confirm === 'delete' && (
            <div className="be-confirm">
              Remove this observation?<button onClick={remove}>Remove</button>
              <button onClick={() => setConfirm(null)}>Cancel</button>
            </div>
          )}
        </aside>
      </div>
      {(msg || err) && (
        <p className={err ? 'be-error' : 'be-success'} role={err ? 'alert' : 'status'}>
          {err || msg}
        </p>
      )}
      <section className="be-register">
        <header>
          <h4>{side === 'top' ? 'Top' : 'Bottom'} face observations</h4>
          <span>{rows.length}</span>
        </header>
        {rows.length ? (
          <div className="be-rows">
            {rows.map((r, i) => {
              const mm = photo?.calibration && boardCoordinates(r.pixel, photo.calibration, side);
              return (
                <button key={r.id} aria-pressed={r.id === selected} onClick={() => selectRow(r)}>
                  <b style={{ color: colors[r.kind] }}>{String(i + 1).padStart(2, '0')}</b>
                  <span>
                    <strong>
                      {r.kind === 'measurement'
                        ? r.quantity + ' · ' + r.reading + ' ' + r.unit
                        : r.kind === 'continuity'
                          ? r.from + ' ↔ ' + r.to + ' · ' + r.continuity
                          : r.kind === 'repair'
                            ? r.note
                            : r.ref + (r.mpn ? ' · ' + r.mpn : '')}
                    </strong>
                    <small>
                      {labels[r.kind]} · {r.revision}
                    </small>
                  </span>
                  <code>
                    {mm
                      ? f2(mm.x) + ', ' + f2(mm.y) + ' mm'
                      : f2(r.pixel.x) + ', ' + f2(r.pixel.y) + ' px'}
                  </code>
                </button>
              );
            })}
          </div>
        ) : (
          <p>No observations on this face.</p>
        )}
      </section>
    </section>
  );
}
