"""Reviewed headless KiCad Python authoring/DSN/session adapter (KiCad 10.0.8)."""

import json
import sys
import uuid
from pathlib import Path

from pilot_board import add_annotations, add_local_copper, inspect_board
from pilot_schematic import schematic
from pilot_sexpr import Atom as A
from pilot_sexpr import dumps


def identifier(design, value):
    return str(uuid.uuid5(uuid.NAMESPACE_URL, design["revision"] + ":" + value))


def generate(model_file, library, destination):
    import pcbnew as pcb

    design = json.loads(model_file.read_text())
    destination.mkdir(parents=True, exist_ok=True)
    root_id, instances = schematic(design, library, destination)
    geometry = design["geometry"]
    board = pcb.BOARD()
    board.SetFileName(str(destination / "sensor-control.kicad_pcb"))
    board.SetCopperLayerCount(2)
    board.GetDesignSettings().SetBoardThickness(pcb.FromMM(geometry["thickness_mm"]))
    net_ids = {}
    for net in design["nets"]:
        item = pcb.NETINFO_ITEM(board, net["name"])
        board.Add(item)
        net_ids[net["name"]] = item
    for part in design["parts"]:
        if part["reference"].startswith("H"):
            continue
        for pin in part["pins"]:
            if pin["no_connect"]:
                name = f"unconnected-({part['reference']}-{pin['name']}-Pad{pin['number']})"
                item = pcb.NETINFO_ITEM(board, name)
                board.Add(item)
                net_ids[name] = item
    origin = geometry["kicad_origin"]

    def point(x, y):
        return pcb.VECTOR2I(
            pcb.FromMM(origin["x_mm"] + x), pcb.FromMM(origin["y_mm"] - y)
        )

    parts = {p["reference"]: p for p in design["parts"]}
    for placement in geometry["placements"]:
        part = parts[placement["reference"]]
        footprint = pcb.FootprintLoad(
            str(library / "BoardFactory.pretty"), part["footprint"].split(":")[1]
        )
        if not footprint:
            raise ValueError("Missing reviewed footprint")
        footprint.SetReference(part["reference"])
        footprint.SetValue(part["value"])
        footprint.SetField("MPN", part["manufacturer_part_number"] or "")
        footprint.GetField("MPN").SetVisible(False)
        if part["reference"].startswith("H"):
            footprint.Reference().SetVisible(False)
        footprint.SetFPID(pcb.LIB_ID("BoardFactory", part["footprint"].split(":")[1]))
        footprint.SetPosition(point(placement["x_mm"], placement["y_mm"]))
        footprint.SetOrientationDegrees(-placement["rotation_deg"])
        path = pcb.KIID_PATH()
        path.push_back(pcb.KIID(root_id))
        path.push_back(pcb.KIID(instances[part["reference"]]))
        footprint.SetPath(path)
        for pad in footprint.Pads():
            number = pad.GetNumber()
            if not number:
                continue
            pin = next(p for p in part["pins"] if p["number"] == number)
            if pin["net"]:
                pad.SetNet(net_ids[pin["net"]])
            else:
                pad.SetNet(
                    net_ids[
                        f"unconnected-({part['reference']}-{pin['name']}-Pad{pin['number']})"
                    ]
                )
        board.Add(footprint)
    add_annotations(board, design, point)
    add_local_copper(board)
    width, height = geometry["width_mm"], geometry["height_mm"]
    corners = [(0, 0), (width, 0), (width, height), (0, height), (0, 0)]
    for start, end in zip(corners, corners[1:]):  # noqa: RUF007 -- KiCad bundles Python 3.9.
        edge = pcb.PCB_SHAPE()
        edge.SetShape(pcb.SHAPE_T_SEGMENT)
        edge.SetLayer(pcb.Edge_Cuts)
        edge.SetStart(point(*start))
        edge.SetEnd(point(*end))
        edge.SetWidth(pcb.FromMM(0.05))
        board.Add(edge)
    settings = board.GetDesignSettings()
    settings.m_MinClearance = pcb.FromMM(0.2)
    settings.m_TrackMinWidth = pcb.FromMM(0.2)
    settings.m_ViasMinSize = pcb.FromMM(0.6)
    settings.m_MinThroughDrill = pcb.FromMM(0.3)
    settings.m_CopperEdgeClearance = pcb.FromMM(0.3)
    board.GetDesignSettings().SetAuxOrigin(point(0, 0))
    pcb.SaveBoard(str(destination / "sensor-control.kicad_pcb"), board)
    project = {
        "meta": {"filename": "sensor-control.kicad_pro", "version": 1},
        "board": {
            "design_settings": {
                "rules": {
                    "min_clearance": 0.2,
                    "min_track_width": 0.2,
                    "min_connection": 0.15,
                    "min_via_diameter": 0.6,
                    "min_through_hole_diameter": 0.3,
                    "min_copper_edge_clearance": 0.3,
                    "min_hole_clearance": 0.25,
                }
            }
        },
        "net_settings": {
            "classes": [
                {
                    "name": "Default",
                    "clearance": 0.2,
                    "track_width": 0.25,
                    "via_diameter": 0.6,
                    "via_drill": 0.3,
                    "microvia_diameter": 0.3,
                    "microvia_drill": 0.1,
                }
            ],
            "version": 4,
        },
    }
    (destination / "sensor-control.kicad_pro").write_text(
        json.dumps(project, indent=2) + "\n"
    )
    for table, tag, uri in [
        ("sym-lib-table", "sym_lib_table", "${KIPRJMOD}/lib/BoardFactory.kicad_sym"),
        ("fp-lib-table", "fp_lib_table", "${KIPRJMOD}/lib/BoardFactory.pretty"),
    ]:
        (destination / table).write_text(
            dumps(
                [
                    A(tag),
                    [A("version"), 7],
                    [
                        A("lib"),
                        [A("name"), "BoardFactory"],
                        [A("type"), "KiCad"],
                        [A("uri"), uri],
                        [A("options"), ""],
                        [A("descr"), "Reviewed Board Factory library v1"],
                    ],
                ]
            )
            + "\n"
        )
    print("Native project authored")


