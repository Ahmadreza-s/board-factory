"""Revision-bound prototype enclosure and independent manufacturing readback."""

import csv
import json
import math
import re
import sys
from collections import Counter

from .config import digest, file_hash, write_json

PCB_SCREW_ACCESS_RADIUS_MM = 3.0
FASTENER_NOMINAL_SHAFT_DIAMETER_MM = 2.5
PREVIEW_HEIGHTS = {
    "LQFP-32_7x7mm_P0.8mm": (
        1.6,
        "integrated",
        "DS9773 Rev 5 Table 61: LQFP32 maximum overall height A=1.6 mm; courtyard envelope, not manufacturer CAD",
    ),
    "SOT-23": (
        1.12,
        "integrated",
        "Microchip DS20001826F p18: SOT-23 maximum overall height A=1.12 mm; courtyard envelope, not manufacturer CAD",
    ),
    "R_0805_2012Metric": (
        0.6,
        "passive",
        "Yageo RC_L dimensional table: RC0805 H=0.50+/-0.10 mm; courtyard envelope, not manufacturer CAD",
    ),
    "C_0805_2012Metric": (
        1.6,
        "capacitor",
        "Declared 1.6 mm preview envelope for reviewed KEMET 0805 MLCCs; not a measured or supplier CAD dimension",
    ),
    "LED_0805_2012Metric": (
        1.5,
        "led",
        "Declared 1.5 mm preview envelope around LTST-C170 package drawing; not a measured or supplier CAD dimension",
    ),
    **{
        f"PinHeader_1x0{count}_P2.54mm_Vertical": (
            9.0,
            "connector",
            "Declared 9 mm above-board preview envelope for Samtec TSW-07 headers (catalog lead/body dimensions); mating plugs excluded",
        )
        for count in range(2, 6)
    },
}


def _codec(root):
    sys.path.insert(0, str(root / "scripts/engineering"))
    from pilot_sexpr import child, children, loads

    return child, children, loads


def _world(x, y, placement):
    angle = math.radians(placement.rotation_deg)
    return (
        placement.x_mm + math.cos(angle) * x - math.sin(angle) * y,
        placement.y_mm - math.sin(angle) * x - math.cos(angle) * y,
    )


def _courtyard_loop(edges):
    """Resolve the controlled straight-segment courtyard into one closed polygon."""
    neighbors = {}
    for first, second in edges:
        if first == second:
            raise ValueError("Degenerate component courtyard edge")
        neighbors.setdefault(first, []).append(second)
        neighbors.setdefault(second, []).append(first)
    if not neighbors or any(len(values) != 2 for values in neighbors.values()):
        raise ValueError("Component courtyard is not a single closed polygon")
    start, previous, current = min(neighbors), None, min(neighbors)
    points = []
    while not points or current != start:
        if current in points:
            raise ValueError(
                "Component courtyard has disconnected/self-repeating loops"
            )
        points.append(current)
        following = next((p for p in sorted(neighbors[current]) if p != previous), None)
        previous, current = current, following
    if len(points) != len(neighbors):
        raise ValueError("Component courtyard has multiple independent loops")
    return points


def package_models(root):
    """A missing manifest permits explicit envelope fallback; corrupt models fail."""
    library = root / "engineering/library/v1"
    manifest = library / "package-models.json"
    if not manifest.is_file():
        return {}
    data = json.loads(manifest.read_text())
    if data.get("schema_version") != 1 or data.get("units") != "millimetres":
        raise ValueError("Unsupported generic package-model manifest")
    result = {}
    from pathlib import PurePosixPath

    for footprint, item in data["models"].items():
        relative = PurePosixPath(item["file"])
        if (
            relative.is_absolute()
            or ".." in relative.parts
            or relative.parts[0] != "models3d"
            or relative.suffix != ".step"
        ):
            raise ValueError("Generic package model escapes its controlled library")
        path = library / relative
        if (
            path.is_symlink()
            or not path.resolve().is_relative_to(library.resolve())
            or not path.is_file()
            or path.stat().st_size != item["bytes"]
            or file_hash(path) != item["sha256"]
        ):
            raise ValueError("Generic package-model integrity failure: " + footprint)
        result[footprint] = {**item, "path": ("engineering/library/v1/" + item["file"])}
    return result


