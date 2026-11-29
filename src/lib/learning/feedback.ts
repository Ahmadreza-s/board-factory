/** A seven-feature ridge regression learns additive residuals from prototype
 * measurements. Training and held-out units are disjoint, including repeats. */
import { hasDocumentKind } from '../document-format';
export type Target = 'cutoff' | 'output' | 'thermal' | 'efficiency' | 'drill';
export type Provenance = 'measured' | 'synthetic';
export interface BoardContext {
  componentCount: number;
  netCount: number;
  areaCm2: number;
  viaCount: number;
  scope: string;
  family?: 'single-pole-rc';
  resistanceOhm?: number;
}
export interface Inputs {
  nominal: number;
  condition: number;
  ambient: number;
  board: BoardContext;
}
export interface Measurement extends Inputs {
  id: string;
  project: string;
  target: Target;
  provenance: Provenance;
  unitId: string;
  revision: string;
  measured: number;
  instrument: string;
  timestamp: string;
}
export interface TargetDefinition {
  name: string;
  unit: string;
  min: number;
  max: number;
  nominal: number;
  condition: string;
  conditionUnit: string;
  condMin: number;
  condMax: number;
  defaultCondition: number;
  protocol: string;
  followup: string;
}
export const TARGETS: Record<Target, TargetDefinition> = {
  cutoff: {
    name: 'Filter cutoff',
    unit: 'Hz',
    min: 0.001,
    max: 1e9,
    nominal: 1000,
    condition: 'Excitation amplitude',
    conditionUnit: 'V',
    condMin: 0.001,
    condMax: 12,
    defaultCondition: 1,
    protocol:
      'Record the frequency where gain falls 3.01 dB below the measured passband. Use the same output load and fixture for each unit.',
    followup:
      'Compare effective RC product and source/load impedance. Measure the fitted components on an independent specimen.',
  },
  output: {
    name: 'DC output',
    unit: 'V',
    min: 0,
    max: 60,
    nominal: 2.5,
    condition: 'Load current',
    conditionUnit: 'mA',
    condMin: 0,
    condMax: 1000,
    defaultCondition: 1,
    protocol:
      'Record predicted and measured DC voltage at the same node, reference and load current. Preserve the prototype serial number.',
    followup:
      'Check divider tolerance, connector resistance and meter loading at the specified node.',
  },
  thermal: {
    name: 'Case temperature',
    unit: '°C',
    min: -60,
    max: 180,
    nominal: 52,
    condition: 'Operating load',
    conditionUnit: '%',
    condMin: 0,
    condMax: 100,
    defaultCondition: 60,
    protocol:
      'Use the same sensor location, orientation, airflow and steady-state criterion. Record actual ambient temperature and power fraction.',
    followup:
      'Review sensor placement, interface material, heat spreading and enclosure airflow before revising the thermal estimate.',
  },
  efficiency: {
    name: 'Conversion efficiency',
    unit: '%',
    min: 0.01,
    max: 100,
    nominal: 95,
    condition: 'Operating load',
    conditionUnit: '%',
    condMin: 0.1,
    condMax: 100,
    defaultCondition: 65,
    protocol:
      'Use synchronized DC input and true AC active-output power. Record loaded conversion efficiency and calibration references at a steady operating point.',
    followup:
      'Reconcile channel power readings, instrument uncertainty and the loss budget at this operating point.',
  },
  drill: {
    name: 'Finished hole diameter',
    unit: 'mm',
    min: 0.05,
    max: 15,
    nominal: 1,
    condition: 'Board thickness',
    conditionUnit: 'mm',
    condMin: 0.1,
    condMax: 6.4,
    defaultCondition: 1.6,
    protocol:
      'Measure the finished hole on distinct serialized boards from the stated drill and plating process. Record the nominal finished-hole requirement.',
    followup:
      'Compare the measured bias with the fabricator’s finished-hole specification and connector fit allowance.',
  },
};
export const FEATURES = [
  'Nominal prediction',
  'Operating condition',
  'Ambient temperature',
  'Component count',
  'Net count',
  'Routed area (cm²)',
  'Via count',
] as const;
type Bounds = { min: number[]; max: number[] };
export interface Weights extends Bounds {
  schema: 1;
  target: Target;
  project: string;
  provenance: Provenance;
  intercept: number;
  mean: number[];
  scale: number[];
  coefficients: number[];
  count: number;
  units: number;
  dataId: string;
}
export interface HeldPoint {
  unitId: string;
  nominal: number;
  actual: number;
  predicted: number;
}
export interface Evaluation {
  trained: Weights;
  trainUnits: string[];
  testUnits: string[];
  nTrain: number;
  nTest: number;
  baselineMae: number;
  modelMae: number;
  rmse: number;
  bias: number;
  points: HeldPoint[];
  beatsBaseline: boolean;
}
export const MAX_RECORDS = 1000;
export const FEATURE_COUNT = FEATURES.length;
const object = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === 'object' && !Array.isArray(x);
const checked = (value: unknown, a: number, b: number) =>
  typeof value === 'number' && Number.isFinite(value) && value >= a && value <= b;
