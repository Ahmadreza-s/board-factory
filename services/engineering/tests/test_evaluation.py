"""Synthetic integrity/failure fixtures; none of these are hardware observations."""

import copy
import json
import threading
import zipfile
from types import SimpleNamespace

import pytest
from board_engineering.config import ROOT, digest, file_hash, write_json
from board_engineering.evaluation import (
    PhysicalDataset,
    evaluate_intake,
    evaluate_physical,
    evaluate_simulated_feedback,
    fit_residual_channel,
    load_benchmark,
)
from board_engineering.intake import EXAMPLE_PROMPT, assess
from board_engineering.models import PromptAnswers, PromptRequest
from pydantic import ValidationError
from board_engineering.review import (
    BASELINE_PATH,
    REVIEW_PATH,
    assert_fresh_native_output,
    assert_native_unchanged,
    capture_native_baseline,
    create_review_record,
    validate_release,
    validate_review_zip,
)
from board_engineering.worker import work_one
from board_engineering.workflow import Execution


def pilot():
    return assess(PromptRequest(prompt=EXAMPLE_PROMPT)).design


def native_fixture(root):
    design = pilot().model_dump(mode="json")
    write_json(root / "design.json", design)
    (root / "electronics").mkdir()
    for extension in ("kicad_pcb", "kicad_sch", "kicad_pro"):
        (root / "electronics" / ("unit-fixture." + extension)).write_text(
            "Synthetic integrity test bytes, not a native validation fixture\n"
        )
    bundle = {"schema_version": 1, "request": {"design": design}, "files": []}
    write_json(root / "input-bundle.json", bundle)
    metadata = {
        "run_id": "unit-run",
        "attempt_id": "unit-attempt",
        "input_hash": digest(bundle),
    }
    baseline = capture_native_baseline(root, design["revision"], metadata["input_hash"])
    return design, metadata, baseline


def release_fixture(root):
    design, metadata, baseline = native_fixture(root)
    report = {
        **metadata,
        "design_revision": design["revision"],
        "engineering_approved": False,
        "physical_testing": "pending",
        "open_items": ["Synthetic unit-test fixture only"],
        "stages": {
            "native_design": {
                "erc": {"errors": 0},
                "drc": {"errors": 0, "unconnected": 0, "parity_issues": 0},
            },
            "firmware": {"status": "passed", "reproducibility": {"matched_images": 3}},
        },
    }
    write_json(root / "report.json", report)
    write_json(
        root / "requirement-coverage.json",
        [
            {
                "requirement_id": r["id"],
                "status": "pending" if r["acceptance"] == "physical_test" else "passed",
            }
            for r in design["requirements"]
        ],
    )
    files = [
        "manufacturing/bom.csv",
        "manufacturing/positions.csv",
        "manufacturing/cam-readback.json",
        "mechanical/enclosure.FCStd",
        "mechanical/tray.step",
        "mechanical/tray.stl",
        "mechanical/lid.step",
        "mechanical/lid.stl",
        "mechanical/assembly.step",
        "mechanical/source-contract.json",
        "ASSEMBLY.md",
        "BUILD.md",
        "firmware/verification.json",
        "bench/custom_pcb.record.json",
        "bench/development_board.record.json",
    ]
    for name in files:
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("Synthetic release-integrity fixture only\n")
    contract = {
        "design_revision": design["revision"],
        "geometry_hash": digest(design["geometry"]),
        "dependency_hash": digest(
            {"geometry": design["geometry"], "parts": design["parts"]}
        ),
        "source_pcb_sha256": file_hash(root / "electronics/unit-fixture.kicad_pcb"),
    }
    contract["contract_hash"] = digest(contract)
    write_json(root / "mechanical/source-contract.json", contract)
    write_json(
        root / "mechanical/verification.json",
        {
            "status": "passed",
            "critical_conflicts": 0,
            "design_revision": design["revision"],
            "contract_hash": contract["contract_hash"],
            "source_pcb_sha256": contract["source_pcb_sha256"],
        },
    )
    payload = sorted(p for p in root.rglob("*") if p.is_file())
    payload.append(create_review_record(root, metadata, payload))
    manifest = {
        "schema_version": 1,
        **metadata,
        "engineering_approved": False,
        "files": [
            {
                "path": p.relative_to(root).as_posix(),
                "bytes": p.stat().st_size,
                "sha256": file_hash(p),
            }
            for p in payload
        ],
    }
    write_json(root / "release-manifest.json", manifest)
    archive = root / "review.zip"
    with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as z:
        for path in [*payload, root / "release-manifest.json"]:
            z.write(path, path.relative_to(root).as_posix())
    return design, metadata, baseline, manifest


