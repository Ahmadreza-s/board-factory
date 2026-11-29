import type { CatalogSpec } from './types';

const nonLatinSource = /[\u0620-\u06FF]/u;
export function hasPersian(text: string): boolean {
  return nonLatinSource.test(text);
}
const labels: [RegExp, string][] = [
  [/فرکانس\s*(قطع|گوشه)|بسامد\s*قطع/, 'Cutoff frequency'],
  [/ولتاژ\s*ورودی/, 'Input voltage'],
  [/ولتاژ\s*خروجی/, 'Output voltage'],
  [/ولتاژ\s*تغذیه/, 'Supply voltage'],
  [/فرکانس|بسامد/, 'Frequency'],
  [/سرعت\s*موتور|دور\s*در\s*دقیقه/, 'Motor speed'],
  [/گشتاور/, 'Torque'],
  [/جریان\s*ورودی/, 'Input current'],
  [/جریان\s*خروجی/, 'Output current'],
  [/جریان\s*مصرفی/, 'Current consumption'],
  [/ظرفیت\s*باتری/, 'Battery capacity'],
  [/اندوکتانس|سلف/, 'Inductance'],
  [/خازن/, 'Capacitance'],
  [/مقاومت/, 'Resistance'],
  [/اندازه\s*گیری|بازه\s*حسگر/, 'Measurement range'],
  [/دما/, 'Temperature'],
  [/دقت/, 'Accuracy'],
  [/توان/, 'Power'],
  [/ابعاد/, 'Dimensions'],
  [/وزن/, 'Weight'],
  [/ولتاژ/, 'Voltage'],
  [/جریان/, 'Current'],
];
const units: [RegExp, string][] = [
  [/دور\s*در\s*دقیقه/g, 'rpm'],
  [/نیوتن\s*متر/g, 'N·m'],
  [/درجه\s*(?:سلسیوس|سانتی\s*گراد)/g, '°C'],
  [/میلی\s*آمپر\s*ساعت/g, 'mAh'],
  [/آمپر\s*ساعت/g, 'Ah'],
  [/میلی\s*آمپر/g, 'mA'],
  [/آمپر/g, 'A'],
  [/کیلو\s*وات/g, 'kW'],
  [/وات/g, 'W'],
  [/میلی\s*ولت/g, 'mV'],
  [/ولت/g, 'V'],
  [/مگا\s*هرتز/g, 'MHz'],
  [/کیلو\s*هرتز/g, 'kHz'],
  [/هرتز/g, 'Hz'],
  [/مگا\s*اهم/g, 'MΩ'],
  [/کیلو\s*اهم/g, 'kΩ'],
  [/اهم/g, 'Ω'],
  [/پیکو\s*فاراد/g, 'pF'],
  [/نانو\s*فاراد/g, 'nF'],
  [/میکرو\s*فاراد/g, 'µF'],
  [/فاراد/g, 'F'],
  [/میلی\s*متر/g, 'mm'],
  [/سانتی\s*متر/g, 'cm'],
  [/کیلو\s*گرم/g, 'kg'],
  [/ثانیه/g, 's'],
  [/درصد|٪/g, '%'],
  [/\s+تا\s+/g, ' to '],
  [/بله/g, 'yes'],
  [/خیر/g, 'no'],
];
function sourceText(text: string) {
  return text
    .normalize('NFKC')
    .replace(/[يك\u200c]/gu, (c) => (c === 'ي' ? 'ی' : c === 'ك' ? 'ک' : ' '))
    .replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 1776))
    .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 1632))
    .replace(/٫/g, '.')
    .replace(/٬/g, ',')
    .trim();
}
export function englishSpec(spec: CatalogSpec, index: number): CatalogSpec {
  if (!hasPersian(spec.label) && !hasPersian(spec.value)) return spec;
  const srcLabel = sourceText(spec.label),
    displayLabel = hasPersian(srcLabel)
      ? labels.find(([rx]) => rx.test(srcLabel))?.[1] || 'Specification ' + (index + 1)
      : srcLabel;
  const value = units.reduce((s, [rx, unit]) => s.replace(rx, unit), sourceText(spec.value));
  return {
    ...spec,
    label: displayLabel,
    value: hasPersian(value) ? 'See source evidence' : value,
    sourceLabel: spec.label,
    sourceValue: spec.value,
  };
}
