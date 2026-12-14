"""Pad-local native copper, legible native annotations and measured board readback.

Runs in KiCad's bundled Python 3.9. No raster or SVG illustration is substituted
for the actual board. All measurements below come from pcbnew's native objects.
"""

import math

COMPACT_PIN_ALIASES = {
    "UART_TX": "TX",
    "UART_RX": "RX",
    "I2C_SCL": "SCL",
    "I2C_SDA": "SDA",
    "SWDIO": "DIO",
    "SWCLK": "CLK",
    "NRST": "RST",
    "CONTROL_OUT": "OUT",
    "SENSOR0": "IN0",
    "SENSOR1": "IN1",
}


def connector_label(number, net, compact):
    """Printed connector aliases never rename an electrical net or pad."""
    return COMPACT_PIN_ALIASES.get(net, net) if compact else number + " " + net


def _bbox(item, pcb):
    box = item.GetBoundingBox()
    return [
        pcb.ToMM(v)
        for v in (box.GetLeft(), box.GetTop(), box.GetRight(), box.GetBottom())
    ]


def _intersects(first, second, margin=0):
    return not (
        first[2] + margin <= second[0]
        or second[2] + margin <= first[0]
        or first[3] + margin <= second[1]
        or second[3] + margin <= first[1]
    )


def courtyard(footprint, pcb):
    points = []
    for graphic in footprint.GraphicalItems():
        if graphic.GetLayer() == pcb.F_CrtYd:
            if graphic.GetShape() == pcb.SHAPE_T_CIRCLE:
                center, radius = graphic.GetCenter(), graphic.GetRadius()
                points.extend(
                    (
                        pcb.VECTOR2I(center.x - radius, center.y - radius),
                        pcb.VECTOR2I(center.x + radius, center.y + radius),
                    )
                )
            else:
                points.extend((graphic.GetStart(), graphic.GetEnd()))
    if not points:
        raise ValueError("Missing native courtyard: " + footprint.GetReference())
    return [
        min(pcb.ToMM(p.x) for p in points),
        min(pcb.ToMM(p.y) for p in points),
        max(pcb.ToMM(p.x) for p in points),
        max(pcb.ToMM(p.y) for p in points),
    ]