def mechanical_contract(design, pcb, root):
    """Use actual controlled courtyards, never silently assume component XY size."""
    child, _children, loads = _codec(root)
    geometry = design.geometry
    if geometry.coordinate_system != "board-lower-left-x-right-y-up":
        raise ValueError("Unsupported mechanical coordinate system")
    if geometry.component_height_assumption_mm <= 0:
        raise ValueError("A declared component height envelope is required")
    placements = {p.reference: p for p in geometry.placements}
    available_models = package_models(root)
    envelopes = []
    for part in design.parts:
        if part.reference.startswith("H"):
            continue
        placement = placements[part.reference]
        if placement.side != "top":
            raise ValueError(
                "This prototype enclosure supports the reviewed top-side assembly only"
            )
        footprint = loads(
            (
                root
                / "engineering/library/v1/BoardFactory.pretty"
                / (part.footprint.split(":")[-1] + ".kicad_mod")
            ).read_text()
        )
        points, edges = [], []
        for item in footprint:
            if (
                not isinstance(item, list)
                or child(item, "layer", [None, None])[1] != "F.CrtYd"
            ):
                continue
            if item[0] not in ("fp_rect", "fp_line"):
                raise ValueError("Unsupported component courtyard primitive")
            first, second = child(item, "start"), child(item, "end")
            a, b = (
                (float(first[1]), float(first[2])),
                (float(second[1]), float(second[2])),
            )
            local = (
                [a, (b[0], a[1]), b, (a[0], b[1])] if item[0] == "fp_rect" else [a, b]
            )
            edges.extend(
                zip(local, local[1:] + local[:1]) if item[0] == "fp_rect" else [(a, b)]
            )
            points.extend(_world(*point, placement) for point in local)
        if not points:
            raise ValueError("Missing controlled courtyard: " + part.reference)
        polygon = [_world(*p, placement) for p in _courtyard_loop(edges)]
        area = (
            sum(
                a[0] * b[1] - b[0] * a[1]
                for a, b in zip(polygon, polygon[1:] + polygon[:1])
            )
            / 2
        )
        if abs(area) < 1e-6:
            raise ValueError("Component courtyard has no planar area")
        if area < 0:
            polygon.reverse()
        preview = PREVIEW_HEIGHTS.get(part.footprint.split(":")[-1])
        if preview is None or preview[0] > geometry.component_height_assumption_mm:
            raise ValueError(
                "Component lacks a reviewed preview-height envelope inside the shared fit bound"
            )
        bounds = [
            min(p[0] for p in points),
            min(p[1] for p in points),
            max(p[0] for p in points),
            max(p[1] for p in points),
        ]
        if (
            bounds[0] < 0
            or bounds[1] < 0
            or bounds[2] > geometry.width_mm
            or bounds[3] > geometry.height_mm
        ):
            raise ValueError(
                "Component courtyard escapes the accepted PCB outline: "
                + part.reference
            )
        envelopes.append(
            {
                "reference": part.reference,
                "footprint": part.footprint,
                "bounds_mm": bounds,
                "height_mm": geometry.component_height_assumption_mm,
                "height_kind": "declared envelope, not a component 3D model",
                "connector": part.reference.startswith("J"),
                "mpn": part.manufacturer_part_number,
                "value": part.value,
                "rotation_deg": placement.rotation_deg,
                "position_mm": [placement.x_mm, placement.y_mm, geometry.thickness_mm],
                "courtyard_polygon_mm": polygon,
                "preview_height_mm": preview[0],
                "preview_material": preview[1],
                "preview_height_source": preview[2],
                "package_model": available_models.get(part.footprint.split(":")[-1]),
                "pad_centers_mm": [
                    {
                        "number": str(pad[1]),
                        "point_mm": list(
                            _world(
                                *[
                                    float(v)
                                    for v in child(pad, "at", [None, 0, 0])[1:3]
                                ],
                                placement,
                            )
                        ),
                    }
                    for pad in _children(footprint, "pad")
                    if pad[1]
                ],
            }
        )
    width, height = geometry.width_mm, geometry.height_mm
    for hole in geometry.mounting_holes:
        if not (
            hole.diameter_mm > FASTENER_NOMINAL_SHAFT_DIAMETER_MM
            and 3.0 <= hole.x_mm <= width - 3.0
            and 3.0 <= hole.y_mm <= height - 3.0
        ):
            raise ValueError(
                "Mounting hole cannot accept this reviewed standoff fixture"
            )
        for component in envelopes:
            x0, y0, x1, y1 = component["bounds_mm"]
            dx = max(x0 - hole.x_mm, 0, hole.x_mm - x1)
            dy = max(y0 - hole.y_mm, 0, hole.y_mm - y1)
            if math.hypot(dx, dy) < PCB_SCREW_ACCESS_RADIUS_MM:
                raise ValueError(
                    "Component courtyard conflicts with mounting screw access: "
                    + component["reference"]
                )
    contract = {
        "schema_version": 1,
        "design_revision": design.revision,
        "source_pcb_sha256": file_hash(pcb),
        "geometry_hash": digest(geometry.model_dump(mode="json")),
        "dependency_hash": digest(
            {
                "geometry": geometry.model_dump(mode="json"),
                "parts": [p.model_dump(mode="json") for p in design.parts],
            }
        ),
        "coordinate_system": geometry.coordinate_system,
        "board": {
            "width_mm": width,
            "height_mm": height,
            "thickness_mm": geometry.thickness_mm,
            "mounting_holes": [
                h.model_dump(mode="json") for h in geometry.mounting_holes
            ],
        },
        "parameters": {
            "wall_mm": 2.4,
            "floor_mm": 2.4,
            "xy_clearance_mm": 5.0,
            "standoff_mm": 6.0,
            "standoff_radius_mm": 2.7,
            "mount_pilot_diameter_mm": 2.2,
            "lid_mm": 2.4,
            "component_height_mm": geometry.component_height_assumption_mm,
            "lid_clearance_mm": 3.0,
            "connector_access_margin_mm": 1.5,
            "lid_boss_radius_mm": 3.0,
            "lid_bore_diameter_mm": 2.2,
            "lid_clearance_hole_diameter_mm": 2.7,
        },
        "components": envelopes,
        "limitations": [
            "Prototype fit study only; no physical fit, fastener torque, material, thermal, EMC or ingress qualification",
            "Component XY envelopes come from controlled KiCad courtyards; heights remain the explicit shared-model assumption",
            "Lid openings provide vertical access above header courtyards plus 1.5 mm; exact mating plugs, bend radii and strain relief require review",
            "Bottom solder/pin tail envelope is assumed at most 3.5 mm; the 6 mm standoff height is a prototype assumption",
            "2.2 mm pilots are proposed for M2.5 prototype screws; actual printer/material/pilot fit must be measured",
            "Changing any native output invalidates the package; regenerate CAD/exports from a reviewed input revision",
            "Board GLB preview uses pinned generic KiCad package models where available, with declared courtyard-prism fallbacks; conservative enclosure checks retain the shared height bound",
        ],
        "engineering_approved": False,
        "physical_testing": "pending",
    }
    contract["contract_hash"] = digest(contract)
    return contract


