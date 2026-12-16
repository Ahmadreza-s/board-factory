"""Read-only native mechanics/3D qualification for independent NEO reference PCBs.

No STM32 reference project is generated or modified here. Source exterior figures
are not interior dimensions, and geometric checks are not electrical-insulation,
thermal, environmental or manufacturing approval.
"""

import argparse
import csv
import hashlib
import importlib.util
import json
import math
import os
import re
import struct
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PROJECT = ROOT / "engineering/projects/neo-reference"
SCOPE = "Independent NEO reference PCB placement only: native PCB and sourced generic package geometry or explicitly declared envelopes; not manufacturer internal CAD, qualified full-power assembly or qualified insulation/thermal/IP67 design"
OUTER = [396.0, 270.0, 45.0]


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def digest(value):
    return hashlib.sha256(
        json.dumps(
            value, sort_keys=True, separators=(",", ":"), allow_nan=False
        ).encode()
    ).hexdigest()


def save(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(value, indent=2, ensure_ascii=False, allow_nan=False) + "\n"
    )


def stamp():
    return datetime.now(timezone.utc).isoformat()  # noqa: UP017 -- bundled KiCad uses Python 3.9


def helper():
    path = ROOT / "scripts/engineering/assembly_preview.py"
    spec = importlib.util.spec_from_file_location("neo_bounded_gltf", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.SCOPE = SCOPE
    # Independent control boards can have more passives than the STM32 pilot;
    # the existing 12 MiB byte and finite-vertex bounds remain in force.
    module.MAX_MESHES = 512
    return module


def feasibility(project, entries=None):
    source_path = ROOT / "engineering/projects/neo-x2-wifi.analysis.json"
    source = json.loads(source_path.read_text())["source"]
    spec_path = project / "specification.json"
    specification = json.loads(spec_path.read_text()) if spec_path.is_file() else {}
    planned = specification.get("cad_boards", [])
    footprint = OUTER[0] * OUTER[1]
    byid = {b["id"]: b for b in entries or []}
    actual = []
    for b in planned:
        if b["id"] in byid:
            measured = byid[b["id"]]
            dims = measured["dimensions_mm"]
            actual.append(
                {
                    "id": b["id"],
                    "quantity": int(b.get("quantity", 1)),
                    "dimensions_mm": dims,
                    "source_revision": measured["source_revision"],
                    "source_pcb_sha256": measured["source_pcb_sha256"],
                    "quantity_weighted_board_area_mm2": dims[0]
                    * dims[1]
                    * int(b.get("quantity", 1)),
                }
            )
    total = sum(b["quantity_weighted_board_area_mm2"] for b in actual)
    data = {
        "schema_version": 1,
        "recorded_at": stamp(),
        "kind": "exterior_only_feasibility_screen",
        "source": {
            "document": source["filename"],
            "pdf_sha256": source["sha256"],
            "url": source["official_url"],
            "page": 2,
            "status": "source_claim",
        },
        "external_dimensions_mm": OUTER,
        "exterior_bounding_footprint_mm2": footprint,
        "exterior_bounding_volume_mm3": math.prod(OUTER),
        "exterior_bounding_volume_l": math.prod(OUTER) / 1e6,
        "interior_dimensions_mm": None,
        "interior_free_volume_l": None,
        "orientation_assumption": "Proposed PCB XY parallel to the 396x270 mm source face; necessary screen only, not inferred commercial mounting orientation",
        "proposed_boards": [
            {
                "id": b["id"],
                "dimensions_mm": [b["width_mm"], b["height_mm"], b["thickness_mm"]]
                if all(k in b for k in ("width_mm", "height_mm", "thickness_mm"))
                else None,
                "area_fraction_of_external_face": b["width_mm"]
                * b["height_mm"]
                / footprint
                if "width_mm" in b and "height_mm" in b
                else None,
            }
            for b in planned
        ],
        "full_power_geometry": "pending: custom magnetics, unselected external input/DC-link capacitor banks and ripple-qualified mounting, heatsink/thermal interface, mains/PV connectors, mounting, wire bend radii, insulation geometry and enclosure internals",
        "native_board_envelopes": actual,
        "coplanar_population_screen": {
            "assumption": "All declared PCB instances lie without overlap in one XY plane parallel to source396x270mm face; this is an independent proposal, not inferred commercial architecture",
            "all_planned_board_types_measured": len(actual) == len(planned),
            "quantity_weighted_pcb_area_mm2": total if actual else None,
            "fraction_of_source_external_face": total / footprint if actual else None,
            "single_coplanar_arrangement_ruled_out_by_area": total > footprint
            if len(actual) == len(planned)
            else None,
            "interior_fit_verified": False,
        },
        "interior_fit_verified": False,
        "insulation_qualified": False,
        "thermal_qualified": False,
        "ip67_qualified": False,
        "engineering_approved": False,
        "manufacturing_ready": False,
        "physical_testing": "pending",
        "scope": SCOPE,
    }
    folder = project / "mechanics"
    save(folder / "exterior-feasibility.json", data)
    (
        folder / "README.md"
    ).write_text(f"""# NEO reference mechanics and native 3D evidence

The source's **396 × 270 × 45 mm** dimensions are an exterior bounding envelope, cited on page 2 of the [supplied/manufacturer PDF]({source["official_url"]}#page=2). Its bounding footprint is **106,920 mm²** and bounding volume **4.8114 L**. Neither value establishes interior space or a commercial PCB layout. Interior wall/fins, potting, seals, fasteners, insulation, connector access and thermal paths are unspecified.

The independent reference has actual editable controller and power-PCB drafts. Native KiCad readback and FreeCAD tessellation establish their own dimensions, exact component anchors/rotation, package bounds, mounting holes and declared rule-area geometry. Unselected external capacitor banks retain electrical symbols and real board interfaces, but contribute no invented footprint, package height or assembly envelope. Their ripple/thermal-qualified physical selection and spatial allocation remain unresolved. A native geometric pass does not establish that the complete 2.5 kW power converter fits, works, remains isolated, stays cool or meets IP67. Those qualifications remain pending.

Run `.venv-engineering/bin/python scripts/lab/neo-reference-mechanics.py --project engineering/projects/neo-reference` after actual CAD exists; repeat `--board lv-control` or `--board hv-control` to select boards. `--feasibility-only` writes only the source-exterior screen. `--check` verifies the current source/output hashes and bounded GLB bytes without replacing outputs. The negative-policy tests run with `.venv-engineering/bin/python -m unittest discover -s engineering/projects/neo-reference/mechanics/tests`.

Per-board `verification.json` and the top-level `index.json` distinguish geometry evidence from unresolved physical/design gates. Public inspection artifacts are native-derived STEP/STL/GLB and reproduction source. `assembly.FCStd` is a native ZIP container and must remain a private, hashed artifact. All package models are either attributed generic source geometry or explicitly declared envelopes; missing package heights/models must be reported, never invented from a photograph.

Native preview tessellation uses FreeCAD's absolute **0.05 mm linear** and **0.5 rad angular** deflection settings. The independently checked package bounds retain a 0.052 mm tolerance. The GLB encoder losslessly indexes identical float32 positions/flat normals and shares exact repeated buffers; it preserves every nondegenerate native face, actual reference anchor and mounting bore. The unchanged limits are 12 MiB per GLB and one million decoded vertices. Native STEP solids and actual BRep pad-frame distance checks remain separate from this visual tessellation.

The complete measured board population's one-plane area is {total:,.0f} mm² when all native board types have been rendered; see `exterior-feasibility.json` for the measured completeness flag and quantities. An area larger than the source external face rules out that single coplanar proposal before walls, gaps, wire or cooling space. It does not identify the commercial internal arrangement. `bench-layout.json` and `bench-layout.svg`, when present, propose an explicitly larger independent bench chassis from actual board-instance bounds. This is a placement candidate, without qualified thermal, insulation or enclosure construction.
""")
    return data


def point_in_polygon(point, polygon):
    x, y = point
    inside = False
    for a, b in zip(polygon, polygon[1:] + polygon[:1]):
        if (a[1] > y) != (b[1] > y) and x < (b[0] - a[0]) * (y - a[1]) / (
            b[1] - a[1]
        ) + a[0]:
            inside = not inside
    return inside


def segment_distance(point, a, b):
    vx, vy = b[0] - a[0], b[1] - a[1]
    t = (
        max(
            0.0,
            min(
                1.0,
                ((point[0] - a[0]) * vx + (point[1] - a[1]) * vy) / (vx * vx + vy * vy),
            ),
        )
        if vx or vy
        else 0
    )
    return math.hypot(point[0] - a[0] - t * vx, point[1] - a[1] - t * vy)


def polygon_distance(a, b):
    def cross(p, q, r):
        return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])

    edges_a, edges_b = list(zip(a, a[1:] + a[:1])), list(zip(b, b[1:] + b[:1]))
    if point_in_polygon(a[0], b) or point_in_polygon(b[0], a):
        return 0.0
    for p, q in edges_a:
        for r, s in edges_b:
            if (
                cross(p, q, r) * cross(p, q, s) < 0
                and cross(r, s, p) * cross(r, s, q) < 0
            ):
                return 0.0
    return min(
        [segment_distance(p, r, s) for p in a for r, s in edges_b]
        + [segment_distance(p, r, s) for p in b for r, s in edges_a]
    )