def add_annotations(board, design, point):
    import pcbnew as pcb

    footprints = {fp.GetReference(): fp for fp in board.GetFootprints()}
    courtyards = {
        ref: courtyard(fp, pcb)
        for ref, fp in footprints.items()
        if not ref.startswith("H")
    }
    geometry = design["geometry"]
    width, height = geometry["width_mm"], geometry["height_mm"]
    cx, cy = width / 2, height / 2
    compact = width < 80 or height < 55
    origin = point(0, height)
    limits = [
        pcb.ToMM(origin.x) + 0.6,
        pcb.ToMM(origin.y) + 0.6,
        pcb.ToMM(origin.x) + width - 0.6,
        pcb.ToMM(origin.y) + height - 0.6,
    ]
    reserved = []

    def configure(item, value, position, size=0.8, angle=0):
        item.SetText(value)
        item.SetLayer(pcb.F_SilkS)
        item.SetTextSize(pcb.VECTOR2I(pcb.FromMM(size), pcb.FromMM(size)))
        item.SetTextThickness(pcb.FromMM(0.12 if size < 1.2 else 0.18))
        item.SetTextAngle(pcb.EDA_ANGLE(angle, pcb.DEGREES_T))
        item.SetPosition(point(*position))
        item.SetVisible(True)

    def text(value, position, size=0.8, angle=0):
        item = pcb.PCB_TEXT(board)
        configure(item, value, position, size, angle)
        board.Add(item)
        reserved.append(_bbox(item, pcb))
        return item

    names = {
        "J1": "5V INPUT",
        "J2": "UART",
        "J3": "I2C",
        "J4": "SWD",
        "J5": "LOGIC",
        "J6": "ANALOG 0",
        "J7": "ANALOG 1",
    }
    placements = {p["reference"]: p for p in geometry["placements"]}
    for part in design["parts"]:
        ref = part["reference"]
        if not ref.startswith("J"):
            continue
        fp = footprints[ref]
        placement = placements[ref]
        if compact:
            px, py = placement["x_mm"], placement["y_mm"]
            references = {
                "J1": ((11, height - 1.3), 0),
                "J3": ((px + 1, height - 1.3), 0),
                "J4": ((px + 1, height - 1.3), 0),
                "J2": ((px, py + 3), 0),
                "J5": ((px - 2.54, 1.3), 0),
                "J6": ((1.3, py - 2.54), 90),
                "J7": ((1.3, py - 2.54), 90),
            }
            ref_position, ref_angle = references[ref]
            configure(fp.Reference(), ref, ref_position, angle=ref_angle)
            reserved.append(_bbox(fp.Reference(), pcb))
            for pad in fp.Pads():
                number = pad.GetNumber()
                pin = next(p for p in part["pins"] if p["number"] == number)
                label = connector_label(number, pin["net"], True)
                x = pcb.ToMM(pad.GetPosition().x) - geometry["kicad_origin"]["x_mm"]
                y = geometry["kicad_origin"]["y_mm"] - pcb.ToMM(pad.GetPosition().y)
                if ref == "J1":
                    position, angle = (
                        ((10.5 if number == "1" else 16.5), height - 7.1),
                        0,
                    )
                elif ref in ("J3", "J4"):
                    position, angle = (x, height - 8.0), 90
                elif ref == "J5":
                    position, angle = (x, 10.5), 90
                elif ref == "J2":
                    position, angle = (width - 10, y), 0
                else:
                    position, angle = (9, y), 0
                text(label, position, angle=angle)
            title, position = {
                "J1": ("5V IN", (16.5, height - 1.3)),
                "J3": ("I2C", (px + 6, height - 1.3)),
                "J4": ("SWD", (px + 7, height - 1.3)),
                "J2": ("UART", (width - 10, py + 3)),
                "J5": ("OUT", (px - 2.54, 15)),
                "J6": ("AIN0", (8.5, py + 3 if py >= cy else py - 9)),
                "J7": ("AIN1", (8.5, py + 3 if py >= cy else py - 9)),
            }[ref]
            text(title, position)
            continue
        if ref in ("J3", "J4"):
            ref_position = (
                placement["x_mm"] + 1.27 * (len(part["pins"]) - 1),
                height - 1.2,
            )
        elif ref == "J5":
            ref_position = (placement["x_mm"] - 2.54, 1.2)
        else:
            ref_position = (placement["x_mm"], placement["y_mm"] + 3.0)
        configure(fp.Reference(), ref, ref_position)
        reserved.append(_bbox(fp.Reference(), pcb))
        for pad in fp.Pads():
            pin = next(p for p in part["pins"] if p["number"] == pad.GetNumber())
            label = pin["number"] + " " + pin["net"]
            px = pcb.ToMM(pad.GetPosition().x) - geometry["kicad_origin"]["x_mm"]
            py = geometry["kicad_origin"]["y_mm"] - pcb.ToMM(pad.GetPosition().y)
            if ref in ("J3", "J4"):
                position, angle = (px, height - 10), 90
            elif ref == "J5":
                position, angle = (px, 11.5), 90
            elif ref == "J2":
                position, angle = (width - 10, py), 0
            elif ref == "J1":
                position, angle = (8.25, py), 0
            else:
                position, angle = (10.5, py), 0
            text(label, position, angle=angle)
        # Connector function is part of the printed native board, not a UI label.
        if ref in ("J3", "J4"):
            text(names[ref], (ref_position[0], height - 15), 0.9)
        elif ref == "J5":
            text(names[ref], (cx + 11.46, 18.5), 0.9)
        elif ref == "J2":
            text(names[ref], (width - 10, placement["y_mm"] + 3.0), 0.9)
        else:
            text(names[ref], (11, placement["y_mm"] + 3.0), 0.9)
    if compact:
        text("ONYXUN | STM32F030", (23, 6.5), 0.9)
        text("SENSOR / CONTROL", (23, 4.3), 0.8)
        text("v3 / " + design["revision"][:11], (23, 2.1), 0.8)
    else:
        text("ONYXUN", (23, 8), 1.5)
        text("STM32 SENSOR / CONTROL", (27, 5), 1.0)
        text("LAYOUT v3  /  " + design["revision"][:11], (27, 2.3), 0.8)
        text("5V > 3V3", (16, height - 8.0), 0.9)

    def available(box):
        return (
            box[0] >= limits[0]
            and box[1] >= limits[1]
            and box[2] <= limits[2]
            and box[3] <= limits[3]
            and not any(_intersects(box, bound, 0.12) for bound in courtyards.values())
            and not any(_intersects(box, bound, 0.15) for bound in reserved)
        )

    # Put each reference outside actual package/courtyard/pads. The deterministic
    # search is deliberately bounded; overcrowding is an authoring failure.
    preferred = {
        "C3": (cx - 10.15, cy + 4.3),
        "C5": (cx - 9.2, cy + 2.0),
        "C6": (cx - 6.45, cy - 5.8),
    }
    for index in range(2):
        ref = "C" + str(8 + index)
        if ref in placements:
            preferred[ref] = (
                (cx - 11.5, cy + 0.9)
                if placements[ref]["y_mm"] > cy - 2
                else (cx - 9.4, cy - 5.25)
            )
            preferred["R" + str(8 + index)] = (cx - 17.4, placements[ref]["y_mm"])
    for ref, fp in sorted(
        footprints.items(), key=lambda item: (not item[0].startswith("U"), item[0])
    ):
        fp.Value().SetVisible(False)
        if ref.startswith(("J", "H")):
            if ref.startswith("H"):
                fp.Reference().SetVisible(False)
            continue
        item = fp.Reference()
        x0, y0, x1, y1 = courtyards[ref]
        center_x, center_y = (x0 + x1) / 2, (y0 + y1) / 2
        configure(item, ref, (0, 0))
        if ref in preferred:
            item.SetPosition(point(*preferred[ref]))
            if available(_bbox(item, pcb)):
                reserved.append(_bbox(item, pcb))
                continue
        for offset in (0.65, 0.85, 1.05, 1.35, 1.75, 2.25, 2.75, 3.25):
            candidates = [
                (center_x, y0 - offset),
                (center_x, y1 + offset),
                (x0 - offset - 0.55, center_y),
                (x1 + offset + 0.55, center_y),
            ]
            for x, y in candidates:
                item.SetPosition(pcb.VECTOR2I(pcb.FromMM(x), pcb.FromMM(y)))
                box = _bbox(item, pcb)
                if available(box):
                    reserved.append(box)
                    break
            else:
                continue
            break
        else:
            raise ValueError("No readable silkscreen position for " + ref)