def simulate_fit_tolerances(contract, native):
    """Stack illustrative adverse tolerances against the accepted CAD geometry."""
    parameters, board = contract["parameters"], contract["board"]
    width, depth, thickness = native["board_dimensions_mm"]
    outer_width, outer_depth, outer_height = native["outer_dimensions_mm"]
    board_x, board_y, board_z = native["board_origin_in_enclosure_mm"]
    wall = parameters["wall_mm"]
    openings = {
        opening["reference"]: opening["bounds_mm"]
        for opening in native["connector_openings"]
    }
    components = contract["components"]
    headers = [component for component in components if component["connector"]]
    if len(openings) != len(native["connector_openings"]) or openings.keys() != {
        header["reference"] for header in headers
    }:
        raise ValueError("Tolerance simulation requires one checked opening per header")

    connector_margins = {}
    for header in headers:
        reference = header["reference"]
        x0, y0, x1, y1 = header["bounds_mm"]
        left, bottom, right, top = openings[reference]
        connector_margins[reference] = min(
            board_x + x0 - left,
            board_y + y0 - bottom,
            right - board_x - x1,
            top - board_y - y1,
        )

    screw_access = {}
    for hole in board["mounting_holes"]:
        x, y = hole["x_mm"], hole["y_mm"]
        distances = []
        for component in components:
            x0, y0, x1, y1 = component["bounds_mm"]
            distance = math.hypot(max(x0 - x, 0, x - x1), max(y0 - y, 0, y - y1))
            distances.append((distance, component["reference"]))
        distance, reference = min(distances)
        screw_access[f"{hole['reference']} / {reference}"] = (
            distance - PCB_SCREW_ACCESS_RADIUS_MM
        )

    nominal = {
        "board_to_tray_xy": {
            "board": min(
                board_x - wall,
                board_y - wall,
                outer_width - wall - board_x - width,
                outer_depth - wall - board_y - depth,
            )
        },
        "component_to_lid_z": {
            "tallest envelope": outer_height
            - parameters["lid_mm"]
            - board_z
            - thickness
            - max(component["height_mm"] for component in components)
        },
        "pin_tail_to_floor_z": {
            "bottom pin envelope": native["bottom_pin_clearance_mm"]
        },
        "header_access_xy": connector_margins,
        "pcb_fastener_radial": {
            hole["reference"]: (
                hole["diameter_mm"] - FASTENER_NOMINAL_SHAFT_DIAMETER_MM
            )
            / 2
            for hole in board["mounting_holes"]
        },
        "lid_fastener_radial": {
            "four lid clearance bores": (
                parameters["lid_clearance_hole_diameter_mm"]
                - FASTENER_NOMINAL_SHAFT_DIAMETER_MM
            )
            / 2
        },
        "pcb_fastener_access_xy": screw_access,
    }
    # Approximate adverse directions independently. Values are scenario inputs,
    # not a supplier specification, print profile, or measured distribution.
    allowances = {
        "board_to_tray_xy": {
            "pcb_edge_per_side": 0.20,
            "tray_wall_inward": 0.35,
            "board_shift": 0.20,
        },
        "component_to_lid_z": {
            "standoff_high": 0.20,
            "pcb_thick": 0.16,
            "component_tall": 0.50,
            "lid_inward": 0.30,
        },
        "pin_tail_to_floor_z": {
            "standoff_short": 0.20,
            "pin_beyond_assumed_limit": 0.50,
            "floor_inward": 0.20,
        },
        "header_access_xy": {
            "opening_edge_inward": 0.20,
            "board_to_lid_shift": 0.20,
            "header_position": 0.15,
            "mating_gauge_beyond_courtyard_per_side": 0.65,
        },
        "pcb_fastener_radial": {
            "hole_radius_loss": 0.05,
            "shaft_radius_gain": 0.02,
            "axis_offset": 0.12,
        },
        "lid_fastener_radial": {
            "hole_radius_loss": 0.10,
            "shaft_radius_gain": 0.02,
            "axis_offset": 0.15,
        },
        "pcb_fastener_access_xy": {
            "component_position_radial": math.hypot(0.15, 0.15),
            "courtyard_growth_radial": math.hypot(0.10, 0.10),
            "screw_axis_offset": 0.12,
        },
    }
    cases = {}
    for name in ("nominal_cad", "illustrative_adverse_stack"):
        results = []
        for check, features in nominal.items():
            consumed = (
                sum(allowances[check].values())
                if name == "illustrative_adverse_stack"
                else 0.0
            )
            for feature, clearance in features.items():
                results.append(
                    {
                        "check": check,
                        "feature": feature,
                        "margin_mm": round(clearance - consumed, 6),
                    }
                )
        cases[name] = {
            "minimum_margin": min(results, key=lambda row: row["margin_mm"]),
            "non_positive_margins": [row for row in results if row["margin_mm"] <= 0],
            "results": results,
        }
    zero_margin_limits = {
        "pcb_clearance_bore_nominal_diameter_mm": FASTENER_NOMINAL_SHAFT_DIAMETER_MM
        + 2 * sum(allowances["pcb_fastener_radial"].values()),
        "lid_clearance_bore_nominal_diameter_mm": FASTENER_NOMINAL_SHAFT_DIAMETER_MM
        + 2 * sum(allowances["lid_fastener_radial"].values()),
        "pcb_fastener_access_gauge_diameter_mm": 2
        * (
            PCB_SCREW_ACCESS_RADIUS_MM
            + min(screw_access.values())
            - sum(allowances["pcb_fastener_access_xy"].values())
        ),
    }
    return {
        "schema_version": 1,
        "source_contract_hash": contract["contract_hash"],
        "evidence_kind": "deterministic CAD tolerance model",
        "shaft_diameter_nominal_mm": FASTENER_NOMINAL_SHAFT_DIAMETER_MM,
        "allowances_mm": allowances,
        "cases": cases,
        "adverse_stack_zero_margin_limits": {
            name: round(value, 6) for name, value in zero_margin_limits.items()
        },
        "scope": [
            "Additive per-check worst direction over the stated allowances. A non-positive signed margin flags modeled contact/interference for review.",
            "Positive modeled fastener margins require bores above the stated diameter limits and the tool/head access gauge below its limit. The bore limits refer to smooth clearance holes, not the threaded pilots.",
            "The mating gauge is a courtyard expansion. Exact plugs, cables, insertion force, threads, deformation, strength, and actual dimensions require physical evidence.",
            "Illustrative stack results do not alter native CAD checks, approve a prototype or establish physical fit or production yield.",
        ],
        "engineering_approved": False,
        "physical_testing": "pending",
    }


