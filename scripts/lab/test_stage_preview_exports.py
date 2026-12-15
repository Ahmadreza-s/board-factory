"""Synthetic integrity fixtures only; no fixture is a hardware observation."""

import argparse
import hashlib
import importlib.util
import io
import json
import sqlite3
import stat
import sys
import tempfile
import unittest
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

SCRIPT = Path(__file__).with_name("stage-preview-exports.py")
SPEC = importlib.util.spec_from_file_location("stage_preview_exports", SCRIPT)
stage = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = stage
SPEC.loader.exec_module(stage)

from board_engineering.config import digest, file_hash, write_json
from board_engineering.intake import EXAMPLE_PROMPT, assess
from board_engineering.models import PromptRequest
from board_engineering.review import capture_native_baseline, create_review_record

NOMINAL = """Synthetic supported sensor RC: adc0-nominal
* Unit integrity fixture, not a physical observation.
VINPUT source 0 DC 3 AC 1
RSOURCE source sensor 1e-06
RFILTER sensor adc 10000
CFILTER adc 0 1e-07
RLOAD adc 0 1G
CLOAD adc 0 1e-11
.control
op
.endc
.end
"""


def fixture(data):
    engine = data / "engine"
    output = engine / "runs/unit-run/attempts/unit-attempt/outputs"
    output.mkdir(parents=True)
    prompt = PromptRequest(prompt=EXAMPLE_PROMPT).model_dump(mode="json")
    design = assess(PromptRequest.model_validate(prompt)).design.model_dump(mode="json")
    request = {
        "skill_id": "stm32-sensor-control",
        "design": design,
        "prompt_request": prompt,
        "timeout_seconds": 900,
    }
    bundle = {"schema_version": 1, "request": request, "files": []}
    identity = {
        "run_id": "unit-run",
        "attempt_id": "unit-attempt",
        "input_hash": digest(bundle),
    }
    write_json(output / "design.json", design)
    write_json(output / "input-bundle.json", bundle)
    names = set().union(*(role.required for role in stage.ROLES.values()))
    names |= {
        "electronics/lib/BoardFactory.kicad_sym",
        "electronics/lib/BoardFactory.pretty/R_fixture.kicad_mod",
        "electronics/lib/LICENSE-KiCad.md",
        "electronics/sensor-control.kicad_prl",
        "manufacturing/gerbers/sensor-control-F_Cu.gtl",
        "manufacturing/drill/sensor-control-PTH.drl",
        "routing/rejected/candidate.kicad_pcb",
        "source-brief.json",
        "BUILD.md",
        "bench/custom_pcb.record.json",
        "bench/development_board.record.json",
    }
    for name in sorted(names):
        target = output / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(
            "Synthetic integrity bytes only; not native validation evidence.\n"
        )
    (output / "simulation/adc0-nominal.cir").write_text(NOMINAL)
    write_json(
        output / "simulation/verification.json",
        {"status": "passed", "cutoff_hz": [159.139]},
    )
    capture_native_baseline(output, design["revision"], identity["input_hash"])
    contract = {
        "design_revision": design["revision"],
        "geometry_hash": digest(design["geometry"]),
        "dependency_hash": digest(
            {"geometry": design["geometry"], "parts": design["parts"]}
        ),
        "source_pcb_sha256": file_hash(output / "electronics/sensor-control.kicad_pcb"),
    }
    contract["contract_hash"] = digest(contract)
    write_json(output / "mechanical/source-contract.json", contract)
    write_json(
        output / "mechanical/verification.json",
        {
            "status": "passed",
            "critical_conflicts": 0,
            "design_revision": design["revision"],
            "contract_hash": contract["contract_hash"],
            "source_pcb_sha256": contract["source_pcb_sha256"],
        },
    )
    report = {
        **identity,
        "design_revision": design["revision"],
        "engineering_approved": False,
        "physical_testing": "pending",
        "native_errors_resolved": True,
        "toolchain_smoke_passed": True,
        "open_items": ["Synthetic unit integrity fixture only"],
        "stages": {
            "native_design": {
                "erc": {"errors": 0},
                "drc": {"errors": 0, "unconnected": 0, "parity_issues": 0},
            },
            "firmware": {"status": "passed", "reproducibility": {"matched_images": 3}},
        },
    }
    write_json(output / "report.json", report)
    write_json(
        output / "requirement-coverage.json",
        [
            {
                "requirement_id": item["id"],
                "status": "pending"
                if item["acceptance"] == "physical_test"
                else "passed",
            }
            for item in design["requirements"]
        ],
    )
    payload = sorted(path for path in output.rglob("*") if path.is_file())
    payload.append(create_review_record(output, identity, payload))
    write_json(
        output / "release-manifest.json",
        {
            "schema_version": 1,
            **identity,
            "engineering_approved": False,
            "files": [
                {
                    "path": path.relative_to(output).as_posix(),
                    "bytes": path.stat().st_size,
                    "sha256": file_hash(path),
                }
                for path in payload
            ],
        },
    )
    package = output / "review.zip"
    with ZipFile(package, "w", ZIP_DEFLATED) as archive:
        for path in [*payload, output / "release-manifest.json"]:
            archive.write(path, path.relative_to(output).as_posix())
    database = engine / "jobs.sqlite3"
    with sqlite3.connect(database) as connection:
        connection.executescript("""
            CREATE TABLE metadata(version INTEGER); INSERT INTO metadata VALUES(1);
            CREATE TABLE lab_metadata(version INTEGER); INSERT INTO lab_metadata VALUES(1);
            CREATE TABLE runs(id TEXT PRIMARY KEY,status TEXT,skill_id TEXT,design_revision TEXT,input_hash TEXT,request TEXT,result TEXT,current_attempt TEXT);
            CREATE TABLE attempts(id TEXT PRIMARY KEY,run_id TEXT,status TEXT,input_hash TEXT);
            CREATE TABLE run_reviews(run_id TEXT PRIMARY KEY,reviewer TEXT,approved_at TEXT,export TEXT);
            CREATE TABLE lab_projects(id TEXT PRIMARY KEY,version INTEGER);
            CREATE TABLE lab_briefs(project_id TEXT,version INTEGER,request TEXT);
            CREATE TABLE lab_plans(id TEXT PRIMARY KEY,project_id TEXT,version INTEGER,input_hash TEXT);
            CREATE TABLE lab_run_links(run_id TEXT PRIMARY KEY,project_id TEXT,project_version INTEGER,plan_id TEXT);
            CREATE TABLE artifacts(id TEXT PRIMARY KEY,run_id TEXT,attempt_id TEXT,path TEXT,bytes INTEGER,sha256 TEXT);
        """)
        connection.execute(
            "INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)",
            (
                identity["run_id"],
                "succeeded",
                "stm32-sensor-control",
                design["revision"],
                identity["input_hash"],
                json.dumps(request),
                json.dumps(report),
                identity["attempt_id"],
            ),
        )
        connection.execute(
            "INSERT INTO attempts VALUES(?,?,?,?)",
            (
                identity["attempt_id"],
                identity["run_id"],
                "succeeded",
                identity["input_hash"],
            ),
        )
        connection.execute(
            "INSERT INTO run_reviews VALUES(?,?,?,?)",
            (
                identity["run_id"],
                "Unit fixture generation review",
                "2026-12-16T00:00:00Z",
                None,
            ),
        )
        connection.execute("INSERT INTO lab_projects VALUES(?,?)", ("unit-project", 1))
        connection.execute(
            "INSERT INTO lab_briefs VALUES(?,?,?)",
            ("unit-project", 1, json.dumps(prompt)),
        )
        connection.execute(
            "INSERT INTO lab_plans VALUES(?,?,?,?)",
            ("unit-plan", "unit-project", 1, identity["input_hash"]),
        )
        connection.execute(
            "INSERT INTO lab_run_links VALUES(?,?,?,?)",
            (identity["run_id"], "unit-project", 1, "unit-plan"),
        )
        connection.execute(
            "INSERT INTO artifacts VALUES(?,?,?,?,?,?)",
            (
                "unit-artifact",
                identity["run_id"],
                identity["attempt_id"],
                package.relative_to(engine).as_posix(),
                package.stat().st_size,
                file_hash(package),
            ),
        )
    return (
        stage.Authorization(
            identity["run_id"], identity["input_hash"], file_hash(package)
        ),
        package,
        database,
    )


class PreviewStagingTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.data = self.root / "lab"
        self.authorization, self.package, self.database = fixture(self.data)
        self.output = self.root / "private-staging"

    def reviews(self):
        with sqlite3.connect(self.database) as connection:
            return connection.execute("SELECT * FROM run_reviews").fetchall()

    def update(self, statement, values=()):
        with sqlite3.connect(self.database) as connection:
            connection.execute(statement, values)

    def test_database_connection_and_sql_are_read_only(self):
        before = self.database.read_bytes(), self.reviews()
        with stage.readonly_database(self.data) as connection:
            self.assertEqual(connection.execute("PRAGMA query_only").fetchone()[0], 1)
            with self.assertRaises(sqlite3.OperationalError):
                connection.execute("UPDATE run_reviews SET export='invented'")
            connection.execute("PRAGMA query_only=OFF")
            with self.assertRaises(sqlite3.OperationalError):
                connection.execute("CREATE TABLE forbidden(value)")
        self.assertEqual((self.database.read_bytes(), self.reviews()), before)

    def test_actual_role_subsets_proofs_and_no_canonical_approval_are_preserved(self):
        original_zip = self.package.read_bytes()
        original_db = self.database.read_bytes()
        original_reviews = self.reviews()
        manifest = stage.stage_preview_exports(
            self.data, self.output, [self.authorization]
        )
        self.assertEqual(
            json.loads((self.output / "exports.json").read_text()), manifest
        )
        self.assertEqual(manifest["version"], 1)
        self.assertEqual(
            manifest["authorization"], "local-staging-browser-consent-required"
        )
        candidate = manifest["candidates"][0]
        self.assertEqual(candidate["project_id"], "unit-project")
        self.assertEqual(candidate["project_version"], 1)
        self.assertEqual(candidate["attempt_id"], "unit-attempt")
        self.assertEqual(candidate["artifact_id"], "unit-artifact")
        self.assertEqual(candidate["bytes"], len(original_zip))
        self.assertEqual(candidate["sha256"], hashlib.sha256(original_zip).hexdigest())
        self.assertEqual(
            {item["id"]: item["status"] for item in candidate["downloads"]},
            {
                "design": "available",
                "simulate": "partial",
                "schematic": "partial",
                "boq-bom": "available",
                "test-debug": "available",
            },
        )
        with ZipFile(io.BytesIO(original_zip)) as source:
            for item in candidate["downloads"]:
                path = self.output / item["file"]
                self.assertEqual(item["file"], f"unit-run/{item['id']}.zip")
                self.assertEqual(item["filename"], f"board-factory-{item['id']}.zip")
                self.assertEqual(item["bytes"], path.stat().st_size)
                self.assertEqual(item["sha256"], file_hash(path))
                with ZipFile(path) as archive:
                    delivery = json.loads(archive.read("delivery-manifest.json"))
                    self.assertNotIn("approved_package_sha256", delivery)
                    self.assertEqual(
                        delivery["source_package_sha256"], candidate["sha256"]
                    )
                    self.assertEqual(
                        delivery["authorization"], "browser_consent_required"
                    )
                    self.assertIs(delivery["engineering_approved"], False)
                    self.assertEqual(delivery["physical_testing"], "pending")
                    self.assertEqual(
                        {record["path"] for record in delivery["files"]},
                        set(archive.namelist()) - {"delivery-manifest.json"},
                    )
                    for record in delivery["files"]:
                        payload = archive.read(record["path"])
                        self.assertEqual(record["bytes"], len(payload))
                        self.assertEqual(
                            record["sha256"], hashlib.sha256(payload).hexdigest()
                        )
                    for name in stage.ROLES[item["id"]].required:
                        self.assertEqual(archive.read(name), source.read(name))
                    self.assertIn(
                        stage.CONSENT_NOTE, archive.read("DELIVERY.md").decode()
                    )
                    self.assertIn(
                        stage.CONSENT_NOTE, archive.read("NOTES/DELIVERY.md").decode()
                    )
                    self.assertNotIn(
                        "derive from the approved export",
                        archive.read("DELIVERY.md").decode(),
                    )
                    self.assertFalse(
                        any(
                            name.startswith("routing/")
                            or name == "source-brief.json"
                            or name.endswith((".kicad_prl", ".SchDoc", ".slx"))
                            for name in archive.namelist()
                        )
                    )
                    if item["id"] == "simulate":
                        self.assertEqual(
                            archive.read("matlab/build_stm32_analog_model.m"),
                            stage.MATLAB_BUILDER.encode(),
                        )
                        inputs = json.loads(
                            archive.read("matlab/nominal-channels.json")
                        )
                        self.assertEqual(
                            inputs["channels"][0]["source_deck"],
                            "simulation/adc0-nominal.cir",
                        )
                    elif item["id"] == "boq-bom":
                        self.assertIn(
                            b"Tray,1,tray.step",
                            archive.read("mechanical/modeled-boq.csv"),
                        )
                self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
        self.assertEqual(stat.S_IMODE(self.output.stat().st_mode), 0o700)
        self.assertEqual(self.package.read_bytes(), original_zip)
        self.assertEqual(self.database.read_bytes(), original_db)
        self.assertEqual(self.reviews(), original_reviews)
        self.assertIsNone(self.reviews()[0][3])

    def test_wrong_content_authorization_and_changed_source_are_refused(self):
        wrong = stage.Authorization(
            self.authorization.run_id, self.authorization.input_hash, "0" * 64
        )
        with self.assertRaises(stage.StagingError):
            stage.stage_preview_exports(self.data, self.output, [wrong])
        self.assertFalse(self.output.exists())
        self.package.write_bytes(self.package.read_bytes() + b"changed")
        with self.assertRaises(stage.StagingError):
            stage.stage_preview_exports(self.data, self.output, [self.authorization])
        self.assertFalse(self.output.exists())

    def test_a_rehashed_zip_still_requires_full_native_release_integrity(self):
        with ZipFile(self.package) as archive:
            members = {name: archive.read(name) for name in archive.namelist()}
        members["electronics/sensor-control.kicad_pcb"] = b"Altered after release"
        with ZipFile(self.package, "w", ZIP_DEFLATED) as archive:
            for name, payload in members.items():
                archive.writestr(name, payload)
        checksum = file_hash(self.package)
        self.update(
            "UPDATE artifacts SET sha256=?,bytes=?",
            (checksum, self.package.stat().st_size),
        )
        authorization = stage.Authorization(
            self.authorization.run_id, self.authorization.input_hash, checksum
        )
        with self.assertRaisesRegex(stage.StagingError, "complete integrity"):
            stage.stage_preview_exports(self.data, self.output, [authorization])
        self.assertFalse(self.output.exists())

    def test_unlinked_non_stm32_and_stale_attempt_runs_are_refused(self):
        for statement, values in [
            ("DELETE FROM lab_run_links", ()),
            ("UPDATE runs SET skill_id=?", ("other-skill",)),
            ("UPDATE runs SET current_attempt=?", ("other-attempt",)),
            ("UPDATE attempts SET status=?", ("failed",)),
        ]:
            with self.subTest(statement=statement):
                saved = self.database.read_bytes()
                self.update(statement, values)
                with self.assertRaises(stage.StagingError):
                    stage.stage_preview_exports(
                        self.data, self.output, [self.authorization]
                    )
                self.assertFalse(self.output.exists())
                self.database.write_bytes(saved)

    def test_path_traversal_and_linked_native_sources_are_refused(self):
        for path in (
            "../review.zip",
            "/tmp/review.zip",
            "runs/unit-run/attempts/../outputs/review.zip",
        ):
            with self.subTest(path=path), self.assertRaises(stage.StagingError):
                stage._package_path(
                    self.data / "engine", path, "unit-run", "unit-attempt"
                )
        original = self.root / "preserved-source.zip"
        self.package.rename(original)
        self.package.symlink_to(original)
        with self.assertRaisesRegex(stage.StagingError, "symbolic"):
            stage.stage_preview_exports(self.data, self.output, [self.authorization])
        self.assertFalse(self.output.exists())

    def test_all_authorizations_must_validate_before_any_staging_is_published(self):
        missing = stage.Authorization(
            "missing-run", self.authorization.input_hash, self.authorization.sha256
        )
        with self.assertRaises(stage.StagingError):
            stage.stage_preview_exports(
                self.data, self.output, [self.authorization, missing]
            )
        self.assertFalse(self.output.exists())
        with self.assertRaises(stage.StagingError):
            stage.stage_preview_exports(self.data, self.output, [])
        with self.assertRaises(stage.StagingError):
            stage.stage_preview_exports(
                self.data, self.output, [self.authorization, self.authorization]
            )

    def test_private_stage_cannot_replace_existing_or_canonical_files(self):
        self.output.mkdir()
        marker = self.output / "consented.zip"
        marker.write_bytes(b"Already staged bytes")
        with self.assertRaises(stage.StagingError):
            stage.stage_preview_exports(self.data, self.output, [self.authorization])
        self.assertEqual(marker.read_bytes(), b"Already staged bytes")
        for output in (
            self.data / "export-staging",
            stage.ROOT / "public/private-candidate",
            stage.ROOT / "out/private-candidate",
        ):
            with self.subTest(output=output), self.assertRaises(stage.StagingError):
                stage.stage_preview_exports(self.data, output, [self.authorization])

    def test_frozen_older_project_revision_is_not_relabelled_as_the_current_brief(self):
        self.update("UPDATE lab_projects SET version=2")
        manifest = stage.stage_preview_exports(
            self.data, self.output, [self.authorization]
        )
        self.assertEqual(manifest["candidates"][0]["project_version"], 1)

    def test_invalid_cli_content_authorization_is_not_accepted(self):
        for value in (
            "",
            "unit-run",
            "../run:" + "a" * 64 + ":" + "b" * 64,
            "unit-run:" + "A" * 64 + ":" + "b" * 64,
        ):
            with (
                self.subTest(value=value),
                self.assertRaises(argparse.ArgumentTypeError),
            ):
                stage.parse_authorization(value)
        parsed = stage.parse_authorization(
            f"unit-run:{self.authorization.input_hash}:{self.authorization.sha256}"
        )
        self.assertEqual(parsed, self.authorization)


if __name__ == "__main__":
    unittest.main()
