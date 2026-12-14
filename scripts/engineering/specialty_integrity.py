"""Verify fixed signal and power integrity examples with local ngspice."""

import argparse
import bisect
import math
import shutil
import sys
from pathlib import Path

from common import ROOT, discover, run, sha256, write_json
from specialty_traces import increasing, numbers, read_bounded

FIXTURES = ROOT / "engineering" / "specialty"
PROFILES = {
    "si": (
        "si-reflection.cir",
        (
            "time",
            "v(match_near)",
            "v(match_far)",
            "v(mismatch_near)",
            "v(mismatch_far)",
        ),
        "Lossless 50 ohm transmission line with matched and mismatched lumped terminations.",
    ),
    "pi": (
        "pi-pdn.cir",
        ("frequency", "v(rail)", "v(rail)"),
        "Lumped PDN with one regulator feed path and one decoupling branch.",
    ),
}


def parse_trace(raw, columns):
    head, *lines = raw.decode("ascii").splitlines()
    if tuple(head.split()) != columns:
        raise ValueError("Unexpected ngspice integrity trace columns")
    rows = []
    for line in lines:
        row = numbers(line.split())
        if len(row) != len(columns):
            raise ValueError("Unexpected ngspice integrity trace row")
        rows.append(row)
    if not rows or rows[0][0] < 0:
        raise ValueError("Integrity trace must start at a nonnegative coordinate")
    return increasing(rows, "trace")


def interpolate(rows, times, at, column):
    right = bisect.bisect_left(times, at)
    if right >= len(rows) or (right == 0 and times[0] != at):
        raise ValueError("Trace does not cover a required check instant")
    if times[right] == at:
        return rows[right][column]
    left = right - 1
    ratio = (at - times[left]) / (times[right] - times[left])
    return rows[left][column] + ratio * (rows[right][column] - rows[left][column])


def crossing(rows, column, threshold):
    for before, after in zip(rows, rows[1:]):  # noqa: RUF007 - Python 3.9
        if before[column] < threshold <= after[column]:
            ratio = (threshold - before[column]) / (after[column] - before[column])
            return before[0] + ratio * (after[0] - before[0])
    raise ValueError("Expected rising edge did not cross the reference threshold")


def signal_check(rows):
    times = [row[0] for row in rows]
    gamma = (100 - 50) / (100 + 50)
    incident = 0.5
    after_reflection = incident * (1 + gamma)
    samples = {
        "matched_delayed_arrival": (2e-9, 2, 0.0),
        "matched_far_step": (4e-9, 2, incident),
        "matched_near_without_reflection": (6e-9, 1, incident),
        "mismatched_incident": (2e-9, 3, incident),
        "mismatched_delayed_arrival": (2e-9, 4, 0.0),
        "mismatched_far_step": (4e-9, 4, after_reflection),
        "mismatched_near_before_reflection": (4e-9, 3, incident),
        "mismatched_near_after_reflection": (6e-9, 3, after_reflection),
    }
    results = {
        name: {
            "at_s": time,
            "measured_v": interpolate(rows, times, time, column),
            "expected_v": expected,
        }
        for name, (time, column, expected) in samples.items()
    }
    error = max(
        abs(item["measured_v"] - item["expected_v"]) for item in results.values()
    )
    delay = crossing(rows, 2, 0.25) - crossing(rows, 1, 0.25)
    observed_gamma = (
        results["mismatched_near_after_reflection"]["measured_v"] / incident - 1
    )
    return {
        "passed": error <= 1e-4 and abs(delay - 2e-9) <= 8e-12,
        "max_absolute_error_v": error,
        "absolute_tolerance_v": 1e-4,
        "expected_one_way_delay_s": 2e-9,
        "measured_one_way_delay_s": delay,
        "delay_tolerance_s": 8e-12,
        "expected_reflection_coefficient": gamma,
        "measured_reflection_coefficient": observed_gamma,
        "observations": results,
    }


def pdn_impedance(frequency):
    omega = math.tau * frequency
    feed = complex(0.05, omega * 10e-9)
    decoupling = complex(0.02, omega * 0.5e-9 - 1 / (omega * 100e-9))
    return 1 / (1 / feed + 1 / decoupling)


def power_check(rows):
    if rows[0][0] <= 0:
        raise ValueError("PDN requires positive frequencies")
    expected = [1000 * 10 ** (step / 20) for step in range(101)]
    covered = len(rows) == len(expected) and all(
        math.isclose(row[0], frequency, rel_tol=1e-7)
        for row, frequency in zip(rows, expected)
    )
    error = max(
        abs(complex(real, imaginary) - pdn_impedance(frequency))
        for frequency, real, imaginary in rows
    )
    peak = max(rows, key=lambda row: math.hypot(*row[1:]))
    return {
        "passed": covered and error <= 1e-5,
        "sweep_coverage": covered,
        "frequency_range_hz": [rows[0][0], rows[-1][0]],
        "max_complex_error_ohm": error,
        "absolute_tolerance_ohm": 1e-5,
        "peak_impedance_ohm": math.hypot(*peak[1:]),
        "peak_at_hz": peak[0],
    }


def verify_integrity(profile, output):
    output.mkdir(parents=True, exist_ok=False)
    deck_name, columns, scope = PROFILES[profile]
    report = {
        "schema_version": 1,
        "profile": profile,
        "solver": "ngspice",
        "evidence_kind": "ngspice_lumped_or_ideal_line_model",
        "scope": scope,
        "ads_verified": False,
        "layout_em_verified": False,
        "engineering_approved": False,
        "physical_testing": "pending",
        "status": "failed",
    }
    try:
        executable = discover("ngspice")
        if executable is None:
            raise RuntimeError("The ngspice toolchain is unavailable")
        deck = output / deck_name
        log = output / "ngspice.log"
        trace = output / "trace.dat"
        shutil.copyfile(FIXTURES / deck_name, deck)
        run([executable, "-b", deck.name], cwd=output, timeout=30, log=log)
        rows = parse_trace(read_bounded(trace), columns)
        result = signal_check(rows) if profile == "si" else power_check(rows)
        report.update(
            status="passed" if result["passed"] else "failed",
            points=len(rows),
            result=result,
            artifacts=[
                {"name": path.name, "sha256": sha256(path)}
                for path in (deck, log, trace)
            ],
        )
    except (OSError, RuntimeError, ValueError, OverflowError) as error:
        report["detail"] = str(error)[-3500:]
    write_json(output / "integrity-evidence.json", report)
    return report


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("profile", choices=PROFILES)
    parser.add_argument(
        "--output", required=True, type=Path, help="New evidence directory"
    )
    args = parser.parse_args(argv)
    try:
        result = verify_integrity(args.profile, args.output.resolve())
    except OSError as error:
        print(str(error), file=sys.stderr)
        return 1
    print(f"{result['status']}: {args.output / 'integrity-evidence.json'}")
    return 0 if result["status"] == "passed" else 1


if __name__ == "__main__":
    raise SystemExit(main())
