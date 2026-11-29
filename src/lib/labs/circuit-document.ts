import { normalizeCircuit, type Circuit } from './circuit-lab';
import { deviceTypes } from './devices';
import type { Project } from '../project';
import { hasDocumentKind } from '../document-format';

type Placements = Project['passiveParts'];
const record = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v);
export function serializeCircuit(circuit: Circuit, placements: Placements): string {
  return JSON.stringify(
    { format: 'board-factory-circuit', version: 1, circuit, placements },
    null,
    2,
  );
}
export function readCircuit(source: string): { circuit: Circuit; placements: Placements } {
  const raw: unknown = JSON.parse(source);
  if (
    !record(raw) ||
    !hasDocumentKind(raw.format, 'circuit') ||
    raw.version !== 1 ||
    !record(raw.circuit) ||
    !Array.isArray(raw.circuit.parts)
  )
    throw Error('Choose a Board Factory circuit JSON export.');
  if (raw.circuit.parts.length > 24) throw Error('The schematic is limited to 24 devices.');
  const node = (v: unknown) => typeof v === 'string' && /^(?:0|[a-z0-9][a-z0-9_-]{0,15})$/i.test(v);
  const ids = new Set();
  for (const p of raw.circuit.parts) {
    if (!record(p) || !deviceTypes.some((t) => t === p.type))
      throw Error('Circuit JSON contains an unsupported device.');
    if (
      typeof p.id !== 'string' ||
      !p.id.startsWith(String(p.type)) ||
      !/^[A-Z][A-Z0-9_]{0,13}$/.test(p.id) ||
      ids.has(p.id)
    )
      throw Error('A device has an invalid or repeated reference.');
    if (
      !node(p.p) ||
      !node(p.n) ||
      ((p.type === 'Q' || p.type === 'M') && !node(p.base)) ||
      !Number.isFinite(p.value)
    )
      throw Error('Invalid terminals or value on ' + p.id + '.');
    ids.add(p.id);
  }
  const placements: Placements = {};
  if (raw.placements !== undefined) {
    if (!record(raw.placements)) throw Error('Invalid PCB placement data.');
    for (const [id, p] of Object.entries(raw.placements)) {
      if (
        !/^[A-Z][A-Z0-9_]{0,13}$/.test(id) ||
        !record(p) ||
        !Number.isFinite(p.x) ||
        !Number.isFinite(p.y) ||
        (p.rotation !== undefined && ![0, 90, 180, 270].includes(Number(p.rotation)))
      )
        throw Error('Invalid footprint placement for ' + id + '.');
      placements[id] = {
        x: Number(p.x),
        y: Number(p.y),
        ...(p.rotation !== undefined ? { rotation: Number(p.rotation) as 0 | 90 | 180 | 270 } : {}),
      };
    }
  }
  return { circuit: normalizeCircuit(raw.circuit), placements };
}
