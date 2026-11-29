import { sourceRows, type Project } from '../project';
import { simulate } from '../engineering/engineering';
import { simulateCircuit } from '../labs/circuit-lab';
import { circuitBoardInfo } from '../cad/circuit-pcb';
export interface SkillFinding {
  skill: string;
  status: 'Computed' | 'Open' | 'Review';
  result: string;
  next: string;
}
export function reviewBoard(project: Project): SkillFinding[] {
  const specs = sourceRows(project),
    attributed = specs.filter((s) => s.page > 0 && s.evidence.trim()).length;
  const pcb = circuitBoardInfo(project.circuit, { placements: project.passiveParts });
  const dc = simulateCircuit(project.circuit),
    caseSpec = project.mechanical;
  const result: SkillFinding[] = [
    {
      skill: 'catalog-provenance',
      status: attributed === specs.length && attributed > 0 ? 'Computed' : 'Review',
      result:
        attributed + ' / ' + specs.length + ' specification rows carry page and evidence fields.',
      next: 'Spot-check the wording and column alignment against the cited variant.',
    },
    {
      skill: 'board-first-article',
      status: pcb.ok ? 'Computed' : 'Review',
      result: pcb.ok
        ? pcb.parts +
          ' physical parts and ' +
          pcb.nets +
          ' nets on the circuit board. Computed minimum copper clearance ' +
          pcb.minClearance.toFixed(2) +
          ' mm.'
        : pcb.reason,
      next:
        dc.error ||
        dc.dcError ||
        'Compare the routed pad netlist and recorded fabrication rules with the fabricator. Measure the physical first article.',
    },
    {
      skill: 'mechanical-ingress-review',
      status: 'Open',
      result:
        'Current modeled envelope ' +
        caseSpec.width +
        ' × ' +
        caseSpec.depth +
        ' × ' +
        caseSpec.height +
        ' mm, wall ' +
        caseSpec.wall +
        ' mm.',
      next: 'Record actual datum measurements and connector clearance. A modeled enclosure carries no measured ingress rating.',
    },
  ];
  if (project.kind === 'neo') {
    const m = simulate(project.config),
      within = m.channels.every((c) => c.dcA <= 18 + 1e-9);
    result.push(
      {
        skill: 'pv-tracker-analysis',
        status: within ? 'Computed' : 'Review',
        result:
          m.channels.length +
          ' modeled channels, ' +
          m.dcW.toFixed(1) +
          ' W aggregate DC power. Operating state: ' +
          m.status +
          '.',
        next: 'Compare per-channel operating points with a characterized I–V source. The clipping envelope cannot measure dynamic tracking efficiency.',
      },
      {
        skill: 'converter-loss-audit',
        status: 'Computed',
        result:
          'Modeled ' +
          m.acW.toFixed(1) +
          ' W AC. Conversion loss estimate ' +
          m.conversionLossW.toFixed(1) +
          ' W, additional clipping ' +
          m.clippingW.toFixed(1) +
          ' W.',
        next: 'Meter input and output under a common steady-state condition. Do not treat clipped available power as measured enclosure heating.',
      },
      {
        skill: 'grid-protection-evidence',
        status: 'Open',
        result: 'The electrical models contain no independently qualified protective interface.',
        next: 'Attach revision-specific grid and anti-islanding evidence from the responsible test facility.',
      },
    );
  }
  return result;
}
