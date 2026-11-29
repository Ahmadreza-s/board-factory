import type { ControllerBoard, Part } from './types';

const fmt = (n: number) => String(Math.round(n * 1e5) / 1e5);
const q = (s: string) => '"' + s.replaceAll('\\', '\\\\').replaceAll('"', '\\"') + '"';
/** Stable lookup keys shared by PCB footprints and their schematic symbols. */
export function cadId(key: string) {
  let x = 0x811c9dc5;
  for (const ch of 'board-factory/acq4/revA/' + key) {
    x ^= ch.charCodeAt(0);
    x = Math.imul(x, 0x01000193);
  }
  const hex = () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0).toString(16).padStart(8, '0');
  };
  const s = hex() + hex() + hex() + hex();
  return (
    s.slice(0, 8) +
    '-' +
    s.slice(8, 12) +
    '-4' +
    s.slice(13, 16) +
    '-a' +
    s.slice(17, 20) +
    '-' +
    s.slice(20, 32)
  );
}
const font = '(effects (font (size 1 1)))';
const stroke = '(stroke (width 0) (type default))';
export const mcuPins = [
  'VDD',
  'PA4/AIN4',
  'PA5/AIN5',
  'PA6/AIN6',
  'PA7/AIN7',
  'PB3',
  'PB2/TXD',
  'PB1',
  'PB0',
  'PA0/UPDI',
  'PA1',
  'PA2',
  'PA3',
  'GND',
];
function pins(p: Part) {
  const isU = p.ref === 'U1',
    two = p.pads.length === 2,
    sideLength = isU ? 7 : two ? 1 : p.pads.length;
  const halfWidth = isU ? 10.16 : two ? 3.81 : 5.08;
  return p.pads.map((pad, i) => {
    const left = isU ? i < 7 : two ? i === 0 : true;
    const row = isU ? (left ? i : 13 - i) : two ? 0 : i;
    const y = ((sideLength - 1) / 2 - row) * 2.54;
    const x = (left ? -1 : 1) * (halfWidth + 2.54);
    const pinName = isU ? mcuPins[i] : two ? String(pad.pin) : pad.net;
    const type = isU
      ? [1, 14].includes(pad.pin)
        ? 'power_in'
        : pad.pin === 7
          ? 'output'
          : pad.pin === 10
            ? 'bidirectional'
            : 'input'
      : p.ref === 'J2' && pad.pin <= 2
        ? 'power_out'
        : 'passive';
    return { x, y, left, pinName, type, num: pad.pin, net: pad.net };
  });
}
function footprintName(p: Part) {
  return 'ACQ4:' + p.ref;
}
function library(p: Part) {
  const contacts = pins(p),
    two = p.pads.length === 2;
  const halfW = p.ref === 'U1' ? 10.16 : two ? 3.81 : 5.08,
    halfH = Math.max(1.27, ...contacts.map((c) => Math.abs(c.y) + 1.27));
  const lib = q(footprintName(p));
  const lines = [
    '(symbol ' +
      lib +
      ' (pin_names (offset 0.5) ' +
      (two ? 'hide' : '') +
      ') (in_bom yes) (on_board yes)',
    '(property "Reference" ' +
      q(p.ref.replace(/[0-9]/g, '')) +
      ' (at 0 ' +
      fmt(halfH + 2) +
      ' 0) ' +
      font +
      ')',
    '(property "Value" ' + q(p.value) + ' (at 0 ' + fmt(-halfH - 2) + ' 0) ' + font + ')',
    '(symbol ' + q(p.ref + '_0_1'),
  ];
  if (p.ref[0] === 'C') {
    for (const x of [-0.64, 0.64])
      lines.push(
        '(polyline (pts (xy ' + x + ' -1.5) (xy ' + x + ' 1.5)) ' + stroke + ' (fill (type none)))',
      );
    for (const sign of [-1, 1])
      lines.push(
        '(polyline (pts (xy ' +
          sign * halfW +
          ' 0) (xy ' +
          sign * 0.64 +
          ' 0)) ' +
          stroke +
          ' (fill (type none)))',
      );
  } else
    lines.push(
      '(rectangle (start ' +
        fmt(-halfW) +
        ' ' +
        fmt(halfH) +
        ') (end ' +
        fmt(halfW) +
        ' ' +
        fmt(-halfH) +
        ') ' +
        stroke +
        ' (fill (type background)))',
    );
  lines.push(') (symbol ' + q(p.ref + '_1_1'));
  for (const c of contacts)
    lines.push(
      '(pin ' +
        c.type +
        ' line (at ' +
        fmt(c.x) +
        ' ' +
        fmt(c.y) +
        ' ' +
        (c.left ? '0' : '180') +
        ') (length 2.54) (name ' +
        q(c.pinName) +
        ' ' +
        font +
        ') (number "' +
        c.num +
        '" ' +
        font +
        '))',
    );
  return lines.join('\n') + '))';
}
function symbolPos(p: Part) {
  if (p.ref === 'U1') return [80, 55];
  if (p.ref === 'J1') return [35, 55];
  if (p.ref === 'J2') return [131, 55];
  const index = Number(p.ref.slice(1)) - 1;
  return p.ref[0] === 'R' ? [38 + index * 45, 106] : [30 + index * 42, 145];
}