def native_readback():
    """Executed by the installed KiCad Python runtime; source PCB stays read-only."""
    import pcbnew

    sys.path.insert(0, str(ROOT / "scripts/engineering"))
    from pilot_sexpr import child, children, loads

    pcb = Path(os.environ["NEO_MECHANICS_PCB"])
    output = Path(os.environ["NEO_MECHANICS_OUTPUT"])
    board = pcbnew.LoadBoard(str(pcb))
    tree = loads(pcb.read_text())
    outlines = []
    for item in tree:
        if (
            isinstance(item, list)
            and item
            and item[0] in ("gr_line", "gr_rect")
            and child(item, "layer", [None, None])[1] == "Edge.Cuts"
        ):
            for key in ("start", "end"):
                outlines.append([float(v) for v in child(item, key)[1:3]])
    if not outlines:
        raise ValueError(
            "Actual PCB has no supported straight/rectangular native outline"
        )
    x0, y0 = min(p[0] for p in outlines), min(p[1] for p in outlines)
    x1, y1 = max(p[0] for p in outlines), max(p[1] for p in outlines)

    def world(point):
        return [float(point[0]) - x0, y1 - float(point[1])]

    footprints = {fp.GetReference(): fp for fp in board.GetFootprints()}
    records, holes, source_models, missing = [], [], {}, []
    for footprint in children(tree, "footprint"):
        properties = {str(p[1]): str(p[2]) for p in children(footprint, "property")}
        reference = properties.get("Reference")
        actual = footprints[reference]
        p = actual.GetPosition()
        anchor = world([pcbnew.ToMM(p.x), pcbnew.ToMM(p.y)])
        angle = actual.GetOrientationDegrees()
        theta = math.radians(angle)

        def local(point, anchor=anchor, theta=theta):
            a, b = float(point[0]), float(point[1])
            return [
                anchor[0] + math.cos(theta) * a + math.sin(theta) * b,
                anchor[1] + math.sin(theta) * a - math.cos(theta) * b,
            ]

        pads = []
        for pad in actual.Pads():
            at = pad.GetPosition()
            drill = pad.GetDrillSize()
            copper = pad.GetBoundingBox()
            corners = [
                world([pcbnew.ToMM(copper.GetX()), pcbnew.ToMM(copper.GetY())]),
                world(
                    [
                        pcbnew.ToMM(copper.GetX() + copper.GetWidth()),
                        pcbnew.ToMM(copper.GetY() + copper.GetHeight()),
                    ]
                ),
            ]
            pads.append(
                {
                    "number": pad.GetNumber(),
                    "point_mm": world([pcbnew.ToMM(at.x), pcbnew.ToMM(at.y)]),
                    "drill_mm": [pcbnew.ToMM(drill.x), pcbnew.ToMM(drill.y)],
                    "net": pad.GetNetname(),
                    "copper_bounds_mm": [
                        min(p[0] for p in corners),
                        min(p[1] for p in corners),
                        max(p[0] for p in corners),
                        max(p[1] for p in corners),
                    ],
                }
            )
        if (
            "MountingHole" in str(footprint[1])
            or any(pad[2] == "np_thru_hole" for pad in children(footprint, "pad"))
            and not any(pad["number"] for pad in pads)
        ):
            if (
                len(pads) != 1
                or abs(pads[0]["drill_mm"][0] - pads[0]["drill_mm"][1]) > 1e-6
            ):
                raise ValueError("Unsupported native mounting-hole shape")
            holes.append(
                {
                    "reference": reference,
                    "x_mm": pads[0]["point_mm"][0],
                    "y_mm": pads[0]["point_mm"][1],
                    "diameter_mm": pads[0]["drill_mm"][0],
                }
            )
            continue
        points = []
        for item in footprint:
            if not isinstance(item, list) or child(item, "layer", [None, None])[
                1
            ] not in ("F.CrtYd", "B.CrtYd"):
                continue
            if item[0] in ("fp_rect", "fp_line"):
                a, b = child(item, "start"), child(item, "end")
                if item[0] == "fp_rect":
                    points += [
                        local([a[1], a[2]]),
                        local([a[1], b[2]]),
                        local([b[1], b[2]]),
                        local([b[1], a[2]]),
                    ]
                else:
                    points += [local(a[1:3]), local(b[1:3])]
            elif item[0] == "fp_poly":
                points += [local(p[1:3]) for p in children(child(item, "pts"), "xy")]
            elif item[0] == "fp_circle":
                a, b = child(item, "center"), child(item, "end")
                radius = math.hypot(
                    float(b[1]) - float(a[1]), float(b[2]) - float(a[2])
                )
                centre = local(a[1:3])
                points += [
                    [centre[0] + dx * radius, centre[1] + dy * radius]
                    for dx, dy in ((-1, -1), (-1, 1), (1, 1), (1, -1))
                ]
            elif item[0] == "fp_arc":
                # The enclosing circle is conservative for any swept arc.
                a, b, c = (
                    [float(v) for v in child(item, key)[1:3]]
                    for key in ("start", "mid", "end")
                )
                denominator = 2 * (
                    a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1])
                )
                if abs(denominator) < 1e-9:
                    points += [local(p) for p in (a, b, c)]
                else:
                    s = [p[0] ** 2 + p[1] ** 2 for p in (a, b, c)]
                    centre = [
                        (
                            s[0] * (b[1] - c[1])
                            + s[1] * (c[1] - a[1])
                            + s[2] * (a[1] - b[1])
                        )
                        / denominator,
                        (
                            s[0] * (c[0] - b[0])
                            + s[1] * (a[0] - c[0])
                            + s[2] * (b[0] - a[0])
                        )
                        / denominator,
                    ]
                    radius = math.dist(centre, a)
                    centre = local(centre)
                    points += [
                        [centre[0] + dx * radius, centre[1] + dy * radius]
                        for dx, dy in ((-1, -1), (-1, 1), (1, 1), (1, -1))
                    ]
        if not points:
            raise ValueError(
                "Actual populated footprint has no supported controlled courtyard: "
                + reference
            )
        bounds = [
            min(p[0] for p in points),
            min(p[1] for p in points),
            max(p[0] for p in points),
            max(p[1] for p in points),
        ]
        models = children(footprint, "model")
        if len(models) > 1:
            raise ValueError(
                "Multiple models need an explicit reviewed merge: " + reference
            )
        model = None
        if models:
            item = models[0]
            raw = str(item[1])
            path_text = raw.replace("${KIPRJMOD}", str(pcb.parent)).replace(
                "${KICAD10_3DMODEL_DIR}",
                str(
                    ROOT / ".tools/apps/KiCad/KiCad.app/Contents/SharedSupport/3dmodels"
                ),
            )
            if "$" in path_text:
                raise ValueError("Unreviewed package-model environment variable")
            path = Path(path_text)
            if not path.is_absolute():
                path = pcb.parent / path
            if path.suffix.lower() == ".wrl" and path.with_suffix(".step").is_file():
                path = path.with_suffix(".step")
            path = path.resolve()
            allowed = (
                Path(os.environ["NEO_MECHANICS_PROJECT"]).resolve(),
                (
                    ROOT / ".tools/apps/KiCad/KiCad.app/Contents/SharedSupport/3dmodels"
                ).resolve(),
            )
            if (
                not path.is_file()
                or path.suffix.lower() not in (".step", ".stp")
                or not any(path.is_relative_to(root) for root in allowed)
            ):
                raise ValueError(
                    "Missing/out-of-project native package STEP: " + reference
                )
            for key, expected in (
                ("offset", [0, 0, 0]),
                ("rotate", [0, 0, 0]),
                ("scale", [1, 1, 1]),
            ):
                element = child(item, key)
                values = (
                    [float(v) for v in child(element, "xyz")[1:4]]
                    if element
                    else expected
                )
                if any(abs(a - b) > 1e-9 for a, b in zip(values, expected)):
                    raise ValueError(
                        "Package transform requires explicit native review: "
                        + reference
                    )
            model = {
                "path": path.relative_to(ROOT).as_posix(),
                "sha256": sha(path),
                "bytes": path.stat().st_size,
                "scope": "generic-kicad-package, not manufacturer-qualified",
            }
            source_models[model["path"]] = model["sha256"]
        height = next(
            (
                float(properties[k])
                for k in ("HeightEnvelopeMm", "Height_mm", "height_mm")
                if properties.get(k)
            ),
            None,
        )
        if model is None and (
            height is None or not math.isfinite(height) or height <= 0
        ):
            missing.append(reference)
        record = {
            "reference": reference,
            "footprint": str(footprint[1]),
            "mpn": properties.get("MPN") or properties.get("ManufacturerPartNumber"),
            "value": actual.GetValue(),
            "native_position_mm": [pcbnew.ToMM(p.x), pcbnew.ToMM(p.y)],
            "position_mm": anchor,
            "native_rotation_deg": angle,
            "rotation_deg": -angle,
            "bounds_mm": bounds,
            "pads": pads,
            "package_model": model,
            "declared_height_mm": height,
            "properties": properties,
            "side": "bottom" if actual.GetLayer() == pcbnew.B_Cu else "top",
            "connector": str(footprint[1])
            .split(":")[-1]
            .startswith(("PinHeader", "PinSocket", "TerminalBlock", "Conn")),
        }
        records.append(record)
    keepouts = []
    for zone in children(tree, "zone"):
        keepout = child(zone, "keepout")
        polygon = child(zone, "polygon")
        if keepout and polygon:
            polygon = [world(p[1:3]) for p in children(child(polygon, "pts"), "xy")]
            keepouts.append(
                {
                    "name": str(
                        child(zone, "name", [None, "unnamed-native-rule-area"])[1]
                    ),
                    "polygon_mm": polygon,
                    "rules": {
                        str(item[0]): str(item[1])
                        for item in keepout[1:]
                        if isinstance(item, list) and len(item) > 1
                    },
                    "layers": [str(v) for v in child(zone, "layers", [None])[1:]]
                    or [str(child(zone, "layer", [None, ""])[1])],
                }
            )
    fills = []
    for zone in children(tree, "zone"):
        for polygon in children(zone, "filled_polygon"):
            fills.append(
                {
                    "layer": str(child(polygon, "layer", [None, ""])[1]),
                    "points_mm": [
                        world(p[1:3]) for p in children(child(polygon, "pts"), "xy")
                    ],
                }
            )
    tracks = [
        {
            "start_mm": world(child(item, "start")[1:3]),
            "end_mm": world(child(item, "end")[1:3]),
            "width_mm": float(child(item, "width")[1]),
        }
        for item in children(tree, "segment")
    ]
    save(
        output / "native-readback.json",
        {
            "schema_version": 1,
            "status": "passed" if not missing else "missing_declared_geometry",
            "kicad_version": pcbnew.GetBuildVersion(),
            "source_pcb_sha256": sha(pcb),
            "native_origin_mm": [x0, y1],
            "board_dimensions_mm": [
                x1 - x0,
                y1 - y0,
                float(child(child(tree, "general"), "thickness")[1]),
            ],
            "native_reference_count": len(footprints),
            "components": records,
            "mounting_holes": holes,
            "source_models": source_models,
            "missing_package_or_height_refs": missing,
            "keepouts": keepouts,
            "tracks": tracks,
            "vias": [
                {
                    "point_mm": world(child(item, "at")[1:3]),
                    "diameter_mm": float(child(item, "size")[1]),
                }
                for item in children(tree, "via")
            ],
            "filled_polygons": fills,
            "copper_layers": [
                str(v[1])
                for v in child(tree, "layers")[1:]
                if isinstance(v, list) and len(v) > 1 and str(v[1]).endswith(".Cu")
            ],
        },
    )
    if missing:
        raise ValueError(
            "No invented package heights; missing reviewed geometry for: "
            + ", ".join(missing)
        )
    print("NEO_NATIVE_READBACK_COMPLETE")


def rectangle(bounds):
    x0, y0, x1, y1 = bounds
    return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]


