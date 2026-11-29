import { makeControllerFiles, simulate, MODEL_NOTES, zipFiles } from './engineering/engineering';
import type { FileMap } from './engineering/types';
import { circuitBoardFiles } from './cad/circuit-pcb';
import { circuitFiles } from './labs/circuit-lab';
import { powerFiles } from './labs/power-lab';
import { caseParts, mechanicalFiles, threeMF, type CasePart } from './mechanics';
import { sourceRows, projectFile, projectName, type Project } from './project';
import { remoteCoreFiles, remoteFirmwareFiles, remoteTests } from './remote/files';
import { remoteHarness } from './remote/transmitter';
import { EXAMPLE_CATALOGS } from './learning/examples';
import { normalizeStudy, thermalBudget, toleranceStudy, variationCSV } from './analysis/variation';
import { learningFiles } from './learning/evidence-export';
import { mountingPlan } from './mounting';
import { evidenceFiles } from './evidence';
import { trackerFiles } from './tracker';
export const prefix = (p: string, files: FileMap): FileMap =>
  Object.fromEntries(Object.entries(files).map(([k, x]) => [p + '/' + k, x]));
export function designBrief(p: Project) {
  return (
    '# ' +
    p.title +
    '\n\nSource: ' +
    p.source +
    '\nVariant: ' +
    projectName(p) +
    '\n\n## Requirements\n' +
    sourceRows(p)
      .map((s) => '- ' + s.label + ' — ' + s.value + ' (catalog p. ' + s.page + ')')
      .join('\n') +
    '\n\n## Functional design\n' +
    p.blocks.map((b) => '- ' + b.title + ' — ' + b.description + ' [' + b.source + ']').join('\n') +
    '\n\n## Open engineering items\n' +
    p.unknowns.map((s) => '- ' + s).join('\n') +
    '\n\n## Design basis\n' +
    (p.seedBasis || 'Independent reference design.') +
    '\n\n## Review notes\n' +
    (p.notes || 'No review notes recorded.') +
    '\n'
  );
}
function escape(s: string) {
  return s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!,
  );
}
export function architecture(p: Project) {
  const h = 74 + p.blocks.length * 54;
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="720" height="' +
    h +
    '" viewBox="0 0 720 ' +
    h +
    '"><rect width="100%" height="100%" fill="#f1f5ed"/><g font-family="sans-serif" fill="#1e4636"><text x="24" y="36" font-size="20">' +
    escape(p.title) +
    ' / Architecture</text>' +
    p.blocks
      .map(
        (b, i) =>
          '<rect x="20" y="' +
          (52 + i * 54) +
          '" width="680" height="44" rx="7" fill="#fff" stroke="#bbcebe"/><text x="34" y="' +
          (80 + i * 54) +
          '" font-size="16">' +
          escape(b.title) +
          '</text><text x="680" y="' +
          (80 + i * 54) +
          '" text-anchor="end" font-size="12">' +
          escape(b.code) +
          '</text>',
      )
      .join('') +
    '</g></svg>'
  );
}
export function mechFiles(p: Project) {
  const plan = mountingPlan(p);
  if (plan.problem) throw Error(plan.problem);
  const f = mechanicalFiles(p.mechanical, plan.posts);
  f['mechanical/board-mounts.json'] = JSON.stringify(plan, null, 2);
  for (const key of Object.keys(caseParts) as CasePart[])
    f['mechanical/' + key + '.3mf'] = threeMF(key, p.mechanical, zipFiles, plan.posts);
  return f;
}
export function simulationFiles(p: Project): FileMap {
  if (p.exampleId === 'tv-remote') return remoteTests(p);
  if (p.kind !== 'neo')
    return { 'simulation/power-budget.json': JSON.stringify(p.budget, null, 2) };
  const r = simulate(p.config);
  return {
    ...trackerFiles(p),
    ...prefix('simulation/switching', powerFiles(p.power)),
    'simulation/solar-envelope.json': JSON.stringify(r, null, 2),
    'simulation/solar-channels.csv':
      'channel,irradiance_W_m2,input_W,input_A,status\n' +
      r.channels.map((s, i) => [i + 1, s.irradiance, s.dcW, s.dcA, s.status].join(',')).join('\n'),
    'simulation/thermal-scenario.json': JSON.stringify(
      {
        assumptions: normalizeStudy(p.study),
        scope:
          'Lumped steady-state base temperature, requires measured efficiency and thermal path',
        result: thermalBudget(p.config.variant, p.study || {}),
      },
      null,
      2,
    ),
    'simulation/assumptions.txt': MODEL_NOTES.join('\n\n'),
  };
}
export type Pack =
  | 'all'
  | 'acq'
  | 'signal'
  | 'firmware'
  | 'mechanical'
  | 'linear'
  | 'simulation'
  | 'project'
  | 'brief'
  | 'architecture';