def rewrite_manifest_entry(root, manifest, relative):
    entry = next(item for item in manifest["files"] if item["path"] == relative)
    entry.update(
        bytes=(root / relative).stat().st_size, sha256=file_hash(root / relative)
    )
    write_json(root / "release-manifest.json", manifest)


def test_versioned_bilingual_benchmark_is_measured_deterministic_and_has_no_false_acceptance():
    result = evaluate_intake(repeats=3)
    assert result["cases"] == result["passed"] == 32
    assert result["assessments"] == 96 and result["false_acceptances"] == 0
    assert all(r["deterministic"] for r in result["results"])
    assert result["splits"]["held_out"]["cases"] > 10
    assert 0 < result["timing"]["minimum_ms"] <= result["timing"]["p95_ms"]


def test_duplicate_benchmark_ids_fail_before_measurement(tmp_path):
    source = json.loads((ROOT / "engineering/evaluation/intake-v1.json").read_text())
    source["cases"].append(source["cases"][0])
    write_json(tmp_path / "engineering/evaluation/intake-v1.json", source)
    with pytest.raises(ValueError, match="identities"):
        load_benchmark(tmp_path)


def test_wrong_expectation_cannot_be_reported_as_a_success(monkeypatch):
    benchmark, checksum = load_benchmark()
    case = benchmark.cases[0].model_copy(update={"expected_status": "unsupported"})
    changed = benchmark.model_copy(update={"cases": [case]})
    monkeypatch.setattr(
        "board_engineering.evaluation.load_benchmark", lambda root: (changed, checksum)
    )
    result = evaluate_intake(repeats=1)
    assert result["status"] == "failed" and result["false_acceptances"] == 1


@pytest.mark.parametrize(
    "mutation", ["edit", "new-file", "deleted", "design", "wrong-input", "baseline"]
)
def test_native_edits_are_preserved_and_conflicting_reuse_is_rejected(
    tmp_path, mutation
):
    design, metadata, baseline = native_fixture(tmp_path)
    assert (
        assert_native_unchanged(tmp_path, design["revision"], metadata["input_hash"])[
            "status"
        ]
        == "passed"
    )
    if mutation == "edit":
        (tmp_path / "electronics/unit-fixture.kicad_pcb").write_text(
            "Operator edit must survive\n"
        )
    elif mutation == "new-file":
        (tmp_path / "electronics/extra.kicad_sch").write_text("New native product\n")
    elif mutation == "deleted":
        (tmp_path / "electronics/unit-fixture.kicad_sch").unlink()
    elif mutation == "design":
        design["title"] = "Different accepted design"
        write_json(tmp_path / "design.json", design)
    elif mutation == "wrong-input":
        metadata["input_hash"] = "b" * 64
    else:
        with (tmp_path / BASELINE_PATH).open("a") as f:
            f.write(" ")
    with pytest.raises(ValueError):
        assert_native_unchanged(
            tmp_path, design["revision"], metadata["input_hash"], baseline["sha256"]
        )
    with pytest.raises(ValueError, match="overwritten"):
        assert_fresh_native_output(tmp_path)
    if mutation == "edit":
        assert (
            tmp_path / "electronics/unit-fixture.kicad_pcb"
        ).read_text() == "Operator edit must survive\n"


def test_review_and_zip_bind_complete_payload_with_pending_human_and_physical_status(
    tmp_path,
):
    design, metadata, _, manifest = release_fixture(tmp_path)
    result = validate_release(
        tmp_path,
        expected_revision=design["revision"],
        expected_input_hash=metadata["input_hash"],
    )
    assert result["payload_files"] == len(manifest["files"])
    assert (
        result["physical_testing"] == "pending"
        and result["engineering_approved"] is False
    )
    assert (
        validate_review_zip(
            tmp_path / "review.zip",
            expected_zip_sha256=file_hash(tmp_path / "review.zip"),
        )["status"]
        == "passed"
    )
    with pytest.raises(ValueError, match="recorded artifact hash"):
        validate_review_zip(tmp_path / "review.zip", expected_zip_sha256="0" * 64)
    with pytest.raises(ValueError, match="another design"):
        validate_release(tmp_path, expected_revision="obsolete-revision")