export function schematicSource(b: ControllerBoard) {
  const root = cadId('sheet'),
    lines = [
      '(kicad_sch (version 20230121) (generator eeschema) (uuid ' + root + ') (paper "A4")',
      '(lib_symbols',
      ...b.parts.map(library),
      ')',
    ];
  for (const p of b.parts) {
    const [x, y] = symbolPos(p),
      contacts = pins(p),
      height = Math.max(...contacts.map((c) => Math.abs(c.y))) + 1.27;
    lines.push(
      '(symbol (lib_id ' +
        q(footprintName(p)) +
        ') (at ' +
        x +
        ' ' +
        y +
        ' 0) (unit 1) (in_bom yes) (on_board yes) (dnp no) (uuid ' +
        cadId(p.ref) +
        ')',
      '(property "Reference" ' +
        q(p.ref) +
        ' (at ' +
        x +
        ' ' +
        fmt(y - height - 2) +
        ' 0) ' +
        font +
        ')',
      '(property "Value" ' +
        q(p.value) +
        ' (at ' +
        x +
        ' ' +
        fmt(y + height + 2) +
        ' 0) ' +
        font +
        ')',
      '(property "Footprint" ' +
        q(footprintName(p)) +
        ' (at ' +
        x +
        ' ' +
        y +
        ' 0) (effects (font (size 1 1)) hide))',
      '(property "MPN" ' +
        q(p.mpn) +
        ' (at ' +
        x +
        ' ' +
        y +
        ' 0) (effects (font (size 1 1)) hide))',
    );
    for (const c of contacts)
      lines.push('(pin "' + c.num + '" (uuid ' + cadId(p.ref + '.' + c.num) + '))');
    lines.push(
      '(instances (project "ACQ4-A" (path "/' +
        root +
        '" (reference ' +
        q(p.ref) +
        ') (unit 1)))))',
    );
    for (const c of contacts) {
      const sx = x + c.x,
        sy = y - c.y,
        ex = sx + (c.left ? -1 : 1) * 3.81,
        key = p.ref + '.' + c.num;
      if (!c.net) {
        lines.push(
          '(no_connect (at ' + fmt(sx) + ' ' + fmt(sy) + ') (uuid ' + cadId('NC' + key) + '))',
        );
        continue;
      }
      lines.push(
        '(wire (pts (xy ' +
          fmt(sx) +
          ' ' +
          fmt(sy) +
          ') (xy ' +
          fmt(ex) +
          ' ' +
          fmt(sy) +
          ')) ' +
          stroke +
          ' (uuid ' +
          cadId('wire' + key) +
          '))',
        '(label ' +
          q(c.net) +
          ' (at ' +
          fmt(ex) +
          ' ' +
          fmt(sy) +
          ' ' +
          (c.left ? '180' : '0') +
          ') (effects (font (size 1 1)) (justify ' +
          (c.left ? 'right' : 'left') +
          ' bottom)) (uuid ' +
          cadId('label' + key) +
          '))',
      );
    }
  }
  lines.push('(sheet_instances (path "/" (page "1")))', ')', '');
  return lines.join('\n');
}

/** Share the custom embedded board land patterns so the schematic footprint
 * assignments also resolve after extracting the project on another workstation. */
export function footprintLibrary(b: ControllerBoard) {
  const files: Record<string, string> = {};
  for (const p of b.parts) {
    const lines = [
      '(footprint ' +
        q(p.ref) +
        ' (version 20221018) (generator pcbnew) (layer "F.Cu") (attr ' +
        (p.pads[0].hole ? 'through_hole' : 'smd') +
        ')',
      '(fp_text reference "REF**" (at 0 -2) (layer "F.SilkS") (effects (font (size 0.8 0.8) (thickness 0.12))))',
      '(fp_text value ' +
        q(p.value) +
        ' (at 0 2) (layer "F.Fab") (effects (font (size 0.8 0.8) (thickness 0.12))))',
      '(fp_rect (start ' +
        fmt(-p.w / 2) +
        ' ' +
        fmt(-p.h / 2) +
        ') (end ' +
        fmt(p.w / 2) +
        ' ' +
        fmt(p.h / 2) +
        ') (stroke (width .1) (type solid)) (fill none) (layer "F.Fab"))',
    ];
    for (const pad of p.pads)
      lines.push(
        '(pad "' +
          pad.pin +
          '" ' +
          (pad.hole ? 'thru_hole' : 'smd') +
          ' ' +
          (pad.shape === 'R' ? 'rect' : 'circle') +
          ' (at ' +
          fmt(pad.x - p.x) +
          ' ' +
          fmt(p.y - pad.y) +
          ') (size ' +
          fmt(pad.w) +
          ' ' +
          fmt(pad.h) +
          ') ' +
          (pad.hole
            ? '(drill ' + pad.hole + ') (layers "*.Cu" "*.Mask")'
            : '(layers "F.Cu" "F.Paste" "F.Mask")') +
          ')',
      );
    files['design/ACQ4.pretty/' + p.ref + '.kicad_mod'] = lines.join('\n') + '\n)\n';
  }
  files['design/fp-lib-table'] =
    '(fp_lib_table (version 7) (lib (name "ACQ4")(type "KiCad")(uri "${KIPRJMOD}/ACQ4.pretty")(options "")(descr "Embedded ACQ4 land patterns")))\n';
  return files;
}
