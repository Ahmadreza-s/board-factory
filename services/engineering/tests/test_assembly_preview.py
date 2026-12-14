"""Binary failure injection and geometry checks; actual CAD evidence is separate."""

import copy
import json
import math
import struct
import sys

import pytest
from board_engineering.config import ROOT
from board_engineering.pilot_mechanics import package_models

sys.path.insert(0, str(ROOT / "scripts/engineering"))
from assembly_preview import read_glb, validate_board_assembly, write_board_assembly


def cube(low, high):
    x0, y0, z0 = low
    x1, y1, z1 = high
    points = [
        [x0, y0, z0],
        [x1, y0, z0],
        [x1, y1, z0],
        [x0, y1, z0],
        [x0, y0, z1],
        [x1, y0, z1],
        [x1, y1, z1],
        [x0, y1, z1],
    ]
    triangles = [
        [0, 2, 1],
        [0, 3, 2],
        [4, 5, 6],
        [4, 6, 7],
        [0, 1, 5],
        [0, 5, 4],
        [1, 2, 6],
        [1, 6, 5],
        [2, 3, 7],
        [2, 7, 6],
        [3, 0, 4],
        [3, 4, 7],
    ]
    return points, triangles


def drilled_plate():
    # An independently constructed rectangular plate with one polygonal bore.
    cx, cy, radius, top = 10.0, 5.0, 1.35, 1.6
    angles = sorted(
        {
            *(i * math.tau / 32 for i in range(32)),
            *(
                math.atan2(y - cy, x - cx) % math.tau
                for x, y in ((0, 0), (20, 0), (20, 10), (0, 10))
            ),
        }
    )
    outer, inner = [], []
    for angle in angles:
        dx, dy = math.cos(angle), math.sin(angle)
        distance = min(
            10 / abs(dx) if abs(dx) > 1e-12 else math.inf,
            5 / abs(dy) if abs(dy) > 1e-12 else math.inf,
        )
        outer.append([cx + dx * distance, cy + dy * distance])
        inner.append([cx + dx * radius, cy + dy * radius])
    n = len(angles)
    points = [[x, y, z] for z in (0.0, top) for ring in (outer, inner) for x, y in ring]
    triangles = []
    for i in range(n):
        j = (i + 1) % n
        triangles += [
            [3 * n + i, 2 * n + i, 2 * n + j],
            [3 * n + i, 2 * n + j, 3 * n + j],
            [n + i, j, i],
            [n + i, n + j, j],
            [i, j, 2 * n + j],
            [i, 2 * n + j, 2 * n + i],
            [n + i, 3 * n + i, 3 * n + j],
            [n + i, 3 * n + j, n + j],
        ]
    hole_area = (
        abs(
            sum(a[0] * b[1] - a[1] * b[0] for a, b in zip(inner, inner[1:] + inner[:1]))
        )
        / 2
    )
    return points, triangles, (200 - hole_area) * top


def fixture():
    component = {
        "reference": "R1",
        "footprint": "BoardFactory:R_0805_2012Metric",
        "mpn": "TEST-RES",
        "value": "1000",
        "rotation_deg": 0.0,
        "position_mm": [4.0, 3.5, 1.6],
        "bounds_mm": [3.0, 3.0, 5.0, 4.0],
        "height_mm": 10.0,
        "preview_height_mm": 0.6,
        "preview_height_source": "Synthetic declared test envelope",
        "package_model": None,
    }
    contract = {
        "design_revision": "glb-test-v1",
        "source_pcb_sha256": "a" * 64,
        "source_board_step_sha256": "b" * 64,
        "contract_hash": "c" * 64,
        "board": {
            "width_mm": 20.0,
            "height_mm": 10.0,
            "thickness_mm": 1.6,
            "mounting_holes": [
                {"reference": "H1", "x_mm": 10.0, "y_mm": 5.0, "diameter_mm": 2.7}
            ],
        },
        "parameters": {"component_height_mm": 10.0},
        "components": [component],
    }
    board_points, board_triangles, board_volume = drilled_plate()
    part_points, part_triangles = cube([3, 3, 1.6], [5, 4, 2.2])
    extras = {
        "reference": "R1",
        "kind": "component-envelope",
        "footprint": component["footprint"],
        "mpn": component["mpn"],
        "heightMm": 0.6,
        "heightSource": component["preview_height_source"],
        "rotationDeg": 0.0,
        "positionMm": component["position_mm"],
        "clearanceEnvelopeHeightMm": 10.0,
    }
    meshes = [
        {
            "name": "PCB",
            "originMm": [0, 0, 0],
            "pointsMm": board_points,
            "triangles": board_triangles,
            "material": "board",
            "extras": {"kind": "pcb", "nativeVolumeMm3": board_volume},
        },
        {
            "name": "R1",
            "originMm": component["position_mm"],
            "pointsMm": part_points,
            "triangles": part_triangles,
            "material": "passive",
            "extras": extras,
        },
    ]
    return contract, meshes


