import type { Circuit, Project } from '../project';
import { E24 } from '../catalog/design-seed';
import {
  datasetId,
  predict,
  type BoardContext,
  type Evaluation,
  type Measurement,
} from './feedback';

export function rcTopology(c: Circuit) {
  if (c.parts.length !== 3 || c.output === '0') return null;
  const v = c.parts.find((e) => e.type === 'V'),
    r = c.parts.find((e) => e.type === 'R'),
    cap = c.parts.find((e) => e.type === 'C');
  if (
    !v ||
    !r ||
    !cap ||
    v.n !== '0' ||
    v.p === c.output ||
    v.p === '0' ||
    r.value < 1 ||
    r.value > 1e7 ||
    cap.value < 1e-12 ||
    cap.value > 1e-6
  )
    return null;
  const bridges = (a: { p: string; n: string }, x: string, y: string) =>
    (a.p === x && a.n === y) || (a.n === x && a.p === y);
  return bridges(r, v.p, c.output) && bridges(cap, c.output, '0')
    ? { r, cap, cutoff: 1 / (2 * Math.PI * r.value * cap.value) }
    : null;
}
export interface RevisionOption {
  ref: string;
  oldF: number;
  newF: number;
  currentHz: number;
  nominalHz: number;
  predictedHz: number;
  desiredHz: number;
  improvementHz: number;
  sourceProject: string;
  dataId: string;
}
export interface RevisionResult {
  option?: RevisionOption;
  reason: string;
}
export function proposeRcRevision(
  project: Project,
  board: BoardContext,
  rows: Measurement[],
  evaluation: Evaluation,
  desired: number,
  condition: number,
  ambient: number,
): RevisionResult {
  const rc = rcTopology(project.circuit),
    w = evaluation.trained;
  if (!rc || board.family !== 'single-pole-rc' || board.areaCm2 <= 0)
    return {
      reason:
        'Use a routed, single-source first-order RC low-pass with one resistor and one capacitor.',
    };
  if (
    !Number.isFinite(desired) ||
    desired <= 0 ||
    !Number.isFinite(condition) ||
    !Number.isFinite(ambient)
  )
    return { reason: 'Enter finite target, excitation and ambient values.' };
  if (
    !evaluation.beatsBaseline ||
    evaluation.testUnits.length < 2 ||
    evaluation.trained.provenance !== 'measured' ||
    w.target !== 'cutoff'
  )
    return {
      reason:
        'Component changes require measured cutoff data, lower held-out MAE than nominal, and at least two independently held-out units.',
    };
  if (
    rows.length !== w.count ||
    datasetId(rows) !== w.dataId ||
    rows.some(
      (r) =>
        r.project !== w.project ||
        r.provenance !== 'measured' ||
        r.board.family !== board.family ||
        r.board.resistanceOhm !== rc.r.value,
    )
  )
    return {
      reason:
        'Use measurements from the same single-pole network family and resistor value. Older geometry-only rows cannot support component substitution.',
    };
  const point = (nominal: number) => predict(w, { nominal, condition, ambient, board });
  const current = point(rc.cutoff);
  if (current.outOfDomain.length)
    return {
      reason:
        'Current design exceeds the measured range for ' +
        current.outOfDomain.join(', ') +
        '. Collect comparable rows first.',
    };
  let option: RevisionOption | undefined;
  const presentError = Math.abs(current.value - desired);
  for (let decade = -12; decade <= -6; decade++)
    for (const multiplier of E24.slice(0, -1)) {
      const newF = Number((10 ** decade * multiplier).toPrecision(8));
      if (newF > 1e-6 || Math.abs(newF / rc.cap.value - 1) < 1e-7) continue;
      const nominalHz = 1 / (2 * Math.PI * rc.r.value * newF),
        estimate = point(nominalHz);
      if (estimate.outOfDomain.length || estimate.value <= 0) continue;
      const improvementHz = presentError - Math.abs(estimate.value - desired);
      if (improvementHz <= evaluation.modelMae || improvementHz <= (option?.improvementHz || 0))
        continue;
      option = {
        ref: rc.cap.id,
        oldF: rc.cap.value,
        newF,
        currentHz: current.value,
        nominalHz,
        predictedHz: estimate.value,
        desiredHz: desired,
        improvementHz,
        sourceProject: w.project,
        dataId: w.dataId,
      };
    }
  return option
    ? {
        option,
        reason:
          'A standard E24 value reduces target error by more than the held-out mean absolute error.',
      }
    : {
        reason:
          'No supported E24 substitution improves target error beyond the held-out MAE inside the measured range.',
      };
}
export function revisionPatch(project: Project, option: RevisionOption) {
  const rc = rcTopology(project.circuit);
  if (!rc || rc.cap.id !== option.ref || rc.cap.value !== option.oldF)
    throw Error('The circuit changed. Review a new component preview.');
  const circuit = {
    ...project.circuit,
    parts: project.circuit.parts.map((p) =>
      p.id === option.ref ? { ...p, value: option.newF } : p,
    ),
  };
  const note =
    'Calibration revision ' +
    option.dataId +
    ': ' +
    option.ref +
    ' ' +
    (option.oldF * 1e9).toPrecision(5) +
    ' → ' +
    (option.newF * 1e9).toPrecision(5) +
    ' nF, target ' +
    option.desiredHz.toPrecision(6) +
    ' Hz, estimated ' +
    option.predictedHz.toPrecision(6) +
    ' Hz. Source project ' +
    option.sourceProject +
    '. Verify on an independent first article.';
  return { circuit, notes: [project.notes, note].filter(Boolean).join('\n').slice(-3200) };
}
