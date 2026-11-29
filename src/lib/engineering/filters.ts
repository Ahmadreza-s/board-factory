import type { FilterChoice } from './types';

export interface FilterOption {
  value: number;
  label: string;
  mpn: string;
  rating: string;
  source: string;
}
function option(value: number, label: string, mpn: string, rating: string): FilterOption {
  return { value, label, mpn, rating, source: 'https://yageogroup.com/download/specsheet/' + mpn };
}
export const FILTER_RESISTORS = [
  option(1000, '1.0 kΩ', 'RC0805FR-071KL', '0805 · ±1% · 0.125 W at 70 °C'),
  option(2200, '2.2 kΩ', 'RC0805FR-072K2L', '0805 · ±1% · 0.125 W at 70 °C'),
  option(4700, '4.7 kΩ', 'RC0805FR-074K7L', '0805 · ±1% · 0.125 W at 70 °C'),
];
export const FILTER_CAPACITORS = [
  option(10, '10 nF', 'CC0805KRX7R9BB103', '0805 · X7R · ±10% · 50 V DC'),
  option(47, '47 nF', 'CC0805KRX7R9BB473', '0805 · X7R · ±10% · 50 V DC'),
  option(100, '100 nF', 'CC0805KRX7R9BB104', '0805 · X7R · ±10% · 50 V DC'),
];
export const DEFAULT_FILTERS: readonly FilterChoice[] = Array.from({ length: 4 }, () => ({
  rOhm: 1000,
  cNf: 10,
}));

export function filterReport(filters?: readonly FilterChoice[]) {
  const list = filters ?? DEFAULT_FILTERS;
  if (!Array.isArray(list) || list.length !== 4)
    throw new Error('Four physical input-filter selections are required.');
  return list.map((choice, i) => {
    const r = FILTER_RESISTORS.find((o) => o.value === choice?.rOhm);
    const c = FILTER_CAPACITORS.find((o) => o.value === choice?.cNf);
    if (!r || !c)
      throw new Error(
        'Channel ' + (i + 1) + ' needs a resistor and capacitor from the 0805 parts library.',
      );
    const tauUs = (r.value * c.value) / 1000;
    const cutoffHz = 1e6 / (2 * Math.PI * tauUs);
    return {
      channel: i + 1,
      rOhm: r.value,
      cNf: c.value,
      rMpn: r.mpn,
      cMpn: c.mpn,
      rLabel: r.label,
      cLabel: c.label,
      rRating: r.rating,
      cRating: c.rating,
      rSource: r.source,
      cSource: c.source,
      tauUs,
      cutoffHz,
      toleranceLowHz: cutoffHz / (1.01 * 1.1),
      toleranceHighHz: cutoffHz / (0.99 * 0.9),
      settledTo1PercentUs: Math.log(100) * tauUs,
    };
  });
}
export type FilterReport = ReturnType<typeof filterReport>;
export function filterSummary(filters?: readonly FilterChoice[]) {
  return filterReport(filters)
    .map(
      (f) =>
        'IN' +
        f.channel +
        ': ' +
        f.rLabel +
        ' × ' +
        f.cLabel +
        ', RC ' +
        f.tauUs.toFixed(2) +
        ' µs, f(-3 dB) ' +
        f.cutoffHz.toFixed(2) +
        ' Hz',
    )
    .join('\n');
}
