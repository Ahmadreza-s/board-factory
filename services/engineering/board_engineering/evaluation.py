"""Measured prompt evaluation and revision-bound, held-out physical feedback."""

import json
import math
import statistics
import time
import zipfile
from datetime import datetime
from pathlib import Path
from typing import Literal

from pydantic import Field, model_validator

from .bench import validate_record
from .config import ROOT, digest, file_hash, now
from .intake import assess
from .models import (
    BenchEvidenceManifest,
    Contract,
    Digest,
    Finite,
    Identifier,
    PromptRequest,
)
from .review import validate_review_zip


class BenchmarkCase(Contract):
    id: Identifier
    split: Literal["development", "held_out"]
    expected_status: Literal["ready", "needs_clarification", "unsupported"]
    request: PromptRequest
    expected_spec: dict[str, object]


class IntakeBenchmark(Contract):
    schema_version: Literal[1]
    benchmark_id: Identifier
    revision: str
    scope: str
    cases: list[BenchmarkCase] = Field(min_length=1)


class PhysicalSample(Contract):
    channel: int = Field(ge=0, le=1)
    raw: int = Field(ge=0, le=4095)
    measured_mv: Finite = Field(ge=0, le=3000)
    instrument_id: str = Field(min_length=1)
    evidence_path: str = Field(min_length=1)
    evidence_sha256: Digest
    raw_observation_id: Identifier
    voltage_observation_id: Identifier

    @model_validator(mode="after")
    def scoped_channel(self):
        if (
            not self.raw_observation_id.startswith(f"adc{self.channel}.")
            or not self.raw_observation_id.endswith(".raw")
            or self.voltage_observation_id != self.raw_observation_id[:-4] + ".voltage"
        ):
            raise ValueError(
                "Physical sample observation identities must bind the same logical ADC channel/point"
            )
        return self


class PhysicalUnit(Contract):
    unit_serial: str = Field(min_length=1)
    split: Literal["calibration", "held_out"]
    bench_record_path: str = Field(min_length=1)
    samples: list[PhysicalSample] = Field(min_length=3)


class PhysicalDataset(Contract):
    schema_version: Literal[1]
    dataset_id: Identifier
    board_kind: Literal["custom_pcb"]
    design_revision: Identifier
    firmware_sha256: Digest
    units: list[PhysicalUnit] = Field(min_length=3)


def load_benchmark(root=ROOT):
    path = root / "engineering/evaluation/intake-v1.json"
    benchmark = IntakeBenchmark.model_validate_json(path.read_text())
    ids = [case.id for case in benchmark.cases]
    if len(set(ids)) != len(ids):
        raise ValueError("Benchmark case identities are not unique")
    return benchmark, file_hash(path)


def _timings(samples):
    ordered = sorted(samples)
    return {
        "minimum_ms": ordered[0],
        "median_ms": statistics.median(ordered),
        "p95_ms": ordered[max(0, math.ceil(len(ordered) * 0.95) - 1)],
        "maximum_ms": ordered[-1],
    }