def _gerber(path):
    """Read the explicit KiCad X2, metric 4.6 absolute subset used by this family."""
    text = path.read_text()
    if "%FSLAX46Y46*%" not in text or "%MOMM*%" not in text:
        raise ValueError("Unsupported Gerber coordinate format or units")
    if not text.rstrip().endswith("M02*"):
        raise ValueError("Truncated Gerber file")
    if re.search(r"^G0?[23](?:\*|X|Y)", text, re.MULTILINE):
        raise ValueError(
            "Arc Gerber interpolation requires another reviewed CAM adapter"
        )
    position = None
    attribute = None
    pads, lines, tracks, vias, region_edges = {}, [], [], [], []
    functions, apertures = {}, {}
    function, selected, region, polarity = None, None, False, None
    for line in text.splitlines():
        if line.startswith("%TA.AperFunction,"):
            function = (
                line.removeprefix("%TA.AperFunction,").removesuffix("*%").split(",")[0]
            )
        elif line == "%LPD*%":
            polarity = "dark"
        elif line == "%LPC*%":
            polarity = "clear"
        elif line == "G36*":
            region = True
        elif line == "G37*":
            region = False
        if definition := re.fullmatch(r"%ADD(\d+)C,([\d.]+)\*%", line):
            functions[definition[1]] = function
            apertures[definition[1]] = float(definition[2])
        elif selection := re.fullmatch(r"D(\d+)\*", line):
            selected = selection[1]
        if line.startswith("%TO.P,"):
            fields = line.removeprefix("%TO.P,").removesuffix("*%").split(",")
            if len(fields) != 2:
                raise ValueError("Unsupported Gerber pad identity")
            attribute = tuple(fields)
        elif line == "%TD*%":
            attribute = None
        match = re.fullmatch(r"X([+-]?\d+)Y([+-]?\d+)D0([123])\*", line)
        if match:
            point = (int(match[1]) / 1e6, int(match[2]) / 1e6)
            if match[3] == "1" and position is not None:
                lines.append((position, point))
                if region and position != point:
                    if polarity != "dark":
                        raise ValueError(
                            "Gerber filled zone uses unreviewed clear polarity"
                        )
                    region_edges.append(tuple(sorted((position, point))))
                if not region and functions.get(selected) == "Conductor":
                    if polarity != "dark":
                        raise ValueError(
                            "Gerber conductor uses unreviewed clear polarity"
                        )
                    tracks.append(
                        (tuple(sorted((position, point))), apertures[selected])
                    )
            if match[3] == "3" and attribute is not None:
                if polarity != "dark":
                    raise ValueError(
                        "Gerber component pad uses unreviewed clear polarity"
                    )
                if attribute in pads:
                    raise ValueError("Duplicate Gerber component pad")
                pads[attribute] = point
            if match[3] == "3" and functions.get(selected) == "ViaPad":
                if polarity != "dark":
                    raise ValueError("Gerber via pad uses unreviewed clear polarity")
                vias.append((*point, apertures[selected]))
            position = point
    if region:
        raise ValueError("Unclosed Gerber region")
    return (
        text,
        pads,
        lines,
        {
            "tracks": Counter(tracks),
            "vias": Counter(vias),
            "zone_edges": Counter(region_edges),
        },
    )


