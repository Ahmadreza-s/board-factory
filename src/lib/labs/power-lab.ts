export interface PowerConfig {
  version: number;
  dcLink: number;
  modulation: number;
  carrierHz: number;
  fundamentalHz: number;
  inductorMh: number;
  capacitorUf: number;
  loadOhm: number;
}
type SettingKey = Exclude<keyof PowerConfig, 'version'>;
type Field = [SettingKey, string, string, number, number, number, number];
type State = { i: number; v: number };
const FIELDS: Field[] = [
  ['dcLink', 'DC link', 'V', 100, 480, 1, 400],
  ['modulation', 'Modulation index', '', 0.05, 0.98, 0.01, 0.8],
  ['carrierHz', 'Carrier frequency', 'Hz', 4000, 30000, 100, 16000],
  ['fundamentalHz', 'Fundamental frequency', 'Hz', 45, 65, 1, 50],
  ['inductorMh', 'Series inductance', 'mH', 0.3, 8, 0.1, 2.2],
  ['capacitorUf', 'Shunt capacitance', 'µF', 0.5, 20, 0.1, 4.7],
  ['loadOhm', 'Resistive load', 'Ω', 8, 200, 1, 36],
];
const PI = Math.PI,
  TAU = 2 * PI,
  SERIES_R = 0.2;
const fa = (n: number, digits = 2) => n.toLocaleString('en-US', { maximumFractionDigits: digits });
const asLat = (s: unknown) =>
  String(s)
    .replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 1776))
    .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 1632))
    .replace(/٫/g, '.');
