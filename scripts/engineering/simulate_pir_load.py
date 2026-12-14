"""Replay a PIR relay command into a simulation-only isolated AC load model."""

import argparse
import hashlib
import json
import math
from bisect import bisect_left, bisect_right
from dataclasses import dataclass
from pathlib import Path
from typing import NamedTuple

from common import require, run, sha256, write_json

LINE_RMS_V = 220.0
LINE_HZ = 50.0
LOAD_OHM = 1000.0
ON_OHM = 0.1
OFF_OHM = 1e12
EDGE_MS = 1e-6
MAX_DURATION_MS = 120_000
MAX_TRANSITIONS = 2000
COLUMNS = ("time", "v(source)", "v(load)", "i(vsense)", "v(gate)")
ON = ((0.0, True),)
OFF = ((0.0, False),)


@dataclass(frozen=True)
class Scenario:
    name: str
    duration_ms: float
    relay: tuple[tuple[float, bool], ...]
    control_power: tuple[tuple[float, bool], ...] = ON
    mains: tuple[tuple[float, bool], ...] = ON


class Sample(NamedTuple):
    time: float
    source: float
    load: float
    current: float
    gate: float


def fixture_scenarios():
    return (
        Scenario("idle", 300, OFF),
        Scenario("motion_hold_and_release", 500, (*OFF, (37, True), (357, False))),
        Scenario(
            "controller_supply_loss",
            550,
            (*OFF, (42, True), (180, False), (380, True), (500, False)),
            (*ON, (155, False), (310, True)),
        ),
        Scenario(
            "mains_interruption",
            500,
            (*OFF, (24, True), (473, False)),
            ON,
            (*ON, (137, False), (279, True)),
        ),
        Scenario(
            "short_and_rapid_relay_commands",
            300,
            (
                *OFF,
                (51, True),
                (52, False),
                (55, True),
                (62, False),
                (64, True),
                (83, False),
            ),
        ),
    )


def bounded_number(value, name):
    if (
        type(value) not in (int, float)
        or not -MAX_DURATION_MS <= value <= MAX_DURATION_MS
    ):
        raise ValueError(f"{name} must be a finite number inside the replay bounds")
    return float(value)


def controller_scenario(payload):
    value = json.loads(payload)
    if not isinstance(value, dict):
        raise ValueError("Controller trace must be an object")  # noqa: TRY004 - uniform input validation contract
    duration = bounded_number(value.get("duration_ms"), "duration_ms")
    entries = value.get("relay_transitions")
    if (
        duration < 0.001
        or not isinstance(entries, list)
        or len(entries) > MAX_TRANSITIONS
    ):
        raise ValueError(
            "Provide a duration of at least 0.001 ms and at most 2,000 transitions"
        )
    relay = list(OFF)
    last_time = None
    for entry in entries:
        if not isinstance(entry, dict) or type(entry.get("output")) is not bool:
            raise ValueError("Each relay transition needs a boolean output")
        instant = bounded_number(entry.get("at_ms"), "at_ms")
        if not 0 <= instant <= duration or (
            last_time is not None and instant - last_time < 0.001 - 1e-10
        ):
            raise ValueError(
                "Relay transitions must increase by at least 0.001 ms within duration_ms"
            )
        if instant == 0:
            relay[0] = (instant, entry["output"])
        elif instant < duration and entry["output"] != relay[-1][1]:
            relay.append((instant, entry["output"]))
        last_time = instant
    return Scenario("controller_replay", duration, tuple(relay))


def digital_source(node, schedule, stop_ms):
    points = [(0.0, 5 if schedule[0][1] else 0)]
    for instant, enabled in schedule[1:]:
        edge = min(EDGE_MS, (stop_ms - instant) / 8)
        points.extend([(instant, points[-1][1]), (instant + edge, 5 if enabled else 0)])
    points.append((stop_ms, points[-1][1]))
    pairs = [f"{time * 1e-3:.16g} {value}" for time, value in points]
    lines = [" ".join(pairs[index : index + 4]) for index in range(0, len(pairs), 4)]
    return f"V{node} {node} 0 PWL(" + "\n+ ".join(lines) + ")"


