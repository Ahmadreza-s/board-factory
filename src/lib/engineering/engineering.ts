import type {
  ControllerBoard,
  FileMap,
  FilterChoice,
  ModelConfig,
  Pad,
  Part,
  PlacementOverrides,
  Point,
  Side,
} from './types';
import { assemblyDrawing, ipcNetlist } from './manufacturing';
import { filterReport, filterSummary } from './filters';
export * from './filters';
import { cadId, footprintLibrary, schematicSource } from './schematic';
import { applyPlacement, checkControllerLayout } from './placement';
export { checkControllerLayout };
export type * from './types';
// Inputs and limits transcribed from page 2 of the supplied Growatt NEO datasheet.
// panelMax is the printed "W+" figure; the plus is not a hard power limit.
export const VARIANTS = [
  [1600, 320, 530, 7.27, 6.96, 6.67],
  [1800, 360, 600, 8.18, 7.83, 7.5],
  [2000, 400, 670, 9.09, 8.7, 8.33],
  [2250, 450, 700, 10.23, 9.78, 9.38],
  [2500, 500, 700, 11.36, 10.87, 10.42],
].map(([rating, panelMin, panelMax, i220, i230, i240]) => ({
  rating,
  panelMin,
  panelMax,
  maxAcCurrent: i220,
  nominalAcCurrent: { 220: i220, 230: i230, 240: i240 },
  name: 'NEO ' + rating + 'M-X2',
}));

export const DEFAULT_CONFIG = Object.freeze({
  variant: 2500,
  panelW: 600,
  voltage: 40,
  irradiance: Object.freeze([1000, 1000, 1000, 1000]),
  acVoltage: 230,
});

export const NEO_SPECS = Object.freeze({
  trackers: 4,
  stringsPerTracker: 1,
  startV: 20,
  mppMinV: 16,
  mppMaxV: 55,
  maxDcV: 60,
  maxDcA: 18,
  shortCircuitA: 20,
  maxEfficiency: 0.965,
  mpptEfficiency: 0.995,
  widthMm: 396,
  heightMm: 270,
  depthMm: 45,
  massKg: 5.1,
  ingress: 'IP67',
  topology: 'Transformer',
  monitoring: 'WiFi',
  outputPhase: 1,
  nominalAcV: [220, 230, 240],
  acRangeV: [180, 275],
  acFrequenciesHz: [50, 60],
  powerFactor: '>0.99',
  thdi: '<3%',
});

export const MODEL_NOTES = [
  'Four equal-rated modules feed four independent channels. Available channel power equals module STC power times the channel irradiance divided by 1,000 W/m².',
  'Each point starts from the off state. Start voltage is 20 V and the MPP range is 16–55 V. The model reports zero output outside its supported starting and tracking range. Startup hysteresis and protection transients require a device model.',
  'Each channel is capped at 18 A times the selected DC voltage. AC power is limited by the model rating and 96.5% of total accepted DC power. The published peak conversion efficiency is an optimistic operating assumption.',
  'AC current assumes unity power factor and the selected nominal line voltage. Panel I–V curves, shading dynamics, thermal effects, switching ripple and grid-control dynamics are outside this steady-state envelope.',
];

function bounded(value: unknown, low: number, high: number, fallback: number) {
  if (value === null || value === '' || !Number.isFinite(Number(value))) return fallback;
  return Math.min(high, Math.max(low, Number(value)));
}

export function normalizeConfig(input: Partial<ModelConfig> = {}) {
  const c = input || {};
  const variant =
    VARIANTS.find((v) => v.rating === Number(c.variant))?.rating ?? DEFAULT_CONFIG.variant;
  return {
    variant,
    panelW: bounded(c.panelW, 0, 2000, DEFAULT_CONFIG.panelW),
    voltage: bounded(c.voltage, 0, 1000, DEFAULT_CONFIG.voltage),
    acVoltage: NEO_SPECS.nominalAcV.includes(Number(c.acVoltage))
      ? Number(c.acVoltage)
      : DEFAULT_CONFIG.acVoltage,
    filters: filterReport(c.filters).map(({ rOhm, cNf }) => ({ rOhm, cNf })),
    referenceMv: Math.round(bounded(c.referenceMv, 3000, 3600, 3300)),
    samplePeriodMs: Math.round(bounded(c.samplePeriodMs, 10, 5000, 250)),
    irradiance: Array.from({ length: 4 }, (_, i) => bounded(c.irradiance?.[i], 0, 1200, 1000)),
  };
}

export function simulate(input: Partial<ModelConfig> = {}) {
  const c = normalizeConfig(input);
  let voltageStatus = '';
  if (c.voltage > NEO_SPECS.maxDcV) voltageStatus = 'overvoltage';
  else if (c.voltage < NEO_SPECS.startV) voltageStatus = 'standby';
  else if (c.voltage > NEO_SPECS.mppMaxV) voltageStatus = 'outside-mpp';
  const channels = c.irradiance.map((irradiance) => {
    const availableW = (c.panelW * irradiance) / 1000;
    const dcW = voltageStatus ? 0 : Math.min(availableW, c.voltage * NEO_SPECS.maxDcA);
    const status =
      voltageStatus ||
      (availableW === 0 ? 'dark' : dcW < availableW ? 'current-limit' : 'tracking');
    return { irradiance, availableW, dcW, dcA: c.voltage > 0 ? dcW / c.voltage : 0, status };
  });
  const dcW = channels.reduce((total, channel) => total + channel.dcW, 0);
  const availableW = channels.reduce((total, channel) => total + channel.availableW, 0);
  const convertedW = dcW * NEO_SPECS.maxEfficiency;
  const acW = Math.min(c.variant, convertedW);
  const clippingW = convertedW - acW;
  const currentLimitedW = voltageStatus ? 0 : availableW - dcW;
  const status =
    voltageStatus ||
    (dcW === 0
      ? 'dark'
      : clippingW > 0
        ? 'clipped'
        : currentLimitedW > 0
          ? 'current-limit'
          : 'tracking');
  return {
    config: c,
    channels,
    status,
    availableW,
    dcW,
    acW,
    acA: acW / c.acVoltage,
    clippingW,
    currentLimitedW,
    conversionLossW: dcW - convertedW,
    lossW: dcW - acW,
    efficiency: dcW ? acW / dcW : 0,
  };
}

