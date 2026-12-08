"""Reviewed headless KiCad Python authoring/DSN/session adapter (KiCad 10.0.8)."""

import copy
import json
import math
import sys
import uuid
from pathlib import Path

from pilot_sexpr import Atom as A
from pilot_sexpr import child, children, dumps, loads


def identifier(design, value):
    return str(uuid.uuid5(uuid.NAMESPACE_URL, design["revision"] + ":" + value))


def schematic(design, library, destination):
    definitions = children(
        loads((library / "BoardFactory.kicad_sym").read_text()), "symbol"
    )
    symbols = {definition[1]: definition for definition in definitions}
    cache = []
    for definition in definitions:
        node = copy.deepcopy(definition)
        node[1] = "BoardFactory:" + node[1]
        cache.append(node)
    root_id = identifier(design, "schematic")
    result = [
        A("kicad_sch"),
        [A("version"), 20250114],
        [A("generator"), A("eeschema")],
        [A("uuid"), root_id],
        [A("paper"), "A2"],
        [
            A("title_block"),
            [A("title"), design["title"]],
            [A("rev"), design["revision"]],
            [
                A("comment"),
                1,
                "Generated engineering draft; physical validation pending",
            ],
        ],
        [A("lib_symbols"), *cache],
    ]
    instances = {}
    for index, part in enumerate(design["parts"]):
        if part["reference"] == "U1":
            sx, sy = 80.01, 93.98
        else:
            sx = round((165 + ((index - 1) % 7) * 55) / 1.27) * 1.27
            sy = round((48 + ((index - 1) // 7) * 55) / 1.27) * 1.27
        name = part["symbol"].split(":")[1]
        definition = symbols[name]
        symbol_id = identifier(design, "symbol:" + part["reference"])
        instances[part["reference"]] = symbol_id
        properties = [
            [
                A("property"),
                "Reference",
                part["reference"],
                [A("at"), sx, sy - 7.62, 0],
                [A("effects"), [A("font"), [A("size"), 1.27, 1.27]]],
            ],
            [
                A("property"),
                "Value",
                part["value"],
                [A("at"), sx, sy - 5.08, 0],
                [A("effects"), [A("font"), [A("size"), 1.0, 1.0]]],
            ],
        ]
        for field, value in [
            ("Footprint", part["footprint"]),
            ("Datasheet", ""),
            ("MPN", part["manufacturer_part_number"] or ""),
        ]:
            properties.append(
                [
                    A("property"),
                    field,
                    value,
                    [A("at"), sx, sy, 0],
                    [
                        A("effects"),
                        [A("font"), [A("size"), 1.0, 1.0]],
                        [A("hide"), A("yes")],
                    ],
                ]
            )
        pins = [
            pin
            for unit in children(definition, "symbol")
            for pin in children(unit, "pin")
        ]
        node = [
            A("symbol"),
            [A("lib_id"), part["symbol"]],
            [A("at"), sx, sy, 0],
            [A("unit"), 1],
            [A("in_bom"), A("no") if part["reference"].startswith("H") else A("yes")],
            [A("on_board"), A("yes")],
            [A("dnp"), A("no")],
            [A("uuid"), symbol_id],
            *properties,
        ]
        connected_positions = {}
        for pin in pins:
            number = str(child(pin, "number")[1])
            at = child(pin, "at")
            x, y = round(sx + float(at[1]), 6), round(sy - float(at[2]), 6)
            contract_pin = next(p for p in part["pins"] if p["number"] == number)
            net = contract_pin["net"]
            node.append(
                [
                    A("pin"),
                    number,
                    [
                        A("uuid"),
                        identifier(design, f"pin:{part['reference']}:{number}"),
                    ],
                ]
            )
            if (x, y) in connected_positions:
                if connected_positions[(x, y)] != net:
                    raise ValueError("Stacked symbol pins have different nets")
                continue
            connected_positions[(x, y)] = net
            if net is None:
                result.append(
                    [
                        A("no_connect"),
                        [A("at"), x, y],
                        [
                            A("uuid"),
                            identifier(design, f"nc:{part['reference']}:{number}"),
                        ],
                    ]
                )
            else:
                angle = math.radians(float(at[3]))
                ex, ey = (
                    round(x - 2.54 * math.cos(angle), 6),
                    round(y + 2.54 * math.sin(angle), 6),
                )
                result.append(
                    [
                        A("wire"),
                        [A("pts"), [A("xy"), x, y], [A("xy"), ex, ey]],
                        [A("stroke"), [A("width"), 0], [A("type"), A("default")]],
                        [
                            A("uuid"),
                            identifier(design, f"wire:{part['reference']}:{number}"),
                        ],
                    ]
                )
                result.append(
                    [
                        A("global_label"),
                        net,
                        [A("shape"), A("bidirectional")],
                        [A("at"), ex, ey, 0],
                        [
                            A("effects"),
                            [A("font"), [A("size"), 1.0, 1.0]],
                            [A("justify"), A("left")],
                        ],
                        [
                            A("uuid"),
                            identifier(design, f"label:{part['reference']}:{number}"),
                        ],
                    ]
                )
        node.append(
            [
                A("instances"),
                [
                    A("project"),
                    "sensor-control",
                    [
                        A("path"),
                        "/" + root_id,
                        [A("reference"), part["reference"]],
                        [A("unit"), 1],
                    ],
                ],
            ]
        )
        result.append(node)
    # External source flags are schematic-only and cannot create extra PCB parts.
    for index, net in enumerate(("5V", "GND")):
        x, y = 50.8 + index * 25.4, 165.1
        ref = f"#FLG0{index + 1}"
        result.append(
            [
                A("symbol"),
                [A("lib_id"), "BoardFactory:PWR_FLAG"],
                [A("at"), x, y, 0],
                [A("unit"), 1],
                [A("in_bom"), A("no")],
                [A("on_board"), A("no")],
                [A("uuid"), identifier(design, ref)],
                [
                    A("property"),
                    "Reference",
                    ref,
                    [A("at"), x, y, 0],
                    [
                        A("effects"),
                        [A("font"), [A("size"), 1.27, 1.27]],
                        [A("hide"), A("yes")],
                    ],
                ],
                [
                    A("property"),
                    "Value",
                    "PWR_FLAG",
                    [A("at"), x, y - 3.81, 0],
                    [A("effects"), [A("font"), [A("size"), 1.27, 1.27]]],
                ],
                [A("pin"), "1", [A("uuid"), identifier(design, ref + ":pin")]],
                [
                    A("instances"),
                    [
                        A("project"),
                        "sensor-control",
                        [
                            A("path"),
                            "/" + root_id,
                            [A("reference"), ref],
                            [A("unit"), 1],
                        ],
                    ],
                ],
            ]
        )
        result.append(
            [
                A("global_label"),
                net,
                [A("shape"), A("bidirectional")],
                [A("at"), x, y, 0],
                [
                    A("effects"),
                    [A("font"), [A("size"), 1.0, 1.0]],
                    [A("justify"), A("left")],
                ],
                [A("uuid"), identifier(design, ref + ":label")],
            ]
        )
    (destination / "sensor-control.kicad_sch").write_text(dumps(result) + "\n")
    return root_id, instances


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
        else:
            raise ValueError("Unknown native adapter operation")


if __name__ == "__main__":
    main()
