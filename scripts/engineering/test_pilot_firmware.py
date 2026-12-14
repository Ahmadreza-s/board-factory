"""Run the portable firmware tests or the target adapter with a register model."""

import argparse
import json
import os
import subprocess
from pathlib import Path


def compile_and_run(source, output, compiler, test_file, executable_name, flags=()):
    output.mkdir(parents=True, exist_ok=True)
    executable = output / executable_name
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
        *flags,
        *[str(source / p) for p in ("bf_app.c", "bf_i2c.c", "bf_adc.c", test_file)],
        "-o",
        str(executable),
    ]
    result = subprocess.run(
        command, capture_output=True, text=True, timeout=60, check=False
    )
    (output / "compile.log").write_text(result.stdout + result.stderr)
    result.check_returncode()
    result = subprocess.run(
        [str(executable.resolve())],
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
        env={
            **os.environ,
            "ASAN_OPTIONS": "detect_leaks=0:halt_on_error=1",
            "UBSAN_OPTIONS": "halt_on_error=1",
        },
    )
    (output / "execute.log").write_text(result.stdout + result.stderr)
    result.check_returncode()
    return json.loads(result.stdout)


def run_host_tests(source, output, compiler):
    evidence = compile_and_run(
        source, output, compiler, "test_host.c", "firmware-host-tests"
    )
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


def run_register_tests(source, output, compiler, generated, libopencm3):
    executable_name = "firmware-register-tests"
    try:
        evidence = compile_and_run(
            source,
            output,
            compiler,
            "test_registers.c",
            executable_name,
            flags=(
                "-DSTM32F0",
                "-I",
                str(generated),
                "-isystem",
                str(libopencm3 / "include"),
            ),
        )
    finally:
        (output / executable_name).unlink(missing_ok=True)
    if evidence.get("status") != "passed" or evidence.get("assertions", 0) <= 0:
        raise ValueError("Missing firmware register simulation evidence")
    evidence.update(
        evidence_kind="simulation",
        sanitizers=["address", "undefined"],
        physical_execution="not tested",
        scope=(
            "Production adapter running natively on the host with shadow STM32 registers. "
            "The model exercises startup configuration, discrete SysTick, ADC-order telemetry, "
            "UART error handling, I2C register transactions, output lease and watchdog feeds. "
            "It does not model electrical signals, UART timing, watchdog reset latency, CPU "
            "instructions, interrupt priority, or peripheral timing."
        ),
    )
    (output / "results.json").write_text(json.dumps(evidence, indent=2) + "\n")
    return evidence


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--cc", type=Path, required=True)
    parser.add_argument("--generated", type=Path)
    parser.add_argument("--libopencm3", type=Path)
    args = parser.parse_args()
    if (args.generated is None) != (args.libopencm3 is None):
        parser.error("--generated and --libopencm3 are required together")
    result = (
        run_register_tests(
            args.source, args.output, args.cc, args.generated, args.libopencm3
        )
        if args.generated is not None
        else run_host_tests(args.source, args.output, args.cc)
    )
    print(json.dumps(result))