def _drill(path):
    tools, selected, points = {}, None, []
    text = path.read_text()
    if "METRIC" not in text or "absolute / metric / decimal" not in text:
        raise ValueError("Unsupported Excellon units/format")
    for line in text.splitlines():
        if match := re.fullmatch(r"T(\d+)C([\d.]+)", line):
            tools[match[1]] = float(match[2])
        elif match := re.fullmatch(r"T(\d+)", line):
            selected = match[1]
        elif match := re.fullmatch(r"X([+-]?[\d.]+)Y([+-]?[\d.]+)", line):
            if selected not in tools:
                raise ValueError("Excellon coordinate has no drill tool")
            points.append(
                (
                    round(float(match[1]), 3),
                    round(float(match[2]), 3),
                    round(tools[selected], 4),
                )
            )
    return Counter(points)


def _matching_drills(actual, expected):
    # KiCad's Excellon decimal output is quantized to 0.001 mm. Avoid Python
    # binary floating-point half-way rounding disagreeing with KiCad at 0.5 um.
    unmatched = list(actual.elements())
    for ex, ey, diameter in expected.elements():
        candidate = next(
            (
                point
                for point in unmatched
                if abs(point[0] - ex) <= 0.001001
                and abs(point[1] - ey) <= 0.001001
                and abs(point[2] - diameter) < 1e-5
            ),
            None,
        )
        if candidate is None:
            return False
        unmatched.remove(candidate)
    return not unmatched


