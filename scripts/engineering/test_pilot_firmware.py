"""Compile and execute the reviewed portable C firmware with memory/UB sanitizers."""

import argparse
import json
import os
import subprocess
from pathlib import Path


def run_host_tests(source, output, compiler):
    output.mkdir(parents=True, exist_ok=True)
    executable = output / "firmware-host-tests"
    command = [
        str(compiler),
        "-std=c11",
        "-O1",
        "-g",
        "-Wall",
        "-Wextra",
        "-Werror",
        "-pedantic",
        "-fsanitize=address,undefined",
        "-fno-omit-frame-pointer",
        "-I",
        str(source),
        *[str(source / p) for p in ("bf_app.c", "bf_i2c.c", "bf_adc.c", "test_host.c")],
        "-o",
        str(executable),
    ]
    result = subprocess.run(
        command, capture_output=True, text=True, timeout=60, check=True
    )
    (output / "compile.log").write_text(result.stdout + result.stderr)
    result = subprocess.run(
        [str(executable.resolve())],
        capture_output=True,
        text=True,
        timeout=30,
        check=True,
        env={
            **os.environ,
            "ASAN_OPTIONS": "detect_leaks=0:halt_on_error=1",
            "UBSAN_OPTIONS": "halt_on_error=1",
        },
    )
    (output / "execute.log").write_text(result.stdout + result.stderr)
    evidence = json.loads(result.stdout)
    if (
        evidence["status"] != "passed"
        or evidence["groups"] != 4
        or evidence["assertions"] < 100000
    ):
        raise ValueError("Incomplete portable firmware test evidence")
    evidence.update(
        sanitizers=["address", "undefined"], physical_execution="not tested"
    )
    (output / "results.json").write_text(json.dumps(evidence, indent=2) + "\n")
    return evidence


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--cc", type=Path, required=True)
    args = parser.parse_args()
    print(json.dumps(run_host_tests(args.source, args.output, args.cc)))