def make_deck(case):
    return f"""Board Factory PIR load model - simulation only
* This ideal interface represents a logical boundary, not a physical mains design.
Vline line 0 SIN(0 {math.sqrt(2) * LINE_RMS_V:.16g} {LINE_HZ:g})
{digital_source("command", case.relay, case.duration_ms)}
{digital_source("controlgood", case.control_power, case.duration_ms)}
{digital_source("acgood", case.mains, case.duration_ms)}
Bsource source 0 V=v(line)*v(acgood)/5
Bgate gate 0 V=min(v(command),v(controlgood))
Sload source sense gate 0 abstract_switch
.model abstract_switch SW(Ron={ON_OHM:g} Roff={OFF_OHM:g} Vt=2.5 Vh=0)
Vsense sense load 0
Rload load 0 {LOAD_OHM:g}
.control
set wr_vecnames
set wr_singlescale
set numdgt=16
tran 100u {case.duration_ms * 1e-3:.16g} 0 100u
wrdata load.tsv v(source) v(load) i(vsense) v(gate)
quit
.endc
.end
"""


def load_waveform(path):
    with path.open() as stream:
        if tuple(stream.readline().split()) != COLUMNS:
            raise ValueError("Unexpected ngspice waveform columns")
        rows = []
        for line in stream:
            sample = Sample(*map(float, line.split()))
            if not all(map(math.isfinite, sample)) or (
                rows and sample.time <= rows[-1].time
            ):
                raise ValueError(
                    "ngspice must return finite samples on an increasing time grid"
                )
            rows.append(sample)
    if len(rows) < 2:
        raise ValueError("ngspice returned an incomplete waveform")
    return rows


def state_at(schedule, time_ms):
    return schedule[bisect_right(schedule, (time_ms, True)) - 1][1]


def sample_at(rows, times, time):
    index = bisect_left(times, time)
    if index < len(times) and times[index] == time:
        return rows[index]
    left, right = rows[index - 1], rows[index]
    fraction = (time - left.time) / (right.time - left.time)
    return Sample(
        time,
        *(a + fraction * (b - a) for a, b in zip(left[1:], right[1:], strict=True)),
    )


def integrate_square(rows, column):
    return math.fsum(
        (b.time - a.time) * (a[column] ** 2 + b[column] ** 2) / 2
        for a, b in zip(rows, rows[1:])  # noqa: RUF007 - bundled Python 3.9 compatibility
    )


def source_square_integral(start, stop):
    duration = stop - start
    phase = math.tau * LINE_HZ * duration
    average_factor = (
        1 - math.cos(math.tau * LINE_HZ * (start + stop)) * math.sin(phase) / phase
    )
    return max(0.0, LINE_RMS_V**2 * duration * average_factor)


def check_window(rows, times, start, stop, switch, source):
    # Account for the explicit nanosecond PWL transition and interpolation across
    # discontinuities. The separately checked total energy uses all samples.
    padding = min(2e-6, (stop - start) / 8)
    first, last = start + padding, stop - padding
    sample_window = [
        sample_at(rows, times, first),
        *rows[bisect_right(times, first) : bisect_left(times, last)],
        sample_at(rows, times, last),
    ]
    duration = last - first
    gain = LOAD_OHM / (LOAD_OHM + (ON_OHM if switch else OFF_OHM))
    expected_source = (
        math.sqrt(source_square_integral(first, last) / duration) if source else 0.0
    )
    actual_source = math.sqrt(integrate_square(sample_window, 1) / duration)
    actual_v = math.sqrt(integrate_square(sample_window, 2) / duration)
    actual_i = math.sqrt(integrate_square(sample_window, 3) / duration)
    actual_power = actual_i**2 * LOAD_OHM
    expected_v = expected_source * gain
    expected_i = expected_v / LOAD_OHM
    expected_power = expected_i**2 * LOAD_OHM
    gate_error = max(abs(row.gate - (5 if switch else 0)) for row in sample_window)
    transfer_error = max(abs(row.load - gain * row.source) for row in sample_window)
    return {
        "window_ms": [first * 1000, last * 1000],
        "expected_gate": switch,
        "expected_source": source,
        "source_voltage_rms_v": actual_source,
        "analytical_source_voltage_rms_v": expected_source,
        "load_voltage_rms_v": actual_v,
        "load_current_rms_a": actual_i,
        "mean_load_power_w": actual_power,
        "analytical_load_voltage_rms_v": expected_v,
        "analytical_load_current_rms_a": expected_i,
        "analytical_mean_load_power_w": expected_power,
        "max_switched_load_transfer_error_v": transfer_error,
        "max_gate_error_v": gate_error,
        "passed": (
            math.isclose(actual_source, expected_source, rel_tol=0.005, abs_tol=0.002)
            and math.isclose(actual_v, expected_v, rel_tol=0.005, abs_tol=0.002)
            and math.isclose(actual_i, expected_i, rel_tol=0.005, abs_tol=2e-6)
            and math.isclose(actual_power, expected_power, rel_tol=0.005, abs_tol=2e-4)
            and gate_error < 0.001
            and transfer_error < 0.002
        ),
    }


