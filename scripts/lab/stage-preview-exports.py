"""Stage exact native role packages for separate protected-browser download consent.

This command never records canonical engine export approval. It reads the local
project/engine SQLite database in read-only mode and writes only a new private
staging directory. Every requested run requires its exact input and source ZIP
hash on the command line; the browser still requires named content-bound consent.
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import re
import shutil
import sqlite3
import stat
import sys
import tempfile
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from zipfile import ZIP_DEFLATED, BadZipFile, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "services/engineering"))

from board_engineering.customer_deliverables import (
    MATLAB_BUILDER,
    MAX_PACKAGE_BYTES,
    MAX_ROLE_BYTES,
    ROLES,
    _add_bytes,
    _availability,
)
from board_engineering.review import validate_review_zip

IDENTIFIER = re.compile(r"[A-Za-z0-9_.:-]{1,128}")
DIGEST = re.compile(r"[a-f0-9]{64}")
CONSENT_NOTE = (
    "Staged for named content-bound browser download consent. "
    "No canonical engine export approval or engineering sign-off is recorded."
)


class StagingError(ValueError):
    """The requested source bytes cannot be staged under this authorization."""


@dataclass(frozen=True)
class Authorization:
    run_id: str
    input_hash: str
    sha256: str


def _identifier(value):
    return (
        isinstance(value, str)
        and IDENTIFIER.fullmatch(value) is not None
        and value not in {".", ".."}
    )


def parse_authorization(value):
    parts = value.rsplit(":", 2)
    if (
        len(parts) != 3
        or not _identifier(parts[0])
        or not DIGEST.fullmatch(parts[1])
        or not DIGEST.fullmatch(parts[2])
    ):
        raise argparse.ArgumentTypeError(
            "Use RUN_ID:INPUT_SHA256:SOURCE_REVIEW_ZIP_SHA256 with exact lowercase hashes"
        )
    return Authorization(*parts)


@contextmanager
def readonly_database(data):
    """No Store constructor, schema creation, database mutation or approval API."""
    engine = Path(data).resolve() / "engine"
    path = engine / "jobs.sqlite3"
    if engine.is_symlink() or path.is_symlink() or not path.is_file():
        raise StagingError("The local lab database must be an existing regular file")
    connection = sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=30)
    try:
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA query_only=ON")
        connection.execute("PRAGMA trusted_schema=OFF")
        connection.execute("BEGIN")
        for table in ("metadata", "lab_metadata"):
            if [
                row[0] for row in connection.execute(f"SELECT version FROM {table}")
            ] != [1]:
                raise StagingError("The local lab database version is unsupported")
        yield connection
    finally:
        connection.close()


def _object(payload, label):
    if not isinstance(payload, str) or len(payload) > 2 * 1024 * 1024:
        raise StagingError(label + " is missing or exceeds its bound")
    try:
        value = json.loads(payload)
    except (ValueError, RecursionError) as error:
        raise StagingError(label + " is invalid") from error
    if not isinstance(value, dict):
        raise StagingError(label + " must be an object")
    return value


def _run_record(connection, authorization):
    run = connection.execute(
        """SELECT r.*, l.project_id, l.project_version,
            p.version AS current_project_version, b.request AS brief_request,
            pl.project_id AS plan_project_id, pl.version AS plan_version,
            pl.input_hash AS plan_input_hash
        FROM runs r
        JOIN lab_run_links l ON l.run_id=r.id
        JOIN lab_projects p ON p.id=l.project_id
        JOIN lab_briefs b ON b.project_id=l.project_id AND b.version=l.project_version
        JOIN lab_plans pl ON pl.id=l.plan_id
        WHERE r.id=?""",
        (authorization.run_id,),
    ).fetchone()
    if run is None:
        raise StagingError(
            "The authorized run is not linked to an actual lab project revision"
        )
    if (
        run["status"] != "succeeded"
        or run["skill_id"] != "stm32-sensor-control"
        or run["input_hash"] != authorization.input_hash
        or run["plan_input_hash"] != authorization.input_hash
        or run["plan_project_id"] != run["project_id"]
        or run["plan_version"] != run["project_version"]
        or type(run["project_version"]) is not int
        or not 1 <= run["project_version"] <= run["current_project_version"]
        or not all(
            _identifier(run[key])
            for key in ("id", "project_id", "design_revision", "current_attempt")
        )
    ):
        raise StagingError(
            "The authorized run, project revision or STM32 execution identity differs"
        )
    request = _object(run["request"], "The accepted run request")
    result = _object(run["result"], "The current native result")
    frozen_brief = _object(run["brief_request"], "The frozen project brief")
    try:
        stm32 = request["design"]["firmware"]["part_number"].upper().startswith("STM32")
        coherent = (
            request["skill_id"] == "stm32-sensor-control"
            and request["design"]["revision"] == run["design_revision"]
            and request["prompt_request"] == frozen_brief
            and stm32
            and result["run_id"] == run["id"]
            and result["attempt_id"] == run["current_attempt"]
            and result["input_hash"] == authorization.input_hash
            and result["design_revision"] == run["design_revision"]
            and result["engineering_approved"] is False
            and result["physical_testing"] == "pending"
            and result["native_errors_resolved"] is True
            and result["toolchain_smoke_passed"] is True
        )
    except (KeyError, TypeError, AttributeError) as error:
        raise StagingError(
            "The accepted STM32 request/native result is incomplete"
        ) from error
    if not coherent:
        raise StagingError(
            "The accepted STM32 request/native result does not match the authorized source"
        )
    attempt = connection.execute(
        "SELECT run_id,status,input_hash FROM attempts WHERE id=?",
        (run["current_attempt"],),
    ).fetchone()
    generation_review = connection.execute(
        "SELECT reviewer,approved_at FROM run_reviews WHERE run_id=?", (run["id"],)
    ).fetchone()
    if (
        attempt is None
        or tuple(attempt) != (run["id"], "succeeded", authorization.input_hash)
        or generation_review is None
        or not generation_review["reviewer"]
        or not generation_review["approved_at"]
    ):
        raise StagingError(
            "The current native attempt or original generation review is unavailable"
        )
    path = f"runs/{run['id']}/attempts/{run['current_attempt']}/outputs/review.zip"
    artifacts = connection.execute(
        "SELECT id,run_id,attempt_id,path,bytes,sha256 FROM artifacts WHERE run_id=? AND attempt_id=? AND path=?",
        (run["id"], run["current_attempt"], path),
    ).fetchall()
    if len(artifacts) != 1:
        raise StagingError(
            "Exactly one indexed review ZIP must belong to the current native attempt"
        )
    artifact = artifacts[0]
    if (
        not _identifier(artifact["id"])
        or artifact["sha256"] != authorization.sha256
        or type(artifact["bytes"]) is not int
        or not 22 <= artifact["bytes"] <= MAX_PACKAGE_BYTES
    ):
        raise StagingError(
            "The indexed source ZIP differs from the explicit content authorization"
        )
    return dict(run), dict(artifact), request


def _package_path(engine, relative, run_id, attempt_id):
    parts = ("runs", run_id, "attempts", attempt_id, "outputs", "review.zip")
    if (
        PurePosixPath(relative).parts != parts
        or PurePosixPath(relative).as_posix() != relative
    ):
        raise StagingError(
            "The source ZIP path is outside the authorized native attempt"
        )
    path = engine
    for part in parts:
        path /= part
        if path.is_symlink():
            raise StagingError("The indexed source ZIP cannot contain symbolic links")
    if not path.resolve().is_relative_to(engine.resolve()) or not path.is_file():
        raise StagingError(
            "The indexed source ZIP is missing or outside the lab engine"
        )
    return path


def _read_package(path, expected_bytes, expected_hash):
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0)
    with os.fdopen(os.open(path, flags), "rb") as source:
        observed = os.fstat(source.fileno())
        if not stat.S_ISREG(observed.st_mode) or observed.st_size != expected_bytes:
            raise StagingError("The indexed source ZIP length or file type changed")
        payload = source.read(MAX_PACKAGE_BYTES + 1)
    if (
        len(payload) != expected_bytes
        or hashlib.sha256(payload).hexdigest() != expected_hash
    ):
        raise StagingError("The source ZIP bytes changed after publication")
    return payload


def _verified_source(connection, engine, authorization):
    run, artifact, request = _run_record(connection, authorization)
    path = _package_path(engine, artifact["path"], run["id"], run["current_attempt"])
    payload = _read_package(path, artifact["bytes"], authorization.sha256)
    try:
        review = validate_review_zip(
            path,
            expected_revision=run["design_revision"],
            expected_input_hash=authorization.input_hash,
            expected_zip_sha256=authorization.sha256,
        )
        if review["zip_sha256"] != authorization.sha256:
            raise StagingError(
                "The native review validation did not match its authorized digest"
            )
        _package_path(engine, artifact["path"], run["id"], run["current_attempt"])
        if _read_package(path, artifact["bytes"], authorization.sha256) != payload:
            raise StagingError("The native source changed during validation")
        with ZipFile(io.BytesIO(payload)) as archive:
            manifest = json.loads(archive.read("release-manifest.json"))
            bundle = json.loads(archive.read("input-bundle.json"))
            if (
                manifest["run_id"] != run["id"]
                or manifest["attempt_id"] != run["current_attempt"]
                or manifest["input_hash"] != authorization.input_hash
                or bundle["request"] != request
            ):
                raise StagingError(
                    "The source ZIP belongs to a different run, attempt or accepted request"
                )
    except (
        OSError,
        KeyError,
        TypeError,
        ValueError,
        RuntimeError,
        BadZipFile,
    ) as error:
        raise StagingError(
            "The source review ZIP failed complete integrity validation"
        ) from error
    candidate = {
        "project_id": run["project_id"],
        "project_version": run["project_version"],
        "run_id": run["id"],
        "design_revision": run["design_revision"],
        "input_hash": authorization.input_hash,
        "attempt_id": run["current_attempt"],
        "artifact_id": artifact["id"],
        "sha256": authorization.sha256,
        "bytes": len(payload),
        "downloads": [],
    }
    return candidate, payload


def _role_package(source, candidate, role_id, specification):
    status, detail, selected, nominal = _availability(source, role_id, specification)
    if selected is None or status not in {"available", "partial"}:
        raise StagingError(
            f"The verified source lacks actual deliverables for {role_id}"
        )
    identity = {
        "schema_version": 1,
        "role": role_id,
        "status": status,
        **{
            key: candidate[key]
            for key in (
                "project_id",
                "project_version",
                "run_id",
                "design_revision",
                "input_hash",
                "attempt_id",
                "artifact_id",
            )
        },
        "source_package_sha256": candidate["sha256"],
        "authorization": "browser_consent_required",
        "engineering_approved": False,
        "physical_testing": "pending",
    }
    notes = [
        f"# {specification.label}",
        detail,
        f"Design revision `{candidate['design_revision']}`.",
        f"Source review package SHA-256 `{candidate['sha256']}`.",
        CONSENT_NOTE,
        "Physical testing, actual fit and engineering qualification remain pending.",
    ]
    if role_id == "schematic":
        notes.append(
            "Keep the native KiCad files and local libraries together for Altium's KiCad Import Wizard. A native Altium schematic and validation remain pending."
        )
    members = []
    buffer = io.BytesIO()
    with ZipFile(buffer, "w") as delivery:
        for name in selected:
            _add_bytes(delivery, members, name, source.read(name))
        if nominal:
            _add_bytes(
                delivery,
                members,
                "matlab/build_stm32_analog_model.m",
                MATLAB_BUILDER.encode(),
            )
            _add_bytes(
                delivery,
                members,
                "matlab/nominal-channels.json",
                (
                    json.dumps(
                        {
                            "design_revision": candidate["design_revision"],
                            "channels": nominal,
                        },
                        indent=2,
                        allow_nan=False,
                    )
                    + "\n"
                ).encode(),
            )
            notes.append(
                "With licensed MATLAB and Simulink, run matlab/build_stm32_analog_model.m to create the nominal loaded RC model. No native .slx execution is recorded here."
            )
        if role_id == "boq-bom":
            _add_bytes(
                delivery,
                members,
                "mechanical/modeled-boq.csv",
                b"item,quantity,evidence\nTray,1,tray.step\nLid,1,lid.step\n",
            )
            notes.append(
                "The mechanical BOQ counts the modeled tray and lid. Review fasteners and assembly requirements in ASSEMBLY.md."
            )
        readme = ("\n\n".join(notes) + "\n").encode()
        _add_bytes(delivery, members, "DELIVERY.md", readme)
        _add_bytes(delivery, members, "NOTES/DELIVERY.md", readme)
        delivery.writestr(
            ZipInfo("delivery-manifest.json"),
            (
                json.dumps({**identity, "files": members}, indent=2, allow_nan=False)
                + "\n"
            ).encode(),
            compress_type=ZIP_DEFLATED,
        )
    payload = buffer.getvalue()
    if len(payload) > MAX_ROLE_BYTES:
        raise StagingError("A staged role ZIP exceeds its bounded download size")
    download = {
        "id": role_id,
        "label": specification.label,
        "status": status,
        "detail": detail,
        "file": f"{candidate['run_id']}/{role_id}.zip",
        "filename": f"board-factory-{role_id}.zip",
        "bytes": len(payload),
        "sha256": hashlib.sha256(payload).hexdigest(),
    }
    return download, payload


def _private_output(data, output):
    output = Path(output).absolute()
    if output.is_symlink():
        raise StagingError("The private staging directory cannot be a symbolic link")
    resolved = output.resolve()
    forbidden = (Path(data).resolve(), ROOT / "public", ROOT / "out")
    if any(resolved == path or resolved.is_relative_to(path) for path in forbidden):
        raise StagingError(
            "Stage outside canonical lab data and public/build output directories"
        )
    if output.exists() and (not output.is_dir() or any(output.iterdir())):
        raise StagingError(
            "Use a new or empty private staging directory; existing consent bytes cannot be replaced"
        )
    return output


def stage_preview_exports(data, output, authorizations):
    authorizations = list(authorizations)
    if not authorizations:
        raise StagingError(
            "At least one exact run/input/source-ZIP authorization is required"
        )
    if any(
        not isinstance(item, Authorization)
        or not _identifier(item.run_id)
        or not DIGEST.fullmatch(item.input_hash)
        or not DIGEST.fullmatch(item.sha256)
        for item in authorizations
    ):
        raise StagingError(
            "Every staging request must include valid exact content authorization"
        )
    if len({item.run_id for item in authorizations}) != len(authorizations):
        raise StagingError("A run may be authorized only once per staging manifest")
    output = _private_output(data, output)
    engine = Path(data).resolve() / "engine"
    candidates = []
    files = []
    with readonly_database(data) as connection:
        for authorization in authorizations:
            candidate, payload = _verified_source(connection, engine, authorization)
            with ZipFile(io.BytesIO(payload)) as source:
                for role_id, specification in ROLES.items():
                    download, role_bytes = _role_package(
                        source, candidate, role_id, specification
                    )
                    candidate["downloads"].append(download)
                    files.append((download["file"], role_bytes))
            candidates.append(candidate)
    manifest = {
        "version": 1,
        "authorization": "local-staging-browser-consent-required",
        "candidates": candidates,
    }
    output.parent.mkdir(parents=True, exist_ok=True)
    temporary = Path(
        tempfile.mkdtemp(prefix=".browser-consent-staging-", dir=output.parent)
    )
    try:
        for relative, payload in files:
            destination = temporary / relative
            destination.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            with destination.open("xb") as stream:
                os.fchmod(stream.fileno(), 0o600)
                stream.write(payload)
        with (temporary / "exports.json").open("x", encoding="utf-8") as stream:
            os.fchmod(stream.fileno(), 0o600)
            json.dump(manifest, stream, indent=2, ensure_ascii=False, allow_nan=False)
            stream.write("\n")
        os.replace(temporary, output)
    except BaseException:
        shutil.rmtree(temporary)
        raise
    return manifest


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--data",
        type=Path,
        required=True,
        help="Existing local LAB_DATA root; opened read-only",
    )
    parser.add_argument(
        "--output",
        type=Path,
        required=True,
        help="New or empty private staging directory",
    )
    parser.add_argument(
        "--authorize",
        type=parse_authorization,
        action="append",
        required=True,
        metavar="RUN:INPUT_SHA256:REVIEW_ZIP_SHA256",
        help="Authorize staging only these exact source bytes; repeat for each run",
    )
    arguments = parser.parse_args(argv)
    try:
        manifest = stage_preview_exports(
            arguments.data, arguments.output, arguments.authorize
        )
    except (OSError, sqlite3.Error, StagingError, BadZipFile) as error:
        parser.exit(2, f"Staging refused: {error}\n")
    print(
        f"Staged {len(manifest['candidates'])} verified run(s) for named browser consent: {arguments.output / 'exports.json'}"
    )


if __name__ == "__main__":
    main()