export function firmware(input: Partial<ModelConfig> = {}) {
  const c = normalizeConfig(input);
  return `/* Board Factory ACQ4 rev A | Microchip ATtiny1614-SSNR
 * J1: GND, IN1..IN4 (conditioned 0..3.3 V), GND.
 * J2: regulated 3.3 V, GND, UPDI, TX (3.3 V CMOS, 9600 8N1).
 * Factory oscillator 20 MHz /6. ADC reference is the measured supply.
 * CSV voltage values are derived from raw ADC readings. NEO model rating is
 * metadata for the acquisition session. This firmware does not drive power switches.
 */
#include <avr/io.h>
#include <stdint.h>
#ifndef F_CPU
#define F_CPU 3333333UL
#endif
#include <util/delay.h>

#define REF_MV ${c.referenceMv}UL
#define SERIAL_BAUD 9600UL
#define NEO_RATING_W ${c.variant}U

static void tx(char c) {
    while (!(USART0.STATUS & USART_DREIF_bm)) { }
    USART0.TXDATAL = (uint8_t)c;
}
static void text(const char *s) { while (*s) tx(*s++); }
static void decimal(uint16_t n) {
    char buf[5];
    uint8_t count = 0;
    do { buf[count++] = (char)('0' + n % 10); n /= 10; } while (n);
    while (count) tx(buf[--count]);
}
static uint16_t sample(uint8_t channel) {
    ADC0.MUXPOS = channel;
    ADC0.COMMAND = ADC_STCONV_bm;
    while (!(ADC0.INTFLAGS & ADC_RESRDY_bm)) { }
    uint16_t value = ADC0.RES;
    ADC0.INTFLAGS = ADC_RESRDY_bm;
    return value;
}
int main(void) {
    PORTA.PIN4CTRL = PORT_ISC_INPUT_DISABLE_gc;
    PORTA.PIN5CTRL = PORT_ISC_INPUT_DISABLE_gc;
    PORTA.PIN6CTRL = PORT_ISC_INPUT_DISABLE_gc;
    PORTA.PIN7CTRL = PORT_ISC_INPUT_DISABLE_gc;
    PORTB.OUTSET = PIN2_bm;
    PORTB.DIRSET = PIN2_bm;
    USART0.BAUD = (uint16_t)((4UL * F_CPU + SERIAL_BAUD/2) / SERIAL_BAUD);
    USART0.CTRLC = USART_CHSIZE_8BIT_gc;
    USART0.CTRLB = USART_TXEN_bm;
    ADC0.CTRLC = ADC_PRESC_DIV8_gc | ADC_REFSEL_VDDREF_gc;
    ADC0.SAMPCTRL = 8;
    ADC0.CTRLA = ADC_ENABLE_bm;
    text("ACQ4-A,NEO_model_W,"); decimal(NEO_RATING_W);
    text("\\r\\nraw1,mV1,raw2,mV2,raw3,mV3,raw4,mV4\\r\\n");
    for (;;) {
        for (uint8_t i = 0; i < 4; ++i) {
            (void)sample((uint8_t)(ADC_MUXPOS_AIN4_gc+i));
            uint16_t raw = sample((uint8_t)(ADC_MUXPOS_AIN4_gc+i));
            if (i) tx(',');
            decimal(raw); tx(',');
            decimal((uint16_t)((raw * REF_MV + 511UL) / 1023UL));
        }
        text("\\r\\n");
        _delay_ms(${c.samplePeriodMs});
    }
}
`;
}

