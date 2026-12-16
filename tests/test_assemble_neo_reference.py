"""Synthetic packaging fixtures only; no native or hardware validation claims."""

import base64
import copy
import gzip
import importlib.util
import io
import json
import shutil
import struct
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location(
    "assemble_neo_reference", ROOT / "scripts/lab/assemble-neo-reference.py"
)
release = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(release)
PDF_SHA = "a" * 64


def write(source, path, payload):
    target = source / path
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(
        payload if isinstance(payload, bytes) else release.canonical_bytes(payload)
    )
    return {
        "path": release.LOGICAL_SOURCE + "/" + path,
        "bytes": target.stat().st_size,
        "sha256": release.sha256(target.read_bytes()),
    }


def project_fixture(source):
    specification = {
        "schema_version": 1,
        "family_id": "neo-independent-2500",
        "design_revision": "native-unit-v1",
        "title": "Synthetic independent reference fixture",
        "source_basis": {"pdf_sha256": PDF_SHA},
    }
    spec = write(source, "specification.json", specification)
    write(
        source,
        "architecture.md",
        b"# Synthetic packaging architecture\nNo hardware observation.\n",
    )
    write(
        source,
        "component-evidence.json",
        {"schema_version": 1, "parts": [{"mpn": "UNIT-MCU", "status": "candidate"}]},
    )
    write(
        source,
        "requirements.json",
        {
            "requirements": [
                {
                    "id": "REQ-1",
                    "label": "Fixture identity",
                    "status": "specified",
                    "detail": "Synthetic reference only.",
                    "basis": "Unit fixture",
                }
            ],
            "agent_plan": [
                {
                    "role": "requirements",
                    "label": "Review fixture scope",
                    "status": "planned",
                    "observations": ["No production qualification."],
                }
            ],
            "gates": [
                {
                    "id": "physical",
                    "status": "pending",
                    "detail": "No physical observations exist.",
                }
            ],
        },
    )
    pcb = write(
        source,
        "cad/unit/unit.kicad_pcb",
        b"Synthetic editable CAD protocol fixture, not a native tool result.\n",
    )
    write(source, "cad/unit/unit.kicad_sch", b"Synthetic schematic protocol fixture.\n")
    write(source, "cad/unit/unit.kicad_pro", b'{"synthetic_fixture":true}\n')
    write(
        source,
        "cad/unit/lib/stock-1,5.step",
        b"Synthetic stock-name protocol fixture.\n",
    )
    svg = write(
        source,
        "cad/unit/preview/schematic.svg",
        b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><text x="5" y="20">Synthetic unit fixture</text></svg>',
    )
    parts = [
        {
            "reference": "U1",
            "value": "Unit MCU",
            "manufacturer_part_number": "UNIT-MCU",
            "selection_status": "selected-datasheet",
            "category": "ics",
            "basis": "Synthetic selected component",
        },
        {
            "reference": "R1",
            "value": "10k",
            "manufacturer_part_number": None,
            "selection_status": "value-footprint-only",
            "category": "resistors",
            "basis": "Procurement unresolved",
        },
        {
            "reference": "T1",
            "value": "Custom transformer",
            "manufacturer_part_number": None,
            "selection_status": "custom-unqualified",
            "category": "magnetics",
            "basis": "Winding qualification unresolved",
        },
        {
            "reference": "H1",
            "value": "MountingHole",
            "footprint": "MountingHole:Fixture",
            "category": "mechanical",
            "manufacturer_part_number": None,
        },
    ]
    write(source, "cad/unit/parts.json", {"parts": parts, "quantity": 4})
    write(
        source,
        "cad/unit/verification.json",
        {
            "status": "partial",
            "counts": {
                "erc_errors": 0,
                "erc_warnings": 1,
                "drc_errors": 2,
                "drc_warnings": 1,
                "unconnected_items": 1,
                "schematic_parity_issues": 0,
            },
            "connectivity": {
                "schematic_matches_intent": True,
                "pcb_matches_intent": True,
                "intended_node_count": 6,
                "schematic_node_count": 6,
                "pcb_node_count": 6,
            },
        },
    )
    write(
        source,
        "cad/unit/manufacturing/gerbers/unit-F_Cu.gtl",
        b"Synthetic blocked manufacturing bytes.\n",
    )
    write(source, "cad/unit/reports/empty.log", b"")
    write(
        source,
        "cad/manifest.json",
        {
            "schema_version": 1,
            "design_revision": "native-unit-v1",
            "source_spec_sha256": spec["sha256"],
            "input_sha256": {spec["path"]: spec["sha256"]},
            "boards": [
                {
                    "id": "unit",
                    "label": "Fixture board",
                    "purpose": "Test source-bound packaging",
                    "status": "partial-native-draft",
                    "basis": "Synthetic fixture, not hardware evidence",
                    "quantity": 4,
                    "dimensions_mm": [60, 40, 1.6],
                    "component_count": 3,
                    "artifacts": [
                        {
                            **svg,
                            "preview_kind": "schematic",
                            "board_id": "unit",
                            "media_type": "image/svg+xml",
                        }
                    ],
                    "parts_path": "cad/unit/parts.json",
                    "design_path": "cad/unit/unit.kicad_pro",
                    "verification_path": "cad/unit/verification.json",
                }
            ],
        },
    )
    deck = write(
        source,
        "simulation/cases/unit/circuit.cir",
        b"Synthetic test deck; not an executed physics result.\n",
    )
    plot = write(
        source,
        "simulation/cases/unit/waveform.svg",
        b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 5H10"/></svg>',
    )
    write(source, "simulation/cases/unit/waveform.csv", b"time_s,value\n0,0\n1,1\n")
    write(
        source,
        "simulation/evidence.json",
        {
            "schema_version": 1,
            "status": "passed",
            "scope": "Synthetic ideal-model packaging fixture; no physical validation",
            "source": {"spec_path": spec["path"], "spec_sha256": spec["sha256"]},
            "cases": [
                {
                    "id": "fixture-case",
                    "status": "passed",
                    "metrics": {"sample_count": 2},
                    "files": {"plot": plot["path"]},
                }
            ],
            "files": [deck, plot],
        },
    )
    code = write(
        source,
        "firmware/src/control.c",
        b"/* Synthetic packaging fixture. No target execution. */\n",
    )
    binary = write(
        source, "firmware/build/lv.bin", b"Synthetic build-output protocol bytes"
    )
    write(
        source,
        "firmware/build/firmware-build.json",
        {
            "status": "passed",
            "inputs_sha256": {code["path"]: code["sha256"]},
            "artifacts": [{**binary, "path": "lv.bin"}],
            "domains": {
                "lv": {
                    "status": "compiled_default_off",
                    "vector_stack": "0x20010000",
                    "vector_reset": "0x08000101",
                    "register_tests": {
                        "status": "passed",
                        "hardware_peripheral_emulation": False,
                    },
                }
            },
            "host_tests": {
                "status": "passed",
                "fault_injections": 2,
                "physical_hil": False,
            },
        },
    )
    native = source / "mechanics/unit/assembly.FCStd"
    native.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(native, "w") as archive:
        archive.writestr("Document.xml", "Synthetic native-container fixture")
    glb_json = release.canonical_bytes(
        {
            "asset": {"version": "2.0", "extras": {"designRevision": "native-unit-v1"}},
            "scene": 0,
            "scenes": [{"nodes": []}],
        }
    )
    glb_json += b" " * ((-len(glb_json)) % 4)
    glb = write(
        source,
        "mechanics/unit/board-assembly.glb",
        struct.pack("<III", 0x46546C67, 2, 20 + len(glb_json))
        + struct.pack("<II", len(glb_json), 0x4E4F534A)
        + glb_json,
    )
    step = write(
        source,
        "mechanics/unit/board.step",
        b"ISO-10303-21; /* synthetic protocol fixture */ END-ISO-10303-21;\n",
    )
    write(
        source,
        "mechanics/unit/modeled-boq.csv",
        b"item,quantity,basis\nBoard fixture,1,Synthetic protocol fixture\n",
    )
    write(
        source, "mechanics/reproduce.py", b"# Synthetic reproduction-source fixture\n"
    )
    layout = write(
        source,
        "mechanics/bench-layout.svg",
        b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 420"><rect x="10" y="10" width="60" height="40"/></svg>',
    )
    write(
        source,
        "mechanics/index.json",
        {
            "schema_version": 1,
            "scope": "Synthetic PCB-derived fixture geometry; no physical fit proof",
            "artifacts": [{**layout, "preview_kind": "layout", "public": True}],
            "boards": [
                {
                    "id": "unit",
                    "board_id": "unit",
                    "source_revision": "native-unit-v1",
                    "source_pcb_path": pcb["path"],
                    "source_pcb_sha256": pcb["sha256"],
                    "status": "partial",
                    "artifacts": [
                        {**glb, "preview_kind": "assembly", "public": True},
                        {**step, "preview_kind": "step", "public": True},
                        {
                            "path": "mechanics/unit/assembly.FCStd",
                            "bytes": native.stat().st_size,
                            "sha256": release.sha256(native.read_bytes()),
                            "public": False,
                            "private_reason": "Native FreeCAD ZIP container retained privately",
                        },
                    ],
                }
            ],
        },
    )
    sil_plot = write(
        source,
        "control-sil/pv-control.svg",
        b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 5L10 4"/></svg>',
    )
    write(
        source,
        "control-sil/report.json",
        {
            "status": "passed",
            "scope": "Synthetic C/PV supervisory fixture, not grid control qualification",
            "inputs": [code],
            "artifacts": [sil_plot],
            "tracking_windows": [{"mean_tracking_ratio_by_channel": [0.99, 0.98]}],
            "not_verified": ["grid_PLL", "physical_hardware"],
        },
    )
    grid_plot = write(
        source,
        "grid-sil/unit.svg",
        b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 5L10 6"/></svg>',
    )
    write(
        source,
        "grid-sil/report.json",
        {
            "status": "passed",
            "scope": "Synthetic averaged RK4 LCL fixture; no target ISR/PWM or hardware qualification",
            "inputs": [code],
            "artifacts": [grid_plot],
            "cases": [{"id": "unit-grid", "metrics": {"mean_grid_power_w": 1200.0}}],
        },
    )
    lv_plot = write(
        source,
        "lv-sil/unit.svg",
        b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 5L10 3"/></svg>',
    )
    write(source, "lv-sil/diagnostic-steady/diagnostic.txt", b"Nonfinal fixture.\n")
    write(
        source,
        "lv-sil/report.json",
        {
            "schema_version": 1,
            "kind": "actual_c_lv_multistage_software_in_loop",
            "status": "passed",
            "scope": "Synthetic averaged multistage LV fixture with RC/frame delay; no cold-start or hardware qualification",
            "inputs": [code],
            "artifacts": [lv_plot],
            "cases": [{"id": "unit-lv", "metrics": {"mean_lv_voltage_v": 48.0}}],
        },
    )
    write(
        source,
        "acceptance.json",
        {
            "schema_version": 1,
            "kind": "independent_inverter_acceptance",
            "status": "partial",
            "qualifications": {
                "engineering_approved": False,
                "manufacturing_ready": False,
                "production_inverter_complete": False,
                "physical_validation": "not_performed",
            },
            "input_bindings": [spec, code],
            "gates": [
                {
                    "id": "N2",
                    "label": "Native CAD fixture checks",
                    "status": "partial",
                    "detail": "Recorded fixture DRC has unresolved findings",
                    "evidence": ["cad/unit/verification.json"],
                },
                {
                    "id": "N7",
                    "label": "Physical qualification",
                    "status": "pending",
                    "detail": "No hardware observations exist",
                    "evidence": [],
                },
            ],
        },
    )
    write(
        source,
        "simulation/unit/audit-waveform.tsv.gz",
        gzip.compress(b"time\tfixture_voltage\n0\t0\n1\t1\n", mtime=0),
    )