export function normalizePower(input?: unknown): PowerConfig {
  const raw = (input && typeof input === 'object' ? input : {}) as Partial<
    Record<SettingKey, unknown>
  >;
  const out = { version: 1 } as PowerConfig;
  for (const [key, , , min, max, , fallback] of FIELDS) {
    const input = raw?.[key];
    const n =
      typeof input === 'number' || (typeof input === 'string' && input.trim())
        ? Number(asLat(input))
        : NaN;
    out[key] = Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
  }
  return out;
}
function stateSystem(c: PowerConfig) {
  const l = c.inductorMh * 1e-3,
    cap = c.capacitorUf * 1e-6;
  const a = -SERIES_R / l,
    b = -1 / l,
    d = 1 / cap,
    e = -1 / (c.loadOhm * cap);
  const alpha = (a + e) / 2,
    det = a * e - b * d,
    delta = alpha * alpha - det;
  const root = Math.sqrt(Math.abs(delta));
  // Stable form of the slow real pole near strongly overdamped corners.
  const slow = delta > 0 ? det / (alpha - root) : alpha;
  return { a, b, d, e, alpha, delta, root, slow };
}
function advance(
  x: State,
  u: number,
  h: number,
  sys: ReturnType<typeof stateSystem>,
  load: number,
) {
  if (h <= 0) return;
  const { a, b, d, e, alpha, delta, root } = sys;
  // Shift around the constant-input equilibrium, then apply exp(Ah) exactly.
  const eqI = u / (load + SERIES_R),
    eqV = load * eqI,
    di = x.i - eqI,
    dv = x.v - eqV;
  let c, s;
  if (root * h < 1e-6) {
    const exp = Math.exp(alpha * h),
      dh2 = delta * h * h;
    c = exp * (1 + dh2 / 2);
    s = exp * h * (1 + dh2 / 6);
  } else if (delta < 0) {
    const exp = Math.exp(alpha * h),
      angle = root * h;
    c = exp * Math.cos(angle);
    s = (exp * Math.sin(angle)) / root;
  } else {
    const ep = Math.exp((alpha + root) * h),
      em = Math.exp((alpha - root) * h);
    c = (ep + em) * 0.5;
    s = (ep - em) / (2 * root);
  }
  x.i = eqI + c * di + s * ((a - alpha) * di + b * dv);
  x.v = eqV + c * dv + s * (d * di + (e - alpha) * dv);
}
function switchingEdges(c: PowerConfig, end: number) {
  const half = 0.5 / c.carrierHz,
    edges = [],
    omega = TAU * c.fundamentalHz;
  for (let k = 0; k * half < end; k++) {
    // One natural-sampling crossing per triangular half-ramp, since its slope
    // exceeds the sinusoid's maximum derivative throughout the supported range.
    const t = k * half,
      sign = k % 2 ? -1 : 1;
    let lo = 0,
      hi = 1;
    for (let j = 0; j < 32; j++) {
      const q = (lo + hi) * 0.5,
        carrier = sign * (2 * q - 1),
        ref = c.modulation * Math.sin(omega * (t + q * half));
      if (sign * (ref - carrier) > 0) lo = q;
      else hi = q;
    }
    const edge = t + (lo + hi) * 0.5 * half;
    if (edge <= end) edges.push(edge);
  }
  return edges;
}
export function simulatePower(input?: unknown, options: { samplesPerCarrier?: number } = {}) {
  const config = normalizePower(input),
    sys = stateSystem(config);
  const period = 1 / config.fundamentalHz;
  // Warm up from zero for at least 12 slow-pole decay times. Use whole line
  // periods so the reported two-period integration begins at phase zero.
  const warmCycles = Math.max(4, Math.ceil(12 / (-sys.slow * period)));
  const start = warmCycles * period,
    end = start + 2 * period;
  const resolution = Number.isInteger(options.samplesPerCarrier)
    ? Math.min(96, Math.max(16, options.samplesPerCarrier ?? 32))
    : 32;
  const count = Math.ceil((end - start) * config.carrierHz * resolution),
    step = (end - start) / count;
  const edges = switchingEdges(config, end);
  let at = 0,
    edge = 0,
    u = config.dcLink;
  const state = { i: 0, v: 0 };
  function stepTo(t: number) {
    while (edge < edges.length && edges[edge] <= t) {
      advance(state, u, edges[edge] - at, sys, config.loadOhm);
      at = edges[edge++];
      u = -u;
    }
    advance(state, u, t - at, sys, config.loadOhm);
    at = t;
  }
  stepTo(start);
  const initialBridge = u,
    windowEdges = edges.slice(edge).map((t) => t - start);
  const time = new Float64Array(count + 1),
    bridge = new Float64Array(count + 1);
  const filtered = new Float64Array(count + 1),
    current = new Float64Array(count + 1);
  let sum2 = 0,
    sumI2 = 0,
    sumSin = 0,
    sumCos = 0,
    peak = 0;
  for (let k = 0; k <= count; k++) {
    const tt = k * step,
      t = start + tt;
    stepTo(t);
    time[k] = tt;
    bridge[k] = u;
    filtered[k] = state.v;
    current[k] = state.i;
    const w = k === 0 || k === count ? 0.5 : 1;
    sum2 += w * state.v ** 2;
    sumI2 += w * state.i ** 2;
    peak = Math.max(peak, Math.abs(state.v));
    sumSin += w * state.v * Math.sin(TAU * config.fundamentalHz * tt);
    sumCos += w * state.v * Math.cos(TAU * config.fundamentalHz * tt);
  }
  const rms = Math.sqrt(sum2 / count),
    iRms = Math.sqrt(sumI2 / count);
  const fundamentalRms = (Math.SQRT2 * Math.hypot(sumSin, sumCos)) / count;
  return {
    config,
    warmCycles,
    start,
    end,
    step,
    time,
    bridge,
    filtered,
    current,
    windowEdges,
    initialBridge,
    rms,
    iRms,
    fundamentalRms,
    loadWatts: (rms * rms) / config.loadOhm,
    peak,
    idealBridgeFundamental: (config.modulation * config.dcLink) / Math.SQRT2,
  };
}
const fp = (n: number) => String(Number(n.toPrecision(11)));
function deck(s: ReturnType<typeof simulatePower>) {
  const c = s.config;
  return [
    'Board Factory independent SPWM full bridge feeding an isolated R load',
    '* Proposed ideal switching model; topology and parameters do not describe the vendor product.',
    '* No grid, MPPT, power semiconductor losses, dead time, protection or regulation.',
    '.param VBUS=' +
      fp(c.dcLink) +
      ' MODINDEX=' +
      fp(c.modulation) +
      ' FC=' +
      fp(c.carrierHz) +
      ' FLINE=' +
      fp(c.fundamentalHz),
    'Vbus link 0 {VBUS}',
    'Bref ref 0 V={MODINDEX*sin(2*pi*FLINE*time)}',
    'Btri tri 0 V={(2/pi)*asin(sin(2*pi*FC*time-pi/2))}',
    '.subckt ideal_pwm_bridge dc ref tri leg_a leg_b',
    'BlegA leg_a 0 V={V(dc)*u(V(ref)-V(tri))}',
    'BlegB leg_b 0 V={V(dc)-V(leg_a)}',
    '.ends ideal_pwm_bridge',
    'Xbridge link ref tri leg_a leg_b ideal_pwm_bridge',
    '* Single-ended equivalent of the difference between the two bridge poles.',
    'Eline bridge 0 leg_a leg_b 1',
    'Lfilter bridge nl ' + fp(c.inductorMh * 1e-3) + ' IC=0',
    'Rseries nl out ' + fp(SERIES_R),
    'Cfilter out 0 ' + fp(c.capacitorUf * 1e-6) + ' IC=0',
    'Rload out 0 ' + fp(c.loadOhm),
    '* Limit the integration timestep to resolve behavioral PWM comparator crossings.',
    '.tran ' + fp(s.step) + ' ' + fp(s.end) + ' 0 ' + fp(s.step / 8) + ' UIC',
    '.meas tran load_RMS RMS v(out) FROM=' + fp(s.start) + ' TO=' + fp(s.end),
    '.meas tran inductor_RMS RMS i(Lfilter) FROM=' + fp(s.start) + ' TO=' + fp(s.end),
    '.print tran v(bridge) v(out) i(Lfilter)',
    '.end',
    '',
  ].join('\n');
}
function waveCSV(s: ReturnType<typeof simulatePower>) {
  const rows = [
    'time_from_start_s,time_in_measurement_window_s,bridge_line_V,filter_output_V,series_inductor_A',
  ];
  for (let i = 0; i < s.time.length; i++)
    rows.push(
      [s.start + s.time[i], s.time[i], s.bridge[i], s.filtered[i], s.current[i]].map(fp).join(','),
    );
  return rows.join('\r\n') + '\r\n';
}
export function powerFiles(data?: unknown): Record<string, string> {
  const s = simulatePower(data);
  return { 'power-stage.cir': deck(s), 'power-waveform.csv': waveCSV(s) };
}
const svgText = (x: number, y: number, txt: string, cls = 'mid') =>
  '<text x="' + x + '" y="' + y + '" class="pw-' + cls + '">' + txt + '</text>';
