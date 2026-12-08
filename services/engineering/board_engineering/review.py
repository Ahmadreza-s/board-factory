"""Revision-bound native edit guards and self-consistent prototype release review.

Generated review records describe automated evidence and remain pending human review.
They deliberately cannot set engineering approval. The review binds the payload file
table; the final manifest in turn binds the review record, avoiding a hash cycle.
"""

import hashlib
import json
import re
import stat
import zipfile
from pathlib import Path, PurePosixPath

from .config import digest, file_hash, write_json

REVIEW_PATH = "review/review-record.json"
BASELINE_PATH = "verification/native-baseline.json"
DIGEST_PATTERN = re.compile(r"[a-f0-9]{64}")
IDENTITY_KEYS = ("run_id", "attempt_id", "input_hash")


def _relative(value):
    if not isinstance(value, str) or not value or "\\" in value:
        raise ValueError("Invalid release file path")
    path = PurePosixPath(value)
    if (
        path.is_absolute()
        or any(p in ("", ".", "..") for p in path.parts)
        or path.as_posix() != value
    ):
        raise ValueError("Release paths must be normalized bounded relative names")
    return value


def _bounded(root, relative):
    relative = _relative(relative)
    path = root / relative
    if (
        path.is_symlink()
        or not path.resolve().is_relative_to(root.resolve())
        or not path.is_file()
    ):
        raise ValueError(f"Missing, linked or unbounded release file: {relative}")
    return path


def _file_table(root, paths):
    records = []
    for path in paths:
        relative = _relative(Path(path).relative_to(root).as_posix())
        checked = _bounded(root, relative)
        records.append(
            {
                "path": relative,
                "bytes": checked.stat().st_size,
                "sha256": file_hash(checked),
            }
        )
    if len({r["path"] for r in records}) != len(records):
        raise ValueError("Duplicate release file identity")
    return sorted(records, key=lambda r: r["path"])


def assert_fresh_native_output(out):
    """Never regenerate into a native output directory from an earlier edit/attempt."""
    if (out / "electronics").exists():
        raise ValueError(
            "Existing native output would be overwritten; preserve edits and create a new isolated attempt"
        )


def capture_native_baseline(out, revision, input_hash):
    path = out / BASELINE_PATH
    if path.exists():
        raise ValueError("Native baseline already exists; it cannot be overwritten")
    native = out / "electronics"
    if (
        not native.is_dir()
        or not list(native.glob("*.kicad_pcb"))
        or not list(native.glob("*.kicad_sch"))
    ):
        raise ValueError("Cannot freeze missing native schematic/PCB products")
    table = _file_table(out, [p for p in native.rglob("*") if p.is_file()])
    design = json.loads((out / "design.json").read_text())
    if design["revision"] != revision or not DIGEST_PATTERN.fullmatch(input_hash):
        raise ValueError("Native baseline identity differs from accepted inputs")
    write_json(
        path,
        {
            "schema_version": 1,
            "design_revision": revision,
            "input_hash": input_hash,
            "design_sha256": file_hash(out / "design.json"),
            "files": table,
        },
    )
    return {
        "path": BASELINE_PATH,
        "sha256": file_hash(path),
        "native_files": len(table),
    }


def assert_native_unchanged(out, revision, input_hash, expected_baseline_hash=None):
    path = _bounded(out, BASELINE_PATH)
    if expected_baseline_hash is not None and file_hash(path) != expected_baseline_hash:
        raise ValueError("Native baseline record was modified after validation")
    record = json.loads(path.read_text())
    if (
        record.get("design_revision") != revision
        or record.get("input_hash") != input_hash
    ):
        raise ValueError("Native baseline belongs to another design or accepted input")
    if record.get("design_sha256") != file_hash(out / "design.json"):
        raise ValueError("Shared design changed after native validation")
    current = _file_table(
        out, [p for p in (out / "electronics").rglob("*") if p.is_file()]
    )
    if current != record.get("files"):
        before = {item["path"]: item for item in record.get("files", [])}
        after = {item["path"]: item for item in current}
        changed = sorted(
            name
            for name in set(before) | set(after)
            if before.get(name) != after.get(name)
        )
        raise ValueError(
            "Native edits conflict with accepted outputs; preserve them and create a reviewed revision: "
            + ", ".join(changed[:10])
        )
    return {
        "status": "passed",
        "native_files": len(current),
        "baseline_sha256": file_hash(path),
    }


