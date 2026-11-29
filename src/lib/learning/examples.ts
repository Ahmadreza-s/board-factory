import { localAnalysis } from '../catalog/core';
import { designSeed, type DesignSeed } from '../catalog/design-seed';
import type { CatalogRecord, CatalogBlock } from '../catalog/types';
import { normalizeCircuit, type Circuit, type CircuitPart } from '../labs/circuit-lab';

export interface ExampleCatalog {
  id: string;
  title: string;
  category: string;
  description: string;
  text: string;
}
export const EXAMPLE_CATALOGS: ExampleCatalog[] = [
  {
    id: 'tv-remote',
    title: 'Three-key infrared TV remote',
    category: 'Controls & firmware',
    description:
      'One ADC input distinguishes three physical switches. A separate microcontroller and infrared emitter transmit the selected command.',
    text: `Three-key infrared TV remote
Engineering brief: independent low-voltage prototype
Supply voltage: 3.3 V
Analog input: PA4 via J1 pin 2
ADC resolution: 10 bits
ADC reference: supply voltage
R1 keypad pull-up: 10 kΩ
Power key series resistance: 1.0 kΩ
Volume up key series resistance: 4.7 kΩ
Volume down key series resistance: 15 kΩ
Switch interface: three independent normally open contacts to ground
Emitter control: PB2 via J2 pin 4
Infrared emitter: TSAL6200, 940 nm peak
Emitter series resistance: 680 Ω
Carrier frequency: 38 kHz nominal
Receiver protocol: configure address and command bytes for the intended receiver
User controls: Power, Volume up, Volume down
Controller: external ATtiny1614 ACQ4 board`,
  },
  {
    id: 'sensor-filter',
    title: '1 kHz sensor input filter',
    category: 'Signal conditioning',
    description:
      'Synthesize an E24 capacitor for a stated cutoff, solve the loaded response and export the routed passive board.',
    text: `Sensor input low-pass filter
Topology: first-order passive RC
Cutoff frequency: 1 kHz
Resistor R1: 10 kΩ
Input voltage: 3.3 V
Output load: high-impedance instrumentation input
Acceptance: identify the achieved nominal cutoff and measure the assembled filter at the same output node`,
  },
  {
    id: 'reference-divider',
    title: '2.5 V analog reference divider',
    category: 'Measurement',
    description:
      'Convert a 5 V input into a 2.5 V unloaded measurement reference with two resistors.',
    text: `Reference monitor voltage divider
Input voltage: 5 V
Output voltage: 2.5 V
Lower resistor R2: 10 kΩ
Output load: high-impedance voltmeter
Acceptance: compare the unloaded nominal midpoint with the measured DC voltage`,
  },
  {
    id: 'dial-filter',
    title: 'Potentiometer noise filter',
    category: 'Human interface',
    description:
      'Simulate directly specified components for a slow-changing analog input and compare its measured cutoff across boards.',
    text: `Rotary input low-pass filter
Function: first-order RC smoothing for a high-impedance ADC input
Input voltage: 3 V
Resistor R1: 4.7 kΩ
Capacitor C1: 100 nF
Calibration: record cutoff with the same source resistance and ADC fixture for each board`,
  },
];
export type RemoteKeyId = 'power' | 'volume-up' | 'volume-down';
export const remoteKeys = [
  {
    id: 'power',
    label: 'Power',
    resistor: 'R2',
    ohms: 1000,
    port: 'S1',
    net: 'key_power',
    command: 0x10,
    adc: 93,
  },
  {
    id: 'volume-up',
    label: 'Volume up',
    resistor: 'R3',
    ohms: 4700,
    port: 'S2',
    net: 'key_volup',
    command: 0x11,
    adc: 327,
  },
  {
    id: 'volume-down',
    label: 'Volume down',
    resistor: 'R4',
    ohms: 15000,
    port: 'S3',
    net: 'key_voldn',
    command: 0x12,
    adc: 614,
  },
] as const;
export const remoteProfile = {
  id: 'tv-remote',
  supplyV: 3.3,
  pullupOhm: 10000,
  adcBits: 10,
  idleAdc: 1023,
  adcNode: 'adc_key',
  supplyNode: 'supply3v3',
  analogInput: 'PA4 / J1-2',
  irOutput: 'PB2 / J2-4',
  emitter: 'TSAL6200',
  emitterResistorOhm: 680,
  carrierHz: 38000,
  address: 0x00,
  keys: remoteKeys,
  codeScope: 'Illustrative bench address and commands. Verify codes for the target receiver.',
  source: 'https://www.vishay.com/docs/81010/tsal6200.pdf',
} as const;
export function remoteCircuitForKey(pressed: RemoteKeyId | null = null): Circuit {
  const parts: CircuitPart[] = [
    { id: 'V1', type: 'V', p: 'supply3v3', n: '0', value: 3.3, ac: 0, phase: 0 },
    { id: 'R1', type: 'R', p: 'supply3v3', n: 'adc_key', value: 10000 },
  ];
  for (const k of remoteKeys)
    parts.push(
      { id: k.resistor, type: 'R', p: 'adc_key', n: k.net, value: k.ohms },
      { id: k.port, type: 'S', p: k.net, n: '0', value: Number(k.id === pressed) },
    );
  return normalizeCircuit({ parts, output: 'adc_key', startHz: 10, endHz: 10000, perDecade: 10 });
}
export function exampleCatalog(id: string): CatalogRecord {
  const example = EXAMPLE_CATALOGS.find((e) => e.id === id);
  if (!example) throw Error('Unknown example catalog.');
  return { name: example.title + '.txt', pages: [{ number: 1, text: example.text }], warnings: [] };
}
export function createExampleAnalysis(id: string) {
  const catalog = exampleCatalog(id),
    analysis = localAnalysis(catalog);
  const example = EXAMPLE_CATALOGS.find((e) => e.id === id)!;
  analysis.title = example.title;
  let seed: DesignSeed | null = designSeed(catalog, analysis);
  if (id === 'tv-remote') {
    const blocks: CatalogBlock[] = [
      {
        id: 'keypad',
        title: 'Three-key resistor keypad',
        description:
          'One pull-up and three switched resistors encode single button presses as distinct ADC voltages.',
        source: 'proposal',
        page: 1,
        evidence: 'R1 keypad pull-up: 10 kΩ',
      },
      {
        id: 'control',
        title: 'Key decoder and command timing',
        description:
          'The ACQ4 reads PA4 and selects the configured command for the intended receiver.',
        source: 'proposal',
        page: 1,
        evidence: 'Controller: external ATtiny1614 ACQ4 board',
      },
      {
        id: 'infrared',
        title: 'Infrared output',
        description:
          'A separate 3.3 V PB2 emitter harness uses a 680 Ω series resistor and a TSAL6200. Characterize the receiving margin on the bench.',
        source: 'proposal',
        page: 1,
        evidence: 'Emitter series resistance: 680 Ω',
      },
    ];
    analysis.blocks = blocks;
    analysis.unknowns = [
      'Capture ADC distributions across key tolerances and repeated presses.',
      'Confirm receiver address, commands, optical alignment and usable distance on the intended television.',
    ];
    seed = {
      circuit: remoteCircuitForKey(),
      page: 1,
      evidence: 'R1 keypad pull-up: 10 kΩ',
      basis:
        'The 3.3 V keypad uses R1 as a 10 kΩ ADC pull-up. S1, S2 and S3 connect 1.0 kΩ, 4.7 kΩ and 15 kΩ branches to ground. With one key closed, the nominal 10-bit ADC codes are 93, 327 and 614. Idle is 1023. External switch ports connect the three physical contacts. The emitter and MCU belong to the separate ACQ4 assembly.',
    };
  }
  return { catalog, analysis, seed };
}