def cam_readback(out, design, root):
    child, children, loads = _codec(root)
    board_file = out / "electronics/sensor-control.kicad_pcb"
    board = loads(board_file.read_text())
    origin = child(child(board, "setup"), "aux_axis_origin")
    ox, oy = float(origin[1]), float(origin[2])
    expected_pads = {"F.Cu": {}, "B.Cu": {}}
    expected_tracks = {"F.Cu": Counter(), "B.Cu": Counter()}
    expected_zone_edges = {"F.Cu": Counter(), "B.Cu": Counter()}
    expected_vias = Counter()
    expected_drills = {"PTH": Counter(), "NPTH": Counter()}
    for footprint in children(board, "footprint"):
        reference = next(
            p[2] for p in children(footprint, "property") if p[1] == "Reference"
        )
        at = child(footprint, "at")
        fx, fy = float(at[1]), float(at[2])
        angle = math.radians(float(at[3]) if len(at) > 3 else 0)
        for pad in children(footprint, "pad"):
            at = child(pad, "at", [None, "0", "0"])
            x, y = float(at[1]), float(at[2])
            point = (
                round(fx + math.cos(angle) * x + math.sin(angle) * y - ox, 6),
                round(oy - fy + math.sin(angle) * x - math.cos(angle) * y, 6),
            )
            layers = child(pad, "layers")[1:]
            if pad[2] != "np_thru_hole":
                for layer, expected_layer in expected_pads.items():
                    if layer in layers or "*.Cu" in layers:
                        expected_layer[(reference, str(pad[1]))] = point
            drill = child(pad, "drill")
            if drill:
                if len(drill) != 2:
                    raise ValueError(
                        "Unreviewed slotted drill cannot pass CAM readback"
                    )
                kind = "NPTH" if pad[2] == "np_thru_hole" else "PTH"
                expected_drills[kind][
                    (round(point[0], 3), round(point[1], 3), round(float(drill[1]), 4))
                ] += 1
    for via in children(board, "via"):
        at = child(via, "at")
        point = (
            round(float(at[1]) - ox, 3),
            round(oy - float(at[2]), 3),
            round(float(child(via, "drill")[1]), 4),
        )
        expected_drills["PTH"][point] += 1
        expected_vias[
            (
                round(float(at[1]) - ox, 6),
                round(oy - float(at[2]), 6),
                float(child(via, "size")[1]),
            )
        ] += 1
    for segment in children(board, "segment"):
        start, end = child(segment, "start"), child(segment, "end")
        points = tuple(
            sorted(
                (
                    (round(float(start[1]) - ox, 6), round(oy - float(start[2]), 6)),
                    (round(float(end[1]) - ox, 6), round(oy - float(end[2]), 6)),
                )
            )
        )
        layer = child(segment, "layer")[1]
        expected_tracks[layer][(points, float(child(segment, "width")[1]))] += 1
    for zone in children(board, "zone"):
        for polygon in children(zone, "filled_polygon"):
            layer = child(polygon, "layer")[1]
            points = [
                (round(float(p[1]) - ox, 6), round(oy - float(p[2]), 6))
                for p in children(child(polygon, "pts"), "xy")
            ]
            for first, second in zip(points, points[1:] + points[:1]):
                if first != second:
                    expected_zone_edges[layer][tuple(sorted((first, second)))] += 1
    folder = out / "manufacturing"
    copper_counts, track_counts, zone_counts = {}, {}, {}
    for layer, suffix, function in (
        ("F.Cu", "gtl", "Copper,L1,Top"),
        ("B.Cu", "gbl", "Copper,L2,Bot"),
    ):
        files = list((folder / "gerbers").glob("*." + suffix))
        if len(files) != 1:
            raise ValueError("Missing or extra copper Gerber")
        text, pads, _, primitives = _gerber(files[0])
        if f"%TF.FileFunction,{function}*%" not in text or pads != expected_pads[layer]:
            raise ValueError(
                "Gerber pad coordinates or layer identity disagree with native PCB: "
                + layer
            )
        copper_counts[layer] = len(pads)
        if (
            primitives["tracks"] != expected_tracks[layer]
            or primitives["vias"] != expected_vias
        ):
            raise ValueError(
                "Gerber conductor segments/widths or via pads disagree with native PCB: "
                + layer
            )
        if primitives["zone_edges"] != expected_zone_edges[layer]:
            raise ValueError(
                "Gerber filled-zone contours disagree with the native PCB: " + layer
            )
        track_counts[layer] = sum(primitives["tracks"].values())
        zone_counts[layer] = sum(primitives["zone_edges"].values())
    profiles = list((folder / "gerbers").glob("*Edge_Cuts*"))
    if len(profiles) != 1:
        raise ValueError("Missing or extra profile Gerber")
    text, _, lines, _ = _gerber(profiles[0])
    width, height = design.geometry.width_mm, design.geometry.height_mm
    expected = [
        ((0.0, 0.0), (width, 0.0)),
        ((width, 0.0), (width, height)),
        ((width, height), (0.0, height)),
        ((0.0, height), (0.0, 0.0)),
    ]

    def canonical(segment):
        return tuple(sorted(segment))

    if "%TF.FileFunction,Profile,NP*%" not in text or Counter(
        map(canonical, lines)
    ) != Counter(map(canonical, expected)):
        raise ValueError(
            "Gerber profile edges disagree with the accepted board outline"
        )
    drill_counts = {}
    for kind in ("PTH", "NPTH"):
        files = list((folder / "drill").glob(f"*-{kind}.drl"))
        if len(files) != 1 or not _matching_drills(
            _drill(files[0]), expected_drills[kind]
        ):
            raise ValueError(
                "Excellon holes/vias disagree with the native PCB: " + kind
            )
        drill_counts[kind] = sum(expected_drills[kind].values())
    with (folder / "bom.csv").open(newline="") as handle:
        bom_rows = list(csv.DictReader(handle))
    bom = {row["Reference"]: row for row in bom_rows}
    populated = {
        p.reference: p for p in design.parts if not p.reference.startswith("H")
    }
    if len(bom_rows) != len(bom) or set(bom) != set(populated):
        raise ValueError("BOM has missing, duplicated or extra references")
    for part in populated.values():
        row = bom[part.reference]
        if (row["Value"], row["Footprint"], row["MPN"], row["Quantity"]) != (
            part.value,
            part.footprint,
            part.manufacturer_part_number or "",
            "1",
        ):
            raise ValueError(
                "BOM value/package/MPN differs from model: " + part.reference
            )
    with (folder / "positions.csv").open(newline="") as handle:
        rows = list(csv.DictReader(handle))
    positions = {row["Ref"]: row for row in rows}
    if len(rows) != len(positions) or set(positions) != set(populated):
        raise ValueError(
            "Placement export has missing, duplicated or extra populated parts"
        )
    for placement in design.geometry.placements:
        if placement.reference not in populated:
            continue
        row, part = positions[placement.reference], populated[placement.reference]
        if (
            abs(float(row["PosX"]) - placement.x_mm) > 1e-5
            or abs(float(row["PosY"]) - placement.y_mm) > 1e-5
            or abs((float(row["Rot"]) + placement.rotation_deg + 180) % 360 - 180)
            > 1e-5
            or row["Side"] != placement.side
            or row["Val"] != part.value
            or row["Package"] != part.footprint.split(":")[-1]
        ):
            raise ValueError(
                "Placement export differs from the accepted model: "
                + placement.reference
            )
    result = {
        "status": "passed",
        "critical_conflicts": 0,
        "design_revision": design.revision,
        "copper_pad_centers": copper_counts,
        "copper_track_segments": track_counts,
        "filled_zone_contour_edges": zone_counts,
        "via_pads_per_layer": sum(expected_vias.values()),
        "profile_edges": len(lines),
        "drill_counts": drill_counts,
        "bom_rows": len(bom),
        "placement_rows": len(positions),
        "scope": "Independent KiCad X2 pad centers/layer identities, conductor segments/widths, via pads, filled-zone contour edges, rectangular profile, all PTH/NPTH/via drills, exact BOM and placements; aperture-body rasterization and vendor DFM are outside this bounded readback",
    }
    write_json(folder / "cam-readback.json", result)
    return result