def evaluate_intake(root=ROOT, repeats=3):
    if not 1 <= repeats <= 20:
        raise ValueError("Intake evaluation repeats must be 1–20")
    benchmark, benchmark_hash = load_benchmark(root)
    inputs = [
        root / "services/engineering/board_engineering" / name
        for name in ("intake.py", "models.py", "pilot_model.py")
    ]
    inputs += [
        root / "engineering/pilot-profile.json",
        root / "engineering/library/v1/assets.json",
    ]
    before = {p.relative_to(root).as_posix(): file_hash(p) for p in inputs}
    rows = []
    all_times = []
    for case in benchmark.cases:
        elapsed, identities = [], []
        answers = []
        for _ in range(repeats):
            started = time.perf_counter_ns()
            result = assess(case.request, root)
            ms = (time.perf_counter_ns() - started) / 1e6
            elapsed.append(ms)
            all_times.append(ms)
            answer = result.model_dump(mode="json")
            answers.append(answer)
            identities.append(digest(answer))
        final = answers[-1]
        spec = final.get("spec")
        expected_spec = all(
            spec is not None and spec.get(k) == v for k, v in case.expected_spec.items()
        )
        exact_status = final["status"] == case.expected_status
        deterministic = len(set(identities)) == 1
        ready_is_complete = (final["design"] is not None) == (
            final["status"] == "ready"
        )
        rows.append(
            {
                "case_id": case.id,
                "split": case.split,
                "expected_status": case.expected_status,
                "actual_status": final["status"],
                "passed": exact_status
                and expected_spec
                and deterministic
                and ready_is_complete,
                "deterministic": deterministic,
                "assessment_digest": identities[-1],
                "request_digest": digest(case.request.model_dump(mode="json")),
                "spec_assertions_passed": expected_spec,
                "facts": len(final["facts"]),
                "blocking_questions": [q["field"] for q in final["questions"]],
                "design_revision": final["design"]["revision"]
                if final["design"]
                else None,
                "timing": _timings(elapsed),
            }
        )
    if before != {p.relative_to(root).as_posix(): file_hash(p) for p in inputs}:
        raise ValueError(
            "Intake implementation changed during the benchmark; rerun on frozen sources"
        )
    summaries = {}
    for split in ("development", "held_out"):
        selected = [r for r in rows if r["split"] == split]
        summaries[split] = {
            "cases": len(selected),
            "passed": sum(r["passed"] for r in selected),
        }
    false_acceptances = sum(
        r["actual_status"] == "ready" and r["expected_status"] != "ready" for r in rows
    )
    passed = sum(row["passed"] for row in rows)
    return {
        "status": "passed" if passed == len(rows) else "failed",
        "checked_at": now(),
        "benchmark_id": benchmark.benchmark_id,
        "benchmark_revision": benchmark.revision,
        "benchmark_sha256": benchmark_hash,
        "implementation_files": before,
        "implementation_scope": "Bounded deterministic bilingual intake, not general circuit design or LLM model accuracy",
        "cases": len(rows),
        "repeats_per_case": repeats,
        "assessments": len(all_times),
        "passed": passed,
        "failed": len(rows) - passed,
        "false_acceptances": false_acceptances,
        "splits": summaries,
        "timing": _timings(all_times),
        "results": rows,
        "held_out_scope": "Prompt cases only; no physical unit was synthesized as evidence",
    }


def evaluate_packages(acceptance_path):
    acceptance_path = Path(acceptance_path)
    record = json.loads(acceptance_path.read_text())
    runs = record.get("supported_runs", [])
    if not runs:
        raise ValueError("Acceptance evidence contains no completed supported runs")
    result = []
    for run in runs:
        if run["status"] != "succeeded":
            raise ValueError(
                "Failed or incomplete run cannot be benchmarked as a successful package"
            )
        artifact = next(
            (a for a in run["artifacts"] if a["path"].endswith("/review.zip")), None
        )
        if artifact is None:
            raise ValueError("Successful run lacks an indexed review archive")
        relative = Path(artifact["path"])
        if relative.is_absolute() or ".." in relative.parts:
            raise ValueError("Acceptance artifact path escapes the run directory")
        archive = acceptance_path.parent / relative
        validation = validate_review_zip(
            archive,
            expected_revision=run["design_revision"],
            expected_input_hash=run["input_hash"],
            expected_zip_sha256=artifact["sha256"],
        )
        with zipfile.ZipFile(archive) as package:
            report = json.loads(package.read("report.json"))
            repairs = json.loads(package.read("repair-history.json"))
            firmware = json.loads(package.read("firmware/verification.json"))
        attempts = []
        for attempt in run["attempts"]:
            duration = None
            if attempt["finished_at"]:
                duration = (
                    datetime.fromisoformat(attempt["finished_at"])
                    - datetime.fromisoformat(attempt["started_at"])
                ).total_seconds()
                if duration < 0:
                    raise ValueError("Run attempt timing is inconsistent")
            attempts.append(
                {
                    "number": attempt["number"],
                    "status": attempt["status"],
                    "elapsed_s": duration,
                }
            )
        result.append(
            {
                "run_id": run["id"],
                "design_revision": run["design_revision"],
                "input_hash": run["input_hash"],
                "archive": validation,
                "attempts": attempts,
                "routing_attempts": len(repairs["attempts"]),
                "routing_rules_relaxed": repairs["rules_relaxed"],
                "native": report["stages"]["native_design"],
                "firmware_bytes": firmware["binary_bytes"],
                "firmware_reproducibility": firmware["reproducibility"],
                "mechanics": report["stages"].get("mechanics"),
                "physical_testing": report["physical_testing"],
            }
        )
    return {
        "status": "passed",
        "source_acceptance_sha256": file_hash(acceptance_path),
        "runs": result,
        "physical_execution_claimed": False,
    }


