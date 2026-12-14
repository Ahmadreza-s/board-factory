"""Build and validate the PIR carrier, controller, load model and CAD handoff."""

import argparse
from bisect import bisect_left
import hashlib
from pathlib import Path
import subprocess
import sys
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from common import ROOT, read_json, require, run, sha256, write_json
from simulate_pir_load import simulate as simulate_load
from smoke_handoff_mcp import smoke as smoke_review_mcp


SCRIPTS = Path(__file__).resolve().parent
PRESET_ON_MS = {"motion": 1400, "restart": 1100, "glitch": 800, "limit": 2600}
SIGNALS = {"low": 0, "high": 1, "power-off": 2, "indeterminate": 3, "invalid": 4}


def execute(script, *args, timeout=180, log=None):
    return run([sys.executable, SCRIPTS / script, *args], timeout=timeout, log=log)


def read_passed(path):
    report = read_json(path)
    if report["status"] != "passed":
        raise ValueError(f"{path.name} did not pass")
    return report


def replay(executable, duration, events):
    input_text = "".join(f"{time} {signal}\n" for time, signal in events)
    result = subprocess.run(
        [executable, str(duration)],
        input=input_text,
        capture_output=True,
        text=True,
        check=True,
        timeout=15,
    )
    transitions = [{"at_ms": 0, "output": False}]
    for line in result.stdout.splitlines():
        time, output = map(int, line.split())
        if (
            output not in (0, 1)
            or output == transitions[-1]["output"]
            or not transitions[-1]["at_ms"] < time < duration
        ):
            raise ValueError(f"Unexpected firmware output at {time} ms")
        transitions.append({"at_ms": time, "output": bool(output)})
    return transitions


def record_load(folder, trace_path, trace):
    result = simulate_load(folder, trace_path, include_fixtures=False)
    replayed = result["scenarios"]["controller_replay"]
    energized = sum(
        right - left
        for item in replayed["intervals"]
        if item["expected_gate"]
        for left, right in [item["interval_ms"]]
    )
    if (
        result["status"] != "passed"
        or result["controller_trace_sha256"] != sha256(trace_path)
        or energized != trace["on_ms"]
    ):
        raise ValueError(
            f"Load replay from {trace_path.name} disagrees with its command trace"
        )
    return {
        "on_ms": energized,
        "load_energy_j": replayed["total_load_energy_j"],
        "analytical_load_energy_j": replayed["analytical_total_load_energy_j"],
    }


def verify_presets(output, executable):
    reports = {}
    for preset, expected_on_ms in PRESET_ON_MS.items():
        case = output / preset
        case.mkdir(parents=True)
        trace_path = case / "controller-trace.json"
        run(
            [
                require("node"),
                "--import",
                "tsx",
                SCRIPTS / "simulate_pir_controller.ts",
                preset,
                trace_path,
            ]
        )
        trace = read_json(trace_path)
        events = [
            (
                item["at_ms"],
                SIGNALS["power-off"] if not item["power"] else int(item["motion"]),
            )
            for item in trace["inputs"]
        ]
        transitions = replay(executable, trace["duration_ms"], events)
        if (
            transitions != trace["relay_transitions"]
            or trace["on_ms"] != expected_on_ms
        ):
            raise ValueError(f"TypeScript and C policy disagree for {preset}")
        write_json(case / "firmware-transitions.json", transitions)
        reports[preset] = record_load(case / "load", trace_path, trace)
    return reports