const round = (n: number) => Math.round(n * 10000) / 10000;
const mm = (n: number) => String(round(n));
const pad = (
  pin: number,
  net: string,
  x: number,
  y: number,
  w: number,
  h: number,
  hole = 0,
  shape: Pad['shape'] = 'R',
): Pad => ({ pin, net, x: round(x), y: round(y), w, h, hole, shape });
export function controllerLayout(
  overrides: PlacementOverrides = {},
  filters?: readonly FilterChoice[],
): ControllerBoard {
  const selected = filterReport(filters);
  const board: ControllerBoard = {
    silkPaths: [],
    placementErrors: [],
    width: 62,
    height: 38,
    thickness: 1.6,
    parts: [],
    tracks: [],
    vias: [],
    holes: [],
    nets: [],
  };
  const { parts, tracks, vias } = board;
  function addPart(
    ref: string,
    value: string,
    x: number,
    y: number,
    w: number,
    h: number,
    pads: Pad[],
    mpn: string,
    footprint: string,
    rotation = 0,
  ) {
    parts.push({ ref, value, x, y, w, h, pads, mpn, footprint, rotation });
  }
  const path = (side: Side, net: string, width: number, ...points: Point[]) =>
    tracks.push({ side, net, width, points: points.map((pt) => pt.map(round)) });
  function header(ref: string, x: number, ys: number[], nets: string[], mpn: string) {
    const n = ys.length;
    addPart(
      ref,
      '2.54 mm 1x0' + n,
      x,
      (ys[0] + ys[n - 1]) / 2,
      2.54,
      2.54 * n,
      nets.map((net, i) => pad(i + 1, net, x, ys[i], 1.7, 1.7, 1, i ? 'C' : 'R')),
      mpn,
      'THT 1x0' + n,
    );
  }
  header(
    'J1',
    7,
    [26.35, 23.81, 21.27, 18.73, 16.19, 13.65],
    ['GND', 'IN1', 'IN2', 'IN3', 'IN4', 'GND'],
    'TSW-106-07-G-S',
  );
  header('J2', 52, [25.08, 22.54, 20, 17.46], ['3V3', 'GND', 'UPDI', 'TX'], 'TSW-104-07-G-S');
  const uNets = [
    '3V3',
    'ADC1',
    'ADC2',
    'ADC3',
    'ADC4',
    '',
    'TX',
    '',
    '',
    'UPDI',
    '',
    '',
    '',
    'GND',
  ];
  const pins = uNets.map((n, i) =>
    pad(
      i + 1,
      n,
      i < 7 ? 29.3 : 34.7,
      i < 7 ? 22.81 - 1.27 * i : 15.19 + 1.27 * (i - 7),
      1.65,
      0.62,
    ),
  );
  addPart('U1', 'ATtiny1614', 32, 19, 3.9, 8.65, pins, 'ATTINY1614-SSNR', 'SOIC-14 3.9 mm P1.27');
  function passive(
    ref: string,
    value: string,
    x: number,
    y: number,
    vertical: boolean,
    n1: string,
    n2: string,
    mpn: string,
  ) {
    const dx = vertical ? 0 : 0.95,
      dy = vertical ? 0.95 : 0;
    addPart(
      ref,
      value,
      x,
      y,
      vertical ? 1.25 : 2,
      vertical ? 2 : 1.25,
      [
        pad(1, n1, x - dx, y + dy, vertical ? 1.4 : 1.05, vertical ? 1.05 : 1.4),
        pad(2, n2, x + dx, y - dy, vertical ? 1.4 : 1.05, vertical ? 1.05 : 1.4),
      ],
      mpn,
      '0805',
      vertical ? 270 : 0,
    );
  }
  const j1 = parts[0].pads;
  [27, 22, 17, 12].forEach((y, i) => {
    const n = i + 1,
      inNet = 'IN' + n,
      outNet = 'ADC' + n,
      pin = pins[n];
    passive('R' + n, selected[i].rLabel + ' 1%', 17, y, false, inNet, outNet, selected[i].rMpn);
    passive(
      'C' + n,
      selected[i].cLabel + ' X7R',
      21,
      y - 0.95,
      true,
      outNet,
      'GND',
      selected[i].cMpn,
    );
    path('F', inNet, 0.32, [7, j1[n].y], [10, j1[n].y], [13, y], [16.05, y]);
    path('F', outNet, 0.32, [17.95, y], [21, y], [23.5, y], [27.5, pin.y], [29.3, pin.y]);
    path('F', 'GND', 0.32, [21, y - 1.9], [22.5, y - 1.9]);
    vias.push({ x: 22.5, y: round(y - 1.9), diameter: 0.75, hole: 0.3, net: 'GND' });
  });
  passive('C5', '100 nF X7R', 32, 25.1, false, '3V3', 'GND', 'CC0805KRX7R9BB104');
  passive('C6', '4.7 µF X5R', 47, 25.15, true, '3V3', 'GND', 'CC0805KKX5R7BB475');
  path('F', '3V3', 0.45, [29.3, 22.81], [29.3, 25.1], [31.05, 25.1]);
  path(
    'F',
    '3V3',
    0.45,
    [29.3, 25.1],
    [29.3, 29],
    [47, 29],
    [47, 26.1],
    [49, 26.1],
    [50, 25.08],
    [52, 25.08],
  );
  path('F', 'GND', 0.45, [32.95, 25.1], [34.7, 25.1], [34.7, 22.81], [35.7, 22.81], [36.55, 23.9]);
  vias.push({ x: 36.55, y: 23.9, diameter: 0.75, hole: 0.3, net: 'GND' });
  path('F', 'GND', 0.45, [47, 24.2], [48.3, 24.2], [50, 22.54], [52, 22.54]);
  path('F', 'UPDI', 0.32, [34.7, 17.73], [37, 17.73], [40, 20], [52, 20]);
  path(
    'F',
    'TX',
    0.32,
    [29.3, 15.19],
    [27.6, 15.19],
    [27.6, 11.8],
    [44.8, 11.8],
    [50.4, 17.46],
    [52, 17.46],
  );
  path(
    'B',
    'GND',
    0.65,
    [22.5, 10.1],
    [22.5, 13.65],
    [22.5, 15.1],
    [22.5, 20.1],
    [22.5, 25.1],
    [22.5, 26.35],
  );
  path('B', 'GND', 0.65, [7, 26.35], [22.5, 26.35]);
  path('B', 'GND', 0.65, [7, 13.65], [22.5, 13.65]);
  path('B', 'GND', 0.65, [22.5, 10.1], [48, 10.1], [48, 22.54], [52, 22.54]);
  path('B', 'GND', 0.65, [36.55, 23.9], [46.6, 23.9], [48, 22.54]);
  board.holes = [
    [3.5, 3.5],
    [58.5, 3.5],
    [3.5, 34.5],
    [58.5, 34.5],
  ].map(([x, y]) => ({ x, y, diameter: 3.2 }));
  board.nets = [...new Set(parts.flatMap((p) => p.pads.map((q) => q.net)).filter(Boolean))];
  applyPlacement(board, overrides);
  board.silkPaths = silkGroups(board);
  return board;
}

const coord = (...p: number[]) => 'X' + Math.round(p[0] * 1e6) + 'Y' + Math.round(p[1] * 1e6);
const gerber = (kind: string, content: string[], polarity = 'Positive') =>
  [
    'G04 Board Factory ACQ4 Rev A*',
    '%FSLAX46Y46*%',
    '%MOMM*%',
    '%TF.FileFunction,' + kind + '*%',
    '%TF.FilePolarity,' + polarity + '*%',
    '%LPD*%',
    'G01*',
    ...content,
    'M02*',
    '',
  ].join('\n');