def _evidence(root, relative, checksum=None):
    path = Path(relative)
    if path.is_absolute() or ".." in path.parts:
        raise ValueError("Physical dataset evidence escapes its directory")
    path = root / path
    if (
        path.is_symlink()
        or not path.resolve().is_relative_to(root.resolve())
        or not path.is_file()
    ):
        raise ValueError("Physical dataset evidence is missing or unbounded")
    if checksum is not None and file_hash(path) != checksum:
        raise ValueError("Physical sample evidence hash mismatch")
    return path


def evaluate_physical(dataset_path=None, *, design=None, firmware_hash=None):
    if dataset_path is None:
        return {
            "status": "pending",
            "custom_pcb_units": 0,
            "held_out_units": 0,
            "reason": "No revision-bound measured custom-PCB dataset supplied",
            "coefficients_applied": False,
        }
    if design is None or firmware_hash is None:
        raise ValueError(
            "Physical evaluation requires the exact design and firmware hash"
        )
    dataset_path = Path(dataset_path)
    dataset = PhysicalDataset.model_validate_json(dataset_path.read_text())
    if (
        dataset.design_revision != design.revision
        or dataset.firmware_sha256 != firmware_hash
    ):
        raise ValueError("Physical dataset belongs to another design/firmware revision")
    serials = [unit.unit_serial for unit in dataset.units]
    if len(set(serials)) != len(serials):
        raise ValueError(
            "A physical unit cannot occur in both calibration and held-out splits"
        )
    training = [u for u in dataset.units if u.split == "calibration"]
    heldout = [u for u in dataset.units if u.split == "held_out"]
    if len(training) < 2 or not heldout:
        raise ValueError(
            "Physical feedback needs at least two calibration units and one distinct held-out unit"
        )
    channels = {
        s.adc_channel for s in design.firmware.signals if s.adc_channel is not None
    }
    # Dataset channels are logical channel indices, independent of swapped GPIO ADC channels.
    channels = set(range(len(channels)))
    for unit in dataset.units:
        path = _evidence(dataset_path.parent, unit.bench_record_path)
        record = validate_record(
            json.loads(path.read_text()), design, firmware_hash, path.parent
        )
        if (
            record.status != "complete"
            or record.board_kind != "custom_pcb"
            or record.unit_serial != unit.unit_serial
        ):
            raise ValueError(
                "Physical dataset needs complete, same-unit custom-PCB bench records"
            )
        if {s.channel for s in unit.samples} != channels:
            raise ValueError("Physical dataset omits a logical ADC channel")
        for channel in channels:
            samples = [s for s in unit.samples if s.channel == channel]
            if len({s.measured_mv for s in samples}) < 3:
                raise ValueError(
                    "Each physical channel needs at least three independent input levels"
                )
        for sample in unit.samples:
            evidence_path = _evidence(
                dataset_path.parent, sample.evidence_path, sample.evidence_sha256
            )
            evidence = BenchEvidenceManifest.model_validate_json(
                evidence_path.read_text()
            )
            if evidence.identity.model_dump(mode="json") != {
                "board_kind": "custom_pcb",
                "unit_serial": unit.unit_serial,
                "design_revision": design.revision,
                "firmware_sha256": firmware_hash,
            }:
                raise ValueError(
                    "Physical sample evidence is scoped to another unit/revision/firmware"
                )
            raw = next(
                (o for o in evidence.observations if o.id == sample.raw_observation_id),
                None,
            )
            voltage = next(
                (
                    o
                    for o in evidence.observations
                    if o.id == sample.voltage_observation_id
                ),
                None,
            )
            if (
                raw is None
                or voltage is None
                or raw.unit != "1"
                or raw.observed != sample.raw
                or voltage.unit != "V"
                or voltage.instrument_id != sample.instrument_id
                or not math.isclose(
                    voltage.observed * 1000, sample.measured_mv, abs_tol=1e-9
                )
            ):
                raise ValueError(
                    "Physical sample numbers differ from their scoped raw/voltage observations"
                )
            for raw_file in evidence.raw_files:
                raw_path = _evidence(
                    evidence_path.parent, raw_file.path, raw_file.sha256
                )
                if raw_path.suffix == ".json":
                    captured = json.loads(raw_path.read_text())
                    if (
                        isinstance(captured, dict)
                        and "identity" in captured
                        and captured["identity"]
                        != evidence.identity.model_dump(mode="json")
                    ):
                        raise ValueError(
                            "Physical point raw capture is scoped to another board/unit/revision/firmware"
                        )
    results = []
    for channel in sorted(channels):
        train = [s for u in training for s in u.samples if s.channel == channel]
        test = [s for u in heldout for s in u.samples if s.channel == channel]
        results.append(fit_residual_channel(train, test, channel))
    return {
        "status": "evaluated",
        "dataset_sha256": file_hash(dataset_path),
        "design_revision": design.revision,
        "firmware_sha256": firmware_hash,
        "custom_pcb_units": len(dataset.units),
        "calibration_units": len(training),
        "held_out_units": len(heldout),
        "channels": results,
        "coefficients_applied": False,
        "scope": "Measured residual evaluation only; proposed coefficients are not firmware changes or engineering approval",
    }


