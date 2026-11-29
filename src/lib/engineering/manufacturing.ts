import type { ControllerBoard } from './types';

/** IPC-D-356A fixed-column test records, metric units of 1 µm. */
export function ipcNetlist(board: ControllerBoard) {
  const out = [
    'C  Board Factory ACQ4 Rev A: electrical test netlist',
    'P  JOB ACQ4-A',
    'P  UNITS CUST 1',
    'P  DIM N',
  ];
  const length = (n: number, digits: number) =>
    Math.round(Math.abs(n) * 1000)
      .toString()
      .padStart(digits, '0');
  function add(
    through: boolean,
    ref: string,
    pin: number | undefined,
    net: string,
    x: number,
    y: number,
    w: number,
    h: number,
    drill: number,
    tented: boolean,
  ) {
    const loc = (label: string, n: number) => label + (n < 0 ? '-' : '+') + length(n, 6);
    out.push(
      (through ? '317' : '327') +
        (net || 'N/C').padEnd(14) +
        '   ' +
        ref.padEnd(6) +
        '-' +
        String(pin ?? '').padEnd(4) +
        (ref === 'VIA' ? 'M' : ' ') +
        (drill ? 'D' + length(drill, 4) + 'P' : '      ') +
        (through ? 'A00' : 'A01') +
        loc('X', x) +
        loc('Y', y) +
        'X' +
        length(w, 4) +
        'Y' +
        length(h, 4) +
        'R000 S' +
        (tented ? '3' : through ? '0' : '2'),
    );
  }
  for (const p of board.parts)
    for (const q of p.pads)
      add(!!q.hole, p.ref, q.pin, q.net, q.x, q.y, q.w, q.shape === 'C' ? 0 : q.h, q.hole, false);
  for (const v of board.vias)
    add(true, 'VIA', undefined, v.net, v.x, v.y, v.diameter, 0, v.hole, true);
  return [...out, '999', ''].join('\n');
}

/** Same manufacturing coordinates and actual pin-one orientation as the CAM. */
export function assemblyDrawing(board: ControllerBoard) {
  const text = (s: string) =>
    s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const scale = 11,
    x0 = 30,
    y0 = 78,
    width = board.width * scale,
    height = board.height * scale;
  const X = (x: number) => x0 + x * scale,
    Y = (y: number) => y0 + (board.height - y) * scale;
  const lines = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="1100" height="550" viewBox="0 0 1100 550"><rect width="1100" height="550" fill="#fff"/>',
    '<style>text{font:15px sans-serif;fill:#263a42}.hdr{font:bold 24px sans-serif}.note{font:12px sans-serif}.designator{font:bold 11px monospace;fill:#263a42;stroke:#fff;stroke-width:2;paint-order:stroke}</style>',
    '<text x="30" y="38" class="hdr">ACQ4 • Rev A / Top assembly</text>',
    '<text x="30" y="58">Board dimensions: ' +
      board.width +
      ' × ' +
      board.height +
      ' mm. Dot marks pin 1. Top view.</text>',
    '<rect x="' +
      x0 +
      '" y="' +
      y0 +
      '" width="' +
      width +
      '" height="' +
      height +
      '" rx="1" fill="#f2f5ef" stroke="#344442" stroke-width="2"/>',
  ];
  board.holes.forEach((h) =>
    lines.push(
      '<circle cx="' +
        X(h.x) +
        '" cy="' +
        Y(h.y) +
        '" r="' +
        (h.diameter * scale) / 2 +
        '" stroke="#425047" fill="#fff"/>',
    ),
  );
  board.parts.forEach((p, i) => {
    for (const q of p.pads) {
      if (q.shape === 'R')
        lines.push(
          '<rect x="' +
            X(q.x - q.w / 2) +
            '" y="' +
            Y(q.y + q.h / 2) +
            '" width="' +
            q.w * scale +
            '" height="' +
            q.h * scale +
            '" fill="#b2945d"/>',
        );
      else
        lines.push(
          '<circle cx="' +
            X(q.x) +
            '" cy="' +
            Y(q.y) +
            '" r="' +
            (q.w * scale) / 2 +
            '" fill="#b2945d"/>',
        );
    }
    lines.push(
      '<rect x="' +
        X(p.x - p.w / 2) +
        '" y="' +
        Y(p.y + p.h / 2) +
        '" width="' +
        p.w * scale +
        '" height="' +
        p.h * scale +
        '" rx="2" fill="' +
        (p.ref[0] === 'U' ? '#344442' : '#abc4bd') +
        '" stroke="#344442"/>',
    );
    if (p.ref[0] === 'U' || p.ref[0] === 'J') {
      const q = p.pads[0];
      const x = p.x + Math.max(-p.w * 0.35, Math.min(p.w * 0.35, q.x - p.x)),
        y = p.y + Math.max(-p.h * 0.4, Math.min(p.h * 0.4, q.y - p.y));
      lines.push(
        '<circle cx="' + X(x) + '" cy="' + Y(y) + '" r="2.8" fill="#fff" stroke="#263a42"/>',
      );
    }
    lines.push(
      '<text class="designator" x="' +
        X(p.x) +
        '" y="' +
        (Y(p.y) + 3) +
        '" text-anchor="middle">' +
        p.ref +
        '</text>',
    );
    lines.push(
      '<text x="739" y="' +
        (98 + i * 29) +
        '">' +
        p.ref +
        '</text><text x="784" y="' +
        (98 + i * 29) +
        '" class="note">' +
        text(p.mpn) +
        '</text>',
    );
  });
  lines.push(
    '<text x="30" y="525">Placement coordinates start at the lower-left corner of the top view. Connector mating orientation follows the pinout CSV.</text></svg>',
  );
  return lines.join('\n');
}
