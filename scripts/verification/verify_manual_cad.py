"""Validate plotted manual-board copper, connected islands, drills, mask and KiCad."""
import math
import sys
import json
sys.dont_write_bytecode = True
from pathlib import Path
from itertools import combinations

from gerbonara import ExcellonFile
from kiutils.board import Board
from kiutils.schematic import Schematic
from kiutils.footprint import Footprint
from shapely.geometry import Point, box
from shapely.ops import unary_union
from verify_cad import film, stroked, curved, rectangle, drill_tuple


def verify(folder):
    b=json.loads((folder/'layout.json').read_text())
    fab=folder/'fab'
    pads=b['pads']
    clearance=b['rules']['clearance']
    islands=[]
    groups={}
    minimum=float('inf')
    for side,ext in [('F','gtl'),('B','gbl')]:
        expected={n:[] for n in b['nets']}
        for p in pads:
            if side=='F' or p['thru']:
                shape=rectangle(*p['at'],*p['size']) if p['shape']=='rect' else curved(p['at'],p['size'][0]/2)
                expected[p['net']].append(shape)
        for t in b['tracks']:
            if t['side']==side:
                expected[t['net']].append(stroked(t['points'],t['width']))
        for via in b['vias']:
            expected[via['net']].append(curved(via['at'],via['diameter']/2))
        nets={n:unary_union(parts) for n,parts in expected.items() if parts}
        actual=film(fab/f'{side}_Cu.{ext}')
        assert actual.symmetric_difference(unary_union(list(nets.values()))).area < .00015
        assert box(clearance,clearance,b['width']-clearance,b['height']-clearance).covers(actual)
        for h in b['holes']:
            assert actual.distance(Point(h['at']))>=h['diameter']/2+clearance-1e-6
        for a,z in combinations(nets.values(),2):
            minimum=min(minimum,a.distance(z))
        for item in getattr(actual,'geoms',[actual]):
            if item.is_empty:
                continue
            idx=len(islands)
            islands.append((side,item))
            groups[idx]=idx
    assert minimum>=clearance-1e-6
    def root(i):
        while groups[i]!=i:
            i=groups[i]
        return i
    def island(side,at):
        matches=[i for i,(s,g) in enumerate(islands) if side==s and g.covers(Point(at))]
        assert len(matches)==1
        return matches[0]
    plated=[drill_tuple(*p['at'],p['drill']) for p in pads if p['thru']]
    plated+=[drill_tuple(*v['at'],v['drill']) for v in b['vias']]
    for x,y,_ in plated:
        groups[root(island('F',(x,y)))]=root(island('B',(x,y)))
    net_roots={}
    for p in pads:
        net=p['net']
        r=root(island('F',p['at']))
        assert r==net_roots.setdefault(net,r)
    assert len(set(net_roots.values()))==len(b['nets'])==len(set(root(i) for i in groups))
    for code,desired in [('PTH',plated),('NPTH',[drill_tuple(*h['at'],h['diameter']) for h in b['holes']])]:
        actual=ExcellonFile.open(fab/f'{code}.drl').objects
        assert sorted(drill_tuple(o.x,o.y,o.tool.diameter) for o in actual)==sorted(desired)
    assert film(fab/'F_Silk.gto').distance(film(fab/'F_Mask.gts'))>.05
    pcb=Board().from_file(str(folder/'network.kicad_pcb'))
    sch=Schematic().from_file(str(folder/'network.kicad_sch'))
    assert len(pcb.footprints)==len(b['parts'])+4
    assert len(sch.schematicSymbols)==len(b['parts'])
    assert len(sch.labels)==len(pads)
    # Follow the actual native symbol pin positions through rotation and wires to labels.
    def xy(position):
        return round(position.X, 4), round(position.Y, 4)
    labels={xy(label.position):label.text for label in sch.labels}
    wire_ends={xy(w.points[0]):xy(w.points[-1]) for w in sch.graphicalItems if w.type=='wire'}
    lib={symbol.entryName:symbol for symbol in sch.libSymbols}
    expected={p['ref']:p['nodes'] for p in b['parts']}
    for symbol in sch.schematicSymbols:
        ref=next(prop.value for prop in symbol.properties if prop.key=='Reference')
        angle=math.radians(symbol.position.angle or 0)
        for unit in lib[symbol.entryName].units:
            for pin in unit.pins:
                x=pin.position.X*math.cos(angle)-pin.position.Y*math.sin(angle)
                y=pin.position.X*math.sin(angle)+pin.position.Y*math.cos(angle)
                at=(round(symbol.position.X+x,4),round(symbol.position.Y-y,4))
                assert labels[wire_ends[at]]==expected[ref][int(pin.number)-1]
    for fp in (folder/'BoardFactoryPassive.pretty').glob('*.kicad_mod'):
        assert len(Footprint().from_file(str(fp)).pads) in (2,3)
    print(f'{folder.parent.name}: {len(pads)} pads, {len(net_roots)} distinct connected nets, {len(plated)} plated drills and {minimum:.3f} mm minimum copper gap.')


if __name__=='__main__':
    verify(Path(sys.argv[1]))
