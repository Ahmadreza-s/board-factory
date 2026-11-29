import { clamp } from './geometry';
import type { ViewMode } from './cad-types';
export const isAssemblyMode = (m?: ViewMode) =>
  m === 'pcb' || m === 'exploded' || m === 'enclosure';
export type AssemblyPose = { explosion: number; housing: number };
const smooth = (t: number) => t * t * t * (10 + t * (-15 + 6 * t));
export const blend = (t: number) => smooth(clamp(t, 0, 1));
export const goalPose = (mode?: ViewMode, separation = 1): AssemblyPose => ({
  explosion: mode === 'exploded' ? clamp(separation, 0, 1) : 0,
  housing: mode === 'enclosure' ? 1 : 0,
});
export interface Travel {
  from: AssemblyPose;
  to: AssemblyPose;
  start: number;
  ms: number;
}
export function startTravel(from: AssemblyPose, to: AssemblyPose, now: number): Travel {
  const distance = Math.max(
    Math.abs(to.housing - from.housing),
    Math.abs(to.explosion - from.explosion),
  );
  return {
    from: { ...from },
    to,
    start: now,
    ms: (from.housing || to.housing ? 850 : 525) * Math.sqrt(distance),
  };
}
export function sampleTravel(move: Travel, now: number) {
  const time = move.ms ? (now - move.start) / move.ms : 1,
    t = blend(time);
  return {
    explosion: move.from.explosion + (move.to.explosion - move.from.explosion) * t,
    housing: move.from.housing + (move.to.housing - move.from.housing) * t,
    done: time >= 1,
  };
}
