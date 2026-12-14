"""Dependency-free, bounded glTF 2.0 board-assembly writer and binary readback.

The caller supplies actual native CAD tessellation, in board-model millimetres.
This module does not invent a board mesh or substitute an enclosure for a PCB.
"""

import json
import math
import re
import struct
from pathlib import Path

MAX_GLB_BYTES = 12 * 1024 * 1024
MAX_VERTICES = 1_000_000
MAX_MESHES = 128
SCOPE = "Native KiCad board solid with generic KiCad package STEP models where available and controlled courtyard-envelope fallbacks; package geometry is not manufacturer-qualified"
MATERIALS = [
    ("board", "Green PCB envelope", [0.025, 0.26, 0.115, 1.0], 0.05, 0.65),
    (
        "integrated",
        "Generic IC body / fallback envelope",
        [0.045, 0.052, 0.065, 1.0],
        0.0,
        0.82,
    ),
    (
        "passive",
        "Generic resistor body / fallback envelope",
        [0.16, 0.18, 0.20, 1.0],
        0.12,
        0.72,
    ),
    (
        "capacitor",
        "Generic MLCC body / fallback envelope",
        [0.55, 0.35, 0.14, 1.0],
        0.0,
        0.78,
    ),
    ("connector", "Header body / envelope", [0.065, 0.070, 0.080, 1.0], 0.05, 0.78),
    (
        "metal",
        "Generic package leads / terminations",
        [0.62, 0.66, 0.70, 1.0],
        0.82,
        0.30,
    ),
    ("gold", "Generic header contacts", [0.63, 0.42, 0.12, 1.0], 0.80, 0.29),
    ("led", "Generic LED body / fallback envelope", [0.17, 0.54, 0.25, 1.0], 0.0, 0.50),
]


def scene_metadata(contract):
    board = contract["board"]
    return {
        "modelKind": "board-assembly",
        "designRevision": contract["design_revision"],
        "sourcePcbSha256": contract["source_pcb_sha256"],
        "sourceBoardStepSha256": contract["source_board_step_sha256"],
        "contractHash": contract["contract_hash"],
        "boardDimensionsMm": [
            board["width_mm"],
            board["height_mm"],
            board["thickness_mm"],
        ],
        "componentCount": len(contract["components"]),
        "packageModelCount": sum(
            bool(c.get("package_model")) for c in contract["components"]
        ),
        "envelopeCount": sum(
            not c.get("package_model") for c in contract["components"]
        ),
        "sourceCoordinateSystem": "board-lower-left-x-right-y-up",
        "units": "metres",
        "upAxis": "+Y",
        "boardToGltf": "[x,z,-y] / 1000",
        "mountingHolesMm": [
            {
                "reference": h["reference"],
                "xMm": h["x_mm"],
                "yMm": h["y_mm"],
                "diameterMm": h["diameter_mm"],
            }
            for h in board["mounting_holes"]
        ],
        "scope": SCOPE,
    }


def _gltf(point):
    return (point[0] / 1000, point[2] / 1000, -point[1] / 1000)


def _board(point):
    return (point[0] * 1000, -point[2] * 1000, point[1] * 1000)


def _cross(a, b):
    return (
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    )


def _volume(points, triangles):
    result = 0.0
    for a, b, c in triangles:
        product = _cross(points[b], points[c])
        result += sum(points[a][i] * product[i] for i in range(3)) / 6
    return result


def _bounds(points):
    return (
        [min(p[i] for p in points) for i in range(3)],
        [max(p[i] for p in points) for i in range(3)],
    )


