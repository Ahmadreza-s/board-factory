"""Reject physically careless layouts independently of native ERC/DRC success.

The KiCad subprocess reads the final PCB. This policy consumes that measured
geometry and topology, never assumes that the model was actually authored.
Distances are pad-centre or courtyard-boundary distances as explicitly named.
They are engineering layout criteria, not EMC/ESD or physical qualification.
"""

import heapq
import itertools
import math
import sys
from collections import Counter, defaultdict

from .config import ROOT, file_hash

POLICY_ID = "stm32-layout-v3"
LIMITS = {
    "courtyard_gap_mm": 0.25,
    "component_to_edge_mm": 1.0,
    "mount_access_radius_mm": 3.0,
    "header_anchor_to_edge_mm": 4.5,
    "silk_text_mm": 0.8,
    "silk_stroke_mm": 0.12,
    "critical_top_route_mm": 4.0,
}


def rectangle_gap(first, second):
    return math.hypot(
        max(first[0] - second[2], second[0] - first[2], 0),
        max(first[1] - second[3], second[1] - first[3], 0),
    )


def _overlap(first, second):
    return (
        first[0] < second[2]
        and second[0] < first[2]
        and first[1] < second[3]
        and second[1] < first[3]
    )


def _point_rectangle_distance(point, rectangle):
    return math.hypot(
        max(rectangle[0] - point[0], point[0] - rectangle[2], 0),
        max(rectangle[1] - point[1], point[1] - rectangle[3], 0),
    )


def top_route_length(segments, net, start, end):
    """Shortest actual F.Cu track path; never grants an edge through a plane/via."""

    def key(point):
        return tuple(round(v, 5) for v in point)

    traces = [s for s in segments if s["net"] == net and s["layer"] == "F.Cu"]
    nodes = {key(p) for s in traces for p in (s["start_mm"], s["end_mm"])} | {
        key(start),
        key(end),
    }
    graph = defaultdict(list)
    for segment in traces:
        first, last = key(segment["start_mm"]), key(segment["end_mm"])
        length = math.dist(first, last)
        on_segment = [
            p
            for p in nodes
            if abs(math.dist(first, p) + math.dist(p, last) - length) < 1e-5
        ]
        on_segment.sort(key=lambda p: math.dist(first, p))
        for a, b in itertools.pairwise(on_segment):
            cost = math.dist(a, b)
            graph[a].append((b, cost))
            graph[b].append((a, cost))
    distance = {key(start): 0.0}
    pending = [(0.0, key(start))]
    while pending:
        cost, node = heapq.heappop(pending)
        if cost > distance[node] + 1e-9:
            continue
        if node == key(end):
            return round(cost, 5)
        for target, length in graph[node]:
            candidate = cost + length
            if candidate < distance.get(target, math.inf):
                distance[target] = candidate
                heapq.heappush(pending, (candidate, target))
    return None


def schematic_composition(path):
    from kicad_data import child, children, parse_sexpr, property_value

    schematic = parse_sexpr(path.read_text())
    sections = [
        item[1]
        for item in children(schematic, "text")
        if item[1][:2].isdigit() and item[1][2:5] == " / "
    ]
    groups = {
        "power": ("U2", "J1", "C1", "C2"),
        "reset_boot": ("R1", "C7", "R2"),
        "mcu": ("U1",),
        "analog": ("J6", "R8", "C8", "J7", "R9", "C9"),
        "serial_buses": ("J2", "J3", "R3", "R4"),
        "decoupling": ("C3", "C4", "C5", "C6"),
        "led": ("R5", "D1"),
        "debug": ("J4",),
        "control": ("R6", "R7", "J5"),
    }
    positions = {
        property_value(node, "Reference"): [float(v) for v in child(node, "at")[1:3]]
        for node in children(schematic, "symbol")
    }
    group_positions = {
        name: {ref: positions[ref] for ref in refs if ref in positions}
        for name, refs in groups.items()
    }
    return {
        "paper": child(schematic, "paper")[1],
        "functional_sections": sections,
        "functional_groups": group_positions,
        "wire_count": len(children(schematic, "wire")),
        "junction_count": len(children(schematic, "junction")),
        "physical_symbol_count": sum(not ref.startswith("#") for ref in positions),
    }


