"""Exercise the standalone Lab API and worker with real native engineering tools.

This is software acceptance. No physical target, vendor account, cloud provider,
manufacturing order or engineering sign-off is exercised by this command.
"""

from __future__ import annotations

import argparse
import hashlib
import heapq
import io
import itertools
import json
import math
import os
import re
import shutil
import socket
import struct
import subprocess
import sys
import time
import uuid
import xml.etree.ElementTree as ET
import zipfile
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "services/engineering"))

import httpx
from board_engineering.review import validate_review_zip

ENGLISH = (
    "Design an STM32F030K6 sensor and control board with a regulated 5 V supply, "
    "1 analog input from 0 to 3.0 V, a nominal filter cutoff of 160 Hz, I2C at "
    "100 kHz, UART at 9600 baud, SWD and one logic control output. Board size 60 x 40 mm."
)
PERSIAN = (
    "یک برد STM32F030K6 با تغذیه ۵ ولت، ۲ ورودی آنالوگ از ۰ تا ۳٫۰ ولت، "
    "فیلتر با فرکانس قطع ۱۶۰۰ هرتز، I2C با فرکانس ۱۰۰ کیلوهرتز، "
    "سریال ۱۱۵۲۰۰ baud و SWD. ابعاد ۶۰ x ۴۰ میلی‌متر. control=PB1"
)
ROLES = {"design", "simulate", "schematic", "boq-bom", "test-debug"}
ROLE_MEMBERS = {
    "design": "electronics/sensor-control.kicad_pro",
    "simulate": "simulation/verification.json",
    "schematic": "electronics/sensor-control.kicad_sch",
    "boq-bom": "mechanical/enclosure.FCStd",
    "test-debug": "firmware/verification.json",
}
TEMPLATE_SPECS = {
    "sensor-control": (60, 40, 1, 3.0, 160, 10, 9600),
    "slow-analog": (65, 45, 1, 1.8, 160, 10, 9600),
    "dual-acquisition": (65, 45, 2, 3.0, 1600, 37, 115200),
    "i2c-expansion": (65, 45, 1, 3.0, 3400, 50, 115200),
}


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, indent=2, ensure_ascii=False) + "\n")


def electrical_identity(design):
    """Fingerprint exact parts/pins independently of placement and presentation."""
    parts = sorted(
        (
            {
                key: part[key]
                for key in (
                    "reference",
                    "value",
                    "manufacturer_part_number",
                    "package",
                    "symbol",
                    "footprint",
                    "pins",
                )
            }
            for part in design["parts"]
        ),
        key=lambda part: part["reference"],
    )
    canonical = json.dumps(
        parts, sort_keys=True, separators=(",", ":"), ensure_ascii=False
    ).encode()
    return hashlib.sha256(canonical).hexdigest()


def measure_compactness(observed, design):
    """Measure density and prove native origins/angles equal the accepted model."""
    geometry = design["geometry"]
    origin = geometry["kicad_origin"]
    placements = {row["reference"]: row for row in geometry["placements"]}
    assert set(placements) == set(observed["footprints"])
    errors = []
    for reference, footprint in observed["footprints"].items():
        placement = placements[reference]
        expected = [
            origin["x_mm"] + placement["x_mm"],
            origin["y_mm"] - placement["y_mm"],
        ]
        error = math.dist(expected, footprint["xy_mm"])
        # The model has Y up; native PCB coordinates have Y down.
        rotation_error = abs(
            (footprint["rotation_deg"] + placement["rotation_deg"] + 180) % 360 - 180
        )
        assert error <= 0.002, (reference, expected, footprint["xy_mm"])
        assert rotation_error <= 0.001, (reference, rotation_error)
        errors.append(error)
    components = {
        reference: row
        for reference, row in observed["footprints"].items()
        if not reference.startswith("H")
    }
    boxes = [row["courtyard_mm"] for row in components.values()]
    assert all(boxes)
    area = geometry["width_mm"] * geometry["height_mm"]
    for actual, expected in zip(
        observed["board_size_mm"],
        (geometry["width_mm"], geometry["height_mm"]),
        strict=True,
    ):
        # Native edge bounding boxes include the 0.05 mm outline stroke.
        assert abs(actual - expected) <= 0.051, (actual, expected)
    courtyard_area = sum((b[2] - b[0]) * (b[3] - b[1]) for b in boxes)
    centerline_boxes = [row["courtyard_centerline_mm"] for row in components.values()]
    centerline_area = sum((b[2] - b[0]) * (b[3] - b[1]) for b in centerline_boxes)
    native_pins = sorted(
        [reference, pad["number"], pad["net"]]
        for reference, row in observed["footprints"].items()
        for pad in row["pads"]
    )
    return {
        "dimensions_mm": [geometry["width_mm"], geometry["height_mm"]],
        "board_area_mm2": area,
        "nonmount_component_count": len(components),
        "courtyard_box_area_sum_mm2": courtyard_area,
        "courtyard_box_area_fraction": courtyard_area / area,
        "courtyard_centerline_box_area_sum_mm2": centerline_area,
        "courtyard_centerline_box_area_fraction": centerline_area / area,
        "connector_to_mcu_origins_mm": {
            reference: math.dist(row["xy_mm"], components["U1"]["xy_mm"])
            for reference, row in components.items()
            if reference.startswith("J")
        },
        "native_model_placements_verified": len(placements),
        "maximum_native_model_origin_error_mm": max(errors),
        "electrical_identity_sha256": electrical_identity(design),
        "native_pad_net_sha256": hashlib.sha256(
            json.dumps(native_pins, separators=(",", ":")).encode()
        ).hexdigest(),
    }


def wait_for(callback, timeout=30):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        result = callback()
        if result:
            return result
        time.sleep(0.1)
    raise TimeoutError(
        f"Acceptance condition did not complete within {timeout} seconds"
    )


def stop(process):
    if process.poll() is not None:
        return
    process.terminate()
    try:
        process.wait(timeout=10)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait(timeout=5)


def request(prompt, answers=None):
    return {"prompt": prompt, "answers": answers or {}, "documents": []}