const draw = (pts: Point[]) => pts.map(([x, y], i) => coord(x, y) + (i ? 'D01*' : 'D02*'));
const rect = (x: number, y: number, w: number, h: number) => [
  [x, y],
  [x + w, y],
  [x + w, y + h],
  [x, y + h],
  [x, y],
];
const padList = (b: ControllerBoard) => b.parts.flatMap((part) => part.pads);
function artwork(b: ControllerBoard, side: Side, type: 'Copper' | 'Soldermask' | 'Paste') {
  const defs = new Map<string, number>(),
    ops: string[] = [];
  function aperture(shape: Pad['shape'], w: number, h = w) {
    const body = shape + ',' + mm(w) + (shape === 'R' ? 'X' + mm(h) : '');
    if (!defs.has(body)) defs.set(body, 10 + defs.size);
    ops.push('D' + defs.get(body) + '*');
  }
  if (type === 'Copper') {
    for (const t of b.tracks.filter((t) => t.side === side)) {
      aperture('C', t.width);
      ops.push(...draw(t.points));
    }
    for (const via of b.vias) {
      aperture('C', via.diameter);
      ops.push(coord(via.x, via.y) + 'D03*');
    }
  }
  for (const p of padList(b)) {
    if ((side === 'B' || type === 'Paste') && (type === 'Paste' ? p.hole : !p.hole)) continue;
    const expansion = type === 'Soldermask' ? 0.1 : type === 'Paste' ? -0.03 : 0;
    aperture(p.shape, p.w + 2 * expansion, p.h + 2 * expansion);
    ops.push(coord(p.x, p.y) + 'D03*');
  }
  if (type === 'Soldermask') {
    aperture('C', 3.6);
    for (const h of b.holes) ops.push(coord(h.x, h.y) + 'D03*');
  }
  const fn =
    type === 'Copper'
      ? 'Copper,' + (side === 'F' ? 'L1,Top' : 'L2,Bot')
      : type + ',' + (side === 'F' ? 'Top' : 'Bot');
  return gerber(
    fn,
    [...Array.from(defs, ([def, id]) => '%ADD' + id + def + '*%'), ...ops],
    type === 'Soldermask' ? 'Negative' : 'Positive',
  );
}
// Compact stroke alphabet used to plot literal silkscreen refdes/legends.
const glyphs: Record<string, string[]> = {
  '0': ['0110', '1001', '1001', '1001', '0110'],
  '1': ['0010', '0110', '0010', '0010', '0111'],
  '2': ['1110', '0001', '0110', '1000', '1111'],
  '3': ['1110', '0001', '0110', '0001', '1110'],
  '4': ['1001', '1001', '1111', '0001', '0001'],
  '5': ['1111', '1000', '1110', '0001', '1110'],
  A: ['0110', '1001', '1111', '1001', '1001'],
  B: ['1110', '1001', '1110', '1001', '1110'],
  D: ['1110', '1001', '1001', '1001', '1110'],
  G: ['0111', '1000', '1011', '1001', '0111'],
  H: ['1001', '1001', '1111', '1001', '1001'],
  J: ['0011', '0001', '0001', '1001', '0110'],
  L: ['1000', '1000', '1000', '1000', '1111'],
  N: ['1001', '1101', '1011', '1001', '1001'],
  O: ['0110', '1001', '1001', '1001', '0110'],
  P: ['1110', '1001', '1110', '1000', '1000'],
  R: ['1110', '1001', '1110', '1010', '1001'],
  T: ['1111', '0110', '0110', '0110', '0110'],
  V: ['1001', '1001', '1001', '0110', '0110'],
  W: ['1001', '1001', '1001', '1111', '1001'],
  '+': ['0000', '0010', '0111', '0010', '0000'],
  ' ': ['0000', '0000', '0000', '0000', '0000'],
};

function letters(label: string, x: number, y: number, size = 0.28) {
  const lines: Point[][] = [];
  [...label].forEach((ch, n) => {
    const rows = glyphs[ch];
    if (!rows) throw new Error('Undefined silk glyph ' + ch);
    rows.forEach((row, i) => {
      let j = 0;
      while (j < row.length) {
        if (row[j] === '0') {
          j++;
          continue;
        }
        const start = j;
        while (row[j] === '1') j++;
        const xx = x + n * 5 * size;
        lines.push([
          [xx + start * size, y + (4 - i) * size],
          [xx + (j - 0.25) * size, y + (4 - i) * size],
        ]);
      }
    });
  });
  return lines;
}

Object.assign(glyphs, {
  E: ['1111', '1000', '1110', '1000', '1111'],
  C: ['0111', '1000', '1000', '1000', '0111'],
  U: ['1001', '1001', '1001', '1001', '0110'],
  Q: ['0110', '1001', '1001', '1011', '0111'],
  I: ['1110', '0100', '0100', '0100', '1110'],
  '6': ['0111', '1000', '1110', '1001', '0110'],
});

function silkGroups(b: ControllerBoard) {
  const g: Point[][] = [];
  // Plot pin-1 indicators from the physical pin arrangement after rotation.
  // Find label sites outside all mask openings and component bodies.
  const obstacles = b.parts.flatMap((p) => [
    { x: p.x, y: p.y, w: p.w + 0.25, h: p.h + 0.25 },
    ...p.pads.map((q) => ({ x: q.x, y: q.y, w: q.w + 0.4, h: q.h + 0.4 })),
  ]);
  for (const h of b.holes)
    obstacles.push({ x: h.x, y: h.y, w: h.diameter + 0.5, h: h.diameter + 0.5 });
  function label(text: string, candidates: Point[], size: number) {
    const w = (text.length * 5 - 0.8) * size + 0.2,
      h = 4 * size + 0.2;
    for (const [x, y] of candidates) {
      const cx = x + (w - 0.2) / 2,
        cy = y + (h - 0.2) / 2;
      if (x < 0.35 || y < 0.35 || x + w > b.width - 0.35 || y + h > b.height - 0.35) continue;
      if (
        obstacles.some(
          (o) => Math.abs(o.x - cx) < (o.w + w) / 2 && Math.abs(o.y - cy) < (o.h + h) / 2,
        )
      )
        continue;
      g.push(...letters(text, x, y, size));
      obstacles.push({ x: cx, y: cy, w: w + 0.12, h: h + 0.12 });
      return;
    }
  }
  for (const p of b.parts) {
    if (p.ref.startsWith('J')) {
      g.push(rect(p.x - p.w / 2 - 0.22, p.y - p.h / 2 - 0.22, p.w + 0.44, p.h + 0.44));
    }
    if (p.ref === 'U1' || p.ref[0] === 'J') {
      const q = p.pads[0];
      const dx = q.x - p.x,
        dy = q.y - p.y,
        n = Math.hypot(dx, dy) || 1;
      label(
        '1',
        [
          [q.x + (dx / n) * 1.8 - 0.45, q.y + (dy / n) * 1.8 - 0.4],
          [q.x + 1.7, q.y + 1],
        ],
        0.23,
      );
    }
    const offsets: Point[] = [];
    for (const d of [0.55, 1.4, 2.4, 3.8]) {
      offsets.push(
        [p.x - 1.15, p.y + p.h / 2 + d],
        [p.x - 1.15, p.y - p.h / 2 - d - 1.1],
        [p.x + p.w / 2 + d, p.y - 0.5],
        [p.x - p.w / 2 - d - 2.3, p.y - 0.5],
      );
    }
    label(p.ref, offsets, 0.25);
  }
  label(
    'ACQ4',
    [
      [26.3, 4.5],
      [23, 33],
      [8, 3],
    ],
    0.54,
  );
  label(
    'REV A',
    [
      [40, 4.7],
      [37, 33],
      [13, 3],
    ],
    0.3,
  );
  return g;
}