def analyze(case, rows):
    times = [row.time for row in rows]
    if abs(times[0]) > 1e-12 or not math.isclose(
        times[-1], case.duration_ms * 1e-3, abs_tol=1e-12
    ):
        raise ValueError("ngspice waveform does not cover the full scenario")
    breakpoints = sorted(
        {
            0,
            case.duration_ms,
            *(
                stamp
                for schedule in (case.relay, case.control_power, case.mains)
                for stamp, _ in schedule
            ),
        }
    )
    windows = []
    energy = 0.0
    for left, right in zip(breakpoints, breakpoints[1:]):  # noqa: RUF007 - Python 3.9
        midpoint = (left + right) / 2
        command = state_at(case.relay, midpoint)
        power_good = state_at(case.control_power, midpoint)
        switch = command and power_good
        source = state_at(case.mains, midpoint)
        start, stop = left * 1e-3, right * 1e-3
        windows.append(
            {
                "interval_ms": [left, right],
                "relay_command": command,
                "control_power_good": power_good,
                **check_window(rows, times, start, stop, switch, source),
            }
        )
        if source:
            energy += (
                source_square_integral(start, stop)
                * LOAD_OHM
                / (LOAD_OHM + (ON_OHM if switch else OFF_OHM)) ** 2
            )
    measured = integrate_square(rows, 3) * LOAD_OHM
    return {
        "duration_ms": case.duration_ms,
        "waveform_samples": len(rows),
        "total_load_energy_j": measured,
        "analytical_total_load_energy_j": energy,
        "intervals": windows,
        "passed": all(item["passed"] for item in windows)
        and math.isclose(measured, energy, rel_tol=0.005, abs_tol=2e-4),
    }


def simulate(output, trace=None, *, include_fixtures=True):
    scenarios = fixture_scenarios() if include_fixtures else ()
    fingerprint = None
    if trace is not None:
        payload = trace.read_bytes()
        scenarios += (controller_scenario(payload),)
        fingerprint = hashlib.sha256(payload).hexdigest()

    ngspice = require("ngspice")
    output.mkdir(parents=True, exist_ok=False)
    version = run([ngspice, "--version"], cwd=output, timeout=10)
    results = {}
    for case in scenarios:
        folder = output / case.name
        folder.mkdir()
        deck, waveform, log = (
            folder / name for name in ("load.cir", "load.tsv", "ngspice.log")
        )
        deck.write_text(make_deck(case))
        run([ngspice, "-b", deck.name], cwd=folder, log=log, timeout=60)
        results[case.name] = {
            **analyze(case, load_waveform(waveform)),
            "artifacts": {
                path.relative_to(output).as_posix(): sha256(path)
                for path in (deck, waveform, log)
            },
        }
    report = {
        "status": "passed"
        if all(case["passed"] for case in results.values())
        else "failed",
        "evidence_kind": "ngspice_simulation_only",
        "solver": next(
            (
                line.strip("* ")
                for line in version["output"].splitlines()
                if "ngspice-" in line
            ),
            "ngspice",
        ),
        "physical_testing": "pending",
        "engineering_approved": False,
        "model": {
            "line_rms_v": LINE_RMS_V,
            "line_hz": LINE_HZ,
            "load_ohm": LOAD_OHM,
            "modeled_on_ohm": ON_OHM,
            "modeled_off_ohm": OFF_OHM,
            "scope": "A purely resistive illustrative load, a mathematical switch and separate permissive controls.",
            "excluded": [
                "Electrical isolation or protection performance",
                "Actual relay or semiconductor switching",
                "Arcing, inrush, reactive loads, switching transients or EMI",
                "Physical standby leakage, temperature or electrical safety approval",
            ],
        },
        "controller_trace_sha256": fingerprint,
        "scenarios": results,
    }
    write_json(output / "load-evidence.json", report)
    return report


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--output-dir", type=Path, required=True, help="New evidence directory"
    )
    parser.add_argument(
        "--controller-trace",
        type=Path,
        help="Optional PIR policy relay transitions JSON",
    )
    args = parser.parse_args(argv)
    try:
        report = simulate(args.output_dir.resolve(), args.controller_trace)
    except (OSError, RuntimeError, ValueError) as error:
        parser.exit(2, f"{error}\n")
    print(args.output_dir / "load-evidence.json")
    return 0 if report["status"] == "passed" else 1


if __name__ == "__main__":
    raise SystemExit(main())