def add_local_copper(board):
    """Lock short VDD/VDDA connections and provide local ground-plane vias."""
    import pcbnew as pcb

    fps = {fp.GetReference(): fp for fp in board.GetFootprints()}

    def pad(ref, number):
        return next(p for p in fps[ref].Pads() if p.GetNumber() == number)

    def track(start, end, net):
        item = pcb.PCB_TRACK(board)
        item.SetStart(start)
        item.SetEnd(end)
        item.SetLayer(pcb.F_Cu)
        item.SetWidth(pcb.FromMM(0.25))
        item.SetNetCode(net)
        item.SetLocked(True)
        board.Add(item)

    for ref, number in (("C3", "1"), ("C4", "17"), ("C5", "5")):
        source, target = pad(ref, "1"), pad("U1", number)
        start, end = source.GetPosition(), target.GetPosition()
        dx, dy = end.x - start.x, end.y - start.y
        # Complete the 45-degree jog outside the LQFP pad field, then enter
        # horizontally at the exact pad Y. A jog at the pin would clip NRST.
        elbow = pcb.VECTOR2I(start.x + (1 if dx > 0 else -1) * abs(dy), end.y)
        if elbow != start:
            track(start, elbow, source.GetNetCode())
        if elbow != end:
            track(elbow, end, source.GetNetCode())
    source, target = pad("C6", "1"), pad("U1", "5")
    start, end = source.GetPosition(), target.GetPosition()
    stop = pcb.VECTOR2I(start.x, end.y + pcb.FromMM(0.5))
    elbow = pcb.VECTOR2I(start.x + pcb.FromMM(0.5), end.y)
    track(start, stop, source.GetNetCode())
    track(stop, elbow, source.GetNetCode())
    track(elbow, end, source.GetNetCode())
    for ref, number, dx, dy in (
        ("C3", "2", 0, -1.2),
        ("C4", "2", 1.2, 0),
        ("C5", "2", -1.2, 0),
        ("C6", "2", 1.2, 0),
        ("U1", "32", -0.5, -1.625),
        ("U1", "16", 0, 1.45),
    ):
        source = pad(ref, number)
        start = source.GetPosition()
        end = pcb.VECTOR2I(start.x + pcb.FromMM(dx), start.y + pcb.FromMM(dy))
        if dx and dy:
            if abs(dx) < abs(dy):
                elbow = pcb.VECTOR2I(
                    end.x, start.y + (1 if dy > 0 else -1) * abs(end.x - start.x)
                )
            else:
                elbow = pcb.VECTOR2I(
                    end.x + (1 if dx < 0 else -1) * abs(end.y - start.y), start.y
                )
            track(start, elbow, source.GetNetCode())
            track(elbow, end, source.GetNetCode())
        else:
            track(start, end, source.GetNetCode())
        via = pcb.PCB_VIA(board)
        via.SetPosition(end)
        via.SetWidth(pcb.FromMM(0.7))
        via.SetDrill(pcb.FromMM(0.3))
        via.SetViaType(pcb.VIATYPE_THROUGH)
        via.SetLayerPair(pcb.F_Cu, pcb.B_Cu)
        via.SetNetCode(source.GetNetCode())
        via.SetLocked(True)
        board.Add(via)


