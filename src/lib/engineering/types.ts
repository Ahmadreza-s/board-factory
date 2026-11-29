/** All physical coordinates are millimetres, bottom-left origin in top view. */
export type Point = number[];
export type Side = 'F' | 'B';
export interface Pad {
  pin: number;
  net: string;
  x: number;
  y: number;
  w: number;
  h: number;
  hole: number;
  shape: 'R' | 'C';
}
export interface Part {
  ref: string;
  value: string;
  x: number;
  y: number;
  w: number;
  h: number;
  mpn: string;
  footprint: string;
  rotation: number;
  pads: Pad[];
}
export interface Trace {
  side: Side;
  net: string;
  width: number;
  points: Point[];
}
export interface Via {
  x: number;
  y: number;
  diameter: number;
  hole: number;
  net: string;
}
export interface Hole {
  x: number;
  y: number;
  diameter: number;
}
export interface ControllerBoard {
  width: number;
  height: number;
  thickness: number;
  parts: Part[];
  tracks: Trace[];
  vias: Via[];
  holes: Hole[];
  nets: string[];
  silkPaths: Point[][];
  placementErrors: string[];
}
export interface Placement {
  x?: number;
  y?: number;
  rotation?: number;
}
export type PlacementOverrides = Record<string, Placement>;
export interface Preflight {
  ok: boolean;
  errors: string[];
  minClearance: number;
}
export interface FilterChoice {
  rOhm: number;
  cNf: number;
}
export interface ModelConfig {
  filters?: readonly FilterChoice[];
  variant: number;
  panelW: number;
  voltage: number;
  irradiance: readonly number[];
  acVoltage: number;
  referenceMv?: number;
  samplePeriodMs?: number;
}
export type FileMap = Record<string, string | Uint8Array | ArrayBuffer>;