def clipped_area(points, bounds):
    """Signed-path clipping also retains KiCad's bridged hole subtraction."""
    x0, y0, x1, y1 = bounds
    result = points
    for axis, limit, lower in (
        (0, x0, True),
        (0, x1, False),
        (1, y0, True),
        (1, y1, False),
    ):
        old, result = result, []
        if not old:
            return 0.0
        for a, b in zip(old[-1:] + old[:-1], old):
            ina = a[axis] >= limit if lower else a[axis] <= limit
            inb = b[axis] >= limit if lower else b[axis] <= limit
            if ina != inb:
                fraction = (limit - a[axis]) / (b[axis] - a[axis])
                result.append([a[i] + fraction * (b[i] - a[i]) for i in range(2)])
            if inb:
                result.append(b)
    return (
        abs(
            sum(
                a[0] * b[1] - a[1] * b[0]
                for a, b in zip(result, result[1:] + result[:1])
            )
        )
        / 2
        if result
        else 0.0
    )


def placement_checks(readback, board_id, design=None):
    width, height, thickness = readback["board_dimensions_mm"]
    components = readback["components"]
    overlaps = []
    gap = math.inf
    outside = []
    for i, a in enumerate(components):
        bounds = a["bounds_mm"]
        if bounds[0] < 0 or bounds[1] < 0 or bounds[2] > width or bounds[3] > height:
            outside.append(a["reference"])
        for b in components[i + 1 :]:
            distance = polygon_distance(rectangle(bounds), rectangle(b["bounds_mm"]))
            gap = min(gap, distance)
            if distance < 1e-6:
                overlaps.append([a["reference"], b["reference"]])
    mounts = []
    for hole in readback["mounting_holes"]:
        x, y = hole["x_mm"], hole["y_mm"]
        nearest = min(
            (
                math.hypot(
                    max(c["bounds_mm"][0] - x, 0, x - c["bounds_mm"][2]),
                    max(c["bounds_mm"][1] - y, 0, y - c["bounds_mm"][3]),
                )
                - hole["diameter_mm"] / 2,
                c["reference"],
            )
            for c in components
        )
        mounts.append(
            {
                **hole,
                "nearest_component": nearest[1],
                "courtyard_from_bore_edge_mm": nearest[0],
                "screw_head_and_tool_clearance": "pending specification/physical fit",
            }
        )
    isolation = {
        "status": "not_claimed_on_this_board",
        "safety_qualified": False,
        "native_rule_areas": len(readback["keepouts"]),
        "physical_insulation_testing": "pending",
    }
    declarations = (design or {}).get("keepouts", [])
    if board_id == "hv-control" and not any(
        k.get("id") == "iso-link-barrier" for k in declarations
    ):
        raise ValueError(
            "HV isolation layout target must be explicit in CAD design.json"
        )
    rule_checks = []
    for declared in declarations:
        proposed = declared["polygon_mm"]
        bounds = [
            min(p[0] for p in proposed),
            min(p[1] for p in proposed),
            max(p[0] for p in proposed),
            max(p[1] for p in proposed),
        ]
        polygon = rectangle(bounds)
        if {tuple(p) for p in polygon} != {tuple(p) for p in proposed}:
            raise ValueError(
                "Independent isolation checker requires an explicit rectangular strip"
            )
        expected_edges = {tuple(p) for p in polygon}
        matching = [
            k
            for k in readback["keepouts"]
            if {tuple(round(v, 5) for v in p) for p in k["polygon_mm"]}
            == expected_edges
        ]
        layers = {v for k in matching for v in k["layers"]}
        all_copper = "*.Cu" in layers or set(readback["copper_layers"]) <= layers
        rules_forbid_copper = bool(matching) and all(
            all(
                k["rules"].get(rule) == "not_allowed"
                for rule in ("tracks", "vias", "pads", "copperpour")
            )
            for k in matching
        )
        tracks = [
            i
            for i, t in enumerate(readback["tracks"])
            if polygon_distance([t["start_mm"], t["end_mm"]], polygon)
            < t["width_mm"] / 2 - 1e-6
        ]
        pads = [
            c["reference"] + "." + p["number"]
            for c in components
            for p in c["pads"]
            if polygon_distance(rectangle(p["copper_bounds_mm"]), polygon) < 1e-6
        ]
        vias = [
            i
            for i, v in enumerate(readback["vias"])
            if point_in_polygon(v["point_mm"], polygon)
            or min(
                segment_distance(v["point_mm"], a, b)
                for a, b in zip(polygon, polygon[1:] + polygon[:1])
            )
            < v["diameter_mm"] / 2 - 1e-6
        ]
        fill_area = sum(
            clipped_area(p["points_mm"], bounds) for p in readback["filled_polygons"]
        )
        bridges = [
            c["reference"]
            for c in components
            if polygon_distance(rectangle(c["bounds_mm"]), polygon) < 1e-6
        ]
        allowed = declared.get("allowed_package_bridge")
        unexpected = [r for r in bridges if r != allowed]
        isolation = {
            "id": declared["id"],
            "status": "declared_geometry_checked"
            if matching
            and all_copper
            and rules_forbid_copper
            and not tracks
            and not pads
            and not vias
            and fill_area < 1e-5
            and not unexpected
            else "requires_review",
            "source_basis": "Explicit independent CAD design.json isolation policy; only its declared package may bridge. This is not a certified minimum clearance/creepage.",
            "strip_bounds_mm": bounds,
            "declared_width_mm": bounds[2] - bounds[0],
            "native_matching_rule_areas": len(matching),
            "all_copper_layers_covered": all_copper,
            "native_rules_forbid_tracks_vias_pads_pours": rules_forbid_copper,
            "track_intrusions": tracks,
            "pad_intrusions": pads,
            "via_intrusions": vias,
            "filled_copper_in_strip_mm2": fill_area,
            "package_bridges": bridges,
            "unexpected_package_bridges": unexpected,
            "safety_qualified": False,
            "physical_insulation_testing": "pending",
        }
        rule_checks.append(isolation)
    if len(rule_checks) > 1:
        isolation = {
            "status": "declared_geometry_checked"
            if all(k["status"] == "declared_geometry_checked" for k in rule_checks)
            else "requires_review",
            "safety_qualified": False,
            "physical_insulation_testing": "pending",
        }
    return {
        "status": "geometry_checked"
        if not overlaps
        and not outside
        and all(h["courtyard_from_bore_edge_mm"] > 0 for h in mounts)
        and isolation["status"] != "requires_review"
        else "requires_review",
        "method": "Conservative native courtyard AABBs, exact native anchors/mount bores and declared rule-area copper geometry; not assembly qualification",
        "outside_board_courtyards": outside,
        "courtyard_aabb_overlaps": overlaps,
        "minimum_courtyard_aabb_gap_mm": gap if math.isfinite(gap) else None,
        "mounting_clearances": mounts,
        "isolation": isolation,
        "declared_rule_area_checks": rule_checks,
        "board_dimensions_mm": [width, height, thickness],
    }


def neo_metadata(contract):
    return {
        "modelKind": "board-assembly",
        "designRevision": contract["design_revision"],
        "sourcePcbSha256": contract["source_pcb_sha256"],
        "sourceBoardStepSha256": contract["source_board_step_sha256"],
        "contractHash": contract["contract_hash"],
        "boardDimensionsMm": contract["board_dimensions_mm"],
        "componentCount": len(contract["components"]),
        "packageModelCount": sum(
            c["kind"] == "package-model" for c in contract["components"]
        ),
        "envelopeCount": sum(
            c["kind"] == "component-envelope" for c in contract["components"]
        ),
        "units": "metres",
        "upAxis": "+Y",
        "boardToGltf": "[x,z,-y] / 1000",
        "scope": SCOPE,
        "boardId": contract["board_id"],
        "isManufacturerInternalDesign": False,
        "fullPowerAssemblyGeometryQualified": False,
    }


def validate_neo_glb(path, contract):
    codec = helper()
    document, binary = codec.read_glb(path)
    meta = neo_metadata(contract)
    if (
        document.get("asset", {}).get("extras") != meta
        or document["nodes"][0].get("extras") != meta
    ):
        raise ValueError("NEO GLB provenance differs from its actual CAD contract")
    nodes = document["nodes"][1:]
    expected = {c["reference"]: c for c in contract["components"]}
    if len(nodes) != len(expected) + 1 or {n.get("name") for n in nodes} != {
        "PCB",
        *expected,
    }:
        raise ValueError(
            "NEO GLB contains missing, duplicate or unrelated component geometry"
        )
    if document["nodes"][0].get("children") != list(range(1, len(nodes) + 1)):
        raise ValueError("NEO GLB assembly hierarchy does not preserve reference nodes")
    total_vertices = total_triangles = 0
    actual_board = None
    for node in nodes:
        if any(key in node for key in ("matrix", "rotation", "scale", "children")):
            raise ValueError("NEO GLB uses an unreviewed reference transform")
        origin = node.get("translation", [])
        if len(origin) != 3 or not all(math.isfinite(v) and abs(v) < 1 for v in origin):
            raise ValueError("Unbounded NEO GLB reference origin")
        points, triangles = [], []
        for primitive in document["meshes"][node["mesh"]]["primitives"]:
            if primitive.get("mode") != 4:
                raise ValueError("NEO preview is not native triangle geometry")
            positions = codec._accessor(
                document, binary, primitive["attributes"]["POSITION"], "VEC3", 5126
            )
            normals = codec._accessor(
                document, binary, primitive["attributes"]["NORMAL"], "VEC3", 5126
            )
            indices = [
                v[0]
                for v in codec._accessor(
                    document, binary, primitive["indices"], "SCALAR", 5125
                )
            ]
            if (
                len(positions) != len(normals)
                or len(indices) % 3
                or any(v >= len(positions) for v in indices)
            ):
                raise ValueError("NEO GLB native buffers/indices disagree")
            if any(abs(sum(v * v for v in n) - 1) > 1e-4 for n in normals):
                raise ValueError("Invalid native preview normal")
            offset = len(points)
            points.extend(
                [
                    [
                        (p[0] + origin[0]) * 1000,
                        -(p[2] + origin[2]) * 1000,
                        (p[1] + origin[1]) * 1000,
                    ]
                    for p in positions
                ]
            )
            triangles.extend(
                tuple(v + offset for v in indices[i : i + 3])
                for i in range(0, len(indices), 3)
            )
            total_vertices += len(positions)
            total_triangles += len(indices) // 3
        if not points:
            raise ValueError("Missing native NEO geometry")
        low, high = codec._bounds(points)
        if any(abs(v) > 1000 or not math.isfinite(v) for p in points for v in p):
            raise ValueError("NEO geometry exceeds its numeric envelope")
        if node["name"] == "PCB":
            width, height, thickness = contract["board_dimensions_mm"]
            if any(
                abs(a - b) > 0.002
                for a, b in zip(low + high, [0, 0, 0, width, height, thickness])
            ):
                raise ValueError(
                    "GLB PCB geometry does not match native outline/thickness"
                )
            actual_board = (points, triangles)
        else:
            component = expected[node["name"]]
            extras = node.get("extras", {})
            if (
                extras.get("reference") != component["reference"]
                or extras.get("kind") != component["kind"]
            ):
                raise ValueError(
                    "NEO GLB package/source scope differs from the CAD record"
                )
            logical = [origin[0] * 1000, -origin[2] * 1000, origin[1] * 1000]
            if any(abs(a - b) > 1e-5 for a, b in zip(logical, component["origin_mm"])):
                raise ValueError("GLB component floats away from its actual PCB anchor")
            if any(
                abs(a - b) > 0.002
                for a, b in zip(
                    low + high,
                    component.get(
                        "preview_mesh_bounds_mm", component["actual_bounds_mm"]
                    )[0]
                    + component.get(
                        "preview_mesh_bounds_mm", component["actual_bounds_mm"]
                    )[1],
                )
            ):
                raise ValueError(
                    "GLB component geometry differs from native package tessellation"
                )
            if (
                component.get("source_model")
                and extras.get("sourceModelSha256")
                != component["source_model"]["sha256"]
            ):
                raise ValueError("NEO GLB source package hash differs")
    if total_vertices > codec.MAX_VERTICES:
        raise ValueError("NEO GLB exceeds vertex budget")
    for hole in contract["mounting_holes"]:
        if codec._vertical_hits(*actual_board, hole["x_mm"], hole["y_mm"]):
            raise ValueError("NEO GLB capped a real native mounting hole")
    return {
        "status": "passed",
        "source_pcb_sha256": contract["source_pcb_sha256"],
        "design_revision": contract["design_revision"],
        "mesh_nodes": len(nodes),
        "component_count": len(expected),
        "package_model_count": meta["packageModelCount"],
        "envelope_count": meta["envelopeCount"],
        "vertices": total_vertices,
        "triangles": total_triangles,
        "mounting_holes_open": len(contract["mounting_holes"]),
        "self_contained": True,
        "scope": SCOPE,
    }