def _identity(metadata):
    identity = {key: metadata[key] for key in IDENTITY_KEYS}
    if (
        not DIGEST_PATTERN.fullmatch(identity["input_hash"])
        or not identity["run_id"]
        or not identity["attempt_id"]
    ):
        raise ValueError("Release identity is incomplete")
    return identity


def _payload_digest(metadata, table):
    return digest(
        {
            "identity": _identity(metadata),
            "files": sorted(table, key=lambda i: i["path"]),
        }
    )


def _mechanical_identity(read_bytes, names, design):
    contract = json.loads(read_bytes("mechanical/source-contract.json"))
    verification = json.loads(read_bytes("mechanical/verification.json"))
    boards = [
        name
        for name in names
        if name.startswith("electronics/") and name.endswith(".kicad_pcb")
    ]
    if len(boards) != 1:
        raise ValueError("Prototype mechanics must bind one exact native PCB")
    computed = digest({k: v for k, v in contract.items() if k != "contract_hash"})
    dependency = digest({"geometry": design["geometry"], "parts": design["parts"]})
    if (
        contract.get("design_revision") != design["revision"]
        or contract.get("geometry_hash") != digest(design["geometry"])
        or contract.get("dependency_hash") != dependency
        or contract.get("source_pcb_sha256")
        != hashlib.sha256(read_bytes(boards[0])).hexdigest()
        or contract.get("contract_hash") != computed
        or verification.get("design_revision") != design["revision"]
        or verification.get("contract_hash") != computed
        or verification.get("source_pcb_sha256") != contract.get("source_pcb_sha256")
        or verification.get("status") != "passed"
        or verification.get("critical_conflicts") != 0
    ):
        raise ValueError(
            "Mechanical outputs belong to stale or conflicting board/geometry inputs"
        )
    return computed


def create_review_record(out, metadata, files):
    """Return the new review path; append it to the manifest's payload file list."""
    out = Path(out)
    identity = _identity(metadata)
    design = json.loads((out / "design.json").read_text())
    report = json.loads((out / "report.json").read_text())
    if report.get("design_revision") != design["revision"] or any(
        report.get(k) != v for k, v in identity.items()
    ):
        raise ValueError("Run report/review/model identities disagree")
    if (
        report.get("engineering_approved") is not False
        or report.get("physical_testing") != "pending"
    ):
        raise ValueError(
            "Generated software review cannot claim physical or engineering approval"
        )
    native = report["stages"]["native_design"]
    if (
        native["erc"]["errors"]
        or native["drc"]["errors"]
        or native["drc"].get("unconnected", 0)
        or native["drc"].get("parity_issues", 0)
    ):
        raise ValueError("Unresolved native findings block prototype review")
    coverage = json.loads((out / "requirement-coverage.json").read_text())
    if len({c["requirement_id"] for c in coverage}) != len(coverage) or {
        c["requirement_id"] for c in coverage
    } != {r["id"] for r in design["requirements"]}:
        raise ValueError("Review requires complete, unique requirement coverage")
    physical = {
        r["id"] for r in design["requirements"] if r["acceptance"] == "physical_test"
    }
    if any(
        c["status"] != ("pending" if c["requirement_id"] in physical else "passed")
        for c in coverage
    ):
        raise ValueError(
            "Unresolved software requirements or invented physical passes block review"
        )
    native_guard = assert_native_unchanged(
        out, design["revision"], identity["input_hash"]
    )
    required = {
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
        "mechanical/verification.json",
        "ASSEMBLY.md",
        "BUILD.md",
        "firmware/verification.json",
        "bench/custom_pcb.record.json",
        "bench/development_board.record.json",
    }
    table = _file_table(out, files)
    names = {r["path"] for r in table}
    if (
        REVIEW_PATH in names
        or "release-manifest.json" in names
        or "review.zip" in names
    ):
        raise ValueError(
            "Review payload must exclude its own record, final manifest and archive"
        )
    if required - names:
        raise ValueError(
            "Prototype package is incomplete: " + ", ".join(sorted(required - names))
        )
    mechanical_hash = _mechanical_identity(
        lambda name: _bounded(out, name).read_bytes(), names, design
    )
    firmware = report["stages"]["firmware"]
    if (
        firmware.get("status") != "passed"
        or firmware.get("reproducibility", {}).get("matched_images") != 3
    ):
        raise ValueError("Target firmware lacks verified reproducible images")
    path = out / REVIEW_PATH
    if path.exists():
        raise ValueError("An existing engineering review record cannot be overwritten")
    record = {
        "schema_version": 1,
        **identity,
        "design_revision": design["revision"],
        "status": "pending_engineering_review",
        "engineering_approved": False,
        "physical_testing": "pending",
        "payload_digest": _payload_digest(identity, table),
        "payload_files": len(table),
        "automated_checks": {
            "native_errors": 0,
            "native_edit_guard": native_guard,
            "software_requirements_passed": len(coverage) - len(physical),
            "physical_requirements_pending": sorted(physical),
            "mechanical_critical_conflicts": 0,
            "mechanical_contract_hash": mechanical_hash,
            "firmware_matched_images": 3,
            "prototype_files_complete": True,
        },
        "reviewer": None,
        "reviewed_at": None,
        "open_items": report["open_items"],
        "scope": "Automated prototype package checks only. Human engineering review, actual mechanical fit and physical measurements remain open.",
    }
    write_json(path, record)
    return path


