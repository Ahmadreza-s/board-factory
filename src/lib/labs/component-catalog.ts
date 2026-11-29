import type { DeviceType } from './devices';
export interface SourcedDevice {
  type: DeviceType;
  value: number;
  mpn: string;
  maker: string;
  label: string;
  rating: string;
  datasheet: string;
}
const e24 = [
  10, 11, 12, 13, 15, 16, 18, 20, 22, 24, 27, 30, 33, 36, 39, 43, 47, 51, 56, 62, 68, 75, 82, 91,
];
function resistor(value: number): SourcedDevice {
  const k = value / 1000,
    int = Math.floor(k).toString();
  const code =
    k < 1
      ? value + 'R'
      : k.toFixed(Math.max(0, 3 - int.length)).replace('.', 'K') + (int.length === 3 ? 'K' : '');
  return {
    type: 'R',
    value,
    mpn: 'CRCW1206' + code + 'FKEA',
    maker: 'Vishay',
    label: (k < 1 ? value + ' Ω' : k + ' kΩ') + ' resistor',
    rating: '1206 · ±1% · 0.25 W at 70 °C',
    datasheet: 'https://www.vishay.com/docs/20035/dcrcwe3.pdf',
  };
}
function capacitor(nf: number, code: string): SourcedDevice {
  return {
    type: 'C',
    value: nf / 1e9,
    mpn: 'GRM21BR71H' + code + 'KA01L',
    label: nf + ' nF capacitor',
    maker: 'Murata',
    rating: '0805 X7R · ±10% · 50 V',
    datasheet:
      'https://pim.murata.com/asset/pim4/ceramicCapacitorSMD/GRM21BR71H' +
      code +
      'KA01-01-EN_PDF_CERAMICCAPACITORSMD',
  };
}
export const sourceCatalog: SourcedDevice[] = [
  ...[10, 100, 1000, 10000].flatMap((scale) => e24.map((b) => resistor(b * scale))),
  capacitor(47, '473'),
  capacitor(100, '104'),
  {
    type: 'M',
    value: 1.7,
    mpn: '2N7002,215',
    maker: 'Nexperia',
    label: 'N-channel MOSFET',
    rating: 'SOT-23 · 60 V VDS · 300 mA device rating',
    datasheet: 'https://assets.nexperia.com/documents/data-sheet/2N7002.pdf',
  },
  {
    type: 'Q',
    value: 100,
    mpn: 'MMBT3904LT1G',
    maker: 'onsemi',
    label: 'NPN transistor',
    rating: 'SOT-23 · 40 V VCEO · 200 mA device rating',
    datasheet: 'https://www.onsemi.com/pdf/datasheet/mmbt3904lt1-d.pdf',
  },
  {
    type: 'D',
    value: 1,
    mpn: '1N4148W-7-F',
    maker: 'Diodes Incorporated',
    label: 'Fast silicon signal diode',
    rating: 'SOD-123 · 100 V repetitive reverse · 4 ns max recovery',
    datasheet: 'https://www.diodes.com/datasheet/download/1N4148W.pdf',
  },
  {
    type: 'E',
    value: 1,
    mpn: 'APT2012SURCK',
    maker: 'Kingbright',
    label: 'Red indicator LED',
    rating: '0805 · 630 nm dominant · 1.95 V typical at 20 mA',
    datasheet: 'https://www.kingbrightusa.com/images/catalog/SPEC/APT2012SURCK.pdf',
  },
];
export function sourceFor(type: string, value: number): SourcedDevice | undefined {
  return sourceCatalog.find(
    (d) =>
      d.type === type &&
      (['D', 'E', 'Q', 'M'].includes(type) || Math.abs(d.value - value) <= d.value * 1e-10),
  );
}