def write_compact_native_assembly(path, contract, native_meshes, codec):
    """Losslessly index the native float32 positions/normals; retain every face.

    Repeated exact vertex/normal bytes and exact buffer payloads are shared. This
    changes storage only: no simplification, normal smoothing, mesh tolerance or
    PCB mounting-hole geometry is changed from the native tessellation.
    """
    expected = {c["reference"] for c in contract["components"]}
    if (
        len(native_meshes) != len(expected) + 1
        or len(native_meshes) > codec.MAX_MESHES
        or {m["name"] for m in native_meshes} != {"PCB", *expected}
    ):
        raise ValueError("Native mesh identities disagree with populated parts")
    metadata = neo_metadata(contract)
    document = {
        "asset": {
            "version": "2.0",
            "generator": "Board Factory lossless indexed native CAD assembly v1",
            "extras": metadata,
        },
        "scene": 0,
        "scenes": [{"nodes": [0], "extras": metadata}],
        "nodes": [{"name": "BoardAssembly", "children": [], "extras": metadata}],
        "meshes": [],
        "accessors": [],
        "bufferViews": [],
        "materials": [
            {
                "name": name,
                "pbrMetallicRoughness": {
                    "baseColorFactor": color,
                    "metallicFactor": metal,
                    "roughnessFactor": rough,
                },
            }
            for _, name, color, metal, rough in codec.MATERIALS
        ],
    }
    material_ids = {row[0]: i for i, row in enumerate(codec.MATERIALS)}
    binary = bytearray()
    buffers = {}
    total_vertices = 0

    def append_buffer(payload, target):
        key = (target, hashlib.sha256(payload).digest())
        if key in buffers:
            previous, stored = buffers[key]
            if stored != payload:
                raise ValueError("Native buffer digest collision")
            return previous
        binary.extend(b"\0" * (-len(binary) % 4))
        view = len(document["bufferViews"])
        document["bufferViews"].append(
            {
                "buffer": 0,
                "byteOffset": len(binary),
                "byteLength": len(payload),
                "target": target,
            }
        )
        binary.extend(payload)
        buffers[key] = (view, payload)
        return view

    def primitive(group, origin):
        nonlocal total_vertices
        source, triangles = group["pointsMm"], group["triangles"]
        if (
            not source
            or len(source) > codec.MAX_VERTICES
            or len(origin) != 3
            or not triangles
            or len(triangles) * 3 > codec.MAX_VERTICES
            or any(
                len(p) != 3 or not all(math.isfinite(v) and abs(v) <= 1000 for v in p)
                for p in [*source, origin]
            )
        ):
            raise ValueError("Unbounded native preview geometry")
        if any(
            len(t) != 3
            or any(type(i) is not int or not 0 <= i < len(source) for i in t)
            for t in triangles
        ):
            raise ValueError("Native preview triangle references an invalid vertex")
        local = [tuple(p[i] - origin[i] for i in range(3)) for p in source]
        reverse = group.get("closed", True) and codec._volume(local, triangles) < 0
        position_bytes, normal_bytes, indices = bytearray(), bytearray(), []
        positions, vertices = [], {}
        for triangle in triangles:
            order = (triangle[0], triangle[2], triangle[1]) if reverse else triangle
            point_bytes = [struct.pack("<3f", *codec._gltf(local[i])) for i in order]
            points = [struct.unpack("<3f", b) for b in point_bytes]
            normal = codec._cross(
                tuple(points[1][i] - points[0][i] for i in range(3)),
                tuple(points[2][i] - points[0][i] for i in range(3)),
            )
            length = math.sqrt(sum(v * v for v in normal))
            if length <= 1e-20:
                continue
            encoded_normal = struct.pack("<3f", *(v / length for v in normal))
            for encoded_point, point in zip(point_bytes, points):
                key = encoded_point + encoded_normal
                if key not in vertices:
                    vertices[key] = len(positions)
                    positions.append(point)
                    position_bytes.extend(encoded_point)
                    normal_bytes.extend(encoded_normal)
                indices.append(vertices[key])
        if not positions:
            raise ValueError("Native preview contains no nondegenerate triangles")
        count = len(positions)
        total_vertices += count
        if total_vertices > codec.MAX_VERTICES:
            raise ValueError(
                "Assembly preview exceeds its reviewed vertex budget: "
                + str(total_vertices)
            )
        position_view = append_buffer(bytes(position_bytes), 34962)
        normal_view = append_buffer(bytes(normal_bytes), 34962)
        index_view = append_buffer(
            struct.pack("<" + "I" * len(indices), *indices), 34963
        )
        first = len(document["accessors"])
        minimum, maximum = codec._bounds(positions)
        document["accessors"].extend(
            [
                {
                    "bufferView": position_view,
                    "componentType": 5126,
                    "count": count,
                    "type": "VEC3",
                    "min": minimum,
                    "max": maximum,
                },
                {
                    "bufferView": normal_view,
                    "componentType": 5126,
                    "count": count,
                    "type": "VEC3",
                },
                {
                    "bufferView": index_view,
                    "componentType": 5125,
                    "count": len(indices),
                    "type": "SCALAR",
                },
            ]
        )
        return {
            "mode": 4,
            "attributes": {"POSITION": first, "NORMAL": first + 1},
            "indices": first + 2,
            "material": material_ids[group["material"]],
        }

    for mesh in native_meshes:
        groups = mesh.get("primitives", [mesh])
        if not groups or len(groups) > 256:
            raise ValueError("Unbounded native material primitive count")
        document["meshes"].append(
            {
                "name": mesh["name"] + "-native-geometry",
                "primitives": [primitive(g, mesh["originMm"]) for g in groups],
            }
        )
        document["nodes"][0]["children"].append(len(document["nodes"]))
        document["nodes"].append(
            {
                "name": mesh["name"],
                "mesh": len(document["meshes"]) - 1,
                "translation": codec._gltf(mesh["originMm"]),
                "extras": mesh["extras"],
            }
        )
    document["buffers"] = [{"byteLength": len(binary)}]
    encoded = json.dumps(
        document, ensure_ascii=False, separators=(",", ":"), allow_nan=False
    ).encode()
    encoded += b" " * (-len(encoded) % 4)
    binary.extend(b"\0" * (-len(binary) % 4))
    length = 28 + len(encoded) + len(binary)
    if length > codec.MAX_GLB_BYTES:
        raise ValueError(
            "Assembly preview exceeds its reviewed byte budget: " + str(length)
        )
    Path(path).write_bytes(
        struct.pack("<III", 0x46546C67, 2, length)
        + struct.pack("<II", len(encoded), 0x4E4F534A)
        + encoded
        + struct.pack("<II", len(binary), 0x004E4942)
        + binary
    )
    return validate_neo_glb(path, contract)


