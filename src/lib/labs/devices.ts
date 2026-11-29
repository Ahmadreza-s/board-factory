export const deviceTypes = ['R', 'C', 'L', 'D', 'E', 'Q', 'M', 'S', 'J', 'V'] as const;
export type DeviceType = (typeof deviceTypes)[number];
export const deviceNames: Record<DeviceType, string> = {
  R: 'Resistor',
  C: 'Capacitor',
  L: 'Inductor',
  D: 'Signal diode',
  E: 'Red LED',
  M: 'N-channel MOSFET',
  Q: 'NPN transistor',
  S: 'Switch',
  J: 'Connector',
  V: 'Voltage source',
};
export const units: Record<DeviceType, string> = {
  R: 'Ω',
  C: 'F',
  L: 'H',
  D: '',
  E: '',
  M: 'V',
  Q: 'β',
  S: '',
  J: '',
  V: 'V',
};
export const defaults: Record<DeviceType, number> = {
  R: 1000,
  C: 100e-9,
  L: 10e-6,
  D: 1,
  E: 1,
  M: 1.7,
  Q: 100,
  S: 0,
  J: 1,
  V: 3.3,
};
export const VT = 0.025864925786; // kT/q at ngspice TNOM 27 °C
export const diodeModel = { D: { is: 4e-9, n: 1.9 }, E: { is: 1e-18, n: 2 } };
export const transistorIs = 1e-14;
export const deviceLibrary: Array<{
  type: DeviceType;
  label: string;
  family: string;
  value: number;
  model: string;
}> = [
  {
    type: 'R',
    label: 'Chip resistor',
    family: 'Passives',
    value: 1000,
    model: '1206 · linear resistance',
  },
  {
    type: 'C',
    label: 'Ceramic capacitor',
    family: 'Passives',
    value: 100e-9,
    model: '0805 · ideal capacitance',
  },
  {
    type: 'L',
    label: 'Chip inductor',
    family: 'Passives',
    value: 10e-6,
    model: '1210 · ideal inductance',
  },
  {
    type: 'D',
    label: 'Signal diode',
    family: 'Semiconductors',
    value: 1,
    model: '1N4148W · SOD-123',
  },
  {
    type: 'E',
    label: 'Red indicator LED',
    family: 'Semiconductors',
    value: 1,
    model: 'APT2012SURCK · 0805',
  },
  {
    type: 'M',
    label: 'N-channel MOSFET',
    family: 'Semiconductors',
    value: 1.7,
    model: '2N7002 · SOT-23',
  },
  {
    type: 'Q',
    label: 'NPN transistor',
    family: 'Semiconductors',
    value: 100,
    model: 'MMBT3904LT1G · SOT-23',
  },
  {
    type: 'S',
    label: 'Contact switch',
    family: 'Interfaces',
    value: 0,
    model: 'External SPST · two-pin header',
  },
  {
    type: 'J',
    label: 'Two-pin port',
    family: 'Interfaces',
    value: 1,
    model: '2.54 mm · open test connector',
  },
  {
    type: 'V',
    label: 'Voltage supply',
    family: 'Interfaces',
    value: 3.3,
    model: 'DC + AC · two-pin input header',
  },
];
