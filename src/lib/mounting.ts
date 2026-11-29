import { circuitBoardInfo } from './cad/circuit-pcb';
import { caseValues, type MountPost } from './mechanics';
import type { Project } from './project';
type Board = {
  name: string;
  width: number;
  depth: number;
  holes: { x: number; y: number; diameter: number }[];
  tallest: number;
};
export type MountPlan = {
  name: string;
  posts: MountPost[];
  boards: { name: string; width: number; depth: number; centerY: number }[];
  problem: string;
};
export function mountingPlan(p: Project): MountPlan {
  const boards: Board[] = [],
    v = caseValues(p.mechanical);
  const plan: MountPlan = { name: '', posts: [], boards: [], problem: '' };
  if (p.kind === 'neo' || p.exampleId === 'tv-remote')
    boards.push({
      name: 'ACQ4',
      width: 62,
      depth: 38,
      tallest: 8.54,
      holes: [
        [3.5, 3.5],
        [58.5, 3.5],
        [58.5, 34.5],
        [3.5, 34.5],
      ].map(([x, y]) => ({ x, y, diameter: 3.2 })),
    });
  if (p.kind !== 'neo') {
    const b = circuitBoardInfo(p.circuit, { placements: p.passiveParts });
    if (!b.ok) {
      plan.problem = 'Generate a valid routed signal PCB to locate the mounting holes. ' + b.reason;
      return plan;
    }
    boards.push({
      name: p.exampleId === 'tv-remote' ? 'Keypad' : 'Signal PCB',
      width: b.width,
      depth: b.height,
      tallest: Math.max(...b.layout.parts.map((c) => c.height)),
      holes: b.layout.holes.map((h) => ({ x: h.at[0], y: h.at[1], diameter: h.diameter })),
    });
  }
  const stack = boards.reduce((sum, b) => sum + b.depth, 0) + Math.max(0, boards.length - 1) * 8;
  let start = -stack / 2;
  const inset = v.wall + Math.tan(Math.PI / 180) * (v.height - 2 * v.wall) + 1;
  plan.name = boards.map((b) => b.name).join(' + ');
  for (const b of boards) {
    const cy = start + b.depth / 2;
    start += b.depth + 8;
    plan.boards.push({ name: b.name, width: b.width, depth: b.depth, centerY: cy });
    if (b.width > v.width - 2 * inset || Math.abs(cy) + b.depth / 2 > v.depth / 2 - inset)
      plan.problem = 'The board envelope meets the inner wall. Increase the case width or depth.';
    if (5 + 1.6 + b.tallest + 1 > v.height - 2 * v.wall)
      plan.problem =
        'Increase the case height to allow a 5 mm standoff, populated PCB and 1 mm cover clearance.';
    for (const signX of [-1, 1])
      for (const signY of [-1, 1]) {
        const dx = Math.max(0, Math.abs(signX * (v.width / 2 - v.wall - 7.5)) - b.width / 2),
          dy = Math.max(0, Math.abs(signY * (v.depth / 2 - v.wall - 7.5) - cy) - b.depth / 2);
        if (Math.hypot(dx, dy) < 5.5)
          plan.problem =
            'A board would intersect a cover screw post. Increase the case width or depth.';
      }
    for (const h of b.holes)
      plan.posts.push({
        x: h.x - b.width / 2,
        y: h.y - b.depth / 2 + cy,
        r: h.diameter < 2.8 ? 2.5 : 3.2,
        pilot: h.diameter < 2.8 ? 0.8 : 1.25,
      });
  }
  return plan;
}