export function pack(
  p: Project,
  kind: Pack,
): { name: string; content: string | Uint8Array; mime: string } {
  const slug =
    p.kind === 'neo' ? 'NEO-' + p.config.variant : p.exampleId || 'Board-Factory-project';
  if (kind === 'project')
    return {
      name: slug + '.board-factory.json',
      content: projectFile(p),
      mime: 'application/json',
    };
  if (kind === 'brief')
    return { name: slug + '-design.md', content: designBrief(p), mime: 'text/markdown' };
  if (kind === 'architecture')
    return { name: slug + '-architecture.svg', content: architecture(p), mime: 'image/svg+xml' };
  let f: FileMap = {};
  if (kind === 'signal') f = circuitBoardFiles(p.circuit, { placements: p.passiveParts });
  if (kind === 'acq' || kind === 'firmware') {
    if (p.exampleId === 'tv-remote')
      f = kind === 'acq' ? remoteCoreFiles(p) : remoteFirmwareFiles(p);
    else {
      if (p.kind !== 'neo') throw Error('This project has no acquisition board.');
      f = makeControllerFiles(p.config, p.daqParts);
      if (kind === 'firmware')
        f = Object.fromEntries(Object.entries(f).filter(([k]) => k.startsWith('firmware/')));
    }
  }
  if (kind === 'mechanical') f = mechFiles(p);
  if (kind === 'linear') f = circuitFiles(p.circuit);
  if (kind === 'simulation') f = simulationFiles(p);
  if (kind === 'all') {
    f = {
      ...learningFiles(p),
      ...evidenceFiles(p),
      'project.board-factory.json': projectFile(p),
      'system/design-brief.md': designBrief(p),
      'system/architecture.svg': architecture(p),
    };
    const unavailable: string[] = [];
    try {
      Object.assign(f, mechFiles(p));
    } catch (e) {
      unavailable.push('Mechanical fit: ' + (e as Error).message);
    }
    try {
      Object.assign(f, simulationFiles(p));
    } catch (e) {
      unavailable.push('Simulation: ' + (e as Error).message);
    }
    try {
      Object.assign(f, prefix('linear-analysis', circuitFiles(p.circuit)));
    } catch (e) {
      unavailable.push('Circuit analysis: ' + (e as Error).message);
    }
    try {
      f['simulation/component-tolerances.csv'] = variationCSV(
        toleranceStudy(p.circuit, p.study || {}),
      );
    } catch (e) {
      unavailable.push('Tolerance study: ' + (e as Error).message);
    }
    const example = EXAMPLE_CATALOGS.find((e) => e.id === p.exampleId);
    if (example) f['source/' + example.id + '.txt'] = example.text;
    if (p.exampleId === 'tv-remote') {
      f['system/remote-assembly.md'] = remoteHarness;
      try {
        Object.assign(f, prefix('ACQ4', remoteCoreFiles(p)));
      } catch (e) {
        unavailable.push('Controller: ' + (e as Error).message);
      }
      try {
        Object.assign(f, remoteFirmwareFiles(p));
      } catch (e) {
        unavailable.push('Remote firmware: ' + (e as Error).message);
      }
    }
    try {
      Object.assign(f, circuitBoardFiles(p.circuit, { placements: p.passiveParts }));
    } catch (e) {
      unavailable.push('Signal PCB: ' + (e as Error).message);
    }
    if (p.kind === 'neo')
      try {
        Object.assign(f, prefix('ACQ4', makeControllerFiles(p.config, p.daqParts)));
      } catch (e) {
        unavailable.push('Acquisition PCB: ' + (e as Error).message);
      }
    const release = {
      project: projectName(p),
      purpose: 'Engineering prototype and review',
      manufacturingScope:
        p.kind === 'neo'
          ? 'ACQ4 conditioned-input acquisition subsystem and supported signal circuit'
          : p.exampleId === 'tv-remote'
            ? 'ACQ4 controller, keypad circuit, external switches and emitter harness'
            : 'Supported low-voltage signal circuit',
      excludedOrBlocked: unavailable,
      openEngineering: p.unknowns,
      files: Object.keys(f).sort(),
    };
    f['release-manifest.json'] = JSON.stringify(release, null, 2);
  }
  return { name: slug + '-' + kind + '.zip', content: zipFiles(f), mime: 'application/zip' };
}
