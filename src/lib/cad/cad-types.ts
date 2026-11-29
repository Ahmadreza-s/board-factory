import type { BoardLayout, Placement } from './circuit-pcb';
export type V = number[];
export interface Face {
  points: V[];
  n: V;
  centroid: V;
  base: number;
  fill: string;
  albedo?: string;
}
export interface Art {
  pts?: V[];
  text?: string;
  point?: V;
  color: string;
  size?: number;
  align?: CanvasTextAlign;
  bold?: boolean;
  loop?: boolean;
  width?: number;
  solid?: boolean;
}
export interface PartDetail {
  id: string;
  groupId: string;
  title: string;
  role: string;
  description: string;
  status: string;
  pins: { pin: string; net: string }[];
  position?: { x: number; y: number; rotation: number };
  dimensions?: { width: number; depth: number; height: number };
  footprint?: string;
  value?: string;
  segment?: { side: 'F' | 'B'; from: V; to: V };
}
export interface Piece {
  x: number;
  y: number;
  z: number;
  id: string;
  layer: number;
  faces: Face[];
  art: Art[];
  under?: Art[];
  bores?: { x: number; z: number; r: number; plated: boolean }[];
  opacity: number;
  shadow: { w: number; d: number } | null;
  base?: number;
  depthOrder?: boolean;
  detail?: PartDetail;
  explode?: { x: number; y: number; z: number; fade?: number };
  physical?: boolean;
  family?: string;
  role?: string;
  note?: string;
  ref?: string;
}
export type Scene = Piece[];
export interface Bounds {
  w: number;
  d: number;
  h: number;
  ox?: number;
  oy?: number;
  oz?: number;
}
export interface Block {
  id?: string;
  title?: string;
  name?: string;
  label?: string;
  description?: string;
}
export interface DaqPad {
  pin: number | string;
  net: string | null;
  x: number;
  y: number;
  w: number;
  h: number;
  hole: number;
  shape: string;
}
export interface DaqPart {
  ref: string;
  value: string;
  x: number;
  y: number;
  w: number;
  h: number;
  mpn?: string;
  footprint?: string;
  rotation?: number;
  pads: DaqPad[];
}
export interface DaqLayout {
  width: number;
  height: number;
  thickness: number;
  parts: DaqPart[];
  tracks: { net: string; side: string; width: number; points: number[][] }[];
  holes: { x: number; y: number; diameter: number }[];
  vias: { net: string; x: number; y: number; diameter: number; hole: number }[];
  silkPaths?: number[][][];
}
export interface StlMesh {
  positions: ArrayLike<number>;
  color?: string;
  id?: string;
  name?: string;
}
export type ViewMode =
  'pcb' | 'exploded' | 'enclosure' | 'blocks' | 'controller' | 'mechanical' | 'circuit';
export interface ViewerState {
  mode?: ViewMode;
  selected?: string;
  variant?: number;
  running?: boolean;
  blocks?: Block[];
  layout?: BoardLayout | null;
  controllerLayout?: DaqLayout | null;
  mesh?: StlMesh | null;
  edit?: boolean;
  conceptPlacements?: Record<string, Placement>;
  traceNet?: string;
  showBackCopper?: boolean;
  separation?: number;
}
export interface Feature {
  detail: PartDetail;
  side: 'F' | 'B' | 'both';
  net?: string;
  a: V;
  b: V;
  r: number;
}
export interface Projection {
  width: number;
  height: number;
  scale: number;
  ox: number;
  oy: number;
  ca: number;
  sa: number;
  ce: number;
  se: number;
  unit: number;
  boardW: number;
  boardH: number;
}
export type CameraView = 'iso' | 'top' | 'front' | 'back' | 'bottom';