def measure_layout(design, measured, pcb, schematic):
    """Return evidence and every failure, including for before/after comparisons."""
    sys.path.insert(0, str(ROOT / "scripts/engineering"))
    from pilot_board import connector_label

    failures = []
    fps = {f["reference"]: f for f in measured["footprints"]}
    components = [f for ref, f in fps.items() if not ref.startswith("H")]
    geometry = design.geometry
    compact = geometry.width_mm < 80 or geometry.height_mm < 55
    origin = geometry.kicad_origin
    board_bounds = [
        origin.x_mm,
        origin.y_mm - geometry.height_mm,
        origin.x_mm + geometry.width_mm,
        origin.y_mm,
    ]

    def require(condition, message):
        if not condition:
            failures.append(message)

    def pad(ref, number):
        return next(p for p in fps[ref]["pads"] if p["number"] == number)

    require(
        set(fps) == {p.reference for p in design.parts},
        "Native part inventory differs from the model",
    )
    for placement in geometry.placements:
        native = fps[placement.reference]
        expected = [origin.x_mm + placement.x_mm, origin.y_mm - placement.y_mm]
        require(
            math.dist(native["position_mm"], expected) < 1e-5,
            "Native position differs from the accepted model: " + placement.reference,
        )
        require(
            abs((native["rotation_deg"] + placement.rotation_deg + 180) % 360 - 180)
            < 1e-5,
            "Native rotation differs from the accepted model: " + placement.reference,
        )
    pairs = [
        {
            "references": [first["reference"], second["reference"]],
            "gap_mm": round(
                rectangle_gap(first["courtyard_mm"], second["courtyard_mm"]), 6
            ),
        }
        for first, second in itertools.combinations(components, 2)
    ]
    overlaps = [row for row in pairs if row["gap_mm"] < 1e-6]
    tight = [row for row in pairs if row["gap_mm"] + 1e-5 < LIMITS["courtyard_gap_mm"]]
    require(not tight, "Component courtyard separation is below 0.25 mm")
    edge = []
    for fp in components:
        box = fp["courtyard_mm"]
        clearance = min(
            box[0] - board_bounds[0],
            box[1] - board_bounds[1],
            board_bounds[2] - box[2],
            board_bounds[3] - box[3],
        )
        edge.append({"reference": fp["reference"], "clearance_mm": round(clearance, 6)})
    require(
        min(row["clearance_mm"] for row in edge) >= LIMITS["component_to_edge_mm"],
        "A component courtyard is too close to the board edge",
    )
    mounting = [
        {
            "hole": ref,
            "reference": fp["reference"],
            "clearance_mm": round(
                _point_rectangle_distance(hole["position_mm"], fp["courtyard_mm"]), 6
            ),
        }
        for ref, hole in fps.items()
        if ref.startswith("H")
        for fp in components
    ]
    require(
        min(row["clearance_mm"] for row in mounting)
        >= LIMITS["mount_access_radius_mm"],
        "A component obstructs the M2.5 mounting screw access radius",
    )
    distances = []

    def distance(name, ref, number, target, target_pin, limit, critical=False):
        source_pad, target_pad = pad(ref, number), pad(target, target_pin)
        value = math.dist(source_pad["position_mm"], target_pad["position_mm"])
        require(
            source_pad["net"] == target_pad["net"],
            "Layout endpoints have different nets: " + name,
        )
        row = {
            "name": name,
            "source": {"reference": ref, "pad": number},
            "target": {"reference": target, "pad": target_pin},
            "net": source_pad["net"],
            "pad_distance_mm": round(value, 6),
            "limit_mm": limit,
        }
        require(value <= limit + 1e-5, "Pad locality exceeds its limit: " + name)
        if critical:
            route = top_route_length(
                measured["segments"],
                source_pad["net"],
                source_pad["position_mm"],
                target_pad["position_mm"],
            )
            row.update(
                top_route_length_mm=route,
                top_route_limit_mm=LIMITS["critical_top_route_mm"],
            )
            require(
                route is not None and route <= LIMITS["critical_top_route_mm"],
                "Critical supply lacks its short top-copper route: " + name,
            )
        distances.append(row)

    for ref, pin, limit in (
        ("C3", "1", 2.6),
        ("C4", "17", 2.6),
        ("C5", "5", 2.6),
        ("C6", "5", 3.0),
    ):
        distance("decoupling:" + ref, ref, "1", "U1", pin, limit, True)
    distance("regulator:input", "C1", "1", "U2", "3", 2.6)
    distance("regulator:output", "C2", "1", "U2", "2", 2.6)
    distance("reset", "C7", "1", "U1", "4", 9.0)
    distance("reset-pull", "R1", "2", "U1", "4", 9.0)
    distance("boot", "R2", "1", "U1", "31", 3.2)
    roles = {s.role: s for s in design.firmware.signals}
    for ref, role in (
        ("R3", "i2c_scl"),
        ("R4", "i2c_sda"),
        ("R6", "control"),
        ("R7", "control"),
        ("D1", "led"),
    ):
        distance(
            role + ":" + ref,
            ref,
            "2" if ref in ("R3", "R4") else "1",
            "U1",
            roles[role].terminal.pin,
            5.0 if role.startswith("i2c") else 5.5 if role == "control" else 6.5,
        )
    for index in range(2):
        role = "adc" + str(index)
        if role in roles:
            ref, resistor = "C" + str(8 + index), "R" + str(8 + index)
            distance("analog:" + ref, ref, "1", "U1", roles[role].terminal.pin, 4.5)
            distance("filter-series:" + resistor, resistor, "2", ref, "1", 6.0)
    headers = []
    expected_labels = Counter()
    for ref, fp in fps.items():
        if not ref.startswith("J"):
            continue
        position = fp["position_mm"]
        anchor_edge = min(
            position[0] - board_bounds[0],
            position[1] - board_bounds[1],
            board_bounds[2] - position[0],
            board_bounds[3] - position[1],
        )
        marker = pad(ref, "1")["rectangular"]
        require(
            anchor_edge <= LIMITS["header_anchor_to_edge_mm"] and marker,
            "Header lacks edge access or its rectangular pin-1 marker: " + ref,
        )
        labels = [connector_label(p["number"], p["net"], compact) for p in fp["pads"]]
        expected_labels.update(labels)
        headers.append(
            {
                "reference": ref,
                "anchor_edge_distance_mm": round(anchor_edge, 6),
                "pin1_rectangular": marker,
                "pin_labels": labels,
                "pin_map": [
                    {
                        "pad": p["number"],
                        "net": p["net"],
                        "printed_label": connector_label(
                            p["number"], p["net"], compact
                        ),
                    }
                    for p in fp["pads"]
                ],
            }
        )
    printed_labels = Counter(t["text"] for t in measured["silkscreen"])
    require(
        not (expected_labels - printed_labels),
        "Native connector pin/function labels are missing",
    )
    texts = list(measured["silkscreen"])
    for fp in components:
        item = fp["reference_text"]
        require(
            item["visible"] and item["text"] == fp["reference"],
            "Native reference is hidden: " + fp["reference"],
        )
        texts.append(item)
    require(
        all(
            t["size_mm"] >= LIMITS["silk_text_mm"]
            and t["stroke_mm"] >= LIMITS["silk_stroke_mm"]
            for t in texts
        ),
        "Native silkscreen text is below the minimum size or stroke",
    )
    text_collisions = [
        {"first": a["text"], "second": b["text"]}
        for a, b in itertools.combinations(texts, 2)
        if _overlap(a["bounds_mm"], b["bounds_mm"])
    ]
    pad_collisions = [
        {"text": t["text"], "reference": fp["reference"], "pad": p["number"]}
        for t in texts
        for fp in components
        for p in fp["pads"]
        if _overlap(t["bounds_mm"], p["bounds_mm"])
    ]
    require(
        not text_collisions and not pad_collisions,
        "Native silkscreen text bounds overlap text or exposed pads",
    )
    routing = dict(measured["routing"])
    routing["per_net_length_mm"] = {
        net: round(
            sum(s["length_mm"] for s in measured["segments"] if s["net"] == net), 4
        )
        for net in sorted({s["net"] for s in measured["segments"]})
    }
    require(
        routing["non_45_segment_count"] == 0,
        "Native routing contains non-45-degree straight segments",
    )
    require(
        "B.Cu" in measured["ground_plane_layers"],
        "Native backside GND plane is missing",
    )
    composition = schematic_composition(schematic)
    require(
        composition["paper"] == "A4" and len(composition["functional_sections"]) >= 9,
        "Native schematic lacks the functional A4 drawing composition",
    )
    require(
        composition["physical_symbol_count"] == len(design.parts),
        "Native schematic physical inventory differs",
    )
    return {
        "schema_version": 1,
        "policy_id": POLICY_ID,
        "design_revision": design.revision,
        "source_pcb_sha256": file_hash(pcb),
        "source_schematic_sha256": file_hash(schematic),
        "status": "passed" if not failures else "failed",
        "failures": failures,
        "limits": LIMITS,
        "layout_class": "compact" if compact else "legacy",
        "density": {
            "board_area_mm2": round(geometry.width_mm * geometry.height_mm, 6),
            "courtyard_bbox_area_mm2": round(
                sum(
                    (f["courtyard_mm"][2] - f["courtyard_mm"][0])
                    * (f["courtyard_mm"][3] - f["courtyard_mm"][1])
                    for f in components
                ),
                6,
            ),
            "component_count": len(components),
            "board_dimensions_mm": [geometry.width_mm, geometry.height_mm],
            "scope": "Native courtyard bounding-box area, excluding mounts; not package-body or copper area",
        },
        "placement": {
            "courtyard_overlap_count": len(overlaps),
            "courtyard_overlaps": overlaps,
            "minimum_courtyard_gap_mm": min(row["gap_mm"] for row in pairs),
            "tight_courtyards": tight,
            "minimum_component_edge_mm": min(r["clearance_mm"] for r in edge),
            "component_edges": edge,
            "minimum_mount_access_mm": min(r["clearance_mm"] for r in mounting),
            "mount_access": mounting,
        },
        "pad_locality": distances,
        "headers": headers,
        "routing": routing,
        "silkscreen": {
            "text_count": len(texts),
            "minimum_text_mm": min(t["size_mm"] for t in texts),
            "minimum_stroke_mm": min(t["stroke_mm"] for t in texts),
            "text_bounds_collisions": text_collisions,
            "pad_bounds_collisions": pad_collisions,
        },
        "schematic": composition,
        "ground_plane_layers": measured["ground_plane_layers"],
        "scope": "Native board geometry, top-copper paths and readable annotations; physical EMC/ESD/thermal/fit testing remains pending",
    }


def verify_layout(design, measured, pcb, schematic):
    result = measure_layout(design, measured, pcb, schematic)
    if result["failures"]:
        raise ValueError(
            "Native layout quality failed: " + "; ".join(result["failures"])
        )
    return result
