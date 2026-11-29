import { simulateCircuit, type Circuit } from '../labs/circuit-lab';
export const defaultStudy = {
  resistorPct: 1,
  reactivePct: 10,
  frequencyHz: 1000,
  efficiencyPct: 96.5,
  outputPct: 100,
  ambientC: 40,
  baseLimitC: 85,
  thermalKPerW: 0.45,
};
export type Study = typeof defaultStudy;
export function normalizeStudy(o: Partial<Study> = {}): Study {
  const bounds: Record<keyof Study, [number, number]> = {
    resistorPct: [0, 20],
    reactivePct: [0, 30],
    frequencyHz: [1, 1e7],
    efficiencyPct: [80, 99.9],
    outputPct: [1, 100],
    ambientC: [-40, 90],
    baseLimitC: [0, 160],
    thermalKPerW: [0.01, 10],
  };
  const out = { ...defaultStudy };
  for (const k of Object.keys(out) as (keyof Study)[]) {
    const v = o?.[k];
    if (typeof v === 'number' && Number.isFinite(v))
      out[k] = Math.max(bounds[k][0], Math.min(bounds[k][1], v));
  }
  return out;
}
export function thermalBudget(ratedW: number, settings: Partial<Study>) {
  const s = normalizeStudy(settings),
    outputW = (ratedW * s.outputPct) / 100,
    inputW = outputW / (s.efficiencyPct / 100),
    lossW = inputW - outputW;
  const baseC = s.ambientC + lossW * s.thermalKPerW;
  return {
    inputW,
    outputW,
    lossW,
    baseC,
    marginC: s.baseLimitC - baseC,
    requiredKPerW: (s.baseLimitC - s.ambientC) / lossW,
  };
}
export function toleranceStudy(c: Circuit, settings: Partial<Study>, count = 64) {
  const s = normalizeStudy(settings),
    rows: { index: number; dc: number; ac: number }[] = [];
  let state = 820034;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const solve = (parts: Circuit['parts']) => {
    const result = simulateCircuit({
      ...c,
      parts,
      startHz: s.frequencyHz,
      endHz: 2 * s.frequencyHz,
      perDecade: 1,
    });
    const dc = result.dc?.[c.output],
      ac = result.samples[0]?.mag;
    if (
      typeof dc !== 'number' ||
      typeof ac !== 'number' ||
      !Number.isFinite(dc) ||
      !Number.isFinite(ac)
    )
      throw Error(
        result.error || result.dcError || result.acError || 'A finite operating point is required.',
      );
    return { dc, ac };
  };
  const nominal = solve(c.parts);
  for (let i = 0; i < count; i++) {
    const parts = c.parts.map((p) => {
      const pct =
        p.type === 'R' ? s.resistorPct : p.type === 'C' || p.type === 'L' ? s.reactivePct : 0;
      return pct ? { ...p, value: p.value * (1 + (pct / 100) * (2 * random() - 1)) } : p;
    });
    rows.push({ index: i + 1, ...solve(parts) });
  }
  const interval = (k: 'dc' | 'ac') => {
    const values = rows.map((v) => v[k]).sort((a, b) => a - b);
    return {
      low: values[0],
      p05: values[Math.floor((count - 1) * 0.05)],
      p95: values[Math.ceil((count - 1) * 0.95)],
      high: values.at(-1)!,
    };
  };
  return {
    frequencyHz: s.frequencyHz,
    seed: 820034,
    rows,
    nominal,
    dc: interval('dc'),
    ac: interval('ac'),
  };
}
export function variationCSV(result: ReturnType<typeof toleranceStudy>) {
  return (
    'sample,dc_V,ac_magnitude_V,frequency_Hz\n' +
    result.rows.map((r) => [r.index, r.dc, r.ac, result.frequencyHz].join(',')).join('\n') +
    '\n'
  );
}