def write_board_assembly(path, contract, native_meshes):
    """Write local native triangles and selectable per-reference node translations."""
    expected_refs = {c["reference"] for c in contract["components"]}
    if len(native_meshes) != len(expected_refs) + 1 or len(native_meshes) > MAX_MESHES:
        raise ValueError("Native preview mesh count disagrees with populated parts")
    if {m["name"] for m in native_meshes} != {"PCB", *expected_refs}:
        raise ValueError("Native preview mesh identities disagree with populated parts")
    metadata = scene_metadata(contract)
    gltf = {
        "asset": {
            "version": "2.0",
            "generator": "Board Factory native CAD assembly preview v1",
            "extras": metadata,
        },
        "scene": 0,
        "scenes": [
            {
                "name": "Board assembly — native package models",
                "nodes": [0],
                "extras": metadata,
            }
        ],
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
            for _, name, color, metal, rough in MATERIALS
        ],
    }
    material_ids = {row[0]: i for i, row in enumerate(MATERIALS)}
    binary = bytearray()

    def append_buffer(payload, target):
        binary.extend(b"\0" * (-len(binary) % 4))
        view = len(gltf["bufferViews"])
        gltf["bufferViews"].append(
            {
                "buffer": 0,
                "byteOffset": len(binary),
                "byteLength": len(payload),
                "target": target,
            }
        )
        binary.extend(payload)
        return view

    total_vertices = 0

    def encode_primitive(group, origin):
        nonlocal total_vertices
        source = group["pointsMm"]
        if not source or len(source) > MAX_VERTICES or len(origin) != 3:
            raise ValueError("Unbounded native preview geometry")
        if any(
            len(p) != 3 or not all(math.isfinite(v) and abs(v) <= 1000 for v in p)
            for p in [*source, origin]
        ):
            raise ValueError("Nonfinite or unbounded native preview coordinates")
        local = [tuple(p[i] - origin[i] for i in range(3)) for p in source]
        triangles = group["triangles"]
        if not triangles or len(triangles) * 3 > MAX_VERTICES:
            raise ValueError("Unbounded or empty native preview triangles")
        if any(
            len(t) != 3 or any(type(i) is not int or not 0 <= i < len(local) for i in t)
            for t in triangles
        ):
            raise ValueError("Native preview triangle references an invalid vertex")
        reverse = group.get("closed", True) and _volume(local, triangles) < 0
        positions, normals = [], []
        for triangle in triangles:
            order = (triangle[0], triangle[2], triangle[1]) if reverse else triangle
            # Quantize before calculating normals/bounds so declarations match bytes.
            points = [
                struct.unpack("<3f", struct.pack("<3f", *_gltf(local[i])))
                for i in order
            ]
            normal = _cross(
                tuple(points[1][i] - points[0][i] for i in range(3)),
                tuple(points[2][i] - points[0][i] for i in range(3)),
            )
            length = math.sqrt(sum(v * v for v in normal))
            if length <= 1e-20:
                continue
            normal = tuple(v / length for v in normal)
            positions.extend(points)
            normals.extend([normal] * 3)
        if not positions:
            raise ValueError("Native preview contains no nondegenerate triangles")
        count = len(positions)
        total_vertices += count
        if total_vertices > MAX_VERTICES:
            raise ValueError("Assembly preview exceeds its reviewed vertex budget")
        position_view = append_buffer(
            struct.pack("<" + "f" * (count * 3), *(v for p in positions for v in p)),
            34962,
        )
        normal_view = append_buffer(
            struct.pack("<" + "f" * (count * 3), *(v for p in normals for v in p)),
            34962,
        )
        index_view = append_buffer(struct.pack("<" + "I" * count, *range(count)), 34963)
        first = len(gltf["accessors"])
        minimum, maximum = _bounds(positions)
        gltf["accessors"].extend(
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
                    "count": count,
                    "type": "SCALAR",
                },
            ]
        )
        material = material_ids[group["material"]]
        return {
            "mode": 4,
            "attributes": {"POSITION": first, "NORMAL": first + 1},
            "indices": first + 2,
            "material": material,
        }

    for mesh in native_meshes:
        origin = mesh["originMm"]
        groups = mesh.get("primitives", [mesh])
        if not groups or len(groups) > 256:
            raise ValueError("Native package has an unbounded material primitive count")
        primitives = [encode_primitive(group, origin) for group in groups]
        gltf["meshes"].append(
            {"name": mesh["name"] + "-native-geometry", "primitives": primitives}
        )
        gltf["nodes"][0]["children"].append(len(gltf["nodes"]))
        gltf["nodes"].append(
            {
                "name": mesh["name"],
                "mesh": len(gltf["meshes"]) - 1,
                "translation": _gltf(origin),
                "extras": mesh["extras"],
            }
        )
    gltf["buffers"] = [{"byteLength": len(binary)}]
    encoded = json.dumps(
        gltf, ensure_ascii=False, separators=(",", ":"), allow_nan=False
    ).encode()
    encoded += b" " * (-len(encoded) % 4)
    binary.extend(b"\0" * (-len(binary) % 4))
    length = 12 + 8 + len(encoded) + 8 + len(binary)
    if length > MAX_GLB_BYTES:
        raise ValueError("Assembly preview exceeds its reviewed byte budget")
    Path(path).write_bytes(
        struct.pack("<III", 0x46546C67, 2, length)
        + struct.pack("<II", len(encoded), 0x4E4F534A)
        + encoded
        + struct.pack("<II", len(binary), 0x004E4942)
        + binary
    )
    return validate_board_assembly(path, contract)