def freecad_render():
    """Executed by actual FreeCADCmd, with geometry anchored to actual PCB readback."""
    import FreeCAD as App
    import MeshPart
    import Part

    output = Path(os.environ["NEO_MECHANICS_OUTPUT"])
    readback = json.loads((output / "native-readback.json").read_text())
    seed = json.loads((output / "render-input.json").read_text())
    width, height, thickness = readback["board_dimensions_mm"]
    board = Part.read(str(output / "native-board.step"))
    box = board.BoundBox
    if (
        abs(box.XLength - width) > 0.02
        or abs(box.YLength - height) > 0.02
        or not 0.5 < box.ZLength <= thickness + 0.02
    ):
        raise ValueError("KiCad STEP body and actual PCB outline/thickness disagree")
    dielectric_thickness = box.ZLength
    # The native dielectric excludes outer conductor/mask skins; retain the
    # source, and use full declared PCB thickness as the mechanical envelope.
    board.translate(App.Vector(-box.XMin, -box.YMin, -box.ZMin))
    scale = App.Matrix()
    scale.A33 = thickness / box.ZLength
    board = board.transformGeometry(scale)
    doc = App.newDocument("IndependentNeoReference")
    pcb = doc.addObject("Part::Feature", "PCB")
    pcb.Shape = board
    components = []
    meshes = []
    objects = [pcb]
    models = {}

    def mesh_record(name, shape, origin, material, extras):
        if not shape.isValid() or not shape.Solids or shape.Volume <= 0:
            raise ValueError("Invalid native solid: " + name)
        mesh = MeshPart.meshFromShape(
            Shape=shape, LinearDeflection=0.05, AngularDeflection=0.5, Relative=False
        )
        if not mesh.isSolid():
            raise ValueError("Native tessellation is not closed: " + name)
        points, triangles = mesh.Topology
        return {
            "name": name,
            "originMm": origin,
            "pointsMm": [[p.x, p.y, p.z] for p in points],
            "triangles": [list(t) for t in triangles],
            "material": material,
            "extras": extras,
        }

    meshes.append(
        mesh_record(
            "PCB",
            board,
            [0, 0, 0],
            "board",
            {"kind": "pcb", "reference": "PCB", "nativeVolumeMm3": board.Volume},
        )
    )
    part_metadata = seed.get("part_metadata", {})
    for part in readback["components"]:
        if part["side"] != "top":
            raise ValueError(
                "Bottom-side package transform needs independent native review: "
                + part["reference"]
            )
        reference = part["reference"]
        model = part["package_model"]
        origin = [*part["position_mm"], thickness]
        metadata = part_metadata.get(reference, {})
        model_scopes = [
            "; ".join(
                str(p[k]) for k in ("scope", "model_substitution_scope") if p.get(k)
            )
            for p in metadata.get("package_models", [])
            if p.get("available")
        ]
        declared_scope = str(
            metadata.get("model_scope")
            or metadata.get("geometry_scope")
            or part["properties"].get("ModelScope")
            or "; ".join(model_scopes)
            or "generic native package; actual purchased-part fit unqualified"
        )
        envelope = (
            any(
                word in declared_scope.lower()
                for word in ("envelope", "core-only", "placeholder")
            )
            or model is None
        )
        if model:
            model_path = ROOT / model["path"]
            if sha(model_path) != model["sha256"]:
                raise ValueError("Source package changed before CAD tessellation")
            if model["sha256"] not in models:
                models[model["sha256"]] = Part.read(str(model_path))
            shape = models[model["sha256"]].copy()
            shape.rotate(
                App.Vector(0, 0, 0), App.Vector(0, 0, 1), part["native_rotation_deg"]
            )
            shape.translate(App.Vector(*origin))
        else:
            x0, y0, x1, y1 = part["bounds_mm"]
            shape = Part.makeBox(
                x1 - x0,
                y1 - y0,
                part["declared_height_mm"],
                App.Vector(x0, y0, thickness),
            )
        # OpenCascade's default BRep box can conservatively bound spline
        # control points several millimetres outside a circular body. Use the
        # native optimal geometric box, then separately bind tessellated bounds.
        box = shape.optimalBoundingBox()
        if (
            max(
                abs(v)
                for v in (box.XMin, box.YMin, box.ZMin, box.XMax, box.YMax, box.ZMax)
            )
            > 1000
        ):
            raise ValueError("Source package exceeds reviewed render bounds")
        obj = doc.addObject(
            "Part::Feature", "Component_" + re.sub(r"\W", "_", reference)
        )
        obj.Label = reference + ": " + part["value"]
        obj.Shape = shape
        objects.append(obj)
        kind = "component-envelope" if envelope else "package-model"
        # Pad proximity is checked on the actual transformed source solid. This
        # detects reflected/rotated/offset package frames; a generic model still
        # does not prove purchased-part tolerance or lead solderability.
        pad_distances = []
        if model and not envelope:
            for pad in part["pads"]:
                probe = Part.Vertex(App.Vector(*pad["point_mm"], thickness))
                distance = shape.distToShape(probe)[0]
                pad_distances.append({"pad": pad["number"], "distance_mm": distance})
            if any(p["distance_mm"] > 1.0 for p in pad_distances):
                raise ValueError(
                    "Native package frame misses actual footprint pads: " + reference
                )
        record = {
            "reference": reference,
            "kind": kind,
            "origin_mm": origin,
            "actual_bounds_mm": [
                [box.XMin, box.YMin, box.ZMin],
                [box.XMax, box.YMax, box.ZMax],
            ],
            "source_model": model,
            "height_scope": declared_scope,
            "footprint": part["footprint"],
            "mpn": part["mpn"] or metadata.get("manufacturer_part_number"),
            "native_pad_frame_distances": pad_distances,
            "maximum_native_pad_distance_mm": max(
                (p["distance_mm"] for p in pad_distances), default=None
            ),
        }
        components.append(record)
        extras = {
            "reference": reference,
            "kind": kind,
            "footprint": part["footprint"],
            "mpn": part["mpn"],
            "value": part["value"],
            "rotationDeg": part["rotation_deg"],
            "positionMm": origin,
            "heightMm": box.ZLength,
            "heightSource": declared_scope,
            "geometrySource": "Actual native PCB anchor + sourced STEP geometry"
            if model
            else "Actual native courtyard + explicitly declared height envelope",
            "sourceModelPath": model["path"] if model else None,
            "sourceModelSha256": model["sha256"] if model else None,
            "sourceModelScope": declared_scope,
            "sourceModelSubstitutionScope": next(
                (
                    p.get("model_substitution_scope")
                    for p in metadata.get("package_models", [])
                    if p.get("model_substitution_scope")
                ),
                None,
            ),
        }
        footprint = part["footprint"].split(":")[-1]
        material = (
            "connector"
            if part["connector"]
            else "capacitor"
            if reference.startswith(("C", "L", "T"))
            else "passive"
            if reference.startswith("R")
            else "integrated"
        )
        complete = mesh_record(reference, shape, origin, material, extras)
        mesh_low = [min(p[i] for p in complete["pointsMm"]) for i in range(3)]
        mesh_high = [max(p[i] for p in complete["pointsMm"]) for i in range(3)]
        record["preview_mesh_bounds_mm"] = [mesh_low, mesh_high]
        record["native_optimal_bounds_method"] = "FreeCAD Part.Shape.optimalBoundingBox"
        record["tessellation_linear_deflection_mm"] = 0.05
        record["tessellation_angular_deflection_rad"] = 0.5
        if any(
            abs(a - b) > 0.052
            for a, b in zip(
                mesh_low + mesh_high,
                record["actual_bounds_mm"][0] + record["actual_bounds_mm"][1],
            )
        ):
            raise ValueError(
                "Native tessellation escapes its reviewed 0.05mm geometric deflection: "
                + reference
            )
        # Palette is illustrative; all geometry remains the native tessellation.
        groups = {material: [], "gold" if part["connector"] else "metal": []}
        angle = math.radians(-part["native_rotation_deg"])
        for triangle in complete["triangles"]:
            centre = [
                sum(complete["pointsMm"][i][axis] for i in triangle) / 3 - origin[axis]
                for axis in range(3)
            ]
            x = math.cos(angle) * centre[0] - math.sin(angle) * centre[1]
            y = math.sin(angle) * centre[0] + math.cos(angle) * centre[1]
            dimensions = re.search(r"_(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)mm", footprint)
            if part["connector"]:
                contact = centre[2] < -0.001 or centre[2] > 2.541
            elif dimensions and footprint.startswith(("LQFP", "SOIC", "TQFP", "TSSOP")):
                contact = (
                    abs(x) > float(dimensions[1]) / 2 + 0.001
                    or abs(y) > float(dimensions[2]) / 2 + 0.001
                )
            elif reference.startswith(("R", "C")):
                contact = abs(x) > box.XLength * 0.33
            else:
                contact = False
            groups[
                ("gold" if part["connector"] else "metal") if contact else material
            ].append(triangle)
        primitives = [
            {**complete, "triangles": tris, "material": mat, "closed": False}
            for mat, tris in groups.items()
            if tris
        ]
        meshes.append(
            {
                "name": reference,
                "originMm": origin,
                "extras": extras,
                "primitives": primitives,
            }
        )
    contract = {
        "schema_version": 1,
        "board_id": seed["board_id"],
        "design_revision": seed["design_revision"],
        "source_pcb_sha256": readback["source_pcb_sha256"],
        "source_board_step_sha256": sha(output / "native-board.step"),
        "board_dimensions_mm": [width, height, thickness],
        "components": components,
        "mounting_holes": readback["mounting_holes"],
        "preview_tessellation": {
            "engine": "FreeCAD MeshPart.meshFromShape",
            "linear_deflection_mm": 0.05,
            "angular_deflection_rad": 0.5,
            "relative": False,
            "mesh_bounds_tolerance_mm": 0.052,
            "encoding": "Lossless float32 position/flat-normal vertex indexing and exact buffer reuse; all nondegenerate native faces retained",
            "maximum_glb_bytes": 12 * 1024 * 1024,
            "maximum_decoded_vertices": 1_000_000,
        },
        "scope": SCOPE,
    }
    contract["contract_hash"] = digest(contract)
    save(output / "assembly-contract.json", contract)
    codec = helper()
    codec.scene_metadata = neo_metadata
    codec.validate_board_assembly = validate_neo_glb
    preview = write_compact_native_assembly(
        output / "board-assembly.glb", contract, meshes, codec
    )
    for hole in readback["mounting_holes"]:
        if board.isInside(
            App.Vector(hole["x_mm"], hole["y_mm"], thickness / 2), 1e-5, True
        ):
            raise ValueError("Native STEP capped an actual PCB mounting hole")
    doc.recompute()
    Part.export([pcb], str(output / "board.step"))
    Part.export(objects, str(output / "assembly.step"))
    mesh = MeshPart.meshFromShape(
        Shape=board, LinearDeflection=0.05, AngularDeflection=0.2, Relative=False
    )
    mesh.write(str(output / "board.stl"))
    doc.saveAs(str(output / "assembly.FCStd"))
    for name, expected_solids in (
        ("board.step", 1),
        ("assembly.step", sum(len(obj.Shape.Solids) for obj in objects)),
    ):
        imported = Part.read(str(output / name))
        if not imported.isValid() or len(imported.Solids) != expected_solids:
            raise ValueError("Native STEP export/readback lost a solid")
    import Mesh

    stl = Mesh.Mesh(str(output / "board.stl"))
    if (
        not stl.isSolid()
        or abs(stl.BoundBox.XLength - width) > 0.02
        or abs(stl.BoundBox.YLength - height) > 0.02
        or abs(stl.BoundBox.ZLength - thickness) > 0.02
    ):
        raise ValueError("Native STL readback differs from the PCB solid")
    App.closeDocument(doc.Name)
    opened = App.openDocument(str(output / "assembly.FCStd"))
    if len(
        [obj for obj in opened.Objects if hasattr(obj, "Shape") and obj.Shape.Solids]
    ) != len(objects):
        raise ValueError("Native document reopen lost a board/component")
    App.closeDocument(opened.Name)
    save(
        output / "native-render.json",
        {
            "status": "passed",
            "freecad_version": ".".join(App.Version()[:3]),
            "preview": preview,
            "native_document_reopened": True,
            "board_step_and_assembly_reimported": True,
            "board_stl_reimported": True,
            "native_pcb_dielectric_thickness_mm": dielectric_thickness,
            "scope": SCOPE,
            "engineering_approved": False,
            "manufacturing_ready": False,
            "physical_testing": "pending",
        },
    )
    print("NEO_FREECAD_RENDER_COMPLETE")