def verify_analog_chain(folder, model, firmware, policy):
    folder.mkdir()
    deck = folder / "adc.cir"
    high = model["ideal_pir_active_v"]
    resistance = model["series_input_resistance_ohm"]
    capacitance = model["effective_input_capacitance_f"]
    duration = 1800
    adc_reference = policy["adc_nominal_reference_v"]
    low_max = policy["adc_low_max"]
    high_min = policy["adc_high_min"]
    valid_max = policy["adc_valid_max"]
    interval = policy["adc_sample_period_ms"]
    deck.write_text(
        f"""Sample and replay the low-voltage PIR carrier
VPIR sensor 0 PWL(0 0 550.1m 0 550.101m {high} 550.201m {high} 550.202m 0
+ 700m 0 700.001m {high} 880m {high} 880.001m 0 {duration}m 0)
R8 sensor adc {resistance}
C8 adc 0 {capacitance}
.control
set noaskquit
set wr_singlescale
set wr_vecnames
tran 10u 1800m
wrdata adc.tsv v(sensor) v(adc)
quit
.endc
.end
"""
    )
    run([require("ngspice"), "-b", deck.name], cwd=folder, log=folder / "ngspice.log")
    with (folder / "adc.tsv").open() as stream:
        if next(stream).split() != ["time", "v(sensor)", "v(adc)"]:
            raise ValueError("Unexpected ADC waveform columns")
        samples = [tuple(map(float, line.split())) for line in stream]
    times = [sample[0] for sample in samples]
    if not samples or times[0] != 0 or times[-1] < (duration - 1) / 1000:
        raise ValueError("ADC waveform does not cover the sample window")
    glitch_peak = max(adc for time, _, adc in samples if 0.5501 < time < 0.555)
    if not 0 < glitch_peak <= adc_reference * low_max / 4095:
        raise ValueError("The analog RC filter failed to suppress the short pulse")

    events = []
    adc_trace = folder / "adc-samples.tsv"
    with adc_trace.open("w") as stream:
        stream.write("time_ms\tadc_voltage_v\tadc_counts\tpolicy_signal\n")
        for ms in range(0, duration, interval):
            time = ms / 1000
            right = bisect_left(times, time)
            lo, _, first = samples[max(0, right - 1)]
            hi, _, last = samples[right]
            adc = last if hi == lo else first + (last - first) * (time - lo) / (hi - lo)
            counts = round(4095 * adc / adc_reference)
            if counts < 0 or counts > valid_max:
                signal = SIGNALS["invalid"]
            elif counts <= low_max:
                signal = SIGNALS["low"]
            elif counts >= high_min:
                signal = SIGNALS["high"]
            else:
                signal = SIGNALS["indeterminate"]
            if not events or events[-1][1] != signal:
                events.append((ms, signal))
            stream.write(f"{ms}\t{adc:.9g}\t{counts}\t{signal}\n")
    transitions = replay(firmware / "pir-policy-replay", duration, events)
    expected = [
        {"at_ms": 0, "output": False},
        {"at_ms": 752, "output": True},
        {"at_ms": 1552, "output": False},
    ]
    if transitions != expected:
        raise ValueError(
            f"Unexpected relay transitions from sampled ADC waveform: {transitions}"
        )
    emulation = folder / "cortex-m0-emulation.json"
    elf = firmware / "pir-controller.elf"
    execute(
        "emulate_pir_target.py",
        "--elf",
        elf,
        "--output",
        emulation,
        "--adc-samples",
        adc_trace,
        "--expected-high-ms",
        752,
        "--expected-low-ms",
        1552,
        log=folder / "cortex-m0-emulation.log",
    )
    target_report = read_passed(emulation)
    target_case = target_report["cases"]["adc_trace_replay"]
    target_transitions = [
        {"at_ms": 0, "output": False},
        *(
            {"at_ms": time, "output": enabled}
            for time, enabled in target_case["output_transitions_ms"]
        ),
    ]
    if (
        target_transitions != transitions
        or target_report["elf_sha256"] != sha256(elf)
        or target_case["adc_trace_sha256"] != sha256(adc_trace)
    ):
        raise ValueError(
            "The Cortex-M0 replay disagrees with the host policy or input evidence"
        )

    trace = {
        "duration_ms": duration,
        "relay_transitions": target_transitions,
        "on_ms": 800,
    }
    trace_path = folder / "firmware-trace.json"
    write_json(trace_path, trace)
    report = {
        "status": "passed",
        "waveform": "adc.tsv",
        "adc_samples": "adc-samples.tsv",
        "analog_glitch_peak_v": glitch_peak,
        "sample_interval_ms": interval,
        "policy_signal_transitions": events,
        "firmware_output_transitions": target_transitions,
        "cortex_m0": emulation.name,
        "host_policy_matches_cortex_m0": True,
        "load": record_load(folder / "load", trace_path, trace),
    }
    write_json(folder / "analog-chain-evidence.json", report)
    return report


