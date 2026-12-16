"""Build a deterministic, source-bound independent reference release.

Public output contains individual original assets and role inventories. Actual
ZIPs stay in the local engineering release; the protected browser rebuilds the
same bytes only after named consent. This is never a manufacturing approval.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import mimetypes
import os
import re
import shutil
import stat
import struct
import tempfile
import zlib
from collections import Counter
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parents[2]
LOGICAL_SOURCE = "engineering/projects/neo-reference"
DEFAULT_SOURCE = ROOT / LOGICAL_SOURCE
DEFAULT_PUBLIC = ROOT / "public/lab/neo-reference"
MAX_MEMBER_BYTES = 16 * 1024 * 1024
MAX_ARCHIVE_BYTES = 96 * 1024 * 1024
MAX_SOURCE_BYTES = 512 * 1024 * 1024
MAX_FILES = 1000
DIGEST = re.compile(r"[a-f0-9]{64}")
PATH_PATTERN = re.compile(r"[A-Za-z0-9_., /-]{1,512}")
NOISE = {".ds_store", "__pycache__", ".pytest_cache", ".ruff_cache", "thumbs.db"}
FOUNDATIONS = (
    "specification.json",
    "architecture.md",
    "component-evidence.json",
    "requirements.json",
    "acceptance.json",
)
ROLE_DEFINITIONS = {
    "design": (
        "Design",
        "Editable independent CAD, real board previews and source-bound design evidence. Explicitly verified zero-finding controller Gerber/drill files are inspection candidates only; power-stage CAM and manufacturing qualification remain incomplete.",
    ),
    "simulate": (
        "Simulation",
        "Executed ideal-switch reference models, original decks, CSV traces and checks, plus full C grid/LV traces. Dense ngspice TSV audit/edge traces remain separate hash-indexed assets in trace-index.json to keep this archive within 96 MiB; physical inverter performance is not qualified.",
    ),
    "schematic": (
        "Schematic",
        "Independent native schematic/project/library sources and connectivity evidence; this is not manufacturer internal CAD or a native Altium qualification.",
    ),
    "boq-bom": (
        "BOQ / BOM",
        "Actual per-board component records and modeled assembly quantities, STEP/STL/GLB and reproduction sources; physical selection and fit remain scoped.",
    ),
    "test-debug": (
        "Test / Debug",
        "Actual firmware sources/build evidence and recorded digital checks with explicit unresolved hardware, safety and grid qualification gates.",
    ),
}
MIME = {
    ".json": "application/json",
    ".md": "text/markdown",
    ".csv": "text/csv",
    ".tsv": "text/tab-separated-values",
    ".svg": "image/svg+xml",
    ".glb": "model/gltf-binary",
    ".stl": "model/stl",
    ".step": "model/step",
    ".stp": "model/step",
    ".py": "text/x-python",
    ".c": "text/x-c",
    ".h": "text/x-c",
    ".ld": "text/plain",
    ".map": "text/plain",
    ".cir": "text/plain",
    ".log": "text/plain",
    ".txt": "text/plain",
    ".elf": "application/x-elf",
    ".bin": "application/octet-stream",
    ".gz": "application/gzip",
    ".gbr": "text/plain",
    ".gbrjob": "application/json",
    ".drl": "text/plain",
}


class AssemblyError(ValueError):
    """An inconsistent, unsafe or incomplete source graph cannot be released."""


def canonical_bytes(value):
    return (
        json.dumps(
            value,
            sort_keys=True,
            separators=(",", ":"),
            ensure_ascii=False,
            allow_nan=False,
        )
        + "\n"
    ).encode()


def sha256(payload):
    return hashlib.sha256(payload).hexdigest()


def crc32(payload):
    return f"{zlib.crc32(payload) & 0xFFFFFFFF:08x}"


def safe_path(value):
    if (
        not isinstance(value, str)
        or not PATH_PATTERN.fullmatch(value)
        or value.startswith("/")
    ):
        raise AssemblyError("A reference artifact has an unsafe relative path")
    parts = value.split("/")
    if (
        any(part in {"", ".", ".."} for part in parts)
        or PurePosixPath(value).as_posix() != value
    ):
        raise AssemblyError(
            "Reference paths must be normalized, bounded relative names"
        )
    return value


def stored_zip_bytes(files):
    """Exactly matches buildNeoReferenceZip: DOS1980, UTF8 flag, stored, zero attrs."""
    files = list(files)
    if not 1 <= len(files) <= MAX_FILES:
        raise AssemblyError("A reference ZIP needs 1–1000 actual members")
    names = set()
    entries = []
    for name, payload in files:
        safe_path(name)
        if (
            name.lower() in names
            or not isinstance(payload, bytes)
            or len(payload) > MAX_MEMBER_BYTES
        ):
            raise AssemblyError(
                "A reference ZIP contains duplicate names or an oversized member"
            )
        names.add(name.lower())
        entries.append((name.encode("ascii"), payload))
    entries.sort(key=lambda item: item[0])
    local = bytearray()
    central = bytearray()
    for name, payload in entries:
        checksum = zlib.crc32(payload) & 0xFFFFFFFF
        offset = len(local)
        local.extend(
            struct.pack(
                "<IHHHHHIIIHH",
                0x04034B50,
                20,
                0x0800,
                0,
                0,
                33,
                checksum,
                len(payload),
                len(payload),
                len(name),
                0,
            )
        )
        local.extend(name)
        local.extend(payload)
        central.extend(
            struct.pack(
                "<IHHHHHHIIIHHHHHII",
                0x02014B50,
                20,
                20,
                0x0800,
                0,
                0,
                33,
                checksum,
                len(payload),
                len(payload),
                len(name),
                0,
                0,
                0,
                0,
                0,
                offset,
            )
        )
        central.extend(name)
    result = bytes(
        local
        + central
        + struct.pack(
            "<IHHHHIIH",
            0x06054B50,
            0,
            0,
            len(entries),
            len(entries),
            len(central),
            len(local),
            0,
        )
    )
    if len(result) > MAX_ARCHIVE_BYTES:
        raise AssemblyError("The reference archive exceeds 96 MiB")
    return result


def _source_files(source):
    source = Path(source)
    if source.is_symlink():
        raise AssemblyError("The reference source root cannot be a symbolic link")
    source = source.resolve()
    if not source.is_dir():
        raise AssemblyError("The independent reference source directory is missing")
    files = {}
    seen = set()
    total = 0

    def visit(directory):
        nonlocal total
        for entry in sorted(directory.iterdir(), key=lambda item: item.name):
            relative = entry.relative_to(source).as_posix()
            if (
                relative == "release"
                or entry.name.lower() in NOISE
                or entry.name.startswith(
                    ("._", ".neo-reference-assemble-", ".neo-reference-previous-")
                )
                or entry.suffix == ".pyc"
            ):
                continue
            if entry.is_symlink():
                raise AssemblyError(
                    "Reference source artifacts cannot be symbolic links: " + relative
                )
            safe_path(relative)
            if entry.is_dir():
                visit(entry)
            elif entry.is_file() and stat.S_ISREG(entry.stat().st_mode):
                if relative.lower() in seen:
                    raise AssemblyError(
                        "Reference source names collide without case: " + relative
                    )
                seen.add(relative.lower())
                before = entry.stat()
                if before.st_size > MAX_ARCHIVE_BYTES:
                    raise AssemblyError(
                        "An individual reference source exceeds its bound: " + relative
                    )
                payload = entry.read_bytes()
                after = entry.stat()
                if (before.st_ino, before.st_size, before.st_mtime_ns) != (
                    after.st_ino,
                    after.st_size,
                    after.st_mtime_ns,
                ) or len(payload) != after.st_size:
                    raise AssemblyError(
                        "A reference source changed during assembly: " + relative
                    )
                total += len(payload)
                if total > MAX_SOURCE_BYTES or len(files) >= 5000:
                    raise AssemblyError(
                        "The independent source graph exceeds its bound"
                    )
                files[relative] = payload
            else:
                raise AssemblyError(
                    "Only regular reference source files are accepted: " + relative
                )

    visit(source)
    return files


def _json(inputs, path, *, required=True):
    if path not in inputs:
        if required:
            raise AssemblyError("Required reference data is missing: " + path)
        return None
    try:
        return json.loads(inputs[path])
    except (ValueError, UnicodeDecodeError, RecursionError) as error:
        raise AssemblyError("Reference JSON is invalid: " + path) from error


def _dict(value):
    return value if isinstance(value, dict) else {}


def _list(value):
    return value if isinstance(value, list) else []


def _text(value, fallback=""):
    if isinstance(value, str):
        return value
    return (
        json.dumps(value, sort_keys=True, ensure_ascii=False)
        if value is not None
        else fallback
    )


def _source_ref(value, context, inputs):
    safe_path(value)
    if value.startswith(LOGICAL_SOURCE + "/"):
        value = value[len(LOGICAL_SOURCE) + 1 :]
    possibilities = {value}
    if context:
        possibilities.add(str(PurePosixPath(context).parent / value))
    found = [path for path in possibilities if path in inputs]
    if len(found) != 1:
        raise AssemblyError(
            "A declared artifact does not identify one actual source: " + value
        )
    return found[0]


def _check_binding(item, context, inputs):
    if not isinstance(item, dict) or not isinstance(item.get("path"), str):
        raise AssemblyError("Declared reference bindings need a concrete relative path")
    relative = _source_ref(item["path"], context, inputs)
    payload = inputs[relative]
    if "sha256" in item and item["sha256"] != sha256(payload):
        raise AssemblyError("A declared source hash is stale: " + relative)
    if "bytes" in item and item["bytes"] != len(payload):
        raise AssemblyError("A declared source length is stale: " + relative)
    if "crc32" in item and item["crc32"] != crc32(payload):
        raise AssemblyError("A declared source CRC is stale: " + relative)
    return relative


def _media_type(path):
    return MIME.get(
        PurePosixPath(path).suffix.lower(),
        mimetypes.guess_type(path)[0] or "application/octet-stream",
    )


def _private_reason(path, payload, *, inspection_cam_allowed=False):
    suffix = PurePosixPath(path).suffix.lower()
    if path.startswith("lv-sil/diagnostic-steady/"):
        return "Nonfinal LV software-in-loop diagnostic retained privately; the canonical report identifies the actual published cases."
    if not payload:
        return "Empty original source retained in the exact source graph; no payload is staged or padded for public download."
    if suffix in {".fcstd", ".fcstd1", ".zip"} or payload[:4] in {
        b"PK\x03\x04",
        b"PK\x05\x06",
        b"PK\x07\x08",
    }:
        return "Native ZIP-container source retained privately; the protected public release contains individual non-ZIP exchange assets and reproduction sources."
    is_cam = suffix in {
        ".gbr",
        ".gbrjob",
        ".gtl",
        ".gbl",
        ".gts",
        ".gbs",
        ".gto",
        ".gbo",
        ".gko",
        ".drl",
    } or any(
        part in {"gerbers", "drill", "factory-cam"}
        for part in PurePosixPath(path).parts
    )
    if is_cam and not inspection_cam_allowed:
        return "Manufacturing CAM is blocked for this independent, physically unqualified reference; no factory fabrication package is released."
    if len(payload) > MAX_MEMBER_BYTES:
        return "This original source exceeds the protected browser's 16 MiB member bound and remains private with its exact identity."
    return None


def _artifact_id(path):
    return "asset-" + sha256(path.encode())[:24]


def _record(path, payload, revision, *, generated=False):
    return {
        "id": _artifact_id(path),
        "path": "assets/" + path,
        "source_path": LOGICAL_SOURCE + "/" + path,
        "media_type": _media_type(path),
        "bytes": len(payload),
        "sha256": sha256(payload),
        "crc32": crc32(payload),
        "status": "partial",
        "basis": "Generated reference release metadata"
        if generated
        else "Independent reference source.",
        "revision": revision,
    }


def _check_status(value, fallback="pending"):
    if isinstance(value, str) and value.strip():
        return value
    return fallback


def _checks(value):
    result = []
    for index, item in enumerate(_list(value)):
        if not isinstance(item, dict):
            continue
        status = item.get("status")
        if status is None and type(item.get("passed")) is bool:
            status = "passed" if item["passed"] else "failed"
        result.append(
            {
                "id": str(item.get("id", f"check-{index + 1}")),
                "label": _text(item.get("label", item.get("id", f"Check {index + 1}"))),
                "status": _check_status(status),
                "detail": _text(
                    item.get("detail", item.get("criterion", item.get("scope", "")))
                ),
            }
        )
    return result


def _cad_checks(value):
    checks = _checks(_dict(value).get("checks"))
    counts = _dict(_dict(value).get("counts"))
    if isinstance(counts.get("erc_errors"), int):
        errors = counts["erc_errors"]
        checks.append(
            {
                "id": "native-erc",
                "label": "Native schematic ERC",
                "status": "passed" if errors == 0 else "failed",
                "detail": f"Recorded native ERC: {errors} errors, {counts.get('erc_warnings', 0)} warnings. This check does not qualify hardware.",
            }
        )
    if isinstance(counts.get("drc_errors"), int):
        errors = counts["drc_errors"]
        open_items = counts.get("unconnected_items", 0)
        parity = counts.get("schematic_parity_issues", 0)
        checks.append(
            {
                "id": "native-drc",
                "label": "Native board DRC and connectivity",
                "status": "passed"
                if errors == 0 and open_items == 0 and parity == 0
                else "failed",
                "detail": f"Recorded native DRC: {errors} errors, {counts.get('drc_warnings', 0)} warnings; {open_items} unconnected items and {parity} schematic parity findings.",
            }
        )
    connectivity = _dict(_dict(value).get("connectivity"))
    if (
        type(connectivity.get("schematic_matches_intent")) is bool
        and type(connectivity.get("pcb_matches_intent")) is bool
    ):
        matches = (
            connectivity["schematic_matches_intent"]
            and connectivity["pcb_matches_intent"]
        )
        checks.append(
            {
                "id": "native-net-identity",
                "label": "Native pin and net identity",
                "status": "passed" if matches else "failed",
                "detail": f"Recorded intended/schematic/PCB pin-node counts: {connectivity.get('intended_node_count', 'unrecorded')}/{connectivity.get('schematic_node_count', 'unrecorded')}/{connectivity.get('pcb_node_count', 'unrecorded')}. Exact source mismatch rows remain in the verification artifact.",
            }
        )
    return checks


def _controller_cam_metadata(board, cad, inputs, metadata):
    board_id = board.get("id")
    proof_path = f"cad/{board_id}/cam/inspection-proof.json"
    proof = _json(inputs, proof_path, required=False)
    if proof is None:
        return
    if board_id not in {"lv-control", "hv-control"} or not isinstance(proof, dict):
        raise AssemblyError(
            "Only native-qualified controllers may expose inspection CAM"
        )
    revision = cad.get("design_revision")
    pcb_path = _source_ref(board.get("source_pcb_path"), "cad/manifest.json", inputs)
    schematic_path = _source_ref(
        board.get("source_schematic_path"), "cad/manifest.json", inputs
    )
    verification_path = _source_ref(
        board.get("verification_path"), "cad/manifest.json", inputs
    )
    verification = _dict(_json(inputs, verification_path))
    count_keys = (
        "erc_errors",
        "erc_warnings",
        "drc_errors",
        "drc_warnings",
        "unconnected_items",
        "schematic_parity_issues",
    )
    counts = _dict(verification.get("counts"))
    native_counts = _dict(proof.get("native_counts"))
    connectivity = _dict(verification.get("connectivity"))
    if (
        proof.get("schema_version") != 1
        or proof.get("board_id") != board_id
        or proof.get("design_revision") != revision
        or proof.get("inspection_only") is not True
        or proof.get("manufacturing_approved") is not False
        or pcb_path != f"cad/{board_id}/{board_id}.kicad_pcb"
        or schematic_path != f"cad/{board_id}/{board_id}.kicad_sch"
        or verification_path != f"cad/{board_id}/verification.json"
        or proof.get("source_pcb_sha256") != sha256(inputs[pcb_path])
        or proof.get("source_schematic_sha256") != sha256(inputs[schematic_path])
        or proof.get("verification_sha256") != sha256(inputs[verification_path])
        or verification.get("board_id") != board_id
        or verification.get("design_revision") != revision
        or verification.get("native_checks_passed") is not True
        or verification.get("factory_approved") is not False
        or verification.get("grid_approved") is not False
        or verification.get("physical_testing")
        not in {"not-performed", "not_performed"}
        or verification.get("source_pcb_sha256") != proof["source_pcb_sha256"]
        or verification.get("source_schematic_sha256")
        != proof["source_schematic_sha256"]
        or any(
            type(counts.get(key)) is not int or counts[key] != 0 for key in count_keys
        )
        or any(
            type(native_counts.get(key)) is not int or native_counts[key] != 0
            for key in count_keys
        )
        or connectivity.get("schematic_matches_intent") is not True
        or connectivity.get("pcb_matches_intent") is not True
        or connectivity.get("mismatches") != []
    ):
        raise AssemblyError(
            "Controller inspection CAM has stale or nonzero native evidence"
        )
    exports = _list(proof.get("exports"))
    if len(exports) != 2 or {
        item.get("kind") for item in exports if isinstance(item, dict)
    } != {"gerber", "drill"}:
        raise AssemblyError("Controller inspection CAM needs both real native exports")
    for item in exports:
        command = item.get("command")
        action = "drill" if item["kind"] == "drill" else "gerbers"
        if (
            not isinstance(command, list)
            or len(command) < 5
            or not all(isinstance(part, str) for part in command)
            or PurePosixPath(command[0]).name != "kicad-cli"
            or command[1:4] != ["pcb", "export", action]
            or not command[-1].endswith("/" + pcb_path)
        ):
            raise AssemblyError(
                "Controller inspection CAM export command is not source-bound"
            )
        command_path = _check_binding(
            {
                "path": item.get("command_record_path"),
                "sha256": item.get("command_record_sha256"),
            },
            proof_path,
            inputs,
        )
        command_record = _dict(_json(inputs, command_path))
        if (
            command_record.get("exit_code") != 0
            or command_record.get("command") != command
        ):
            raise AssemblyError(
                "Controller inspection CAM native export did not succeed"
            )
        _check_binding(
            {"path": item.get("log_path"), "sha256": item.get("log_sha256")},
            proof_path,
            inputs,
        )
    indexed = {
        _check_binding(item, "cad/manifest.json", inputs): item
        for item in _list(board.get("artifacts"))
    }
    if (
        proof_path not in indexed
        or indexed[proof_path].get("inspection_only") is not True
    ):
        raise AssemblyError("Controller inspection CAM proof is not explicitly indexed")
    files = _list(proof.get("files"))
    extensions = set()
    for item in files:
        path = _check_binding(item, proof_path, inputs)
        extension = PurePosixPath(path).suffix.lower()
        if (
            not path.startswith(f"cad/{board_id}/cam/")
            or extension not in {".gbr", ".gbrjob", ".drl"}
            or item.get("artifact_role") != "controller-cam-inspection"
            or path not in indexed
            or indexed[path].get("inspection_only") is not True
            or indexed[path].get("artifact_role") != "controller-cam-inspection"
        ):
            raise AssemblyError(
                "Controller inspection CAM file is outside its qualified scope"
            )
        extensions.add(extension)
        metadata.setdefault(path, {}).update(
            {
                "inspection_cam_allowed": True,
                "inspection_only": True,
                "artifact_role": "controller-cam-inspection",
                "basis": "Actual native Gerber/drill inspection candidate from this exact controller PCB/SCH and zero-finding verification record. Physical engineering, factory, power-stage and grid qualification remain unperformed; this is not an approved manufacturing package.",
            }
        )
    if not {".gbr", ".drl"}.issubset(extensions):
        raise AssemblyError("Controller inspection CAM output files are incomplete")


def _metadata(inputs, specification):
    metadata = {}
    cad = _json(inputs, "cad/manifest.json")
    if not isinstance(cad, dict) or not _list(cad.get("boards")):
        raise AssemblyError("The actual independent CAD board manifest is missing")
    for board in _list(_dict(cad).get("boards")):
        if not isinstance(board, dict):
            raise AssemblyError("The CAD board inventory is invalid")
        for item in _list(board.get("artifacts")):
            path = _check_binding(item, "cad/manifest.json", inputs)
            metadata[path] = {
                **item,
                "board_id": board["id"],
                "source_revision": _dict(cad).get(
                    "design_revision", specification.get("design_revision")
                ),
                "basis": _text(board.get("basis"), "Independent CAD reference"),
                "status": _check_status(board.get("status"), "partial"),
            }
        for key in ("design_path", "parts_path", "verification_path"):
            if board.get(key):
                path = _source_ref(board[key], "cad/manifest.json", inputs)
                metadata.setdefault(path, {}).update(
                    {
                        "board_id": board["id"],
                        "source_revision": _dict(cad).get(
                            "design_revision", specification.get("design_revision")
                        ),
                    }
                )
        _controller_cam_metadata(board, cad, inputs, metadata)
    if isinstance(cad, dict) and cad.get("source_spec_sha256") != sha256(
        inputs["specification.json"]
    ):
        raise AssemblyError("The native CAD manifest binds a different specification")
    for item in _list(_dict(cad).get("files")):
        _check_binding(item, "cad/manifest.json", inputs)
    simulation = _json(inputs, "simulation/evidence.json", required=False)
    if isinstance(simulation, dict):
        source = _dict(simulation.get("source"))
        if source.get("spec_sha256") != sha256(inputs["specification.json"]):
            raise AssemblyError("Simulation evidence binds a different specification")
        for item in _list(simulation.get("files")):
            path = _check_binding(item, "simulation/evidence.json", inputs)
            metadata.setdefault(path, {}).update(item)
        for case in _list(simulation.get("cases")):
            plot = _dict(_dict(case).get("files")).get("plot")
            if plot:
                path = _source_ref(plot, "simulation/evidence.json", inputs)
                metadata.setdefault(path, {}).update(
                    {
                        "preview_kind": "waveform",
                        "status": _check_status(_dict(case).get("status"), "partial"),
                        "basis": _text(simulation.get("scope")),
                        "source_revision": specification.get("design_revision"),
                    }
                )
    mechanics = _json(inputs, "mechanics/index.json", required=False)
    for board in _list(_dict(mechanics).get("boards")):
        if not isinstance(board, dict):
            raise AssemblyError("The mechanical board inventory is invalid")
        board_id = board.get("board_id", board.get("id"))
        for item in _list(board.get("artifacts")):
            path = _check_binding(item, "mechanics/index.json", inputs)
            preview = item.get("preview_kind")
            metadata.setdefault(path, {}).update(
                {
                    **{
                        key: value
                        for key, value in item.items()
                        if key != "preview_kind"
                    },
                    "board_id": board_id,
                    "source_revision": board.get(
                        "source_revision", board.get("design_revision")
                    ),
                    "basis": _text(
                        _dict(mechanics).get("scope"),
                        "PCB-derived reference assembly geometry",
                    ),
                    "status": _check_status(board.get("status"), "partial"),
                }
            )
            if preview in {
                "assembly",
                "schematic",
                "pcb",
                "pcb_back",
                "architecture",
                "waveform",
            }:
                metadata[path]["preview_kind"] = preview
        if board.get("source_pcb_path"):
            pcb_path = _source_ref(
                board["source_pcb_path"], "mechanics/index.json", inputs
            )
            if board.get("source_pcb_sha256") != sha256(inputs[pcb_path]):
                raise AssemblyError(
                    "A mechanical assembly binds a stale PCB: " + str(board_id)
                )
    for item in _list(_dict(mechanics).get("artifacts")):
        path = _check_binding(item, "mechanics/index.json", inputs)
        current = metadata.setdefault(path, {})
        if (
            current.get("board_id")
            and item.get("board_id")
            and current["board_id"] != item["board_id"]
        ):
            raise AssemblyError(
                "A mechanical artifact has conflicting board identities"
            )
        current.update(
            {key: value for key, value in item.items() if key != "preview_kind"}
        )
        current.setdefault(
            "basis",
            _text(
                _dict(mechanics).get("scope"),
                "Independent mechanical reference; physical qualification remains pending.",
            ),
        )
        preview = item.get("preview_kind")
        if preview == "layout":
            current.update(
                {
                    "preview_kind": "architecture",
                    "source_preview_kind": "layout",
                    "basis": "Actual native board outlines and explicit instance quantities in a larger independent bench candidate; no commercial interior fit, thermal or safety qualification.",
                }
            )
        elif preview in {
            "assembly",
            "schematic",
            "pcb",
            "pcb_back",
            "architecture",
            "waveform",
        }:
            current["preview_kind"] = preview
    control_sil = _json(inputs, "control-sil/report.json", required=False)
    if isinstance(control_sil, dict) and "control-sil/pv-control.svg" in inputs:
        metadata["control-sil/pv-control.svg"] = {
            "preview_kind": "waveform",
            "basis": _text(
                control_sil.get("scope"),
                "Actual C supervisor coupled to an ideal PV model; not grid PLL, PR or bus regulator qualification.",
            ),
            "status": _check_status(control_sil.get("status"), "partial"),
            "source_revision": specification.get("design_revision"),
        }
    for item in _list(_dict(control_sil).get("artifacts")):
        _check_binding(item, "control-sil/report.json", inputs)
    grid_sil = _json(inputs, "grid-sil/report.json", required=False)
    for item in _list(_dict(grid_sil).get("artifacts")):
        path = _check_binding(item, "grid-sil/report.json", inputs)
        if PurePosixPath(path).suffix.lower() == ".svg":
            metadata[path] = {
                "preview_kind": "waveform",
                "basis": "Actual compiled C PLL/PR/bus-limit algorithm against an averaged RK4 LCL plant; calibrated target ISR/ADC/PWM and physical grid operation are not established.",
                "status": _check_status(_dict(grid_sil).get("status"), "partial"),
                "source_revision": specification.get("design_revision"),
            }
    lv_sil = _json(inputs, "lv-sil/report.json", required=False)
    for item in _list(_dict(lv_sil).get("artifacts")):
        path = _check_binding(item, "lv-sil/report.json", inputs)
        if PurePosixPath(path).suffix.lower() == ".svg":
            metadata[path] = {
                "preview_kind": "waveform",
                "basis": "Actual compiled C LV current/voltage candidate against averaged multistage RK4 dynamics with declared RC/frame-delay assumptions; cold startup, physical ISR/ADC/PWM and semiconductor switching are unqualified.",
                "status": _check_status(_dict(lv_sil).get("status"), "partial"),
                "source_revision": specification.get("design_revision"),
            }
    return metadata, cad, simulation


def _part_counts(parts):
    actual = []
    categories = Counter()
    selected = 0
    unresolved = 0
    custom = 0
    for part in parts:
        if not isinstance(part, dict):
            raise AssemblyError("A CAD parts record is invalid")
        category = _text(part.get("category"), "Uncategorized")
        symbolic = " ".join(
            _text(part.get(key)) for key in ("symbol", "footprint", "value")
        )
        if (
            category.lower()
            in {"mechanical", "mounting-hole", "mounting_hole", "mounting holes"}
            or "MountingHole" in symbolic
            or "PWR_FLAG" in symbolic
        ):
            continue
        if not isinstance(part.get("reference"), str) or not part["reference"]:
            raise AssemblyError("A populated CAD part has no actual reference")
        if part["reference"] in {item["reference"] for item in actual}:
            raise AssemblyError("A CAD board repeats a populated reference")
        actual.append(part)
        categories[category] += 1
        chosen = (
            part.get("selection_status") == "selected-datasheet"
            and isinstance(part.get("manufacturer_part_number"), str)
            and bool(part["manufacturer_part_number"].strip())
        )
        selected += int(chosen)
        unresolved += int(not chosen)
        custom += int(part.get("selection_status") == "custom-unqualified")
    return actual, categories, selected, unresolved, custom


def _board_summaries(inputs, cad, artifacts):
    boards = []
    summary = []
    parts_inventory = []
    external_inventory = []
    totals = Counter()
    system_categories = Counter()
    ordinary_categories = Counter()
    for board in _list(_dict(cad).get("boards")):
        board_id = board["id"]
        safe_path(board_id)
        if "/" in board_id or board_id in {item["id"] for item in boards}:
            raise AssemblyError("CAD board IDs must be distinct safe identifiers")
        quantity = board.get("quantity")
        if type(quantity) is not int or not 1 <= quantity <= 32:
            raise AssemblyError(
                "Each actual CAD board must declare its assembly quantity"
            )
        part_path = _source_ref(board["parts_path"], "cad/manifest.json", inputs)
        part_data = _json(inputs, part_path)
        if isinstance(part_data, dict):
            for key, expected in (
                ("board_id", board_id),
                ("quantity", quantity),
                ("design_revision", _dict(cad).get("design_revision")),
            ):
                if key in part_data and part_data[key] != expected:
                    raise AssemblyError(
                        "The parts inventory has a different board, revision or quantity"
                    )
        parts = (
            part_data if isinstance(part_data, list) else _dict(part_data).get("parts")
        )
        if not isinstance(parts, list):
            raise AssemblyError("The actual CAD parts inventory is missing")
        actual, categories, selected, unresolved, custom = _part_counts(parts)
        model = _dict(
            _json(
                inputs, _source_ref(board["design_path"], "cad/manifest.json", inputs)
            )
        )
        if "board_id" in model and model["board_id"] != board_id:
            raise AssemblyError("The native design belongs to a different board")
        if "revision" in model and model["revision"] != _dict(cad).get(
            "design_revision"
        ):
            raise AssemblyError(
                "The native design belongs to a different source revision"
            )
        if isinstance(model.get("parts"), list):
            native_parts = _part_counts(model["parts"])[0]
            if {part["reference"] for part in native_parts} != {
                part["reference"] for part in actual
            }:
                raise AssemblyError("The actual design and parts inventories differ")
        holes = len(_list(model.get("mounting_holes")))
        declared_holes = _dict(board.get("counts")).get("mounting_features")
        if declared_holes is not None and declared_holes != holes:
            raise AssemblyError(
                "The actual design and declared mounting features differ"
            )
        external = _list(_dict(part_data).get("external_components"))
        external_refs = set()
        for part in external:
            if (
                not isinstance(part, dict)
                or not isinstance(part.get("reference"), str)
                or part["reference"] in external_refs
                or part["reference"] in {item["reference"] for item in actual}
            ):
                raise AssemblyError(
                    "The separate logical/external component inventory is invalid"
                )
            external_refs.add(part["reference"])
            external_inventory.append(
                {
                    "board_id": board_id,
                    "reference": part["reference"],
                    "value": _text(part.get("value")),
                    "mpn": part.get("manufacturer_part_number"),
                    "selection_status": _text(
                        part.get("selection_status"), "unresolved"
                    ),
                    "category": _text(part.get("category"), "Uncategorized"),
                    "logical_instances": quantity,
                    "physical_quantity": None,
                    "basis": _text(
                        part.get("basis"),
                        "Logical external assembly; finished physical construction remains unselected.",
                    ),
                    "on_board": False,
                }
            )
        if board.get("component_count") != len(actual):
            raise AssemblyError(
                "A declared component count differs from actual populated CAD references"
            )
        check_path = board.get("verification_path")
        verification = (
            _json(inputs, _source_ref(check_path, "cad/manifest.json", inputs))
            if check_path
            else {}
        )
        board_artifacts = [
            item["id"] for item in artifacts if item.get("board_id") == board_id
        ]
        basis = _text(board.get("basis"), "Independent reference CAD")
        status = _check_status(board.get("status"), "partial")
        label = _text(board.get("label", board.get("title", board_id)))
        purpose = _text(board.get("purpose"))
        dimensions = board.get("dimensions_mm")
        if isinstance(dimensions, list) and len(dimensions) >= 2:
            dimensions = {"width": dimensions[0], "height": dimensions[1]}
        elif isinstance(dimensions, dict):
            dimensions = {
                "width": dimensions.get("width", dimensions.get("width_mm")),
                "height": dimensions.get("height", dimensions.get("height_mm")),
            }
        else:
            dimensions = None
        boards.append(
            {
                "id": board_id,
                "label": label,
                "purpose": purpose,
                "status": status,
                "basis": basis,
                "quantity": quantity,
                "component_count": len(actual),
                "source_revision": _dict(cad).get("design_revision"),
                "artifacts": board_artifacts,
            }
        )
        summary.append(
            {
                **{
                    key: boards[-1][key]
                    for key in (
                        "id",
                        "label",
                        "purpose",
                        "basis",
                        "status",
                        "quantity",
                        "component_count",
                    )
                },
                "dimensions_mm": dimensions,
                "system_component_count": len(actual) * quantity,
                "selected_mpn_count": selected,
                "unresolved_count": unresolved,
                "custom_unqualified_count": custom,
                "external_count": len(external),
                "system_external_count": len(external) * quantity,
                "mounting_features": holes,
                "system_mounting_features": holes * quantity,
                "bom_categories": [
                    {"label": key, "count": count, "system_count": count * quantity}
                    for key, count in sorted(categories.items())
                ],
                "checks": _cad_checks(verification),
            }
        )
        totals.update(
            {
                "board_count": 1,
                "board_instances": quantity,
                "component_count": len(actual),
                "total_build_component_count": len(actual) * quantity,
                "selected_mpn_count": selected,
                "system_selected_mpn_count": selected * quantity,
                "unresolved_count": unresolved,
                "system_unresolved_count": unresolved * quantity,
                "custom_unqualified_count": custom,
                "system_custom_unqualified_count": custom * quantity,
                "external_logical_reference_count": len(external),
                "total_build_external_logical_instances": len(external) * quantity,
                "mounting_features": holes,
                "total_build_mounting_features": holes * quantity,
            }
        )
        ordinary_categories.update(categories)
        system_categories.update(
            {key: count * quantity for key, count in categories.items()}
        )
        for part in actual:
            parts_inventory.append(
                {
                    "board_id": board_id,
                    "reference": part["reference"],
                    "value": _text(part.get("value")),
                    "mpn": part.get("manufacturer_part_number"),
                    "selection_status": _text(
                        part.get("selection_status"), "unresolved"
                    ),
                    "category": _text(part.get("category"), "Uncategorized"),
                    "board_quantity": quantity,
                    "quantity": quantity,
                    "basis": _text(part.get("basis", part.get("pin_basis")), basis),
                }
            )
    inventory = {
        **dict(totals),
        "prototype_selected_mpn_count": totals["selected_mpn_count"],
        "prototype_unresolved_count": totals["unresolved_count"],
        "selected_mpn_count": totals["system_selected_mpn_count"],
        "unresolved_count": totals["system_unresolved_count"],
        "categories": [
            {"label": key, "count": count, "system_count": system_categories[key]}
            for key, count in sorted(ordinary_categories.items())
        ],
        "parts": parts_inventory,
        "external_components": external_inventory,
    }
    return boards, summary, inventory


def _gate_records(requirements, acceptance, inputs, artifacts):
    by_source = {item["source_path"]: item["id"] for item in artifacts}
    records = []
    for prefix, value in (("requirement", requirements), ("acceptance", acceptance)):
        for index, gate in enumerate(_list(_dict(value).get("gates"))):
            if not isinstance(gate, dict):
                continue
            evidence = []
            for item in _list(gate.get("evidence")):
                path = item.get("path") if isinstance(item, dict) else item
                if not isinstance(path, str):
                    continue
                try:
                    relative = _source_ref(
                        path,
                        "acceptance.json"
                        if prefix == "acceptance"
                        else "requirements.json",
                        inputs,
                    )
                except AssemblyError:
                    continue
                if LOGICAL_SOURCE + "/" + relative in by_source:
                    evidence.append(by_source[LOGICAL_SOURCE + "/" + relative])
            records.append(
                {
                    "id": str(gate.get("id", f"{prefix}-{index + 1}")),
                    "label": _text(
                        gate.get("label", gate.get("id", f"Gate {index + 1}"))
                    ),
                    "status": _check_status(gate.get("status")),
                    "detail": _text(gate.get("detail")),
                    "evidence": evidence,
                }
            )
    records.append(
        {
            "id": "manufacturing-readiness",
            "label": "Manufacturing and hardware qualification",
            "status": "blocked",
            "detail": "Independent digital reference only. Factory CAM approval, engineering sign-off and physical/grid qualification are not recorded.",
            "evidence": [],
        }
    )
    return records


def _ui_summary(
    inputs,
    specification,
    requirements,
    acceptance,
    cad,
    simulation,
    artifacts,
    revision,
):
    boards, board_summary, inventory = _board_summaries(inputs, cad, artifacts)
    ids_by_source = {
        item["source_path"][len(LOGICAL_SOURCE) + 1 :]: item["id"] for item in artifacts
    }
    simulation = _dict(simulation)
    metrics = []
    for case in _list(simulation.get("cases")):
        for name, value in _dict(_dict(case).get("metrics")).items():
            if isinstance(value, (int, float, str)) and not isinstance(value, bool):
                metrics.append(
                    {
                        "label": _text(_dict(case).get("id")) + " · " + name,
                        "value": value,
                    }
                )
    firmware_report = None
    for path in (
        "firmware/firmware-build.json",
        "firmware/build/firmware-build.json",
        "firmware/verification.json",
        "firmware/capabilities.json",
    ):
        if path in inputs:
            firmware_report = _dict(_json(inputs, path))
            break
    firmware_report = firmware_report or {}
    firmware_checks = _checks(firmware_report.get("checks"))
    host = _dict(firmware_report.get("host_tests"))
    if isinstance(host.get("status"), str):
        firmware_checks.append(
            {
                "id": "portable-supervisor-host-tests",
                "label": "Portable supervisory host tests",
                "status": host["status"],
                "detail": f"Recorded deterministic host checks; fault injections: {host.get('fault_injections', 'not recorded')}. These results do not establish physical HIL or grid-control operation.",
            }
        )
    for domain, report in _dict(firmware_report.get("domains")).items():
        report = _dict(report)
        if isinstance(report.get("status"), str):
            firmware_checks.append(
                {
                    "id": f"{domain}-arm-candidate",
                    "label": f"{domain.upper()} ARM image candidate",
                    "status": report["status"],
                    "detail": f"Recorded target build state {report['status']}; vector stack {report.get('vector_stack', 'not recorded')}, reset {report.get('vector_reset', 'not recorded')}. Power outputs remain disabled.",
                }
            )
        registers = _dict(report.get("register_tests"))
        if isinstance(registers.get("status"), str):
            firmware_checks.append(
                {
                    "id": f"{domain}-register-tests",
                    "label": f"{domain.upper()} register-contract host tests",
                    "status": registers["status"],
                    "detail": "Recorded clock/GPIO/HRTIM/ADC-DMA/UART register-configuration and fail-safe software checks. This is not hardware peripheral emulation, calibration or real-time power-stage qualification.",
                }
            )
    gates = _gate_records(requirements, acceptance, inputs, artifacts)
    requirements_rows = []
    for index, item in enumerate(_list(_dict(requirements).get("requirements"))):
        if isinstance(item, dict):
            requirements_rows.append(
                {
                    "id": str(item.get("id", f"requirement-{index + 1}")),
                    "label": _text(
                        item.get("label", item.get("id", f"Requirement {index + 1}"))
                    ),
                    "status": _check_status(item.get("status")),
                    "detail": _text(item.get("detail", item.get("verification"))),
                    "basis": _text(
                        item.get("basis"), "Independent reference design basis"
                    ),
                }
            )
    agent_plan = []
    for index, item in enumerate(_list(_dict(requirements).get("agent_plan"))):
        if isinstance(item, dict):
            agent_plan.append(
                {
                    "role": str(item.get("role", f"role-{index + 1}")),
                    "label": _text(
                        item.get("label", item.get("role", f"Role {index + 1}"))
                    ),
                    "status": _check_status(item.get("status"), "reference"),
                    "observations": [
                        _text(observation)
                        for observation in _list(
                            item.get("observations", item.get("actions"))
                        )
                    ],
                }
            )
    execution = [
        {
            "id": item["id"],
            "label": item["label"],
            "status": item["status"],
            "detail": item["detail"],
            "artifacts": item["evidence"],
        }
        for item in gates
    ]
    result = {
        "schema_version": 1,
        "revision": revision,
        "requirements": requirements_rows,
        "agent_plan": agent_plan,
        "execution": execution,
        "boards": board_summary,
        "inventory": inventory,
        "simulation": {
            "status": _check_status(simulation.get("status")),
            "summary": _text(
                simulation.get("summary", simulation.get("scope")),
                "No executed switching evidence is recorded.",
            ),
            "metrics": metrics,
            "waveforms": [
                item["id"]
                for item in artifacts
                if item.get("preview_kind") == "waveform"
                and item["source_path"].startswith(LOGICAL_SOURCE + "/simulation/")
            ],
        },
        "firmware": {
            "status": "failed"
            if firmware_report.get("status") == "failed"
            else "partial",
            "summary": "ARM firmware candidate · power outputs disabled. "
            + _text(
                firmware_report.get("scope", firmware_report.get("summary")),
                "Target compile and host/register evidence retain their declared scope; physical HIL, calibrated ISR/ADC/PWM binding and real power-stage qualification remain pending. Software model evidence is recorded separately.",
            ),
            "checks": firmware_checks,
            "source_status": _check_status(firmware_report.get("status")),
            "artifacts": [
                identifier
                for path, identifier in ids_by_source.items()
                if path.startswith(
                    ("firmware/", "control-sil/", "grid-sil/", "lv-sil/")
                )
            ],
        },
        "gates": gates,
    }
    control_sil = _json(inputs, "control-sil/report.json", required=False)
    if isinstance(control_sil, dict):
        scope = _text(
            control_sil.get("scope"),
            "Actual compiled C supervisor coupled to a declared ideal PV/actuator model. This does not qualify grid PLL, PR current control, bus regulation, converter closed-loop stability or physical hardware.",
        )
        tracking = []
        for index, window in enumerate(_list(control_sil.get("tracking_windows"))):
            for channel, ratio in enumerate(
                _list(_dict(window).get("mean_tracking_ratio_by_channel"))
            ):
                if isinstance(ratio, (int, float)) and not isinstance(ratio, bool):
                    tracking.append(
                        {
                            "label": f"Ideal PV tracking window {index + 1}, channel {channel + 1}",
                            "value": ratio,
                            "unit": "ratio",
                        }
                    )
        result["control_sil"] = {
            "status": _check_status(control_sil.get("status")),
            "summary": scope,
            "metrics": tracking,
            "waveforms": [
                item["id"]
                for item in artifacts
                if item.get("preview_kind") == "waveform"
                and item["source_path"].startswith(LOGICAL_SOURCE + "/control-sil/")
            ],
        }
        result["execution"].append(
            {
                "id": "supervisory-software-in-loop",
                "label": "C supervisor software-in-loop",
                "status": _check_status(control_sil.get("status")),
                "detail": scope,
                "artifacts": [
                    identifier
                    for path, identifier in ids_by_source.items()
                    if path.startswith("control-sil/")
                ],
            }
        )
    if firmware_report:
        result["execution"].append(
            {
                "id": "arm-firmware-candidate",
                "label": "Inert ARM firmware candidate",
                "status": result["firmware"]["status"],
                "detail": result["firmware"]["summary"],
                "artifacts": result["firmware"]["artifacts"],
            }
        )
    grid_sil = _json(inputs, "grid-sil/report.json", required=False)
    if isinstance(grid_sil, dict):
        scope = _text(
            grid_sil.get("scope"),
            "Actual compiled C grid PLL, PR current-control and bus-limit algorithms coupled to an averaged RK4 LCL plant. Target ADC/PWM/ISR timing, calibrated sensing, transistor switching and physical grid qualification remain separate gates.",
        )
        metrics = []
        for case in _list(grid_sil.get("cases")):
            for name, value in _dict(_dict(case).get("metrics")).items():
                if isinstance(value, (int, float, str)) and not isinstance(value, bool):
                    metrics.append(
                        {
                            "label": _text(_dict(case).get("id")) + " · " + name,
                            "value": value,
                        }
                    )
        result["grid_sil"] = {
            "status": _check_status(grid_sil.get("status")),
            "summary": scope,
            "metrics": metrics,
            "waveforms": [
                item["id"]
                for item in artifacts
                if item.get("preview_kind") == "waveform"
                and item["source_path"].startswith(LOGICAL_SOURCE + "/grid-sil/")
            ],
        }
        result["execution"].append(
            {
                "id": "averaged-grid-software-in-loop",
                "label": "C grid-control averaged-plant software-in-loop",
                "status": _check_status(grid_sil.get("status")),
                "detail": scope,
                "artifacts": [
                    identifier
                    for path, identifier in ids_by_source.items()
                    if path.startswith("grid-sil/")
                ],
            }
        )
    lv_sil = _json(inputs, "lv-sil/report.json", required=False)
    if isinstance(lv_sil, dict):
        scope = _text(
            lv_sil.get("scope"),
            "Actual compiled C frontend and isolated-input-current candidate against an averaged multistage RK4 plant with declared RC/frame-delay assumptions. Cold startup, calibrated target ISR/ADC/PWM timing, semiconductor switching and physical hardware remain unqualified.",
        )
        metrics = [
            {"label": _text(_dict(case).get("id")) + " · " + name, "value": value}
            for case in _list(lv_sil.get("cases"))
            for name, value in _dict(_dict(case).get("metrics")).items()
            if isinstance(value, (int, float, str)) and not isinstance(value, bool)
        ]
        result["lv_sil"] = {
            "status": _check_status(lv_sil.get("status")),
            "summary": scope,
            "metrics": metrics,
            "waveforms": [
                item["id"]
                for item in artifacts
                if item.get("preview_kind") == "waveform"
                and item["source_path"].startswith(LOGICAL_SOURCE + "/lv-sil/")
            ],
        }
        result["execution"].append(
            {
                "id": "averaged-lv-software-in-loop",
                "label": "C LV-control averaged-plant software-in-loop",
                "status": _check_status(lv_sil.get("status")),
                "detail": scope,
                "artifacts": [
                    identifier
                    for path, identifier in ids_by_source.items()
                    if path.startswith("lv-sil/")
                ],
            }
        )
    procurement = _json(inputs, "procurement/index.json", required=False)
    if isinstance(procurement, dict):
        if procurement.get("kind") != "procurement_candidate_index" or procurement.get(
            "design_revision"
        ) != _dict(cad).get("design_revision"):
            raise AssemblyError(
                "Procurement candidates do not bind the actual CAD revision"
            )
        system = _dict(procurement.get("system"))
        for field, expected in (
            ("placed_component_count", inventory.get("total_build_component_count")),
            ("board_instances", inventory.get("board_instances")),
            ("unique_board_references", inventory.get("component_count")),
            ("original_cad_mpn_instances", inventory.get("selected_mpn_count")),
            (
                "logical_external_instances",
                inventory.get("total_build_external_logical_instances"),
            ),
        ):
            if field in system and system[field] != expected:
                raise AssemblyError(
                    "Procurement and actual CAD inventory counts differ: " + field
                )
        if system.get("physical_external_component_count") is not None:
            raise AssemblyError(
                "Logical external assemblies cannot invent a finished physical component count"
            )
        result["procurement"] = {
            "status": _check_status(procurement.get("status"), "partial"),
            "summary": "Source-backed procurement candidates carry their evidence conditions and remain pending native CAD promotion and physical qualification.",
            "system": system,
            "artifacts": [
                identifier
                for path, identifier in ids_by_source.items()
                if path.startswith("procurement/")
            ],
        }
    return result, boards, gates


def _basis_text(specification, revision, source_hash, pdf_sha256):
    return "\n".join(
        [
            "# Independent NEO reference design basis",
            "",
            _text(
                specification.get("title"), "Independent microinverter reference design"
            ),
            "",
            "This project is an independent engineering reference derived from public requirements. It is not manufacturer internal CAD, a recovered factory implementation or a qualified production inverter.",
            "",
            f"Release revision: {revision}",
            f"Source graph SHA-256: {source_hash}",
            f"Original public datasheet PDF SHA-256: {pdf_sha256}",
            "",
            "The source-bound package distinguishes actual controller CAD, partial power schematics, ideal-switch simulation and scoped firmware/mechanical evidence. Native findings and unresolved component selections remain explicit.",
            "",
            "Engineering approval: not recorded. Manufacturing readiness: blocked. Physical, safety and grid qualification: not performed.",
            "",
            "Use the indexed artifacts, requirements and acceptance gates for this exact release. Device-specific timing, magnetics, power copper, sensing, thermal, insulation and hardware protection require their own reviewed evidence before a physical build or energization.",
            "",
        ]
    )


def _role_selected(role, path):
    if path in FOUNDATIONS or path.startswith("release/"):
        return True
    if role == "design":
        return path.startswith("cad/")
    if role == "simulate":
        return path.startswith(
            ("simulation/", "control-sil/", "grid-sil/", "lv-sil/")
        ) and not (path.startswith("simulation/") and path.endswith(".tsv.gz"))
    if role == "schematic":
        return path.startswith("cad/") and (
            PurePosixPath(path).suffix.lower()
            in {
                ".kicad_pcb",
                ".kicad_pro",
                ".kicad_sch",
                ".kicad_sym",
                ".kicad_mod",
                ".net",
                ".json",
                ".md",
            }
            or PurePosixPath(path).name in {"fp-lib-table", "sym-lib-table"}
        )
    if role == "boq-bom":
        return path.startswith(("mechanics/", "procurement/")) or (
            path.startswith("cad/") and path.endswith(("parts.json", "positions.csv"))
        )
    return path.startswith(("firmware/", "control-sil/", "grid-sil/", "lv-sil/")) or (
        any(
            word in path.lower()
            for word in (
                "verification",
                "evidence",
                "metrics",
                "checks",
                "report",
                "readme",
            )
        )
        and PurePosixPath(path).suffix.lower() in {".json", ".md", ".log", ".txt"}
    )


def _c_sil_reproduction_notes(inputs):
    notes = [
        "C software-in-loop replay requires the exact source checkout and the compiler/toolchain recorded in each report; this ZIP is not a self-contained C replay environment. Firmware C sources/build evidence belong to Test / Debug. Source branch: https://github.com/Ahmadreza-s/board-factory/tree/studio-consistency . The final source commit is recorded in the accompanying English release report, outside this immutable source graph.",
    ]
    for path in (
        "control-sil/report.json",
        "grid-sil/report.json",
        "lv-sil/report.json",
    ):
        report = _json(inputs, path, required=False)
        for item in _list(_dict(report).get("inputs")):
            if not isinstance(item, dict):
                continue
            runner = item.get("path")
            if (
                not isinstance(runner, str)
                or not runner.startswith("scripts/")
                or not runner.endswith(".py")
            ):
                continue
            safe_path(runner)
            checksum = item.get("sha256")
            if not isinstance(checksum, str) or not DIGEST.fullmatch(checksum):
                raise AssemblyError(
                    "A C replay runner has no recorded exact script SHA-256"
                )
            notes.append(
                f"Runner `{runner}` · recorded SHA-256 `{checksum}` · report `{path}`. From the exact source checkout, reproduce with `.venv-engineering/bin/python {runner}`; verify existing canonical outputs with `.venv-engineering/bin/python {runner} --check`. These are reproduction instructions, not a claim that the release assembler executed the C suite."
            )
    return notes


def _input_bindings(inputs, acceptance, context="acceptance.json"):
    for item in _list(_dict(acceptance).get("input_bindings")):
        if not isinstance(item, dict) or not isinstance(item.get("path"), str):
            raise AssemblyError("Acceptance contains an invalid input binding")
        path = item["path"]
        contextual = str(PurePosixPath(context).parent / path)
        if (
            path.startswith(LOGICAL_SOURCE + "/")
            or path in inputs
            or contextual in inputs
        ):
            _check_binding(item, context, inputs)
            continue
        safe_path(path)
        external = ROOT / path
        cursor = ROOT
        linked = False
        for part in PurePosixPath(path).parts:
            cursor /= part
            linked |= cursor.is_symlink()
        if (
            any(part.startswith(".") for part in PurePosixPath(path).parts)
            or linked
            or not external.resolve().is_relative_to(ROOT)
            or not external.is_file()
        ):
            raise AssemblyError("Acceptance names an unavailable external input")
        before = external.stat()
        checksum = hashlib.sha256()
        size = 0
        with external.open("rb") as stream:
            while block := stream.read(1024 * 1024):
                checksum.update(block)
                size += len(block)
                if size > before.st_size:
                    raise AssemblyError(
                        "An acceptance input grew during hashing: " + path
                    )
        after = external.stat()
        if (
            (before.st_size, before.st_mtime_ns, before.st_ino)
            != (after.st_size, after.st_mtime_ns, after.st_ino)
            or item.get("sha256") != checksum.hexdigest()
            or ("bytes" in item and item["bytes"] != size)
        ):
            raise AssemblyError(
                "An acceptance input changed after its recorded checks: " + path
            )


def _producer_bindings(inputs):
    for context in (
        "cad/manifest.json",
        "mechanics/index.json",
        "simulation/evidence.json",
        "firmware/firmware-build.json",
        "firmware/build/firmware-build.json",
        "control-sil/report.json",
        "grid-sil/report.json",
        "lv-sil/report.json",
        "procurement/index.json",
    ):
        report = _json(inputs, context, required=False)
        if not isinstance(report, dict):
            continue
        bindings = []
        for key in ("inputs_sha256", "input_sha256"):
            value = report.get(key)
            if isinstance(value, dict):
                bindings.extend(
                    {"path": path, "sha256": checksum}
                    for path, checksum in value.items()
                )
        for key in ("inputs", "input_bindings"):
            values = _list(report.get(key))
            bindings.extend(
                item
                for item in values
                if isinstance(item, dict) and "path" in item and "sha256" in item
            )
        if context == "simulation/evidence.json":
            recorded_pipeline = _dict(report.get("source")).get("pipeline_sha256")
            if recorded_pipeline is not None:
                bindings.append(
                    {
                        "path": "scripts/lab/neo-reference-simulate.py",
                        "sha256": recorded_pipeline,
                    }
                )
        _input_bindings(inputs, {"input_bindings": bindings}, context)
        for item in _list(report.get("artifacts")):
            if isinstance(item, dict) and "path" in item:
                _check_binding(item, context, inputs)


def _generator_records():
    paths = ("scripts/lab/assemble-neo-reference.py", "src/lab/neo-reference-zip.ts")
    result = []
    for relative in paths:
        path = ROOT / relative
        if path.is_symlink() or not path.is_file():
            raise AssemblyError(
                "A required reference release generator is missing or linked"
            )
        payload = path.read_bytes()
        result.append(
            {
                "path": relative,
                "bytes": len(payload),
                "sha256": sha256(payload),
                "crc32": crc32(payload),
            }
        )
    return result


def _sections(artifacts, *, include_anchors=False):
    sections = {
        "bom": [],
        "simulation": [],
        "firmware": [],
        "mechanics": [],
        "evidence": [],
    }
    for item in artifacts:
        path = item["source_path"][len(LOGICAL_SOURCE) + 1 :]
        if path.startswith("simulation/"):
            sections["simulation"].append(item["id"])
        elif path.startswith(("control-sil/", "grid-sil/", "lv-sil/")):
            sections["simulation"].append(item["id"])
            sections["firmware"].append(item["id"])
        elif path.startswith("firmware/"):
            sections["firmware"].append(item["id"])
        elif path.startswith("mechanics/"):
            sections["mechanics"].append(item["id"])
        else:
            sections["evidence"].append(item["id"])
        if (
            path == "component-evidence.json"
            or path.startswith("procurement/")
            or path.endswith(("parts.json", "modeled-boq.csv", "bom.csv"))
        ):
            sections["bom"].append(item["id"])
    if include_anchors:
        sections["evidence"].extend(["source-manifest", "design-basis"])
    return sections


def assemble_files(source, pdf_sha256):
    inputs = _source_files(source)
    if not DIGEST.fullmatch(pdf_sha256):
        raise AssemblyError("Use the exact original PDF SHA-256")
    if any(path not in inputs for path in FOUNDATIONS):
        raise AssemblyError(
            "The independent foundation/acceptance files are incomplete"
        )
    if any(
        not any(path.startswith(folder + "/") for path in inputs)
        for folder in ("cad", "simulation", "firmware", "mechanics")
    ):
        raise AssemblyError(
            "CAD, simulation, firmware and mechanics source groups must all exist"
        )
    specification = _dict(_json(inputs, "specification.json"))
    requirements = _dict(_json(inputs, "requirements.json"))
    acceptance = _dict(_json(inputs, "acceptance.json"))
    if (
        specification.get("schema_version") != 1
        or specification.get("family_id") != "neo-independent-2500"
        or _dict(specification.get("source_basis")).get("pdf_sha256") != pdf_sha256
    ):
        raise AssemblyError("The independent family/specification/PDF identity differs")
    qualifications = _dict(acceptance.get("qualifications"))
    if (
        acceptance.get("kind") != "independent_inverter_acceptance"
        or qualifications.get("engineering_approved") is not False
        or qualifications.get("manufacturing_ready") is not False
        or qualifications.get("production_inverter_complete") is not False
        or qualifications.get("physical_validation") != "not_performed"
        or qualifications.get("grid_connection_qualified", False) is not False
    ):
        raise AssemblyError(
            "A reference acceptance record cannot claim engineering, factory or production qualification"
        )
    _input_bindings(inputs, acceptance)
    _producer_bindings(inputs)
    original_records = [
        {
            "path": LOGICAL_SOURCE + "/" + path,
            "bytes": len(payload),
            "sha256": sha256(payload),
            "crc32": crc32(payload),
        }
        for path, payload in sorted(inputs.items())
    ]
    generators = _generator_records()
    input_graph = {
        "schema_version": 1,
        "kind": "independent_reference_input_graph",
        "id": "neo-reference",
        "pdf_sha256": pdf_sha256,
        "files": original_records,
        "generators": generators,
    }
    input_hash = sha256(canonical_bytes(input_graph))
    revision = "neo-reference-" + input_hash[:16]
    metadata, cad, simulation = _metadata(inputs, specification)
    public_files = {}
    release_files = {}
    artifacts = []
    private_artifacts = []
    graph_records = []
    for path, payload in sorted(inputs.items()):
        record = _record(path, payload, revision)
        producer = _dict(metadata.get(path))
        for key in (
            "preview_kind",
            "source_preview_kind",
            "artifact_role",
            "board_id",
            "source_revision",
            "basis",
            "inspection_only",
        ):
            if key in producer:
                record[key] = producer[key]
        if "status" in producer:
            record["source_status"] = _check_status(producer["status"])
        reason = (
            _text(
                producer.get("private_reason"),
                "The producer retains this exact source privately.",
            )
            if producer.get("public") is False
            else _private_reason(
                path,
                payload,
                inspection_cam_allowed=producer.get("inspection_cam_allowed") is True,
            )
        )
        binding = {
            "path": record["source_path"],
            "bytes": record["bytes"],
            "sha256": record["sha256"],
            "crc32": record["crc32"],
            "origin": "source",
        }
        if reason:
            private_record = {
                **{key: value for key, value in record.items() if key != "path"},
                "status": "blocked",
                "reason": reason,
            }
            private_artifacts.append(private_record)
            binding["private_artifact"] = private_record
        else:
            public_files[record["path"]] = payload
            artifacts.append(record)
            binding["artifact"] = record
        graph_records.append(binding)
    regions = {
        item.get("board_id"): item["id"]
        for item in artifacts
        if item.get("artifact_role") == "schematic-regions" and item.get("board_id")
    }
    for item in artifacts:
        if item.get("preview_kind") == "schematic" and item.get("board_id") in regions:
            item["regions_artifact_id"] = regions[item["board_id"]]

    def generated(path, payload, identifier, *, public_path=None, anchored=True):
        record = _record("release/" + path, payload, revision, generated=True)
        record["id"] = identifier
        if public_path is not None:
            record["path"] = public_path
        artifacts.append(record)
        public_files[record["path"]] = payload
        release_files[path] = payload
        if anchored:
            graph_records.append(
                {
                    "path": record["source_path"],
                    "bytes": record["bytes"],
                    "sha256": record["sha256"],
                    "crc32": record["crc32"],
                    "origin": "derived",
                    "artifact": record,
                }
            )
        return record

    summary, boards, gates = _ui_summary(
        inputs,
        specification,
        requirements,
        acceptance,
        cad,
        simulation,
        artifacts,
        revision,
    )
    summary["input_graph_sha256"] = input_hash
    generated("ui-summary.json", canonical_bytes(summary), "ui-summary")
    source_artifacts = list(artifacts)
    anchors = [
        {
            "id": "source-manifest",
            "path": "assets/release/source-manifest.json",
            "archive_path": "release/source-manifest.json",
        },
        {
            "id": "design-basis",
            "path": "assets/release/DESIGN-BASIS.md",
            "archive_path": "release/DESIGN-BASIS.md",
        },
    ]
    role_plans = []
    definitions = []
    for role_id, (label, detail) in ROLE_DEFINITIONS.items():
        selected = [
            item
            for item in source_artifacts
            if _role_selected(role_id, item["source_path"][len(LOGICAL_SOURCE) + 1 :])
        ]
        omitted_traces = []
        trace_index = None
        if role_id == "simulate":
            omitted_traces = [
                {
                    key: item[key]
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
                for item in source_artifacts
                if item["source_path"].startswith(LOGICAL_SOURCE + "/simulation/")
                and item["source_path"].endswith(".tsv.gz")
            ]
            trace_index = generated(
                "roles/simulate/trace-index.json",
                canonical_bytes(
                    {
                        "schema_version": 1,
                        "kind": "reference_simulation_external_trace_index",
                        "revision": revision,
                        "input_graph_sha256": input_hash,
                        "reason": "Only simulation/**/*.tsv.gz is excluded from this ZIP to preserve the fixed 96 MiB archive limit. These exact audit and dense edge-window assets remain individually indexed in the public source graph and require the same named, fresh-project browser consent for download. Runnable circuit decks, actual CSV/SVG/log/metrics and full C grid/LV row traces remain in this ZIP.",
                        "archive_max_bytes": MAX_ARCHIVE_BYTES,
                        "files": omitted_traces,
                        "engineering_approved": False,
                        "manufacturing_ready": False,
                        "physical_validation": "not_performed",
                    }
                ),
                "simulation-external-trace-index",
            )
            selected.append(trace_index)
        notes = [
            f"# {label}",
            detail,
            f"Release revision: {revision}",
            f"Immutable input graph SHA-256: {input_hash}",
            f"Original public datasheet PDF SHA-256: {pdf_sha256}",
            "Independent reference only. No canonical engine run/export approval, manufacturer internal-CAD claim, engineering sign-off, manufacturing readiness, physical test or grid-connection qualification is recorded.",
            "The release/source-manifest.json anchor and release/DESIGN-BASIS.md saved-basis copy are included separately and identified in the delivery inventory. Native ZIP-container sources such as FreeCAD FCStd stay private; available exchange geometry and reproduction sources are explicit. Where the Design inventory explicitly includes controller Gerber/drill inspection candidates, their source-bound proof requires zero native findings and successful real exports. Those candidates do not record factory approval; CAM for unrouted or unqualified power boards stays private.",
        ]
        if role_id == "simulate":
            notes.append(
                "The included circuit CSV traces and full C grid/LV row traces are actual recorded data. Dense ngspice audit/interpolation and edge-window TSV.gz files are NOT inside this ZIP: only simulation/**/*.tsv.gz is excluded to preserve the fixed 96 MiB archive limit. Every such exact file remains an individually indexed public asset; trace-index.json records its path, byte count and SHA-256 for separate download under the same named, fresh-project browser consent. Full adaptive native traces remain private when declared, with original hashes and reproduction commands retained in the evidence reports. C supervisory, averaged-grid and averaged-LV results retain their separate scopes."
            )
            notes.append(
                "External ngspice trace inventory (not archive members):\n"
                + (
                    "\n".join(
                        f"- {item['path']} · {item['bytes']} bytes · SHA-256 {item['sha256']}"
                        for item in omitted_traces
                    )
                    or "No external trace files are declared for this release."
                )
            )
        if role_id in {"simulate", "test-debug"}:
            notes.extend(_c_sil_reproduction_notes(inputs))
        note = generated(
            f"roles/{role_id}/DELIVERY.md",
            ("\n\n".join(notes) + "\n").encode(),
            f"notes-{role_id}",
        )
        selected.append(note)
        members = []
        for item in selected:
            relative = item["source_path"][len(LOGICAL_SOURCE) + 1 :]
            members.append(
                {
                    "path": item["path"],
                    "archive_path": (
                        "DELIVERY.md"
                        if item["id"] == note["id"]
                        else "trace-index.json"
                        if trace_index is not None and item["id"] == trace_index["id"]
                        else relative
                    ),
                    "bytes": item["bytes"],
                    "sha256": item["sha256"],
                    "crc32": item["crc32"],
                }
            )
        members.sort(key=lambda item: item["archive_path"])
        identity = {
            "schema_version": 1,
            "kind": "reference_design",
            "role": role_id,
            "status": "partial",
            "revision": revision,
            "input_graph_sha256": input_hash,
            "source_pdf_sha256": pdf_sha256,
            "engineering_approved": False,
            "manufacturing_ready": False,
            "physical_validation": "not_performed",
            "files": list(members),
            "anchors": anchors,
        }
        delivery_artifact = generated(
            f"roles/{role_id}/delivery-manifest.json",
            canonical_bytes(identity),
            f"delivery-manifest-{role_id}",
        )
        members.append(
            {
                "path": delivery_artifact["path"],
                "archive_path": "delivery-manifest.json",
                "bytes": delivery_artifact["bytes"],
                "sha256": delivery_artifact["sha256"],
                "crc32": delivery_artifact["crc32"],
            }
        )
        members.sort(key=lambda item: item["archive_path"])
        definition = {
            "id": role_id,
            "label": label,
            "status": "partial",
            "detail": detail,
            "filename": f"neo-reference-{role_id}.zip",
            "membership_artifact_id": f"role-manifest-{role_id}",
        }
        membership = {
            "schema_version": 1,
            "kind": "reference_role_membership",
            **{
                key: value
                for key, value in definition.items()
                if key != "membership_artifact_id"
            },
            "revision": revision,
            "input_graph_sha256": input_hash,
            "source_pdf_sha256": pdf_sha256,
            "files": members,
            "anchors": anchors,
            "engineering_approved": False,
            "manufacturing_ready": False,
            "physical_validation": "not_performed",
        }
        role_artifact = generated(
            f"roles/{role_id}.json",
            canonical_bytes(membership),
            definition["membership_artifact_id"],
            public_path=f"roles/{role_id}.json",
        )
        role_plans.append((definition, members, role_artifact))
        definitions.append(definition)
    sections = _sections(artifacts, include_anchors=True)
    release_core = {
        "title": _text(
            specification.get("title"), "Independent microinverter reference"
        ),
        "boards": boards,
        "gates": gates,
        "sections": sections,
        "ui_summary": "ui-summary",
        "roles": definitions,
    }
    source_manifest = {
        "schema_version": 1,
        "kind": "independent_reference_source_graph",
        "id": "neo-reference",
        "pdf_sha256": pdf_sha256,
        "revision": revision,
        "input_graph_sha256": input_hash,
        "input_graph": input_graph,
        "files": sorted(graph_records, key=lambda item: item["path"]),
        "release": release_core,
    }
    source_bytes = canonical_bytes(source_manifest)
    source_hash = sha256(source_bytes)
    generated("source-manifest.json", source_bytes, "source-manifest", anchored=False)
    basis_text = _basis_text(specification, revision, source_hash, pdf_sha256)
    basis_hash = sha256(basis_text.encode())
    generated("DESIGN-BASIS.md", basis_text.encode(), "design-basis", anchored=False)
    by_id = {item["id"]: item for item in artifacts}
    anchor_members = [
        {
            "path": anchor["path"],
            "archive_path": anchor["archive_path"],
            "bytes": by_id[anchor["id"]]["bytes"],
            "sha256": by_id[anchor["id"]]["sha256"],
            "crc32": by_id[anchor["id"]]["crc32"],
        }
        for anchor in anchors
    ]
    roles = []
    for definition, members, membership_artifact in role_plans:
        full_members = sorted(
            [*members, *anchor_members], key=lambda item: item["archive_path"]
        )
        payload = stored_zip_bytes(
            (item["archive_path"], public_files[item["path"]]) for item in full_members
        )
        role = {
            **definition,
            "bytes": len(payload),
            "sha256": sha256(payload),
            "crc32": crc32(payload),
            "revision": revision,
            "source_basis_sha256": basis_hash,
            "files": full_members,
            "manifest_path": membership_artifact["path"],
            "manifest_bytes": membership_artifact["bytes"],
            "manifest_sha256": membership_artifact["sha256"],
            "manifest_crc32": membership_artifact["crc32"],
        }
        roles.append(role)
        release_files[f"downloads/{definition['id']}.zip"] = payload
    manifest = {
        "schema_version": 1,
        "kind": "reference_design",
        "id": "neo-reference",
        "title": _text(
            specification.get("title"), "Independent microinverter reference"
        ),
        "revision": revision,
        "source_manifest_sha256": source_hash,
        "source_basis": {
            "document_id": "neo-reference-design-basis",
            "text": basis_text,
            "text_sha256": basis_hash,
            "pdf_sha256": pdf_sha256,
        },
        "engineering_approved": False,
        "physical_testing": "pending",
        "manufacturing_status": "blocked",
        "qualification": {
            "engineering_approved": False,
            "manufacturing_ready": False,
            "physical_validation": "not_performed",
        },
        "ui_summary": "ui-summary",
        "artifacts": sorted(artifacts, key=lambda item: item["id"]),
        "private_artifacts": private_artifacts,
        "boards": boards,
        "sections": sections,
        "gates": gates,
        "roles": roles,
    }
    manifest_bytes = canonical_bytes(manifest)
    manifest_hash = (sha256(manifest_bytes) + "\n").encode()
    for output in (public_files, release_files):
        output["manifest.json"] = manifest_bytes
        output["manifest.sha256"] = manifest_hash
    if _source_files(source) != inputs or _generator_records() != generators:
        raise AssemblyError(
            "The independent source graph changed during release assembly"
        )
    return manifest, release_files, public_files


def _existing_output(path):
    if path.is_symlink():
        raise AssemblyError("Generated release targets cannot be symbolic links")
    if not path.exists():
        return
    if not path.is_dir():
        raise AssemblyError("A generated release target is not a directory")
    if not any(path.iterdir()):
        return
    if any(item.is_symlink() for item in path.rglob("*")):
        raise AssemblyError("Generated output trees cannot contain symbolic links")
    marker = path / "manifest.json"
    try:
        value = json.loads(marker.read_bytes())
    except (OSError, ValueError) as error:
        raise AssemblyError(
            "Refusing to replace an unrelated nonempty output directory"
        ) from error
    if value.get("kind") != "reference_design" or value.get("id") != "neo-reference":
        raise AssemblyError("Refusing to replace an unrelated reference output")


def _check_tree(path, files):
    if path.is_symlink() or not path.is_dir():
        return False
    items = list(path.rglob("*"))
    if any(item.is_symlink() for item in items):
        return False
    actual = {item.relative_to(path).as_posix() for item in items if item.is_file()}
    if actual != set(files):
        return False
    return all(
        not (path / name).is_symlink() and (path / name).read_bytes() == payload
        for name, payload in files.items()
    )


def write_release(source, public, pdf_sha256, *, check=False):
    source = Path(source)
    if source.is_symlink():
        raise AssemblyError("The reference source root cannot be a symbolic link")
    source = source.resolve()
    public = Path(public).absolute()
    if public.resolve().is_relative_to(source) or source.is_relative_to(
        public.resolve()
    ):
        raise AssemblyError(
            "Public assets and source inputs must be independent output trees"
        )
    release = source / "release"
    manifest, release_files, public_files = assemble_files(source, pdf_sha256)
    trees = ((release, release_files), (public, public_files))
    if check:
        if not all(_check_tree(path, files) for path, files in trees):
            raise AssemblyError(
                "Generated reference release files are missing, stale or changed"
            )
        return manifest
    staged = []
    published = []
    try:
        for target, files in trees:
            _existing_output(target)
            target.parent.mkdir(parents=True, exist_ok=True)
            temporary = Path(
                tempfile.mkdtemp(prefix=".neo-reference-assemble-", dir=target.parent)
            )
            staged.append((target, temporary))
            for name, payload in files.items():
                safe_path(name)
                destination = temporary / name
                destination.parent.mkdir(parents=True, exist_ok=True)
                destination.write_bytes(payload)
        for target, temporary in staged:
            backup = None
            if target.exists():
                backup = Path(
                    tempfile.mkdtemp(
                        prefix=".neo-reference-previous-", dir=target.parent
                    )
                )
                backup.rmdir()
                os.replace(target, backup)
            published.append((target, backup))
            os.replace(temporary, target)
        for _, backup in published:
            if backup:
                shutil.rmtree(backup)
    except BaseException:
        for target, backup in reversed(published):
            if target.exists():
                shutil.rmtree(target)
            if backup:
                os.replace(backup, target)
        raise
    finally:
        for _, temporary in staged:
            if temporary.exists():
                shutil.rmtree(temporary)
    return manifest


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE)
    parser.add_argument("--public", type=Path, default=DEFAULT_PUBLIC)
    parser.add_argument("--pdf-sha256", required=True)
    parser.add_argument("--check", action="store_true")
    arguments = parser.parse_args(argv)
    try:
        manifest = write_release(
            arguments.source,
            arguments.public,
            arguments.pdf_sha256,
            check=arguments.check,
        )
    except (AssemblyError, OSError, ValueError, KeyError, TypeError) as error:
        parser.exit(2, f"Reference release refused: {error}\n")
    print(
        f"{'Checked' if arguments.check else 'Assembled'} {manifest['revision']}: {len(manifest['artifacts'])} public artifacts, {len(manifest['private_artifacts'])} explicit private artifacts, {len(manifest['roles'])} consent-bound role inventories."
    )


if __name__ == "__main__":
    main()