def run(command, output, label, env=None, timeout=300):
    result = subprocess.run(
        [str(v) for v in command],
        check=False,
        capture_output=True,
        text=True,
        timeout=timeout,
        env={**os.environ, "LC_ALL": "C", **(env or {})},
    )
    save(
        output / "logs" / (label + ".command.json"),
        {"argv": [str(v) for v in command], "returncode": result.returncode},
    )
    (output / "logs" / (label + ".log")).write_text(result.stdout + result.stderr)
    if result.returncode:
        raise RuntimeError(
            label + " failed; see " + str(output / "logs" / (label + ".log"))
        )
    return result


def relative(path, project):
    return Path(path).resolve().relative_to(project.resolve()).as_posix()


def fingerprints(project, board):
    paths = [
        Path(__file__),
        ROOT / "scripts/engineering/assembly_preview.py",
        ROOT / "scripts/engineering/pilot_sexpr.py",
        ROOT / "scripts/engineering/common.py",
        project / "specification.json",
    ]
    paths.extend(p for p in (project / "cad" / board).rglob("*") if p.is_file())
    return {p.relative_to(ROOT).as_posix(): sha(p) for p in sorted(set(paths))}


def asset(path, project, board, kind=None):
    public = path.suffix.lower() != ".fcstd"
    mime = {
        ".glb": "model/gltf-binary",
        ".step": "model/step",
        ".stl": "model/stl",
        ".json": "application/json",
        ".csv": "text/csv",
        ".md": "text/markdown",
        ".svg": "image/svg+xml",
        ".fcstd": "application/x-freecad",
    }.get(path.suffix.lower(), "application/octet-stream")
    result = {
        "path": relative(path, project),
        "board_id": board,
        "bytes": path.stat().st_size,
        "sha256": sha(path),
        "media_type": mime,
        "public": public,
    }
    if board is None:
        result.pop("board_id")
    if kind:
        result["preview_kind"] = kind
    if not public:
        result["private_reason"] = (
            "Native FreeCAD ZIP container; inspectable native source stays private"
        )
    return result


def write_boq(output, readback, contract):
    byref = {c["reference"]: c for c in contract["components"]}
    path = output / "modeled-boq.csv"
    fields = [
        "reference",
        "quantity",
        "value",
        "manufacturer_part_number",
        "footprint",
        "geometry_kind",
        "geometry_scope",
        "source_model_path",
        "source_model_sha256",
        "width_mm",
        "depth_mm",
        "height_mm",
        "procurement_status",
    ]
    with path.open("w", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fields)
        writer.writeheader()
        writer.writerow(
            {
                "reference": "PCB",
                "quantity": 1,
                "value": "Independent native PCB reference",
                "geometry_kind": "native-board-solid",
                "geometry_scope": "Actual generated outline/drills; fabrication and stackup qualification pending",
                "width_mm": contract["board_dimensions_mm"][0],
                "depth_mm": contract["board_dimensions_mm"][1],
                "height_mm": contract["board_dimensions_mm"][2],
                "procurement_status": "not released for manufacture",
            }
        )
        for p in readback["components"]:
            c = byref[p["reference"]]
            lo, hi = c["actual_bounds_mm"]
            model = c.get("source_model") or {}
            writer.writerow(
                {
                    "reference": p["reference"],
                    "quantity": 1,
                    "value": p["value"],
                    "manufacturer_part_number": c["mpn"],
                    "footprint": c["footprint"],
                    "geometry_kind": c["kind"],
                    "geometry_scope": c["height_scope"],
                    "source_model_path": model.get("path"),
                    "source_model_sha256": model.get("sha256"),
                    "width_mm": hi[0] - lo[0],
                    "depth_mm": hi[1] - lo[1],
                    "height_mm": hi[2] - lo[2],
                    "procurement_status": "selected part and tolerances require engineering review",
                }
            )


def bench_layout(project, entries):
    """Explicit independent placement candidate, using measured native modules."""
    byid = {b["id"]: b for b in entries}
    positions = [
        ("mppt-boost-1", "mppt-boost", 20, 20, 1),
        ("mppt-boost-2", "mppt-boost", 160, 20, 2),
        ("mppt-boost-3", "mppt-boost", 300, 20, 3),
        ("mppt-boost-4", "mppt-boost", 440, 20, 4),
        ("lv-control", "lv-control", 20, 150, None),
        ("hv-control", "hv-control", 20, 255, None),
        ("isolated-psfb", "isolated-psfb", 180, 150, None),
        ("grid-inverter", "grid-inverter", 430, 150, None),
    ]
    if not {p[1] for p in positions} <= set(byid):
        return []
    from html import escape

    inner = [640.0, 420.0]
    modules = []
    readbacks = {}
    for instance, board, x, y, channel in positions:
        entry = byid[board]
        report = json.loads((project / entry["verification_path"]).read_text())
        native = json.loads(
            (project / "mechanics" / board / "native-readback.json").read_text()
        )
        readbacks[board] = native
        lo, hi = report["assembly_bounds_mm"]
        bounds = [x + lo[0], y + lo[1], x + hi[0], y + hi[1]]
        minimum_edge = min(
            bounds[0], bounds[1], inner[0] - bounds[2], inner[1] - bounds[3]
        )
        modules.append(
            {
                "instance_id": instance,
                "board_id": board,
                "mppt_channel": channel,
                "quantity": 1,
                "position_mm": [x, y],
                "rotation_deg": 0,
                "board_dimensions_mm": entry["dimensions_mm"],
                "source_revision": entry["source_revision"],
                "source_pcb_sha256": entry["source_pcb_sha256"],
                "assembly_bounds_in_candidate_xy_mm": bounds,
                "board_assembly_local_z_bounds_mm": [lo[2], hi[2]],
                "proposed_mounting_sites_mm": [
                    {
                        "source_reference": h["reference"],
                        "x_mm": x + h["x_mm"],
                        "y_mm": y + h["y_mm"],
                        "drill_diameter_mm": h["diameter_mm"],
                        "fastener_and_standoff_selection": "pending",
                    }
                    for h in native["mounting_holes"]
                ],
                "minimum_planar_edge_clearance_mm": minimum_edge,
                "source_geometry_status": entry["status"],
                "domain": "LV/PV common return"
                if board in ("mppt-boost", "lv-control")
                else "mixed isolated LV/HV domains"
                if board == "isolated-psfb"
                else "HV_DC_N/grid with declared LV link island"
                if board == "hv-control"
                else "HV_DC_N/grid",
            }
        )
    separations = []
    for i, a in enumerate(modules):
        for b in modules[i + 1 :]:
            separation = polygon_distance(
                rectangle(a["assembly_bounds_in_candidate_xy_mm"]),
                rectangle(b["assembly_bounds_in_candidate_xy_mm"]),
            )
            separations.append(
                {
                    "a": a["instance_id"],
                    "b": b["instance_id"],
                    "xy_assembly_envelope_gap_mm": separation,
                }
            )
    corridors = []
    for name, bounds, purpose in (
        (
            "horizontal-module-harness",
            [20, 125, 630, 145],
            "20mm planar route reservation between MPPT row and main boards; cable diameter/bend radii/current/EMI pending",
        ),
        (
            "left-module-service",
            [145, 150, 175, 340],
            "30mm planar service reservation; not certified insulation or complete LV/HV domain segregation",
        ),
        (
            "high-voltage-dc-link",
            [410, 150, 425, 300],
            "15mm planar route reservation between PSFB and grid board; HV wiring/spacing/protection pending",
        ),
    ):
        conflicts = [
            m["instance_id"]
            for m in modules
            if polygon_distance(
                rectangle(bounds), rectangle(m["assembly_bounds_in_candidate_xy_mm"])
            )
            < 1e-6
        ]
        corridors.append(
            {
                "id": name,
                "bounds_mm": bounds,
                "purpose": purpose,
                "overlapping_module_envelopes": conflicts,
                "status": "planar_reservation_clear"
                if not conflicts
                else "requires_review",
            }
        )
    placement_pass = (
        all(m["minimum_planar_edge_clearance_mm"] > 0 for m in modules)
        and all(s["xy_assembly_envelope_gap_mm"] > 0 for s in separations)
        and not any(c["overlapping_module_envelopes"] for c in corridors)
    )
    data = {
        "schema_version": 1,
        "kind": "independent_bench_chassis_placement_candidate",
        "status": "planar_geometry_checked" if placement_pass else "requires_review",
        "coordinate_system": "Candidate inner-floor lower-left origin, X right/Y up, millimetres; actual module PCB lower-left at each declared position",
        "assumed_inner_footprint_mm": inner,
        "assumed_outer_dimensions_mm": [680, 460, 100],
        "enclosure_dimension_scope": "New independent assumed bench envelope only; construction, wall/base/lid thickness, mounting/standoffs, shielding, seals, cooling and usable interior Z are not designed or approved",
        "board_only_outer_height_screen": {
            "maximum_native_board_assembly_z_span_mm": max(
                m["board_assembly_local_z_bounds_mm"][1]
                - m["board_assembly_local_z_bounds_mm"][0]
                for m in modules
            ),
            "each_native_board_assembly_span_under_assumed_100mm_outer_height": all(
                m["board_assembly_local_z_bounds_mm"][1]
                - m["board_assembly_local_z_bounds_mm"][0]
                < 100
                for m in modules
            ),
            "usable_inner_z_mm": None,
            "scope": "Necessary bare-module height arithmetic only; base/lid, standoffs, cooling, insulation, wiring and missing external assemblies have no qualified vertical allocation",
        },
        "source_commercial_exterior_dimensions_mm": OUTER,
        "is_commercial_internal_layout": False,
        "instances": modules,
        "physical_board_instances": len(modules),
        "mppt_channels": [m["mppt_channel"] for m in modules if m["mppt_channel"]],
        "multiplicity_checked": sorted(
            m["mppt_channel"] for m in modules if m["mppt_channel"]
        )
        == [1, 2, 3, 4],
        "minimum_planar_edge_clearance_mm": min(
            m["minimum_planar_edge_clearance_mm"] for m in modules
        ),
        "minimum_interboard_xy_envelope_gap_mm": min(
            s["xy_assembly_envelope_gap_mm"] for s in separations
        ),
        "pairwise_separations": separations,
        "cable_corridor_reservations": corridors,
        "isolation_scope": "Measured planar module separations and native per-board isolation policy checks only. LV/PV return, HV_DC_N/grid and PE/chassis remain separate domains; harness routing, protective bonding, creepage, clearance, dielectric testing and approved insulation construction are pending.",
        "unallocated_spatial_requirements": [
            "External custom magnetics with winding/bobbin/clips and reviewed insulation",
            "Unselected external PV-input, LV-bus and HV DC-link capacitor banks with ripple/thermal-qualified physical parts and mounting",
            "Heatsink/coldplate, thermal interface, electrical isolation, airflow and case dissipation",
            "DC blocking, grid filter, bias supplies, relays/contactors, fuses and surge protection assemblies",
            "Power cable gauges, harness bend radii, PV/mains connectors, strain relief and PE bonding",
        ],
        "complete_system_fit_verified": False,
        "interior_vertical_fit_verified": False,
        "thermal_qualified": False,
        "ip67_qualified": False,
        "insulation_qualified": False,
        "engineering_approved": False,
        "manufacturing_ready": False,
        "physical_testing": "pending",
        "scope": SCOPE,
    }
    folder = project / "mechanics"
    save(folder / "bench-layout.json", data)
    with (folder / "bench-modules.csv").open("w", newline="") as handle:
        fields = [
            "instance_id",
            "board_id",
            "quantity",
            "mppt_channel",
            "x_mm",
            "y_mm",
            "width_mm",
            "height_mm",
            "source_revision",
            "source_pcb_sha256",
            "scope",
        ]
        writer = csv.DictWriter(handle, fieldnames=fields)
        writer.writeheader()
        for m in modules:
            writer.writerow(
                {
                    "instance_id": m["instance_id"],
                    "board_id": m["board_id"],
                    "quantity": 1,
                    "mppt_channel": m["mppt_channel"],
                    "x_mm": m["position_mm"][0],
                    "y_mm": m["position_mm"][1],
                    "width_mm": m["board_dimensions_mm"][0],
                    "height_mm": m["board_dimensions_mm"][1],
                    "source_revision": m["source_revision"],
                    "source_pcb_sha256": m["source_pcb_sha256"],
                    "scope": "Measured native board placement candidate; complete physical fit and thermal/safety approval pending",
                }
            )
    svg = [
        '<svg xmlns="http://www.w3.org/2000/svg" width="1064" height="840" viewBox="0 0 760 600" role="img" aria-labelledby="title desc">',
        '<title id="title">Independent NEO bench placement candidate</title>',
        '<desc id="desc">Actual native PCB outlines, mounting holes and courtyard bounds in an explicitly assumed larger bench chassis. Not a source commercial interior or qualified enclosure.</desc>',
        '<rect width="760" height="600" fill="#0c1423"/>',
        '<g font-family="Arial,sans-serif" fill="#e2e8f0"><text x="35" y="30" font-size="19" font-weight="bold">Independent bench placement candidate</text><text x="35" y="51" font-size="11">Assumed inner floor640×420mm · outer680×460×100mm · 8 actual PCB instances</text></g>',
        '<rect x="35" y="70" width="680" height="460" rx="8" fill="#1e293b" stroke="#94a3b8" stroke-dasharray="6 4"/>',
        '<rect x="55" y="90" width="640" height="420" fill="#111c2c" stroke="#64748b"/>',
    ]
    for c in corridors:
        x0, y0, x1, y1 = c["bounds_mm"]
        svg.append(
            f'<rect x="{55 + x0}" y="{510 - y1}" width="{x1 - x0}" height="{y1 - y0}" fill="#475569" opacity="0.45" stroke="#94a3b8" stroke-dasharray="4 3"/>'
        )
    colours = {
        "mppt-boost": "#d97706",
        "lv-control": "#0891b2",
        "hv-control": "#be123c",
        "isolated-psfb": "#7c3aed",
        "grid-inverter": "#b91c1c",
    }
    for m in modules:
        x, y = m["position_mm"]
        w, h, _ = m["board_dimensions_mm"]
        colour = colours[m["board_id"]]
        svg.append(
            f'<g><title>{escape(m["instance_id"])} | sourcePCB {m["source_pcb_sha256"]}</title><rect x="{55 + x}" y="{510 - y - h}" width="{w}" height="{h}" fill="{colour}" fill-opacity="0.18" stroke="{colour}" stroke-width="1.7"/>'
        )
        native = readbacks[m["board_id"]]
        for c in native["components"]:
            x0, y0, x1, y1 = c["bounds_mm"]
            svg.append(
                f'<rect x="{55 + x + x0}" y="{510 - y - y1}" width="{x1 - x0}" height="{y1 - y0}" fill="{colour}" fill-opacity="0.27" stroke="{colour}" stroke-width="0.3"/>'
            )
        for hole in native["mounting_holes"]:
            svg.append(
                f'<circle cx="{55 + x + hole["x_mm"]}" cy="{510 - y - hole["y_mm"]}" r="{hole["diameter_mm"] / 2}" fill="#111c2c" stroke="#cbd5e1" stroke-width="0.4"/>'
            )
        svg.append(
            f'<text x="{59 + x}" y="{523 - y}" font-family="Arial,sans-serif" font-size="9" fill="#e2e8f0">{escape(m["instance_id"])} · {w:g}×{h:g}mm</text></g>'
        )
    svg += [
        '<g font-family="Arial,sans-serif" font-size="11" fill="#cbd5e1"><text x="35" y="553">Source commercial396×270×45mm envelope is not used as an interior.</text><text x="35" y="572">External capacitor banks, magnetics, cooling, protection and harness geometry remain unallocated.</text><text x="35" y="590">Planar arrangement only · interior Z, thermal, insulation, PE bonding and physical approval pending.</text></g></svg>'
    ]
    (folder / "bench-layout.svg").write_text("\n".join(svg) + "\n")
    return [
        {
            **asset(
                folder / name,
                project,
                None,
                "layout" if name.endswith(".svg") else None,
            ),
            "basis": "Actual native board assembly bounds, source PCB hashes, mounting bores and courtyard geometry; explicit independent module-instance placement proposal",
            "scope": "New assumed larger bench candidate only; no source commercial internal layout, complete physical fit, thermal, IP67 or insulation qualification",
        }
        for name in ("bench-layout.json", "bench-layout.svg", "bench-modules.csv")
    ]