def controller_cam_fixture(source):
    board_id = "lv-control"
    prefix = f"cad/{board_id}"
    pcb = write(source, f"{prefix}/{board_id}.kicad_pcb", b"Synthetic controller PCB\n")
    sch = write(source, f"{prefix}/{board_id}.kicad_sch", b"Synthetic controller SCH\n")
    design = write(source, f"{prefix}/design.json", {"board_id": board_id})
    parts = write(source, f"{prefix}/parts.json", {"parts": [], "quantity": 1})
    counts = dict.fromkeys(
        [
            "erc_errors",
            "erc_warnings",
            "drc_errors",
            "drc_warnings",
            "unconnected_items",
            "schematic_parity_issues",
        ],
        0,
    )
    verification = write(
        source,
        f"{prefix}/verification.json",
        {
            "board_id": board_id,
            "design_revision": "native-unit-v1",
            "native_checks_passed": True,
            "factory_approved": False,
            "grid_approved": False,
            "physical_testing": "not-performed",
            "source_pcb_sha256": pcb["sha256"],
            "source_schematic_sha256": sch["sha256"],
            "counts": counts,
            "connectivity": {
                "schematic_matches_intent": True,
                "pcb_matches_intent": True,
                "mismatches": [],
            },
        },
    )
    exports = []
    for kind, action in (("gerber", "gerbers"), ("drill", "drill")):
        command = ["/synthetic/kicad-cli", "pcb", "export", action, "/" + pcb["path"]]
        record = write(
            source,
            f"{prefix}/cam/{kind}.command.json",
            {"command": command, "exit_code": 0},
        )
        log = write(
            source,
            f"{prefix}/cam/{kind}.log",
            b"Synthetic native-export protocol log.\n",
        )
        exports.append(
            {
                "kind": kind,
                "command": command,
                "command_record_path": record["path"],
                "command_record_sha256": record["sha256"],
                "log_path": log["path"],
                "log_sha256": log["sha256"],
            }
        )
    files = [
        {
            **write(
                source,
                f"{prefix}/cam/controller.gbr",
                b"G04 Synthetic Gerber protocol fixture*\nM02*\n",
            ),
            "media_type": "text/plain",
            "artifact_role": "controller-cam-inspection",
        },
        {
            **write(
                source,
                f"{prefix}/cam/controller.drl",
                b"M48\n;Synthetic drill protocol fixture\nM30\n",
            ),
            "media_type": "text/plain",
            "artifact_role": "controller-cam-inspection",
        },
    ]
    proof = write(
        source,
        f"{prefix}/cam/inspection-proof.json",
        {
            "schema_version": 1,
            "board_id": board_id,
            "design_revision": "native-unit-v1",
            "inspection_only": True,
            "manufacturing_approved": False,
            "source_pcb_sha256": pcb["sha256"],
            "source_schematic_sha256": sch["sha256"],
            "verification_sha256": verification["sha256"],
            "native_counts": counts,
            "exports": exports,
            "files": files,
        },
    )
    board = {
        "id": board_id,
        "label": "Synthetic controller fixture",
        "purpose": "Inspection-CAM protocol testing only",
        "quantity": 1,
        "component_count": 0,
        "status": "partial",
        "dimensions_mm": [60, 40, 1.6],
        "source_pcb_path": pcb["path"],
        "source_schematic_path": sch["path"],
        "verification_path": verification["path"],
        "parts_path": parts["path"],
        "design_path": design["path"],
        "artifacts": [
            pcb,
            sch,
            {**proof, "inspection_only": True},
            *[{**file, "inspection_only": True} for file in files],
        ],
    }
    cad = json.loads((source / "cad/manifest.json").read_bytes())
    cad["boards"].append(board)
    write(source, "cad/manifest.json", cad)
    return board, cad


class NeoReferenceReleaseTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.source = self.root / "source"
        self.public = self.root / "public"
        project_fixture(self.source)

    def assemble(self):
        return release.assemble_files(self.source, PDF_SHA)

    def test_stored_zip_matches_browser_header_format_crc_order_and_limits(self):
        payload = release.stored_zip_bytes(
            [
                ("z.txt", b"last"),
                ("a/file.txt", b"first"),
                ("space name.txt", bytes(range(255))),
                ("stock-1,5.step", b"Literal comma is stock filename data"),
            ]
        )
        with ZipFile(io.BytesIO(payload)) as archive:
            self.assertEqual(
                archive.namelist(),
                ["a/file.txt", "space name.txt", "stock-1,5.step", "z.txt"],
            )
            self.assertEqual(
                archive.read("stock-1,5.step"), b"Literal comma is stock filename data"
            )
            self.assertIsNone(archive.testzip())
            for info in archive.infolist():
                self.assertEqual(info.date_time, (1980, 1, 1, 0, 0, 0))
                self.assertEqual(info.flag_bits, 0x800)
                self.assertEqual(
                    (info.create_version, info.extract_version, info.create_system),
                    (20, 20, 0),
                )
                self.assertEqual(
                    (info.compress_type, info.external_attr, info.internal_attr),
                    (0, 0, 0),
                )
                self.assertEqual((info.extra, info.comment), (b"", b""))
        for files in [
            [],
            [("../escape", b"x")],
            [("/absolute", b"x")],
            [("a\\b", b"x")],
            [("a?query", b"x")],
            [("a#fragment", b"x")],
            [("a%2fb", b"x")],
            [("a", b"1"), ("A", b"2")],
            [("oversized", b"x" * (release.MAX_MEMBER_BYTES + 1))],
        ]:
            with (
                self.subTest(files=[name for name, _ in files]),
                self.assertRaises(release.AssemblyError),
            ):
                release.stored_zip_bytes(files)

    def test_release_indexes_exact_assets_private_native_files_and_five_scoped_archives(
        self,
    ):
        before = release._source_files(self.source)
        manifest, private, public = self.assemble()
        self.assertEqual(release._source_files(self.source), before)
        self.assertEqual(manifest["kind"], "reference_design")
        self.assertEqual(
            manifest["source_basis"]["document_id"], "neo-reference-design-basis"
        )
        self.assertEqual(
            manifest["source_basis"]["text_sha256"],
            release.sha256(manifest["source_basis"]["text"].encode()),
        )
        self.assertEqual(
            manifest["qualification"],
            {
                "engineering_approved": False,
                "manufacturing_ready": False,
                "physical_validation": "not_performed",
            },
        )
        self.assertIs(manifest["engineering_approved"], False)
        self.assertEqual(manifest["manufacturing_status"], "blocked")
        self.assertEqual(
            public["manifest.sha256"].decode().strip(),
            release.sha256(public["manifest.json"]),
        )
        self.assertEqual(private["manifest.json"], public["manifest.json"])
        indexed = {item["path"]: item for item in manifest["artifacts"]}
        graph_artifact = next(
            item for item in indexed.values() if item["id"] == "source-manifest"
        )
        graph = json.loads(public[graph_artifact["path"]])
        self.assertEqual(graph_artifact["sha256"], manifest["source_manifest_sha256"])
        self.assertEqual(
            graph["input_graph_sha256"],
            release.sha256(release.canonical_bytes(graph["input_graph"])),
        )
        self.assertEqual(
            manifest["revision"], "neo-reference-" + graph["input_graph_sha256"][:16]
        )
        self.assertEqual(graph["release"]["boards"], manifest["boards"])
        self.assertEqual(graph["release"]["sections"], manifest["sections"])
        self.assertIn(
            "Source graph SHA-256: " + manifest["source_manifest_sha256"],
            manifest["source_basis"]["text"],
        )
        graph_descriptors = {
            item["artifact"]["id"]: item
            for item in graph["files"]
            if "artifact" in item
        }
        self.assertEqual(
            set(graph_descriptors),
            {item["id"] for item in indexed.values()}
            - {"source-manifest", "design-basis"},
        )
        for item in indexed.values():
            if item["id"] not in {"source-manifest", "design-basis"}:
                self.assertEqual(graph_descriptors[item["id"]]["artifact"], item)
                self.assertEqual(
                    graph_descriptors[item["id"]]["sha256"], item["sha256"]
                )
        self.assertEqual(
            set(public) - set(indexed), {"manifest.json", "manifest.sha256"}
        )
        for path, item in indexed.items():
            self.assertEqual(
                (item["bytes"], item["sha256"], item["crc32"]),
                (
                    len(public[path]),
                    release.sha256(public[path]),
                    release.crc32(public[path]),
                ),
            )
            self.assertEqual(item["revision"], manifest["revision"])
            self.assertIn(item["status"], {"partial", "reference_only", "blocked"})
            self.assertFalse(path.endswith((".zip", ".FCStd", ".gtl")))
            self.assertNotEqual(public[path][:4], b"PK\x03\x04")
        self.assertTrue(
            any(
                item["source_path"].endswith("assembly.FCStd")
                for item in manifest["private_artifacts"]
            )
        )
        self.assertTrue(
            any(
                item["source_path"].endswith("unit-F_Cu.gtl")
                for item in manifest["private_artifacts"]
            )
        )
        self.assertTrue(
            any(item["bytes"] == 0 for item in manifest["private_artifacts"])
        )
        self.assertEqual(
            [role["id"] for role in manifest["roles"]],
            ["design", "simulate", "schematic", "boq-bom", "test-debug"],
        )
        for role in manifest["roles"]:
            self.assertEqual(role["status"], "partial")
            membership = json.loads(public[role["manifest_path"]])
            self.assertEqual(membership["kind"], "reference_role_membership")
            self.assertEqual(
                membership["input_graph_sha256"], graph["input_graph_sha256"]
            )
            self.assertEqual(
                membership["files"],
                [
                    item
                    for item in role["files"]
                    if item["path"]
                    not in {anchor["path"] for anchor in membership["anchors"]}
                ],
            )
            self.assertEqual(
                {anchor["id"] for anchor in membership["anchors"]},
                {"source-manifest", "design-basis"},
            )
            payload = private[f"downloads/{role['id']}.zip"]
            self.assertEqual(
                (len(payload), release.sha256(payload), release.crc32(payload)),
                (role["bytes"], role["sha256"], role["crc32"]),
            )
            with ZipFile(io.BytesIO(payload)) as archive:
                self.assertEqual(
                    archive.namelist(),
                    sorted(item["archive_path"] for item in role["files"]),
                )
                for item in role["files"]:
                    self.assertEqual(
                        archive.read(item["archive_path"]), public[item["path"]]
                    )
                    self.assertEqual(item["sha256"], indexed[item["path"]]["sha256"])
                self.assertIn(
                    b"No canonical engine run/export approval",
                    archive.read("DELIVERY.md"),
                )
                identity = json.loads(archive.read("delivery-manifest.json"))
                self.assertIs(identity["engineering_approved"], False)
                self.assertIs(identity["manufacturing_ready"], False)
                self.assertNotIn("approved_package_sha256", identity)

    def test_only_dense_ngspice_traces_are_external_with_graph_bound_exact_inventory(
        self,
    ):
        manifest, private, public = self.assemble()
        trace = next(
            item
            for item in manifest["artifacts"]
            if item["source_path"].endswith("/simulation/unit/audit-waveform.tsv.gz")
        )
        self.assertIn(trace["path"], public)
        simulation = next(
            role for role in manifest["roles"] if role["id"] == "simulate"
        )
        self.assertNotIn(trace["path"], {item["path"] for item in simulation["files"]})
        with ZipFile(io.BytesIO(private["downloads/simulate.zip"])) as archive:
            index = json.loads(archive.read("trace-index.json"))
            self.assertEqual(index["archive_max_bytes"], 96 * 1024 * 1024)
            self.assertEqual(
                index["files"],
                [
                    {
                        key: trace[key]
                        for key in (
                            "id",
                            "path",
                            "source_path",
                            "bytes",
                            "sha256",
                            "crc32",
                            "media_type",
                        )
                    }
                ],
            )
            notes = archive.read("DELIVERY.md").decode()
            self.assertIn("NOT inside this ZIP", notes)
            self.assertIn(trace["path"], notes)
            self.assertIn(trace["sha256"], notes)
            self.assertIn(str(trace["bytes"]) + " bytes", notes)
            self.assertIn("lv-sil/unit.svg", archive.namelist())
            self.assertIn("grid-sil/unit.svg", archive.namelist())
        graph = json.loads(public["assets/release/source-manifest.json"])
        trace_index = next(
            item
            for item in graph["files"]
            if item.get("artifact", {}).get("id") == "simulation-external-trace-index"
        )
        self.assertEqual(
            trace_index["sha256"],
            release.sha256(public[trace_index["artifact"]["path"]]),
        )

    def test_only_source_bound_zero_finding_controller_cam_is_an_inspection_candidate(
        self,
    ):
        controller_cam_fixture(self.source)
        manifest, private, public = self.assemble()
        cam = [
            item
            for item in manifest["artifacts"]
            if item.get("artifact_role") == "controller-cam-inspection"
        ]
        self.assertEqual(len(cam), 2)
        for item in cam:
            self.assertEqual(item["board_id"], "lv-control")
            self.assertIs(item["inspection_only"], True)
            self.assertEqual(item["status"], "partial")
            self.assertIn("not an approved manufacturing package", item["basis"])
            self.assertEqual(release.sha256(public[item["path"]]), item["sha256"])
        with ZipFile(io.BytesIO(private["downloads/design.zip"])) as archive:
            self.assertIn("cad/lv-control/cam/controller.gbr", archive.namelist())
            self.assertIn("cad/lv-control/cam/controller.drl", archive.namelist())
            self.assertIn("inspection candidates", archive.read("DELIVERY.md").decode())
            self.assertNotIn(
                "cad/unit/manufacturing/gerbers/unit-F_Cu.gtl", archive.namelist()
            )
        self.assertIs(manifest["engineering_approved"], False)
        self.assertIs(manifest["qualification"]["manufacturing_ready"], False)
        self.assertEqual(manifest["manufacturing_status"], "blocked")

    def test_controller_cam_refuses_stale_nonzero_failed_export_and_power_scope(self):
        board, cad = controller_cam_fixture(self.source)
        original = release._source_files(self.source)
        verification_path = "cad/lv-control/verification.json"
        proof_path = "cad/lv-control/cam/inspection-proof.json"
        for changed_key, changed_value in (
            ("drc_errors", 1),
            ("unconnected_items", 1),
            ("erc_warnings", 1),
            ("schematic_parity_issues", 1),
        ):
            inputs = dict(original)
            verification = json.loads(inputs[verification_path])
            verification["counts"][changed_key] = changed_value
            inputs[verification_path] = release.canonical_bytes(verification)
            proof = json.loads(inputs[proof_path])
            proof["native_counts"][changed_key] = changed_value
            proof["verification_sha256"] = release.sha256(inputs[verification_path])
            inputs[proof_path] = release.canonical_bytes(proof)
            with (
                self.subTest(count=changed_key),
                self.assertRaisesRegex(release.AssemblyError, "nonzero"),
            ):
                release._controller_cam_metadata(board, cad, inputs, {})
        inputs = dict(original)
        command_path = "cad/lv-control/cam/gerber.command.json"
        command = json.loads(inputs[command_path])
        command["exit_code"] = 1
        inputs[command_path] = release.canonical_bytes(command)
        proof = json.loads(inputs[proof_path])
        proof["exports"][0]["command_record_sha256"] = release.sha256(
            inputs[command_path]
        )
        inputs[proof_path] = release.canonical_bytes(proof)
        with self.assertRaisesRegex(release.AssemblyError, "did not succeed"):
            release._controller_cam_metadata(board, cad, inputs, {})
        power = {**board, "id": "grid-inverter"}
        inputs["cad/grid-inverter/cam/inspection-proof.json"] = original[proof_path]
        with self.assertRaisesRegex(
            release.AssemblyError, "Only native-qualified controllers"
        ):
            release._controller_cam_metadata(power, cad, inputs, {})
        self.assertIsNotNone(
            release._private_reason("cad/grid-inverter/cam/grid.drl", b"M48\nM30\n")
        )
        self.assertIsNotNone(
            release._private_reason("cad/grid-inverter/cam/grid.gbrjob", b"{}\n")
        )

    def test_c_replay_notes_pin_original_runner_without_claiming_a_self_contained_zip(
        self,
    ):
        runner = "scripts/lab/synthetic-c-replay.py"
        inputs = {
            "control-sil/report.json": release.canonical_bytes(
                {"inputs": [{"path": runner, "sha256": "b" * 64}]}
            )
        }
        notes = "\n".join(release._c_sil_reproduction_notes(inputs))
        self.assertIn("not a self-contained C replay environment", notes)
        self.assertIn(
            "https://github.com/Ahmadreza-s/board-factory/tree/studio-consistency",
            notes,
        )
        self.assertIn(runner, notes)
        self.assertIn("b" * 64, notes)
        self.assertIn(f".venv-engineering/bin/python {runner} --check", notes)
        self.assertIn("not a claim that the release assembler executed", notes)
        inputs["control-sil/report.json"] = release.canonical_bytes(
            {"inputs": [{"path": runner, "sha256": "incorrect"}]}
        )
        with self.assertRaisesRegex(release.AssemblyError, "recorded exact script"):
            release._c_sil_reproduction_notes(inputs)

    def test_actual_parts_counts_multiplicity_and_failed_native_findings_are_preserved(
        self,
    ):
        manifest, _, public = self.assemble()
        summary = json.loads(
            public[
                next(
                    item["path"]
                    for item in manifest["artifacts"]
                    if item["id"] == "ui-summary"
                )
            ]
        )
        board = summary["boards"][0]
        self.assertEqual(
            (
                board["component_count"],
                board["quantity"],
                board["system_component_count"],
            ),
            (3, 4, 12),
        )
        self.assertEqual(
            (
                board["selected_mpn_count"],
                board["unresolved_count"],
                board["custom_unqualified_count"],
            ),
            (1, 2, 1),
        )
        self.assertEqual(summary["inventory"]["total_build_component_count"], 12)
        self.assertEqual(summary["inventory"]["system_selected_mpn_count"], 4)
        self.assertEqual(summary["inventory"]["system_unresolved_count"], 8)
        self.assertEqual(
            next(
                check["status"]
                for check in board["checks"]
                if check["id"] == "native-drc"
            ),
            "failed",
        )
        self.assertEqual(summary["firmware"]["status"], "partial")
        self.assertIn("power outputs disabled", summary["firmware"]["summary"])
        self.assertEqual(summary["control_sil"]["metrics"][0]["value"], 0.99)
        self.assertEqual(summary["grid_sil"]["metrics"][0]["value"], 1200.0)
        self.assertIn("no target ISR/PWM", summary["grid_sil"]["summary"])
        self.assertEqual(summary["lv_sil"]["metrics"][0]["value"], 48.0)
        self.assertIn("no cold-start", summary["lv_sil"]["summary"])
        lv_wave = next(
            item
            for item in manifest["artifacts"]
            if item["source_path"].endswith("/lv-sil/unit.svg")
        )
        self.assertEqual(summary["lv_sil"]["waveforms"], [lv_wave["id"]])
        self.assertIn(lv_wave["id"], manifest["sections"]["simulation"])
        self.assertIn(lv_wave["id"], manifest["sections"]["firmware"])
        self.assertTrue(
            any(
                "/lv-sil/diagnostic-steady/" in item["source_path"]
                and "Nonfinal" in item["reason"]
                for item in manifest["private_artifacts"]
            )
        )
        for role in manifest["roles"]:
            paths = [item["archive_path"] for item in role["files"]]
            self.assertFalse(any("diagnostic-steady" in path for path in paths))
            if role["id"] in {"simulate", "test-debug"}:
                self.assertIn("lv-sil/unit.svg", paths)
        layout = next(
            item
            for item in manifest["artifacts"]
            if item.get("source_preview_kind") == "layout"
        )
        self.assertEqual(layout["preview_kind"], "architecture")
        self.assertNotIn("board_id", layout)
        self.assertIn(
            "not grid control qualification", summary["control_sil"]["summary"]
        )
        glb = next(
            item
            for item in manifest["artifacts"]
            if item.get("preview_kind") == "assembly"
        )
        self.assertEqual(
            (glb["board_id"], glb["source_revision"]), ("unit", "native-unit-v1")
        )

    def test_same_inputs_are_byte_deterministic_and_source_changes_invalidate_the_basis(
        self,
    ):
        first = self.assemble()
        second = self.assemble()
        self.assertEqual(first, second)
        write(
            self.source, "architecture.md", b"Changed independent architecture basis.\n"
        )
        changed = self.assemble()
        self.assertNotEqual(first[0]["revision"], changed[0]["revision"])
        self.assertNotEqual(
            first[0]["source_basis"]["text_sha256"],
            changed[0]["source_basis"]["text_sha256"],
        )

    def test_declared_source_and_native_bindings_reject_tamper_before_output(self):
        for path in (
            "specification.json",
            "cad/unit/preview/schematic.svg",
            "cad/unit/unit.kicad_pcb",
            "firmware/src/control.c",
        ):
            with self.subTest(path=path):
                original = (self.source / path).read_bytes()
                (self.source / path).write_bytes(original + b"changed")
                with self.assertRaises((release.AssemblyError, ValueError)):
                    self.assemble()
                (self.source / path).write_bytes(original)
        path = self.source / "cad/manifest.json"
        data = json.loads(path.read_bytes())
        data["boards"][0]["component_count"] = 999
        path.write_bytes(release.canonical_bytes(data))
        with self.assertRaisesRegex(release.AssemblyError, "component count"):
            self.assemble()

    def test_recorded_ngspice_pipeline_sha_must_match_the_actual_source_checkout(self):
        path = self.source / "simulation/evidence.json"
        evidence = json.loads(path.read_bytes())
        evidence["source"]["pipeline_sha256"] = "0" * 64
        path.write_bytes(release.canonical_bytes(evidence))
        with self.assertRaisesRegex(release.AssemblyError, "recorded checks"):
            self.assemble()

    def test_unsafe_and_linked_sources_cannot_escape_the_graph(self):
        outside = self.root / "outside.txt"
        outside.write_bytes(b"Do not stage outside source")
        link = self.source / "cad/escape.txt"
        link.symlink_to(outside)
        with self.assertRaisesRegex(release.AssemblyError, "symbolic"):
            self.assemble()
        link.unlink()
        root_link = self.root / "linked-source"
        root_link.symlink_to(self.source, target_is_directory=True)
        with self.assertRaisesRegex(release.AssemblyError, "symbolic"):
            release.assemble_files(root_link, PDF_SHA)
        path = self.source / "cad/manifest.json"
        data = json.loads(path.read_bytes())
        data["boards"][0]["artifacts"][0]["path"] = "../../outside.txt"
        path.write_bytes(release.canonical_bytes(data))
        with self.assertRaises(release.AssemblyError):
            self.assemble()

    def test_source_change_during_generation_and_unrelated_output_are_not_published(
        self,
    ):
        inputs = release._source_files(self.source)
        changed = {**inputs, "unexpected.txt": b"Arrived during generation"}
        with (
            mock.patch.object(release, "_source_files", side_effect=[inputs, changed]),
            self.assertRaisesRegex(release.AssemblyError, "changed during"),
        ):
            release.write_release(self.source, self.public, PDF_SHA)
        self.assertFalse(self.public.exists())
        self.public.mkdir()
        marker = self.public / "unrelated.txt"
        marker.write_bytes(b"Preserve this file")
        with self.assertRaisesRegex(release.AssemblyError, "unrelated"):
            release.write_release(self.source, self.public, PDF_SHA)
        self.assertEqual(marker.read_bytes(), b"Preserve this file")

    def test_write_and_check_preserve_source_and_detect_stale_public_bytes(self):
        before = release._source_files(self.source)
        manifest = release.write_release(self.source, self.public, PDF_SHA)
        self.assertEqual(release._source_files(self.source), before)
        self.assertEqual(
            release.write_release(self.source, self.public, PDF_SHA, check=True),
            manifest,
        )
        self.assertEqual(
            release.write_release(self.source, self.public, PDF_SHA), manifest
        )
        artifact = manifest["artifacts"][0]
        (self.public / artifact["path"]).write_bytes(b"altered")
        with self.assertRaisesRegex(release.AssemblyError, "stale"):
            release.write_release(self.source, self.public, PDF_SHA, check=True)

    def test_qualification_cannot_be_promoted_to_approved(self):
        path = self.source / "acceptance.json"
        data = json.loads(path.read_bytes())
        for key in (
            "engineering_approved",
            "manufacturing_ready",
            "production_inverter_complete",
            "grid_connection_qualified",
            "physical_validation",
        ):
            changed = copy.deepcopy(data)
            changed["qualifications"][key] = True
            path.write_bytes(release.canonical_bytes(changed))
            with (
                self.subTest(key=key),
                self.assertRaisesRegex(release.AssemblyError, "qualification"),
            ):
                self.assemble()
        path.write_bytes(release.canonical_bytes(data))

    @unittest.skipUnless(
        shutil.which("node"), "Node is required for exact browser ZIP compatibility"
    )
    def test_actual_browser_loader_and_zip_builder_accept_the_exact_generated_graph(
        self,
    ):
        manifest, private, public = self.assemble()
        summary = json.loads(
            public[
                next(
                    item["path"]
                    for item in manifest["artifacts"]
                    if item["id"] == "ui-summary"
                )
            ]
        )
        script = """import { createHash } from 'node:crypto';
import { parseNeoManifest,parseNeoSummary } from './src/lab/neo-reference-data.ts';
import { buildNeoReferenceZip } from './src/lab/neo-reference-zip.ts';
let body='';for await(const part of process.stdin)body+=part;
const data=JSON.parse(body);const manifest=parseNeoManifest(data.manifest);parseNeoSummary(data.summary,manifest);
const hashes=manifest.roles.map(role=>{const bytes=buildNeoReferenceZip(role.files.map(file=>({path:file.archive_path,bytes:new Uint8Array(Buffer.from(data.files[file.path],'base64'))})));if(bytes.length!==role.bytes)throw Error('ZIP bytes differ');return createHash('sha256').update(bytes).digest('hex');});process.stdout.write(JSON.stringify(hashes));"""
        completed = subprocess.run(
            ["node", "--import", "tsx", "--input-type=module", "-e", script],
            cwd=ROOT,
            input=json.dumps(
                {
                    "manifest": manifest,
                    "summary": summary,
                    "files": {
                        path: base64.b64encode(payload).decode()
                        for path, payload in public.items()
                    },
                }
            ),
            text=True,
            capture_output=True,
            check=False,
        )
        self.assertEqual(completed.returncode, 0, completed.stderr)
        self.assertEqual(
            json.loads(completed.stdout), [role["sha256"] for role in manifest["roles"]]
        )
        for role in manifest["roles"]:
            self.assertEqual(
                release.sha256(private[f"downloads/{role['id']}.zip"]), role["sha256"]
            )


if __name__ == "__main__":
    unittest.main()