def read_glb(path):
    data = Path(path).read_bytes()
    if not 28 <= len(data) <= MAX_GLB_BYTES:
        raise ValueError("Invalid GLB byte envelope")
    if struct.unpack_from("<III", data) != (0x46546C67, 2, len(data)):
        raise ValueError("GLB magic/version/length mismatch")
    chunks, offset = [], 12
    while offset < len(data):
        if offset + 8 > len(data):
            raise ValueError("Truncated GLB chunk header")
        length, kind = struct.unpack_from("<II", data, offset)
        offset += 8
        if length % 4 or offset + length > len(data):
            raise ValueError("Truncated or unaligned GLB chunk")
        chunks.append((kind, data[offset : offset + length]))
        offset += length
    if [c[0] for c in chunks] != [0x4E4F534A, 0x004E4942]:
        raise ValueError(
            "Board preview needs exactly one JSON and one embedded BIN chunk"
        )

    def invalid_number(value):
        raise ValueError("Nonfinite JSON number: " + value)

    try:
        document = json.loads(chunks[0][1], parse_constant=invalid_number)
    except (UnicodeError, json.JSONDecodeError) as error:
        raise ValueError("Invalid GLB JSON") from error
    if document.get("asset", {}).get("version") != "2.0":
        raise ValueError("Board preview is not glTF 2.0")
    if (
        document.get("images")
        or document.get("textures")
        or document.get("extensionsRequired")
    ):
        raise ValueError("Board preview must be self-contained standard geometry")
    buffers = document.get("buffers", [])
    if (
        len(buffers) != 1
        or "uri" in buffers[0]
        or not len(chunks[1][1]) - 3
        <= buffers[0].get("byteLength", -1)
        <= len(chunks[1][1])
    ):
        raise ValueError("GLB buffer is external, missing or truncated")
    return document, chunks[1][1]


def _accessor(document, binary, index, expected_type, expected_component):
    if type(index) is not int or not 0 <= index < len(document.get("accessors", [])):
        raise ValueError("GLB accessor index is invalid")
    try:
        accessor = document["accessors"][index]
        view_index = accessor["bufferView"]
        if type(view_index) is not int or not 0 <= view_index < len(
            document["bufferViews"]
        ):
            raise ValueError("GLB buffer view index is invalid")
        view = document["bufferViews"][view_index]
    except (KeyError, IndexError, TypeError) as error:
        raise ValueError("GLB accessor references a missing buffer view") from error
    if (
        accessor.get("type") != expected_type
        or accessor.get("componentType") != expected_component
        or accessor.get("sparse")
        or accessor.get("normalized")
        or view.get("buffer") != 0
        or "byteStride" in view
    ):
        raise ValueError(
            "GLB accessor type/layout disagrees with the bounded preview format"
        )
    count = accessor.get("count", 0)
    offset, length = view.get("byteOffset", 0), view.get("byteLength", 0)
    relative = accessor.get("byteOffset", 0)
    if (
        any(type(v) is not int or v < 0 for v in (count, offset, length, relative))
        or not 0 < count <= MAX_VERTICES
    ):
        raise ValueError("Invalid or unbounded GLB accessor extent")
    fields = 3 if expected_type == "VEC3" else 1
    needed = count * fields * 4
    if (
        offset % 4
        or relative % 4
        or relative + needed > length
        or offset + length > len(binary)
    ):
        raise ValueError("GLB accessor escapes its embedded buffer view")
    format = "<3f" if expected_component == 5126 else "<I"
    values = list(
        struct.iter_unpack(
            format, binary[offset + relative : offset + relative + needed]
        )
    )
    if expected_component == 5126 and any(
        not all(math.isfinite(v) for v in p) for p in values
    ):
        raise ValueError("Nonfinite GLB vertex/normal")
    if expected_type == "VEC3" and "min" in accessor:
        minimum, maximum = _bounds(values)
        if accessor["min"] != minimum or accessor.get("max") != maximum:
            raise ValueError("GLB position min/max disagree with encoded coordinates")
    return values


def _vertical_hits(points, triangles, x, y):
    hits = []
    for ia, ib, ic in triangles:
        a, b, c = points[ia], points[ib], points[ic]
        denominator = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
        if abs(denominator) < 1e-10:
            continue
        u = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / denominator
        v = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / denominator
        if u >= -1e-7 and v >= -1e-7 and u + v <= 1 + 1e-7:
            hits.append(u * a[2] + v * b[2] + (1 - u - v) * c[2])
    return hits


