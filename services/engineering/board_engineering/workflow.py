"""Durable LangGraph checkpoints plus independently leased tool execution."""

from __future__ import annotations

import html
import itertools
import json
import os
import sqlite3
import subprocess
import sys
import time
import zipfile
from typing import TypedDict

from langgraph.checkpoint.sqlite import SqliteSaver
from langgraph.graph import END, START, StateGraph

from .checks import requirement_coverage
from .config import file_hash, now, write_json
from .models import SkillOutput
from .registry import verify_snapshot

STAGES = (
    "validate",
    "preflight",
    "native_design",
    "simulation",
    "firmware",
    "mechanics",
    "debugger_configuration",
)
PILOT_STAGES = (
    "validate",
    "preflight",
    "synthesis",
    "rules",
    "native_design",
    "simulation",
    "firmware",
    "mechanics",
)


class Cancelled(RuntimeError):
    pass


class WorkerStopping(RuntimeError):
    pass


class WorkflowState(TypedDict):
    input_hash: str
    run_id: str
    attempt_id: str
    completed: list[str]
    result: dict


class Execution:
    def __init__(self, store, job, stop):
        self.store, self.job, self.stop = store, job, stop
        self.inputs = store.settings.data / "runs" / job["run_id"] / "inputs"
        self.directory = self.inputs.parent / "attempts" / job["attempt_id"]
        self.out = self.directory / "outputs"
        self.out.mkdir(parents=True)
        self.started = time.monotonic()
        self.last_heartbeat = 0
        self.stages = (
            PILOT_STAGES
            if job["request"]["skill_id"] == "stm32-sensor-control"
            else STAGES
        )

    def check(self):
        if self.stop.is_set():
            raise WorkerStopping("Worker stopped; accepted job will be requeued")
        if time.monotonic() - self.started > self.job["request"]["timeout_seconds"]:
            raise TimeoutError(
                "Run deadline exceeded; increase timeout_seconds and resume"
            )
        if time.monotonic() - self.last_heartbeat > min(
            self.store.settings.lease_seconds / 4, 1
        ):
            if self.store.heartbeat(self.job) == "cancelling":
                raise Cancelled("Run cancelled by request")
            self.last_heartbeat = time.monotonic()

    def stage(self, name):
        self.check()
        verify_snapshot(self.inputs, self.job["input_hash"])
        self.store.stage(self.job, name, f"Running {name.replace('_', ' ')}")
        log = self.out / "logs" / f"worker-{name}.log"
        log.parent.mkdir(exist_ok=True)
        env = dict(
            os.environ,
            PYTHONPATH=str(self.inputs / "services/engineering"),
            PYTHONDONTWRITEBYTECODE="1",
            LANGSMITH_TRACING="false",
            BOARD_FACTORY_ENGINEERING_TOOLS=str(self.store.settings.root / ".tools"),
            BOARD_FACTORY_MANAGED_PROCESS_GROUP="1",
        )
        remaining = self.job["request"]["timeout_seconds"] - (
            time.monotonic() - self.started
        )
        timeout = min(remaining, 360)
        command = [
            sys.executable,
            "-m",
            "board_engineering.handler",
            name,
            str(self.out),
            self.job["input_hash"],
        ]
        # The watchdog holds the entire payload process group; its stdin is a
        # parent-liveness pipe that closes even if this worker is killed with SIGKILL.
        with log.open("wb") as stream:
            process = subprocess.Popen(
                [
                    sys.executable,
                    "-m",
                    "board_engineering.watchdog",
                    str(timeout),
                    *command,
                ],
                cwd=self.inputs,
                env=env,
                stdin=subprocess.PIPE,
                stdout=stream,
                stderr=subprocess.STDOUT,
            )
            try:
                while process.poll() is None:
                    self.check()
                    time.sleep(0.1)
            finally:
                if process.stdin:
                    process.stdin.close()
                if process.poll() is None:
                    process.terminate()
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()
        if process.returncode:
            raise RuntimeError(
                f"{name} failed (exit {process.returncode}): {log.read_text(errors='replace')[-2500:]}"
            )
        result = json.loads((self.out / f"stage-{name}.json").read_text())
        self.check()
        return result

    def package(self):
        self.check()
        bundle = verify_snapshot(self.inputs, self.job["input_hash"])
        stages = {
            name: json.loads((self.out / f"stage-{name}.json").read_text())
            for name in self.stages
        }
        native = stages["native_design"]
        result = {
            "run_id": self.job["run_id"],
            "attempt_id": self.job["attempt_id"],
            "input_hash": self.job["input_hash"],
            "design_revision": bundle["request"]["design"]["revision"],
            "skill_version": bundle["skill"]["version"],
            "toolchain_smoke_passed": True,
            "native_errors_resolved": True,
            "engineering_approved": False,
            "native_warnings": native["erc"]["warnings"] + native["drc"]["warnings"],
            "stages": stages,
            "physical_testing": "pending",
            "open_items": bundle["request"]["design"]["unknowns"]
            + bundle["request"]["design"]["assumptions"],
            "completed_at": now(),
        }
        result = SkillOutput.model_validate(result).model_dump(mode="json")
        if self.job["request"]["skill_id"] == "stm32-sensor-control":
            from .pilot_evidence import coverage as pilot_coverage

            coverage = pilot_coverage(bundle["request"]["design"], stages, self.job)
        else:
            coverage = requirement_coverage(
                bundle["request"]["design"], stages, self.job
            )
        write_json(self.out / "requirement-coverage.json", coverage)
        write_json(self.out / "report.json", result)
        write_json(self.out / "input-bundle.json", bundle)
        native_project = (
            "sensor-control"
            if self.job["request"]["skill_id"] == "stm32-sensor-control"
            else "STM32F030K6T6TR_Devel"
        )
        (self.out / "README.md").write_text(
            f"# STM32 engineering review package\n\nOpen electronics/{native_project}.kicad_pro in the pinned KiCad toolchain. The electronics folder contains the native schematic, PCB and local libraries. manufacturing contains native plot/drill/BOM/placement exports; simulation contains actual decks and numerical evidence; firmware contains source, its generated hardware contract and built images.\n\n"
            + f"Design revision: {result['design_revision']}\n\nAccepted input hash: {result['input_hash']}\n\n"
            + (
                "Read firmware/source/README.md for the BF3 protocol and firmware/verification.json for host and target evidence. The analog, shadow-register and tolerance models are recorded in simulation/verification.json, firmware/register-simulation/results.json and mechanical/verification.json. Use bench/BRINGUP.md for the pending physical test fixture. Development-board observations and custom-PCB measurements use separate records.\n\n"
                if self.job["request"]["skill_id"] == "stm32-sensor-control"
                else ""
            )
            + "Read report.json, requirement-coverage.json, verification and the release manifest before using the outputs. Physical operation and engineering approval remain pending. The archive is a review artifact; repeat execution uses the matching Board Factory repository and pinned dependencies.\n"
        )
        (self.out / "report.html").write_text(
            '<!doctype html><html lang="en"><meta charset="utf-8"><title>STM32 engineering evidence</title><h1>STM32 engineering execution</h1><p>Engineering approval and physical testing remain open.</p><pre>'
            + html.escape(json.dumps(result, indent=2))
            + "</pre></html>"
        )
        files = self.files()
        pilot = self.job["request"]["skill_id"] == "stm32-sensor-control"
        if pilot:
            from .review import assert_native_unchanged, create_review_record

            assert_native_unchanged(
                self.out,
                result["design_revision"],
                self.job["input_hash"],
                stages["native_design"]["baseline"]["sha256"],
            )
            files.append(create_review_record(self.out, self.job, files))
        write_json(
            self.out / "release-manifest.json",
            {
                "schema_version": 1,
                "run_id": self.job["run_id"],
                "attempt_id": self.job["attempt_id"],
                "input_hash": self.job["input_hash"],
                "engineering_approved": False,
                "files": [
                    {
                        "path": p.relative_to(self.out).as_posix(),
                        "bytes": p.stat().st_size,
                        "sha256": file_hash(p),
                    }
                    for p in files
                ],
            },
        )
        if pilot:
            from .review import validate_release

            validate_release(
                self.out,
                expected_revision=result["design_revision"],
                expected_input_hash=self.job["input_hash"],
            )
        with zipfile.ZipFile(
            self.out / "review.zip", "w", zipfile.ZIP_DEFLATED
        ) as archive:
            for path in [*files, self.out / "release-manifest.json"]:
                archive.write(path, path.relative_to(self.out).as_posix())
        self.check()
        return result

    def files(self):
        result = []
        for path in sorted(self.out.rglob("*")):
            relative = path.relative_to(self.out)
            if (
                path.is_file()
                and not path.is_symlink()
                and "freecad-user" not in relative.parts
                and not (
                    relative.parts[:2] == ("firmware", "build")
                    and path.name not in ("application.elf", "application.map")
                )
            ):
                result.append(path)
        return result

    def run(self):
        bundle = verify_snapshot(self.inputs, self.job["input_hash"])
        for item in bundle["files"]:
            if (
                item["path"].startswith("services/engineering/board_engineering/")
                and file_hash(self.store.settings.root / item["path"]) != item["sha256"]
            ):
                raise ValueError(
                    "Executor source differs from the accepted revision. Restore its sources or create a new run"
                )
        builder = StateGraph(WorkflowState)
        for stage in self.stages:

            def execute(state, name=stage):
                if (
                    state["input_hash"] != self.job["input_hash"]
                    or state["attempt_id"] != self.job["attempt_id"]
                ):
                    raise ValueError(
                        "Checkpoint belongs to different inputs or attempt"
                    )
                self.stage(name)
                return {"completed": [*state["completed"], name]}

            builder.add_node(stage, execute)
        builder.add_node("package", lambda _state: {"result": self.package()})
        chain = [START, *self.stages, "package", END]
        for previous, following in itertools.pairwise(chain):
            builder.add_edge(previous, following)
        with sqlite3.connect(
            self.store.settings.data / "checkpoints.sqlite3",
            check_same_thread=False,
            timeout=30,
        ) as db:
            db.execute("PRAGMA journal_mode=WAL")
            graph = builder.compile(checkpointer=SqliteSaver(db))
            return graph.invoke(
                {
                    "input_hash": self.job["input_hash"],
                    "run_id": self.job["run_id"],
                    "attempt_id": self.job["attempt_id"],
                    "completed": [],
                    "result": {},
                },
                {"configurable": {"thread_id": self.job["attempt_id"]}},
            )["result"]