@pytest.mark.parametrize(
    "mutation",
    [
        "bytes",
        "new-manifest",
        "approval",
        "physical",
        "traversal",
        "missing",
        "wrong-input",
    ],
)
def test_post_review_changes_cannot_silently_keep_valid_review(tmp_path, mutation):
    _, _, _, manifest = release_fixture(tmp_path)
    if mutation in ("bytes", "new-manifest"):
        (tmp_path / "mechanical/tray.step").write_text("Changed geometry\n")
        if mutation == "new-manifest":
            rewrite_manifest_entry(tmp_path, manifest, "mechanical/tray.step")
    elif mutation in ("approval", "physical"):
        record = json.loads((tmp_path / REVIEW_PATH).read_text())
        if mutation == "approval":
            record.update(
                status="approved", engineering_approved=True, reviewer="invented"
            )
        else:
            record["physical_testing"] = "passed"
        write_json(tmp_path / REVIEW_PATH, record)
        rewrite_manifest_entry(tmp_path, manifest, REVIEW_PATH)
    elif mutation == "traversal":
        manifest["files"][0]["path"] = "../external-file"
        write_json(tmp_path / "release-manifest.json", manifest)
    elif mutation == "missing":
        (tmp_path / "firmware/verification.json").unlink()
    else:
        manifest["input_hash"] = "b" * 64
        write_json(tmp_path / "release-manifest.json", manifest)
    with pytest.raises(ValueError):
        validate_release(tmp_path)


@pytest.mark.parametrize("mutation", ["extra", "duplicate", "traversal", "payload"])
def test_archive_inventory_or_byte_tampering_is_rejected_without_extracting(
    tmp_path, mutation
):
    release_fixture(tmp_path)
    original = tmp_path / "review.zip"
    changed = tmp_path / "changed.zip"
    with zipfile.ZipFile(original) as source, zipfile.ZipFile(changed, "w") as target:
        for name in source.namelist():
            data = source.read(name)
            if mutation == "payload" and name == "mechanical/tray.step":
                data = b"Wrong native geometry"
            target.writestr(name, data)
        if mutation == "extra":
            target.writestr("unlisted-data.txt", b"extra")
        elif mutation == "duplicate":
            with pytest.warns(UserWarning, match="Duplicate name"):
                target.writestr("design.json", b"duplicate")
        elif mutation == "traversal":
            target.writestr("../outside.txt", b"escape")
    with pytest.raises(ValueError):
        validate_review_zip(changed)
    assert not (tmp_path.parent / "outside.txt").exists()


def test_real_deadline_failure_resume_retains_frozen_revision_and_quarantines_partial_output(
    store, registry, request_model
):
    from board_engineering.registry import verify_snapshot

    class ExpiredExecution(Execution):
        def run(self):
            (self.out / "partial-native.kicad_pcb").write_text("incomplete attempt")
            self.started -= self.job["request"]["timeout_seconds"] + 1
            self.check()  # Exercise the actual deadline/lease publication path with a controlled clock.

    request = request_model.model_copy(update={"timeout_seconds": 1})
    accepted, _ = store.create(
        request.model_dump(mode="json"),
        registry.bundle(request),
        reviewer="Test operator",
    )
    assert work_one(
        store, "deadline-fixture", threading.Event(), executor=ExpiredExecution
    )
    failed = store.get(accepted["id"])
    assert failed["status"] == "failed" and "deadline exceeded" in failed["error"]
    assert failed["result"] is None and failed["engineering_approved"] is False
    assert all(
        a["attempt_id"] == failed["attempts"][0]["id"] for a in failed["artifacts"]
    )
    store.resume(failed["id"])
    new = store.claim("resumed-fixture")
    assert (
        new["attempt_id"] != failed["attempts"][0]["id"]
        and new["input_hash"] == failed["input_hash"]
    )
    inputs = store.settings.data / "runs" / failed["id"] / "inputs"
    assert (
        verify_snapshot(inputs, new["input_hash"])["request"]["design"]["revision"]
        == failed["design_revision"]
    )
    store.cancel(failed["id"])
    store.finish(new, "succeeded", result=None)
    assert store.get(failed["id"])["status"] == "cancelled"


def test_heldout_residual_math_uses_training_only_and_does_not_apply_coefficients():
    # Numerically exact synthetic data only. No physical unit or measurement is asserted.
    train = [
        SimpleNamespace(raw=r, measured_mv=0.98 * r * 3300 / 4095 + 12)
        for r in (100, 1000, 3000)
    ]
    heldout = [
        SimpleNamespace(raw=r, measured_mv=0.98 * r * 3300 / 4095 + 12)
        for r in (500, 1500, 2500)
    ]
    result = fit_residual_channel(train, heldout, 0)
    assert result["gain"] == pytest.approx(0.98) and result[
        "offset_mv"
    ] == pytest.approx(12)
    assert result["fitted_held_out_mae_mv"] < 1e-9
    changed = copy.deepcopy(heldout)
    changed[0].measured_mv += 100
    second = fit_residual_channel(train, changed, 0)
    assert second["gain"] == result["gain"] and second["fitted_held_out_mae_mv"] > 30
    assert (
        evaluate_physical()["status"] == "pending"
        and not evaluate_physical()["coefficients_applied"]
    )