def fit_residual_channel(train, heldout, channel):
    """Pure numerical fit; callers validate physical identities before using real data."""
    if len(train) < 2 or not heldout:
        raise ValueError("Residual evaluation needs training and held-out samples")
    x = [s.raw * 3300 / 4095 for s in train]
    y = [s.measured_mv for s in train]
    mean_x, mean_y = statistics.mean(x), statistics.mean(y)
    denominator = sum((value - mean_x) ** 2 for value in x)
    if denominator <= 0:
        raise ValueError("Physical calibration data have no usable raw-code span")
    gain = (
        sum((a - mean_x) * (b - mean_y) for a, b in zip(x, y, strict=True))
        / denominator
    )
    offset = mean_y - gain * mean_x
    before = [s.raw * 3300 / 4095 - s.measured_mv for s in heldout]
    after = [gain * s.raw * 3300 / 4095 + offset - s.measured_mv for s in heldout]
    return {
        "channel": channel,
        "gain": gain,
        "offset_mv": offset,
        "calibration_points": len(train),
        "held_out_points": len(heldout),
        "nominal_held_out_mae_mv": statistics.mean(abs(v) for v in before),
        "fitted_held_out_mae_mv": statistics.mean(abs(v) for v in after),
        "nominal_held_out_max_abs_mv": max(abs(v) for v in before),
        "fitted_held_out_max_abs_mv": max(abs(v) for v in after),
    }
