"""Functional, wired A3 schematic for the controlled STM32 family (KiCad Python 3.9)."""

import copy
import math
import uuid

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
        [A("paper"), "A3"],
        [
            A("title_block"),
            [A("title"), "ONYXUN | STM32 sensor / control"],
            [A("rev"), design["revision"][:11]],
            [
                A("comment"),
                1,
                "Regulated 5 V input | 0-3 V sensors | physical validation pending",
            ],
            [A("comment"), 2, "Full design revision: " + design["revision"]],
        ],
        [A("lib_symbols"), *cache],
    ]
    instances, pin_positions, pin_directions = {}, {}, {}
    # Symbol positions are a functional drawing, independent of PCB placement.
    # Series resistors are horizontal; shunt capacitors and pulls are vertical.
    layout = {
        "U1": (205, 123, 0),
        "U2": (78, 50, 0),
        "J1": (36, 48, 0),
        "C1": (58, 60, 0),
        "C2": (100, 60, 0),
        "C3": (38, 222, 0),
        "C4": (70, 222, 0),
        "C5": (102, 222, 0),
        "C6": (134, 222, 0),
        "R1": (145, 115, 90),
        "C7": (165, 127, 0),
        "R2": (145, 150, 0),
        "J2": (302, 154, 0),
        "J3": (381, 155, 0),
        "R3": (358, 145, 0),
        "R4": (344, 145, 0),
        "J4": (288, 223, 0),
        "R5": (194, 222, 90),
        "D1": (219, 222, 180),
        "R6": (354, 221, 90),
        "R7": (340, 233, 0),
        "J5": (384, 221, 0),
        "J6": (280, 49, 180),
        "R8": (315, 49, 90),
        "C8": (340, 59, 0),
        "J7": (280, 90, 180),
        "R9": (315, 90, 90),
        "C9": (340, 100, 0),
        "H1": (35, 273, 0),
        "H2": (70, 273, 0),
        "H3": (105, 273, 0),
        "H4": (140, 273, 0),
    }

    def uid(value):
        return [A("uuid"), identifier(design, value)]

    def effects(size=1.0, justify=None, hidden=False):
        value = [A("effects"), [A("font"), [A("size"), size, size]]]
        if justify:
            value.append([A("justify"), *[A(j) for j in justify]])
        if hidden:
            value.append([A("hide"), A("yes")])
        return value

    def text(value, x, y, size=1.25):
        result.append(
            [
                A("text"),
                value,
                [A("at"), x, y, 0],
                effects(size, ["left"]),
                uid("note:" + value),
            ]
        )

    def frame(title, left, top, right, bottom):
        result.append(
            [
                A("rectangle"),
                [A("start"), left, top],
                [A("end"), right, bottom],
                [A("stroke"), [A("width"), 0.2], [A("type"), A("default")]],
                [A("fill"), [A("type"), A("none")]],
                uid("frame:" + title),
            ]
        )
        text(title, left + 3, top + 5, 1.5)

    for title, bounds in [
        ("01 / REGULATED POWER", (15, 20, 127, 82)),
        ("02 / RESET + BOOT", (132, 85, 180, 165)),
        ("03 / STM32F030K6", (184, 75, 253, 169)),
        ("04 / ANALOG INPUTS", (264, 20, 400, 116)),
        ("05 / UART + I2C", (265, 121, 400, 187)),
        ("06 / LOCAL DECOUPLING", (15, 190, 167, 257)),
        ("07 / ACTIVE-LOW LED", (173, 190, 255, 257)),
        ("08 / SWD DEBUG", (265, 192, 326, 250)),
        ("09 / LOGIC OUTPUT", (330, 192, 400, 250)),
        ("M2.5 / 2.7 mm NPTH", (15, 262, 167, 282)),
    ]:
        frame(title, *bounds)

    parts = {part["reference"]: part for part in design["parts"]}
    for part in design["parts"]:
        ref = part["reference"]
        sx, sy, rotation = layout[ref]
        angle = math.radians(rotation)
        definition = symbols[part["symbol"].split(":")[1]]
        symbol_id = identifier(design, "symbol:" + ref)
        instances[ref] = symbol_id
        if ref == "U1":
            reference_at, value_at = (sx + 25.4, sy - 33.02), (sx + 25.4, sy - 30.48)
        elif ref.startswith(("C", "R")) and not rotation:
            reference_at, value_at = (sx + 4.5, sy - 1.27), (sx + 4.5, sy + 1.27)
        else:
            reference_at, value_at = (sx, sy - 7.62), (sx, sy - 5.08)
        node = [
            A("symbol"),
            [A("lib_id"), part["symbol"]],
            [A("at"), sx, sy, rotation],
            [A("unit"), 1],
            [A("in_bom"), A("no") if ref.startswith("H") else A("yes")],
            [A("on_board"), A("yes")],
            [A("dnp"), A("no")],
            [A("uuid"), symbol_id],
        ]
        for field, value, position, hidden in [
            ("Reference", ref, reference_at, False),
            ("Value", part["value"], value_at, ref.startswith("J")),
            ("Footprint", part["footprint"], (sx, sy), True),
            ("Datasheet", "", (sx, sy), True),
            ("MPN", part["manufacturer_part_number"] or "", (sx, sy), True),
        ]:
            justification = (
                ["left"]
                if ref.startswith(("C", "R"))
                and not rotation
                and field in ("Reference", "Value")
                else None
            )
            node.append(
                [
                    A("property"),
                    field,
                    value,
                    [A("at"), *position, rotation % 180],
                    effects(1.0 if field == "Value" else 1.27, justification, hidden),
                ]
            )
        for unit in children(definition, "symbol"):
            for pin in children(unit, "pin"):
                number = str(child(pin, "number")[1])
                at = child(pin, "at")
                dx, dy = float(at[1]), float(at[2])
                pin_positions[(ref, number)] = (
                    round(sx + math.cos(angle) * dx - math.sin(angle) * dy, 6),
                    round(sy - math.sin(angle) * dx - math.cos(angle) * dy, 6),
                )
                direction = math.radians(float(at[3]) + rotation)
                pin_directions[(ref, number)] = (
                    -math.cos(direction),
                    math.sin(direction),
                )
                node.append([A("pin"), number, uid(f"pin:{ref}:{number}")])
        node.append(
            [
                A("instances"),
                [
                    A("project"),
                    "sensor-control",
                    [A("path"), "/" + root_id, [A("reference"), ref], [A("unit"), 1]],
                ],
            ]
        )
        result.append(node)

    serial = 0

    def wire(*points):
        nonlocal serial
        for start, end in zip(points, points[1:]):  # noqa: RUF007 -- KiCad Python 3.9.
            if start == end:
                continue
            serial += 1
            result.append(
                [
                    A("wire"),
                    [A("pts"), [A("xy"), *start], [A("xy"), *end]],
                    [A("stroke"), [A("width"), 0.1524], [A("type"), A("default")]],
                    uid("wire:" + str(serial)),
                ]
            )

    def label(net, at, direction=(1, 0)):
        nonlocal serial
        serial += 1
        vertical = abs(direction[1]) > 0.5
        angle = 90 if vertical else 0
        justification = (
            ["right", "bottom"] if direction[0] < -0.5 else ["left", "bottom"]
        )
        result.append(
            [
                A("global_label"),
                net,
                [A("shape"), A("bidirectional")],
                [A("at"), *at, angle],
                effects(1.0, justification),
                uid("label:" + str(serial)),
            ]
        )

    def junction(at):
        result.append(
            [
                A("junction"),
                [A("at"), *at],
                [A("diameter"), 0.762],
                [A("color"), 0, 0, 0, 0],
                uid("junction:" + repr(at)),
            ]
        )

    custom = {("U2", str(n)) for n in (1, 2, 3)}
    custom |= {
        (ref, str(n)) for ref in ("C1", "C2", "C3", "C4", "C5", "C6") for n in (1, 2)
    }
    custom |= {
        ("R1", "2"),
        ("C7", "1"),
        ("R5", "2"),
        ("D1", "2"),
        ("R3", "2"),
        ("R4", "2"),
        ("J3", "2"),
        ("J3", "3"),
        ("R6", "1"),
        ("R6", "2"),
        ("R7", "1"),
        ("J5", "2"),
    }
    for index in range(2):
        if f"J{6 + index}" in parts:
            custom |= {
                (f"J{6 + index}", "2"),
                (f"R{8 + index}", "1"),
                (f"R{8 + index}", "2"),
                (f"C{8 + index}", "1"),
            }
    occupied = {}
    for part in design["parts"]:
        for pin in part["pins"]:
            key = (part["reference"], pin["number"])
            if key not in pin_positions or key in custom:
                continue
            x, y = pin_positions[key]
            if (x, y) in occupied:
                if occupied[(x, y)] != pin["net"]:
                    raise ValueError("Stacked symbol pins have different nets")
                continue
            occupied[(x, y)] = pin["net"]
            if pin["net"] is None:
                result.append(
                    [A("no_connect"), [A("at"), x, y], uid("nc:" + repr(key))]
                )
                continue
            direction = pin_directions[key]
            end = (round(x + 3.81 * direction[0], 6), round(y + 3.81 * direction[1], 6))
            wire((x, y), end)
            label(pin["net"], end, direction)

    # Power regulator: physical signal path with one explicit common return bus.
    wire((48, 50), pin_positions[("U2", "3")])
    wire(pin_positions[("C1", "1")], (58, 50))
    junction((58, 50))
    label("5V", (48, 50), (-1, 0))
    wire(pin_positions[("U2", "2")], (110, 50))
    wire(pin_positions[("C2", "1")], (100, 50))
    junction((100, 50))
    label("3V3", (110, 50))
    wire((58, 72), (100, 72))
    for ref in ("C1", "C2"):
        px, _ = pin_positions[(ref, "2")]
        wire(pin_positions[(ref, "2")], (px, 72))
    wire(pin_positions[("U2", "1")], (78, 72))
    junction((78, 72))
    label("GND", (78, 72))

    wire(pin_positions[("R1", "2")], (175, 115))
    label("NRST", (175, 115))
    wire(pin_positions[("C7", "1")], (165, 115))
    junction((165, 115))
    for index in range(2):
        if f"J{6 + index}" not in parts:
            continue
        y = layout[f"R{8 + index}"][1]
        wire(
            pin_positions[(f"J{6 + index}", "2")], pin_positions[(f"R{8 + index}", "1")]
        )
        label(f"SENSOR{index}", (296, y))
        wire(pin_positions[(f"R{8 + index}", "2")], (355, y))
        label(f"ADC{index}", (355, y))
        wire(pin_positions[(f"C{8 + index}", "1")], (340, y))
        junction((340, y))
    for resistor, pin in (("R3", "2"), ("R4", "3")):
        start = pin_positions[(resistor, "2")]
        end = pin_positions[("J3", pin)]
        wire(start, (start[0], end[1]), end)
        label("I2C_SCL" if pin == "2" else "I2C_SDA", (start[0], end[1]), (-1, 0))
    wire((38, 210), (134, 210))
    label("3V3", (38, 210), (-1, 0))
    wire((38, 235), (134, 235))
    label("GND", (38, 235), (-1, 0))
    for ref in ("C3", "C4", "C5", "C6"):
        x = layout[ref][0]
        wire(pin_positions[(ref, "1")], (x, 210))
        wire(pin_positions[(ref, "2")], (x, 235))
        if x not in (38, 134):
            junction((x, 210))
            junction((x, 235))
    wire(pin_positions[("R5", "2")], pin_positions[("D1", "2")])
    label("LED_A", (207, 222))
    wire((337, 221), pin_positions[("R6", "1")])
    label("CONTROL", (337, 221), (-1, 0))
    wire(pin_positions[("R7", "1")], (340, 221))
    junction((340, 221))
    wire(pin_positions[("R6", "2")], pin_positions[("J5", "2")])
    label("CONTROL_OUT", (366, 221))

    for value, x, y, size in [
        ("5 V regulated input / 3.3 V rail", 21, 78, 1.1),
        ("ADC range: 0-3.0 V; common ground", 270, 32, 1.1),
        ("Source resistance <=100 ohm", 270, 36, 1.1),
        ("C3: VDD1   C4: VDD17", 22, 245, 1.1),
        ("C5 10n + C6 1u: VDDA5", 22, 250, 1.1),
        ("Boot from Flash / internal HSI", 136, 160, 1.0),
        ("LED sinks current on PB5", 180, 246, 1.1),
        ("3.3 V logic only / <=2 mA", 334, 245, 1.0),
        ("UART: 3.3 V logic levels", 270, 180, 1.0),
        ("I2C: 100 kHz / <=100 pF", 335, 180, 1.0),
        ("J1 / 5V INPUT", 21, 36, 1.1),
        ("J2 / UART", 279, 138, 1.1),
        ("J3 / I2C", 371, 138, 1.1),
        ("J4 / SWD", 272, 207, 1.1),
    ]:
        text(value, x, y, size)
    # External source flags are schematic-only. They add no physical parts.
    for index, net in enumerate(("5V", "GND")):
        x, y = 40 + 45 * index, 91
        ref = "#FLG0" + str(index + 1)
        result.append(
            [
                A("symbol"),
                [A("lib_id"), "BoardFactory:PWR_FLAG"],
                [A("at"), x, y, 0],
                [A("unit"), 1],
                [A("in_bom"), A("no")],
                [A("on_board"), A("no")],
                uid(ref),
                [
                    A("property"),
                    "Reference",
                    ref,
                    [A("at"), x, y, 0],
                    effects(1.0, hidden=True),
                ],
                [
                    A("property"),
                    "Value",
                    "PWR_FLAG",
                    [A("at"), x, y - 3.81, 0],
                    effects(),
                ],
                [A("pin"), "1", uid(ref + ":pin")],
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
        label(net, (x, y))

    # All instance/wire anchors share KiCad's 50 mil electrical grid. Cached
    # library geometry remains byte-for-byte native geometry.
    def snap(node):
        if not isinstance(node, list) or not node:
            return
        if node[0] in ("at", "xy", "start", "end") and len(node) >= 3:
            node[1:3] = [round(round(float(v) / 1.27) * 1.27, 6) for v in node[1:3]]
        for value in node[1:]:
            snap(value)

    for node in result[1:]:
        if node[0] != "lib_symbols":
            snap(node)
    (destination / "sensor-control.kicad_sch").write_text(dumps(result) + "\n")
    return root_id, instances
