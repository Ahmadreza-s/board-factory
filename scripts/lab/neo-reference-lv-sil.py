#!/usr/bin/env python3
"""Actual C LV controller with independent averaged PV/boost/bus/isolated-transfer dynamics."""

from __future__ import annotations

import argparse
import csv
import ctypes
import gzip
import hashlib
import io
import json
import math
import subprocess
import sys
import tempfile
from collections import deque
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PROJECT = ROOT / "engineering/projects/neo-reference"
FW = PROJECT / "firmware"
OUTPUT = PROJECT / "lv-sil"
DT = 0.00002
LBOOST, CPV, LOUT, LEAK, LM = 47e-6, 470e-6, 0.001, 0.8e-6, 0.0001264


def identity(path):
    data = path.read_bytes()
    return {
        "path": str(path.relative_to(ROOT)),
        "bytes": len(data),
        "sha256": hashlib.sha256(data).hexdigest(),
    }


def run(command):
    result = subprocess.run(
        command, capture_output=True, text=True, timeout=60, check=False
    )
    if result.returncode:
        raise RuntimeError(result.stdout + result.stderr)
    return result.stdout + result.stderr


def pv_current(v, voc, isc):
    return max(0, isc * (1 - (max(0, v) / voc) ** 10))


def stage(state, phase):
    lv, iout = state[8:10]
    peak = 10 * max(0, iout) + 6 + lv / (4 * 100000 * LM)
    lost = 4 * 100000 * LEAK * peak / max(lv, 1)
    effective = max(0, phase - lost)
    source = 10 * max(0, lv - 1.5) * effective
    dc_current = 10 * effective * max(iout, 0) + (
        35 / max(lv, 1) if phase > 0.01 else 0
    )
    return source, dc_current, effective


def derivative(state, duties, phase, mask, vocs, iscs, cbus):
    lv, iout = state[8:10]
    changes = [0.0] * 10
    output_current = 0.0
    for i in range(4):
        vpv, il = state[i], state[4 + i]
        active = bool(mask & (1 << i))
        duty = duties[i] if active else 0
        current_slope = (vpv - (1 - duty) * lv - 0.008 * il) / LBOOST
        if il <= 0 and current_slope < 0:
            current_slope = 0
        changes[i] = (pv_current(vpv, vocs[i], iscs[i]) - max(0, il)) / CPV
        changes[4 + i] = current_slope
        output_current += (1 - duty) * max(0, il)
    source, draw, _ = stage(state, phase)
    changes[8] = (output_current - draw) / cbus
    slope = (source - 420 - 5.6 - 0.25 * max(iout, 0)) / LOUT
    changes[9] = max(0, slope) if iout <= 0 else slope
    return changes


def rk4(state, duties, phase, mask, vocs, iscs, cbus):
    k1 = derivative(state, duties, phase, mask, vocs, iscs, cbus)
    k2 = derivative(
        [a + DT / 2 * b for a, b in zip(state, k1)],
        duties,
        phase,
        mask,
        vocs,
        iscs,
        cbus,
    )
    k3 = derivative(
        [a + DT / 2 * b for a, b in zip(state, k2)],
        duties,
        phase,
        mask,
        vocs,
        iscs,
        cbus,
    )
    k4 = derivative(
        [a + DT * b for a, b in zip(state, k3)], duties, phase, mask, vocs, iscs, cbus
    )
    value = [
        a + DT / 6 * (b + 2 * c + 2 * d + e)
        for a, b, c, d, e in zip(state, k1, k2, k3, k4)
    ]
    # Ideal unilateral diode constraint; this is explicitly not a reverse-recovery/switching model.
    return [max(0, v) for v in value]


