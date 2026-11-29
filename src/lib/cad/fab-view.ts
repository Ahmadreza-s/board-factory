// Manufacturing-film inspection for the two RS-274X / Excellon export pipelines.
// The renderer constructs SVG elements from parsed numeric coordinates only.
export type FabricationFiles = Record<string, string | Uint8Array | ArrayBuffer>;
type Drill = 'PTH' | 'NPTH';
type V = number[];
interface Hole {
  at: V;
  diameter: number;
}
interface Item {
  type: 'circle' | 'rect' | 'line';
  at?: V;
  from?: V;
  to?: V;
  w: number;
  h?: number;
}
interface Film {
  name: string;
  items: Item[];
  extent: number[];
}
const films: Record<string, [string, string]> = {
  FCu: ['Top copper', '#ecb96c'],
  BCu: ['Bottom copper', '#9ed7c3'],
  FMask: ['Top mask openings', '#66cca3'],
  BMask: ['Bottom mask openings', '#8ac9a9'],
  FSilk: ['Top silkscreen', '#f4eee0'],
  BSilk: ['Bottom silkscreen', '#dbedee'],
  FPaste: ['Top solder paste', '#a5cfea'],
  BPaste: ['Bottom solder paste', '#a5cfea'],
  Edge: ['Board outline', '#dba880'],
};
const extToFilm: Record<string, string> = {
  gtl: 'FCu',
  gbl: 'BCu',
  gts: 'FMask',
  gbs: 'BMask',
  gto: 'FSilk',
  gbo: 'BSilk',
  gtp: 'FPaste',
  gbp: 'BPaste',
  gko: 'Edge',
  gm1: 'Edge',
};
const num = (n: number) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 3 });
const textFile = (f: string | Uint8Array | ArrayBuffer) =>
  typeof f === 'string'
    ? f
    : f instanceof Uint8Array || f instanceof ArrayBuffer
      ? new TextDecoder().decode(f)
      : '';
