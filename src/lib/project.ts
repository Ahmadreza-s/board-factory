import { normalizeConfig, VARIANTS } from './engineering/engineering';
import { hasDocumentKind } from './document-format';
import type { ModelConfig, PlacementOverrides } from './engineering/types';
import { normalizeCircuit } from './labs/circuit-lab';
import { normalizePower } from './labs/power-lab';
import { defaultCase, caseValues, type CaseParameters } from './mechanics';

import { normalizeStudy, type Study } from './analysis/variation';
import { normalizeEvidence, type EvidenceBoard } from './evidence';
import { normalizeTracker, type TrackerSettings } from './tracker';
export type Circuit = ReturnType<typeof normalizeCircuit>;
export type Power = ReturnType<typeof normalizePower>;
export type ViewMode =
  'pcb' | 'exploded' | 'enclosure' | 'blocks' | 'controller' | 'circuit' | 'mechanical';
export type Section =
  'design' | 'circuit' | 'simulation' | 'mechanics' | 'guide' | 'fabrication' | 'learning';
export type Block = {
  id: string;
  title: string;
  code: string;
  description: string;
  source: string;
  specs: [string, string][];
  pins: string;
  test: string;
};
export type Spec = { label: string; value: string; page: number; evidence: string };
export type Project = {
  tracker?: TrackerSettings;
  evidence?: EvidenceBoard;
  study?: Study;
  exampleId?: string;
  remote?: { address: number; commands: number[] };
  id: string;
  title: string;
  kind: 'neo' | 'solar' | 'generic';
  source: string;
  method: string;
  blocks: Block[];
  specs: Spec[];
  unknowns: string[];
  warnings: string[];
  config: ModelConfig;
  circuit: Circuit;
  power: Power;
  mechanical: CaseParameters;
  daqParts: PlacementOverrides;
  conceptParts: Record<string, { x: number; y: number; rotation?: 0 | 90 | 180 | 270 }>;
  passiveParts: Record<string, { x: number; y: number; rotation?: 0 | 90 | 180 | 270 }>;
  budget: { voltage: number; loads: Record<string, number> };
  seedBasis: string;
  notes: string;
  step: number;
  completed: number[];
};
export const sampleBlocks: Block[] = [
  {
    id: 'pv',
    title: 'Photovoltaic inputs',
    code: 'PV INPUT',
    description:
      'Four independent solar strings deliver DC power to the inverter. Separate inputs let each panel operate under its own light conditions.',
    source: 'Catalog · p. 2',
    specs: [
      ['Maximum DC voltage', '60 V'],
      ['Starting voltage', '20 V'],
      ['Strings per tracker', '1'],
    ],
    pins: 'Four DC string pairs. The catalog identifies VP-D4 / PV-JK00M2 connectors. Connector placement in this concept is illustrative.',
    test: 'Shade one input in the solar simulator and compare its power with the other three.',
  },
  {
    id: 'mppt',
    title: 'Maximum power tracking',
    code: 'MPPT',
    description:
      'Each tracker finds a useful operating point for one solar panel. A shaded panel can change its own output while the other three channels continue delivering power.',
    source: 'Catalog · pp. 1–2',
    specs: [
      ['Independent trackers', '4'],
      ['Tracking window', '16–55 V'],
      ['Maximum input current', '18 A per tracker'],
      ['Rated tracking efficiency', '99.5%'],
    ],
    pins: 'Each tracker is paired with one PV string. The physical coils, switches and connection points in this view are a proposed arrangement.',
    test: 'Open Solar simulation and lower channel 1 to 250 W/m². Observe the change in its contribution to AC output.',
  },
  {
    id: 'transformer',
    title: 'Magnetic conversion',
    code: 'DC CONVERSION',
    description:
      'The catalog identifies a transformer topology. The transformer changes the voltage level through magnetic coupling between windings.',
    source: 'Catalog · p. 2 / proposed geometry',
    specs: [
      ['Published topology', 'Transformer'],
      ['Core and turns ratio', 'Unspecified'],
      ['Thermal design', 'Open'],
    ],
    pins: 'Winding pins, drive topology, isolation rating and switching frequency require original engineering.',
    test: 'Use the switching bench to investigate one assumed downstream stage. Its link voltage is an editable engineering assumption.',
  },
  {
    id: 'ac',
    title: 'AC output stage',
    code: 'GRID OUTPUT',
    description:
      'The product delivers single-phase AC. Its final switching circuit, grid synchronization and protection controls require a product-specific electrical design.',
    source: 'Catalog · p. 2',
    specs: [
      ['Nominal output', '220 / 230 / 240 V'],
      ['Nominal frequency', '50 / 60 Hz'],
      ['THDi', '<3%'],
    ],
    pins: 'The catalog gives an AC plug-and-play connection. The internal bridge, terminal map and gate-drive signals are unspecified.',
    test: 'Sweep the modulation on the isolated-load switching bench and compare RMS voltage with the ideal fundamental.',
  },
  {
    id: 'control',
    title: 'Measurement and control',
    code: 'ACQUISITION',
    description:
      'Board Factory’s independent ACQ4 board measures four conditioned analog voltages with an on-board ATtiny1614. It provides a concrete subsystem for prototyping and review.',
    source: 'Board Factory design · ACQ4 Rev A',
    specs: [
      ['Board outline', '62 × 38 mm'],
      ['Supply', '3.3 V'],
      ['Analog inputs', '4'],
      ['Programming', 'UPDI'],
    ],
    pins: 'J1 carries four conditioned signals and two grounds. J2 carries 3V3, GND, UPDI and UART TX. Use the acquisition view to inspect individual pads.',
    test: 'Review the BOM, signal filters and placement, then compare the serial readings with known low-voltage inputs on a physical prototype.',
  },
  {
    id: 'wifi',
    title: 'Wireless telemetry',
    code: 'WI-FI',
    description:
      'Wi-Fi provides a link between the inverter and its monitoring app. The catalog names the interface and leaves the radio module and protocol unspecified.',
    source: 'Catalog · pp. 1–2',
    specs: [
      ['Monitoring', 'Wi-Fi'],
      ['Display', 'LED + app'],
      ['Radio silicon', 'Unspecified'],
    ],
    pins: 'The antenna position, digital interface and module pinout require selection of a radio and enclosure testing.',
    test: 'Define the telemetry payload, antenna clearance and measurement interface before selecting a radio.',
  },
];
export const openItems = [
  'Power schematic, switch ratings and magnetics',
  'Isolation, surge protection and power sensing',
  'Grid synchronization, anti-islanding and control firmware',
  'Thermal, EMC, sealing and first-article qualification',
];
export function sampleProject(): Project {
  return {
    id: 'growatt-neo',
    title: 'NEO microinverter',
    kind: 'neo',
    source: 'Growatt NEO 1600–2500M-X2 (WiFi)',
    method: 'Reference catalog',
    blocks: structuredClone(sampleBlocks),
    specs: [],
    unknowns: [...openItems],
    warnings: [],
    config: normalizeConfig({}),
    circuit: normalizeCircuit(undefined),
    power: normalizePower(),
    mechanical: { ...defaultCase },
    daqParts: {},
    conceptParts: {},
    passiveParts: {},
    budget: { voltage: 5, loads: {} },
    seedBasis: '',
    notes: '',
    step: 0,
    completed: [],
  };
}
const object = (x: unknown): Record<string, unknown> =>
  x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {};
