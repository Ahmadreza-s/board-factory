"""Independent CAM/KiCad/IPC readback. Run via verify.ts --cad."""
import json
import sys
from pathlib import Path

from gerbonara import ExcellonFile, GerberFile
from gerbonara.graphic_objects import Flash, Line
from gerbonara.ipc356 import Netlist
from kiutils.board import Board
from kiutils.footprint import Footprint
from kiutils.schematic import Schematic
from shapely.geometry import LineString, Point, box
from shapely.ops import unary_union


def curved(center, radius):
    return Point(*center).buffer(radius, quad_segs=32)


def rectangle(x, y, w, h):
    return box(x - w/2, y - h/2, x + w/2, y + h/2)


def stroked(points, width):
    return LineString(points).buffer(width/2, quad_segs=32)


def film(path):
    """Interpret the actual line and flash primitives emitted by the exporter."""
    primitives = []
    for item in GerberFile.open(path).objects:
        assert item.polarity_dark
        aperture = item.aperture
        if isinstance(item, Line):
            shape = stroked([(item.x1, item.y1), (item.x2, item.y2)], aperture.diameter)
        elif isinstance(item, Flash) and hasattr(aperture, 'diameter'):
            shape = curved((item.x, item.y), aperture.diameter/2)
        elif isinstance(item, Flash):
            shape = rectangle(item.x, item.y, aperture.w, aperture.h)
        else:
            raise ValueError('Unexpected artwork primitive: '+type(item).__name__)
        primitives.append(shape)
    return unary_union(primitives)


def drill_tuple(x, y, diameter):
    return (round(x, 3), round(y, 3), round(diameter, 3))


def verify(root):
    b = json.loads((root/'layout.json').read_text())
    fab = root/'fab'
    pcb = Board().from_file(str(root/'design/ACQ4-A.kicad_pcb'))
    sheet = Schematic().from_file(str(root/'design/ACQ4-A.kicad_sch'))
    assert len(pcb.footprints) == len(b['parts']) + len(b['holes'])
    assert len(sheet.libSymbols) == len(sheet.schematicSymbols) == len(b['parts'])
    expected_pins = [(p['ref'], q) for p in b['parts'] for q in p['pads']]
    assert len(sheet.labels) == sum(bool(q['net']) for _, q in expected_pins)
    assert len(sheet.noConnects) == sum(not q['net'] for _, q in expected_pins)
    for part in b['parts']:
        fp = Footprint().from_file(str(root/f"design/ACQ4.pretty/{part['ref']}.kicad_mod"))
        assert len(fp.pads) == len(part['pads'])
    test = Netlist.open(root/'test/ACQ4-A.d356')
    assert len(test.test_records) == len(expected_pins) + len(b['vias'])
    for ref, pad in expected_pins:
        result = next(r for r in test.test_records if r.ref_des == ref and r.pin == str(pad['pin']))
        assert result.net_name == (pad['net'] or None)
        assert abs(result.x-pad['x']) <= .00051 and abs(result.y-pad['y']) <= .00051
    plated = [drill_tuple(q['x'], q['y'], q['hole']) for _, q in expected_pins if q['hole']]
    plated += [drill_tuple(v['x'], v['y'], v['hole']) for v in b['vias']]
    unplated = [drill_tuple(h['x'], h['y'], h['diameter']) for h in b['holes']]
    for suffix, expected in [('PTH', plated), ('NPTH', unplated)]:
        actual = ExcellonFile.open(fab/f'ACQ4-A-{suffix}.drl').objects
        assert sorted(drill_tuple(x.x, x.y, x.tool.diameter) for x in actual) == sorted(expected)
    outline = box(.25, .25, b['width']-.25, b['height']-.25)
    minimum = float('inf')
    for side, extension in [('F', 'gtl'), ('B', 'gbl')]:
        by_net = {}
        for ref, q in expected_pins:
            if side == 'B' and not q['hole']:
                continue
            net = q['net'] or f"{ref}.{q['pin']}"
            geom = rectangle(q['x'],q['y'],q['w'],q['h']) if q['shape']=='R' else curved((q['x'],q['y']),q['w']/2)
            by_net.setdefault(net, []).append(geom)
        for trace in b['tracks']:
            if trace['side'] == side:
                for a, z in zip(trace['points'], trace['points'][1:]):
                    by_net.setdefault(trace['net'], []).append(stroked([a,z],trace['width']))
        for via in b['vias']:
            by_net.setdefault(via['net'], []).append(curved((via['x'],via['y']),via['diameter']/2))
        nets = {n:unary_union(parts) for n, parts in by_net.items()}
        actual = film(fab/f'ACQ4-A-{side}_Cu.{extension}')
        assert actual.symmetric_difference(unary_union(list(nets.values()))).area < .00015
        assert outline.covers(actual)
        for h in b['holes']:
            assert actual.distance(Point(h['x'],h['y'])) >= h['diameter']/2+.25
        for n, shape in nets.items():
            for other, layer in nets.items():
                if n < other:
                    minimum = min(minimum, shape.distance(layer))
    assert minimum >= .25-1e-6
    mask = film(fab/'ACQ4-A-F_Mask.gts')
    silk = film(fab/'ACQ4-A-F_Silk.gto')
    assert silk.distance(mask) > .05
    assert not film(fab/'ACQ4-A-B_Mask.gbs').is_empty
    assert not film(fab/'ACQ4-A-Edge_Cuts.gm1').is_empty
    assert not film(root/'assembly/ACQ4-A-F_Paste.gtp').is_empty
    print(f'{root.name}: {len(sheet.schematicSymbols)} electronic components, {len(plated)} plated drills, '
          f'{len(unplated)} mounting drills, {len(test.test_records)} IPC records, minimum copper clearance {minimum:.3f} mm.')


if __name__ == '__main__':
    verify(Path(sys.argv[1]))
