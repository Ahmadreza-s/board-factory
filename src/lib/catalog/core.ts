import { englishSpec, hasPersian } from './display-text';
import { isRecord } from './types';
import type {
  CatalogAnalysis,
  CatalogKind,
  CatalogPage,
  CatalogRecord,
  CatalogSpec,
} from './types';
import { classifyBlocks } from './model';

export const LIMIT = Object.freeze({
  fileBytes: 16 * 1024 * 1024,
  pages: 80,
  chars: 110000,
  requestBytes: 700000,
});
const clean = (x: unknown) =>
  // eslint-disable-next-line no-control-regex -- Remove non-printing catalog bytes while retaining whitespace.
  typeof x === 'string' ? x.replace(/[\x00-\x08\x0b\x0e-\x1f\x7f]/g, '').trim() : '';
const flat = (s: unknown) => clean(s).replace(/\s+/gu, ' ');
const letters = /\p{L}/u;
const digits = /[\d۰-۹٠-٩]/u;
const faNumber = (n: number) => n.toLocaleString('en-US');
export function validateCatalog(input: unknown): CatalogRecord {
  if (!isRecord(input)) throw new Error('Invalid catalog document.');
  if (!Array.isArray(input?.pages) || !input.pages.length || input.pages.length > LIMIT.pages)
    throw new Error('A catalog must contain between 1 and 80 pages.');
  let total = 0;
  const pages = input.pages.map((p, i) => {
    if (typeof p?.text !== 'string' || p.number !== i + 1)
      throw new Error('Invalid catalog page number or text.');
    total += p.text.length;
    if (total > LIMIT.chars)
      throw new Error(
        'The catalog exceeds 110,000 characters. Import the specification pages separately.',
      );
    return { number: i + 1, text: clean(p.text) };
  });
  const nLetters = pages.reduce((sum, p) => sum + (p.text.match(/\p{L}/gu) || []).length, 0);
  if (nLetters < 3)
    throw new Error(
      'No readable text was found. Use OCR on scanned pages, then paste the extracted text.',
    );
  return {
    name: flat(input.name).slice(0, 160) || 'Catalog',
    pages,
    warnings: Array.isArray(input.warnings)
      ? input.warnings
          .filter((x) => typeof x === 'string')
          .slice(0, 10)
          .map((s) => flat(s).slice(0, 250))
      : [],
  };
}
export function detectKind(pages: CatalogPage[]): CatalogKind {
  const text = pages
    .map((p) => p.text)
    .join(' ')
    .normalize('NFKC');
  const hasPV = /\b(?:mppt?|photovoltaic|solar|pv)\b|فتوولتائیک|خورشیدی/iu.test(text);
  const neo =
    /\bNEO\s*(?:1600|1800|2000|2250|2500)(?:\s*[-~–—]\s*(?:1600|1800|2000|2250|2500))?M\s*[-–]\s*X2\b/iu;
  if (neo.test(text) && hasPV) return 'neo';
  return hasPV ? 'solar' : 'generic';
}
const specLabels: [RegExp, string][] = [
  [/^max\.?\s*dc voltage/i, 'Maximum DC voltage'],
  [/^dc voltage/i, 'DC voltage'],
  [/^start voltage/i, 'Start voltage'],
  [/^nominal voltage/i, 'Nominal voltage'],
  [/^mpp voltage range/i, 'MPP voltage range'],
  [/^(?:no\.? of|number of) mpp trackers/i, 'MPP trackers'],
  [/^ac nominal power/i, 'Rated AC power by model'],
  [/^max\.? ac apparent power/i, 'Apparent AC power by model'],
  [/^nominal ac voltage/i, 'Nominal AC voltage'],
  [/^ac grid frequency/i, 'Grid frequency'],
  [/^max\.? output current/i, 'Maximum output current'],
  [/^max\.?\s*efficiency/i, 'Maximum efficiency'],
  [/^mppt efficiency/i, 'MPPT efficiency'],
  [/^dimensions?/i, 'Dimensions'],
  [/^weight/i, 'Weight'],
  [/^operating temperature/i, 'Operating temperature'],
  [/^power factor/i, 'Power factor'],
  [/^protection degree/i, 'Ingress protection'],
  [/^(?:supply voltage|input voltage|vcc)\b/i, 'Supply voltage'],
  [/^output voltage\b/i, 'Output voltage'],
  [/^resolution\b/i, 'Resolution'],
  [/^battery capacity\b/i, 'Battery capacity'],
  [/^(?:measuring|measurement) range\b/i, 'Measurement range'],
  [/^accuracy\b/i, 'Accuracy'],
  [/^current consumption\b/i, 'Current consumption'],
  [/^(?:sample|sampling) rate\b/i, 'Sampling rate'],
  [/^topology\b/i, 'Topology'],
  [/^monitoring\b/i, 'Monitoring'],
  [/^display\b/i, 'Display'],
  [/^cooling\b/i, 'Cooling'],
];
function extractRow(input: string, page: number): CatalogSpec | null {
  const row = flat(input).replace(/^[·•]\s*/u, '');
  if (row.length < 3 || row.length > 240 || !letters.test(row)) return null;
  const features: [RegExp, string][] = [
    [/^up to ([\d.]+\s*VA) output power$/i, 'Family maximum apparent power'],
    [/^max\.?\s*([\d.]+\s*A) string current$/i, 'Maximum string current'],
    [/^max\.? input current per ([\d.]+\s*A) MPP tracker$/i, 'Maximum input current per tracker'],
    [
      /^max\.? short-circuit current per MPP tracker ([\d.]+\s*A)$/i,
      'Maximum short-circuit current per tracker',
    ],
    [
      /^max\.? recommended PV power (.+?) \(for module STC\)$/i,
      'Recommended module power by model',
    ],
  ];
  const feature = features
    .map(([re, label]) => ({ label, value: row.match(re)?.[1] }))
    .find((x) => x.value);
  if (feature?.value) return { label: feature.label, value: feature.value, page, evidence: row };
  const match = specLabels.find(([re]) => re.test(row));
  if (match) {
    const unit = row
      .replace(match[0], '')
      .replace(/^\s*(?:\([^)]*\))?\s*[:：=|]?\s*/, '')
      .trim();
    if (
      unit &&
      (digits.test(unit) || /^(?:transformer|led\b|wifi|nature\b|natural\b|oled|lcd)/i.test(unit))
    )
      return { label: match[1], value: unit, page, evidence: row };
  }
  const csv = row.match(/^"?([^",]{2,64})"?,"?([^",]{1,100})"?$/u);
  if (csv && letters.test(csv[1]) && digits.test(csv[2]) && !digits.test(csv[1]))
    return { label: csv[1].trim(), value: csv[2].trim(), page, evidence: row };
  const keyed = row.match(/^([^:：=|]{2,48})\s*[:：=|]\s*(.{1,140})$/u);
  if (keyed && letters.test(keyed[1]) && !/https?|mailto/i.test(keyed[1]))
    return { label: keyed[1].trim(), value: keyed[2].trim(), page, evidence: row };
  const separated = row.match(/^([^\d۰-۹٠-٩]{2,70}?)\s+([<≤>=~+−–-]?\s*[\d۰-۹٠-٩].{0,100})$/u);
  if (
    separated &&
    /(?:[\d۰-۹٠-٩]\s*(?:m?V(?:AC|DC|A)?|m?A(?:h)?|k?W|[kMG]?Hz|°[CF]|%|mm|cm|kg|rpm|bit|ppm)\b|[٪%]|ولت|آمپر|وات|هرتز|درجه|سانتی|ثانیه|میلی)/iu.test(
      separated[2],
    )
  )
    return { label: separated[1], value: separated[2].trim(), page, evidence: row };
  const ip = row.match(/\bIP[0-6][0-9]\b/i);
  if (ip) return { label: 'Ingress protection', value: ip[0], page, evidence: row };
  if (/independent mpp trackers/i.test(row) && digits.test(row))
    return {
      label: 'Independent MPP trackers',
      value: row.match(/[\d۰-۹٠-٩]+/u)![0],
      page,
      evidence: row,
    };
  return null;
}
const commonUnknowns = [
  'The schematic, component selections and internal connections require independent verification.',
  'Board dimensions, connector positions and placement require a mechanical drawing.',
];
export function localAnalysis(record: unknown): CatalogAnalysis {
  const catalog = validateCatalog(record);
  const kind = detectKind(catalog.pages);
  const all: CatalogSpec[] = [];
  const seen = new Set();
  for (const p of catalog.pages) {
    // Text exported by design tools sometimes places the value midway down a
    // multiline row heading. Reassemble only clearly marked catalog rows.
    const normalized = p.text
      .replace(/(Max\.? input current per)\n([\d.]+\s*A)\n(MPP tracker)/gi, '$1 $2 $3')
      .replace(/(Max\.? short-circuit current)\n(per MPP tracker [\d.]+\s*A)/gi, '$1 $2')
      .replace(/(Max\.? recommended PV power)\n([^\n]+)\n(\(for module STC\))/gi, '$1 $2 $3');
    for (const line of normalized.split(/[\r\n؛;]+/u)) {
      const item = extractRow(line, p.number);
      if (!item) continue;
      const key = item.label + '|' + item.value;
      if (!seen.has(key)) {
        seen.add(key);
        all.push(item);
      }
    }
  }
  const specs = all.slice(0, 48).map(englishSpec);
  const blocks = classifyBlocks(catalog.pages);
  const method = blocks.length ? 'local-model' : 'local';
  if (!blocks.length)
    blocks.push({
      id: 'system',
      title: 'System boundary',
      description:
        'Add the intended function and principal inputs and outputs to identify architectural blocks.',
      source: 'proposal',
    });
  const fileTitle = catalog.name.replace(/\.(?:pdf|txt|md|csv)$/iu, '');
  const first = catalog.pages
    .flatMap((p) => p.text.split('\n'))
    .map(flat)
    .find((x) => letters.test(x) && x.length > 3 && x.length < 100);
  const inferredTitle =
    (first && !extractRow(first, 1) && !/^(?:datasheet|specifications?|مشخصات)\s*$/iu.test(first)
      ? first
      : fileTitle) || 'Catalog project';
  const title = hasPersian(inferredTitle)
    ? blocks[0]?.id === 'system'
      ? 'Catalog project'
      : blocks[0].title + ' project'
    : inferredTitle;
  const warnings = [...catalog.warnings];
  if (all.length > specs.length)
    warnings.push('Showing the first 48 extracted specification rows.');
  if (!specs.length)
    warnings.push(
      'No source-backed specifications were extracted. Include the relevant table as text.',
    );
  if (method === 'local')
    warnings.push('The local classifier found insufficient evidence to propose specific blocks.');
  return {
    title,
    kind,
    method,
    specs,
    blocks,
    warnings,
    unknowns:
      kind === 'neo'
        ? [
            ...commonUnknowns,
            'Control loops, magnetic parameters, thermal design and grid compliance testing require further engineering.',
          ]
        : commonUnknowns.slice(),
  };
}
// The server calls this even for schema-constrained model providers. A fact must
// quote the requested page and contain the literal value; other claims remain proposals.
function containsFullValue(evidence: string, value: string) {
  let index = evidence.indexOf(value);
  while (index !== -1) {
    const before = evidence[index - 1] || '',
      after = evidence[index + value.length] || '';
    const cutsNumber =
      digitOrSignBefore(value, before) ||
      (digits.test(value.at(-1) || '') && /[.٫\d۰-۹٠-٩]/u.test(after));
    if (!cutsNumber) return true;
    index = evidence.indexOf(value, index + 1);
  }
  return false;
}
function digitOrSignBefore(value: string, before: string) {
  return digits.test(value[0]) && /[.٫+−\d۰-۹٠-٩]/u.test(before);
}
export function validatedAI(result: unknown, record: unknown): CatalogAnalysis {
  const catalog = validateCatalog(record);
  if (
    !isRecord(result) ||
    !Array.isArray(result.specs) ||
    !Array.isArray(result.blocks) ||
    !Array.isArray(result.unknowns)
  )
    throw new Error('The model response does not match the expected structure.');
  const local = localAnalysis(catalog);
  const warnings = [...catalog.warnings];
  const specs = [];
  let rejected = 0;
  for (const raw of result.specs.slice(0, 48)) {
    const label = flat(raw?.label).slice(0, 80),
      value = flat(raw?.value),
      evidence = flat(raw?.evidence);
    const page = catalog.pages.find((p) => p.number === raw?.page);
    if (
      !label ||
      !value ||
      value.length > 180 ||
      evidence.length < 3 ||
      evidence.length > 420 ||
      !page ||
      !flat(page.text).includes(evidence) ||
      !containsFullValue(evidence, value)
    ) {
      rejected++;
      continue;
    }
    specs.push({ label, value, evidence, page: page.number });
  }
  if (rejected)
    warnings.push(
      faNumber(rejected) +
        ' claim(s) omitted because the cited page did not contain the exact evidence and value.',
    );
  const blocks = result.blocks
    .slice(0, 12)
    .filter(
      (x) =>
        isRecord(x) &&
        flat(x.title) &&
        flat(x.description) &&
        !hasPersian(flat(x.title) + flat(x.description)),
    )
    .map((x, i) => ({
      id: 'proposal-' + (i + 1),
      title: flat(x.title).slice(0, 90),
      description: flat(x.description).slice(0, 400),
      source: 'proposal' as const,
    }));
  if (!blocks.length && !specs.length)
    throw new Error('The model returned no verifiable specifications or usable block proposals.');
  return {
    title: (!hasPersian(flat(result.title)) && flat(result.title).slice(0, 120)) || local.title,
    kind: local.kind,
    method: 'ai',
    specs: specs.map(englishSpec),
    blocks: blocks.length ? blocks : local.blocks,
    warnings,
    unknowns: [
      ...new Set([
        ...result.unknowns
          .map(flat)
          .filter((x) => x && !hasPersian(x))
          .slice(0, 8)
          .map((s) => s.slice(0, 300)),
        ...commonUnknowns,
      ]),
    ],
  };
}