function drill(b: ControllerBoard, plated: boolean) {
  const groups: Array<[number, Array<{ x: number; y: number }>]> = plated
    ? [
        [0.3, b.vias],
        [1.0, padList(b).filter((p) => p.hole)],
      ]
    : [[3.2, b.holes]];
  const out = [
    'M48',
    '; Board Factory ACQ4 Rev A ' + (plated ? 'plated holes' : 'non-plated mounting holes'),
    ';FILE_FORMAT=3:3',
    'METRIC,TZ',
  ];
  groups.forEach(([d], i) => out.push('T0' + (i + 1) + 'C' + d.toFixed(3)));
  out.push('G90', '%', 'G05');
  groups.forEach(([, points], i) => {
    out.push('T0' + (i + 1));
    for (const p of points) out.push('X' + p.x.toFixed(3) + 'Y' + p.y.toFixed(3));
  });
  return [...out, 'M30', ''].join('\n');
}

function kicadBoard(b: ControllerBoard) {
  const lines = [
    '(kicad_pcb (version 20211014) (generator pcbnew)',
    '(general (thickness 1.6)) (paper "A4")',
    '(layers (0 "F.Cu" signal) (31 "B.Cu" signal) (34 "B.Paste" user "b.paste") (35 "F.Paste" user "f.paste") (36 "B.SilkS" user "b.silkscreen") (37 "F.SilkS" user "f.silkscreen") (38 "B.Mask" user) (39 "F.Mask" user) (44 "Edge.Cuts" user) (46 "B.CrtYd" user) (47 "F.CrtYd" user) (48 "B.Fab" user) (49 "F.Fab" user))',
    '(setup (pad_to_mask_clearance 0.1) (solder_paste_margin -0.03))',
    '(net 0 "")',
  ];
  const ids = new Map(b.nets.map((n, i) => [n, i + 1]));
  for (const [net, id] of ids) lines.push('(net ' + id + ' "' + net + '")');
  const xy = (...p: number[]) => mm(p[0]) + ' ' + mm(b.height - p[1]);
  function gr(line: Point[], width: number, layer: string) {
    for (let i = 1; i < line.length; i++)
      lines.push(
        '(gr_line (start ' +
          xy(...line[i - 1]) +
          ') (end ' +
          xy(...line[i]) +
          ') (layer "' +
          layer +
          '") (width ' +
          width +
          '))',
      );
  }
  gr(rect(0, 0, b.width, b.height), 0.05, 'Edge.Cuts');
  for (const line of b.silkPaths) gr(line, 0.18, 'F.SilkS');
  for (const p of b.parts) {
    lines.push(
      '(footprint "ACQ4:' +
        p.ref +
        '" (layer "F.Cu") (at ' +
        xy(p.x, p.y) +
        ') (path "/' +
        cadId(p.ref) +
        '") (attr ' +
        (p.pads[0].hole ? 'through_hole' : 'smd') +
        ')',
      '(descr "' + p.mpn + '")',
      '(fp_text reference "' +
        p.ref +
        '" (at 0 0) (layer "F.Fab") (effects (font (size .8 .8) (thickness .12))))',
      '(fp_text value "' +
        p.value +
        '" (at 0 0) (layer "F.Fab") hide (effects (font (size .8 .8) (thickness .12))))',
      '(fp_rect (start ' +
        mm(-p.w / 2) +
        ' ' +
        mm(-p.h / 2) +
        ') (end ' +
        mm(p.w / 2) +
        ' ' +
        mm(p.h / 2) +
        ') (layer "F.Fab") (width .1) (fill none))',
    );
    for (const q of p.pads) {
      const net = q.net ? ' (net ' + ids.get(q.net) + ' "' + q.net + '")' : '';
      lines.push(
        '(pad "' +
          q.pin +
          '" ' +
          (q.hole ? 'thru_hole' : 'smd') +
          ' ' +
          (q.shape === 'R' ? 'rect' : 'circle') +
          ' (at ' +
          mm(q.x - p.x) +
          ' ' +
          mm(p.y - q.y) +
          ') (size ' +
          mm(q.w) +
          ' ' +
          mm(q.h) +
          ') ' +
          (q.hole
            ? '(drill ' + mm(q.hole) + ') (layers "*.Cu" "*.Mask")'
            : '(layers "F.Cu" "F.Paste" "F.Mask")') +
          net +
          ')',
      );
    }
    lines.push(')');
  }
  for (const [i, h] of b.holes.entries())
    lines.push(
      '(footprint "ACQ4:Hole" (layer "F.Cu") (at ' +
        xy(h.x, h.y) +
        ') (attr board_only exclude_from_pos_files exclude_from_bom) (fp_text reference "H' +
        (i + 1) +
        '" (at 0 0) (layer "F.Fab") hide (effects (font (size 1 1) (thickness .15)))) (fp_text value "M3" (at 0 0) (layer "F.Fab") hide (effects (font (size 1 1) (thickness .15)))) (pad "" np_thru_hole circle (at 0 0) (size 3.2 3.2) (drill 3.2) (layers "*.Cu" "*.Mask") (solder_mask_margin .2)))',
    );
  for (const t of b.tracks) {
    for (let i = 1; i < t.points.length; i++)
      lines.push(
        '(segment (start ' +
          xy(...t.points[i - 1]) +
          ') (end ' +
          xy(...t.points[i]) +
          ') (width ' +
          mm(t.width) +
          ') (layer "' +
          t.side +
          '.Cu") (net ' +
          ids.get(t.net) +
          '))',
      );
  }
  for (const v of b.vias)
    lines.push(
      '(via (at ' +
        xy(v.x, v.y) +
        ') (size ' +
        v.diameter +
        ') (drill ' +
        v.hole +
        ') (layers "F.Cu" "B.Cu") (net ' +
        ids.get(v.net) +
        '))',
    );
  return [...lines, ')', ''].join('\n');
}

