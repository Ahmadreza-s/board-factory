import { controllerLayout } from '../engineering/engineering';
import { mcuPins } from '../engineering/schematic';
import { filterReport } from '../engineering/filters';
import { circuitBoardInfo, type BoardLayout } from '../cad/circuit-pcb';
import { makeModel } from '../cad/models';
import { eng } from '../labs/circuit-lab';
import { keyProfile } from '../remote/transmitter';
import { remoteKeys, remoteProfile } from '../learning/examples';
import type { Project } from '../project';

export type StudyBoardId = 'system' | 'controller' | 'signal' | 'harness';
export type StudyPartType =
  'R' | 'C' | 'L' | 'D' | 'E' | 'Q' | 'M' | 'J' | 'U' | 'S' | 'V' | 'unknown' | 'mechanical';
export interface StudyPin {
  number: string;
  name: string;
  net: string | null;
}
export interface StudyPart {
  ref: string;
  type: StudyPartType;
  value: string;
  section: string;
  description: string;
  pins: StudyPin[];
  footprint?: string;
  mpn?: string;
  simulatorRef?: string;
  position?: { x: number; y: number; rotation?: number };
}
export interface StudySection {
  id: string;
  title: string;
  purpose: string;
  review: string;
  refs: string[];
}
export interface StudyNet {
  name: string;
  endpoints: { ref: string; pin: string }[];
}
export interface BoardStudyDocument {
  id: StudyBoardId;
  title: string;
  subtitle: string;
  scope: string;
  basis: 'pcb' | 'concept' | 'circuit' | 'external' | 'unavailable';
  parts: StudyPart[];
  sections: StudySection[];
  nets: StudyNet[];
  notes: string[];
  dimensions?: { width: number; height: number };
  source: string;
}
const section = (id: string, title: string, purpose: string, review: string): StudySection => ({
  id,
  title,
  purpose,
  review,
  refs: [],
});
const pin = (number: number | string, name: string, net: string | null): StudyPin => ({
  number: String(number),
  name,
  net,
});
export const netLabel = (net: string) => (net === '0' ? '0 / GND' : net);
export function studyBoardOptions(p: Project): { id: StudyBoardId; label: string }[] {
  return [
    ...(p.kind === 'neo'
      ? [{ id: 'system' as const, label: 'NEO system assembly · concept' }]
      : []),
    ...(p.kind === 'neo' || p.exampleId === 'tv-remote'
      ? [
          {
            id: 'controller' as const,
            label:
              p.exampleId === 'tv-remote' ? 'ACQ4 · remote controller' : 'ACQ4 acquisition PCB',
          },
        ]
      : []),
    {
      id: 'signal',
      label: p.exampleId === 'tv-remote' ? 'Three-key keypad PCB' : 'Editable signal PCB',
    },
    ...(p.exampleId === 'tv-remote'
      ? [{ id: 'harness' as const, label: 'Remote · inter-board wiring & emitter' }]
      : []),
  ];
}
export function defaultStudyBoard(p: Project): StudyBoardId {
  return p.kind === 'neo' || p.exampleId === 'tv-remote' ? 'controller' : 'signal';
}
function finish(doc: Omit<BoardStudyDocument, 'nets'>): BoardStudyDocument {
  const groups = new Map<string, StudyNet>();
  for (const part of doc.parts) {
    const group = doc.sections.find((s) => s.id === part.section);
    if (!group) throw Error('Missing schematic section for ' + part.ref);
    group.refs.push(part.ref);
    for (const contact of part.pins)
      if (contact.net !== null) {
        const net = groups.get(contact.net) ?? { name: contact.net, endpoints: [] };
        net.endpoints.push({ ref: part.ref, pin: contact.number });
        groups.set(contact.net, net);
      }
  }
  return {
    ...doc,
    sections: doc.sections.filter((s) => s.refs.length),
    nets: [...groups.values()].sort((a, b) => a.name.localeCompare(b.name)),
  };
}
function controllerStudy(p: Project): BoardStudyDocument {
  const board = controllerLayout(p.daqParts, p.config.filters),
    filters = filterReport(p.config.filters);
  const remote = p.exampleId === 'tv-remote';
  const parts: StudyPart[] = board.parts.map((part) => {
    const channel = /^[RC][1-4]$/.test(part.ref) ? Number(part.ref.slice(1)) : 0;
    const group =
      part.ref === 'J1'
        ? 'inputs'
        : channel
          ? 'filters'
          : part.ref === 'U1'
            ? 'controller'
            : part.ref === 'J2'
              ? 'service'
              : 'supply';
    const detail = channel
      ? `Channel ${channel}: ${filters[channel - 1].rLabel} / ${filters[channel - 1].cLabel} low-pass input. Review the nominal cutoff and ADC source impedance.`
      : part.ref === 'U1'
        ? 'Four conditioned analog inputs use PA4–PA7. ADC reference is the measured supply. All 14 package pins are shown, including explicit no-connects.'
        : part.ref === 'J1'
          ? 'Six-pin sensor header: pin 1 and pin 6 are ground; pins 2–5 carry IN1–IN4.'
          : part.ref === 'J2'
            ? remote
              ? 'Regulated supply, common ground, UPDI programming and PB2 infrared carrier output. The TX copper net carries the remote waveform with remote firmware.'
              : 'Regulated 3.3 V supply, ground, UPDI and PB2 serial telemetry.'
            : 'Supply decoupling between 3V3 and GND. Power must come from an external regulated source; this PCB does not contain a regulator.';
    return {
      ref: part.ref,
      type: part.ref.startsWith('U') ? 'U' : (part.ref[0] as StudyPartType),
      value: part.value,
      section: group,
      description: detail,
      footprint: part.footprint,
      mpn: part.mpn,
      position: { x: part.x, y: part.y, rotation: part.rotation },
      pins: part.pads.map((pad) =>
        pin(pad.pin, part.ref === 'U1' ? mcuPins[pad.pin - 1] : pad.net || 'NC', pad.net || null),
      ),
    };
  });
  return finish({
    id: 'controller',
    title: remote ? 'ACQ4 remote controller' : 'ACQ4 acquisition controller',
    subtitle: `Complete ${board.parts.length}-part PCB schematic · 62 × 38 mm · 3.3 V`,
    scope: 'PCB pin-to-net data',
    basis: 'pcb',
    parts,
    dimensions: { width: board.width, height: board.height },
    source:
      'ACQ4 Rev A · the same controllerLayout used by the 3D board, KiCad and fabrication exports',
    sections: [
      section(
        'inputs',
        'Sensor connector',
        'Bring four externally conditioned sensor voltages onto J1.',
        'Check pin 1, common ground and the 0–VDD input envelope.',
      ),
      section(
        'filters',
        'Four-channel input conditioning',
        'Each series resistor and shunt capacitor feeds one ADC input.',
        filters
          .map(
            (f, i) =>
              `CH${i + 1}: ${f.rLabel} + ${f.cLabel}, ${(f.cutoffHz / 1000).toFixed(2)} kHz`,
          )
          .join(' · ') + '. Cutoffs assume a low-impedance source and a high-impedance load.',
      ),
      section(
        'controller',
        'Microcontroller & acquisition',
        'U1 samples ADC1–ADC4 and exposes programming and telemetry.',
        remote
          ? 'Remote firmware reads PA4 and drives PB2. The same hardware can run acquisition firmware; the two firmware roles are distinct.'
          : 'Check the configured supply reference and sample interval against the exported firmware.',
      ),
      section(
        'supply',
        'Supply & decoupling',
        'C5 and C6 share the externally supplied 3V3 rail.',
        'Measure VDD before applying analog inputs. No on-board supply regulator is implied.',
      ),
      section(
        'service',
        remote ? 'Programming & infrared drive' : 'Programming & telemetry',
        'J2 exposes power, ground, UPDI and the PB2 copper net.',
        remote
          ? 'J2.4 is labeled TX on the PCB but carries the IR waveform in the remote profile.'
          : 'Serial output is 3.3 V CMOS. Confirm the programmer and receiver reference.',
      ),
    ],
    notes: [
      'Matching net labels denote the same electrical connection across sections. NC pins have no connection and are never joined together.',
      ...board.placementErrors.map((e) => 'Placement review: ' + e),
    ],
  });
}
function physicalSignalParts(board: BoardLayout): StudyPart[] {
  return board.parts.map((part) => ({
    ref: part.ref,
    type: part.type,
    value: part.value,
    section:
      part.type === 'J'
        ? 'interfaces'
        : ['Q', 'M', 'D', 'E'].includes(part.type)
          ? 'active'
          : 'network',
    description:
      part.source ||
      'Passive signal-network component. Verify its role against the connected nets and the source brief.',
    footprint: part.footprint,
    mpn: part.mpn,
    simulatorRef: part.sim,
    position: { x: part.x, y: part.y, rotation: part.rotation },
    pins: part.pads.map((pad) =>
      pin(
        pad.pin,
        part.type === 'M'
          ? ['G', 'S', 'D'][pad.pin - 1]
          : part.type === 'Q'
            ? ['B', 'E', 'C'][pad.pin - 1]
            : part.type === 'D' || part.type === 'E'
              ? ['K', 'A'][pad.pin - 1]
              : String(pad.pin),
        pad.net,
      ),
    ),
  }));
}
function signalStudy(p: Project): BoardStudyDocument {
  const board = circuitBoardInfo(p.circuit, { placements: p.passiveParts });
  const parts: StudyPart[] = board.ok
    ? physicalSignalParts(board.layout)
    : p.circuit.parts.map((part) => ({
        ref: part.id,
        type: part.type,
        value: eng(
          part.value,
          ({ R: 'Ω', C: 'F', L: 'H', V: 'V' } as Record<string, string>)[part.type] || '',
        ),
        section: ['V', 'J', 'S'].includes(part.type)
          ? 'interfaces'
          : ['Q', 'M', 'D', 'E'].includes(part.type)
            ? 'active'
            : 'network',
        description:
          'Logical circuit connection; a valid physical PCB layout is not currently available.',
        simulatorRef: part.id,
        pins:
          part.type === 'M' || part.type === 'Q'
            ? [
                pin(1, part.type === 'M' ? 'G' : 'B', part.base!),
                pin(2, part.type === 'M' ? 'S' : 'E', part.n),
                pin(3, part.type === 'M' ? 'D' : 'C', part.p),
              ]
            : part.type === 'D' || part.type === 'E'
              ? [pin('K', 'Cathode', part.n), pin('A', 'Anode', part.p)]
              : [pin(1, '+', part.p), pin(2, '−', part.n)],
      }));
  return finish({
    id: 'signal',
    title: p.exampleId === 'tv-remote' ? 'Three-key keypad PCB' : 'Signal circuit PCB',
    subtitle: board.ok
      ? `${board.width} × ${board.height} mm · ${board.parts} physical parts · ${board.nets} nets`
      : 'Logical circuit · PCB layout needs review',
    basis: board.ok ? 'pcb' : 'circuit',
    scope: board.ok ? 'PCB pin-to-net data' : 'Logical circuit only',
    source: p.source,
    dimensions: board.ok ? { width: board.width, height: board.height } : undefined,
    parts,
    sections: [
      section(
        'interfaces',
        'Connectors & external interfaces',
        'Power sources, switches and the output terminate at the actual board headers.',
        'A simulation voltage source or switch is represented by a physical connector on the generated PCB. The simulator reference is shown in the inspector.',
      ),
      section(
        'network',
        p.exampleId === 'tv-remote' ? 'Keypad resistor network' : 'Signal-conditioning network',
        p.exampleId === 'tv-remote'
          ? 'The pull-up and three resistor branches encode external button presses as an ADC voltage.'
          : 'Follow the actual nets through the passive components to the selected output.',
        p.seedBasis ||
          'Read source impedance, output loading and component tolerances together with the values shown.',
      ),
      section(
        'active',
        'Semiconductors & active devices',
        'Device terminals use the physical footprint pin mapping.',
        'Diode pin 1 is cathode; transistor pins are B/E/C and MOSFET pins are G/S/D for the supported footprints. Check device polarity before assembly.',
      ),
    ],
    notes: [
      board.ok
        ? 'Every physical component and pad is taken from the same generated PCB used in the workbench and manufacturing exports.'
        : board.reason,
      'Net 0 is the circuit reference (GND). Named net labels connect across sections.',
    ],
  });
}
function systemStudy(p: Project): BoardStudyDocument {
  const model = makeModel({
    mode: 'pcb',
    variant: p.config.variant,
    conceptPlacements: p.conceptParts,
  });
  const sections = p.blocks.map((b) => section(b.id, b.title, b.description, b.test));
  sections.push(
    section(
      'mechanical',
      'Board & mechanical references',
      'Physical context in the 3D assembly.',
      'These are mechanical references and do not imply an electrical connection.',
    ),
  );
  const ids = new Set(sections.map((s) => s.id));
  for (const detail of model.details) {
    const group = detail.groupId;
    if (group && group !== 'board' && !ids.has(group)) {
      sections.push(
        section(
          group,
          group[0].toUpperCase() + group.slice(1),
          'Functional group in the 3D concept model.',
          'Electrical topology and component values remain unspecified.',
        ),
      );
      ids.add(group);
    }
  }
  const parts: StudyPart[] = model.details.map((part) => ({
    ref: part.id,
    type: part.groupId === 'board' || part.id === 'HS1' ? 'mechanical' : 'unknown',
    value: part.title,
    section:
      part.groupId === 'board' || part.id === 'HS1'
        ? 'mechanical'
        : ids.has(part.groupId || '')
          ? part.groupId!
          : 'mechanical',
    description: part.description,
    pins: [],
    position: part.position,
  }));
  return finish({
    id: 'system',
    title: `NEO ${p.config.variant} system study`,
    subtitle: 'Functional architecture and every referenced 3D-model component',
    scope: 'Concept · electrical netlist unavailable',
    basis: 'concept',
    source: p.source,
    parts,
    sections,
    notes: [
      'The main inverter PCB is a concept model. Its component values, package pinouts and electrical netlist are not supplied by the product catalog.',
      'Functional sections are shown without inventing electrical wires or manufacturing-ready circuitry. Select ACQ4 or the signal PCB for complete pin-to-net schematics.',
      ...p.unknowns,
    ],
  });
}
function harnessStudy(p: Project): BoardStudyDocument {
  const sections = [
    section(
      'core',
      'Controller interfaces',
      'Connections at the ACQ4 controller headers.',
      'Unwired IN2–IN4 contacts are left open in this external harness; their on-board RC circuitry still exists on ACQ4.',
    ),
    section(
      'keypad',
      'Keypad board interfaces',
      'The keypad supply, ADC output and switch ports are taken from the generated board.',
      'Reference designators are prefixed by the board name to distinguish identical J/R numbers on different boards.',
    ),
    section(
      'switches',
      'External momentary switches',
      'One normally-open contact connects each keypad branch to common ground.',
      'Press one key at a time; simultaneous presses can produce ambiguous ADC levels.',
    ),
    section(
      'emitter',
      'Infrared emitter harness',
      'PB2 drives the external TSAL6200 through a 680 Ω resistor.',
      'This resistor and emitter are external parts, not populated on either PCB. Verify polarity and receiver performance.',
    ),
  ];
  const base = {
    id: 'harness' as const,
    title: 'Remote inter-board wiring',
    subtitle: 'ACQ4 + keypad + external switches and infrared emitter',
    scope: 'Documented assembly wiring',
    basis: 'external' as const,
    source: 'Remote assembly instructions and generated keypad pin-to-net map',
    sections,
    notes: [
      'TX on ACQ4 J2.4 is PB2. It carries the infrared waveform when remote firmware is installed.',
    ],
  };
  const board = circuitBoardInfo(p.circuit, { placements: p.passiveParts });
  try {
    keyProfile(p);
    if (!board.ok) throw Error(board.reason);
  } catch (error) {
    return finish({
      ...base,
      basis: 'unavailable',
      scope: 'Wiring profile needs review',
      parts: [],
      notes: [error instanceof Error ? error.message : String(error)],
    });
  }
  const names: Record<string, string> = {
    supply3v3: '3V3',
    '0': 'GND',
    adc_key: 'KEYPAD_ADC',
    key_power: 'KEY_POWER',
    key_volup: 'KEY_VOLUP',
    key_voldn: 'KEY_VOLDN',
  };
  const parts: StudyPart[] = [
    {
      ref: 'EXT.SUPPLY',
      type: 'V',
      value: 'External regulated 3.3 V',
      section: 'core',
      description:
        'External power source shared by the controller and keypad. This is not an on-board regulator.',
      pins: [pin('+', 'Positive', '3V3'), pin('−', 'Return', 'GND')],
    },
    {
      ref: 'ACQ4.J2',
      type: 'J',
      value: 'Power / UPDI / PB2',
      section: 'core',
      description: 'Four-pin service header on the controller.',
      pins: [
        pin(1, '3V3', '3V3'),
        pin(2, 'GND', 'GND'),
        pin(3, 'UPDI', 'UPDI'),
        pin(4, 'PB2 / TX', 'IR_DRIVE'),
      ],
    },
    {
      ref: 'ACQ4.J1',
      type: 'J',
      value: 'Sensor / keypad input',
      section: 'core',
      description: 'The keypad output connects to IN1 and is filtered before reaching PA4.',
      pins: [
        pin(1, 'GND', 'GND'),
        pin(2, 'IN1', 'KEYPAD_ADC'),
        pin(3, 'IN2', null),
        pin(4, 'IN3', null),
        pin(5, 'IN4', null),
        pin(6, 'GND', 'GND'),
      ],
    },
  ];
  for (const part of board.layout.parts.filter((part) => part.type === 'J'))
    parts.push({
      ref: 'KEYPAD.' + part.ref,
      type: 'J',
      value: part.value,
      section: 'keypad',
      description: part.source || 'Keypad output header.',
      simulatorRef: part.sim,
      pins: part.pads.map((pad) => pin(pad.pin, pad.net, names[pad.net] || pad.net)),
    });
  for (const key of remoteKeys)
    parts.push({
      ref: 'EXT.' + key.port,
      type: 'S',
      value: key.label + ' · normally open',
      section: 'switches',
      description: 'External momentary switch at the keypad port mapped to ' + key.port + '.',
      pins: [pin(1, 'Contact', names[key.net]), pin(2, 'Contact', 'GND')],
    });
  parts.push(
    {
      ref: 'EXT.R_IR',
      type: 'R',
      value: '680 Ω · ≥ 1/8 W',
      section: 'emitter',
      description: 'Series current-limiting resistor between ACQ4 PB2 and the emitter anode.',
      pins: [pin(1, '1', 'IR_DRIVE'), pin(2, '2', 'IR_ANODE')],
    },
    {
      ref: 'EXT.D_IR',
      type: 'E',
      value: remoteProfile.emitter + ' · 940 nm',
      section: 'emitter',
      description:
        'External infrared LED; anode connects to the series resistor, cathode to ground.',
      mpn: remoteProfile.emitter,
      pins: [pin('K', 'Cathode', 'GND'), pin('A', 'Anode', 'IR_ANODE')],
    },
  );
  return finish({ ...base, parts });
}
export function buildBoardStudy(p: Project, id: StudyBoardId): BoardStudyDocument {
  if (!studyBoardOptions(p).some((option) => option.id === id))
    throw Error('This board is not part of the active project.');
  if (id === 'controller') return controllerStudy(p);
  if (id === 'signal') return signalStudy(p);
  if (id === 'harness') return harnessStudy(p);
  return systemStudy(p);
}