def verify(output):
    output.mkdir(parents=True, exist_ok=False)
    carrier = output / "carrier"
    execute(
        "run_pir_board.py", "--output", carrier, timeout=300, log=output / "carrier.log"
    )
    board_report = read_passed(carrier / "pir-board-evidence.json")
    archive = carrier / "pir-board-review.zip"
    fingerprint = sha256(archive)
    review_args = ("--review", archive, "--zip-sha256", fingerprint)

    firmware = output / "firmware"
    execute(
        "build_pir_board_firmware.py",
        "--carrier-review",
        archive,
        "--output",
        firmware,
        log=output / "firmware.log",
    )
    firmware_report = read_passed(firmware / "pir-firmware-evidence.json")
    binary = firmware / "pir-policy-replay"
    presets = verify_presets(output / "controller", binary)
    analog = verify_analog_chain(
        output / "analog-chain",
        board_report["ngspice"],
        firmware,
        firmware_report["policy"],
    )
    if simulate_load(output / "load-fixtures")["status"] != "passed":
        raise ValueError("An independent load scenario failed")

    cad = output / "altium-handoff"
    execute(
        "virtual_altium.py",
        *review_args,
        "--output-dir",
        cad,
        log=output / "altium-handoff.log",
    )
    read_passed(cad / "report.json")
    write_json(output / "mcp-evidence.json", smoke_review_mcp(archive, fingerprint))

    report = {
        "status": "passed",
        "carrier_revision": board_report["design_revision"],
        "carrier_review_sha256": fingerprint,
        "carrier": "carrier/pir-board-evidence.json",
        "firmware": "firmware/pir-firmware-evidence.json",
        "controller_presets_c_typescript_parity": presets,
        "analog_chain": {
            "evidence": "analog-chain/analog-chain-evidence.json",
            "cortex_m0": "analog-chain/cortex-m0-emulation.json",
            "on_ms": analog["load"]["on_ms"],
            "load_energy_j": analog["load"]["load_energy_j"],
        },
        "independent_load_fixtures": "load-fixtures/load-evidence.json",
        "cad_handoff": "altium-handoff/report.json",
        "local_review_mcp": "mcp-evidence.json",
        "altium_designer_and_claude_desktop": "pending_live_session",
        "ltspice": "pending_native_trace",
        "engineering_approved": False,
        "physical_testing": "pending",
        "mains_model": "Ideal switch and resistive load evaluated in ngspice. The PCB is the low-voltage carrier.",
    }
    write_json(output / "pir-virtual-evidence.json", report)


def archive_evidence(output):
    files = {
        "README.md": ROOT / "docs/engineering/pir-virtual.md",
        "pir-virtual-evidence.json": output / "pir-virtual-evidence.json",
        "mcp-evidence.json": output / "mcp-evidence.json",
    }
    for section in ("analog-chain", "controller", "load-fixtures", "altium-handoff"):
        files.update(
            (path.relative_to(output).as_posix(), path)
            for path in (output / section).rglob("*")
            if path.is_file() and not path.name.endswith(".command.json")
        )
    for section in ("carrier", "firmware"):
        files.update(
            (path.relative_to(output).as_posix(), path)
            for path in (output / section).iterdir()
            if path.is_file()
            and path.suffix
            in {
                ".json",
                ".zip",
                ".cir",
                ".tsv",
                ".log",
                ".elf",
                ".bin",
                ".hex",
                ".txt",
                ".map",
            }
            and not path.name.endswith(".command.json")
        )
    files.update(
        (f"firmware/source/{path.name}", path)
        for path in (ROOT / "engineering/pir-policy-firmware").glob("*.[ch]")
    )
    archive = output / "pir-virtual-review.zip"
    manifest = {}
    with ZipFile(archive, "x") as package:
        for name, path in sorted(files.items()):
            content = path.read_bytes()
            manifest[name] = hashlib.sha256(content).hexdigest()
            package.writestr(ZipInfo(name), content, compress_type=ZIP_DEFLATED)
        package.writestr(
            ZipInfo("SHA256SUMS"),
            "".join(f"{digest}  {name}\n" for name, digest in manifest.items()),
        )
    with ZipFile(archive) as package:
        for name, digest in manifest.items():
            if hashlib.sha256(package.read(name)).hexdigest() != digest:
                raise ValueError(f"Evidence archive verification failed at {name}")
    return archive


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--output-dir", required=True, type=Path, help="New evidence directory"
    )
    args = parser.parse_args()
    output = args.output_dir.resolve()
    try:
        verify(output)
        archive = archive_evidence(output)
    except (
        OSError,
        KeyError,
        ValueError,
        RuntimeError,
        subprocess.SubprocessError,
    ) as error:
        parser.exit(1, f"{error}\nPartial evidence is under {output}\n")
    print(archive)


if __name__ == "__main__":
    main()