def _validate_table(table):
    if not isinstance(table, list) or not table:
        raise ValueError("Empty or missing release file table")
    names = set()
    for item in table:
        name = _relative(item["path"])
        if name in names or name in ("release-manifest.json", "review.zip"):
            raise ValueError("Duplicate/self-referencing release manifest entry")
        names.add(name)
        if (
            type(item.get("bytes")) is not int
            or item["bytes"] < 0
            or not DIGEST_PATTERN.fullmatch(item.get("sha256", ""))
        ):
            raise ValueError("Invalid release file size or SHA-256")
    if (
        not {
            "design.json",
            "report.json",
            "input-bundle.json",
            REVIEW_PATH,
            BASELINE_PATH,
        }
        <= names
    ):
        raise ValueError(
            "Release manifest omits required identity/review/native-baseline files"
        )
    return names


def _validate_review(
    manifest, read_bytes, expected_revision=None, expected_input_hash=None
):
    if (
        manifest.get("schema_version") != 1
        or manifest.get("engineering_approved") is not False
    ):
        raise ValueError("Unreviewed release cannot claim engineering approval")
    identity = _identity(manifest)
    if expected_input_hash and identity["input_hash"] != expected_input_hash:
        raise ValueError("Release belongs to another accepted input")
    design = json.loads(read_bytes("design.json"))
    if expected_revision and design["revision"] != expected_revision:
        raise ValueError("Release belongs to another design revision")
    report = json.loads(read_bytes("report.json"))
    if report.get("design_revision") != design["revision"] or any(
        report.get(k) != v for k, v in identity.items()
    ):
        raise ValueError("Release report/design identity differs from its manifest")
    if (
        report.get("engineering_approved") is not False
        or report.get("physical_testing") != "pending"
    ):
        raise ValueError("Generated release claims approval or physical completion")
    record = json.loads(read_bytes(REVIEW_PATH))
    if (
        record.get("status") != "pending_engineering_review"
        or record.get("engineering_approved") is not False
    ):
        raise ValueError("Generated review status was altered")
    if record.get("design_revision") != design["revision"] or any(
        record.get(k) != v for k, v in identity.items()
    ):
        raise ValueError("Review belongs to another input/design revision")
    if (
        record.get("physical_testing") != "pending"
        or record.get("reviewer") is not None
        or record.get("reviewed_at") is not None
    ):
        raise ValueError("Generated review contains an invented physical/human review")
    payload = [entry for entry in manifest["files"] if entry["path"] != REVIEW_PATH]
    if record.get("payload_digest") != _payload_digest(identity, payload) or record.get(
        "payload_files"
    ) != len(payload):
        raise ValueError(
            "Payload changed after the engineering review record was created"
        )
    bundle = json.loads(read_bytes("input-bundle.json"))
    if (
        digest(bundle) != identity["input_hash"]
        or bundle["request"]["design"] != design
    ):
        raise ValueError("Release design differs from its accepted input bundle")
    baseline = json.loads(read_bytes(BASELINE_PATH))
    native_files = sorted(
        (item for item in manifest["files"] if item["path"].startswith("electronics/")),
        key=lambda item: item["path"],
    )
    if (
        baseline.get("design_revision") != design["revision"]
        or baseline.get("input_hash") != identity["input_hash"]
        or baseline.get("files") != native_files
        or baseline.get("design_sha256")
        != hashlib.sha256(read_bytes("design.json")).hexdigest()
    ):
        raise ValueError("Release native products differ from their validated baseline")
    mechanical_hash = _mechanical_identity(
        read_bytes, {entry["path"] for entry in manifest["files"]}, design
    )
    if (
        record.get("automated_checks", {}).get("mechanical_contract_hash")
        != mechanical_hash
    ):
        raise ValueError("Mechanical contract changed after review")
    return {
        "status": "passed",
        "payload_files": len(manifest["files"]),
        "design_revision": design["revision"],
        "input_hash": identity["input_hash"],
        "engineering_approved": False,
        "physical_testing": "pending",
    }


