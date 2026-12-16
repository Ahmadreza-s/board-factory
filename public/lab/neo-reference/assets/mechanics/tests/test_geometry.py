"""Negative cases for the independent mechanical/isolation geometry screen."""

import copy
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[5]
SPEC = importlib.util.spec_from_file_location(
    "neo_mechanics", ROOT / "scripts/lab/neo-reference-mechanics.py"
)
MECHANICS = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MECHANICS)


class MechanicalPolicyTests(unittest.TestCase):
    def setUp(self):
        strip = [[22.5, 0], [29.5, 0], [29.5, 85], [22.5, 85]]
        self.design = {
            "keepouts": [
                {
                    "id": "iso-link-barrier",
                    "polygon_mm": strip,
                    "allowed_package_bridge": "U203",
                }
            ]
        }
        self.readback = {
            "board_dimensions_mm": [120, 85, 1.6],
            "components": [
                {
                    "reference": "U203",
                    "bounds_mm": [20, 30, 32, 42],
                    "pads": [
                        {"number": "1", "copper_bounds_mm": [20.325, 40, 22.375, 40.6]},
                        {"number": "9", "copper_bounds_mm": [29.625, 31, 31.675, 31.6]},
                    ],
                },
                {"reference": "R1", "bounds_mm": [50, 50, 52, 51], "pads": []},
            ],
            "mounting_holes": [
                {"reference": "H1", "x_mm": 4, "y_mm": 4, "diameter_mm": 3.2}
            ],
            "copper_layers": ["F.Cu", "In1.Cu", "In2.Cu", "B.Cu"],
            "keepouts": [
                {
                    "polygon_mm": strip,
                    "layers": ["*.Cu"],
                    "rules": {
                        r: "not_allowed"
                        for r in ("tracks", "vias", "pads", "copperpour")
                    },
                }
            ],
            "tracks": [],
            "vias": [],
            "filled_polygons": [],
        }

    def check_geometry(self):
        return MECHANICS.placement_checks(self.readback, "hv-control", self.design)

    def test_native_geometry_policy_pass_does_not_qualify_insulation(self):
        result = self.check_geometry()
        self.assertEqual(result["status"], "geometry_checked")
        self.assertFalse(result["isolation"]["safety_qualified"])
        self.assertEqual(result["isolation"]["declared_width_mm"], 7)

    def test_pad_edges_detect_the_real_eight_mm_policy_failure(self):
        strip = [[22, 0], [30, 0], [30, 85], [22, 85]]
        self.design["keepouts"][0]["polygon_mm"] = strip
        self.readback["keepouts"][0]["polygon_mm"] = strip
        result = self.check_geometry()
        self.assertEqual(result["status"], "requires_review")
        self.assertEqual(result["isolation"]["pad_intrusions"], ["U203.1", "U203.9"])

    def test_wide_track_stroke_intrudes_when_its_centre_is_outside(self):
        self.readback["tracks"] = [
            {"start_mm": [22.4, 10], "end_mm": [22.4, 20], "width_mm": 0.4}
        ]
        self.assertEqual(self.check_geometry()["isolation"]["track_intrusions"], [0])

    def test_via_radius_intrudes_when_its_centre_is_outside(self):
        self.readback["vias"] = [{"point_mm": [22.4, 10], "diameter_mm": 0.6}]
        self.assertEqual(self.check_geometry()["isolation"]["via_intrusions"], [0])

    def test_copper_fill_overlap_is_measured(self):
        self.readback["filled_polygons"] = [
            {"points_mm": [[20, 10], [25, 10], [25, 20], [20, 20]]}
        ]
        self.assertAlmostEqual(
            self.check_geometry()["isolation"]["filled_copper_in_strip_mm2"], 25
        )

    def test_rule_area_missing_pad_prohibition_is_not_sufficient(self):
        self.readback["keepouts"][0]["rules"]["pads"] = "allowed"
        self.assertEqual(self.check_geometry()["status"], "requires_review")

    def test_unintended_package_bridge_requires_review(self):
        other = copy.deepcopy(self.readback["components"][1])
        other.update(reference="J3", bounds_mm=[23, 60, 29, 65])
        self.readback["components"].append(other)
        self.assertEqual(
            self.check_geometry()["isolation"]["unexpected_package_bridges"], ["J3"]
        )

    def test_mount_bore_collision_is_retained(self):
        self.readback["mounting_holes"][0].update(x_mm=51, y_mm=50.5)
        result = self.check_geometry()
        self.assertEqual(result["status"], "requires_review")
        self.assertLess(
            result["mounting_clearances"][0]["courtyard_from_bore_edge_mm"], 0
        )

    def test_missing_declared_policy_is_not_inferred_from_render(self):
        with self.assertRaisesRegex(ValueError, "must be explicit"):
            MECHANICS.placement_checks(self.readback, "hv-control", {})