def generate_board(project, pcb):
    board = pcb.parent.name
    output = project / "mechanics" / board
    output.mkdir(parents=True, exist_ok=True)
    design = json.loads((pcb.parent / "design.json").read_text())
    parts = json.loads((pcb.parent / "parts.json").read_text())
    source_hash = sha(pcb)
    if design.get("source_pcb_sha256") != source_hash or parts.get(
        "design_revision"
    ) != design.get("revision"):
        raise ValueError(
            "CAD source/revision identity mismatch before mechanics: " + board
        )
    before = fingerprints(project, board)
    # Each run requires fresh native stage results. A previous FreeCAD result is
    # never accepted if its native command exits without producing new evidence.
    for name in (
        "native-readback.json",
        "native-render.json",
        "assembly-contract.json",
        "board-assembly.glb",
        "native-board.step",
        "board.step",
        "assembly.step",
        "board.stl",
        "assembly.FCStd",
        "verification.json",
    ):
        (output / name).unlink(missing_ok=True)
    sys.path.insert(0, str(ROOT / "scripts/engineering"))
    from common import require

    env = {
        "NEO_MECHANICS_PROJECT": str(project),
        "NEO_MECHANICS_PCB": str(pcb),
        "NEO_MECHANICS_OUTPUT": str(output),
    }
    run(
        [require("kicad-python"), Path(__file__)],
        output,
        "native-readback",
        {**env, "NEO_MECHANICS_MODE": "pcb-readback"},
    )
    readback = json.loads((output / "native-readback.json").read_text())
    if readback["status"] != "passed" or readback["source_pcb_sha256"] != source_hash:
        raise ValueError("Native PCB readback is not current/passed")
    if any(
        abs(a - b) > 0.002
        for a, b in zip(readback["board_dimensions_mm"], design["dimensions_mm"])
    ):
        raise ValueError(
            "Independent actual native board bounds disagree with CAD design"
        )
    expected_holes = {h["reference"]: h for h in design.get("mounting_holes", [])}
    actual_holes = {h["reference"]: h for h in readback["mounting_holes"]}
    if set(expected_holes) != set(actual_holes) or any(
        abs(expected_holes[r][k] - h[k]) > 1e-5
        for r, h in actual_holes.items()
        for k in ("x_mm", "y_mm", "diameter_mm")
    ):
        raise ValueError(
            "Declared mounting coordinates do not match actual native per-reference bores"
        )
    actual_refs = {p["reference"] for p in readback["components"]}
    declared_refs = {p["reference"] for p in parts["parts"]}
    if actual_refs != declared_refs:
        raise ValueError("Actual populated footprints differ from CAD parts manifest")
    for item in parts["parts"]:
        models = [m for m in item.get("package_models", []) if m.get("available")]
        native = next(
            c for c in readback["components"] if c["reference"] == item["reference"]
        )
        position = item.get("board_placement")
        if position and (
            any(
                abs(a - b) > 1e-5
                for a, b in zip(
                    native["position_mm"], [position["x_mm"], position["y_mm"]]
                )
            )
            or abs(
                (native["rotation_deg"] - position["rotation_deg"] + 180) % 360 - 180
            )
            > 1e-5
        ):
            raise ValueError(
                "CAD parts manifest anchor/angle disagrees with actual PCB: "
                + item["reference"]
            )
        if models and (
            len(models) != 1
            or not native["package_model"]
            or models[0]["sha256"] != native["package_model"]["sha256"]
        ):
            raise ValueError(
                "Copied source model identity disagrees with actual PCB: "
                + item["reference"]
            )
    run(
        [
            require("kicad-cli"),
            "pcb",
            "export",
            "step",
            "--force",
            "--board-only",
            "--output",
            output / "native-board.step",
            pcb,
        ],
        output,
        "native-board-export",
    )
    save(
        output / "render-input.json",
        {
            "board_id": board,
            "design_revision": design["revision"],
            "part_metadata": {p["reference"]: p for p in parts["parts"]},
        },
    )
    run(
        [require("freecadcmd"), Path(__file__)],
        output,
        "native-freecad",
        {
            **env,
            "NEO_MECHANICS_MODE": "freecad-render",
            "QT_QPA_PLATFORM": "offscreen",
            "FREECAD_USER_HOME": str(output / ".freecad-home"),
        },
        timeout=600,
    )
    if not (output / "native-render.json").is_file():
        raise RuntimeError(
            "FreeCAD did not complete native geometry validation; see "
            + str(output / "logs/native-freecad.log")
        )
    rendered = json.loads((output / "native-render.json").read_text())
    contract = json.loads((output / "assembly-contract.json").read_text())
    if (
        rendered["status"] != "passed"
        or contract["source_pcb_sha256"] != source_hash
        or contract["design_revision"] != design["revision"]
    ):
        raise ValueError("Native FreeCAD result does not bind current PCB/revision")
    glb = validate_neo_glb(output / "board-assembly.glb", contract)
    placement = placement_checks(readback, board, design)
    byref = {p["reference"]: p for p in readback["components"]}
    package_outside = []
    for component in contract["components"]:
        low, high = component["actual_bounds_mm"]
        bounds = byref[component["reference"]]["bounds_mm"]
        if (
            low[0] < bounds[0] - 0.05
            or low[1] < bounds[1] - 0.05
            or high[0] > bounds[2] + 0.05
            or high[1] > bounds[3] + 0.05
        ):
            package_outside.append(component["reference"])
    placement["source_package_xy_outside_native_courtyard"] = package_outside
    if package_outside:
        placement["status"] = "requires_review"
    lo = [
        min([0] + [c["actual_bounds_mm"][0][i] for c in contract["components"]])
        for i in range(3)
    ]
    hi = [
        max(
            [readback["board_dimensions_mm"][[0, 1, 2][i]]]
            + [c["actual_bounds_mm"][1][i] for c in contract["components"]]
        )
        for i in range(3)
    ]
    actual_dimensions = [b - a for a, b in zip(lo, hi)]
    envelope_screen = all(a <= b for a, b in zip(actual_dimensions, OUTER))
    gate_status = (
        "geometry_checked"
        if placement["status"] == "geometry_checked"
        else "requires_review"
    )
    write_boq(output, readback, contract)
    (output / "README.md").write_text(
        f"# {board}: native mechanical evidence\n\nThis assembly is reproduced from the actual source PCB and its source-model hashes at `{design['revision']}`. It contains {len(contract['components'])} populated reference nodes, {glb['package_model_count']} generic package models and {glb['envelope_count']} explicitly declared envelopes. The {len(readback['mounting_holes'])} mounting features remain actual voids.\n\nAll board coordinates use the native PCB lower-left origin, X right, Y up, Z above board bottom in millimetres. The self-contained GLB maps `[x,z,-y]/1000` into metres with +Y up. Models use the actual PCB footprint angle and anchor, at the declared PCB top. Generic stock STEP packages and illustrative colours are not manufacturer-qualified purchased-part geometry.\n\n`verification.json` records conservative courtyard checks, actual package heights, native pad-frame proximity, mounting bores and any declared all-copper isolation rule area. A review-needed result is retained as a finding; a generated image is not approval. Fastener head/tool access, connector cable bend radii, thermal interfaces and enclosure internals remain unspecified.\n\n`native-board.step` is the untouched KiCad export. `board.step` and `board.stl` preserve its native outline and holes with a full-thickness mechanical PCB envelope; KiCad dielectric thickness is recorded separately. `assembly.step` and the private native `assembly.FCStd` are reopened to check retained solids. `modeled-boq.csv` lists modeled references only; it is not an approved purchasing or full-power manufacturing BOM.\n\nThe source 396×270×45 mm figures describe an exterior. Any bounding-box screen here is necessary arithmetic only and cannot establish internal fit. Full-power magnetics, heatsink, power interconnects, clearances/creepage, insulation, thermal, environmental/IP67 and physical testing remain pending. Manufacturing and grid approval are false.\n"
    )
    required = {
        "board-assembly.glb": "assembly",
        "board.step": "step",
        "assembly.step": "step",
        "board.stl": "stl",
        "native-board.step": "step",
        "assembly.FCStd": None,
        "assembly-contract.json": None,
        "native-readback.json": None,
        "native-render.json": None,
        "modeled-boq.csv": None,
        "README.md": None,
    }
    artifacts = [
        asset(output / name, project, board, kind) for name, kind in required.items()
    ]
    after = fingerprints(project, board)
    if before != after:
        raise ValueError(
            "CAD/mechanics inputs changed during native execution; rerun after source freeze"
        )
    verification = {
        "schema_version": 1,
        "board_id": board,
        "source_revision": design["revision"],
        "design_revision": design["revision"],
        "source_pcb_sha256": source_hash,
        "recorded_at": stamp(),
        "status": gate_status,
        "native_geometry_passed": True,
        "native_readback": {
            k: readback[k]
            for k in ("kicad_version", "native_reference_count", "board_dimensions_mm")
        },
        "preview": glb,
        "placement": placement,
        "assembly_bounds_mm": [lo, hi],
        "assembly_dimensions_mm": actual_dimensions,
        "exterior_only_screen": {
            "source_exterior_dimensions_mm": OUTER,
            "axis_aligned_bounding_box_within_source_exterior": envelope_screen,
            "interior_dimensions_mm": None,
            "interior_fit_verified": False,
            "scope": "Necessary bounding arithmetic only; exterior is not usable interior and no full-power arrangement is qualified",
        },
        "maximum_package_height_mm": max(
            c["actual_bounds_mm"][1][2] - readback["board_dimensions_mm"][2]
            for c in contract["components"]
        ),
        "package_frame_checked_count": sum(
            bool(c["native_pad_frame_distances"]) for c in contract["components"]
        ),
        "maximum_native_pad_frame_distance_mm": max(
            (
                p["distance_mm"]
                for c in contract["components"]
                for p in c["native_pad_frame_distances"]
            ),
            default=None,
        ),
        "native_pad_frame_distance_screen_limit_mm": 1.0,
        "source_fingerprints": before,
        "artifacts": artifacts,
        "scope": SCOPE,
        "engineering_approved": False,
        "manufacturing_ready": False,
        "grid_approved": False,
        "thermal_qualified": False,
        "insulation_qualified": False,
        "ip67_qualified": False,
        "physical_testing": "pending",
    }
    save(output / "verification.json", verification)
    artifacts.append(asset(output / "verification.json", project, board))
    return {
        "id": board,
        "board_id": board,
        "source_revision": design["revision"],
        "design_revision": design["revision"],
        "source_pcb_path": relative(pcb, project),
        "source_pcb_sha256": source_hash,
        "dimensions_mm": readback["board_dimensions_mm"],
        "status": gate_status,
        "reference_count": readback["native_reference_count"],
        "component_count": len(contract["components"]),
        "quantity": int(design.get("quantity", 1)),
        "package_model_count": glb["package_model_count"],
        "envelope_count": glb["envelope_count"],
        "verification_path": relative(output / "verification.json", project),
        "artifacts": artifacts,
    }