def inspect_board(board):
    import pcbnew as pcb

    footprints = []
    for fp in sorted(board.GetFootprints(), key=lambda f: f.GetReference()):
        footprints.append(
            {
                "reference": fp.GetReference(),
                "footprint": str(fp.GetFPID().GetLibNickname())
                + ":"
                + str(fp.GetFPID().GetLibItemName()),
                "position_mm": [
                    pcb.ToMM(fp.GetPosition().x),
                    pcb.ToMM(fp.GetPosition().y),
                ],
                "rotation_deg": fp.GetOrientationDegrees(),
                "courtyard_mm": courtyard(fp, pcb),
                "pads": [
                    {
                        "number": p.GetNumber(),
                        "net": p.GetNetname(),
                        "rectangular": p.GetShape() == pcb.PAD_SHAPE_RECT,
                        "position_mm": [
                            pcb.ToMM(p.GetPosition().x),
                            pcb.ToMM(p.GetPosition().y),
                        ],
                        "bounds_mm": _bbox(p, pcb),
                    }
                    for p in fp.Pads()
                ],
                "reference_text": {
                    "visible": fp.Reference().IsVisible(),
                    "text": fp.Reference().GetText(),
                    "bounds_mm": _bbox(fp.Reference(), pcb),
                    "size_mm": pcb.ToMM(fp.Reference().GetTextSize().x),
                    "stroke_mm": pcb.ToMM(fp.Reference().GetTextThickness()),
                },
            }
        )
    segments, vias, silk = [], [], []
    for item in board.GetTracks():
        if isinstance(item, pcb.PCB_VIA):
            vias.append(
                {
                    "net": item.GetNetname(),
                    "position_mm": [
                        pcb.ToMM(item.GetPosition().x),
                        pcb.ToMM(item.GetPosition().y),
                    ],
                }
            )
        else:
            start, end = item.GetStart(), item.GetEnd()
            segments.append(
                {
                    "net": item.GetNetname(),
                    "layer": board.GetLayerName(item.GetLayer()),
                    "start_mm": [pcb.ToMM(start.x), pcb.ToMM(start.y)],
                    "end_mm": [pcb.ToMM(end.x), pcb.ToMM(end.y)],
                    "length_mm": pcb.ToMM(item.GetLength()),
                    "width_mm": pcb.ToMM(item.GetWidth()),
                    "locked": item.IsLocked(),
                }
            )
    for item in board.GetDrawings():
        if item.GetLayer() == pcb.F_SilkS and isinstance(item, pcb.PCB_TEXT):
            silk.append(
                {
                    "text": item.GetText(),
                    "bounds_mm": _bbox(item, pcb),
                    "position_mm": [
                        pcb.ToMM(item.GetPosition().x),
                        pcb.ToMM(item.GetPosition().y),
                    ],
                    "size_mm": pcb.ToMM(item.GetTextSize().x),
                    "stroke_mm": pcb.ToMM(item.GetTextThickness()),
                }
            )
    non_45 = [
        s
        for s in segments
        if min(
            abs(
                math.degrees(
                    math.atan2(
                        s["end_mm"][1] - s["start_mm"][1],
                        s["end_mm"][0] - s["start_mm"][0],
                    )
                )
                % 45
            ),
            abs(
                45
                - (
                    math.degrees(
                        math.atan2(
                            s["end_mm"][1] - s["start_mm"][1],
                            s["end_mm"][0] - s["start_mm"][0],
                        )
                    )
                    % 45
                )
            ),
        )
        > 0.1
    ]
    return {
        "footprints": footprints,
        "segments": segments,
        "vias": vias,
        "silkscreen": silk,
        "routing": {
            "segment_count": len(segments),
            "total_length_mm": round(sum(s["length_mm"] for s in segments), 4),
            "via_count": len(vias),
            "non_45_segment_count": len(non_45),
        },
        "ground_plane_layers": sorted(
            {
                board.GetLayerName(z.GetLayer())
                for z in board.Zones()
                if z.GetNetname() == "GND"
            }
        ),
    }