function kind(name: string, body: string): string {
  const tail = name.toLowerCase().split('/').pop() || '';
  const fileFunction = body.match(/%TF\.FileFunction,([^*%]+)/i)?.[1]?.toLowerCase() || '';
  if (/\.drl$|\.xln$|\.exc$/.test(tail)) {
    return /npth|non[-_ ]?plated|unplated/i.test(tail + ' ' + body.slice(0, 480)) ? 'NPTH' : 'PTH';
  }
  if (/\.csv$/.test(tail) && /bom|bill[-_ ]?of[-_ ]?materials/.test(tail)) return 'bom';
  if (!/\.(?:g[a-z0-9]{2}|ger|gerber|pho)$/.test(tail)) return '';
  if (/profile/.test(fileFunction)) return 'Edge';
  if (fileFunction) {
    const side = /bot/.test(fileFunction) ? 'B' : 'F';
    for (const [word, label] of [
      ['copper', 'Cu'],
      ['soldermask', 'Mask'],
      ['legend', 'Silk'],
      ['paste', 'Paste'],
    ])
      if (fileFunction.includes(word)) return side + label;
  }
  const ext = tail.split('.').pop() || '';
  if (extToFilm[ext]) return extToFilm[ext];
  if (/edge|outline|profile|contour/.test(tail)) return 'Edge';
  const side = /(?:^|[-_.])b[-_.]|bottom|back/.test(tail) ? 'B' : 'F';
  if (/copper|[-_.]cu\.|^cu\./.test(tail)) return side + 'Cu';
  if (/mask/.test(tail)) return side + 'Mask';
  if (/silk|legend/.test(tail)) return side + 'Silk';
  if (/paste/.test(tail)) return side + 'Paste';
  return '';
}
function parseFilm(source: string) {
  const format = source.match(/%FSLAX(\d)(\d)Y(\d)(\d)\*%/);
  if (!format || !source.includes('%MOMM*%'))
    throw Error(
      'Unsupported coordinate format. Expected metric RS-274X with leading-zero suppression.',
    );
  if (/G0?[23](?=[*XY])|G36\*|%LPC\*|%AM|%SR[XY]/.test(source))
    throw Error('This film contains a plotting operation outside the supported profile.');
  const fx = 10 ** Number(format[2]),
    fy = 10 ** Number(format[4]);
  const apertures = new Map<number, { shape: string; w: number; h: number }>(),
    items: Item[] = [],
    extent = [Infinity, Infinity, -Infinity, -Infinity];
  let a: { shape: string; w: number; h: number } | undefined,
    at = [0, 0];
  const extend = ([x, y]: V) => {
    extent[0] = Math.min(extent[0], x);
    extent[1] = Math.min(extent[1], y);
    extent[2] = Math.max(extent[2], x);
    extent[3] = Math.max(extent[3], y);
  };
  for (const row of source.split(/\r?\n/)) {
    let m = row.match(/^%ADD(\d+)([CR]),([\d.]+)(?:X([\d.]+))?\*%/);
    if (m) {
      apertures.set(+m[1], { shape: m[2], w: +m[3], h: +(m[4] || m[3]) });
      continue;
    }
    m = row.match(/^D(\d+)\*$/);
    if (m) {
      a = apertures.get(+m[1]);
      continue;
    }
    m = row.match(/^X(-?\d+)Y(-?\d+)D0?([123])\*$/);
    if (!m) continue;
    const target = [+m[1] / fx, +m[2] / fy],
      op = +m[3];
    if (op !== 2 && !a) throw Error('A drawing command refers to an undefined aperture.');
    if (op === 1) {
      items.push({ type: 'line', from: at, to: target, w: a!.w });
      extend(at);
      extend(target);
    }
    if (op === 3) {
      items.push({ type: a!.shape === 'C' ? 'circle' : 'rect', at: target, w: a!.w, h: a!.h });
      extend(target);
    }
    at = target;
  }
  return { items, extent };
}
function parseDrills(source: string) {
  const defs = new Map<number, number>(),
    result: Hole[] = [];
  const metric = /METRIC|M71/.test(source),
    inch = /INCH|M72/.test(source);
  if (!metric && !inch) throw Error('The drill file does not declare its units.');
  const scale = metric ? 1 : 25.4,
    decimal = source.match(/FILE_FORMAT\s*=\s*\d+:(\d+)/i);
  let tool: number | undefined;
  function position(v: string) {
    if (v.includes('.')) return Number(v) * scale;
    if (!decimal) throw Error('Integer drill coordinates need a declared decimal format.');
    return (Number(v) * scale) / 10 ** Number(decimal[1]);
  }
  for (const raw of source.split(/\r?\n/)) {
    const row = raw.trim();
    let m = row.match(/^T0*(\d+)C([.\d]+)/i);
    if (m) {
      defs.set(+m[1], +m[2] * scale);
      continue;
    }
    m = row.match(/^T0*(\d+)$/);
    if (m) {
      tool = defs.get(+m[1]);
      continue;
    }
    m = row.match(/^X(-?[.\d]+)Y(-?[.\d]+)$/i);
    if (m) {
      if (!tool) throw Error('An Excellon hit has no defined tool diameter.');
      result.push({ at: [position(m[1]), position(m[2])], diameter: tool });
    }
  }
  return result;
}
function csvRows(src: string) {
  const rows: string[][] = [];
  let row: string[] = [],
    cell = '',
    quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (ch === '"') {
      if (quoted && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = !quoted;
    } else if (!quoted && ch === ',') {
      row.push(cell);
      cell = '';
    } else if (!quoted && (ch === '\n' || ch === '\r')) {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some(Boolean)) rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  row.push(cell);
  if (row.some(Boolean)) rows.push(row);
  return rows.slice(0, 180).map((x) => x.slice(0, 14));
}
// One package contains one board; each film keeps its original file name.
export function readFabFiles(files: FabricationFiles) {
  const layers: Record<string, Film> = {},
    drills: Record<Drill, Hole[]> = { PTH: [], NPTH: [] };
  let bom: string[][] = [];
  for (const [name, data] of Object.entries(files || {})) {
    const src = textFile(data);
    if (!src) continue;
    const k = kind(name, src);
    if (!k) continue;
    if (k === 'bom') {
      bom = csvRows(src);
      continue;
    }
    if (k === 'PTH' || k === 'NPTH') {
      drills[k].push(...parseDrills(src));
      continue;
    }
    if (layers[k]) throw Error('Open one board package at a time.');
    layers[k] = { name, ...parseFilm(src) };
  }
  if (!layers.Edge?.items.length || !layers.FCu?.items.length)
    throw Error('This view requires top copper and board outline films.');
  const extent = layers.Edge.extent;
  if (extent.some((v) => !Number.isFinite(v)) || extent[2] <= extent[0] || extent[3] <= extent[1])
    throw Error('The outline has invalid dimensions.');
  return { layers, drills, bom, extent };
}

const css = `
.blfab{direction:ltr;color:#213f33;font:inherit}.blfab .bf-tools,.blfab .bf-info,.blfab .bf-zoom{display:flex;align-items:center;gap:.65rem;flex-wrap:wrap}.blfab .bf-tools{margin:.2rem 0 .7rem}.blfab label{display:inline-flex;align-items:center;gap:.32rem;font-size:.87rem}.blfab input{accent-color:#357b5b}.blfab select,.blfab .bf-zoom button{font:inherit;color:inherit;border:1px solid #c7d5c8;background:#f7faf5;border-radius:6px;padding:.25rem .48rem}.blfab select{max-width:15rem;min-height:33px}.blfab .bf-info{justify-content:space-between;font-size:.82rem;margin:.55rem 0}.blfab .bf-info bdi{direction:ltr;overflow-wrap:anywhere}.blfab .bf-plot{width:100%;height:clamp(225px,39vh,440px);display:block;border:1px solid #294436;border-radius:10px;background-color:#1b3029;background-image:radial-gradient(#3c5243 0.85px,transparent .95px);background-size:15px 15px;touch-action:none;cursor:grab;user-select:none}.blfab .bf-plot:active{cursor:grabbing}.blfab .bf-zoom{margin-inline-start:auto;gap:3px}.blfab .bf-zoom button{padding:.05rem .45rem;min-height:28px}.blfab details{margin-top:.65rem}.blfab summary{cursor:pointer;font-weight:650;font-size:.9rem}.blfab .bf-scroll{max-height:15rem;overflow:auto;margin-top:.4rem}.blfab table{border-collapse:collapse;font-size:.80rem;direction:ltr;text-align:left}.blfab td,.blfab th{padding:.23rem .55rem;border-bottom:1px solid #d8e2d5;white-space:nowrap}.blfab th{background:#eef4ea;position:sticky;top:0}.blfab .bf-key{width:.55rem;height:.55rem;display:inline-block;border-radius:50%;margin-inline-end:.22rem}
`;
const svgNS = 'http://www.w3.org/2000/svg';
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text = '',
  cls = '',
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function svg<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
): SVGElementTagNameMap[K] {
  const e = document.createElementNS(svgNS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}
function artwork(items: Item[], color: string) {
  const g = svg('g', {
    fill: color,
    stroke: color,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
  });
  for (const item of items) {
    if (item.type === 'line') {
      g.append(
        svg('line', {
          x1: item.from![0],
          y1: item.from![1],
          x2: item.to![0],
          y2: item.to![1],
          'stroke-width': item.w,
        }),
      );
    } else if (item.type === 'circle')
      g.append(svg('circle', { cx: item.at![0], cy: item.at![1], r: item.w / 2, stroke: 'none' }));
    else
      g.append(
        svg('rect', {
          x: item.at![0] - item.w / 2,
          y: item.at![1] - (item.h || 0) / 2,
          width: item.w,
          height: item.h || 0,
          stroke: 'none',
        }),
      );
  }
  return g;
}
export function mountFabView(container: HTMLElement, files: FabricationFiles) {
  const root = el('section', '', 'blfab');
  const style = el('style', css);
  root.append(style);
  container.append(root);
  const done = () => root.remove();
  let data;
  try {
    data = readFabFiles(files);
  } catch (e) {
    root.append(el('p', e instanceof Error ? e.message : 'Cannot read this package.'));
    return { destroy: done };
  }
  const { layers, drills, extent, bom } = data,
    [x0, y0, x1, y1] = extent;
  const w = x1 - x0,
    h = y1 - y0,
    margin = Math.max(w, h) * 0.07;
  const tools = el('div', '', 'bf-tools'),
    label = el('label', 'Layer'),
    select = el('select');
  select.setAttribute('aria-label', 'Fabrication layer');
  for (const [k] of Object.entries(films))
    if (layers[k]) {
      const o = el('option', films[k][0]);
      o.value = k;
      select.append(o);
    }
  label.append(select);
  tools.append(label);
  const overlay = {} as Record<Drill, HTMLInputElement>;
  for (const [k, name, color] of [
    ['PTH', 'Plated holes', '#bde7eb'],
    ['NPTH', 'Mounting holes', '#edaf86'],
  ] as const) {
    const c = el('input');
    c.type = 'checkbox';
    c.checked = true;
    overlay[k] = c;
    const lbl = el('label'),
      dot = el('i', '', 'bf-key');
    dot.style.background = color;
    lbl.append(c, dot, document.createTextNode(name + ' (' + num(drills[k].length) + ')'));
    tools.append(lbl);
  }
  const zoom = el('div', '', 'bf-zoom');
  tools.append(zoom);
  const map = svg('svg', {
    class: 'bf-plot',
    role: 'img',
    'aria-label': 'Fabrication layer, viewed from the top in fabrication coordinates',
    tabindex: '0',
    preserveAspectRatio: 'xMidYMid meet',
  });
  const drawing = svg('g', { transform: 'scale(1 -1)' });
  map.append(drawing);
  root.append(tools, map);
  const meta = el('div', '', 'bf-info'),
    size = el('span', num(w) + ' × ' + num(h) + ' mm · Top-side registration'),
    name = el('bdi');
  meta.append(size, name);
  root.append(meta);
  let layer = 'FCu',
    z = 1,
    cx = (x0 + x1) / 2,
    cy = -(y0 + y1) / 2,
    drag: null | number[] = null;
  function setBounds() {
    map.setAttribute(
      'viewBox',
      [
        cx - (w + 2 * margin) / 2 / z,
        cy - (h + 2 * margin) / 2 / z,
        (w + 2 * margin) / z,
        (h + 2 * margin) / z,
      ].join(' '),
    );
  }
  function fit() {
    z = 1;
    cx = (x0 + x1) / 2;
    cy = -(y0 + y1) / 2;
    setBounds();
  }
  function scale(factor: number) {
    z = Math.max(0.55, Math.min(12, z * factor));
    setBounds();
  }
  for (const [title, display, fn] of [
    ['Zoom in', '+', () => scale(1.35)],
    ['Zoom out', '−', () => scale(1 / 1.35)],
    ['Fit board', 'Fit', fit],
  ] as const) {
    const btn = el('button', display);
    btn.type = 'button';
    btn.title = title;
    btn.setAttribute('aria-label', title);
    btn.addEventListener('click', fn);
    zoom.append(btn);
  }
  function paint() {
    drawing.replaceChildren();
    if (layer !== 'Edge') drawing.append(artwork(layers.Edge.items, '#57776b'));
    drawing.append(artwork(layers[layer].items, films[layer][1]));
    for (const [k, color] of [
      ['PTH', '#bde7eb'],
      ['NPTH', '#edaf86'],
    ] as const)
      if (overlay[k].checked) {
        const g = svg('g', {
          fill: '#192e27',
          stroke: color,
          'stroke-width': 0.06,
          'data-drill': k,
        });
        for (const d of drills[k])
          g.append(svg('circle', { cx: d.at[0], cy: d.at[1], r: d.diameter / 2 }));
        drawing.append(g);
      }
    name.textContent = layers[layer].name.split('/').pop() || '';
    map.setAttribute('aria-label', films[layer][0] + ', viewed from the top');
  }
  select.addEventListener('change', () => {
    if (layers[select.value]) {
      layer = select.value;
      paint();
    }
  });
  for (const c of Object.values(overlay)) c.addEventListener('change', paint);
  map.addEventListener('dblclick', fit);
  map.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      scale(e.deltaY < 0 ? 1.15 : 1 / 1.15);
    },
    { passive: false },
  );
  map.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    drag = [e.clientX, e.clientY, cx, cy];
    map.setPointerCapture?.(e.pointerId);
  });
  map.addEventListener('pointerup', () => {
    drag = null;
  });
  map.addEventListener('pointercancel', () => {
    drag = null;
  });
  map.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const r = map.getBoundingClientRect(),
      step = Math.max((w + 2 * margin) / (r.width || 1), (h + 2 * margin) / (r.height || 1)) / z;
    cx = drag[2] - (e.clientX - drag[0]) * step;
    cy = drag[3] - (e.clientY - drag[1]) * step;
    setBounds();
  });
  map.addEventListener('keydown', (e) => {
    if (['+', '=', '-', 'Home'].includes(e.key)) {
      e.preventDefault();
      if (e.key === 'Home') fit();
      else scale(e.key === '-' ? 1 / 1.25 : 1.25);
    }
  });
  if (bom.length > 1) {
    const details = el('details'),
      summary = el('summary', 'Bill of materials (' + num(bom.length - 1) + ' rows)'),
      scroller = el('div', '', 'bf-scroll'),
      table = el('table');
    for (const [i, row] of bom.entries()) {
      const tr = el('tr');
      row.forEach((cell) => tr.append(el(i === 0 ? 'th' : 'td', cell)));
      table.append(tr);
    }
    scroller.append(table);
    details.append(summary, scroller);
    root.append(details);
  }
  paint();
  setBounds();
  return {
    destroy: done,
    getState: () => ({
      layer,
      zoom: z,
      plated: overlay.PTH.checked,
      nonPlated: overlay.NPTH.checked,
    }),
  };
}