const text = (x: unknown, n = 300) => (typeof x === 'string' ? x.slice(0, n) : '');
const finite = (x: unknown, lo: number, hi: number, alt: number) =>
  typeof x === 'number' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : alt;
export function normalizeProject(raw: unknown): Project {
  const o = object(raw),
    p = sampleProject();
  if (
    !['neo', 'generic', 'solar'].includes(String(o.kind)) ||
    typeof o.title !== 'string' ||
    !Array.isArray(o.blocks) ||
    !o.blocks.length
  )
    throw Error('This file does not contain a supported Board Factory project.');
  const ids = new Set<string>();
  p.blocks = o.blocks.slice(0, 24).map((value, i) => {
    const b = object(value);
    let id = /^[A-Za-z0-9_-]{1,45}$/.test(String(b.id)) ? String(b.id) : 'block-' + i;
    if (ids.has(id)) id = 'custom-' + i;
    ids.add(id);
    const ref = sampleBlocks.find((item) => item.id === id);
    return {
      id,
      title: text(b.title, 100) || 'System block',
      code: text(b.code, 40) || id.toUpperCase(),
      description: text(b.description, 1000),
      source: text(b.source, 160) || 'Proposed architecture',
      specs: Array.isArray(b.specs)
        ? b.specs
            .slice(0, 16)
            .filter((x) => Array.isArray(x) && x.length === 2)
            .map((x) => [text(x[0], 100), text(x[1], 180)] as [string, string])
        : ref?.specs || [],
      pins: text(b.pins, 800) || 'Pin selection is an open design item.',
      test:
        text(b.test, 800) ||
        'Confirm the inputs, outputs and acceptance criteria against the catalog.',
    };
  });
  p.id = text(o.id, 90) || crypto.randomUUID();
  p.kind = o.kind as Project['kind'];
  p.title = text(o.title, 140);
  p.source = text(o.source, 180);
  p.notes = text(o.notes, 3200);
  p.seedBasis = text(o.seedBasis, 1700);
  p.method = text(o.method, 80);
  if (o.evidence) p.evidence = normalizeEvidence(o.evidence);
  if (o.tracker) p.tracker = normalizeTracker(o.tracker);
  if (o.study) p.study = normalizeStudy(object(o.study));
  if (typeof o.exampleId === 'string' && /^[a-z0-9-]{1,40}$/.test(o.exampleId))
    p.exampleId = o.exampleId;
  if (p.exampleId === 'tv-remote') {
    const profile = object(o.remote),
      commands = Array.isArray(profile.commands) ? profile.commands : [];
    p.remote = {
      address: Math.trunc(finite(profile.address, 0, 255, 0)),
      commands: [16, 17, 18].map((value, i) => Math.trunc(finite(commands[i], 0, 255, value))),
    };
  }
  p.config = normalizeConfig(object(o.config));
  p.mechanical = caseValues(object(o.mechanical));
  p.circuit = normalizeCircuit(o.circuit);
  p.power = normalizePower((o.power as Partial<Power>) || {});
  p.unknowns = Array.isArray(o.unknowns) ? o.unknowns.slice(0, 20).map((x) => text(x, 600)) : [];
  p.warnings = Array.isArray(o.warnings) ? o.warnings.slice(0, 12).map((x) => text(x, 400)) : [];
  p.specs = Array.isArray(o.specs)
    ? o.specs.slice(0, 100).map((x) => {
        const s = object(x);
        return {
          label: text(s.label, 150),
          value: text(s.value, 400),
          page: finite(s.page, 1, 80, 1),
          evidence: text(s.evidence, 1000),
        };
      })
    : [];
  const placements = (raw: unknown) =>
    Object.fromEntries(
      Object.entries(object(raw))
        .filter(([ref]) => /^[A-Z][A-Z0-9_]{0,15}$/.test(ref))
        .slice(0, 50)
        .map(([ref, v]) => {
          const a = object(v);
          return [
            ref,
            {
              x: finite(a.x, -1000, 1000, 0),
              y: finite(a.y, -1000, 1000, 0),
              rotation: ([0, 90, 180, 270].includes(Number(a.rotation))
                ? Number(a.rotation)
                : 0) as 0 | 90 | 180 | 270,
            },
          ];
        }),
    );
  p.daqParts = placements(o.daqParts);
  p.conceptParts = placements(o.conceptParts);
  p.passiveParts = placements(o.passiveParts);
  const b = object(o.budget),
    loads = object(b.loads);
  p.budget = {
    voltage: finite(b.voltage, 0.1, 1000, 5),
    loads: Object.fromEntries(p.blocks.map((x) => [x.id, finite(loads[x.id], 0, 1e6, 0)])),
  };
  p.step = Math.trunc(finite(o.step, 0, 5, 0));
  p.completed = Array.isArray(o.completed)
    ? [...new Set(o.completed.filter((x): x is number => Number.isInteger(x) && x >= 0 && x <= 5))]
    : [];
  return p;
}
export function sourceRows(p: Project): Spec[] {
  if (p.kind !== 'neo') return p.specs;
  const v = VARIANTS.find((x) => x.rating === p.config.variant)!;
  return [
    ['Nominal active / apparent power', v.rating + ' W / ' + v.rating + ' VA'],
    ['Recommended module STC power', v.panelMin + '–' + v.panelMax + '+ W'],
    ['Maximum DC voltage', '60 V'],
    ['Start / MPP operating window', '20 V / 16–55 V'],
    ['Independent trackers / strings per tracker', '4 / 1'],
    ['Input / short-circuit current per tracker', '18 A / 20 A'],
    ['Nominal single-phase AC voltage', '220 / 230 / 240 V'],
    ['Nominal AC current at 230 V', v.nominalAcCurrent[230] + ' A'],
    ['Grid frequency', '50 / 60 Hz'],
    ['Maximum efficiency / MPPT efficiency', '96.5% / 99.5%'],
    ['Enclosure dimensions (W × H × D)', '396 × 270 × 45 mm'],
    ['Mass / published ingress protection', '5.1 kg / IP67'],
    ['Operating temperature', '−40 to +65 °C'],
    ['Topology / cooling', 'Transformer / natural convection'],
    ['Monitoring / display', 'Wi-Fi / LED + app'],
  ].map(([label, value]) => ({
    label,
    value,
    page: 2,
    evidence: 'Growatt NEO series datasheet, page 2',
  }));
}
export const projectName = (p: Project) =>
  p.kind === 'neo' ? 'NEO ' + p.config.variant + 'M-X2' : p.title;