def build(out, design, spec, tools, root):
    from common import require, run

    del spec, tools
    folder = out / "mechanical"
    folder.mkdir()
    pcb = out / "electronics/sensor-control.kicad_pcb"
    cam = cam_readback(out, design, root)
    contract = mechanical_contract(design, pcb, root)
    run(
        [
            require("kicad-cli"),
            "pcb",
            "export",
            "step",
            "--board-only",
            "--output",
            folder / "native-board.step",
            pcb,
        ],
        timeout=300,
        log=out / "logs/mechanical-board-step.log",
    )
    contract["source_board_step_sha256"] = file_hash(folder / "native-board.step")
    contract.pop("contract_hash")
    contract["contract_hash"] = digest(contract)
    write_json(folder / "source-contract.json", contract)
    config = out / "freecad-user"
    config.mkdir(exist_ok=True)
    run(
        [require("freecadcmd"), root / "scripts/engineering/pilot_freecad.py"],
        timeout=300,
        env={
            "QT_QPA_PLATFORM": "offscreen",
            "FREECAD_USER_HOME": str(config),
            "BOARD_FACTORY_MECHANICAL_CONTRACT": str(folder / "source-contract.json"),
            "BOARD_FACTORY_MECHANICAL_OUT": str(folder),
            "BOARD_FACTORY_PACKAGE_LIBRARY": str(out / "electronics/lib"),
        },
        log=out / "logs/pilot-freecad.log",
    )
    required = (
        "enclosure.FCStd",
        "parametric-source.FCStd",
        "tray.step",
        "tray.stl",
        "lid.step",
        "lid.stl",
        "board.step",
        "board.stl",
        "board-assembly.glb",
        "board-assembly.verification.json",
        "assembly.step",
        "component-envelopes.step",
        "verification.json",
    )
    if any(
        not (folder / name).is_file() or not (folder / name).stat().st_size
        for name in required
    ):
        raise ValueError("FreeCAD enclosure outputs are incomplete")
    result = json.loads((folder / "verification.json").read_text())
    if (
        result.get("status") != "passed"
        or result.get("critical_conflicts") != 0
        or result.get("contract_hash") != contract["contract_hash"]
    ):
        raise ValueError("Mechanical fit/readback did not match the accepted contract")
    result["fit_tolerance_simulation"] = simulate_fit_tolerances(contract, result)
    sys.path.insert(0, str(root / "scripts/engineering"))
    from assembly_preview import validate_board_assembly

    result["board_assembly_preview"] = validate_board_assembly(
        folder / "board-assembly.glb", contract
    )
    result["board_assembly_preview"]["sha256"] = file_hash(
        folder / "board-assembly.glb"
    )
    result["cam_readback"] = cam
    write_json(folder / "verification.json", result)
    instructions(out, design, contract)
    return result


