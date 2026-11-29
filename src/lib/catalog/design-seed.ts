import type { CatalogAnalysis, CatalogRecord } from './types';
import type { Circuit, CircuitPart } from '../labs/circuit-lab';
type SeedRow = { page: number; text: string; fold: string };
type Reading = { v: number; row: SeedRow; quote: string };
export interface DesignSeed {
  circuit: Circuit;
  basis: string;
  page: number;
  evidence: string;
}
class AmbiguousValue extends Error {}
// Small analog synthesis templates for explicitly named functions. All physical
// values originate in a labeled scalar or a documented design choice.
import { normalizeCircuit } from '../labs/circuit-lab';

const ffmt = (x: number, n = 5) =>
  Number(x.toPrecision(n)).toLocaleString('en-US', { maximumSignificantDigits: n });
function fold(raw: string) {
  return String(raw)
    .normalize('NFKC')
    .replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 1776))
    .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 1632))
    .replace(/٫/g, '.')
    .replace(/٬/g, '')
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[\u200c\u200e\u200f]/g, ' ')
    .replace(/[µμ]/g, 'u')
    .replace(/\s+/g, ' ')
    .trim();
}
const filterTerm =
  /\b(?:low[ -]?pass(?: filter)?|LPF)\b|فیلتر\s*(?:پایین\s*گذر|پایین\s*گذرنده)|پالایه\s*پایین\s*گذر/iu;
const dividerTerm =
  /\b(?:voltage|resistive|resistor)\s+divider\b|تقسیم\s*(?:کننده(?:\s*ی)?\s*(?:ی\s*)?(?:ولتاژ|مقاومتی)|ولتاژ)|تقسیم\s*گر\s*ولتاژ/iu;
const incompatible =
  /\b(?:high[ -]?pass|band[ -]?pass|second[ -]?order|2nd[ -]?order|active filter|sallen.key|butterworth of order [2-9]|mains|inverter|transformerless)\b|فیلتر\s*فعال|مرتبه\s*(?:ی\s*)?(?:دوم|سوم|چهارم)|بالا\s*گذر|میان\s*گذر|برق\s*شهر|اینورتر/iu;
