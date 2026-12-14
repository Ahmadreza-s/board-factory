"""Exercise the standalone Lab API and worker with real native engineering tools.

This is software acceptance. No physical target, vendor account, cloud provider,
manufacturing order or engineering sign-off is exercised by this command.
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import shutil
import socket
import subprocess
import sys
import time
import uuid
import zipfile
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "services/engineering"))

import httpx
from board_engineering.review import validate_review_zip

ENGLISH = (
    "Design an STM32F030K6 sensor and control board with a regulated 5 V supply, "
    "1 analog input from 0 to 3.0 V, a nominal filter cutoff of 160 Hz, I2C at "
    "100 kHz, UART at 9600 baud, SWD and one logic control output. Board size 80 x 55 mm."
)
PERSIAN = (
    "یک برد STM32F030K6 با تغذیه ۵ ولت، ۲ ورودی آنالوگ از ۰ تا ۳٫۰ ولت، "
    "فیلتر با فرکانس قطع ۱۶۰۰ هرتز، I2C با فرکانس ۱۰۰ کیلوهرتز، "
    "سریال ۱۱۵۲۰۰ baud و SWD. ابعاد ۹۰ x ۶۵ میلی‌متر. control=PB1"
)
ROLES = {"design", "simulate", "schematic", "boq-bom", "test-debug"}
ROLE_MEMBERS = {
    "design": "electronics/sensor-control.kicad_pro",
    "simulate": "simulation/verification.json",
    "schematic": "electronics/sensor-control.kicad_sch",
    "boq-bom": "mechanical/enclosure.FCStd",
    "test-debug": "firmware/verification.json",
}


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, indent=2, ensure_ascii=False) + "\n")


def wait_for(callback, timeout=30):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        result = callback()
        if result:
            return result
        time.sleep(0.1)
    raise TimeoutError(
        f"Acceptance condition did not complete within {timeout} seconds"
    )


def stop(process):
    if process.poll() is not None:
        return
    process.terminate()
    try:
        process.wait(timeout=10)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait(timeout=5)


def request(prompt, answers=None):
    return {"prompt": prompt, "answers": answers or {}, "documents": []}


def run(output, dual=True, native=True):
    output = output.resolve()
    output.mkdir(parents=True, exist_ok=False)
    with socket.socket() as socket_:
        socket_.bind(("127.0.0.1", 0))
        port = socket_.getsockname()[1]
    env = {
        **os.environ,
        "PYTHONPATH": os.pathsep.join(
            str(ROOT / path) for path in ("services/lab", "services/engineering")
        ),
        "BOARD_FACTORY_LAB_DATA": str(output / "data"),
        "BOARD_FACTORY_LAB_TOKEN": "",
        "BOARD_FACTORY_MOUSER_API_KEY": "",
        "OPENAI_API_KEY": "",
        "LANGSMITH_TRACING": "false",
        "PYTHONDONTWRITEBYTECODE": "1",
    }
    processes, streams = [], []

    def launch(kind):
        args = (
            [
                "-m",
                "uvicorn",
                "lab_app.api:create_app",
                "--factory",
                "--host",
                "127.0.0.1",
                "--port",
                str(port),
            ]
            if kind == "api"
            else ["-m", "lab_app.worker"]
        )
        stream = (output / f"{kind}-{len(processes)}.log").open("wb")
        streams.append(stream)
        process = subprocess.Popen(
            [sys.executable, *args],
            cwd=ROOT,
            env=env,
            stdout=stream,
            stderr=subprocess.STDOUT,
        )
        processes.append(process)
        return process

    client = httpx.Client(base_url=f"http://127.0.0.1:{port}", timeout=30)

    def ready():
        try:
            return client.get("/health").status_code == 200
        except httpx.TransportError:
            return False

    def create(title, brief):
        response = client.post("/projects", json={"title": title, "request": brief})
        assert response.status_code in (200, 201), response.text
        project = response.json()
        assert project["title"] == title and project["version"] == 1
        assert project["request"]["prompt"] == brief["prompt"]
        assert project["request"]["documents"] == brief["documents"]
        assert all(
            project["request"]["answers"].get(k) == v
            for k, v in brief["answers"].items()
        )
        return project

    def plan(project):
        assessment = client.post(f"/projects/{project['id']}/assess", json={})
        assessment.raise_for_status()
        assert assessment.json()["status"] == "ready", assessment.text
        response = client.post(
            f"/projects/{project['id']}/plan", json={"mode": "local"}
        )
        response.raise_for_status()
        proposal = response.json()
        assert proposal["project_id"] == project["id"]
        assert proposal["version"] == project["version"]
        assert len(proposal["agent_plan"]["agent_reports"]) == 3
        assert proposal["agent_plan"]["execution_authorized"] is False
        assert proposal["agent_plan"]["engineering_approved"] is False
        return proposal

    def create_run(project, proposal, key):
        body = {
            "version": project["version"],
            "input_hash": proposal["input_hash"],
            "reviewer": "Standalone acceptance fixture",
            "brief": True,
            "parts": True,
            "changes": True,
            "timeout_seconds": 900,
        }
        response = client.post(
            f"/projects/{project['id']}/runs",
            json=body,
            headers={"Idempotency-Key": key},
        )
        assert response.status_code in (200, 202), response.text
        record = response.json()
        assert record["project_id"] == project["id"]
        assert record["project_version"] == project["version"]
        assert record["input_hash"] == proposal["input_hash"]
        repeated = client.post(
            f"/projects/{project['id']}/runs",
            json=body,
            headers={"Idempotency-Key": key},
        )
        assert repeated.status_code == 200, repeated.text
        assert repeated.json()["id"] == record["id"]
        return record

    try:
        api = launch("api")
        wait_for(ready)
        capabilities = client.get("/capabilities").raise_for_status().json()
        assert capabilities["execution"]["tools_ready"]
        assert capabilities["planning"]["openai"] is False
        assert capabilities["sourcing"]["mouser"] is False
        assert {item["id"] for item in capabilities["integrations"]} == {
            "knowledge",
            "semantic-retrieval",
            "ads",
            "ltspice",
            "chilaboard",
        }
        assert all(
            item["native_verified"] is False and item["scope"] and item["setup"]
            for item in capabilities["integrations"]
        )
        assert client.get("/projects").json() == []
        skills = client.get("/skills").raise_for_status().json()
        assert [skill["id"] for skill in skills] == ["stm32-sensor-control"]
        assert skills[0]["allowed_tools"] and skills[0]["preconditions"]
        assert "bash" not in skills[0]["allowed_tools"]
        assert client.get("/fixtures/stm32f030k6-reference").status_code == 404
        assert client.post("/runs", json={}).status_code == 404
        # Neither an arbitrary legacy ID nor an old worker history can leak into a project.
        assert client.get("/runs/not-a-lab-run").status_code == 404

        clarification = create(
            "Clarification and immutable revision fixture",
            request("STM32 board with 5 V supply and nominal filter cutoff 160 Hz"),
        )
        base = f"/projects/{clarification['id']}"
        missing = client.post(base + "/assess", json={}).raise_for_status().json()
        assert missing["status"] == "needs_clarification" and missing["design"] is None
        assert {q["field"] for q in missing["questions"]} >= {"adc_min_v", "adc_max_v"}
        blocked_plan = (
            client.post(base + "/plan", json={"mode": "local"})
            .raise_for_status()
            .json()
        )
        assert (
            blocked_plan["input_hash"] is None
            and blocked_plan["assessment"]["status"] == "needs_clarification"
        )
        fixed = request(
            clarification["request"]["prompt"], {"adc_min_v": 0.0, "adc_max_v": 3.0}
        )
        clarification = (
            client.patch(
                base,
                json={"version": 1, "title": clarification["title"], "request": fixed},
            )
            .raise_for_status()
            .json()
        )
        assert clarification["version"] == 2
        assert (
            client.patch(
                base,
                json={"version": 1, "title": "stale edit", "request": fixed},
            ).status_code
            == 409
        )
        approved = plan(clarification)
        edited = (
            client.patch(
                base,
                json={
                    "version": 2,
                    "title": clarification["title"],
                    "request": request(ENGLISH),
                },
            )
            .raise_for_status()
            .json()
        )
        assert (
            edited["version"] == 3
            and edited["assessment"] is None
            and edited["plan"] is None
        )
        assert (
            client.post(
                base + "/runs",
                json={
                    "version": 2,
                    "input_hash": approved["input_hash"],
                    "reviewer": "stale review",
                    "brief": True,
                    "parts": True,
                    "changes": True,
                },
            ).status_code
            == 409
        )
        blocked = create("Unsupported design fixture", request(ENGLISH + " Add USB"))
        unsupported = client.post(f"/projects/{blocked['id']}/assess", json={}).json()
        assert unsupported["status"] == "unsupported" and unsupported["design"] is None
        blocked_plan = (
            client.post(f"/projects/{blocked['id']}/plan", json={"mode": "local"})
            .raise_for_status()
            .json()
        )
        assert (
            blocked_plan["input_hash"] is None
            and blocked_plan["assessment"]["status"] == "unsupported"
        )

        conflict_request = request(ENGLISH)
        conflict_request["documents"] = [
            {
                "id": "alternate-supply",
                "title": "Conflicting supply",
                "text": "supply 3.3 V",
            }
        ]
        conflict = create("Conflicting source fixture", conflict_request)
        conflict_base = f"/projects/{conflict['id']}"
        assessment = (
            client.post(conflict_base + "/assess", json={}).raise_for_status().json()
        )
        assert assessment["status"] == "needs_clarification"
        assert any(q["field"] == "supply_v" for q in assessment["questions"])
        conflict_request["answers"] = {"supply_v": 5.0}
        conflict = (
            client.patch(
                conflict_base,
                json={
                    "version": 1,
                    "title": conflict["title"],
                    "request": conflict_request,
                },
            )
            .raise_for_status()
            .json()
        )
        plan(conflict)

        cancelled_project = create("Cancellation fixture", request(ENGLISH))
        cancelled = create_run(
            cancelled_project, plan(cancelled_project), "cancel-" + uuid.uuid4().hex
        )
        cancelled = (
            client.post(f"/runs/{cancelled['id']}/cancel", json={})
            .raise_for_status()
            .json()
        )
        assert cancelled["status"] == "cancelled"
        resumed = (
            client.post(f"/runs/{cancelled['id']}/resume", json={})
            .raise_for_status()
            .json()
        )
        assert resumed["status"] == "queued"
        assert (
            client.post(f"/runs/{resumed['id']}/cancel", json={}).json()["status"]
            == "cancelled"
        )

        cases = [("English sensor and control", ENGLISH)]
        if dual:
            cases.append(("کنترل و سنسور STM32", PERSIAN))
        accepted = []
        for index, (title, brief) in enumerate(cases):
            project = create(title, request(brief))
            proposal = plan(project)
            false_review = {
                "version": project["version"],
                "input_hash": proposal["input_hash"],
                "reviewer": "Missing consent fixture",
                "brief": False,
                "parts": True,
                "changes": True,
            }
            response = client.post(f"/projects/{project['id']}/runs", json=false_review)
            assert response.status_code in (409, 422), response.text
            for field, false_value in (
                ("brief", 1),
                ("parts", 1.0),
                ("changes", "true"),
            ):
                malformed = {**false_review, "brief": True, field: false_value}
                response = client.post(
                    f"/projects/{project['id']}/runs", json=malformed
                )
                assert response.status_code == 422, response.text
            accepted.append(
                {
                    "project": project,
                    "plan": proposal,
                    "run": create_run(project, proposal, f"native-{index}"),
                }
            )
        assert len({case["run"]["input_hash"] for case in accepted}) == len(accepted)

        # Restart the actual API after acceptance; persisted projects and queued jobs must survive.
        stop(api)
        launch("api")
        wait_for(ready)
        for case in accepted:
            restored = (
                client.get(f"/projects/{case['project']['id']}")
                .raise_for_status()
                .json()
            )
            assert restored["request"] == case["project"]["request"]
            assert any(r["id"] == case["run"]["id"] for r in restored["runs"])
        if not native:
            report = {
                "status": "passed",
                "scope": "API contract only; no native job executed",
                "checked_at": datetime.now(UTC).isoformat(),
                "projects": accepted,
                "project_restart_persistence": True,
                "stale_plan_rejected": True,
                "native_execution": "not_run",
                "engineering_approved": False,
            }
            write_json(output / "contract-acceptance.json", report)
            print(
                f"Standalone Lab API contract acceptance passed: {output / 'contract-acceptance.json'}",
                flush=True,
            )
            return report
        worker = launch("worker")
        first_id = accepted[0]["run"]["id"]

        def owned_attempt():
            current = client.get(f"/runs/{first_id}").raise_for_status().json()
            return (
                current
                if current["status"] == "running" and current.get("attempts")
                else None
            )

        owned = wait_for(owned_attempt, 30)
        abandoned_id = owned["attempts"][-1]["id"]
        worker.kill()
        worker.wait(timeout=10)
        print(
            "Killed the standalone worker; frozen project acceptance must recover in a new attempt",
            flush=True,
        )
        launch("worker")
        last = {}
        for index, case in enumerate(accepted):
            run_id = case["run"]["id"]

            def terminal(run_id=run_id, index=index):
                current = client.get(f"/runs/{run_id}").raise_for_status().json()
                marker = (current["status"], current.get("stage"))
                if last.get(run_id) != marker:
                    print(f"Project {index + 1}: {marker}", flush=True)
                    last[run_id] = marker
                return (
                    current
                    if current["status"] in {"succeeded", "failed", "cancelled"}
                    else None
                )

            finished = wait_for(terminal, 900)
            assert finished["status"] == "succeeded", finished.get("error")
            assert finished["project_id"] == case["project"]["id"]
            if index == 0:
                assert finished["attempts"][0]["id"] == abandoned_id
                assert finished["attempts"][0]["status"] == "abandoned"
                assert len(finished["attempts"]) >= 2
                assert all(
                    a["input_hash"] == finished["input_hash"]
                    for a in finished["attempts"]
                )
            assert finished["engineering_approved"] is False
            assert finished["result"]["physical_testing"] == "pending"
            stages = finished["result"]["stages"]
            assert stages["native_design"]["erc"]["errors"] == 0
            assert stages["native_design"]["drc"]["errors"] == 0
            assert stages["native_design"]["drc"]["unconnected"] == 0
            assert stages["firmware"]["reproducibility"]["matched_images"] == 3
            assert stages["mechanics"]["critical_conflicts"] == 0
            previews = client.get(f"/runs/{run_id}/previews").raise_for_status().json()
            assert previews["project_id"] == case["project"]["id"]
            assert previews["project_version"] == case["project"]["version"]
            assert previews["design_revision"] == finished["design_revision"]
            assert {p["kind"] for p in previews["previews"]} == {
                "pcb",
                "schematic",
                "mechanical",
            }
            for preview in previews["previews"]:
                assert preview["available"] and preview["inspection_only"]
                response = client.get(preview["download_path"]).raise_for_status()
                assert len(response.content) == preview["bytes"]
                assert hashlib.sha256(response.content).hexdigest() == preview["sha256"]
                assert response.headers["etag"] == f'"{preview["sha256"]}"'
            artifacts = finished["artifacts"]
            package = next(a for a in artifacts if a["path"].endswith("/review.zip"))
            artifact_path = f"/runs/{run_id}/artifacts/{package['id']}"
            assert package["export_locked"]
            assert client.get(artifact_path).status_code == 409
            roles = client.get(f"/runs/{run_id}/deliverables").raise_for_status().json()
            assert {r["id"] for r in roles["roles"]} == ROLES
            assert all(
                r["status"] == "awaiting_approval" and r["download_path"] is None
                for r in roles["roles"]
            )
            bad = {
                "reviewer": "Wrong hash fixture",
                "input_hash": finished["input_hash"],
                "artifact_id": package["id"],
                "sha256": "0" * 64,
            }
            assert (
                client.post(f"/runs/{run_id}/export-review", json=bad).status_code
                == 409
            )
            bad["sha256"] = package["sha256"]
            released = (
                client.post(f"/runs/{run_id}/export-review", json=bad)
                .raise_for_status()
                .json()
            )
            assert released["review"]["export"]["sha256"] == package["sha256"]
            content = client.get(artifact_path).raise_for_status().content
            assert hashlib.sha256(content).hexdigest() == package["sha256"]
            archive_path = output / f"project-{index + 1}-review.zip"
            archive_path.write_bytes(content)
            verified = validate_review_zip(
                archive_path,
                expected_revision=finished["design_revision"],
                expected_input_hash=finished["input_hash"],
                expected_zip_sha256=package["sha256"],
            )
            with zipfile.ZipFile(io.BytesIO(content)) as archive:
                bundle = json.loads(archive.read("input-bundle.json"))
                provenance = bundle["application"]
                assert provenance["project_id"] == case["project"]["id"]
                assert provenance["project_version"] == case["project"]["version"]
                assert provenance["agent_plan"] == case["plan"]["agent_plan"]
                coverage = json.loads(archive.read("requirement-coverage.json"))
                assert [
                    c["requirement_id"] for c in coverage if c["status"] == "pending"
                ] == ["REQ-PHYSICAL"]
                for kind in ("development_board", "custom_pcb"):
                    bench = json.loads(archive.read(f"bench/{kind}.record.json"))
                    assert bench["status"] == "pending" and bench["board_kind"] == kind
                    assert all(m["observed"] is None for m in bench["measurements"])
            roles = client.get(f"/runs/{run_id}/deliverables").raise_for_status().json()
            deliveries = {}
            for role in roles["roles"]:
                assert role["status"] == (
                    "partial"
                    if role["id"] in {"simulate", "schematic"}
                    else "available"
                )
                response = client.get(role["download_path"]).raise_for_status()
                digest = hashlib.sha256(response.content).hexdigest()
                assert response.headers["etag"] == f'"{digest}"'
                with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
                    assert archive.testzip() is None
                    assert ROLE_MEMBERS[role["id"]] in archive.namelist()
                    metadata = json.loads(archive.read("delivery-manifest.json"))
                    assert metadata["approved_package_sha256"] == package["sha256"]
                    assert metadata["design_revision"] == finished["design_revision"]
                    assert metadata["engineering_approved"] is False
                    assert metadata["physical_testing"] == "pending"
                    members = metadata["files"]
                    assert set(archive.namelist()) == {m["path"] for m in members} | {
                        "delivery-manifest.json"
                    }
                    for member in members:
                        payload = archive.read(member["path"])
                        assert len(payload) == member["bytes"]
                        assert hashlib.sha256(payload).hexdigest() == member["sha256"]
                deliveries[role["id"]] = {
                    "sha256": digest,
                    "bytes": len(response.content),
                    "status": role["status"],
                }
            events = client.get(f"/runs/{run_id}/events").raise_for_status().json()
            assert events, "Successful execution has no persisted event evidence"
            case.update(run=finished, verified_archive=verified, deliveries=deliveries)

        report = {
            "schema_version": 1,
            "status": "passed",
            "checked_at": datetime.now(UTC).isoformat(),
            "data_directory": str(output / "data"),
            "projects": accepted,
            "fresh_product_api": True,
            "project_restart_persistence": True,
            "actual_worker_crash_recovery": True,
            "optimistic_revision_conflicts": True,
            "stale_plan_rejected": True,
            "unreviewed_generation_rejected": True,
            "unapproved_export_rejected": True,
            "wrong_hash_export_rejected": True,
            "all_role_hashes_verified": True,
            "graphical_inspection_hashes_verified": True,
            "archived_project_plan_provenance": True,
            "physical_testing": "pending",
            "engineering_approved": False,
        }
        write_json(output / "acceptance.json", report)
        print(
            f"Standalone Lab native acceptance passed: {output / 'acceptance.json'}",
            flush=True,
        )
        return report
    finally:
        client.close()
        for process in reversed(processes):
            stop(process)
        for stream in streams:
            stream.close()


def integrity_probe(source_data: Path, output: Path):
    """Mutate only an isolated copy of published native evidence, then restore it."""
    output = output.resolve()
    output.mkdir(parents=True, exist_ok=False)
    data = output / "data"
    shutil.copytree(source_data.resolve(), data)
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    env = {
        **os.environ,
        "PYTHONPATH": os.pathsep.join(
            str(ROOT / path) for path in ("services/lab", "services/engineering")
        ),
        "BOARD_FACTORY_LAB_DATA": str(data),
        "BOARD_FACTORY_LAB_TOKEN": "",
        "OPENAI_API_KEY": "",
        "BOARD_FACTORY_MOUSER_API_KEY": "",
        "PYTHONDONTWRITEBYTECODE": "1",
    }
    with (output / "api.log").open("wb") as log:
        process = subprocess.Popen(
            [
                sys.executable,
                "-m",
                "uvicorn",
                "lab_app.api:create_app",
                "--factory",
                "--host",
                "127.0.0.1",
                "--port",
                str(port),
            ],
            cwd=ROOT,
            env=env,
            stdout=log,
            stderr=subprocess.STDOUT,
        )
        with httpx.Client(base_url=f"http://127.0.0.1:{port}", timeout=30) as client:

            def ready():
                try:
                    return client.get("/health").status_code == 200
                except httpx.TransportError:
                    return False

            try:
                wait_for(ready)
                chosen = None
                for summary in client.get("/projects").raise_for_status().json():
                    project = (
                        client.get(f"/projects/{summary['id']}")
                        .raise_for_status()
                        .json()
                    )
                    for record in project["runs"]:
                        if (
                            record["status"] == "succeeded"
                            and record["review"]["export"]
                        ):
                            chosen = record
                            break
                    if chosen:
                        break
                assert chosen, (
                    "Integrity verification requires an approved actual native run"
                )
                run_id = chosen["id"]
                current = [
                    a
                    for a in chosen["artifacts"]
                    if a["attempt_id"] == chosen["result"]["attempt_id"]
                ]
                pcb = next(
                    a
                    for a in current
                    if a["path"].endswith("/electronics/sensor-control.kicad_pcb")
                )
                preview = next(
                    a
                    for a in current
                    if a["path"].endswith("/preview/pcb/sensor-control.svg")
                )
                archive = next(
                    a for a in current if a["path"].endswith("/outputs/review.zip")
                )
                cases = []
                for kind, artifact, targets in (
                    ("native_pcb", pcb, [f"/runs/{run_id}/artifacts/{pcb['id']}"]),
                    ("native_preview", preview, [f"/runs/{run_id}/previews/pcb"]),
                    (
                        "review_archive",
                        archive,
                        [
                            f"/runs/{run_id}/artifacts/{archive['id']}",
                            *[
                                f"/runs/{run_id}/deliverables/{role}"
                                for role in sorted(ROLES)
                            ],
                        ],
                    ),
                ):
                    path = data / "engine" / artifact["path"]
                    original = path.read_bytes()
                    assert hashlib.sha256(original).hexdigest() == artifact["sha256"]
                    baseline = {}
                    for target in targets:
                        response = client.get(target).raise_for_status()
                        baseline[target] = hashlib.sha256(response.content).hexdigest()
                    changed = (
                        (original + b"\n")
                        if kind == "native_pcb"
                        else (
                            original[: len(original) // 2]
                            + bytes([original[len(original) // 2] ^ 1])
                            + original[len(original) // 2 + 1 :]
                        )
                    )
                    rejected = {}
                    try:
                        path.write_bytes(changed)
                        for target in targets:
                            response = client.get(target)
                            assert response.status_code == 409, (
                                kind,
                                target,
                                response.status_code,
                                response.text[:300],
                            )
                            rejected[target] = response.status_code
                    finally:
                        path.write_bytes(original)
                    assert path.read_bytes() == original
                    assert (
                        source_data.resolve() / "engine" / artifact["path"]
                    ).read_bytes() == original
                    for target in targets:
                        response = client.get(target).raise_for_status()
                        assert (
                            hashlib.sha256(response.content).hexdigest()
                            == baseline[target]
                        )
                        assert response.headers["etag"] == f'"{baseline[target]}"'
                    cases.append(
                        {
                            "kind": kind,
                            "artifact_id": artifact["id"],
                            "sha256": artifact["sha256"],
                            "rejected": rejected,
                            "restored_downloads": baseline,
                        }
                    )
                report = {
                    "status": "passed",
                    "checked_at": datetime.now(UTC).isoformat(),
                    "project_id": chosen["project_id"],
                    "run_id": run_id,
                    "isolated_copy": str(data),
                    "original_native_evidence_unchanged": True,
                    "cases": cases,
                }
                write_json(output / "integrity-acceptance.json", report)
                print(
                    f"Standalone Lab HTTP integrity acceptance passed: {output / 'integrity-acceptance.json'}",
                    flush=True,
                )
                return report
            finally:
                stop(process)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--single", action="store_true")
    parser.add_argument(
        "--integrity-data",
        type=Path,
        help="Probe HTTP tamper rejection against an isolated copy of actual native Lab data",
    )
    parser.add_argument(
        "--contract-only",
        action="store_true",
        help="Check the new product API without executing queued native jobs",
    )
    args = parser.parse_args()
    directory = args.output or ROOT / "dist/lab/acceptance" / (
        datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ") + "-" + uuid.uuid4().hex[:6]
    )
    if args.integrity_data:
        integrity_probe(args.integrity_data, directory)
    else:
        run(directory, dual=not args.single, native=not args.contract_only)