function schematic(filters: readonly FilterChoice[]) {
  const report = filterReport(filters);
  const header =
    '<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="720" viewBox="0 0 1000 720"><rect width="1000" height="720" fill="#fff"/><style>text{font:16px sans-serif;fill:#172c2c}.title{font:bold 28px sans-serif}.small{font:13px sans-serif}path,rect.sym{stroke:#25574e;stroke-width:2.3;fill:none}.junction{fill:#25574e}</style>';
  const elements: string[] = [];
  const txt = (x: number, y: number, t: string, cls = '') =>
    elements.push('<text x="' + x + '" y="' + y + '" class="' + cls + '">' + t + '</text>');
  const wire = (d: string) => elements.push('<path d="' + d + '"/>');
  const box = (x: number, y: number, w: number, h: number) =>
    elements.push(
      '<rect class="sym" x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '"/>',
    );
  txt(45, 47, 'ACQ4 · Acquisition controller', 'title');
  txt(45, 76, 'Rev A     |     3.3 V     |     Conditioned analog inputs and serial telemetry');
  const names = ['PA4 / AIN4', 'PA5 / AIN5', 'PA6 / AIN6', 'PA7 / AIN7'];
  box(510, 117, 243, 310);
  txt(533, 148, 'U1   ATtiny1614-SSNR');
  for (let i = 0; i < 4; i++) {
    const y = 200 + i * 62;
    txt(35, y + 5, 'J1.' + (i + 2) + '  IN' + (i + 1));
    wire('M132 ' + y + 'h47');
    box(179, y - 7, 60, 14);
    txt(177, y - 15, 'R' + (i + 1) + ' ' + report[i].rLabel, 'small');
    wire('M239 ' + y + 'H510');
    elements.push('<circle class="junction" cx="340" cy="' + y + '" r="3.5"/>');
    wire('M340 ' + y + 'v16 m-10 0h20 m-20 5h20 m-10 0v10 m-8 0h16 m-12 4h8');
    txt(355, y + 29, 'C' + (i + 1) + ' ' + report[i].cLabel, 'small');
    txt(517, y + 5, 'pin ' + (i + 2) + '     ' + names[i]);
  }
  txt(772, 174, 'J2.1   3V3');
  txt(645, 175, 'VDD   1');
  wire('M753 170h13');
  txt(772, 217, 'J2.2   GND');
  txt(645, 217, 'GND 14');
  wire('M753 213h13');
  txt(772, 286, 'J2.3   UPDI');
  txt(641, 286, 'PA0  10');
  wire('M753 282h13');
  txt(772, 352, 'J2.4   TX');
  txt(644, 352, 'PB2   7');
  wire('M753 348h13');
  txt(47, 476, 'J1.1 and J1.6 connect to GND.     U1 pins 6, 8, 9, 11, 12 and 13 are unconnected.');
  wire('M154 539h430 M154 597h430');
  txt(66, 545, '3V3');
  txt(66, 603, 'GND');
  for (const [x, label] of [
    [242, 'C5  100 nF'],
    [454, 'C6  4.7 µF'],
  ] as const) {
    wire('M' + x + ' 539v24 m-13 0h26 m-26 6h26 m-13 0v28');
    txt(x + 22, 571, label);
  }
  txt(46, 659, 'J1 accepts 0 V to the measured VDD from external, isolated low-impedance sensors.');
  txt(
    46,
    687,
    'Nominal corners: ' +
      report
        .map((f) => 'IN' + f.channel + ' ' + (f.cutoffHz / 1000).toFixed(2) + ' kHz')
        .join('    '),
  );
  return header + elements.join('') + '</svg>\n';
}

function csv(rows: Array<Array<string | number>>) {
  return (
    rows
      .map((row) => row.map((v) => '"' + String(v).replaceAll('"', '""') + '"').join(','))
      .join('\r\n') + '\r\n'
  );
}
const MAKEFILE = `CC = avr-gcc
OBJCOPY = avr-objcopy
MCU = attiny1614
CFLAGS = -mmcu=$(MCU) -std=c11 -Wall -Wextra -Werror -Os -ffunction-sections -fdata-sections
all: acq4.hex
acq4.elf: main.c
	$(CC) $(CFLAGS) -Wl,--gc-sections $< -o $@
acq4.hex: acq4.elf
	$(OBJCOPY) -O ihex -R .eeprom $< $@
.PHONY: all
`;