def execute(library, name, output):
    vocs = [45, 46, 50, 55]
    original = [12, 15, 14, 16]
    if name == "input_current_limit":
        vocs = [23.4] * 4
        original = [20] * 4
    refs = [v * (1 / 11) ** 0.1 for v in vocs]
    cbus = 0.00408 if name == "nominal_capacitance" else 0.0022
    state = [v * 0.95 for v in vocs] + [0] * 4 + [80, 0]
    controller = ctypes.create_string_buffer(library.neo_lv_sizeof())
    library.neo_lv_init(controller)
    ins, outs = (ctypes.c_float * 20)(), (ctypes.c_float * 10)()
    filtered = state[:8] + [80, 420, 0]
    delayed = deque([filtered.copy()])
    rows = []
    phase = 0.0
    fault_tick = (
        10000 if name in ["peer_fault", "stale_sample", "dc_overcurrent"] else None
    )
    for tick in range(30000):
        t = tick * DT
        iscs = [
            value * (factor if name == "irradiance_step" and t >= 0.2 else 1)
            for value, factor in zip(original, [0.4, 0.8, 0.55, 0.7])
        ]
        permitted = 900 if name == "curtailment_step" and t >= 0.2 else 2500 / 0.98
        _, dc_current, _ = stage(state, phase)
        actual = state[:8] + [state[8], 420, dc_current]
        alpha = 1 - math.exp(-DT / 0.00001)
        filtered = [old + alpha * (new - old) for old, new in zip(filtered, actual)]
        delayed.append(filtered.copy())
        measured = delayed.popleft()
        if name == "adc_quantization":
            measured = [
                round(value / (60 / 4095)) * (60 / 4095)
                if i < 4
                else round(value / (50 / 4095)) * (50 / 4095)
                if i < 8
                else round(value / (100 / 4095)) * (100 / 4095)
                if i == 8
                else value
                for i, value in enumerate(measured)
            ]
        ins[:] = (
            *measured[:8],
            *refs,
            measured[8],
            measured[9],
            permitted,
            1,
            0,
            1,
            20,
            measured[10],
        )
        if fault_tick is not None and tick >= fault_tick:
            if name == "peer_fault":
                ins[17] = 0
            if name == "stale_sample":
                ins[18] = 60
            if name == "dc_overcurrent":
                ins[19] = 56
        library.neo_lv_sample(controller, ins, outs)
        duties = list(outs[:4])
        phase = float(outs[4])
        mask = int(outs[8])
        tripped = int(outs[5])
        if not all(math.isfinite(x) for x in (*state, *outs)):
            raise ValueError(name + ": nonfinite plant/controller state")
        if any(d < 0 or d > 0.88001 for d in duties) or phase < 0 or phase > 0.94001:
            raise ValueError(name + ": duty/phase bound")
        if tick % 5 == 0:
            rows.append(
                {
                    "time_s": t,
                    "lv_bus_v": state[8],
                    "hv_bus_v": 420,
                    "psfb_output_current_a": state[9],
                    "psfb_input_current_a": dc_current,
                    "psfb_phase": phase,
                    "input_current_reference_a": outs[6],
                    "pv_power_budget_w": outs[7],
                    "upstream_limit_w": permitted,
                    "tripped": tripped,
                    "gate_mask": mask,
                    **{
                        f"pv{i + 1}_{field}": value
                        for i in range(4)
                        for field, value in [
                            ("voltage_v", state[i]),
                            ("inductor_current_a", state[4 + i]),
                            (
                                "source_current_a",
                                pv_current(state[i], vocs[i], iscs[i]),
                            ),
                            ("reference_v", refs[i]),
                            ("low_duty", duties[i]),
                        ]
                    },
                }
            )
        state = rk4(state, duties, phase, mask, vocs, iscs, cbus)
    window = [row for row in rows if row["time_s"] >= 0.5]
    meanbus = sum(row["lv_bus_v"] for row in window) / len(window)
    metrics = {
        "lv_bus_mean_v": meanbus,
        "lv_bus_min_v": min(row["lv_bus_v"] for row in rows),
        "lv_bus_max_v": max(row["lv_bus_v"] for row in rows),
        "psfb_input_peak_a": max(row["psfb_input_current_a"] for row in rows),
        "pv_inductor_peak_a": max(
            row[f"pv{i + 1}_inductor_current_a"] for row in rows for i in range(4)
        ),
        "mean_output_power_w": 420
        * sum(row["psfb_output_current_a"] for row in window)
        / len(window),
        "mean_pv_voltage_errors_v": [
            sum(abs(row[f"pv{i + 1}_voltage_v"] - refs[i]) for row in window)
            / len(window)
            for i in range(4)
        ],
        "ever_tripped": any(row["tripped"] for row in rows),
    }
    fault = fault_tick is not None
    checks = []
    if fault:
        selected = [row for row in rows if row["time_s"] >= 0.201]
        checks.append(
            (
                "fault_latched_and_requests_off",
                all(
                    row["tripped"] and row["gate_mask"] == 0 and row["psfb_phase"] == 0
                    for row in selected
                ),
            )
        )
    else:
        checks.extend(
            [
                ("no_unexpected_trip", not metrics["ever_tripped"]),
                ("lv_bus_regulation", abs(meanbus - 80) < 1),
                (
                    "lv_bus_transient_bounds",
                    metrics["lv_bus_min_v"] > 70 and metrics["lv_bus_max_v"] < 88,
                ),
                (
                    "bounded_input_current",
                    metrics["psfb_input_peak_a"] < 55
                    and metrics["pv_inductor_peak_a"] < 21,
                ),
            ]
        )
        if name not in ["curtailment_step", "input_current_limit"]:
            checks.append(
                ("pv_voltage_tracking", max(metrics["mean_pv_voltage_errors_v"]) < 0.8)
            )
        if name == "curtailment_step":
            checks.append(
                ("delivered_power_curtailed", metrics["mean_output_power_w"] < 1000)
            )
    csv_buffer = io.StringIO()
    writer = csv.DictWriter(csv_buffer, fieldnames=list(rows[0]))
    writer.writeheader()
    writer.writerows(rows)
    path = output / (name + ".csv.gz")
    path.write_bytes(gzip.compress(csv_buffer.getvalue().encode(), mtime=0))
    poly = " ".join(
        f"{50 + row['time_s'] / 0.6 * 900:.2f},{180 - (row['lv_bus_v'] - 80) * 15:.2f}"
        for row in rows[::5]
    )
    svg = output / (name + ".svg")
    svg.write_text(
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 360"><rect width="1000" height="360" fill="#f4f7fb"/><g fill="#26354b" font-family="sans-serif"><text x="40" y="30" font-size="18">{name}: actual C LV loops / averaged multistage plant</text><text x="40" y="60" font-size="13">Teal: LVbus relative to80Vcentre;10usfilter+20usframe delay. HV420V is stiff/precharged.</text><text x="15" y="184">80V</text><text x="50" y="340">0s</text><text x="910" y="340">0.6s</text></g><polyline fill="none" stroke="#008d80" stroke-width="2" points="{poly}"/></svg>'
    )
    return {
        "id": name,
        "status": "passed" if all(value for _, value in checks) else "failed",
        "checks": [{"id": key, "passed": value} for key, value in checks],
        "metrics": metrics,
        "trace_rows": len(rows),
        "lv_capacitance_f": cbus,
        "artifacts": [identity(path), identity(svg)],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--case")
    args = parser.parse_args()
    inputs = [
        identity(path)
        for path in [
            Path(__file__).resolve(),
            FW / "src/lv.c",
            FW / "include/neo_lv.h",
            PROJECT / "specification.json",
        ]
    ]
    compiler = run(["clang", "--version"]).splitlines()[0]
    path = OUTPUT / "report.json"
    if args.check:
        report = json.loads(path.read_text())
        if (
            report["status"] != "passed"
            or report["inputs"] != inputs
            or report["compiler"] != compiler
            or report["python_version"] != sys.version.split()[0]
        ):
            raise ValueError("LV SIL source/tool/status changed")
        for item in report["artifacts"]:
            if identity(ROOT / item["path"]) != item:
                raise ValueError("LV SIL artifact changed")
        print("Actual LV-loop C source/tool/trace identities verified.")
        return
    output = OUTPUT if not args.case else OUTPUT / ("diagnostic-" + args.case)
    output.mkdir(parents=True, exist_ok=True)
    names = [
        "steady",
        "nominal_capacitance",
        "irradiance_step",
        "curtailment_step",
        "input_current_limit",
        "adc_quantization",
        "peer_fault",
        "stale_sample",
        "dc_overcurrent",
    ]
    if args.case:
        if args.case not in names:
            parser.error("Unknown case")
        names = [args.case]
    with tempfile.TemporaryDirectory(prefix="neo-lv-sil-") as temporary:
        binary = Path(temporary) / "lv.dylib"
        run(
            [
                "clang",
                "-std=c11",
                "-Wall",
                "-Wextra",
                "-Werror",
                "-O2",
                "-shared",
                "-fPIC",
                "-I",
                str(FW / "include"),
                str(FW / "src/lv.c"),
                "-o",
                str(binary),
            ]
        )
        library = ctypes.CDLL(str(binary))
        library.neo_lv_sizeof.restype = ctypes.c_size_t
        library.neo_lv_init.argtypes = [ctypes.c_void_p]
        library.neo_lv_sample.argtypes = [
            ctypes.c_void_p,
            ctypes.POINTER(ctypes.c_float),
            ctypes.POINTER(ctypes.c_float),
        ]
        results = []
        for name in names:
            result = execute(library, name, output)
            results.append(result)
            print(json.dumps(result), flush=True)
    report = {
        "schema_version": 1,
        "kind": "actual_c_lv_multistage_software_in_loop",
        "status": "passed"
        if all(case["status"] == "passed" for case in results) and not args.case
        else "partial"
        if all(case["status"] == "passed" for case in results)
        else "failed",
        "inputs": inputs,
        "compiler": compiler,
        "python_version": sys.version.split()[0],
        "sample_rate_hz": 50000,
        "cases": results,
        "artifacts": [item for case in results for item in case["artifacts"]],
        "plant": {
            "boost_inductance_h": LBOOST,
            "input_capacitance_f": CPV,
            "psfb_output_inductance_h": LOUT,
            "primary_referred_leakage_h": LEAK,
            "magnetizing_inductance_h": LM,
            "turns_ratio": 10,
            "analog_filter_tau_s": 0.00001,
            "coherent_frame_delay_s": DT,
            "psfb_snubber_loss_assumption_w": 35,
        },
        "assumptions": [
            "ActualC cascaded PV-voltage/inductor-current and LVbus/PSFB-input-current loops are compiled directly.",
            "Independent RK4 averaged boost/isolated-power dynamics; unilateral idealdiodes and fixed1.5Vprimary/5.6Vrectifier/.25ohmsecondarydrops are assumptions.",
            "Nonlinear synthetic PV sources;MPP references supplied from analytic curve, separate from actualC P&O integration test.",
            "PVinput470uF each;LVbus2200uFminimum or4080uFnominal;HV420V idealstiff/precharged. Cold0Vstartup is not qualified.",
            "10usanalogfilter+one20usADCframe latency modeled; ADC/AFEcalibration/actualISRtiming remainphysicalgates.",
            "Disabledboostgatepair means BOTH gates inhibited; not an always-on synchronous rectifier.",
            "Fault cases prove actualCrequest inhibition/latching; relay opening and semiconductor switching are not modeled.",
        ],
        "engineering_approved": False,
        "manufacturing_ready": False,
        "physical_validation": "not_performed",
    }
    (output / "report.json").write_text(json.dumps(report, indent=2) + "\n")
    if any(case["status"] != "passed" for case in results):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