def check_project(project, requested=None):
    index = json.loads((project / "mechanics/index.json").read_text())
    entries = [b for b in index["boards"] if not requested or b["id"] in requested]
    if not entries or requested and set(requested) != {b["id"] for b in entries}:
        raise ValueError("Requested board is absent from mechanics index")
    for artifact in index["artifacts"]:
        if artifact.get("board_id"):
            continue
        path = (project / artifact["path"]).resolve()
        if (
            not path.is_relative_to(project)
            or not path.is_file()
            or path.stat().st_size != artifact["bytes"]
            or sha(path) != artifact["sha256"]
        ):
            raise ValueError(
                "System mechanical artifact integrity mismatch: " + artifact["path"]
            )
    for entry in entries:
        board = entry["id"]
        pcb = (project / entry["source_pcb_path"]).resolve()
        if not pcb.is_relative_to(project) or sha(pcb) != entry["source_pcb_sha256"]:
            raise ValueError("Current PCB no longer matches native assembly: " + board)
        report = json.loads((project / entry["verification_path"]).read_text())
        if report["source_fingerprints"] != fingerprints(project, board):
            raise ValueError("Mechanics source fingerprints are stale: " + board)
        for artifact in entry["artifacts"]:
            path = (project / artifact["path"]).resolve()
            if (
                not path.is_relative_to(project)
                or not path.is_file()
                or path.stat().st_size != artifact["bytes"]
                or sha(path) != artifact["sha256"]
            ):
                raise ValueError(
                    "Native mechanics artifact integrity mismatch: " + artifact["path"]
                )
        output = project / "mechanics" / board
        contract = json.loads((output / "assembly-contract.json").read_text())
        payload = dict(contract)
        expected = payload.pop("contract_hash")
        if (
            expected != digest(payload)
            or contract["source_pcb_sha256"] != entry["source_pcb_sha256"]
        ):
            raise ValueError("Native assembly source contract changed")
        validate_neo_glb(output / "board-assembly.glb", contract)
    return {
        "status": "passed",
        "boards": [b["id"] for b in entries],
        "native_geometry_integrity": True,
        "board_geometry_status": {b["id"]: b["status"] for b in entries},
        "all_geometric_screens_passed": all(
            b["status"] == "geometry_checked" for b in entries
        ),
        "engineering_approved": False,
        "manufacturing_ready": False,
        "physical_testing": "pending",
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", type=Path, default=PROJECT)
    parser.add_argument("--board", action="append")
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--feasibility-only", action="store_true")
    args = parser.parse_args()
    project = args.project.resolve()
    if not project.is_relative_to(PROJECT.resolve()):
        parser.error("Use the independent NEO reference project root")
    if args.feasibility_only:
        if args.check:
            parser.error("--check does not regenerate feasibility records")
        print(json.dumps(feasibility(project), indent=2))
        return
    if args.check:
        print(json.dumps(check_project(project, args.board), indent=2))
        return
    pcbs = sorted((project / "cad").glob("*/*.kicad_pcb"))
    if args.board:
        pcbs = [p for p in pcbs if p.parent.name in args.board]
    if not pcbs or args.board and set(args.board) != {p.parent.name for p in pcbs}:
        parser.error("No actual native PCB exists for one or more requested boards")
    feasibility(project)
    entries = [generate_board(project, pcb) for pcb in pcbs]
    existing = project / "mechanics/index.json"
    if args.board and existing.is_file():
        entries += [
            b
            for b in json.loads(existing.read_text())["boards"]
            if b["id"] not in args.board
        ]
    entries = sorted(entries, key=lambda b: b["id"])
    feasibility(project, entries)
    system_artifacts = bench_layout(project, entries)
    system_artifacts += [
        asset(project / "mechanics" / name, project, None)
        for name in ("exterior-feasibility.json", "README.md")
    ]
    save(
        existing,
        {
            "schema_version": 1,
            "project_id": "neo-independent-2500",
            "scope": SCOPE,
            "boards": entries,
            "artifacts": [a for b in entries for a in b["artifacts"]]
            + system_artifacts,
            "engineering_approved": False,
            "manufacturing_ready": False,
            "physical_testing": "pending",
        },
    )
    print(json.dumps(check_project(project, args.board), indent=2))


mode = os.environ.get("NEO_MECHANICS_MODE")
if mode == "pcb-readback":
    native_readback()
elif mode == "freecad-render":
    # FreeCADCmd evaluates Python files in its native module context.
    freecad_render()
elif __name__ == "__main__":
    main()