def validate_board_assembly(path, contract):
    """Read actual GLB bytes; source identity, geometry, holes and selection nodes must agree."""
    document, binary = read_glb(path)
    expected_metadata = scene_metadata(contract)
    for digest_name in ("sourcePcbSha256", "sourceBoardStepSha256", "contractHash"):
        if not re.fullmatch(r"[a-f0-9]{64}", expected_metadata[digest_name]):
            raise ValueError("Assembly preview lacks a valid source hash")
    try:
        root = document["nodes"][0]
        scene = document["scenes"][0]
    except (KeyError, IndexError, TypeError) as error:
        raise ValueError("Missing board assembly root/scene") from error
    if (
        document.get("scene") != 0
        or scene.get("nodes") != [0]
        or root.get("name") != "BoardAssembly"
        or any(
            value.get("extras") != expected_metadata
            for value in (document["asset"], root, scene)
        )
    ):
        raise ValueError(
            "GLB scene provenance disagrees with the accepted board revision"
        )
    components = {c["reference"]: c for c in contract["components"]}
    expected = {"PCB", *components}
    nodes = document["nodes"][1:]
    if (
        len(nodes) > MAX_MESHES
        or len(nodes) != len(expected)
        or len(document.get("meshes", [])) != len(nodes)
        or {n.get("name") for n in nodes} != expected
        or root.get("children") != list(range(1, len(nodes) + 1))
    ):
        raise ValueError(
            "GLB has missing, duplicate or unrelated board/component nodes"
        )
    if any(key in root for key in ("matrix", "rotation", "scale", "translation")):
        raise ValueError("GLB root unexpectedly transforms the board coordinate origin")
    board = contract["board"]
    total_vertices = total_triangles = 0
    pcb_points, pcb_triangles = None, None
    for node in nodes:
        if any(key in node for key in ("matrix", "rotation", "scale", "children")):
            raise ValueError("GLB node uses an unreviewed transform")
        origin = node.get("translation", [])
        if len(origin) != 3 or not all(math.isfinite(v) and abs(v) < 1 for v in origin):
            raise ValueError("Invalid GLB node translation")
        try:
            primitives = document["meshes"][node["mesh"]]["primitives"]
        except (KeyError, IndexError, TypeError) as error:
            raise ValueError("GLB node references a missing native mesh") from error
        if not primitives or len(primitives) > 256:
            raise ValueError("GLB native mesh has an unbounded primitive count")
        points, triangles = [], []
        for primitive in primitives:
            if primitive.get("mode") != 4:
                raise ValueError("GLB native mesh is not a triangle primitive")
            material = primitive.get("material")
            if type(material) is not int or not 0 <= material < len(
                document.get("materials", [])
            ):
                raise ValueError("GLB native mesh has no reviewed material")
            positions = _accessor(
                document, binary, primitive["attributes"]["POSITION"], "VEC3", 5126
            )
            normals = _accessor(
                document, binary, primitive["attributes"]["NORMAL"], "VEC3", 5126
            )
            indices = [
                i[0]
                for i in _accessor(
                    document, binary, primitive["indices"], "SCALAR", 5125
                )
            ]
            if (
                len(positions) != len(normals)
                or len(indices) % 3
                or any(i >= len(positions) for i in indices)
            ):
                raise ValueError("GLB triangle/index/normal counts disagree")
            if any(abs(sum(v * v for v in normal) - 1) > 1e-4 for normal in normals):
                raise ValueError("GLB vertex normal is not unit length")
            total_vertices += len(positions)
            total_triangles += len(indices) // 3
            if total_vertices > MAX_VERTICES:
                raise ValueError("GLB vertex count exceeds its reviewed bound")
            offset = len(points)
            points.extend(
                _board(tuple(p[i] + origin[i] for i in range(3))) for p in positions
            )
            triangles.extend(
                tuple(offset + j for j in indices[i : i + 3])
                for i in range(0, len(indices), 3)
            )
        low, high = _bounds(points)
        if any(
            not -0.001 <= p[0] <= board["width_mm"] + 0.001
            or not -0.001 <= p[1] <= board["height_mm"] + 0.001
            or not -3.501
            <= p[2]
            <= board["thickness_mm"]
            + contract["parameters"]["component_height_mm"]
            + 0.001
            for p in points
        ):
            raise ValueError("GLB geometry escapes the accepted board/height bounds")
        extras = node.get("extras", {})
        if node["name"] == "PCB":
            expected_low, expected_high = (
                [0, 0, 0],
                [board["width_mm"], board["height_mm"], board["thickness_mm"]],
            )
            if extras.get("kind") != "pcb" or origin != [0, 0, 0]:
                raise ValueError("GLB board node is not the native PCB at its origin")
            pcb_points, pcb_triangles = points, triangles
            volume = _volume(points, triangles)
            native_volume = extras.get("nativeVolumeMm3", 0)
            if (
                not math.isfinite(native_volume)
                or native_volume <= 0
                or abs(volume / native_volume - 1) > 0.01
            ):
                raise ValueError("GLB native PCB volume disagrees with the CAD source")
        else:
            component = components[node["name"]]
            if (
                extras.get("reference") != node["name"]
                or extras.get("kind")
                != (
                    "package-model"
                    if component.get("package_model")
                    else "component-envelope"
                )
                or extras.get("footprint") != component["footprint"]
                or extras.get("mpn") != component["mpn"]
                or extras.get("heightMm") != component["preview_height_mm"]
                or extras.get("heightSource") != component["preview_height_source"]
                or extras.get("rotationDeg") != component["rotation_deg"]
                or extras.get("positionMm") != component["position_mm"]
                or extras.get("clearanceEnvelopeHeightMm") != component["height_mm"]
            ):
                raise ValueError(
                    "GLB component envelope metadata disagrees with the controlled part"
                )
            if any(
                abs(a - b) > 1e-5
                for a, b in zip(_board(origin), component["position_mm"])
            ):
                raise ValueError(
                    "GLB component node origin disagrees with its footprint placement"
                )
            x0, y0, x1, y1 = component["bounds_mm"]
            expected_low, expected_high = (
                [x0, y0, board["thickness_mm"]],
                [x1, y1, board["thickness_mm"] + component["preview_height_mm"]],
            )
        package = components.get(node["name"], {}).get("package_model")
        if package:
            if (
                extras.get("sourceModelPath") != package["path"]
                or extras.get("sourceModelSha256") != package["sha256"]
                or extras.get("sourceModelScope") != "generic-kicad-package"
            ):
                raise ValueError("GLB package source differs from its pinned model")
            if any(a < b - 0.02 for a, b in zip(low[:2], expected_low[:2])) or any(
                a > b + 0.02
                for a, b in zip(
                    high,
                    [
                        expected_high[0],
                        expected_high[1],
                        board["thickness_mm"] + components[node["name"]]["height_mm"],
                    ],
                )
            ):
                raise ValueError(
                    "GLB package model escapes its controlled courtyard/height envelope"
                )
            if low[2] < -3.501:
                raise ValueError(
                    "GLB package pins escape the declared bottom-tail envelope"
                )
        elif any(
            abs(a - b) > 0.001 for a, b in zip(low + high, expected_low + expected_high)
        ):
            raise ValueError(
                "GLB mesh extents disagree with its accepted board/courtyard envelope"
            )
    for hole in board["mounting_holes"]:
        x, y, radius = hole["x_mm"], hole["y_mm"], hole["diameter_mm"] / 2
        if _vertical_hits(pcb_points, pcb_triangles, x, y):
            raise ValueError("GLB native board mounting hole was capped")
        for dx, dy in ((1, 0), (0, 1), (-1, 0), (0, -1)):
            hits = _vertical_hits(
                pcb_points,
                pcb_triangles,
                x + dx * (radius + 0.2),
                y + dy * (radius + 0.2),
            )
            if not any(abs(v) < 0.001 for v in hits) or not any(
                abs(v - board["thickness_mm"]) < 0.001 for v in hits
            ):
                raise ValueError(
                    "GLB PCB material surrounding a mounting hole is missing"
                )
    return {
        "status": "passed",
        "model_kind": "board-assembly",
        "design_revision": contract["design_revision"],
        "source_pcb_sha256": contract["source_pcb_sha256"],
        "source_board_step_sha256": contract["source_board_step_sha256"],
        "scope": SCOPE,
        "units": "metres",
        "up_axis": "+Y",
        "board_to_gltf": "[x,z,-y] / 1000",
        "mesh_count": len(nodes),
        "component_count": len(components),
        "package_model_count": expected_metadata["packageModelCount"],
        "envelope_count": expected_metadata["envelopeCount"],
        "vertices": total_vertices,
        "triangles": total_triangles,
        "mounting_holes_open": len(board["mounting_holes"]),
        "native_board_volume_mm3": _volume(pcb_points, pcb_triangles),
        "self_contained": True,
    }