const labels = {
  r: '(?:\\b(?:resistor|resistance)(?:\\s+R1)?\\b|\\bR1?\\b|مقاومت(?:\\s*R1)?)',
  c: '(?:\\b(?:capacitor|capacitance)(?:\\s+C1)?\\b|\\bC1?\\b|خازن(?:\\s*C1)?|ظرفیت\\s*خازن)',
  rTop: '(?:\\b(?:R1|Rtop|Rupper)\\b|(?:upper|top)\\s+resistor|مقاومت\\s*(?:بالا(?:یی)?|اول))',
  rBottom:
    '(?:\\b(?:R2|Rbottom|Rlower|Rbot)\\b|(?:lower|bottom)\\s+resistor|مقاومت\\s*(?:پایین(?:ی)?|دوم))',
  fc: '(?:\\b(?:cut[ -]?off(?:\\s+frequency)?|corner frequency|fc)\\b|فرکانس\\s*(?:قطع|گوشه)|بسامد\\s*قطع)',
  vin: '(?:\\b(?:Vin|V_in|input(?:\\s+(?:signal|DC))?(?:\\s+voltage)?)\\b|ولتاژ\\s*(?:سیگنال\\s*)?ورودی|(?:ورودی|سیگنال)\\s*DC)',
  vout: '(?:\\b(?:Vout|V_out|output(?:\\s+(?:target|DC))?(?:\\s+voltage)?)\\b|ولتاژ\\s*خروجی|خروجی\\s*DC)',
};
const prefixes = '(?:(?:p|n|u|m|k|meg|g)?|(?:پیکو|نانو|میکرو|میلی|کیلو|مگا|گیگا)\\s*)';
const physical = {
  R: prefixes + '(?:Ω|ohms?|اهم)',
  C: prefixes + '(?:F|farads?|فاراد)',
  Hz: prefixes + '(?:Hz|hertz|هرتز)',
  V: '(?:(?:mV|V)(?:DC)?|(?:میلی\\s*)?ولت)',
};
const scales: Record<string, number> = {
  p: 1e-12,
  n: 1e-9,
  u: 1e-6,
  m: 1e-3,
  k: 1e3,
  meg: 1e6,
  g: 1e9,
  پیکو: 1e-12,
  نانو: 1e-9,
  میکرو: 1e-6,
  میلی: 1e-3,
  کیلو: 1e3,
  مگا: 1e6,
  گیگا: 1e9,
};
function unitScale(unit: string) {
  if (/^M(?:Ω|ohm|Hz|F)/.test(unit)) return 1e6;
  const head = unit.match(/^(پیکو|نانو|میکرو|میلی|کیلو|مگا|گیگا|meg|[pnumkg])/i)?.[0];
  return head ? (scales[head.toLowerCase()] ?? 1) : 1;
}
function extract(
  rows: SeedRow[],
  label: keyof typeof labels,
  dimension: keyof typeof physical,
): Reading | null {
  const re = new RegExp(
    labels[label] +
      '\\s*(?:(?:nominal|target|value|مورد\\s*نظر|نامی|هدف)\\s*)?[:=：]?\\s*([+]?\\d+(?:[.]\\d+)?(?:e[+-]?\\d+)?)\\s*(' +
      physical[dimension] +
      ')(?![\\p{L}])',
    'giu',
  );
  const results = [];
  for (const row of rows) {
    const line = row.fold;
    for (const hit of line.matchAll(re)) {
      const after = line.slice(hit.index + hit[0].length);
      // A range or alternative next to a scalar cannot serve as a nominal value.
      if (/^\s*(?:[-–—~]|\/|to\b|تا(?=\s|\d))\s*[+\d]/iu.test(after)) throw new AmbiguousValue();
      const v = Number(hit[1]) * unitScale(hit[2]);
      if (!Number.isFinite(v) || v <= 0) throw new AmbiguousValue();
      if (results.length && Math.abs(results[0].v - v) > Math.max(v, results[0].v) * 1e-9)
        throw new AmbiguousValue();
      results.push({ v, row, quote: hit[0] });
    }
  }
  return results[0] || null;
}
export const E24 = [
  1, 1.1, 1.2, 1.3, 1.5, 1.6, 1.8, 2, 2.2, 2.4, 2.7, 3, 3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8,
  7.5, 8.2, 9.1, 10,
];
function standard(v: number) {
  const decade = 10 ** Math.floor(Math.log10(v));
  return Number(
    (
      E24.reduce(
        (best, x) =>
          Math.abs(Math.log((x * decade) / v)) < Math.abs(Math.log((best * decade) / v)) ? x : best,
        1,
      ) * decade
    ).toPrecision(8),
  );
}
function sweep(frequency: number) {
  const start = Math.max(1e-6, Math.min(1e8, 10 ** (Math.floor(Math.log10(frequency)) - 2)));
  return { startHz: start, endHz: Math.min(1e10, start * 1e5), perDecade: 24 };
}
const rPart = (id: string, p: string, n: string, value: number): CircuitPart => ({
  id,
  type: 'R',
  p,
  n,
  value,
});
function source(dc: number): CircuitPart & { ac: number } {
  return {
    id: 'V1',
    type: 'V',
    p: 'in',
    n: '0',
    value: dc,
    ac: Math.max(0, Math.min(1, 12 - dc)),
    phase: 0,
  };
}
function result(
  parts: CircuitPart[],
  range: ReturnType<typeof sweep>,
  basis: string,
  record: SeedRow,
): DesignSeed {
  return {
    circuit: normalizeCircuit({ parts, output: 'out', ...range }),
    basis,
    page: record.page,
    evidence: record.text.slice(0, 300),
  };
}
function engineeringRange(resistors: number[], cap?: number) {
  return resistors.every((r) => r >= 1 && r <= 1e7) && (!cap || (cap >= 1e-12 && cap <= 1e-6));
}
function derive(
  catalogRecord: Pick<CatalogRecord, 'pages'>,
  analysis: Partial<CatalogAnalysis> = {},
) {
  if (
    !Array.isArray(catalogRecord?.pages) ||
    catalogRecord.pages.length > 80 ||
    analysis?.kind === 'neo' ||
    analysis?.kind === 'solar'
  )
    return null;
  const rows: SeedRow[] = [];
  let size = 0;
  for (const page of catalogRecord.pages) {
    if (typeof page?.text !== 'string' || !Number.isInteger(page.number)) return null;
    size += page.text.length;
    if (size > 110000) return null;
    for (const text of page.text.split(/[\n;؛]/u))
      if (text.trim()) rows.push({ text: text.trim(), fold: fold(text), page: page.number });
  }
  const text = rows.map((row) => row.fold).join('\n');
  if (incompatible.test(text)) return null;
  const lowpass = rows.find((row) => filterTerm.test(row.fold)),
    divider = rows.find((row) => dividerTerm.test(row.fold));
  if ((!lowpass && !divider) || (lowpass && divider)) return null;
  const vin = extract(rows, 'vin', 'V');
  if (vin && vin.v > 12) return null;
  if (lowpass) {
    const r = extract(rows, 'r', 'R'),
      c = extract(rows, 'c', 'C'),
      fc = extract(rows, 'fc', 'Hz');
    if (!(r && c) && !fc) return null;
    // An input label with an unsupported value must not be replaced by the bench source.
    if (!vin && /(?:\b(?:vin|input voltage)\b|ولتاژ\s*ورودی)\s*[:=]?\s*[-+≥≤~]?\s*\d/iu.test(text))
      return null;
    for (const [label, value] of [
      ['r', r],
      ['c', c],
      ['fc', fc],
    ]) {
      const annotated = new RegExp(
        labels[label as keyof typeof labels] + '\\s*[:=]\\s*[-+<>~\\d]',
        'iu',
      );
      if (!value && annotated.test(text)) return null;
    }
    const resistance = r?.v || (c ? standard(1 / (2 * Math.PI * fc!.v * c.v)) : 10000);
    const capacitance = c?.v || standard(1 / (2 * Math.PI * fc!.v * resistance));
    if (!engineeringRange([resistance], capacitance)) return null;
    const actual = 1 / (2 * Math.PI * resistance * capacitance);
    const dc = vin?.v || 3.3,
      v = source(dc);
    if ((dc + v.ac) ** 2 / resistance > 0.125) return null;
    const cited = [r && 'resistance', c && 'capacitance', fc && 'cutoff frequency']
      .filter(Boolean)
      .join(', ');
    const basis = [
      'Proposed first-order RC low-pass filter. Catalog evidence supplies ' + cited + '.',
      !r && !c ? 'The selected reference resistor is 10 kΩ.' : '',
      !r || !c
        ? 'The ' +
          (!r && c ? 'resistor' : 'capacitor') +
          ' was calculated from fc = 1/(2πRC) and rounded to the nearest E24 value.'
        : 'Both component values come directly from the catalog.',
      'Nominal ' +
        ffmt(resistance) +
        ' Ω and ' +
        ffmt(capacitance * 1e9) +
        ' nF give a cutoff of ' +
        ffmt(actual) +
        ' Hz.' +
        (fc ? ' The catalog target is ' + ffmt(fc.v) + ' Hz.' : ''),
      vin ? 'The DC test voltage comes from the catalog.' : 'The assumed DC test voltage is 3.3 V.',
      'The AC excitation is ' + ffmt(v.ac) + ' V. The output load is assumed to draw zero current.',
    ]
      .filter(Boolean)
      .join(' ');
    return result(
      [
        v,
        rPart('R1', 'in', 'out', resistance),
        { id: 'C1', type: 'C', p: 'out', n: '0', value: capacitance },
      ],
      sweep(actual),
      basis,
      (fc || r || c)!.row,
    );
  }
  const out = extract(rows, 'vout', 'V'),
    top = extract(rows, 'rTop', 'R'),
    bottom = extract(rows, 'rBottom', 'R');
  if (!vin || !out || out.v >= vin.v) return null;
  const ratio = vin.v / out.v - 1;
  const r2 = bottom?.v || (top ? standard(top.v / ratio) : 10000);
  const r1 = top?.v || standard(r2 * ratio);
  if (!engineeringRange([r1, r2])) return null;
  const v = source(vin.v),
    envelope = vin.v + v.ac;
  if (envelope ** 2 / Math.min(r1, r2) > 0.125) return null;
  const predicted = (vin.v * r2) / (r1 + r2);
  const basis = [
    'Proposed unloaded divider for the specified ' +
      ffmt(vin.v) +
      ' V input and ' +
      ffmt(out.v) +
      ' V output target.',
    top && bottom
      ? 'Both resistor values come from the catalog.'
      : !top && !bottom
        ? 'A 10 kΩ lower resistor was selected. The upper resistor was calculated from R1 = R2 × (Vin/Vout − 1) and rounded to E24.'
        : 'The specified resistor was retained. Its counterpart was calculated from the divider ratio and rounded to E24.',
    'An upper resistance of ' +
      ffmt(r1) +
      ' Ω and a lower resistance of ' +
      ffmt(r2) +
      ' Ω give a nominal unloaded output of ' +
      ffmt(predicted) +
      ' V.',
    'The AC excitation is ' + ffmt(v.ac) + ' V.',
  ].join(' ');
  return result(
    [v, rPart('R1', 'in', 'out', r1), rPart('R2', 'out', '0', r2)],
    { startHz: 10, endHz: 100000, perDecade: 20 },
    basis,
    out.row,
  );
}

export function designSeed(
  catalog: Pick<CatalogRecord, 'pages'>,
  analysis: Partial<CatalogAnalysis> = {},
): DesignSeed | null {
  try {
    return derive(catalog, analysis);
  } catch (error) {
    if (error instanceof AmbiguousValue) return null;
    throw error;
  }
}
