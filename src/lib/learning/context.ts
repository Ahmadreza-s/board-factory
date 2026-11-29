import { circuitBoardInfo } from '../cad/circuit-pcb';
import { simulateCircuit } from '../labs/circuit-lab';
import { rcTopology } from './rc-revision';
import type { Project } from '../project';
import { emptyBoard, TARGETS, type BoardContext, type Target } from './feedback';
export function projectContext(p?: Project, target: Target = 'output'): BoardContext {
  if (!p) return { ...emptyBoard };
  if (p.kind === 'neo' && (target === 'efficiency' || target === 'thermal'))
    return {
      componentCount: 0,
      netCount: 0,
      viaCount: 0,
      areaCm2: 0,
      scope: 'Full inverter assembly — internal PCB geometry unknown',
    };
  const b = circuitBoardInfo(p.circuit, { placements: p.passiveParts }),
    rc = rcTopology(p.circuit);
  return b.ok
    ? {
        ...(rc ? { family: 'single-pole-rc' as const, resistanceOhm: rc.r.value } : {}),
        componentCount: b.parts,
        netCount: b.nets,
        areaCm2: (b.width * b.height) / 100,
        viaCount: b.vias,
        scope: p.kind === 'neo' ? 'Auxiliary signal-board prototype' : 'Routed circuit prototype',
      }
    : {
        componentCount: p.circuit.parts.length,
        netCount: new Set(p.circuit.parts.flatMap((x) => [x.p, x.n])).size,
        areaCm2: 0,
        viaCount: 0,
        scope: 'Schematic snapshot — routing unavailable',
      };
}
export function suggestedNominal(project: Project | undefined, target: Target): number {
  if (project && target === 'output') {
    const result = simulateCircuit(project.circuit),
      v = result.dc?.[project.circuit.output];
    if (typeof v === 'number' && v >= 0 && v <= 60) return Number(v.toPrecision(7));
  }
  if (project && target === 'cutoff') {
    const rc = rcTopology(project.circuit);
    if (rc) return Number(rc.cutoff.toPrecision(7));
  }
  return TARGETS[target].nominal;
}