def test_virtual_adc_population_exposes_transfer_failure_without_training_leakage():
    design = assess(
        PromptRequest(
            prompt=EXAMPLE_PROMPT,
            answers=PromptAnswers(
                adc_channels=2, pin_assignments={"adc0": "PA1", "adc1": "PA0"}
            ),
        )
    ).design
    result = evaluate_simulated_feedback(design)
    assert result == evaluate_simulated_feedback(design)
    assert result["design_revision"] == design.revision
    assert result["channel_mapping"] == [
        {"logical_channel": 0, "physical_adc_channel": 1},
        {"logical_channel": 1, "physical_adc_channel": 0},
    ]
    calibration_ids = {unit["virtual_unit_id"] for unit in result["calibration_units"]}
    similar, shifted = result["scenarios"]
    similar_ids = {unit["virtual_unit_id"] for unit in similar["held_out_units"]}
    shifted_ids = {unit["virtual_unit_id"] for unit in shifted["held_out_units"]}
    assert len(calibration_ids | similar_ids | shifted_ids) == 6
    for near, far in zip(similar["channels"], shifted["channels"], strict=True):
        assert near["fitted_calibration_mae_mv"] < near["nominal_calibration_mae_mv"]
        assert near["gain"] == far["gain"] and near["offset_mv"] == far["offset_mv"]
        assert near["fitted_held_out_mae_mv"] < near["nominal_held_out_mae_mv"]
        assert far["fitted_held_out_mae_mv"] > far["nominal_held_out_mae_mv"]
        assert near["calibration_points"] == 16 and near["held_out_points"] == 18


def test_simulated_feedback_cannot_substitute_for_measured_data(tmp_path):
    design = pilot()
    result = evaluate_simulated_feedback(design)
    assert result["status"] == "simulated"
    assert not result["physical_evidence"] and not result["coefficients_applied"]
    path = tmp_path / "modeled.json"
    write_json(path, result)
    with pytest.raises(ValidationError):
        evaluate_physical(path, design=design, firmware_hash="a" * 64)
    assert evaluate_physical()["custom_pcb_units"] == 0


def test_simulation_respects_declared_adc_input_maximum_and_code_span():
    design = pilot()
    adc = next(r for r in design.requirements if r.id == "REQ-ADC")
    adc.maximum = 1.8
    result = evaluate_simulated_feedback(design)
    assert result["input_max_mv"] == 1800
    assert all(
        0 <= obs["modeled_input_mv"] <= 1800 and 0 <= obs["raw_code"] <= 4095
        for unit in result["calibration_units"]
        for obs in unit["observations"]
    )
    adc.maximum = 0.00005
    with pytest.raises(ValueError, match="within-unit ADC code span"):
        evaluate_simulated_feedback(design)


def physical_dataset_fixture(design):
    sample = {
        "channel": 0,
        "raw": 100,
        "measured_mv": 100.0,
        "instrument_id": "unit-test-only",
        "evidence_path": "missing-scoped-evidence.json",
        "evidence_sha256": "a" * 64,
        "raw_observation_id": "adc0.point0.raw",
        "voltage_observation_id": "adc0.point0.voltage",
    }
    return {
        "schema_version": 1,
        "dataset_id": "unit-test-not-hardware",
        "board_kind": "custom_pcb",
        "design_revision": design.revision,
        "firmware_sha256": "a" * 64,
        "units": [
            {
                "unit_serial": f"synthetic-{i}",
                "split": "calibration" if i < 2 else "held_out",
                "bench_record_path": "missing-record.json",
                "samples": [sample] * 3,
            }
            for i in range(3)
        ],
    }


@pytest.mark.parametrize(
    "mutation",
    [
        "revision",
        "binary",
        "duplicate-unit",
        "no-heldout",
        "development-board",
        "missing-record",
    ],
)
def test_physical_feedback_cannot_accept_stale_development_or_unsplit_data(
    tmp_path, mutation
):
    design = pilot()
    data = physical_dataset_fixture(design)
    if mutation == "revision":
        data["design_revision"] = "obsolete-board"
    elif mutation == "binary":
        data["firmware_sha256"] = "b" * 64
    elif mutation == "duplicate-unit":
        data["units"][2]["unit_serial"] = data["units"][0]["unit_serial"]
    elif mutation == "no-heldout":
        data["units"][2]["split"] = "calibration"
    elif mutation == "development-board":
        data["board_kind"] = "development_board"
    path = tmp_path / "physical.json"
    write_json(path, data)
    with pytest.raises(ValueError):
        evaluate_physical(path, design=design, firmware_hash="a" * 64)


def test_checked_in_physical_dataset_schema_matches_its_validator():
    source = json.loads(
        (ROOT / "engineering/evaluation/physical-v1.schema.json").read_text()
    )
    assert source == PhysicalDataset.model_json_schema()