export function projectFile(p: Project) {
  return JSON.stringify({ format: 'board-factory-project', version: 2, project: p }, null, 2);
}
export function readProject(source: string): Project {
  const raw = object(JSON.parse(source));
  if (!hasDocumentKind(raw.format, 'project') || raw.version !== 2)
    throw Error('Choose a Board Factory version 2 project JSON.');
  return normalizeProject(raw.project);
}
export const steps = [
  [
    'Read the product envelope',
    'enclosure',
    'pv',
    'Choose a variant and read its DC, AC and thermal limits. Dimensions in the catalog describe the enclosure. The internal board geometry is an independent concept.',
    'Compare the selected rating with the AC nominal power row on page 2.',
  ],
  [
    'Trace the energy path',
    'exploded',
    'mppt',
    'Follow a solar string through its tracker, magnetic conversion and AC output. Select each section to inspect the function and the evidence behind it.',
    'Locate all four independent channels and vary one channel in Solar simulation.',
  ],
  [
    'Inspect the acquisition PCB',
    'controller',
    'U1',
    'Start with the BOM and assembly drawing. Match the pin-one mark on U1 to the footprint, locate its supply capacitor and identify the filtered ADC inputs.',
    'Check the J1 input and J2 programming pinout before assembling a first article.',
  ],
  [
    'Program and measure',
    'controller',
    'J2',
    'The microcontroller runs native C. Build the firmware using its Makefile or use the matching precompiled HEX when the selected profile provides one. Follow the UPDI and UART instructions in the bundle.',
    'On a verified low-voltage assembly, compare serial readings against a known conditioned input.',
  ],
  [
    'Check the mechanical fit',
    'mechanical',
    '',
    'Inspect the enclosure and standoffs, then print a fit sample. Confirm hole centers, connector access, wall thickness and printer-bed dimensions.',
    'Measure a physical fit coupon and record any dimensional correction.',
  ],
  [
    'Review the release package',
    'pcb',
    'ac',
    'Inspect copper, drills, solder-mask openings and assembly files before ordering. Close the remaining power-stage, isolation and grid tests separately.',
    'Save the project with your first-article observations and an explicit release decision.',
  ],
] as const;
export function lessons(
  p: Project,
): readonly (readonly [string, ViewMode, string, string, string])[] {
  return p.kind === 'neo'
    ? steps
    : p.exampleId === 'tv-remote'
      ? [
          [
            'Inspect the keypad',
            'circuit',
            'R1',
            'The keypad uses a 10 kΩ pull-up to 3.3 V and three normally-open keys. Each key has its own resistor to ground.',
            'Close one key in the circuit lab. Compare its ADC voltage with the expected pressed window.',
          ],
          [
            'Review the control core',
            'controller',
            'U1',
            'Inspect the ATtiny1614, its local bypass capacitor and its programming port. The ACQ4 input filter drives PA4 from J1.2.',
            'Check supply, grounds, pin one and the UPDI header on the controller and keypad assembly drawings.',
          ],
          [
            'Connect switches and emitter',
            'controller',
            'J2',
            'Use the exported remote assembly diagram and the keypad port mapping. Three external switches connect to the keypad. J2.4 drives the external emitter through 680 Ω.',
            'Confirm each unpowered connection and the TSAL6200 polarity before applying regulated 3.3 V.',
          ],
          [
            'Program and measure',
            'controller',
            'J2',
            'Configure address and command bytes in Simulation. Use the remote HEX or build the supplied C source. The terminal on J2.4 carries the infrared carrier in this profile.',
            'Measure one 38 kHz carrier burst and compare its leader, address and key bits against the exported pulse sequence.',
          ],
          [
            'Check mechanical fit',
            'mechanical',
            '',
            'Plan clearance for the switch bodies, the emitter line of sight, and the keypad daughterboard. The base locates both the ACQ4 and keypad PCBs.',
            'Print a fit coupon and verify access for programming and probing.',
          ],
          [
            'Release the prototype',
            'circuit',
            '',
            'Archive both boards, the correct firmware revision and the build observations. Test against the specific receiver and record optical range.',
            'Submit measured voltages, optical range and receiver acceptance with the board revision.',
          ],
        ]
      : [
          [
            'Read the requirements',
            'blocks',
            p.blocks[0].id,
            'Review extracted values together with their evidence and source page.',
            'Record one unresolved requirement.',
          ],
          [
            'Define each block',
            'blocks',
            p.blocks[0].id,
            'Select functions in the architecture and edit their design notes.',
            'Define an input, output and acceptance criterion for each block.',
          ],
          [
            'Simulate the circuit',
            'circuit',
            '',
            'Edit the R/C network and compare DC operating points and AC response.',
            'Compare the measured corner or divider ratio with the catalog target.',
          ],
          [
            'Inspect the layout',
            'circuit',
            '',
            'Place components on the routed signal board. Rejected edits report the placement or clearance constraint.',
            'Review both copper layers and source terminal polarity.',
          ],
          [
            'Fit the enclosure',
            'mechanical',
            '',
            'Adjust the prototype envelope and inspect the cavity and core tools. The standoff pattern follows the mounted PCB.',
            'Check the selected PCB mounting pattern before ordering tooling.',
          ],
          [
            'Export and review',
            'blocks',
            p.blocks[0].id,
            'Review the fabrication films and confirm the component sourcing, physical fit and first article.',
            'Archive the project JSON and release bundle together.',
          ],
        ];
}
export type EditProject = (patch: Partial<Project>) => void;