def inspect_assembly_glb(payload, design, pcb_sha256, step_sha256, source_files):
    """Inspect the real binary geometry, CAD provenance and drilled board holes."""
    assert 20 < len(payload) <= 12 * 1024 * 1024
    magic, version, length = struct.unpack_from("<4sII", payload)
    assert (magic, version, length) == (b"glTF", 2, len(payload))
    offset, chunks = 12, {}
    while offset < length:
        size, kind = struct.unpack_from("<II", payload, offset)
        assert size % 4 == 0 and offset + 8 + size <= length and kind not in chunks
        chunks[kind] = payload[offset + 8 : offset + 8 + size]
        offset += 8 + size
    assert offset == length and set(chunks) == {0x4E4F534A, 0x004E4942}
    document = json.loads(chunks[0x4E4F534A].rstrip(b" \t\r\n\0"))
    binary = chunks[0x004E4942]
    assert document["asset"]["version"] == "2.0"
    assert not document.get("extensionsUsed") and not document.get("extensionsRequired")
    assert len(document["buffers"]) == 1 and "uri" not in document["buffers"][0]
    assert document["buffers"][0]["byteLength"] <= len(binary)
    assert not document.get("images") and not document.get("textures")
    expected_refs = {
        p["reference"] for p in design["parts"] if not p["reference"].startswith("H")
    }
    geometry = design["geometry"]
    placements = {row["reference"]: row for row in geometry["placements"]}
    parts = {part["reference"]: part for part in design["parts"]}
    metadata = document["asset"]["extras"]
    assert metadata["modelKind"] == "board-assembly"
    assert metadata["designRevision"] == design["revision"]
    assert metadata["sourcePcbSha256"] == pcb_sha256
    assert metadata["sourceBoardStepSha256"] == step_sha256
    assert metadata["units"] == "metres" and metadata["upAxis"] == "+Y"
    assert metadata["boardToGltf"] == "[x,z,-y] / 1000"
    assert metadata["componentCount"] == len(expected_refs)
    assert metadata["boardDimensionsMm"] == [
        geometry["width_mm"],
        geometry["height_mm"],
        geometry["thickness_mm"],
    ]
    assert (
        "generic" in metadata["scope"].lower()
        and "not manufacturer-qualified" in metadata["scope"].lower()
    )
    assert metadata["packageModelCount"] + metadata["envelopeCount"] == len(
        expected_refs
    )
    assert len(metadata["mountingHolesMm"]) == len(geometry["mounting_holes"])

    def accessor(index, kind):
        item = document["accessors"][index]
        assert not item.get("sparse") and item["count"] > 0
        width, code, component = (
            (3, "f", 5126) if kind == "POSITION" else (1, "I", 5125)
        )
        assert item["componentType"] == component
        assert item["type"] == ("VEC3" if width == 3 else "SCALAR")
        view = document["bufferViews"][item["bufferView"]]
        assert view["buffer"] == 0
        stride = view.get("byteStride", 4 * width)
        start = view.get("byteOffset", 0) + item.get("byteOffset", 0)
        end = start + (item["count"] - 1) * stride + width * 4
        assert stride >= width * 4 and end <= len(binary)
        assert end <= view.get("byteOffset", 0) + view["byteLength"]
        values = [
            struct.unpack_from("<" + code * width, binary, start + i * stride)
            for i in range(item["count"])
        ]
        assert all(math.isfinite(x) for row in values for x in row)
        return values

    meshes = {}
    package_count, envelope_count = 0, 0
    for node in document["nodes"]:
        if "mesh" not in node:
            continue
        name = node["name"]
        assert name not in meshes
        vertices, triangles = [], []
        for primitive in document["meshes"][node["mesh"]]["primitives"]:
            assert primitive.get("mode", 4) == 4
            points = accessor(primitive["attributes"]["POSITION"], "POSITION")
            normals = accessor(primitive["attributes"]["NORMAL"], "POSITION")
            indices = [x[0] for x in accessor(primitive["indices"], "INDICES")]
            assert len(points) == len(normals) and len(indices) % 3 == 0
            assert max(indices) < len(points)
            translation = node.get("translation", [0, 0, 0])
            # This CAD export bakes body rotations into vertices; nodes position them.
            assert node.get("scale", [1, 1, 1]) == [1, 1, 1]
            assert (
                node.get("rotation", [0, 0, 0, 1]) == [0, 0, 0, 1]
                and "matrix" not in node
            )
            points = [tuple(p[i] + translation[i] for i in range(3)) for p in points]
            triangles.extend(
                tuple(points[i] for i in indices[j : j + 3])
                for j in range(0, len(indices), 3)
            )
            vertices.extend(points)
        assert vertices and triangles
        bounds = [
            [min(p[i] for p in vertices), max(p[i] for p in vertices)] for i in range(3)
        ]
        assert all(upper > lower for lower, upper in bounds), name
        if name != "PCB":
            assert name in expected_refs and node["extras"]["reference"] == name
            extras = node["extras"]
            placement = placements[name]
            position_mm = [
                placement["x_mm"],
                placement["y_mm"],
                geometry["thickness_mm"],
            ]
            assert placement["side"] == "top"
            assert extras["positionMm"] == position_mm, (name, extras["positionMm"])
            assert abs((extras["rotationDeg"] - placement["rotation_deg"]) % 360) < 1e-6
            assert extras["footprint"] == parts[name]["footprint"]
            assert extras["mpn"] == parts[name]["manufacturer_part_number"]
            assert extras["value"] == parts[name]["value"]
            expected_translation = [
                position_mm[0] / 1000,
                position_mm[2] / 1000,
                -position_mm[1] / 1000,
            ]
            assert (
                math.dist(node.get("translation", [0, 0, 0]), expected_translation)
                < 1e-8
            ), name
            assert extras["kind"] in {"package-model", "component-envelope"}
            if extras["kind"] == "package-model":
                package_count += 1
                assert extras["sourceModelScope"] == "generic-kicad-package"
                assert extras["sourceModelPath"].startswith(
                    "engineering/library/v1/models3d/"
                )
                assert (
                    source_files[extras["sourceModelPath"]]
                    == extras["sourceModelSha256"]
                )
                assert (
                    extras["packageModelHeightMm"] > 0
                    and extras["packageLocalBoundsMm"]
                )
            else:
                envelope_count += 1
            assert node["extras"]["heightMm"] > 0 and node["extras"]["heightSource"]
        meshes[name] = {"bounds": bounds, "triangles": triangles}
    assert set(meshes) == expected_refs | {"PCB"}
    assert (
        package_count == metadata["packageModelCount"]
        and envelope_count == metadata["envelopeCount"]
    )
    assert package_count > 0, (
        "The expected pinned package geometry was replaced by envelopes"
    )
    board = meshes["PCB"]
    dimensions_mm = [(upper - lower) * 1000 for lower, upper in board["bounds"]]
    for observed, expected in zip(
        dimensions_mm,
        (geometry["width_mm"], geometry["thickness_mm"], geometry["height_mm"]),
        strict=True,
    ):
        assert abs(observed - expected) <= 0.05, (observed, expected)

    def contains(point, triangle):
        a, b, c = [(v[0], v[2]) for v in triangle]
        determinant = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
        if abs(determinant) < 1e-16:
            return False
        u = (
            (b[1] - c[1]) * (point[0] - c[0]) + (c[0] - b[0]) * (point[1] - c[1])
        ) / determinant
        v = (
            (c[1] - a[1]) * (point[0] - c[0]) + (a[0] - c[0]) * (point[1] - c[1])
        ) / determinant
        return min(u, v, 1 - u - v) >= -1e-9

    top = board["bounds"][1][1]
    faces = [
        triangle
        for triangle in board["triangles"]
        if all(abs(p[1] - top) < 1e-7 for p in triangle)
    ]
    assert faces, (
        "The assembly has no independently inspectable native top board surface"
    )
    for hole in geometry["mounting_holes"]:
        center = (hole["x_mm"] / 1000, -hole["y_mm"] / 1000)
        assert not any(contains(center, triangle) for triangle in faces), hole[
            "reference"
        ]
    return {
        "sha256": hashlib.sha256(payload).hexdigest(),
        "meshes": len(meshes),
        "component_count": len(expected_refs),
        "generic_package_models": package_count,
        "declared_envelopes": envelope_count,
        "board_dimensions_mm": dimensions_mm,
        "native_mounting_holes_verified": len(geometry["mounting_holes"]),
        "model_component_positions_verified": len(expected_refs),
        "scope": metadata["scope"],
    }