class BenchCandidateTests(unittest.TestCase):
    def candidate(self, oversized=False):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        project = Path(temporary.name)
        entries = []
        for board, w, h in (
            ("lv-control", 120, 85),
            ("hv-control", 120, 85),
            ("mppt-boost", 200 if oversized else 120, 100),
            ("isolated-psfb", 225, 150),
            ("grid-inverter", 200, 145),
        ):
            folder = project / "mechanics" / board
            folder.mkdir(parents=True)
            (folder / "verification.json").write_text(
                json.dumps({"assembly_bounds_mm": [[0, 0, -1.4], [w, h, 30]]})
            )
            (folder / "native-readback.json").write_text(
                json.dumps({"components": [], "mounting_holes": []})
            )
            entries.append(
                {
                    "id": board,
                    "dimensions_mm": [w, h, 1.6],
                    "source_revision": "test-native-revision",
                    "source_pcb_sha256": "a" * 64,
                    "verification_path": f"mechanics/{board}/verification.json",
                    "status": "geometry_checked",
                }
            )
        MECHANICS.bench_layout(project, entries)
        return json.loads((project / "mechanics/bench-layout.json").read_text())

    def test_eight_actual_outline_instances_and_corridors_are_counted(self):
        candidate = self.candidate()
        self.assertEqual(candidate["status"], "planar_geometry_checked")
        self.assertEqual(candidate["physical_board_instances"], 8)
        self.assertEqual(candidate["mppt_channels"], [1, 2, 3, 4])
        self.assertEqual(candidate["minimum_planar_edge_clearance_mm"], 10)
        self.assertEqual(candidate["minimum_interboard_xy_envelope_gap_mm"], 20)
        self.assertFalse(candidate["complete_system_fit_verified"])
        self.assertFalse(candidate["engineering_approved"])

    def test_changed_actual_outline_does_not_keep_a_false_fit(self):
        candidate = self.candidate(oversized=True)
        self.assertEqual(candidate["status"], "requires_review")
        self.assertEqual(candidate["minimum_interboard_xy_envelope_gap_mm"], 0)


class LosslessNativeEncodingTests(unittest.TestCase):
    def fixture(self, with_component=False):
        points = [
            [0, 0, 0],
            [10, 0, 0],
            [10, 5, 0],
            [0, 5, 0],
            [0, 0, 1.6],
            [10, 0, 1.6],
            [10, 5, 1.6],
            [0, 5, 1.6],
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
        contract = {
            "board_id": "synthetic-indexing-unit",
            "design_revision": "unit",
            "source_pcb_sha256": "a" * 64,
            "source_board_step_sha256": "b" * 64,
            "contract_hash": "c" * 64,
            "board_dimensions_mm": [10, 5, 1.6],
            "components": [],
            "mounting_holes": [],
        }
        mesh = {
            "name": "PCB",
            "originMm": [0, 0, 0],
            "pointsMm": points,
            "triangles": triangles,
            "material": "board",
            "extras": {},
        }
        meshes = [mesh]
        if with_component:
            contract["components"].append(
                {
                    "reference": "R1",
                    "kind": "component-envelope",
                    "origin_mm": [0, 0, 0],
                    "actual_bounds_mm": [[0, 0, 0], [10, 5, 1.6]],
                }
            )
            meshes.append(
                {
                    **copy.deepcopy(mesh),
                    "name": "R1",
                    "extras": {"reference": "R1", "kind": "component-envelope"},
                }
            )
        return contract, meshes

    def expanded_gpu_triangles(self, path):
        codec = MECHANICS.helper()
        document, binary = codec.read_glb(path)
        result = []
        for mesh in document["meshes"]:
            for primitive in mesh["primitives"]:
                attributes = primitive["attributes"]
                positions = codec._accessor(
                    document, binary, attributes["POSITION"], "VEC3", 5126
                )
                normals = codec._accessor(
                    document, binary, attributes["NORMAL"], "VEC3", 5126
                )
                indices = codec._accessor(
                    document, binary, primitive["indices"], "SCALAR", 5125
                )
                result.append([(positions[i[0]], normals[i[0]]) for i in indices])
        return result

    def test_exact_native_float32_faces_and_flat_normals_survive_indexing(self):
        contract, meshes = self.fixture()
        with tempfile.TemporaryDirectory() as directory:
            codec = MECHANICS.helper()
            codec.scene_metadata = MECHANICS.neo_metadata
            codec.validate_board_assembly = MECHANICS.validate_neo_glb
            original, compact = (
                Path(directory) / "original.glb",
                Path(directory) / "compact.glb",
            )
            old = codec.write_board_assembly(original, contract, meshes)
            new = MECHANICS.write_compact_native_assembly(
                compact, contract, meshes, codec
            )
            self.assertEqual(
                self.expanded_gpu_triangles(original),
                self.expanded_gpu_triangles(compact),
            )
            self.assertEqual(old["triangles"], new["triangles"])
            self.assertEqual(new["triangles"], 12)
            self.assertLess(new["vertices"], old["vertices"])
            self.assertLess(compact.stat().st_size, original.stat().st_size)

    def test_identical_buffers_share_bytes_but_keep_distinct_reference_nodes(self):
        contract, meshes = self.fixture(with_component=True)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "compact.glb"
            codec = MECHANICS.helper()
            result = MECHANICS.write_compact_native_assembly(
                path, contract, meshes, codec
            )
            document, _ = codec.read_glb(path)
            self.assertEqual(result["component_count"], 1)
            self.assertEqual([n["name"] for n in document["nodes"][1:]], ["PCB", "R1"])
            self.assertEqual(len(document["bufferViews"]), 3)
            self.assertEqual(
                self.expanded_gpu_triangles(path)[0],
                self.expanded_gpu_triangles(path)[1],
            )

    def test_original_byte_and_vertex_envelopes_remain_enforced(self):
        contract, meshes = self.fixture()
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "compact.glb"
            codec = MECHANICS.helper()
            with (
                mock.patch.object(codec, "MAX_GLB_BYTES", 128),
                self.assertRaisesRegex(ValueError, "byte budget"),
            ):
                MECHANICS.write_compact_native_assembly(path, contract, meshes, codec)
            self.assertFalse(path.exists())
            with (
                mock.patch.object(codec, "MAX_VERTICES", 12),
                self.assertRaisesRegex(ValueError, "Unbounded native"),
            ):
                MECHANICS.write_compact_native_assembly(path, contract, meshes, codec)


if __name__ == "__main__":
    unittest.main()