def instructions(out, design, contract):
    (out / "ASSEMBLY.md").write_text(f"""# Prototype assembly — {design.revision}

This package is a reviewable prototype candidate. Read report.json, requirement-coverage.json, the release manifest, mechanical/verification.json and bench/BRINGUP.md. Engineering approval and physical tests remain pending.

1. Open electronics/sensor-control.kicad_pro in the pinned KiCad toolchain. Inspect exact MCU/LDO pin 1, LED polarity, connector pin 1, all power/ground pins, BOOT0, NRST and SWD. All surface-mount parts are top-side. Use manufacturing/bom.csv for exact MPN/value/package/quantity and manufacturing/positions.csv for board-origin X-right/Y-up coordinates. Mounting holes are mechanical features and are excluded from placement rows.
2. Give the board fabricator the accepted native copper/mask/silk/profile Gerbers plus separate PTH/NPTH Excellon files. Specify two copper layers, 1.6 mm board thickness, 0.2 mm minimum clearance, 0.25 mm routing tracks, 0.6/0.3 mm vias and four 2.7 mm NPTH mounting holes. Layer export/readback success does not replace the fabricator's DFM/stack-up/copper weight/finish/tolerance review. The board has no controlled-impedance requirement or qualified high-voltage spacing.
3. Before population, inspect all parts against the MPN list and manufacturer drawings. Review hand assembly or stencil/reflow limits for the selected parts; no unreviewed temperature recipe is supplied. Inspect solder bridges/opens and clean/inspect the assembly before power. Fit headers vertically and inspect their solder-tail length against the 3.5 mm assumed bottom envelope.
4. Open mechanical/enclosure.FCStd for the enclosure assembly and mechanical/parametric-source.FCStd for its native primitive/boolean tree. mechanical/board-assembly.glb is the separate board-only interactive preview: its drilled PCB solid comes from native CAD; each selectable part uses a pinned generic KiCad STEP package where available, with a declared courtyard-prism fallback. Generic package bodies/leads and their semantic display materials are not manufacturer-qualified geometry or materials; copper routing detail remains in the native PCB view. Component boxes in component-envelopes.step retain the conservative shared height bound for fit checking. Print/machine separate tray/lid files after reviewing material, shrinkage, tolerances, printer orientation and support needs. Tray/lid exports have local Z=0; assembly.step uses assembled enclosure placement. GLB is standard metres/Y-up, mapping board millimetres [x,y,z] to [x,z,-y]/1000 at PCB lower-left/bottom.
5. Review the modeled tolerance margins in mechanical/verification.json, especially any non-positive fastener clearance. Check every opening and screw fit on a sample print. Place the board on its four 6 mm standoffs without forcing holes. Proposed M2.5 board/lid screws use 2.2 mm polymer pilot holes; choose length/torque against actual material and verify no screw reaches copper or components. Fastener fit, strength and thermal behavior are unqualified. The four enclosure-lid bosses are separate from the PCB posts. All J headers have vertical service openings, with 1.5 mm beyond courtyard per side; review mating plug envelopes, wire bend radius and strain relief separately.
6. Follow bench/BRINGUP.md with current-limited power and calibrated instruments before closing the lid. Keep all development-board evidence distinct from the assembled custom PCB. Record actual serials, temperature, measurement/calibration and evidence hashes. Any part, pin, geometry, native CAD or firmware change invalidates prior package/review evidence and requires a newly accepted revision.

Mechanical contract: {contract["contract_hash"]}. Source PCB SHA-256: {contract["source_pcb_sha256"]}.
""")
    (out / "BUILD.md").write_text(f"""# Reproduce this prototype candidate

Design revision: {design.revision}. This archive contains native artifacts, source and evidence; full workflow execution uses the matching Board Factory repository and its frozen input bundle.

- Install the pinned tools with npm run engineering:bootstrap and the companion with npm run engineering:setup. Host firmware tests also require the installed Clang C compiler. Verify engineering:doctor and engineering:library:check.
- Start npm run engineering:dev, submit the same source brief/explicit answers, and review the regenerated supported model. Source/input changes create a new accepted hash and can create a new design revision. Old reviews are never transferred.
- Inspect electronics, manufacturing/cam-readback.json, simulation, firmware, mechanical, bench, requirement-coverage.json and all open items before any manufacturing/programming action. The prototype ZIP itself is not production approval.
- The FreeCAD model is regenerated by scripts/engineering/pilot_freecad.py from mechanical/source-contract.json and the native KiCad board STEP. Source contract changes require recalculated clearance/readback evidence and a new package. Native edits are preserved as conflicts, never silently overwritten.
- Target firmware sources, generated header/contract and exact images are under firmware/. Firmware/source/README.md documents BF3 behavior and isolated build commands. Review the exact MCU before manually programming; automatic generation never erases a connected board.
- Never combine Gerbers, placements, mechanical parts or images from different revisions. Check their release-manifest hashes and use the explicit engineering review process before releasing a prototype build.
""")