function plot(s: ReturnType<typeof simulatePower>, zoom = false) {
  const c = s.config,
    L = 48,
    R = 665,
    T = 15,
    B = 161;
  const window = s.end - s.start;
  // PWM detail is centered at the positive fundamental peak of the first cycle.
  const mid = 0.25 / c.fundamentalHz,
    from = zoom ? Math.max(0, mid - 2.5 / c.carrierHz) : 0;
  const to = zoom ? from + 5 / c.carrierHz : window,
    scale = zoom
      ? Math.max(c.dcLink, s.peak) * 1.07
      : Math.max(s.peak, c.dcLink * c.modulation) * 1.07;
  const x = (t: number) => L + ((t - from) / (to - from)) * (R - L),
    y = (v: number) => T + ((scale - v) / (2 * scale)) * (B - T);
  let grid = '';
  for (let i = 0; i <= 4; i++) {
    const t = from + ((to - from) * i) / 4,
      px = x(t);
    grid +=
      '<path d="M' +
      px +
      ' ' +
      T +
      'V' +
      B +
      '"/>' +
      svgText(px, B + 19, (t * (zoom ? 1e6 : 1e3)).toFixed(zoom ? 0 : 1));
  }
  for (let i = -1; i <= 1; i++) {
    const value = i * (zoom ? c.dcLink : Math.max(1, Math.round(s.peak))),
      py = y(value);
    grid +=
      '<path d="M' +
      L +
      ' ' +
      py +
      'H' +
      R +
      '"/>' +
      svgText(L - 6, py + 4, String(Math.round(value)), 'end');
  }
  // Retain extrema per pixel bin: a full-duration plot must not hide ripple peaks.
  const begin = Math.max(0, Math.ceil(from / s.step)),
    last = Math.min(s.time.length - 1, Math.floor(to / s.step));
  const stride = zoom ? 1 : Math.max(1, Math.floor((last - begin) / 520));
  const point = (i: number) => x(s.time[i]).toFixed(2) + ' ' + y(s.filtered[i]).toFixed(2);
  let filtered = 'M' + point(begin);
  for (let i = begin; i <= last; i += stride) {
    let low = i,
      high = i;
    for (let k = i + 1; k < Math.min(i + stride, last + 1); k++) {
      if (s.filtered[k] < s.filtered[low]) low = k;
      if (s.filtered[k] > s.filtered[high]) high = k;
    }
    for (const k of low === high ? [low] : [low, high].sort((a, b) => a - b))
      filtered += 'L' + point(k);
  }
  let pwm = '';
  if (zoom) {
    let v = s.initialBridge;
    for (const t of s.windowEdges)
      if (t <= from) v = -v;
      else break;
    pwm = 'M' + x(from) + ' ' + y(v).toFixed(2);
    for (const t of s.windowEdges) {
      if (t <= from) continue;
      if (t >= to) break;
      pwm += 'H' + x(t).toFixed(2) + 'V' + y(-v).toFixed(2);
      v = -v;
    }
    pwm += 'H' + x(to);
  }
  return (
    '<svg viewBox="0 0 700 197" role="img" aria-label="' +
    (zoom
      ? 'Bridge pulses and filter voltage over five carrier periods'
      : 'Filtered output voltage over two fundamental periods') +
    '" direction="ltr"><g class="pw-grid">' +
    grid +
    '</g>' +
    (zoom ? '<path class="pw-pwm" d="' + pwm + '"/>' : '') +
    '<path class="pw-filter" d="' +
    filtered +
    '"/>' +
    svgText(13, 14, 'V') +
    svgText(687, 180, zoom ? 'µs' : 'ms') +
    '</svg>'
  );
}
function dl(name: string, text: string) {
  const url = URL.createObjectURL(
    new Blob([text], {
      type: name.endsWith('.csv') ? 'text/csv;charset=utf-8' : 'text/plain;charset=utf-8',
    }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
export function mountPowerLab(
  container: HTMLElement,
  { data, onChange }: { data?: unknown; onChange?: (value: PowerConfig) => void } = {},
) {
  const root = document.createElement('section');
  root.className = 'pw-lab';
  root.dir = 'ltr';
  container.replaceChildren(root);
  let state = normalizePower(data),
    current: ReturnType<typeof simulatePower>;
  function render() {
    current = simulatePower(state);
    const s = current;
    root.innerHTML =
      '<div class="pw-main"><div><h3>Switching-stage analysis</h3><p>This design study uses an ideal full bridge with sinusoidal PWM, an LC filter and an isolated resistive load. The manufacturer catalog does not identify the internal switching topology.</p></div>' +
      '<div class="pw-toplevel"><div><span>Load voltage</span><b><bdi>' +
      fa(s.rms) +
      '</bdi> V RMS</b></div><div><span>Output fundamental</span><b><bdi>' +
      fa(s.fundamentalRms) +
      '</bdi> V RMS</b></div><div><span>Average load power</span><b><bdi>' +
      fa(s.loadWatts, 1) +
      '</bdi> W</b></div></div></div>' +
      '<div class="pw-columns"><div class="pw-box"><h4>Filtered output</h4><p>Two fundamental periods after ' +
      fa(s.warmCycles, 0) +
      ' startup periods from zero initial conditions.</p>' +
      plot(s) +
      '</div>' +
      '<div class="pw-box"><h4>Bridge switching detail</h4><p>Five carrier periods around the positive reference peak within the measurement window.</p>' +
      plot(s, true) +
      '<div class="pw-legend"><span>Filtered output</span><span>Differential bridge voltage</span></div></div></div>' +
      '<div class="pw-box"><h4>Design parameters</h4><div class="pw-inputs">' +
      FIELDS.map(
        ([key, label, unit, min, max, step]) =>
          '<label>' +
          label +
          (unit ? ' <bdi>(' + unit + ')</bdi>' : '') +
          '<input type="number" dir="ltr" value="' +
          state[key] +
          '" min="' +
          min +
          '" max="' +
          max +
          '" step="any" data-power="' +
          key +
          '" title="' +
          min +
          ' … ' +
          max +
          '" aria-label="' +
          label +
          '"></label>',
      ).join('') +
      '</div>' +
      '<details><summary>Model and calculation</summary><p>A sinusoidal reference and triangular carrier set the switching edges. The bridge applies either DC-link polarity. A state-space solution advances the inductor current and capacitor voltage between edges. The assumed series resistance is ' +
      fa(SERIES_R) +
      ' Ω.</p>' +
      '<code dir="ltr">L · di/dt = vBridge − Rs · i − vOut<br>C · dvOut/dt = i − vOut / Rload</code>' +
      '<p>The ideal bridge fundamental, <bdi>m · Vdc / √2</bdi>, is ' +
      fa(s.idealBridgeFundamental) +
      ' V RMS. A sinusoidal projection measures the filtered fundamental. Total RMS includes ripple. The measurement runs from ' +
      fa(1000 * s.start, 2) +
      ' to ' +
      fa(1000 * s.end, 2) +
      ' ms using ' +
      fa(s.time.length, 0) +
      ' samples.</p>' +
      '<p>Grid synchronization, MPPT, switch dead time, semiconductor losses and protection behavior need separate models.</p></details>' +
      '<div class="pw-actions"><button data-pfile="cir">Download SPICE netlist</button><button data-pfile="csv">Download waveform CSV</button></div></div>';
  }
  function changed(event: Event) {
    const el = event.target as HTMLInputElement,
      key = el.dataset.power as SettingKey;
    const f = FIELDS.find((row) => row[0] === key);
    if (!f) return;
    const v = Number(asLat(el.value));
    if (!el.value.trim() || !Number.isFinite(v) || v < f[3] || v > f[4]) {
      el.setCustomValidity('Enter a value between ' + fa(f[3]) + ' and ' + fa(f[4]) + '.');
      el.reportValidity();
      return;
    }
    state = { ...state, [key]: v };
    onChange?.({ ...state });
    if (root.parentNode) render();
  }
  const input = (e: Event) => {
    const el = e.target as HTMLInputElement;
    if (el.dataset.power) el.setCustomValidity('');
  };
  function clicked(e: Event) {
    const kind = (e.target as Element).closest('button')?.dataset.pfile;
    if (kind === 'cir') dl('power-stage.cir', deck(current));
    else if (kind === 'csv') dl('power-waveform.csv', waveCSV(current));
  }
  root.addEventListener('change', changed);
  root.addEventListener('input', input);
  root.addEventListener('click', clicked);
  render();
  return () => {
    root.removeEventListener('change', changed);
    root.removeEventListener('input', input);
    root.removeEventListener('click', clicked);
    root.remove();
  };
}