def validate_release(out, *, expected_revision=None, expected_input_hash=None):
    out = Path(out)
    manifest = json.loads(_bounded(out, "release-manifest.json").read_text())
    _validate_table(manifest["files"])
    for item in manifest["files"]:
        path = _bounded(out, item["path"])
        if path.stat().st_size != item["bytes"] or file_hash(path) != item["sha256"]:
            raise ValueError(
                "Release file was changed after publication: " + item["path"]
            )
    return _validate_review(
        manifest,
        lambda name: _bounded(out, name).read_bytes(),
        expected_revision,
        expected_input_hash,
    )


def validate_review_zip(
    path, *, expected_revision=None, expected_input_hash=None, expected_zip_sha256=None
):
    """Stream-check ZIP payloads without extracting untrusted archive paths."""
    if expected_zip_sha256 is not None and file_hash(path) != expected_zip_sha256:
        raise ValueError("Review ZIP differs from its recorded artifact hash")
    with zipfile.ZipFile(path) as archive:
        infos = archive.infolist()
        names = [_relative(info.filename) for info in infos]
        if len(set(names)) != len(names) or len(names) > 10000:
            raise ValueError("Duplicate or excessive ZIP members")
        if any(
            info.is_dir() or stat.S_ISLNK(info.external_attr >> 16) for info in infos
        ):
            raise ValueError("Review ZIP must contain regular payload files")
        if sum(info.file_size for info in infos) > 512 * 1024 * 1024 or any(
            info.file_size > 128 * 1024 * 1024 for info in infos
        ):
            raise ValueError("Review ZIP exceeds the bounded payload size")
        if archive.getinfo("release-manifest.json").file_size > 2 * 1024 * 1024:
            raise ValueError("Oversized release manifest")
        manifest = json.loads(archive.read("release-manifest.json"))
        expected = _validate_table(manifest["files"])
        if set(names) != expected | {"release-manifest.json"}:
            raise ValueError("ZIP inventory differs from the release manifest")
        for item in manifest["files"]:
            if archive.getinfo(item["path"]).file_size != item["bytes"]:
                raise ValueError("ZIP member length differs from manifest")
            checksum = hashlib.sha256()
            with archive.open(item["path"]) as member:
                while block := member.read(1024 * 1024):
                    checksum.update(block)
            if checksum.hexdigest() != item["sha256"]:
                raise ValueError(
                    "ZIP payload was changed after review: " + item["path"]
                )
        result = _validate_review(
            manifest, archive.read, expected_revision, expected_input_hash
        )
        result["zip_sha256"] = file_hash(path)
        return result