const assemblyGuide = (filters: readonly FilterChoice[]) => `Board Factory ACQ4 | Rev A
Standalone acquisition subsystem for conditioned sensor signals.

FABRICATION AND ASSEMBLY
The fab directory contains two copper layers, solder masks, top legend, a board profile and separate plated/non-plated Excellon files. Specify 2-layer FR-4, 1.6 mm thickness and 35 µm copper. Finished dimensions are 62 × 38 mm. Four 3.2 mm non-plated holes are for mechanical mounting. Check the board house's CAM preview against the profile and connector orientation. The top stencil film sits in assembly/. All fitted components are on the top side. Pick-and-place coordinates use a lower-left origin viewed from above. Confirm feeder rotation and component library offsets with the assembly provider.

Inspect the U1 index dot against the pin-1 marking. Header pin 1 has a square pad. Check the BOM, placement list, pinout and schematic before assembly. The fitted input-filter design is listed below. The calculated corners assume low source impedance and negligible sensor loading. The ADC reads the conditioned voltages directly.

${filterSummary(filters)}

For expected tolerance bands, see test/input-filters.csv. X7R temperature and DC-bias effects are additional to component nominal tolerances.

BRING-UP
1. With power removed, measure for shorts between J2.1 and J2.2. Verify the ground return and correct MCU orientation.
2. Power J2.1 and J2.2 from a single isolated, regulated 3.3 V bench supply with an initial 30 mA current limit. Measure supply across U1 pins 1 and 14.
3. J2 pin order is 3V3, GND, UPDI, TX. Connect VTref, ground and UPDI of a 3.3 V compatible programmer, matching the programmer pinout. Select ATtiny1614. Write the Intel HEX in firmware/ to flash and verify its contents. The build assumes a new device with factory 20 MHz oscillator and divide-by-six clock settings; leave its UPDI fuse enabled.
4. Connect J2.4 TX to the RX of a 3.3 V USB–UART receiver and join grounds. Open a terminal at 9600 baud, 8N1. Its CSV records give raw ADC count and scaled millivolts for each channel.
5. J1 pins are GND, IN1, IN2, IN3, IN4, GND. Stimulate one channel at a time using a low-impedance bench source referenced to board ground. Ground unused inputs. Test at zero, half the measured supply and full supply; expect approximately 0, 512 and 1023 counts. Record the actual VDD and the endpoint errors. The four incoming sensor outputs must already have isolation and conditioning to 0..VDD. Never connect a PV terminal, AC line or power bus to these pins.
6. To rebuild the source, install AVR-GCC with avrxmega3 multilibs and avr-libc with ATtiny1614 device support. Run make in firmware/. With a compatible Atmel-ICE, AVRDUDE and USB driver, the programming command is avrdude -p t1614 -c atmelice_updi -P usb -U flash:w:acq4.hex:i. Confirm the programmer identifier with your AVRDUDE version. Check the build manifest before flashing.
7. For the complete inverter the power stage, control laws, isolated transducers, enclosure thermal design, environmental validation and grid qualification require independent engineering. This package is the proposed ACQ4 measurement subsystem for prototype review. It has not been tested on manufactured hardware.

DEVICE REFERENCE
https://www.microchip.com/content/dam/mchp/documents/MCU08/ProductDocuments/DataSheets/ATtiny1614-16-17-DataSheet-DS40002204A.pdf
`;

import { images } from './firmware-images';

function spice(filters: readonly FilterChoice[]) {
  const report = filterReport(filters);
  const lines = [
    '* ACQ4 Rev A | ngspice transient test of the fitted analog input filters',
    '* Isolated sensor front ends modeled as ideal low-impedance voltage sources.',
    '* Starting at zero, the nominal step reaches 63.2 percent after one RC time constant.',
    '* Sample-and-hold loading, sensor output resistance and parasitics are omitted.',
  ];
  const maxTau = Math.max(...report.map((f) => f.tauUs)),
    end = 7 * maxTau + 100;
  for (const f of report) {
    const n = f.channel,
      delay = n * 20;
    lines.push(
      'V' +
        n +
        ' IN' +
        n +
        ' 0 PULSE(0 3.3 ' +
        delay +
        'u 20n 20n ' +
        (end + 10) +
        'u ' +
        (2 * end + 20) +
        'u)',
      'R' + n + ' IN' + n + ' ADC' + n + ' ' + f.rOhm,
      'C' + n + ' ADC' + n + ' 0 ' + f.cNf + 'n',
      '.meas TRAN tau' +
        n +
        '_volts FIND v(ADC' +
        n +
        ') AT=' +
        Number((delay + f.tauUs + 0.01).toFixed(6)) +
        'u',
    );
  }
  return [...lines, '.tran 0.25u ' + end + 'u', '.end', ''].join('\n');
}