const field = (s: unknown, max: number) => (typeof s === 'string' ? s.trim().slice(0, max) : '');
const hash = (s: string) => {
  let n = 2166136261;
  for (let i = 0; i < s.length; i++) {
    n ^= s.charCodeAt(i);
    n = Math.imul(n, 16777619);
  }
  return n >>> 0;
};
export const emptyBoard: BoardContext = {
  componentCount: 0,
  netCount: 0,
  areaCm2: 0,
  viaCount: 0,
  scope: 'Geometry unavailable',
};
export function readMeasurement(raw: unknown): Measurement {
  if (
    !object(raw) ||
    !object(raw.board) ||
    typeof raw.target !== 'string' ||
    !Object.hasOwn(TARGETS, raw.target)
  )
    throw Error('Invalid measurement or target.');
  const target = raw.target as Target,
    d = TARGETS[target],
    b = raw.board;
  if (
    !checked(raw.nominal, d.min, d.max) ||
    !checked(raw.measured, d.min, d.max) ||
    !checked(raw.condition, d.condMin, d.condMax) ||
    !checked(raw.ambient, -60, 125)
  )
    throw Error('A reading or operating condition is outside the supported range.');
  if (
    !checked(b.componentCount, 0, 1e5) ||
    !checked(b.netCount, 0, 1e5) ||
    !checked(b.areaCm2, 0, 1e5) ||
    !checked(b.viaCount, 0, 1e6)
  )
    throw Error('Invalid board geometry snapshot.');
  const meta = {
    id: field(raw.id, 100),
    project: field(raw.project, 120),
    unitId: field(raw.unitId, 80),
    revision: field(raw.revision, 80),
    instrument: field(raw.instrument, 180),
    timestamp: field(raw.timestamp, 35),
  };
  if (Object.values(meta).some((s) => !s) || !Number.isFinite(Date.parse(meta.timestamp)))
    throw Error('Enter a prototype or lot ID, revision, instrument reference and valid timestamp.');
  if (raw.provenance !== 'measured' && raw.provenance !== 'synthetic')
    throw Error('Unknown measurement provenance.');
  return {
    ...meta,
    target,
    provenance: raw.provenance,
    nominal: raw.nominal as number,
    measured: raw.measured as number,
    ambient: raw.ambient as number,
    condition: raw.condition as number,
    board: {
      componentCount: Number(b.componentCount),
      netCount: Number(b.netCount),
      areaCm2: Number(b.areaCm2),
      viaCount: Number(b.viaCount),
      scope: field(b.scope, 100) || emptyBoard.scope,
      ...(b.family === 'single-pole-rc' && checked(b.resistanceOhm, 1, 1e7)
        ? { family: 'single-pole-rc' as const, resistanceOhm: Number(b.resistanceOhm) }
        : {}),
    },
  };
}
export function parseDataset(input: unknown): Measurement[] {
  if (
    !object(input) ||
    !hasDocumentKind(input.format, 'feedback') ||
    input.version !== 1 ||
    !Array.isArray(input.records) ||
    input.records.length > MAX_RECORDS
  )
    throw Error('Choose a Board Factory feedback dataset (version 1, up to 1,000 readings).');
  const rows = input.records.map(readMeasurement);
  if (new Set(rows.map((r) => r.id)).size !== rows.length)
    throw Error('Duplicate measurement IDs in the dataset.');
  return rows;
}
function features(x: Inputs) {
  return [
    x.nominal,
    x.condition,
    x.ambient,
    x.board.componentCount,
    x.board.netCount,
    x.board.areaCm2,
    x.board.viaCount,
  ];
}
const avg = (a: number[]) => a.reduce((s, n) => s + n, 0) / a.length;
function solve(a: number[][], y: number[]): number[] {
  const n = a.length;
  for (let j = 0; j < n; j++) {
    let pivot = j;
    for (let i = j + 1; i < n; i++) if (Math.abs(a[i][j]) > Math.abs(a[pivot][j])) pivot = i;
    [a[j], a[pivot]] = [a[pivot], a[j]];
    [y[j], y[pivot]] = [y[pivot], y[j]];
    const d = a[j][j];
    if (Math.abs(d) < 1e-12) throw Error('Ill-conditioned training data.');
    for (let k = j; k < n; k++) a[j][k] /= d;
    y[j] /= d;
    for (let i = 0; i < n; i++)
      if (i !== j) {
        const x = a[i][j];
        for (let k = j; k < n; k++) a[i][k] -= x * a[j][k];
        y[i] -= x * y[j];
      }
  }
  return y;
}
function unitKey(r: Measurement) {
  return r.unitId.toLowerCase().normalize('NFKC').replace(/\s+/g, ' ').trim();
}
export function datasetId(rows: Measurement[]) {
  return hash(
    rows
      .map((r) =>
        [
          r.id,
          unitKey(r),
          r.revision,
          r.measured,
          r.board.family,
          r.board.resistanceOhm,
          ...features(r),
        ].join('|'),
      )
      .sort()
      .join('\n'),
  )
    .toString(16)
    .padStart(8, '0');
}
function fit(rows: Measurement[]): Weights {
  const x = rows.map(features),
    y = rows.map((r) => r.measured - r.nominal),
    p = FEATURE_COUNT;
  const mean = Array.from({ length: p }, (_, j) => avg(x.map((a) => a[j])));
  const scale = mean.map((m, j) => Math.sqrt(avg(x.map((a) => (a[j] - m) ** 2))) || 1);
  const min = mean.map((_, j) => Math.min(...x.map((a) => a[j]))),
    max = mean.map((_, j) => Math.max(...x.map((a) => a[j])));
  const intercept = avg(y),
    gram = Array.from({ length: p }, (_, i) =>
      Array.from({ length: p }, (_, j) => (i === j ? 1 : 0)),
    ),
    rhs = Array(p).fill(0) as number[];
  x.forEach((row, i) => {
    const z = row.map((v, j) => (v - mean[j]) / scale[j]);
    for (let j = 0; j < p; j++) {
      rhs[j] += z[j] * (y[i] - intercept);
      for (let k = 0; k < p; k++) gram[j][k] += z[j] * z[k];
    }
  });
  return {
    schema: 1,
    target: rows[0].target,
    project: rows[0].project,
    provenance: rows[0].provenance,
    intercept,
    mean,
    scale,
    min,
    max,
    coefficients: solve(gram, rhs),
    count: rows.length,
    units: new Set(rows.map(unitKey)).size,
    dataId: datasetId(rows),
  };
}
export function predict(model: Weights, input: Inputs) {
  const x = features(input),
    outOfDomain: string[] = [];
  const contributions = x.map((v, j) => {
    if (!Number.isFinite(v)) throw Error('Prediction inputs must be finite.');
    if (v < model.min[j] - 1e-8 || v > model.max[j] + 1e-8) outOfDomain.push(FEATURES[j]);
    return (model.coefficients[j] * (v - model.mean[j])) / model.scale[j];
  });
  const raw = input.nominal + model.intercept + contributions.reduce((s, a) => s + a, 0);
  return { value: raw, correction: raw - input.nominal, contributions, outOfDomain };
}
export function trainFeedback(input: Measurement[]): Evaluation {
  const rows = input.map(readMeasurement).sort((a, b) => a.id.localeCompare(b.id, 'en'));
  if (rows.length > MAX_RECORDS) throw Error('Use at most 1,000 measurements per dataset.');
  if (
    rows.some(
      (r) =>
        r.project !== rows[0].project ||
        r.target !== rows[0].target ||
        r.provenance !== rows[0].provenance,
    )
  )
    throw Error('Train one project, target and provenance at a time.');
  if (new Set(rows.map((r) => r.id)).size !== rows.length)
    throw Error('Measurement IDs must be unique.');
  const groups = [...new Set(rows.map(unitKey))].sort(
    (a, b) => hash('holdout:' + a) - hash('holdout:' + b) || a.localeCompare(b),
  );
  if (groups.length < 4 || rows.length < 8)
    throw Error(
      'Training needs at least 8 readings from 4 distinct prototypes or fabrication lots.',
    );
  const testUnits = groups.slice(0, Math.max(1, Math.round(groups.length * 0.25))),
    testSet = new Set(testUnits);
  const train = rows.filter((r) => !testSet.has(unitKey(r))),
    test = rows.filter((r) => testSet.has(unitKey(r)));
  if (train.length < 5 || test.length < 2)
    throw Error('Record at least 5 measurements in training groups and 2 in the held-out group.');
  const validator = fit(train),
    points = test.map((r) => ({
      unitId: r.unitId,
      nominal: r.nominal,
      actual: r.measured,
      predicted: predict(validator, r).value,
    }));
  const baselineMae = avg(points.map((r) => Math.abs(r.actual - r.nominal))),
    modelMae = avg(points.map((r) => Math.abs(r.actual - r.predicted)));
  return {
    trained: fit(rows),
    trainUnits: groups.filter((g) => !testSet.has(g)),
    testUnits,
    nTrain: train.length,
    nTest: test.length,
    baselineMae,
    modelMae,
    rmse: Math.sqrt(avg(points.map((r) => (r.predicted - r.actual) ** 2))),
    bias: avg(points.map((r) => r.predicted - r.actual)),
    points,
    beatsBaseline: modelMae + 1e-9 < baselineMae,
  };
}
export function syntheticMeasurements(
  project: string,
  target: Target,
  board: BoardContext,
): Measurement[] {
  const d = TARGETS[target],
    rows: Measurement[] = [],
    range: Record<Target, number> = {
      cutoff: 25,
      output: 0.035,
      thermal: 3,
      efficiency: 0.55,
      drill: 0.025,
    };
  for (let u = 0; u < 8; u++)
    for (let j = 0; j < 4; j++) {
      const q = 0.15 + 0.65 * (j / 3) + u * 0.012,
        ambient = 19 + ((u * 7 + j * 3) % 17);
      const condition = d.condMin + (d.condMax - d.condMin) * q;
      const nominal =
        target === 'thermal'
          ? 34 + q * 28
          : target === 'efficiency'
            ? 93 + q * 3
            : target === 'cutoff'
              ? 850 + 65 * j
              : target === 'drill'
                ? 0.8 + j * 0.15
                : 1.4 + j * 0.45;
      const measured =
        nominal +
        range[target] * (0.85 + 0.8 * q + 0.035 * (ambient - 25) + 0.035 * Math.sin(2.5 * u + j));
      rows.push({
        id: 'synthetic-' + target + '-' + u + '-' + j,
        project,
        target,
        unitId: 'fixture-' + (u + 1),
        revision: 'illustration-A',
        provenance: 'synthetic',
        instrument: 'Generated calibration example',
        timestamp: '2026-01-01T00:00:00Z',
        board: { ...board },
        ambient,
        condition,
        nominal,
        measured,
      });
    }
  return rows;
}
export function datasetJson(records: Measurement[], evaluation?: Evaluation | null) {
  return JSON.stringify(
    {
      format: 'board-factory-feedback',
      version: 1,
      records,
      model: evaluation?.trained ?? null,
      validation: evaluation
        ? {
            method: 'Deterministic group holdout; refit on all rows after scoring',
            heldOut: evaluation.testUnits,
            trainingGroups: evaluation.trainUnits,
            baselineMae: evaluation.baselineMae,
            modelMae: evaluation.modelMae,
            rmse: evaluation.rmse,
            nTest: evaluation.nTest,
          }
        : null,
    },
    null,
    2,
  );
}
export const CSV_COLUMNS = [
  'unit_id',
  'revision',
  'nominal',
  'measured',
  'condition',
  'ambient_c',
  'instrument',
] as const;
export function importMeasurementCsv(
  text: string,
  project: string,
  target: Target,
  board: BoardContext,
): Measurement[] {
  if (text.length > 512000) throw Error('CSV exceeds 512,000 characters.');
  const lines: string[][] = [];
  let row: string[] = [],
    cell = '',
    quoted = false;
  const finish = () => {
    row.push(cell);
    if (row.some((s) => s.trim())) lines.push(row);
    row = [];
    cell = '';
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = !quoted;
    } else if (ch === ',' && !quoted) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' && !quoted) finish();
    else if (ch !== '\r' || quoted) cell += ch;
  }
  if (quoted) throw Error('CSV contains an unclosed quote.');
  finish();
  const header =
    lines.shift()?.map((s) =>
      s
        .replace(/^\ufeff/, '')
        .trim()
        .toLowerCase(),
    ) || [];
  if (CSV_COLUMNS.some((k) => !header.includes(k)) || new Set(header).size !== header.length)
    throw Error('Use the CSV template header with all seven named columns.');
  if (!lines.length || lines.length > MAX_RECORDS)
    throw Error('Import 1–1,000 CSV measurement rows.');
  const stamp = new Date().toISOString();
  const records = lines.map((cells, i) => {
    if (cells.length !== header.length)
      throw Error('CSV row ' + (i + 2) + ' has the wrong column count.');
    const values = Object.fromEntries(header.map((k, j) => [k, cells[j].trim()]));
    const n = (k: string) => (values[k] !== '' ? Number(values[k]) : NaN);
    return readMeasurement({
      id: 'csv-' + hash(JSON.stringify([project, target, values, board])).toString(16),
      project,
      target,
      provenance: 'measured',
      unitId: values.unit_id,
      revision: values.revision,
      instrument: values.instrument,
      nominal: n('nominal'),
      measured: n('measured'),
      ambient: n('ambient_c'),
      condition: n('condition'),
      board,
      timestamp: stamp,
    });
  });
  if (new Set(records.map((r) => r.id)).size !== records.length)
    throw Error(
      'Exact duplicate rows found. Include a run reference in the instrument column to distinguish independent repeats.',
    );
  return records;
}
export function mergeMeasurements(existing: Measurement[], incoming: Measurement[]): Measurement[] {
  const map = new Map(existing.map((r) => [r.id, r]));
  for (const row of incoming) {
    const normalized = readMeasurement(row),
      old = map.get(normalized.id);
    if (
      old &&
      (old.project !== normalized.project ||
        old.provenance !== normalized.provenance ||
        old.target !== normalized.target)
    )
      throw Error('A measurement ID belongs to a different project or dataset.');
    map.set(normalized.id, normalized);
  }
  if (map.size > MAX_RECORDS)
    throw Error(
      'The local store can hold up to 1,000 measurements. Export the dataset before archiving old records.',
    );
  return [...map.values()];
}
