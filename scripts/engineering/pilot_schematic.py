"""Wired A4 schematic and source-bound inspection regions (KiCad Python 3.9)."""

import copy
import hashlib
import json
import math
import uuid
import xml.etree.ElementTree as ET

from pilot_sexpr import Atom as A
from pilot_sexpr import child, children, dumps, loads

REGION_GROUPS = (
    ("power", "01 / REGULATED POWER", ("U2", "J1", "C1", "C2")),
    ("reset-boot", "02 / RESET + BOOT", ("R1", "C7", "R2")),
    ("controller", "03 / STM32F030K6", ("U1",)),
    ("analog", "04 / ANALOG INPUTS", ("J6", "R8", "C8", "J7", "R9", "C9")),
    ("serial", "05 / UART + I2C", ("J2", "J3", "R3", "R4")),
    ("decoupling", "06 / LOCAL DECOUPLING", ("C3", "C4", "C5", "C6")),
    ("indicator", "07 / ACTIVE-LOW LED", ("R5", "D1")),
    ("debug", "08 / SWD DEBUG", ("J4",)),
    ("control", "09 / LOGIC OUTPUT", ("R6", "R7", "J5")),
    ("mechanical", "MECHANICAL", ("H1", "H2", "H3", "H4")),
)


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
        [A("paper"), "A4"],
        [
            A("title_block"),
            [A("title"), "ONYXUN | STM32 sensor / control"],
            [A("rev"), design["revision"][:11]],
            [
                A("comment"),
                1,
                "5 V regulated / 3.3 V I/O / physical tests pending",
            ],
            [A("comment"), 2, "Full design revision: " + design["revision"]],
        ],
        [A("lib_symbols"), *cache],
    ]
    instances, pin_positions, pin_directions = {}, {}, {}
    # Symbol positions are a functional drawing, independent of PCB placement.
    # Series resistors are horizontal; shunt capacitors and pulls are vertical.
    layout = {
        "U1": (147.32, 64.77, 0),
        "U2": (60.96, 33.02, 0),
        "J1": (35.56, 30.48, 0),
        "C1": (43.18, 43.18, 0),
        "C2": (81.28, 43.18, 0),
        "C3": (27.94, 134.62, 0),
        "C4": (48.26, 134.62, 0),
        "C5": (68.58, 134.62, 0),
        "C6": (88.9, 134.62, 0),
        "R1": (30.48, 83.82, 90),
        "C7": (57.15, 88.9, 0),
        "R2": (83.82, 87.63, 0),
        "J2": (219.71, 125.73, 0),
        "J3": (276.86, 125.73, 0),
        "R3": (254, 115.57, 0),
        "R4": (240.03, 115.57, 0),
        "J4": (35.56, 184.15, 0),
        "R5": (130.81, 135.89, 90),
        "D1": (165.1, 135.89, 180),
        "R6": (99.06, 179.07, 90),
        "R7": (87.63, 182.88, 0),
        "J5": (154.94, 179.07, 0),
        "J6": (207.01, 36.83, 180),
        "R8": (237.49, 36.83, 90),
        "C8": (261.62, 43.18, 0),
        "J7": (207.01, 69.85, 180),
        "R9": (237.49, 69.85, 90),
        "C9": (261.62, 76.2, 0),
        "H1": (222.25, 160.02, 0),
        "H2": (237.49, 160.02, 0),
        "H3": (252.73, 160.02, 0),
        "H4": (267.97, 160.02, 0),
    }

    def uid(value):
        return [A("uuid"), identifier(design, value)]

    def effects(size=1.27, justify=None, hidden=False):
        value = [A("effects"), [A("font"), [A("size"), size, size]]]
        if justify:
            value.append([A("justify"), *[A(j) for j in justify]])
        if hidden:
            value.append([A("hide"), A("yes")])
        return value

    def text(value, x, y, size=1.27):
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
        ("01 / REGULATED POWER", (14, 14, 103, 56)),
        ("02 / RESET + BOOT", (14, 64, 103, 105)),
        ("03 / STM32F030K6", (109, 14, 191, 108)),
        ("04 / ANALOG INPUTS", (197, 14, 283, 93)),
        ("05 / UART + I2C", (197, 99, 283, 151)),
        ("06 / LOCAL DECOUPLING", (14, 110, 103, 157)),
        ("07 / ACTIVE-LOW LED", (109, 114, 191, 155)),
        ("08 / SWD DEBUG", (14, 164, 60, 198)),
        ("09 / LOGIC OUTPUT", (65, 164, 171, 198)),
        ("MECHANICAL", (197, 155, 283, 165)),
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
        elif ref.startswith("H"):
            reference_at, value_at = (sx + 5.08, sy), (sx, sy)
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
            ("Value", part["value"], value_at, ref.startswith(("J", "H"))),
            ("Footprint", part["footprint"], (sx, sy), True),
            ("Datasheet", "", (sx, sy), True),
            ("MPN", part["manufacturer_part_number"] or "", (sx, sy), True),
        ]:
            justification = (
                ["left"]
                if (
                    (ref.startswith(("C", "R")) and not rotation) or ref.startswith("H")
                )
                and field in ("Reference", "Value")
                else None
            )
            node.append(
                [
                    A("property"),
                    field,
                    value,
                    [A("at"), *position, rotation % 180],
                    effects(1.27, justification, hidden),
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
        # Global-label text is vertically centered inside its native hexagon.
        # Right justification also makes a vertical label extend downwards.
        justification = (
            ["right"] if direction[0] < -0.5 or direction[1] > 0.5 else ["left"]
        )
        result.append(
            [
                A("global_label"),
                net,
                [A("shape"), A("bidirectional")],
                [A("at"), *at, angle],
                effects(1.27, justification),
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
        ("R7", "2"),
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
    wire((43.18, 33.02), pin_positions[("U2", "3")])
    wire(pin_positions[("C1", "1")], (43.18, 33.02))
    junction((43.18, 33.02))
    label("5V", (43.18, 33.02), (-1, 0))
    wire(pin_positions[("U2", "2")], (91.44, 33.02))
    wire(pin_positions[("C2", "1")], (81.28, 33.02))
    junction((81.28, 33.02))
    label("3V3", (91.44, 33.02))
    wire((43.18, 50.8), (81.28, 50.8))
    for ref in ("C1", "C2"):
        px, _ = pin_positions[(ref, "2")]
        wire(pin_positions[(ref, "2")], (px, 50.8))
    wire(pin_positions[("U2", "1")], (60.96, 50.8))
    junction((60.96, 50.8))
    # A label extends away from its wire; copper-colored lines must not cross text.
    label("GND", (60.96, 46.99))

    wire(pin_positions[("R1", "2")], (68.58, 83.82))
    label("NRST", (68.58, 83.82))
    wire(pin_positions[("C7", "1")], (57.15, 83.82))
    junction((57.15, 83.82))
    for index in range(2):
        if f"J{6 + index}" not in parts:
            continue
        y = layout[f"R{8 + index}"][1]
        wire(
            pin_positions[(f"J{6 + index}", "2")], pin_positions[(f"R{8 + index}", "1")]
        )
        wire((226.06, y), (226.06, y + 7.62))
        junction((226.06, y))
        label(f"SENSOR{index}", (226.06, y + 7.62), (-1, 0))
        wire(pin_positions[(f"R{8 + index}", "2")], (274.32, y))
        label(f"ADC{index}", (274.32, y))
        wire(pin_positions[(f"C{8 + index}", "1")], (261.62, y))
        junction((261.62, y))
    for resistor, pin in (("R3", "2"), ("R4", "3")):
        start = pin_positions[(resistor, "2")]
        end = pin_positions[("J3", pin)]
        wire(start, (start[0], end[1]), end)
        label("I2C_SCL" if pin == "2" else "I2C_SDA", (start[0], end[1]), (-1, 0))
    wire((27.94, 123.19), (88.9, 123.19))
    label("3V3", (27.94, 123.19), (-1, 0))
    wire((27.94, 142.24), (88.9, 142.24))
    label("GND", (27.94, 142.24), (-1, 0))
    for ref in ("C3", "C4", "C5", "C6"):
        x = layout[ref][0]
        wire(pin_positions[(ref, "1")], (x, 123.19))
        wire(pin_positions[(ref, "2")], (x, 142.24))
        if x not in (27.94, 88.9):
            junction((x, 123.19))
            junction((x, 142.24))
    wire(pin_positions[("R5", "2")], pin_positions[("D1", "2")])
    wire((146.05, 135.89), (146.05, 142.24))
    junction((146.05, 135.89))
    label("LED_A", (146.05, 142.24))
    wire((83.82, 179.07), pin_positions[("R6", "1")])
    label("CONTROL", (83.82, 179.07), (-1, 0))
    wire(pin_positions[("R7", "1")], (87.63, 179.07))
    junction((87.63, 179.07))
    wire(pin_positions[("R7", "2")], (87.63, 189.23))
    label("GND", (87.63, 189.23), (0, 1))
    wire(pin_positions[("R6", "2")], pin_positions[("J5", "2")])
    wire((127, 179.07), (127, 187.96))
    junction((127, 179.07))
    label("CONTROL_OUT", (127, 187.96))

    for value, x, y, size in [
        ("0-3.0 V | Rsource <=100 ohm", 201, 25.4, 1.27),
        ("C3: VDD1 / C4: VDD17", 18, 149.86, 1.27),
        ("C5 10n + C6 1u: VDDA5", 18, 153.67, 1.27),
        ("Active low / PB5", 114, 148.59, 1.27),
        ("3.3 V / <=2 mA", 68, 194.31, 1.27),
        ("3.3 V UART | I2C 100 kHz", 201, 148.59, 1.27),
    ]:
        text(value, x, y, size)
    # External source flags are schematic-only. They add no physical parts.
    for index, net in enumerate(("5V", "GND")):
        x, y = (20.32, 52.07) if index == 0 else (95.25, 52.07)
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
                    effects(1.27, hidden=True),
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


def write_layout_index(design, schematic_path, svg_path, destination):
    """Read delivered native geometry; navigation never changes the SVG bytes."""
    source_bytes, preview_bytes = schematic_path.read_bytes(), svg_path.read_bytes()
    source = loads(source_bytes.decode("utf-8"))
    svg = ET.fromstring(preview_bytes)
    view_box = [float(v) for v in svg.attrib["viewBox"].replace(",", " ").split()]
    if len(view_box) != 4 or not all(math.isfinite(v) for v in view_box):
        raise ValueError("Invalid native SVG inspection bounds")
    if view_box[2] <= 0 or view_box[3] <= 0:
        raise ValueError("Empty native SVG inspection bounds")
    rectangles = {
        child(rectangle, "uuid")[1]: rectangle
        for rectangle in children(source, "rectangle")
    }
    symbols = {
        next(p[2] for p in children(node, "property") if p[1] == "Reference"): node
        for node in children(source, "symbol")
    }
    parts = {p["reference"] for p in design["parts"]}
    regions = []
    for region_id, title, references in REGION_GROUPS:
        rectangle = rectangles.get(identifier(design, "frame:" + title))
        if rectangle is None:
            raise ValueError("Missing native functional frame: " + title)
        start, end = child(rectangle, "start"), child(rectangle, "end")
        bounds = [float(start[1]), float(start[2])]
        bounds.extend([float(end[1]) - bounds[0], float(end[2]) - bounds[1]])
        actual_refs = [ref for ref in references if ref in parts and ref in symbols]
        if not actual_refs:
            raise ValueError("Empty native functional group: " + title)
        regions.append(
            {
                "id": region_id,
                "title": title,
                "bounds": bounds,
                "references": actual_refs,
            }
        )
    # A 32-pin symbol needs a full overview and two readable pin-bank views.
    # These windows follow the actual symbol anchor, not frontend coordinates.
    mcu = child(symbols["U1"], "at")
    mx, my = float(mcu[1]), float(mcu[2])
    regions[3:3] = [
        {
            "id": "controller-inputs",
            "title": "STM32 / supplies and analog pins",
            "bounds": [mx - 27.94, my - 39.37, 64.77, 39.37],
            "references": ["U1"],
        },
        {
            "id": "controller-outputs",
            "title": "STM32 / communication and debug pins",
            "bounds": [mx - 27.94, my - 7.62, 64.77, 43.18],
            "references": ["U1"],
        },
    ]
    for region in regions:
        x, y, width, height = region["bounds"]
        if not (
            all(math.isfinite(v) for v in region["bounds"])
            and width > 0
            and height > 0
            and x >= view_box[0]
            and y >= view_box[1]
            and x + width <= view_box[0] + view_box[2]
            and y + height <= view_box[1] + view_box[3]
        ):
            raise ValueError("Native schematic region exceeds SVG bounds")
    index = {
        "schema_version": 1,
        "design_revision": design["revision"],
        "preview_sha256": hashlib.sha256(preview_bytes).hexdigest(),
        "schematic_sha256": hashlib.sha256(source_bytes).hexdigest(),
        "paper": child(source, "paper")[1],
        "view_box": view_box,
        "default_region_id": "power",
        "regions": regions,
    }
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(json.dumps(index, indent=2, allow_nan=False) + "\n")
    return index