export function makeControllerFiles(
  config: Partial<ModelConfig> = {},
  overrides: PlacementOverrides = {},
): Record<string, string> {
  const c = normalizeConfig(config),
    b = controllerLayout(overrides, c.filters),
    files: Record<string, string> = {};
  const ASSEMBLY = assemblyGuide(c.filters),
    channels = filterReport(c.filters);
  const preflight = checkControllerLayout(b);
  if (!preflight.ok) throw new Error(preflight.errors.join(' '));
  const root = 'fab/ACQ4-A';
  files[root + '-F_Cu.gtl'] = artwork(b, 'F', 'Copper');
  files[root + '-B_Cu.gbl'] = artwork(b, 'B', 'Copper');
  files[root + '-F_Mask.gts'] = artwork(b, 'F', 'Soldermask');
  files[root + '-B_Mask.gbs'] = artwork(b, 'B', 'Soldermask');
  files[root + '-F_Silk.gto'] = gerber('Legend,Top', [
    '%ADD10C,0.180*%',
    'D10*',
    ...b.silkPaths.flatMap(draw),
  ]);
  files[root + '-Edge_Cuts.gm1'] = gerber('Profile,NP', [
    '%ADD10C,0.050*%',
    'D10*',
    ...draw(rect(0, 0, b.width, b.height)),
  ]);
  files[root + '-PTH.drl'] = drill(b, true);
  files[root + '-NPTH.drl'] = drill(b, false);
  files['assembly/ACQ4-A-F_Paste.gtp'] = artwork(b, 'F', 'Paste');
  files['test/ACQ4-A.d356'] = ipcNetlist(b);
  files['assembly/Top-assembly.svg'] = assemblyDrawing(b);
  files['assembly/BOM.csv'] = csv([
    [
      'Designator',
      'Quantity',
      'Value',
      'MPN',
      'Manufacturer',
      'Footprint',
      'Side',
      'Manufacturer reference',
    ],
    ...b.parts.map((p) => {
      const connector = p.ref.startsWith('J'),
        mcu = p.ref === 'U1';
      const source = connector
        ? 'https://www.samtec.com/products/' + p.mpn.toLowerCase()
        : mcu
          ? 'https://www.microchip.com/en-us/product/attiny1614'
          : 'https://yageogroup.com/download/specsheet/' + p.mpn;
      return [
        p.ref,
        1,
        p.value,
        p.mpn,
        connector ? 'Samtec' : mcu ? 'Microchip' : 'Yageo',
        p.footprint,
        'Top',
        source,
      ];
    }),
  ]);
  files['assembly/placement.csv'] = csv([
    ['Designator', 'Center X (mm)', 'Center Y (mm)', 'Rotation (deg CCW)', 'Side', 'Mount'],
    ...b.parts.map((p) => [
      p.ref,
      mm(p.x),
      mm(p.y),
      p.rotation,
      'Top',
      p.pads[0].hole ? 'THT' : 'SMD',
    ]),
  ]);
  files['assembly/pinout.csv'] = csv([
    ['Part', 'Pin', 'Net', 'X (mm)', 'Y (mm)'],
    ...b.parts.flatMap((p) => p.pads.map((q) => [p.ref, q.pin, q.net || 'NC', q.x, q.y])),
  ]);
  files['design/ACQ4-A.kicad_pcb'] = kicadBoard(b);
  files['design/ACQ4-A.kicad_sch'] = schematicSource(b);
  Object.assign(files, footprintLibrary(b));
  files['design/schematic.svg'] = schematic(c.filters);
  files['design/analog-filter.cir'] = spice(c.filters);
  files['test/input-filters.csv'] = csv([
    [
      'Channel',
      'R ohm',
      'C nF',
      'R MPN',
      'C MPN',
      'RC us',
      'f(-3dB) Hz',
      'Low tolerance Hz',
      'High tolerance Hz',
      '1% settling us',
    ],
    ...channels.map((f) => [
      f.channel,
      f.rOhm,
      f.cNf,
      f.rMpn,
      f.cMpn,
      f.tauUs,
      f.cutoffHz,
      f.toleranceLowHz,
      f.toleranceHighHz,
      f.settledTo1PercentUs,
    ]),
  ]);
  files['assembly/filter-sourcing.csv'] = csv([
    ['Ref', 'Orderable MPN', 'Rating', 'Manufacturer specification'],
    ...channels.flatMap((f) => [
      ['R' + f.channel, f.rMpn, f.rRating, f.rSource],
      ['C' + f.channel, f.cMpn, f.cRating, f.cSource],
    ]),
  ]);
  files['firmware/analog-inputs.txt'] =
    filterSummary(c.filters) +
    '\nThe ADC measures pin voltage directly. Fitted passive values do not alter the conversion code.\n';
  files['firmware/main.c'] = firmware(c);
  files['firmware/Makefile'] = MAKEFILE;
  files['firmware/README.txt'] = ASSEMBLY.slice(
    ASSEMBLY.indexOf('BRING-UP'),
    ASSEMBLY.indexOf('DEVICE REFERENCE'),
  );
  const standard = c.referenceMv === 3300 && c.samplePeriodMs === 250;
  if (standard) files['firmware/acq4.hex'] = images[c.variant];
  files['firmware/build-manifest.txt'] = standard
    ? 'Target: ATtiny1614. Built with avr-gcc 14.2.0 and avr-libc 2.2.1. Intel HEX for this source and model is included.\n'
    : 'Custom calibration/timing. Rebuild main.c using make before programming. No matching precompiled HEX is supplied.\n';
  files['design/preflight.json'] = JSON.stringify(preflight, null, 2) + '\n';
  files['README.txt'] = ASSEMBLY;
  files['session.json'] =
    JSON.stringify(
      {
        board: 'ACQ4 revision A',
        purpose: 'Conditioned four-channel data acquisition',
        model: 'Growatt NEO ' + c.variant + 'M-X2 behavioral envelope',
        config: c,
        results: simulate(c),
        modelNotes: MODEL_NOTES,
      },
      null,
      2,
    ) + '\n';
  return files;
}

// ZIP method 0, UTF-8 entry names, no external dependencies.
const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  let n = i;
  for (let j = 0; j < 8; j++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
function crc32(bytes: Uint8Array) {
  let value = 0xffffffff;
  for (const x of bytes) value = crcTable[(value ^ x) & 255] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}
export function zipFiles(files: FileMap) {
  const enc = new TextEncoder();
  const segments = [],
    central = [];
  let offset = 0;
  function fields(size: number) {
    const a = new Uint8Array(size),
      d = new DataView(a.buffer);
    return {
      a,
      u16: (at: number, v: number) => d.setUint16(at, v, true),
      u32: (at: number, v: number) => d.setUint32(at, v, true),
    };
  }
  for (const [name, value] of Object.entries(files)) {
    const path = enc.encode(name),
      data =
        typeof value === 'string'
          ? enc.encode(value)
          : value instanceof ArrayBuffer
            ? new Uint8Array(value)
            : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    if (!path.length || path.length > 65535 || data.length > 0xffffffff || offset > 0xffffffff)
      throw new Error('ZIP entry too large');
    const crc = crc32(data),
      local = fields(30),
      cd = fields(46);
    local.u32(0, 0x04034b50);
    local.u16(4, 20);
    local.u16(6, 0x0800);
    local.u16(12, 0x0021);
    local.u32(14, crc);
    local.u32(18, data.length);
    local.u32(22, data.length);
    local.u16(26, path.length);
    cd.u32(0, 0x02014b50);
    cd.u16(4, 20);
    cd.u16(6, 20);
    cd.u16(8, 0x0800);
    cd.u16(14, 0x0021);
    cd.u32(16, crc);
    cd.u32(20, data.length);
    cd.u32(24, data.length);
    cd.u16(28, path.length);
    cd.u32(42, offset);
    segments.push(local.a, path, data);
    central.push(cd.a, path);
    offset += local.a.length + path.length + data.length;
  }
  const count = central.length / 2,
    cdSize = central.reduce((total, a) => total + a.length, 0);
  if (count > 65535 || offset + cdSize > 0xffffffff) throw new Error('ZIP archive too large');
  const end = fields(22);
  end.u32(0, 0x06054b50);
  end.u16(8, count);
  end.u16(10, count);
  end.u32(12, cdSize);
  end.u32(16, offset);
  const out = new Uint8Array(offset + cdSize + 22);
  let at = 0;
  for (const piece of [...segments, ...central, end.a]) {
    out.set(piece, at);
    at += piece.length;
  }
  return out;
}

export { silkGroups as controllerSilkPaths };