def rewrite(path, document, binary):
    payload = json.dumps(document, separators=(",", ":"), allow_nan=False).encode()
    payload += b" " * (-len(payload) % 4)
    binary += b"\0" * (-len(binary) % 4)
    length = 12 + 8 + len(payload) + 8 + len(binary)
    path.write_bytes(
        struct.pack("<III", 0x46546C67, 2, length)
        + struct.pack("<II", len(payload), 0x4E4F534A)
        + payload
        + struct.pack("<II", len(binary), 0x004E4942)
        + binary
    )


def test_glb_roundtrip_has_correct_coordinates_per_ref_nodes_and_an_open_bore(tmp_path):
    contract, meshes = fixture()
    path = tmp_path / "board.glb"
    result = write_board_assembly(path, contract, meshes)
    assert result["status"] == "passed" and result["mounting_holes_open"] == 1
    assert result["mesh_count"] == 2 and result["component_count"] == 1
    assert result["package_model_count"] == 0 and result["envelope_count"] == 1
    document, _ = read_glb(path)
    assert document["nodes"][2]["translation"] == [0.004, 0.0016, -0.0035]
    assert document["asset"]["extras"]["sourcePcbSha256"] == "a" * 64
    assert document["nodes"][2]["extras"]["reference"] == "R1"
    other = tmp_path / "again.glb"
    write_board_assembly(other, contract, meshes)
    assert path.read_bytes() == other.read_bytes()


@pytest.mark.parametrize(
    "mutation",
    ["source", "node", "uri", "accessor", "index", "nan", "normal", "truncated"],
)
def test_glb_corruption_cannot_be_a_valid_assembly(tmp_path, mutation):
    contract, meshes = fixture()
    path = tmp_path / "board.glb"
    write_board_assembly(path, contract, meshes)
    document, raw = read_glb(path)
    binary = bytearray(raw)
    if mutation == "source":
        document["asset"]["extras"]["designRevision"] = "unrelated-board"
    elif mutation == "node":
        document["nodes"][2]["name"] = "unrelated-tray"
    elif mutation == "uri":
        document["buffers"][0]["uri"] = "https://untrusted.invalid/data.bin"
    elif mutation == "accessor":
        document["accessors"][0]["count"] = 1_000_001
    elif mutation == "index":
        view = document["bufferViews"][document["accessors"][2]["bufferView"]]
        struct.pack_into("<I", binary, view["byteOffset"], 999999)
    elif mutation == "nan":
        view = document["bufferViews"][document["accessors"][0]["bufferView"]]
        struct.pack_into("<f", binary, view["byteOffset"], float("nan"))
    elif mutation == "normal":
        view = document["bufferViews"][document["accessors"][1]["bufferView"]]
        struct.pack_into("<3f", binary, view["byteOffset"], 0, 0, 0)
    else:
        path.write_bytes(path.read_bytes()[:-1])
        with pytest.raises(ValueError):
            validate_board_assembly(path, contract)
        return
    rewrite(path, document, binary)
    with pytest.raises(ValueError):
        validate_board_assembly(path, contract)


def test_uncut_plate_cannot_substitute_for_a_native_board_with_mounting_holes(tmp_path):
    contract, meshes = fixture()
    meshes[0]["pointsMm"], meshes[0]["triangles"] = cube([0, 0, 0], [20, 10, 1.6])
    meshes[0]["extras"]["nativeVolumeMm3"] = 320.0
    with pytest.raises(ValueError, match="capped"):
        write_board_assembly(tmp_path / "fake-board.glb", contract, meshes)


def test_pinned_package_metadata_and_multiple_material_primitives_are_preserved(
    tmp_path,
):
    contract, meshes = fixture()
    model = {"path": "engineering/library/v1/models3d/test.step", "sha256": "d" * 64}
    contract["components"][0]["package_model"] = model
    part = meshes[1]
    part["extras"].update(
        kind="package-model",
        sourceModelPath=model["path"],
        sourceModelSha256=model["sha256"],
        sourceModelScope="generic-kicad-package",
    )
    original = copy.deepcopy(part)
    part["primitives"] = [
        {**original, "triangles": original["triangles"][:6], "closed": False},
        {
            **original,
            "triangles": original["triangles"][6:],
            "material": "metal",
            "closed": False,
        },
    ]
    path = tmp_path / "package.glb"
    result = write_board_assembly(path, contract, meshes)
    assert result["package_model_count"] == 1 and result["envelope_count"] == 0
    document, binary = read_glb(path)
    assert len(document["meshes"][1]["primitives"]) == 2
    document["nodes"][2]["extras"]["sourceModelSha256"] = "e" * 64
    rewrite(path, document, binary)
    with pytest.raises(ValueError, match="pinned model"):
        validate_board_assembly(path, contract)


def test_all_pinned_native_package_files_match_manifest_and_bad_bytes_fail(tmp_path):
    assert len(package_models(ROOT)) == 9
    library = tmp_path / "engineering/library/v1"
    (library / "models3d").mkdir(parents=True)
    source = json.loads(
        (ROOT / "engineering/library/v1/package-models.json").read_text()
    )
    key = "SOT-23"
    source["models"] = {key: source["models"][key]}
    (library / "package-models.json").write_text(json.dumps(source))
    (library / source["models"][key]["file"]).write_bytes(b"modified native geometry")
    with pytest.raises(ValueError, match="integrity failure"):
        package_models(tmp_path)
