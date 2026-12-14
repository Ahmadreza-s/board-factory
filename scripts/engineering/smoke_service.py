"""Exercise real HTTP restart, worker crash/recovery and the actual STM32 toolchain."""

import argparse
import hashlib
import io
import json
import os
import socket
import subprocess
import sys
import time
import uuid
import zipfile
from datetime import UTC, datetime
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parents[2]


def wait_for(predicate, timeout=30):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        value = predicate()
        if value:
            return value
        time.sleep(0.15)
    raise TimeoutError("Engineering smoke check timed out")


def stop(process, force=False):
    if process and process.poll() is None:
        process.kill() if force else process.terminate()
        try:
            process.wait(timeout=8)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path)
    args = parser.parse_args()
    label = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ") + "-" + uuid.uuid4().hex[:6]
    data = (args.data or ROOT / "dist/engineering/phase-1-smoke" / label).resolve()
    if data.exists():
        raise ValueError("Smoke output directory must be new")
    data.mkdir(parents=True)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    env = dict(
        os.environ,
        PYTHONPATH=str(ROOT / "services/engineering"),
        BOARD_FACTORY_ENGINEERING_DATA=str(data),
        LANGSMITH_TRACING="false",
    )
    processes, streams = [], []

    def launch(kind, extra_env=None):
        stream = (data / f"{kind}-{len(processes)}.log").open("wb")
        streams.append(stream)
        command = (
            [
                "-m",
                "uvicorn",
                "board_engineering.api:create_app",
                "--factory",
                "--host",
                "127.0.0.1",
                "--port",
                str(port),
            ]
            if kind == "api"
            else ["-m", "board_engineering.worker"]
        )
        process = subprocess.Popen(
            [sys.executable, *command],
            cwd=ROOT,
            env={**env, **(extra_env or {})},
            stdout=stream,
            stderr=subprocess.STDOUT,
        )
        processes.append(process)
        return process

    client = httpx.Client(base_url=f"http://127.0.0.1:{port}", timeout=10)

    def ready():
        try:
            return client.get("/health").status_code == 200
        except httpx.TransportError:
            return False

    last_stage = None

    def terminal(run_id):
        nonlocal last_stage
        run = client.get("/runs/" + run_id).raise_for_status().json()
        marker = (run["status"], run["stage"], len(run["attempts"]))
        if marker != last_stage:
            print(f"Run {run_id[:8]}: {marker}", flush=True)
            last_stage = marker
        return run if run["status"] in ("succeeded", "failed", "cancelled") else None

    try:
        api = launch("api")
        wait_for(ready)
        design = client.get("/fixtures/stm32f030k6-reference").raise_for_status().json()
        request = {
            "skill_id": "stm32-reference-verify",
            "design": design,
            "timeout_seconds": 900,
        }
        plan = client.post("/reviews/plan", json=request).raise_for_status().json()
        reviewed = {
            "run": request,
            "input_hash": plan["input_hash"],
            "reviewer": "Reference smoke test",
            "brief": True,
            "parts": True,
            "changes": True,
        }
        assert client.post("/runs", json=request).status_code == 409
        first = client.post(
            "/reviews/runs",
            json=reviewed,
            headers={"Idempotency-Key": "smoke-reference"},
        )
        assert first.status_code == 202, first.text
        run = first.json()
        replay = client.post(
            "/reviews/runs",
            json=reviewed,
            headers={"Idempotency-Key": "smoke-reference"},
        )
        assert replay.status_code == 200 and replay.json()["id"] == run["id"]
        stop(api)
        api = launch("api")
        wait_for(ready)
        assert client.get("/runs/" + run["id"]).json()["status"] == "queued"
        print("Accepted job survived an actual HTTP service restart", flush=True)

        worker = launch("worker")

        def reached_native():
            record = client.get("/runs/" + run["id"]).json()
            if record["status"] == "failed":
                raise RuntimeError(record["error"])
            return record if record["stage"] == "native_design" else None

        before_crash = wait_for(reached_native, 60)
        stop(worker, force=True)
        print(
            "Killed the owning worker; recovery must abandon its fenced attempt",
            flush=True,
        )
        worker = launch("worker")
        # The HTTP service also restarts while the independently owned job recovers.
        stop(api)
        api = launch("api")
        wait_for(ready)
        finished = wait_for(lambda: terminal(run["id"]), 900)
        assert finished["status"] == "succeeded", finished["error"]
        assert [a["status"] for a in finished["attempts"]] == ["abandoned", "succeeded"]
        assert len({a["input_hash"] for a in finished["attempts"]}) == 1
        successful_attempt = finished["attempts"][-1]["id"]
        assert all(a["attempt_id"] == successful_attempt for a in finished["artifacts"])
        assert (
            not finished["engineering_approved"]
            and finished["result"]["physical_testing"] == "pending"
        )
        checkpoints = (
            client.get(f"/runs/{run['id']}/checkpoints").raise_for_status().json()
        )
        assert any(
            c["attempt_id"] == before_crash["attempts"][0]["id"]
            and "preflight" in c["completed"]
            for c in checkpoints
        )
        assert any(
            c["attempt_id"] == successful_attempt and "mechanics" in c["completed"]
            for c in checkpoints
        )
        package_record = next(
            a for a in finished["artifacts"] if a["path"].endswith("/review.zip")
        )
        package_url = f"/runs/{run['id']}/artifacts/{package_record['id']}"
        assert client.get(package_url).status_code == 409
        client.post(
            f"/runs/{run['id']}/export-review",
            json={
                "reviewer": "Reference smoke test",
                "input_hash": finished["input_hash"],
                "artifact_id": package_record["id"],
                "sha256": package_record["sha256"],
            },
        ).raise_for_status()
        package = client.get(package_url).raise_for_status().content
        assert hashlib.sha256(package).hexdigest() == package_record["sha256"]
        with zipfile.ZipFile(io.BytesIO(package)) as archive:
            assert archive.testzip() is None
            manifest = json.loads(archive.read("release-manifest.json"))
            for item in manifest["files"]:
                payload = archive.read(item["path"])
                assert (
                    len(payload) == item["bytes"]
                    and hashlib.sha256(payload).hexdigest() == item["sha256"]
                )
        (data / "stm32-phase-1-review.zip").write_bytes(package)
        stop(worker)

        # A separate accepted run must fail usefully when a required tool is absent.
        missing_plan = (
            client.post("/reviews/plan", json=request).raise_for_status().json()
        )
        missing = (
            client.post(
                "/reviews/runs",
                json={**reviewed, "input_hash": missing_plan["input_hash"]},
            )
            .raise_for_status()
            .json()
        )
        worker = launch(
            "worker", {"BOARD_FACTORY_NGSPICE": str(data / "missing-ngspice")}
        )
        failed = wait_for(lambda: terminal(missing["id"]), 90)
        stop(worker)
        assert (
            failed["status"] == "failed"
            and "ngspice" in failed["error"]
            and "engineering:bootstrap" in failed["error"]
        )
        assert failed["result"] is None and not failed["engineering_approved"]
        resumed = client.post(f"/runs/{missing['id']}/resume").raise_for_status().json()
        assert (
            resumed["status"] == "queued"
            and resumed["input_hash"] == failed["input_hash"]
        )
        assert (
            client.post(f"/runs/{missing['id']}/cancel")
            .raise_for_status()
            .json()["status"]
            == "cancelled"
        )
        report = {
            "checked_at": datetime.now(UTC).isoformat(),
            "data_directory": str(data),
            "accepted_job_survived_http_restart": True,
            "worker_sigkill_recovered": True,
            "isolated_attempts": True,
            "persistent_checkpoints": len(checkpoints),
            "idempotent_acceptance": True,
            "missing_tool_actionable": True,
            "resume_and_queued_cancellation": True,
            "verified_package_files": len(manifest["files"]),
            "succeeded_run": finished,
            "missing_tool_run": failed,
        }
        (data / "acceptance.json").write_text(json.dumps(report, indent=2) + "\n")
        print(
            f"Phase 1 real-tool acceptance passed. Evidence: {data / 'acceptance.json'}",
            flush=True,
        )
    finally:
        client.close()
        for process in reversed(processes):
            stop(process)
        for stream in streams:
            stream.close()


if __name__ == "__main__":
    main()
