"""Record an existing engineering benchmark in a local MLflow SQLite database."""

import argparse
import hashlib
import json
import math
import os
import re
import time
from pathlib import Path


COUNT_FIELDS = ("cases", "passed", "failed", "assessments", "false_acceptances")
TIMING_FIELDS = ("minimum_ms", "median_ms", "p95_ms", "maximum_ms")


def read_metrics(report):
    with report.open("rb") as stream:
        raw = stream.read(8 * 1024 * 1024 + 1)
    if len(raw) > 8 * 1024 * 1024:
        raise ValueError("The evaluation report exceeds 8 MiB")
    data = json.loads(raw)
    if data["schema_version"] != 1 or data["engineering_approved"] is not False:
        raise ValueError("Use a Board Factory version 1 evaluation report")
    intake = data["intake"]
    counts = {name: intake[name] for name in COUNT_FIELDS}
    timings = {name: intake["timing"][name] for name in TIMING_FIELDS}
    if any(type(value) is not int or value < 0 for value in counts.values()):
        raise ValueError("Benchmark counts must be nonnegative integers")
    if counts["cases"] != counts["passed"] + counts["failed"]:
        raise ValueError("Passed and failed counts must account for all cases")
    if any(
        type(value) not in (int, float) or not math.isfinite(value) or value < 0
        for value in timings.values()
    ):
        raise ValueError("Benchmark timings must be finite nonnegative numbers")
    for field in ("benchmark_id", "benchmark_revision", "status"):
        if not re.fullmatch(r"[a-zA-Z0-9._-]{1,100}", intake[field]):
            raise ValueError("Invalid benchmark metadata")
    if not re.fullmatch(r"[0-9a-f]{64}", intake["benchmark_sha256"]):
        raise ValueError("Invalid benchmark digest")
    params = {
        name: intake[name]
        for name in ("benchmark_id", "benchmark_revision", "benchmark_sha256", "status")
    }
    params["report_sha256"] = hashlib.sha256(raw).hexdigest()
    return params, {**counts, **timings}


def track_evaluation(report, directory):
    params, metrics = read_metrics(report)
    os.environ["MLFLOW_DISABLE_TELEMETRY"] = "true"
    from mlflow.entities import Metric, Param
    from mlflow.tracking import MlflowClient

    directory = directory.resolve()
    directory.mkdir(parents=True, exist_ok=True)
    database = directory / "tracking.sqlite3"
    if database.is_symlink() or any(char in str(database) for char in "?#"):
        raise ValueError(
            "Choose a local database path without a link or URI delimiters"
        )
    client = MlflowClient(tracking_uri=f"sqlite:///{database.as_posix()}")
    name = "board-factory-engineering"
    experiment = client.get_experiment_by_name(name)
    experiment_id = (
        experiment.experiment_id
        if experiment
        else client.create_experiment(
            name,
            artifact_location=(directory / "artifacts").as_uri(),
        )
    )
    recorded = client.create_run(
        experiment_id,
        run_name=params["benchmark_id"],
        tags={
            "evidence_scope": "offline_benchmark_only",
            "engineering_approved": "false",
        },
    ).info.run_id
    try:
        timestamp = int(time.time() * 1000)
        client.log_batch(
            recorded,
            metrics=[
                Metric(key, value, timestamp, 0) for key, value in metrics.items()
            ],
            params=[Param(key, value) for key, value in params.items()],
        )
    except Exception:
        client.set_terminated(recorded, status="FAILED")
        raise
    client.set_terminated(recorded)
    saved = client.get_run(recorded)
    if (
        saved.info.status != "FINISHED"
        or saved.data.params != params
        or saved.data.metrics != metrics
    ):
        raise RuntimeError("The local MLflow record did not match the benchmark")
    return {
        "run_id": recorded,
        "report_sha256": params["report_sha256"],
        "metrics": metrics,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("--store", type=Path, required=True)
    args = parser.parse_args()
    try:
        result = track_evaluation(args.report, args.store)
    except ImportError:
        parser.exit(2, "Install the optional requirements-mlflow.txt environment.\n")
    except (OSError, KeyError, TypeError, ValueError, RuntimeError) as error:
        parser.exit(2, f"{error}\n")
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
