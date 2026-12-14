import json
import os
import subprocess
import sys
import threading
import time

import pytest
from board_engineering.config import ROOT
from board_engineering.worker import work_one


def test_executor_upgrade_cannot_silently_change_an_accepted_run(
    store, accepted, monkeypatch
):
    from board_engineering.config import file_hash

    monkeypatch.setattr(
        "board_engineering.workflow.file_hash",
        lambda path: "0" * 64 if path.name == "worker.py" else file_hash(path),
    )
    assert work_one(store, "changed-executor", threading.Event())
    run = store.get(accepted["id"])
    assert run["status"] == "failed" and "Executor source differs" in run["error"]
    assert run["result"] is None


def test_graceful_worker_restart_requeues_original_inputs(store, accepted):
    stop = threading.Event()
    stop.set()
    assert work_one(store, "stopping-worker", stop)
    run = store.get(accepted["id"])
    assert run["status"] == "queued" and run["input_hash"] == accepted["input_hash"]
    assert run["attempts"][0]["status"] == "abandoned" and run["artifacts"] == []


def test_running_cancellation_stops_the_owned_attempt(store, accepted):
    thread = threading.Thread(
        target=lambda: work_one(store, "cancel-worker", threading.Event())
    )
    thread.start()
    deadline = time.monotonic() + 10
    try:
        while time.monotonic() < deadline:
            if store.get(accepted["id"])["stage"] == "validate":
                break
            time.sleep(0.01)
        else:
            pytest.fail("Worker never entered the input-validation stage")
        store.cancel(accepted["id"])
        thread.join(timeout=10)
        assert not thread.is_alive()
        run = store.get(accepted["id"])
        assert run["status"] == "cancelled" and run["result"] is None
        assert not run["engineering_approved"]
    finally:
        thread.join(timeout=10)


def test_missing_tool_is_actionable_and_checkpoints_survive_reopening(
    store, accepted, monkeypatch
):
    monkeypatch.setenv(
        "BOARD_FACTORY_NGSPICE", str(store.settings.data / "does-not-exist")
    )
    assert work_one(store, "missing-tool-worker", threading.Event())
    run = store.get(accepted["id"])
    assert run["status"] == "failed"
    assert "ngspice" in run["error"] and "engineering:bootstrap" in run["error"]
    assert not run["engineering_approved"]
    assert any(a["path"].endswith("toolchain.json") for a in run["artifacts"])
    import sqlite3

    from langgraph.checkpoint.sqlite import SqliteSaver

    with sqlite3.connect(
        store.settings.data / "checkpoints.sqlite3", check_same_thread=False
    ) as db:
        saved = list(
            SqliteSaver(db).list(
                {"configurable": {"thread_id": run["attempts"][0]["id"]}}
            )
        )
    assert any(
        "validate" in c.checkpoint["channel_values"].get("completed", []) for c in saved
    )


@pytest.mark.parametrize("reason", ["timeout", "parent-death", "signal"])
def test_watchdog_stops_payload_and_descendants(tmp_path, reason):
    marker = tmp_path / "descendant-was-not-killed"
    started = tmp_path / "started"
    child_script = (
        "import time,pathlib; time.sleep(2); pathlib.Path("
        + repr(str(marker))
        + ").write_text('unexpected')"
    )
    parent_script = (
        "import subprocess,sys,time,pathlib; subprocess.Popen([sys.executable,'-c',"
        + repr(child_script)
        + "]); pathlib.Path("
        + repr(str(started))
        + ").touch(); time.sleep(30)"
    )
    process = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "board_engineering.watchdog",
            "0.5" if reason == "timeout" else "30",
            sys.executable,
            "-c",
            parent_script,
        ],
        env={**os.environ, "PYTHONPATH": str(ROOT / "services/engineering")},
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
    )
    try:
        deadline = time.monotonic() + 5
        while not started.exists() and time.monotonic() < deadline:
            time.sleep(0.02)
        assert started.exists()
        if reason == "parent-death":
            process.stdin.close()
        elif reason == "signal":
            process.terminate()
        process.wait(timeout=5)
        assert process.returncode != 0
        time.sleep(2.1)
        assert not marker.exists()
    finally:
        if process.poll() is None:
            process.kill()
        process.wait()


def test_deadline_failure_is_retained_and_never_approved(
    store, accepted, request_model, registry
):
    # An actual stage process is interrupted by the run deadline, independently of HTTP.
    store.cancel(accepted["id"])
    short = request_model.model_copy(update={"timeout_seconds": 1})
    run, _ = store.create(
        short.model_dump(mode="json"), registry.bundle(short), reviewer="Test operator"
    )
    assert work_one(store, "deadline-worker", threading.Event())
    result = store.get(run["id"])
    assert result["status"] == "failed" and result["result"] is None
    assert "deadline" in result["error"].lower()
    evidence = next(
        a for a in result["artifacts"] if a["path"].endswith("failure.json")
    )
    path, _ = store.artifact(run["id"], evidence["id"])
    assert json.loads(path.read_text())["input_hash"] == result["input_hash"]