def read_native_board(board: Path):
    """Independently measure the delivered PCB with KiCad's native board reader.

    These are observed geometry values, never a copy of a producer's pass flag.
    A short-lived reader uses the installed KiCad Python, with no board mutation.
    """
    sys.path.insert(0, str(ROOT / "scripts/engineering"))
    from common import require

    reader = r"""
import json, math, sys
import pcbnew

board = pcbnew.LoadBoard(sys.argv[1])
mm = lambda n: float(pcbnew.ToMM(n))
point = lambda p: [mm(p.x), mm(p.y)]
box_mm = lambda box: [mm(box.GetX()), mm(box.GetY()), mm(box.GetRight()), mm(box.GetBottom())]
def text_info(item):
    return {"text": item.GetText(), "xy_mm": point(item.GetPosition()),
        "bounds_mm": box_mm(item.GetBoundingBox()), "height_mm": mm(item.GetTextSize().y),
        "stroke_mm": mm(item.GetTextThickness())}
silkscreen = [text_info(item) for item in board.GetDrawings()
    if isinstance(item, pcbnew.PCB_TEXT) and item.GetLayer() == pcbnew.F_SilkS]
footprints = {}
for fp in board.GetFootprints():
    ref = fp.GetReference()
    pads = []
    for pad in fp.Pads():
        pads.append({"number": pad.GetNumber(), "net": pad.GetNetname(), "xy_mm": point(pad.GetPosition()),
            "bounds_mm": box_mm(pad.GetBoundingBox()), "rectangular": pad.GetShape() == pcbnew.PAD_SHAPE_RECT})
    reference = fp.Reference()
    if reference.IsVisible() and reference.GetLayer() == pcbnew.F_SilkS:
        silkscreen.append(text_info(reference))
    courtyard_shapes = [g for g in fp.GraphicalItems() if g.GetLayer() in (pcbnew.F_CrtYd, pcbnew.B_CrtYd)]
    courtyards = [g.GetBoundingBox() for g in courtyard_shapes]
    stroke = max((mm(g.GetWidth()) for g in courtyard_shapes), default=0)
    box = None
    if courtyards:
        box = [min(mm(b.GetX()) for b in courtyards), min(mm(b.GetY()) for b in courtyards),
               max(mm(b.GetRight()) for b in courtyards), max(mm(b.GetBottom()) for b in courtyards)]
    footprints[ref] = {"xy_mm": point(fp.GetPosition()), "rotation_deg": fp.GetOrientationDegrees(),
        "pads": pads, "courtyard_mm": box,
        "courtyard_centerline_mm": [box[0]+stroke/2,box[1]+stroke/2,box[2]-stroke/2,box[3]-stroke/2] if box else None,
        "courtyard_stroke_mm": stroke, "reference_visible": reference.IsVisible(),
        "reference_height_mm": mm(reference.GetTextSize().y), "reference_line_mm": mm(reference.GetTextThickness())}
tracks = []
vias = []
for item in board.GetTracks():
    if isinstance(item, pcbnew.PCB_VIA):
        vias.append({"xy_mm": point(item.GetPosition()), "net": item.GetNetname()})
    else:
        a, b = point(item.GetStart()), point(item.GetEnd())
        dx, dy = abs(b[0]-a[0]), abs(b[1]-a[1])
        tracks.append({"start_mm": a, "end_mm": b, "length_mm": mm(item.GetLength()),
            "width_mm": mm(item.GetWidth()), "layer": board.GetLayerName(item.GetLayer()), "net": item.GetNetname(),
            "orthogonal_or_45": min(dx,dy) < .002 or abs(dx-dy) < .002})
zones = [{"net": z.GetNetname(), "layer": board.GetLayerName(z.GetLayer()),
    "filled_vertices": z.GetFilledPolysList(z.GetLayer()).TotalVertices(),
    "filled_area_mm2": z.GetFilledPolysList(z.GetLayer()).Area() / 1e12} for z in board.Zones()]
edge = board.GetBoardEdgesBoundingBox()
distances = {}
for cap in ("C3", "C4", "C5", "C6"):
    if cap not in footprints or "U1" not in footprints: continue
    cp = [p for p in footprints[cap]["pads"] if p["net"] == "3V3"]
    up = [p for p in footprints["U1"]["pads"] if p["net"] == "3V3"]
    distances[cap] = min(math.dist(c["xy_mm"],u["xy_mm"]) for c in cp for u in up)
print(json.dumps({"reader": "KiCad pcbnew", "reader_version": pcbnew.GetBuildVersion(),
    "board_size_mm": [mm(edge.GetWidth()),mm(edge.GetHeight())],
    "footprints": footprints, "decoupler_to_mcu_power_pad_mm": distances,
    "tracks": tracks, "track_count": len(tracks), "track_length_mm": sum(t["length_mm"] for t in tracks),
    "non_45_track_count": sum(not t["orthogonal_or_45"] for t in tracks),
    "vias": vias, "via_count": len(vias), "zones": zones, "silkscreen": silkscreen}))
"""
    process = subprocess.run(
        [require("kicad-python"), "-c", reader, str(board.resolve())],
        cwd=ROOT,
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    assert process.returncode == 0, process.stderr[-3000:]
    result = json.loads(process.stdout.strip().splitlines()[-1])
    result["native_board_sha256"] = hashlib.sha256(board.read_bytes()).hexdigest()
    return result


def read_native_schematic(payload):
    """Measure actual native functional grouping and explicit drawable wire strokes."""
    sys.path.insert(0, str(ROOT / "scripts/engineering"))
    from pilot_sexpr import child, children, loads

    schematic = loads(payload.decode())
    assert schematic[0] == "kicad_sch"
    references = {}
    symbol_bounds = {}
    cached = {
        definition[1]: definition
        for definition in children(child(schematic, "lib_symbols"), "symbol")
    }
    visible_property_fonts = []
    for symbol in children(schematic, "symbol"):
        reference = next(
            (p[2] for p in children(symbol, "property") if p[1] == "Reference"), None
        )
        if reference:
            references[reference] = [float(value) for value in child(symbol, "at")[1:3]]
            sx, sy = references[reference]
            rotation = math.radians(float(child(symbol, "at")[3]))
            points = [(sx, sy)]
            definition = cached[child(symbol, "lib_id")[1]]
            for unit in children(definition, "symbol"):
                for pin in children(unit, "pin"):
                    dx, dy = map(float, child(pin, "at")[1:3])
                    points.append(
                        (
                            sx + math.cos(rotation) * dx - math.sin(rotation) * dy,
                            sy - math.sin(rotation) * dx - math.cos(rotation) * dy,
                        )
                    )
            symbol_bounds[reference] = [
                min(point[0] for point in points),
                min(point[1] for point in points),
                max(point[0] for point in points),
                max(point[1] for point in points),
            ]
            for prop in children(symbol, "property"):
                effects = child(prop, "effects")
                if not effects or child(effects, "hide"):
                    continue
                font = child(effects, "font")
                size = child(font, "size") if font else None
                if size:
                    visible_property_fonts.extend(float(value) for value in size[1:3])
    widths = [
        float(child(child(wire, "stroke"), "width")[1])
        for wire in children(schematic, "wire")
    ]
    titles = [
        text[1]
        for text in children(schematic, "text")
        if str(text[1]).startswith(tuple(f"{index:02d} /" for index in range(1, 10)))
    ]
    drawing_fonts = []
    for kind in ("text", "label", "global_label"):
        for item in children(schematic, kind):
            effects = child(item, "effects")
            font = child(effects, "font") if effects else None
            size = child(font, "size") if font else None
            if size:
                drawing_fonts.extend(float(value) for value in size[1:3])
    return {
        "native_schematic_sha256": hashlib.sha256(payload).hexdigest(),
        "paper": child(schematic, "paper")[1],
        "symbols": references,
        "native_symbol_pin_bounds": symbol_bounds,
        "functional_sections": titles,
        "wire_count": len(widths),
        "visible_wire_count": sum(width > 0 for width in widths),
        "wire_widths_mm": sorted(set(widths)),
        "minimum_visible_property_font_mm": min(visible_property_fonts),
        "minimum_label_and_note_font_mm": min(drawing_fonts),
    }


def read_schematic_connectivity(path, design):
    """Re-export the exact delivered schematic and independently compare all pins."""
    sys.path.insert(0, str(ROOT / "scripts/engineering"))
    from common import require

    netlist_path = path.with_suffix(".acceptance.net")
    command = [
        require("kicad-cli"),
        "sch",
        "export",
        "netlist",
        "--format",
        "kicadxml",
        "--output",
        str(netlist_path),
        str(path),
    ]
    process = subprocess.run(
        command, cwd=ROOT, capture_output=True, text=True, timeout=30, check=False
    )
    assert process.returncode == 0, process.stderr[-3000:]
    document = ET.fromstring(netlist_path.read_bytes())
    assert document.tag == "export"
    expected = {
        (part["reference"], pin["number"]): pin["net"]
        for part in design["parts"]
        for pin in part["pins"]
        if pin["net"] is not None
    }
    observed = {}
    for net in document.findall("./nets/net"):
        for node in net.findall("node"):
            key = (node.attrib["ref"], node.attrib["pin"])
            if key in expected:
                assert key not in observed
                observed[key] = net.attrib["name"]
            else:
                assert net.attrib["name"].startswith("unconnected-"), (
                    key,
                    net.attrib["name"],
                )
    assert observed == expected, (observed, expected)
    pins = sorted([ref, pin, net] for (ref, pin), net in observed.items())
    return {
        "reader": "native kicad-cli schematic netlist export",
        "source_schematic_sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
        "exported_netlist_sha256": hashlib.sha256(
            netlist_path.read_bytes()
        ).hexdigest(),
        "connected_pins_verified": len(pins),
        "connected_pin_net_sha256": hashlib.sha256(
            json.dumps(pins, separators=(",", ":")).encode()
        ).hexdigest(),
    }


def measure_label_wire_clearance(schematic_payload, svg_payload):
    """Intersect native wires with the actual plotted global-label polygons."""
    sys.path.insert(0, str(ROOT / "scripts/engineering"))
    from pilot_sexpr import child, children, loads

    document = loads(schematic_payload.decode())
    labels = children(document, "global_label")
    wires = [
        [tuple(map(float, point[1:3])) for point in children(child(wire, "pts"), "xy")]
        for wire in children(document, "wire")
    ]
    plotted_polygons = {}

    def key(point):
        return tuple(round(value, 4) for value in point)

    def transformed(point, transforms):
        x, y = point
        for transform in reversed(transforms):
            if transform == "translate(0 0) scale(1 1)":
                continue
            rotate = re.fullmatch(
                r"rotate\(([-+0-9.eE]+)\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)\)", transform
            )
            assert rotate, transform
            degrees, cx, cy = map(float, rotate.groups())
            angle = math.radians(degrees)
            x, y = (
                cx + math.cos(angle) * (x - cx) - math.sin(angle) * (y - cy),
                cy + math.sin(angle) * (x - cx) + math.cos(angle) * (y - cy),
            )
        return key((x, y))

    def svg_polygons(element, inherited="", transforms=()):
        styles = dict(
            re.findall(r"([\w-]+)\s*:\s*([^;]+)", element.attrib.get("style", ""))
        )
        stroke = element.attrib.get("stroke", styles.get("stroke", inherited))
        if element.attrib.get("transform"):
            transforms = (*transforms, element.attrib["transform"])
        if element.tag.endswith("}path") and stroke.lower() == "#840000":
            match = re.fullmatch(
                r"M\s*([-+0-9.eE,\s]+)\s*Z\s*",
                element.attrib.get("d", ""),
            )
            if match:
                numbers = [
                    float(number) for number in re.split(r"[,\s]+", match[1].strip())
                ]
                if len(numbers) == 12:
                    polygon = [
                        transformed((numbers[i], numbers[i + 1]), transforms)
                        for i in range(0, 12, 2)
                    ]
                    plotted_polygons[tuple(sorted(polygon))] = polygon
        for descendant in element:
            svg_polygons(descendant, stroke, transforms)

    svg_polygons(ET.fromstring(svg_payload))

    def cross(a, b):
        return a[0] * b[1] - a[1] * b[0]

    def subtract(a, b):
        return a[0] - b[0], a[1] - b[1]

    def strict_inside(point, polygon):
        signs = [
            cross(subtract(b, a), subtract(point, a))
            for a, b in zip(polygon, [*polygon[1:], polygon[0]], strict=True)
        ]
        return min(signs) > 1e-6 or max(signs) < -1e-6

    def crosses_body(a, b, polygon):
        direction = subtract(b, a)
        parameters = [0.0, 1.0]
        for c, d in zip(polygon, [*polygon[1:], polygon[0]], strict=True):
            edge = subtract(d, c)
            denominator = cross(direction, edge)
            if abs(denominator) <= 1e-10:
                continue
            relative = subtract(c, a)
            t, u = (
                cross(relative, edge) / denominator,
                cross(relative, direction) / denominator,
            )
            if -1e-8 <= t <= 1 + 1e-8 and -1e-8 <= u <= 1 + 1e-8:
                parameters.append(max(0.0, min(1.0, t)))
        parameters = sorted(set(parameters))
        return any(
            strict_inside(
                (
                    a[0] + direction[0] * (first + last) / 2,
                    a[1] + direction[1] * (first + last) / 2,
                ),
                polygon,
            )
            for first, last in itertools.pairwise(parameters)
            if last - first > 1e-7
        )

    intersections, rows = [], []
    for label in labels:
        at = child(label, "at")
        anchor = key(map(float, at[1:3]))
        assert child(label, "shape")[1] == "bidirectional"
        polygons = {
            key: polygon
            for key, polygon in plotted_polygons.items()
            if anchor in polygon
        }
        assert len(polygons) == 1, (
            "Ambiguous native label polygon",
            label[1],
            anchor,
            len(polygons),
        )
        polygon = next(iter(polygons.values()))
        for wire in wires:
            for a, b in itertools.pairwise(wire):
                if crosses_body(a, b, polygon):
                    intersections.append(
                        {"label": label[1], "anchor_mm": anchor, "wire_mm": [a, b]}
                    )
        rows.append(
            {"label": label[1], "anchor_mm": anchor, "native_svg_polygon_mm": polygon}
        )
    return {
        "source_schematic_sha256": hashlib.sha256(schematic_payload).hexdigest(),
        "source_svg_sha256": hashlib.sha256(svg_payload).hexdigest(),
        "native_label_polygons_verified": len(rows),
        "native_wire_segments_tested": sum(max(0, len(wire) - 1) for wire in wires),
        "wire_label_intersections": intersections,
        "labels": rows,
    }


def verify_schematic_regions(payload, schematic_payload, svg_payload, design, api=None):
    """Validate the source-defined navigation index against exact native bytes."""
    assert 0 < len(payload) <= 128 * 1024
    index = json.loads(payload)
    assert set(index) == {
        "schema_version",
        "design_revision",
        "preview_sha256",
        "schematic_sha256",
        "paper",
        "view_box",
        "default_region_id",
        "regions",
    }
    assert type(index["schema_version"]) is int and index["schema_version"] == 1
    assert index["design_revision"] == design["revision"]
    assert index["preview_sha256"] == hashlib.sha256(svg_payload).hexdigest()
    assert index["schematic_sha256"] == hashlib.sha256(schematic_payload).hexdigest()
    schematic = read_native_schematic(schematic_payload)
    assert index["paper"] == schematic["paper"]
    svg = ET.fromstring(svg_payload)
    assert svg.tag == "{http://www.w3.org/2000/svg}svg"
    view_box = [float(value) for value in svg.attrib["viewBox"].split()]
    assert index["view_box"] == view_box
    assert all(
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(value)
        for value in index["view_box"]
    )
    assert view_box[2] > 0 and view_box[3] > 0
    assert 1 <= len(index["regions"]) <= 32
    identifiers, covered = set(), set()
    expected = {part["reference"] for part in design["parts"]}
    for region in index["regions"]:
        assert set(region) == {"id", "title", "bounds", "references"}
        identifier = region["id"]
        assert (
            isinstance(identifier, str)
            and 0 < len(identifier) <= 48
            and all(
                character in "abcdefghijklmnopqrstuvwxyz0123456789-"
                for character in identifier
            )
            and identifier not in identifiers
        )
        assert isinstance(region["title"], str) and 0 < len(region["title"]) <= 120
        x, y, width, height = region["bounds"]
        assert all(
            isinstance(value, (int, float))
            and not isinstance(value, bool)
            and math.isfinite(value)
            for value in (x, y, width, height)
        )
        assert width > 0 and height > 0
        assert x >= view_box[0] and y >= view_box[1]
        assert x + width <= view_box[0] + view_box[2] + 1e-5
        assert y + height <= view_box[1] + view_box[3] + 1e-5
        refs = region["references"]
        assert len(refs) == len(set(refs))
        assert all(ref in expected and ref in schematic["symbols"] for ref in refs)
        for ref in refs:
            # MCU detail windows legitimately intersect one half of the symbol.
            # Bounds come from this file's cached native pins, not UI estimates.
            left, top, right, bottom = schematic["native_symbol_pin_bounds"][ref]
            assert (
                x <= right and y <= bottom and x + width >= left and y + height >= top
            ), (identifier, ref)
        identifiers.add(identifier)
        covered.update(refs)
    assert covered == expected, covered ^ expected
    assert index["default_region_id"] in identifiers
    digest = hashlib.sha256(payload).hexdigest()
    if api is not None:
        for key, value in index.items():
            assert api[key] == value, key
        assert api["index_sha256"] == digest
    fonts = [
        float(text.attrib["font-size"])
        for text in svg.findall(".//{http://www.w3.org/2000/svg}text")
        if "font-size" in text.attrib
    ]
    assert fonts
    label_clearance = measure_label_wire_clearance(schematic_payload, svg_payload)
    assert not label_clearance["wire_label_intersections"], label_clearance[
        "wire_label_intersections"
    ]
    return {
        "index_sha256": digest,
        "native_schematic_sha256": index["schematic_sha256"],
        "native_svg_sha256": index["preview_sha256"],
        "paper": index["paper"],
        "view_box": view_box,
        "region_count": len(index["regions"]),
        "source_references_covered": len(covered),
        "default_region_id": index["default_region_id"],
        "minimum_native_svg_text_font_size": min(fonts),
        "native_label_wire_clearance": label_clearance,
    }


def verify_layout_policy(observed, design):
    """Check the predeclared placement policy against independently read native data."""
    footprints = observed["footprints"]
    geometry = design["geometry"]
    components = {
        key: value for key, value in footprints.items() if not key.startswith("H")
    }
    compact = geometry["width_mm"] < 80 or geometry["height_mm"] < 55
    assert set(footprints) == {part["reference"] for part in design["parts"]}
    assert observed["non_45_track_count"] == 0
    assert any(
        z["net"] == "GND"
        and z["layer"] == "B.Cu"
        and z["filled_vertices"] > 4
        and z["filled_area_mm2"] > 0
        for z in observed["zones"]
    )
    assert all(
        item["reference_visible"]
        and item["reference_height_mm"] >= 0.8 - 1e-6
        and item["reference_line_mm"] >= 0.12 - 1e-6
        for item in components.values()
    )
    for part in design["parts"]:
        pins = {pin["number"]: pin for pin in part["pins"]}
        for pad in footprints[part["reference"]]["pads"]:
            if pad["number"] in pins and pins[pad["number"]]["net"]:
                assert pad["net"] == pins[pad["number"]]["net"]

    def pad(ref, number):
        return next(p for p in footprints[ref]["pads"] if p["number"] == str(number))[
            "xy_mm"
        ]

    def mcu_pad(net):
        matches = [p for p in footprints["U1"]["pads"] if p["net"] == net]
        assert len(matches) == 1, net
        return matches[0]["number"]

    pairs = [
        ("C3", 1, "U1", 1, 2.6),
        ("C4", 1, "U1", 17, 2.6),
        ("C5", 1, "U1", 5, 2.6),
        ("C6", 1, "U1", 5, 3.0),
        ("C1", 1, "U2", 3, 2.6),
        ("C2", 1, "U2", 2, 2.6),
        ("R2", 1, "U1", mcu_pad("BOOT0"), 3.2),
        ("R1", 2, "U1", mcu_pad("NRST"), 9.0),
        ("C7", 1, "U1", mcu_pad("NRST"), 9.0),
        ("R3", 2, "U1", mcu_pad("I2C_SCL"), 5.0),
        ("R4", 2, "U1", mcu_pad("I2C_SDA"), 5.0),
        ("R6", 1, "U1", mcu_pad("CONTROL"), 5.5),
        ("R7", 1, "U1", mcu_pad("CONTROL"), 5.5),
    ]
    for index in range(sum(p["reference"] in {"C8", "C9"} for p in design["parts"])):
        pairs.append((f"C{8 + index}", 1, "U1", mcu_pad(f"ADC{index}"), 4.5))
    locality = {}
    for ref, number, target, target_number, limit in pairs:
        distance = math.dist(pad(ref, number), pad(target, target_number))
        assert distance <= limit + 0.002, (
            ref,
            number,
            target,
            target_number,
            distance,
            limit,
        )
        locality[f"{ref}.{number}->{target}.{target_number}"] = {
            "distance_mm": distance,
            "maximum_mm": limit,
        }

    def separation(a, b):
        return math.hypot(
            max(a[0] - b[2], b[0] - a[2], 0), max(a[1] - b[3], b[1] - a[3], 0)
        )

    boxes = {ref: item["courtyard_mm"] for ref, item in components.items()}
    assert all(boxes.values()), "A delivered component has no native courtyard"
    minimum_separation = math.inf
    minimum_centerline_separation = math.inf
    for index, (ref, box) in enumerate(boxes.items()):
        for other_ref, other in list(boxes.items())[index + 1 :]:
            value = separation(box, other)
            assert value >= 0.25 - 0.06, ("courtyard separation", ref, other_ref, value)
            minimum_separation = min(minimum_separation, value)
            centerline_gap = separation(
                components[ref]["courtyard_centerline_mm"],
                components[other_ref]["courtyard_centerline_mm"],
            )
            assert centerline_gap >= 0.25 - 0.002, (ref, other_ref, centerline_gap)
            minimum_centerline_separation = min(
                minimum_centerline_separation, centerline_gap
            )
    origin = geometry["kicad_origin"]
    left, top = origin["x_mm"], origin["y_mm"] - geometry["height_mm"]
    right, bottom = left + geometry["width_mm"], origin["y_mm"]
    edges, holes, headers = {}, {}, {}
    for ref, box in boxes.items():
        edge = min(box[0] - left, box[1] - top, right - box[2], bottom - box[3])
        assert edge >= 1.0 - 0.03, ("courtyard board edge", ref, edge)
        edges[ref] = edge
        for hole in geometry["mounting_holes"]:
            center = [left + hole["x_mm"], bottom - hole["y_mm"]]
            distance = separation(box, [*center, *center])
            assert distance >= 3.0 - 0.03, (
                "mount access",
                ref,
                hole["reference"],
                distance,
            )
            holes[f"{ref}->{hole['reference']}"] = distance
        if ref.startswith("J"):
            x, y = components[ref]["xy_mm"]
            distance = min(x - left, right - x, y - top, bottom - y)
            assert distance <= 4.5 + 0.002, ("header edge anchor", ref, distance)
            headers[ref] = distance

    aliases = {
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
    texts = observed["silkscreen"]
    assert texts and all(
        text["height_mm"] >= 0.8 - 1e-6 and text["stroke_mm"] >= 0.12 - 1e-6
        for text in texts
    )
    used_texts, header_pin_map = set(), {}
    for ref, footprint in components.items():
        if not ref.startswith("J"):
            continue
        assert next(pad for pad in footprint["pads"] if pad["number"] == "1")[
            "rectangular"
        ], ref
        mapping = []
        for native_pad in footprint["pads"]:
            label = (
                aliases.get(native_pad["net"], native_pad["net"])
                if compact
                else native_pad["number"] + " " + native_pad["net"]
            )
            candidates = [
                (math.dist(text["xy_mm"], native_pad["xy_mm"]), index)
                for index, text in enumerate(texts)
                if text["text"] == label and index not in used_texts
            ]
            assert candidates, (ref, native_pad["number"], label)
            distance, index = min(candidates)
            assert distance <= 7.0, (ref, label, distance)
            used_texts.add(index)
            mapping.append(
                {
                    "pad": native_pad["number"],
                    "net": native_pad["net"],
                    "printed_label": label,
                    "native_label_to_pad_mm": distance,
                }
            )
        header_pin_map[ref] = mapping

    def overlaps(a, b):
        return (
            max(a[0], b[0]) < min(a[2], b[2]) - 0.001
            and max(a[1], b[1]) < min(a[3], b[3]) - 0.001
        )

    silk_collisions = [
        (a["text"], b["text"])
        for index, a in enumerate(texts)
        for b in texts[index + 1 :]
        if overlaps(a["bounds_mm"], b["bounds_mm"])
    ]
    pad_collisions = [
        (text["text"], ref, native_pad["number"])
        for text in texts
        for ref, footprint in components.items()
        for native_pad in footprint["pads"]
        if overlaps(text["bounds_mm"], native_pad["bounds_mm"])
    ]
    assert not silk_collisions, silk_collisions
    assert not pad_collisions, pad_collisions

    graph = {}
    key = lambda point: tuple(round(value, 6) for value in point)
    for track in observed["tracks"]:
        if track["layer"] != "F.Cu" or track["net"] != "3V3":
            continue
        start, end = key(track["start_mm"]), key(track["end_mm"])
        graph.setdefault(start, []).append((end, track["length_mm"]))
        graph.setdefault(end, []).append((start, track["length_mm"]))
    routes = {}
    for ref, target in (("C3", 1), ("C4", 17), ("C5", 5), ("C6", 5)):
        start, end = key(pad(ref, 1)), key(pad("U1", target))
        queue, costs = [(0, start)], {start: 0}
        while queue:
            cost, node = heapq.heappop(queue)
            if node == end:
                break
            if cost > costs[node]:
                continue
            for neighbor, distance in graph.get(node, []):
                total = cost + distance
                if total < costs.get(neighbor, math.inf):
                    costs[neighbor] = total
                    heapq.heappush(queue, (total, neighbor))
        distance = costs.get(end, math.inf)
        assert distance <= 4.0 + 0.002, (
            "top-layer via-free decoupling route",
            ref,
            distance,
        )
        routes[ref] = distance
    return {
        "policy_id": "stm32-layout-v3",
        "native_board_sha256": observed["native_board_sha256"],
        "pad_locality": locality,
        "minimum_courtyard_separation_mm": minimum_separation,
        "minimum_courtyard_centerline_separation_mm": minimum_centerline_separation,
        "minimum_component_edge_mm": min(edges.values()),
        "minimum_mount_access_mm": min(holes.values()),
        "header_edge_distance_mm": headers,
        "header_pin_map": header_pin_map,
        "native_silkscreen_count": len(texts),
        "native_silk_text_overlaps": len(silk_collisions),
        "native_silk_pad_overlaps": len(pad_collisions),
        "top_layer_decoupler_route_mm": routes,
        "track_length_mm": observed["track_length_mm"],
        "via_count": observed["via_count"],
        "geometric_courtyard_stroke_tolerance_mm": 0.06,
        "placement_density": measure_compactness(observed, design),
        "layout_class": "compact" if compact else "legacy",
    }


def run(output, dual=True, native=True):
    output = output.resolve()
    output.mkdir(parents=True, exist_ok=False)
    with socket.socket() as socket_:
        socket_.bind(("127.0.0.1", 0))
        port = socket_.getsockname()[1]
    env = {
        **os.environ,
        "PYTHONPATH": os.pathsep.join(
            str(ROOT / path) for path in ("services/lab", "services/engineering")
        ),
        "BOARD_FACTORY_LAB_DATA": str(output / "data"),
        "BOARD_FACTORY_LAB_TOKEN": "",
        "BOARD_FACTORY_MOUSER_API_KEY": "",
        "OPENAI_API_KEY": "",
        "LANGSMITH_TRACING": "false",
        "PYTHONDONTWRITEBYTECODE": "1",
    }
    processes, streams = [], []

    def launch(kind):
        args = (
            [
                "-m",
                "uvicorn",
                "lab_app.api:create_app",
                "--factory",
                "--host",
                "127.0.0.1",
                "--port",
                str(port),
            ]
            if kind == "api"
            else ["-m", "lab_app.worker"]
        )
        stream = (output / f"{kind}-{len(processes)}.log").open("wb")
        streams.append(stream)
        process = subprocess.Popen(
            [sys.executable, *args],
            cwd=ROOT,
            env=env,
            stdout=stream,
            stderr=subprocess.STDOUT,
        )
        processes.append(process)
        return process

    client = httpx.Client(base_url=f"http://127.0.0.1:{port}", timeout=30)

    def ready():
        try:
            return client.get("/health").status_code == 200
        except httpx.TransportError:
            return False

    def create(title, brief):
        response = client.post("/projects", json={"title": title, "request": brief})
        assert response.status_code in (200, 201), response.text
        project = response.json()
        assert project["title"] == title and project["version"] == 1
        assert project["request"]["prompt"] == brief["prompt"]
        assert project["request"]["documents"] == brief["documents"]
        assert all(
            project["request"]["answers"].get(k) == v
            for k, v in brief["answers"].items()
        )
        return project

    def plan(project):
        assessment = client.post(f"/projects/{project['id']}/assess", json={})
        assessment.raise_for_status()
        assert assessment.json()["status"] == "ready", assessment.text
        response = client.post(
            f"/projects/{project['id']}/plan", json={"mode": "local"}
        )
        response.raise_for_status()
        proposal = response.json()
        assert proposal["project_id"] == project["id"]
        assert proposal["version"] == project["version"]
        assert len(proposal["agent_plan"]["agent_reports"]) == 3
        assert proposal["agent_plan"]["execution_authorized"] is False
        assert proposal["agent_plan"]["engineering_approved"] is False
        return proposal

    def create_run(project, proposal, key):
        body = {
            "version": project["version"],
            "input_hash": proposal["input_hash"],
            "reviewer": "Standalone acceptance fixture",
            "brief": True,
            "parts": True,
            "changes": True,
            "timeout_seconds": 900,
        }
        response = client.post(
            f"/projects/{project['id']}/runs",
            json=body,
            headers={"Idempotency-Key": key},
        )
        assert response.status_code in (200, 202), response.text
        record = response.json()
        assert record["project_id"] == project["id"]
        assert record["project_version"] == project["version"]
        assert record["input_hash"] == proposal["input_hash"]
        repeated = client.post(
            f"/projects/{project['id']}/runs",
            json=body,
            headers={"Idempotency-Key": key},
        )
        assert repeated.status_code == 200, repeated.text
        assert repeated.json()["id"] == record["id"]
        return record

    try:
        api = launch("api")
        wait_for(ready)
        capabilities = client.get("/capabilities").raise_for_status().json()
        assert capabilities["execution"]["tools_ready"]
        assert capabilities["planning"]["openai"] is False
        assert capabilities["sourcing"]["mouser"] is False
        assert {item["id"] for item in capabilities["integrations"]} == {
            "knowledge",
            "semantic-retrieval",
            "ads",
            "ltspice",
            "chilaboard",
        }
        assert all(
            item["native_verified"] is False and item["scope"] and item["setup"]
            for item in capabilities["integrations"]
        )
        assert client.get("/projects").json() == []
        skills = client.get("/skills").raise_for_status().json()
        assert [skill["id"] for skill in skills] == ["stm32-sensor-control"]
        assert skills[0]["allowed_tools"] and skills[0]["preconditions"]
        assert "bash" not in skills[0]["allowed_tools"]
        templates = client.get("/project-templates").raise_for_status().json()
        assert {template["id"] for template in templates} == set(TEMPLATE_SPECS)
        assert client.get("/projects").json() == [], (
            "Listing templates fabricated projects"
        )
        template_projects = []
        for template in templates:
            assert (
                template["status"] == "supported"
                and template["engineering_approved"] is False
            )
            assert template["physical_testing"] == "pending"
            spec = template["spec"]
            observed = tuple(
                spec[key]
                for key in (
                    "width_mm",
                    "height_mm",
                    "adc_channels",
                    "adc_max_v",
                    "cutoff_hz",
                    "sample_rate_hz",
                    "uart_baud",
                )
            )
            assert observed == TEMPLATE_SPECS[template["id"]]
            assert spec["supply_v"] == 5 and spec["adc_min_v"] == 0
            path = f"/project-templates/{template['id']}/projects"
            headers = {"Idempotency-Key": "template-" + template["id"]}
            response = client.post(path, json={}, headers=headers)
            assert response.status_code == 201, response.text
            project = response.json()
            assert project["version"] == 1 and project["state"] == "draft"
            assert (
                project["assessment"] is None
                and project["plan"] is None
                and project["runs"] == []
            )
            assert project["request"] == template["request"]
            repeated = client.post(path, json={}, headers=headers)
            assert (
                repeated.status_code == 200 and repeated.json()["id"] == project["id"]
            )
            assert (
                client.post(
                    path, json={"title": "A different project"}, headers=headers
                ).status_code
                == 409
            )
            assessment = (
                client.post(f"/projects/{project['id']}/assess", json={})
                .raise_for_status()
                .json()
            )
            assert assessment["status"] == "ready"
            assert assessment["spec"] == spec
            assert assessment["request_hash"] == template["request_hash"]
            assert assessment["design"]["revision"] == template["design_revision"]
            template_projects.append(
                {"template_id": template["id"], "project": project}
            )
        assert len({item["project"]["id"] for item in template_projects}) == 4
        for width, height in ((80, 55), (100, 75)):
            legacy_project = create(
                f"Legacy dimensions {width} by {height}",
                request(ENGLISH.replace("60 x 40", f"{width} x {height}")),
            )
            legacy_assessment = (
                client.post(f"/projects/{legacy_project['id']}/assess", json={})
                .raise_for_status()
                .json()
            )
            assert legacy_assessment["status"] == "ready"
            assert [
                legacy_assessment["spec"][key] for key in ("width_mm", "height_mm")
            ] == [width, height]
        too_small = create(
            "Unqualified 50 by 35 dimensions",
            request(ENGLISH.replace("60 x 40", "50 x 35")),
        )
        too_small_assessment = (
            client.post(f"/projects/{too_small['id']}/assess", json={})
            .raise_for_status()
            .json()
        )
        assert too_small_assessment["status"] == "unsupported"
        assert too_small_assessment["design"] is None
        assert (
            client.post(
                "/project-templates/not-a-template/projects", json={}
            ).status_code
            == 404
        )
        assert (
            client.post(
                "/project-templates/sensor-control/projects", json={"title": ""}
            ).status_code
            == 422
        )
        assert client.get("/fixtures/stm32f030k6-reference").status_code == 404
        assert client.post("/runs", json={}).status_code == 404
        # Neither an arbitrary legacy ID nor an old worker history can leak into a project.
        assert client.get("/runs/not-a-lab-run").status_code == 404

        clarification = create(
            "Clarification and immutable revision fixture",
            request("STM32 board with 5 V supply and nominal filter cutoff 160 Hz"),
        )
        base = f"/projects/{clarification['id']}"
        missing = client.post(base + "/assess", json={}).raise_for_status().json()
        assert missing["status"] == "needs_clarification" and missing["design"] is None
        assert {q["field"] for q in missing["questions"]} >= {"adc_min_v", "adc_max_v"}
        blocked_plan = (
            client.post(base + "/plan", json={"mode": "local"})
            .raise_for_status()
            .json()
        )
        assert (
            blocked_plan["input_hash"] is None
            and blocked_plan["assessment"]["status"] == "needs_clarification"
        )
        fixed = request(
            clarification["request"]["prompt"], {"adc_min_v": 0.0, "adc_max_v": 3.0}
        )
        clarification = (
            client.patch(
                base,
                json={"version": 1, "title": clarification["title"], "request": fixed},
            )
            .raise_for_status()
            .json()
        )
        assert clarification["version"] == 2
        assert (
            client.patch(
                base,
                json={"version": 1, "title": "stale edit", "request": fixed},
            ).status_code
            == 409
        )
        approved = plan(clarification)
        edited = (
            client.patch(
                base,
                json={
                    "version": 2,
                    "title": clarification["title"],
                    "request": request(ENGLISH),
                },
            )
            .raise_for_status()
            .json()
        )
        assert (
            edited["version"] == 3
            and edited["assessment"] is None
            and edited["plan"] is None
        )
        assert (
            client.post(
                base + "/runs",
                json={
                    "version": 2,
                    "input_hash": approved["input_hash"],
                    "reviewer": "stale review",
                    "brief": True,
                    "parts": True,
                    "changes": True,
                },
            ).status_code
            == 409
        )
        blocked = create("Unsupported design fixture", request(ENGLISH + " Add USB"))
        unsupported = client.post(f"/projects/{blocked['id']}/assess", json={}).json()
        assert unsupported["status"] == "unsupported" and unsupported["design"] is None
        blocked_plan = (
            client.post(f"/projects/{blocked['id']}/plan", json={"mode": "local"})
            .raise_for_status()
            .json()
        )
        assert (
            blocked_plan["input_hash"] is None
            and blocked_plan["assessment"]["status"] == "unsupported"
        )

        conflict_request = request(ENGLISH)
        conflict_request["documents"] = [
            {
                "id": "alternate-supply",
                "title": "Conflicting supply",
                "text": "supply 3.3 V",
            }
        ]
        conflict = create("Conflicting source fixture", conflict_request)
        conflict_base = f"/projects/{conflict['id']}"
        assessment = (
            client.post(conflict_base + "/assess", json={}).raise_for_status().json()
        )
        assert assessment["status"] == "needs_clarification"
        assert any(q["field"] == "supply_v" for q in assessment["questions"])
        conflict_request["answers"] = {"supply_v": 5.0}
        conflict = (
            client.patch(
                conflict_base,
                json={
                    "version": 1,
                    "title": conflict["title"],
                    "request": conflict_request,
                },
            )
            .raise_for_status()
            .json()
        )
        plan(conflict)

        cancelled_project = create("Cancellation fixture", request(ENGLISH))
        cancelled = create_run(
            cancelled_project, plan(cancelled_project), "cancel-" + uuid.uuid4().hex
        )
        cancelled = (
            client.post(f"/runs/{cancelled['id']}/cancel", json={})
            .raise_for_status()
            .json()
        )
        assert cancelled["status"] == "cancelled"
        resumed = (
            client.post(f"/runs/{cancelled['id']}/resume", json={})
            .raise_for_status()
            .json()
        )
        assert resumed["status"] == "queued"
        assert (
            client.post(f"/runs/{resumed['id']}/cancel", json={}).json()["status"]
            == "cancelled"
        )

        cases = [("English sensor and control", ENGLISH)]
        if dual:
            cases.append(("کنترل و سنسور STM32", PERSIAN))
        accepted = []
        for index, (title, brief) in enumerate(cases):
            project = create(title, request(brief))
            proposal = plan(project)
            false_review = {
                "version": project["version"],
                "input_hash": proposal["input_hash"],
                "reviewer": "Missing consent fixture",
                "brief": False,
                "parts": True,
                "changes": True,
            }
            response = client.post(f"/projects/{project['id']}/runs", json=false_review)
            assert response.status_code in (409, 422), response.text
            for field, false_value in (
                ("brief", 1),
                ("parts", 1.0),
                ("changes", "true"),
            ):
                malformed = {**false_review, "brief": True, field: false_value}
                response = client.post(
                    f"/projects/{project['id']}/runs", json=malformed
                )
                assert response.status_code == 422, response.text
            accepted.append(
                {
                    "project": project,
                    "plan": proposal,
                    "run": create_run(project, proposal, f"native-{index}"),
                }
            )
        assert len({case["run"]["input_hash"] for case in accepted}) == len(accepted)

        # Restart the actual API after acceptance; persisted projects and queued jobs must survive.
        stop(api)
        launch("api")
        wait_for(ready)
        for case in accepted:
            restored = (
                client.get(f"/projects/{case['project']['id']}")
                .raise_for_status()
                .json()
            )
            assert restored["request"] == case["project"]["request"]
            assert any(r["id"] == case["run"]["id"] for r in restored["runs"])
        for item in template_projects:
            restored = (
                client.get(f"/projects/{item['project']['id']}")
                .raise_for_status()
                .json()
            )
            assert restored["request"] == item["project"]["request"]
            assert restored["runs"] == [] and restored["plan"] is None
        if not native:
            report = {
                "status": "passed",
                "scope": "API contract only; no native job executed",
                "checked_at": datetime.now(UTC).isoformat(),
                "projects": accepted,
                "template_projects": template_projects,
                "project_restart_persistence": True,
                "stale_plan_rejected": True,
                "native_execution": "not_run",
                "engineering_approved": False,
            }
            write_json(output / "contract-acceptance.json", report)
            print(
                f"Standalone Lab API contract acceptance passed: {output / 'contract-acceptance.json'}",
                flush=True,
            )
            return report
        worker = launch("worker")
        first_id = accepted[0]["run"]["id"]

        def owned_attempt():
            current = client.get(f"/runs/{first_id}").raise_for_status().json()
            return (
                current
                if current["status"] == "running" and current.get("attempts")
                else None
            )

        owned = wait_for(owned_attempt, 30)
        abandoned_id = owned["attempts"][-1]["id"]
        worker.kill()
        worker.wait(timeout=10)
        print(
            "Killed the standalone worker; frozen project acceptance must recover in a new attempt",
            flush=True,
        )
        launch("worker")
        last = {}
        for index, case in enumerate(accepted):
            run_id = case["run"]["id"]

            def terminal(run_id=run_id, index=index):
                current = client.get(f"/runs/{run_id}").raise_for_status().json()
                marker = (current["status"], current.get("stage"))
                if last.get(run_id) != marker:
                    print(f"Project {index + 1}: {marker}", flush=True)
                    last[run_id] = marker
                return (
                    current
                    if current["status"] in {"succeeded", "failed", "cancelled"}
                    else None
                )

            finished = wait_for(terminal, 900)
            assert finished["status"] == "succeeded", finished.get("error")
            assert finished["project_id"] == case["project"]["id"]
            if index == 0:
                assert finished["attempts"][0]["id"] == abandoned_id
                assert finished["attempts"][0]["status"] == "abandoned"
                assert len(finished["attempts"]) >= 2
                assert all(
                    a["input_hash"] == finished["input_hash"]
                    for a in finished["attempts"]
                )
            assert finished["engineering_approved"] is False
            assert finished["result"]["physical_testing"] == "pending"
            stages = finished["result"]["stages"]
            assert stages["native_design"]["erc"]["errors"] == 0
            assert stages["native_design"]["drc"]["errors"] == 0
            assert stages["native_design"]["drc"]["unconnected"] == 0
            assert stages["firmware"]["reproducibility"]["matched_images"] == 3
            assert stages["mechanics"]["critical_conflicts"] == 0
            previews = client.get(f"/runs/{run_id}/previews").raise_for_status().json()
            assert previews["project_id"] == case["project"]["id"]
            assert previews["project_version"] == case["project"]["version"]
            assert previews["design_revision"] == finished["design_revision"]
            assert {p["kind"] for p in previews["previews"]} == {
                "pcb",
                "pcb_back",
                "schematic",
                "mechanical",
                "assembly",
            }
            preview_bodies = {}
            region_metadata = None
            for preview in previews["previews"]:
                assert preview["available"] and preview["inspection_only"]
                response = client.get(preview["download_path"]).raise_for_status()
                assert len(response.content) == preview["bytes"]
                assert hashlib.sha256(response.content).hexdigest() == preview["sha256"]
                assert response.headers["etag"] == f'"{preview["sha256"]}"'
                preview_bodies[preview["kind"]] = response.content
                if preview["kind"] == "schematic":
                    region_metadata = preview["regions"]
                    assert region_metadata is not None
                    response = client.get(
                        f"/runs/{run_id}/previews/schematic/regions"
                    ).raise_for_status()
                    assert response.json() == region_metadata
                    assert response.headers["etag"] == (
                        '"' + hashlib.sha256(response.content).hexdigest() + '"'
                    )
                    assert region_metadata["run_id"] == run_id
                    assert region_metadata["project_id"] == case["project"]["id"]
                    assert (
                        region_metadata["project_version"] == case["project"]["version"]
                    )
                else:
                    assert preview["regions"] is None
            artifacts = finished["artifacts"]
            package = next(a for a in artifacts if a["path"].endswith("/review.zip"))
            artifact_path = f"/runs/{run_id}/artifacts/{package['id']}"
            assert package["export_locked"]
            assert client.get(artifact_path).status_code == 409
            roles = client.get(f"/runs/{run_id}/deliverables").raise_for_status().json()
            assert {r["id"] for r in roles["roles"]} == ROLES
            assert all(
                r["status"] == "awaiting_approval" and r["download_path"] is None
                for r in roles["roles"]
            )
            bad = {
                "reviewer": "Wrong hash fixture",
                "input_hash": finished["input_hash"],
                "artifact_id": package["id"],
                "sha256": "0" * 64,
            }
            assert (
                client.post(f"/runs/{run_id}/export-review", json=bad).status_code
                == 409
            )
            bad["sha256"] = package["sha256"]
            released = (
                client.post(f"/runs/{run_id}/export-review", json=bad)
                .raise_for_status()
                .json()
            )
            assert released["review"]["export"]["sha256"] == package["sha256"]
            content = client.get(artifact_path).raise_for_status().content
            assert hashlib.sha256(content).hexdigest() == package["sha256"]
            archive_path = output / f"project-{index + 1}-review.zip"
            archive_path.write_bytes(content)
            verified = validate_review_zip(
                archive_path,
                expected_revision=finished["design_revision"],
                expected_input_hash=finished["input_hash"],
                expected_zip_sha256=package["sha256"],
            )
            with zipfile.ZipFile(io.BytesIO(content)) as archive:
                bundle = json.loads(archive.read("input-bundle.json"))
                source_mismatches = [
                    item["path"]
                    for item in bundle["files"]
                    if not (ROOT / item["path"]).is_file()
                    or hashlib.sha256((ROOT / item["path"]).read_bytes()).hexdigest()
                    != item["sha256"]
                ]
                assert not source_mismatches, source_mismatches
                provenance = bundle["application"]
                assert provenance["project_id"] == case["project"]["id"]
                assert provenance["project_version"] == case["project"]["version"]
                assert provenance["agent_plan"] == case["plan"]["agent_plan"]
                design = json.loads(archive.read("design.json"))
                pcb_bytes = archive.read("electronics/sensor-control.kicad_pcb")
                step_bytes = archive.read("mechanical/native-board.step")
                assembly = inspect_assembly_glb(
                    archive.read("mechanical/board-assembly.glb"),
                    design,
                    hashlib.sha256(pcb_bytes).hexdigest(),
                    hashlib.sha256(step_bytes).hexdigest(),
                    {item["path"]: item["sha256"] for item in bundle["files"]},
                )
                native_path = output / f"project-{index + 1}-native.kicad_pcb"
                native_path.write_bytes(pcb_bytes)
                readback = read_native_board(native_path)
                write_json(
                    output / f"project-{index + 1}-native-readback.json", readback
                )
                quality = verify_layout_policy(readback, design)
                claimed = json.loads(archive.read("verification/layout-quality.json"))
                assert claimed["policy_id"] == quality["policy_id"]
                assert claimed["layout_class"] == quality["layout_class"] == "compact"
                density = quality["placement_density"]
                assert density["dimensions_mm"] == [60, 40]
                assert claimed["density"]["board_area_mm2"] == density["board_area_mm2"]
                assert (
                    abs(
                        claimed["density"]["courtyard_bbox_area_mm2"]
                        - density["courtyard_centerline_box_area_sum_mm2"]
                    )
                    < 0.01
                )
                for header in claimed["headers"]:
                    mapping = quality["header_pin_map"][header["reference"]]
                    assert header["pin1_rectangular"]
                    expected_map = [
                        {key: row[key] for key in ("pad", "net", "printed_label")}
                        for row in mapping
                    ]
                    assert sorted(
                        header["pin_map"], key=lambda row: row["pad"]
                    ) == sorted(expected_map, key=lambda row: row["pad"])
                assert claimed["design_revision"] == design["revision"]
                assert (
                    claimed["source_pcb_sha256"]
                    == hashlib.sha256(pcb_bytes).hexdigest()
                )
                assert (
                    claimed["source_schematic_sha256"]
                    == hashlib.sha256(
                        archive.read("electronics/sensor-control.kicad_sch")
                    ).hexdigest()
                )
                schematic_bytes = archive.read("electronics/sensor-control.kicad_sch")
                schematic = read_native_schematic(schematic_bytes)
                assert (
                    schematic["paper"] == "A4"
                    and len(schematic["functional_sections"]) == 9
                )
                assert (
                    schematic["wire_count"] > 0
                    and schematic["wire_count"] == schematic["visible_wire_count"]
                )
                assert min(schematic["wire_widths_mm"]) >= 0.1524
                assert schematic["minimum_visible_property_font_mm"] >= 1.27
                assert schematic["minimum_label_and_note_font_mm"] >= 1.27
                assert set(schematic["functional_sections"]) == set(
                    claimed["schematic"]["functional_sections"]
                )
                assert schematic["wire_count"] == claimed["schematic"]["wire_count"]
                for group in claimed["schematic"]["functional_groups"].values():
                    for reference, position in group.items():
                        assert (
                            math.dist(schematic["symbols"][reference], position)
                            <= 0.001
                        )
                quality["native_schematic"] = schematic
                schematic_path = output / f"project-{index + 1}-native.kicad_sch"
                schematic_path.write_bytes(schematic_bytes)
                schematic_connectivity = read_schematic_connectivity(
                    schematic_path, design
                )
                quality["native_schematic_connectivity"] = schematic_connectivity
                assert (
                    archive.read("preview/schematic/sensor-control.svg")
                    == preview_bodies["schematic"]
                )
                quality["schematic_regions"] = verify_schematic_regions(
                    archive.read("preview/schematic/layout.json"),
                    schematic_bytes,
                    preview_bodies["schematic"],
                    design,
                    region_metadata,
                )
                assert quality["schematic_regions"]["region_count"] == 12
                baseline = json.loads(
                    (ROOT / "docs/design-studio/compact-baseline.json").read_text()
                )
                kind = (
                    "dual"
                    if any(p["reference"] == "C9" for p in design["parts"])
                    else "single"
                )
                before = next(
                    item for item in baseline["cases"] if item["case"] == kind
                )
                assert (
                    density["electrical_identity_sha256"]
                    == before["electrical_identity_sha256"]
                )
                assert (
                    density["native_pad_net_sha256"] == before["native_pad_net_sha256"]
                )
                assert (
                    schematic_connectivity["connected_pin_net_sha256"]
                    == before["native_schematic_connectivity"][
                        "connected_pin_net_sha256"
                    ]
                )
                area_reduction = (
                    1 - density["board_area_mm2"] / before["board_area_mm2"]
                )
                assert area_reduction >= 0.4
                assert (
                    density["courtyard_box_area_fraction"]
                    > before["courtyard_box_area_fraction"] * 1.5
                )
                quality["before_after"] = {
                    "baseline_commit": baseline["baseline_commit"],
                    "baseline_native_board_sha256": before["native_pcb_sha256"],
                    "dimensions_mm": {
                        "before": before["dimensions_mm"],
                        "after": density["dimensions_mm"],
                    },
                    "board_area_mm2": {
                        "before": before["board_area_mm2"],
                        "after": density["board_area_mm2"],
                        "reduction_fraction": area_reduction,
                    },
                    "courtyard_box_area_fraction": {
                        "before": before["courtyard_box_area_fraction"],
                        "after": density["courtyard_box_area_fraction"],
                    },
                    "track_length_mm": {
                        "before": before["track_length_mm"],
                        "after": readback["track_length_mm"],
                    },
                    "via_count": {
                        "before": before["via_count"],
                        "after": readback["via_count"],
                    },
                    "decoupler_to_mcu_power_pad_mm": {
                        "before": before["decoupler_to_mcu_power_pad_mm"],
                        "after": readback["decoupler_to_mcu_power_pad_mm"],
                    },
                    "native_schematic": {
                        "before": before["native_schematic"],
                        "after": {
                            key: value
                            for key, value in schematic.items()
                            if key not in {"symbols", "native_symbol_pin_bounds"}
                        },
                    },
                }
                assert before["native_pcb_sha256"] != readback["native_board_sha256"]
                for ref in ("C3", "C4", "C5", "C6"):
                    assert (
                        readback["decoupler_to_mcu_power_pad_mm"][ref]
                        <= before["decoupler_to_mcu_power_pad_mm"][ref] + 0.002
                    )
                write_json(
                    output / f"project-{index + 1}-layout-quality-acceptance.json",
                    quality,
                )
                coverage = json.loads(archive.read("requirement-coverage.json"))
                assert [
                    c["requirement_id"] for c in coverage if c["status"] == "pending"
                ] == ["REQ-PHYSICAL"]
                for kind in ("development_board", "custom_pcb"):
                    bench = json.loads(archive.read(f"bench/{kind}.record.json"))
                    assert bench["status"] == "pending" and bench["board_kind"] == kind
                    assert all(m["observed"] is None for m in bench["measurements"])
            roles = client.get(f"/runs/{run_id}/deliverables").raise_for_status().json()
            deliveries = {}
            for role in roles["roles"]:
                assert role["status"] == (
                    "partial"
                    if role["id"] in {"simulate", "schematic"}
                    else "available"
                )
                response = client.get(role["download_path"]).raise_for_status()
                digest = hashlib.sha256(response.content).hexdigest()
                assert response.headers["etag"] == f'"{digest}"'
                with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
                    assert archive.testzip() is None
                    assert ROLE_MEMBERS[role["id"]] in archive.namelist()
                    metadata = json.loads(archive.read("delivery-manifest.json"))
                    assert metadata["approved_package_sha256"] == package["sha256"]
                    assert metadata["design_revision"] == finished["design_revision"]
                    assert metadata["engineering_approved"] is False
                    assert metadata["physical_testing"] == "pending"
                    members = metadata["files"]
                    assert set(archive.namelist()) == {m["path"] for m in members} | {
                        "delivery-manifest.json"
                    }
                    for member in members:
                        payload = archive.read(member["path"])
                        assert len(payload) == member["bytes"]
                        assert hashlib.sha256(payload).hexdigest() == member["sha256"]
                deliveries[role["id"]] = {
                    "sha256": digest,
                    "bytes": len(response.content),
                    "status": role["status"],
                }
            events = client.get(f"/runs/{run_id}/events").raise_for_status().json()
            assert events, "Successful execution has no persisted event evidence"
            case.update(
                run=finished,
                verified_archive=verified,
                deliveries=deliveries,
                assembly=assembly,
                layout_quality=quality,
                captured_source_files=len(bundle["files"]),
                current_source_mismatches=source_mismatches,
            )

        report = {
            "schema_version": 1,
            "status": "passed",
            "checked_at": datetime.now(UTC).isoformat(),
            "data_directory": str(output / "data"),
            "projects": accepted,
            "template_projects": template_projects,
            "fresh_product_api": True,
            "project_restart_persistence": True,
            "actual_worker_crash_recovery": True,
            "optimistic_revision_conflicts": True,
            "stale_plan_rejected": True,
            "unreviewed_generation_rejected": True,
            "unapproved_export_rejected": True,
            "wrong_hash_export_rejected": True,
            "all_role_hashes_verified": True,
            "graphical_inspection_hashes_verified": True,
            "archived_project_plan_provenance": True,
            "cad_assembly_geometry_verified": True,
            "independent_native_layout_policy": True,
            "compact_native_geometry_verified": True,
            "unchanged_electrical_connectivity_verified": True,
            "hash_bound_native_schematic_regions": True,
            "legacy_dimensions_retained": [[80, 55], [100, 75]],
            "unqualified_50_by_35_rejected": True,
            "physical_testing": "pending",
            "engineering_approved": False,
        }
        write_json(output / "acceptance.json", report)
        print(
            f"Standalone Lab native acceptance passed: {output / 'acceptance.json'}",
            flush=True,
        )
        return report
    finally:
        client.close()
        for process in reversed(processes):
            stop(process)
        for stream in streams:
            stream.close()


def integrity_probe(source_data: Path, output: Path, legacy=False):
    """Mutate only an isolated copy of published native evidence, then restore it."""
    output = output.resolve()
    output.mkdir(parents=True, exist_ok=False)
    data = output / "data"
    shutil.copytree(source_data.resolve(), data)
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    env = {
        **os.environ,
        "PYTHONPATH": os.pathsep.join(
            str(ROOT / path) for path in ("services/lab", "services/engineering")
        ),
        "BOARD_FACTORY_LAB_DATA": str(data),
        "BOARD_FACTORY_LAB_TOKEN": "",
        "OPENAI_API_KEY": "",
        "BOARD_FACTORY_MOUSER_API_KEY": "",
        "PYTHONDONTWRITEBYTECODE": "1",
    }
    with (output / "api.log").open("wb") as log:
        process = subprocess.Popen(
            [
                sys.executable,
                "-m",
                "uvicorn",
                "lab_app.api:create_app",
                "--factory",
                "--host",
                "127.0.0.1",
                "--port",
                str(port),
            ],
            cwd=ROOT,
            env=env,
            stdout=log,
            stderr=subprocess.STDOUT,
        )
        with httpx.Client(base_url=f"http://127.0.0.1:{port}", timeout=30) as client:

            def ready():
                try:
                    return client.get("/health").status_code == 200
                except httpx.TransportError:
                    return False

            try:
                wait_for(ready)
                if legacy:
                    historical = []
                    for summary in client.get("/projects").raise_for_status().json():
                        project = (
                            client.get(f"/projects/{summary['id']}")
                            .raise_for_status()
                            .json()
                        )
                        for record in project["runs"]:
                            if record["status"] != "succeeded":
                                continue
                            run_id = record["id"]
                            previews = (
                                client.get(f"/runs/{run_id}/previews")
                                .raise_for_status()
                                .json()
                            )
                            assert previews["project_id"] == project["id"]
                            assert (
                                previews["project_version"] == record["project_version"]
                            )
                            assert (
                                previews["design_revision"] == record["design_revision"]
                            )
                            hashes = {}
                            for preview in previews["previews"]:
                                assert preview["regions"] is None
                                if not preview["available"]:
                                    continue
                                response = client.get(
                                    preview["download_path"]
                                ).raise_for_status()
                                digest = hashlib.sha256(response.content).hexdigest()
                                assert digest == preview["sha256"]
                                assert response.headers["etag"] == f'"{digest}"'
                                hashes[preview["kind"]] = digest
                            assert {"schematic", "pcb"} <= hashes.keys()
                            assert (
                                client.get(
                                    f"/runs/{run_id}/previews/schematic/regions"
                                ).status_code
                                == 404
                            )
                            source_checks = 0
                            for artifact in record["artifacts"]:
                                if (
                                    artifact["attempt_id"]
                                    != record["result"]["attempt_id"]
                                ):
                                    continue
                                original = (
                                    source_data.resolve() / "engine" / artifact["path"]
                                )
                                copied = data / "engine" / artifact["path"]
                                assert original.read_bytes() == copied.read_bytes()
                                assert (
                                    hashlib.sha256(original.read_bytes()).hexdigest()
                                    == artifact["sha256"]
                                )
                                source_checks += 1
                            historical.append(
                                {
                                    "project_id": project["id"],
                                    "project_version": record["project_version"],
                                    "run_id": run_id,
                                    "design_revision": record["design_revision"],
                                    "preview_sha256": hashes,
                                    "missing_region_index": "null descriptor and HTTP 404",
                                    "original_artifacts_unchanged": source_checks,
                                }
                            )
                    assert historical, (
                        "Historical acceptance requires real successful pre-index runs"
                    )
                    report = {
                        "status": "passed",
                        "checked_at": datetime.now(UTC).isoformat(),
                        "isolated_copy": str(data),
                        "historical_runs": historical,
                        "original_native_evidence_unchanged": True,
                    }
                    write_json(output / "legacy-inspection-acceptance.json", report)
                    print(
                        f"Historical native inspection passed: {output / 'legacy-inspection-acceptance.json'}",
                        flush=True,
                    )
                    return report
                chosen = None
                for summary in client.get("/projects").raise_for_status().json():
                    project = (
                        client.get(f"/projects/{summary['id']}")
                        .raise_for_status()
                        .json()
                    )
                    for record in project["runs"]:
                        if (
                            record["status"] == "succeeded"
                            and record["review"]["export"]
                        ):
                            chosen = record
                            break
                    if chosen:
                        break
                assert chosen, (
                    "Integrity verification requires an approved actual native run"
                )
                run_id = chosen["id"]
                current = [
                    a
                    for a in chosen["artifacts"]
                    if a["attempt_id"] == chosen["result"]["attempt_id"]
                ]
                pcb = next(
                    a
                    for a in current
                    if a["path"].endswith("/electronics/sensor-control.kicad_pcb")
                )
                preview = next(
                    a
                    for a in current
                    if a["path"].endswith("/preview/pcb/sensor-control.svg")
                )
                back_preview = next(
                    a
                    for a in current
                    if a["path"].endswith("/preview/pcb/sensor-control-back.svg")
                )
                assembly = next(
                    a
                    for a in current
                    if a["path"].endswith("/mechanical/board-assembly.glb")
                )
                archive = next(
                    a for a in current if a["path"].endswith("/outputs/review.zip")
                )
                probes = [
                    ("native_pcb", pcb, [f"/runs/{run_id}/artifacts/{pcb['id']}"]),
                    ("native_preview", preview, [f"/runs/{run_id}/previews/pcb"]),
                    (
                        "native_back_preview",
                        back_preview,
                        [f"/runs/{run_id}/previews/pcb_back"],
                    ),
                    (
                        "native_assembly",
                        assembly,
                        [f"/runs/{run_id}/previews/assembly"],
                    ),
                    (
                        "review_archive",
                        archive,
                        [
                            f"/runs/{run_id}/artifacts/{archive['id']}",
                            *[
                                f"/runs/{run_id}/deliverables/{role}"
                                for role in sorted(ROLES)
                            ],
                        ],
                    ),
                ]
                index_artifact = next(
                    (
                        a
                        for a in current
                        if a["path"].endswith("/preview/schematic/layout.json")
                    ),
                    None,
                )
                if index_artifact:
                    schematic = next(
                        a
                        for a in current
                        if a["path"].endswith("/electronics/sensor-control.kicad_sch")
                    )
                    schematic_preview = next(
                        a
                        for a in current
                        if a["path"].endswith("/preview/schematic/sensor-control.svg")
                    )
                    schematic_targets = [
                        f"/runs/{run_id}/previews/schematic",
                        f"/runs/{run_id}/previews/schematic/regions",
                        f"/runs/{run_id}/previews",
                    ]
                    probes.extend(
                        [
                            (
                                "native_schematic",
                                schematic,
                                [
                                    f"/runs/{run_id}/artifacts/{schematic['id']}",
                                    *schematic_targets,
                                ],
                            ),
                            (
                                "native_schematic_preview",
                                schematic_preview,
                                schematic_targets,
                            ),
                            (
                                "native_schematic_regions",
                                index_artifact,
                                schematic_targets,
                            ),
                        ]
                    )
                cases = []
                for kind, artifact, targets in probes:
                    path = data / "engine" / artifact["path"]
                    original = path.read_bytes()
                    assert hashlib.sha256(original).hexdigest() == artifact["sha256"]
                    baseline = {}
                    baseline_etags = {}
                    for target in targets:
                        response = client.get(target).raise_for_status()
                        baseline[target] = hashlib.sha256(response.content).hexdigest()
                        baseline_etags[target] = response.headers.get("etag")
                    changed = (
                        (original + b"\n")
                        if kind == "native_pcb"
                        else (
                            original[: len(original) // 2]
                            + bytes([original[len(original) // 2] ^ 1])
                            + original[len(original) // 2 + 1 :]
                        )
                    )
                    rejected = {}
                    try:
                        path.write_bytes(changed)
                        for target in targets:
                            response = client.get(target)
                            assert response.status_code == 409, (
                                kind,
                                target,
                                response.status_code,
                                response.text[:300],
                            )
                            rejected[target] = response.status_code
                    finally:
                        path.write_bytes(original)
                    assert path.read_bytes() == original
                    assert (
                        source_data.resolve() / "engine" / artifact["path"]
                    ).read_bytes() == original
                    for target in targets:
                        response = client.get(target).raise_for_status()
                        assert (
                            hashlib.sha256(response.content).hexdigest()
                            == baseline[target]
                        )
                        assert response.headers.get("etag") == baseline_etags[target]
                    cases.append(
                        {
                            "kind": kind,
                            "artifact_id": artifact["id"],
                            "sha256": artifact["sha256"],
                            "rejected": rejected,
                            "restored_downloads": baseline,
                        }
                    )
                report = {
                    "status": "passed",
                    "checked_at": datetime.now(UTC).isoformat(),
                    "project_id": chosen["project_id"],
                    "run_id": run_id,
                    "isolated_copy": str(data),
                    "original_native_evidence_unchanged": True,
                    "cases": cases,
                }
                write_json(output / "integrity-acceptance.json", report)
                print(
                    f"Standalone Lab HTTP integrity acceptance passed: {output / 'integrity-acceptance.json'}",
                    flush=True,
                )
                return report
            finally:
                stop(process)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--single", action="store_true")
    parser.add_argument(
        "--integrity-data",
        type=Path,
        help="Probe HTTP tamper rejection against an isolated copy of actual native Lab data",
    )
    parser.add_argument(
        "--legacy-data",
        type=Path,
        help="Verify pre-index native runs remain inspectable using an isolated data copy",
    )
    parser.add_argument(
        "--contract-only",
        action="store_true",
        help="Check the new product API without executing queued native jobs",
    )
    args = parser.parse_args()
    directory = args.output or ROOT / "dist/lab/acceptance" / (
        datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ") + "-" + uuid.uuid4().hex[:6]
    )
    if args.legacy_data:
        integrity_probe(args.legacy_data, directory, legacy=True)
    elif args.integrity_data:
        integrity_probe(args.integrity_data, directory)
    else:
        run(directory, dual=not args.single, native=not args.contract_only)
