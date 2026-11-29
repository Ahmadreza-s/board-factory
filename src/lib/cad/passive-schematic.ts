// Native symbols, footprint library and stable schematic/PCB instance paths.
import { cadId } from '../engineering/schematic';
import type { BoardLayout, BoardPart, FileMap } from './circuit-pcb';
export const symbolUuid = (ref: string) => cadId('linear-network/' + ref);
const quote = (s: string) => '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
export const footprintId = (type: BoardPart['type']) =>
  'BoardFactoryPassive:' +
  {
    R: 'R_1206',
    C: 'C_0805',
    D: 'D_SOD123',
    E: 'LED_0805',
    M: 'M_SOT23',
    Q: 'Q_SOT23',
    L: 'L_1210',
    J: 'Header_1x02_horizontal_datum',
  }[type];
const effect = '(effects (font (size 1 1)))',
  stroke = '(stroke (width 0) (type default))';
function poly(points: string) {
  return '(polyline (pts ' + points + ') ' + stroke + ' (fill (type none)))';
}
function librarySymbol(t: BoardPart['type']) {
  const name = 'Network:' + t;
  const terminals =
    t === 'Q'
      ? ['B', 'E']
      : t === 'M'
        ? ['G', 'S']
        : t === 'D' || t === 'E'
          ? ['K', 'A']
          : ['1', '2'];
  const shapes =
    t === 'C'
      ? [
          poly('(xy -2.54 0) (xy -.60 0)'),
          poly('(xy -.60 -1.60) (xy -.60 1.60)'),
          poly('(xy .60 -1.60) (xy .60 1.60)'),
          poly('(xy .60 0) (xy 2.54 0)'),
        ]
      : t === 'D' || t === 'E'
        ? [
            poly('(xy 2.54 0) (xy 1.1 0) (xy 1.1 -1.2) (xy -1.1 0) (xy 1.1 1.2) (xy 1.1 0)'),
            poly('(xy -1.1 -1.3) (xy -1.1 1.3)'),
            poly('(xy -1.1 0) (xy -2.54 0)'),
          ]
        : t === 'L'
          ? [
              poly(
                '(xy -2.54 0) (xy -2.0 -1.0) (xy -1.1 0) (xy -.6 -1.0) (xy .3 0) (xy .9 -1.0) (xy 1.6 0) (xy 2.2 -1.0) (xy 2.54 0)',
              ),
            ]
          : t === 'M'
            ? [
                poly('(xy -2.54 0) (xy -.9 0)'),
                poly('(xy -.9 -1.3) (xy -.9 1.3)'),
                poly('(xy -.4 -1.1) (xy 1.5 -1.1) (xy 1.5 0) (xy 2.54 0)'),
                poly('(xy -.4 1.1) (xy 0 1.1) (xy 0 2.54)'),
                poly('(xy -.4 -1.45) (xy -.4 -.7)'),
                poly('(xy -.4 -.35) (xy -.4 .35)'),
                poly('(xy -.4 .7) (xy -.4 1.45)'),
              ]
            : t === 'Q'
              ? [
                  poly('(xy -2.54 0) (xy -.5 0)'),
                  poly('(xy -.5 -1.3) (xy -.5 1.3)'),
                  poly('(xy -.5 -.75) (xy 1.3 -1.7) (xy 2.54 0)'),
                  poly('(xy -.5 .75) (xy 0 2.54)'),
                ]
              : [
                  '(rectangle (start -2.54 1.27) (end 2.54 -1.27) ' +
                    stroke +
                    ' (fill (type none)))',
                ];
  return [
    '(symbol ' + quote(name) + ' (pin_names (offset 0) hide) (in_bom yes) (on_board yes)',
    '(property "Reference" ' + quote(t) + ' (at 0 3 0) ' + effect + ')',
    '(property "Value" ' + quote(t) + ' (at 0 -3 0) ' + effect + ')',
    '(symbol "' + t + '_0_1" ' + shapes.join(' ') + ')',
    '(symbol "' +
      t +
      '_1_1" (pin passive line (at -5.08 0 0) (length 2.54) (name ' +
      quote(terminals[0]) +
      ' ' +
      effect +
      ') (number "1" ' +
      effect +
      '))',
    '(pin passive line (at 5.08 0 180) (length 2.54) (name ' +
      quote(terminals[1]) +
      ' ' +
      effect +
      ') (number "2" ' +
      effect +
      '))',
    ...(t === 'Q' || t === 'M'
      ? [
          '(pin passive line (at 0 5.08 270) (length 2.54) (name ' +
            quote(t === 'M' ? 'D' : 'C') +
            ' ' +
            effect +
            ') (number "3" ' +
            effect +
            '))',
        ]
      : []),
    '))',
  ].join('\n');
}
export function nativeSchematic(b: BoardLayout): string {
  const root = symbolUuid('sheet'),
    out = [
      '(kicad_sch (version 20230121) (generator board_factory) (uuid ' + root + ') (paper "A3")',
      '(lib_symbols',
      ...[...new Set(b.parts.map((p) => p.type))].map(librarySymbol),
      ')',
    ];
  b.parts.forEach((p, i) => {
    const x = p.schematicXY ? Number((16 + p.schematicXY[0] * 0.33).toFixed(3)) : 45 + (i % 3) * 83,
      y = p.schematicXY
        ? Number((18 + p.schematicXY[1] * 0.22).toFixed(3))
        : 32 + Math.floor(i / 3) * 26;
    const angle = p.schematicAngle || 0;
    out.push(
      '(symbol (lib_id "Network:' +
        p.type +
        '") (at ' +
        x +
        ' ' +
        y +
        ' ' +
        angle +
        ') (unit 1) (in_bom yes) (on_board yes) (dnp no) (uuid ' +
        symbolUuid(p.ref) +
        ')',
      '(property "Reference" ' + quote(p.ref) + ' (at ' + x + ' ' + (y - 4) + ' 0) ' + effect + ')',
      '(property "Value" ' + quote(p.value) + ' (at ' + x + ' ' + (y + 4) + ' 0) ' + effect + ')',
      '(property "Footprint" ' +
        quote(footprintId(p.type)) +
        ' (at ' +
        x +
        ' ' +
        y +
        ' 0) (effects (font (size 1 1)) hide))',
      ...(p.mpn
        ? [
            '(property "MPN" ' +
              quote(p.mpn) +
              ' (at ' +
              x +
              ' ' +
              y +
              ' 0) (effects (font (size 1 1)) hide))',
          ]
        : []),
      ...p.pads.map((q) => '(pin "' + q.pin + '" (uuid ' + symbolUuid(p.ref + '.' + q.pin) + '))'),
      '(instances (project "network" (path "/' +
        root +
        '" (reference ' +
        quote(p.ref) +
        ') (unit 1)))))',
    );
    p.nodes.forEach((net, j) => {
      // The native symbol frame has positive Y upward; the sheet frame has positive Y downward.
      const [px, py] = j === 0 ? [-1, 0] : j === 1 ? [1, 0] : [0, 1],
        rad = (angle * Math.PI) / 180;
      const dx = Math.round(px * Math.cos(rad) - py * Math.sin(rad)),
        dy = -Math.round(px * Math.sin(rad) + py * Math.cos(rad));
      const at = (distance: number) =>
        [(x + dx * distance).toFixed(4), (y + dy * distance).toFixed(4)].join(' ');
      const rotation = dx < 0 ? 180 : dx > 0 ? 0 : dy > 0 ? 270 : 90,
        key = p.ref + '.' + (j + 1);
      out.push(
        '(wire (pts (xy ' +
          at(5.08) +
          ') (xy ' +
          at(10.16) +
          ')) ' +
          stroke +
          ' (uuid ' +
          symbolUuid('wire/' + key) +
          '))',
        '(label ' +
          quote(net) +
          ' (at ' +
          at(10.16) +
          ' ' +
          rotation +
          ') (effects (font (size 1 1)) (justify ' +
          (dx < 0 ? 'right' : 'left') +
          ' bottom)) (uuid ' +
          symbolUuid('label/' + key) +
          '))',
      );
    });
  });
  return out.join('\n') + '\n(sheet_instances (path "/" (page "1"))))\n';
}
export function libraryFiles(
  board: BoardLayout,
  definition: (p: BoardPart, standalone: boolean) => string,
): FileMap {
  const src: FileMap = {};
  for (const t of new Set(board.parts.map((p) => p.type))) {
    const p = board.parts.find((x) => x.type === t)!;
    const entry = footprintId(t).split(':')[1];
    src['circuit-pcb/BoardFactoryPassive.pretty/' + entry + '.kicad_mod'] =
      '(footprint ' +
      quote(entry) +
      ' (version 20221018) (generator board_factory) (layer "F.Cu")\n' +
      definition(p, true) +
      '\n)\n';
  }
  src['circuit-pcb/fp-lib-table'] =
    '(fp_lib_table (version 7) (lib (name "BoardFactoryPassive")(type "KiCad")(uri "${KIPRJMOD}/BoardFactoryPassive.pretty")(options "")(descr "Generated prototype footprints")))\n';
  return src;
}