def main():
    mode, *args = sys.argv[1:]
    if mode == "generate":
        generate(*(Path(arg) for arg in args))
    else:
        import pcbnew as pcb

        board = pcb.LoadBoard(args[0])
        if mode == "dsn":
            if not pcb.ExportSpecctraDSN(board, args[1]):
                raise ValueError("KiCad DSN export failed")
        elif mode == "import":
            if not pcb.ImportSpecctraSES(board, args[1]):
                raise ValueError("KiCad SES import failed")
            zone = pcb.ZONE(board)
            zone.SetLayer(pcb.B_Cu)
            zone.SetNetCode(board.FindNet("GND").GetNetCode())
            zone.SetLocalClearance(pcb.FromMM(0.2))
            zone.SetMinThickness(pcb.FromMM(0.2))
            zone.SetPadConnection(pcb.ZONE_CONNECTION_FULL)
            outline = zone.Outline()
            outline.NewOutline()
            bounds = board.GetBoardEdgesBoundingBox()
            inset = pcb.FromMM(0.5)
            for x, y in [
                (bounds.GetLeft() + inset, bounds.GetTop() + inset),
                (bounds.GetRight() - inset, bounds.GetTop() + inset),
                (bounds.GetRight() - inset, bounds.GetBottom() - inset),
                (bounds.GetLeft() + inset, bounds.GetBottom() - inset),
            ]:
                outline.Append(x, y)
            board.Add(zone)
            pcb.SaveBoard(args[2], board)
        elif mode == "inspect":
            Path(args[1]).write_text(json.dumps(inspect_board(board), indent=2) + "\n")
        else:
            raise ValueError("Unknown native adapter operation")


if __name__ == "__main__":
    main()
