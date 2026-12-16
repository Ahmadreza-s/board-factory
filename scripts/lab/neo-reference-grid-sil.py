#!/usr/bin/env python3
"""Execute actual C grid-control algorithms against a separately implemented averaged LCL plant."""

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
import zlib
from collections import deque
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PROJECT = ROOT / "engineering/projects/neo-reference"
FW = PROJECT / "firmware"
OUTPUT = PROJECT / "grid-sil"
FS = 40000
DT = 1 / FS
L1, L2, CF, RD, R1, R2 = 0.001, 0.00047, 2.2e-6, 4.7, 0.05, 0.025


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


def line(t, rms, hz, event):
    phase = 2 * math.pi * hz * t
    magnitude = rms
    if t >= 0.8:
        if event == "phase_step":
            phase += math.radians(20)
        if event == "frequency_step":
            phase += 2 * math.pi * (t - 0.8)
        if event == "voltage_sag":
            magnitude *= 0.8
    return math.sqrt(2) * magnitude * math.sin(phase)


def derivative(state, source, grid):
    i1, vc, i2 = state
    va = vc + RD * (i1 - i2)
    return ((source - R1 * i1 - va) / L1, (i1 - i2) / CF, (va - R2 * i2 - grid) / L2)


def rk4(state, source, t, rms, hz, event):
    k1 = derivative(state, source, line(t, rms, hz, event))
    k2 = derivative(
        tuple(a + DT / 2 * b for a, b in zip(state, k1)),
        source,
        line(t + DT / 2, rms, hz, event),
    )
    k3 = derivative(
        tuple(a + DT / 2 * b for a, b in zip(state, k2)),
        source,
        line(t + DT / 2, rms, hz, event),
    )
    k4 = derivative(
        tuple(a + DT * b for a, b in zip(state, k3)),
        source,
        line(t + DT, rms, hz, event),
    )
    return tuple(
        a + DT / 6 * (b + 2 * c + 2 * d + e)
        for a, b, c, d, e in zip(state, k1, k2, k3, k4)
    )


def harmonic(values, times, hz):
    n = len(values)
    a = 2 / n * sum(v * math.sin(2 * math.pi * hz * t) for v, t in zip(values, times))
    b = 2 / n * sum(v * math.cos(2 * math.pi * hz * t) for v, t in zip(values, times))
    return math.hypot(a, b) / math.sqrt(2), math.atan2(b, a)


def metrics(rows, hz, event):
    # Five complete nominal cycles after startup; frequency-step uses its actual new frequency.
    frequency = hz + (1 if event == "frequency_step" else 0)
    window = 5 / frequency
    selected = [row for row in rows if row["time_s"] >= 1.2 - window]
    currents = [row["grid_current_a"] for row in selected]
    times = [row["time_s"] for row in selected]
    rms = math.sqrt(sum(i * i for i in currents) / len(currents))
    fundamental, current_phase = harmonic(currents, times, frequency)
    grid_fundamental, grid_phase = harmonic(
        [row["grid_voltage_v"] for row in selected], times, frequency
    )
    thd = math.sqrt(
        sum(harmonic(currents, times, frequency * n)[0] ** 2 for n in range(2, 41))
    ) / max(fundamental, 1e-9)
    phase = math.atan2(
        math.sin(current_phase - grid_phase), math.cos(current_phase - grid_phase)
    )
    requested_q = sum(row["reactive_request_var"] for row in selected) / len(selected)
    expected_p = sum(row["expected_power_w"] for row in selected) / len(selected)
    expected_phase = -math.atan2(requested_q, expected_p)
    phase_error = math.atan2(
        math.sin(phase - expected_phase), math.cos(phase - expected_phase)
    )
    return {
        "window_start_s": selected[0]["time_s"],
        "window_samples": len(selected),
        "grid_current_rms_a": rms,
        "current_fundamental_rms_a": fundamental,
        "harmonic_2_to_40_thd": thd,
        "fundamental_phase_error_deg": math.degrees(phase_error),
        "fundamental_current_phase_deg": math.degrees(phase),
        "requested_current_phase_deg": math.degrees(expected_phase),
        "mean_requested_reactive_var": requested_q,
        "fundamental_reactive_var": -grid_fundamental * fundamental * math.sin(phase),
        "apparent_power_va": grid_fundamental * rms,
        "mean_grid_power_w": sum(
            row["grid_voltage_v"] * row["grid_current_a"] for row in selected
        )
        / len(selected),
        "mean_requested_power_w": sum(row["power_request_w"] for row in selected)
        / len(selected),
        "mean_expected_power_w": sum(row["expected_power_w"] for row in selected)
        / len(selected),
        "mean_dc_bus_v": sum(row["dc_bus_v"] for row in selected) / len(selected),
        "minimum_dc_bus_v": min(row["dc_bus_v"] for row in rows),
        "maximum_dc_bus_v": max(row["dc_bus_v"] for row in rows),
        "mean_estimated_frequency_hz": sum(row["estimated_hz"] for row in selected)
        / len(selected),
        "active_fraction": sum(row["active"] for row in selected) / len(selected),
        "ever_tripped": any(row["tripped"] for row in rows),
        "peak_grid_current_a": max(abs(row["grid_current_a"]) for row in rows),
        "peak_converter_current_a": max(
            abs(row["converter_current_a"]) for row in rows
        ),
    }


def case(library, name, hz, rms, event):
    state = ctypes.create_string_buffer(library.neo_grid_sizeof())
    library.neo_grid_init(state, hz)
    inputs, outputs = (ctypes.c_float * 16)(), (ctypes.c_float * 16)()
    plant = (0.0, 0.0, 0.0)
    rows = []
    closed = False
    bus = 420.0
    sensor_filter = [0.0, 0.0, 420.0, 1210.0]
    delayed_sensors = deque([sensor_filter.copy()])
    delayed_commands = deque([(0.0, False)])
    for tick in range(round(1.2 * FS)):
        t = tick * DT
        vgrid = line(t, rms, hz, event)
        request = 1200.0 if event != "power_step" or t < 0.8 else 1800.0
        reactive = 1500.0 if event == "q_lag" else -1500.0 if event == "q_lead" else 0.0
        if reactive:
            request = 2000.0
        if event == "rated_power":
            request = 2500.0
        dynamic_bus = event in ["dc_bus_power_step", "dc_bus_epoch_delay"]
        if dynamic_bus:
            request = 1800.0
        delivered = (1200.0 if t < 0.8 else 1400.0) if dynamic_bus else request + 10
        available = 1800.0 if dynamic_bus else 2800.0
        actual_grid_rms = rms * (0.8 if event == "voltage_sag" and t >= 0.8 else 1)
        expected_power = min(request, actual_grid_rms * 11.36, 2500, delivered)
        age = 100.0 if event == "stale_sample" and t >= 0.8 else 0.0
        trip = 1.0 if event == "hardware_trip" and t >= 0.8 else 0.0
        peer = 0.0 if event == "peer_lost" and t >= 0.8 else 1.0
        measured = [vgrid, plant[2], bus, delivered]
        if event in ["adc_filter_delay", "pwm_epoch_delay", "dc_bus_epoch_delay"]:
            alpha = 1 - math.exp(-DT / 0.00001)
            sensor_filter = [
                old + alpha * (value - old)
                for old, value in zip(sensor_filter, measured)
            ]
            quantized = [
                round(sensor_filter[0] / (800 / 4095)) * (800 / 4095),
                round(sensor_filter[1] / (50 / 4095)) * (50 / 4095),
                round(sensor_filter[2] / (500 / 4095)) * (500 / 4095),
                round((sensor_filter[3] / max(sensor_filter[2], 1)) / (50 / 4095))
                * (50 / 4095),
            ]
            quantized[3] *= quantized[2]
            delayed_sensors.append(quantized)
            measured = delayed_sensors.popleft()
            age = 25.0
        inputs[:11] = (
            measured[0],
            measured[1],
            measured[2],
            available,
            request,
            age,
            1,
            trip,
            peer,
            measured[3],
            reactive,
        )
        library.neo_grid_sample(state, inputs, outputs)
        source, duty, theta, estimated, active, tripped, iref, cap, estimated_rms = (
            tuple(outputs)[:9]
        )
        if not all(math.isfinite(value) for value in (*plant, *outputs)):
            raise ValueError(name + ": nonfinite actual controller/plant state")
        if abs(source) > 0.95 * bus + 0.001 or not 0 <= duty <= 1:
            raise ValueError(name + ": modulation exceeded its actual command bound")
        applied_source, physical_active = source, bool(active)
        if event in ["pwm_epoch_delay", "dc_bus_epoch_delay"]:
            delayed_commands.append((source, bool(active)))
            applied_source, physical_active = delayed_commands.popleft()
        if physical_active and not closed:
            # Declared ideal precharged filter and instantaneous relay closure; not an inrush model.
            plant = (0.0, vgrid, 0.0)
        closed = physical_active
        rows.append(
            {
                "time_s": t,
                "grid_voltage_v": vgrid,
                "grid_current_a": plant[2],
                "converter_current_a": plant[0],
                "capacitor_voltage_v": plant[1],
                "inverter_command_v": source,
                "inverter_applied_v": applied_source,
                "modeled_relay_closed": int(closed),
                "duty": duty,
                "theta_rad": theta,
                "estimated_hz": estimated,
                "active": int(active),
                "tripped": int(tripped),
                "reference_current_a": iref,
                "power_request_w": request,
                "reactive_request_var": reactive,
                "reactive_command_var": outputs[10],
                "expected_power_w": expected_power,
                "delivered_dc_power_w": delivered if closed else 0,
                "dc_bus_v": bus,
                "upstream_dc_limit_w": outputs[9],
                "bus_power_cap_w": cap,
                "estimated_grid_rms_v": estimated_rms,
                "measured_grid_v": measured[0],
                "measured_grid_current_a": measured[1],
                "measured_dc_bus_v": measured[2],
                "measured_delivered_power_w": measured[3],
            }
        )
        before_i1 = plant[0]
        plant = (
            rk4(plant, applied_source, t, rms, hz, event) if closed else (0.0, 0.0, 0.0)
        )
        if dynamic_bus and closed:
            energy = 0.5 * 0.00094 * bus * bus + DT * (
                delivered - applied_source * 0.5 * (before_i1 + plant[0])
            )
            if energy <= 0:
                raise ValueError("DC link energy became nonpositive.")
            bus = math.sqrt(2 * energy / 0.00094)
        if max(abs(plant[0]), abs(plant[2])) > 200:
            raise ValueError(name + ": unstable LCL current exceeded200A")
    result = metrics(rows, hz, event)
    checks = []
    fault = event in ["phase_step", "stale_sample", "hardware_trip", "peer_lost"]
    if fault:
        after = [row for row in rows if row["time_s"] >= 0.81]
        checks.append(
            (
                "fault_latched",
                all(
                    row["tripped"]
                    and not row["active"]
                    and row["inverter_command_v"] == 0
                    for row in after
                ),
            )
        )
        result["fault_detection_s"] = next(
            (
                row["time_s"] - 0.8
                for row in rows
                if row["time_s"] >= 0.8 and row["tripped"]
            ),
            None,
        )
    else:
        checks.extend(
            [
                (
                    "remains_active",
                    result["active_fraction"] > 0.99 and not result["ever_tripped"],
                ),
                ("current_thd_below_3_percent", result["harmonic_2_to_40_thd"] < 0.03),
                (
                    "current_phase_within_3_degrees",
                    abs(result["fundamental_phase_error_deg"]) < 3,
                ),
                (
                    "power_within_10_percent",
                    abs(
                        result["mean_grid_power_w"] / result["mean_expected_power_w"]
                        - 1
                    )
                    < 0.1,
                ),
                (
                    "frequency_within_0_2_hz",
                    abs(
                        result["mean_estimated_frequency_hz"]
                        - (hz + (event == "frequency_step"))
                    )
                    < 0.2,
                ),
                (
                    "bounded_peak_current",
                    result["peak_grid_current_a"] < 35
                    and result["peak_converter_current_a"] < 45,
                ),
            ]
        )
        if dynamic_bus:
            checks.extend(
                [
                    ("dc_bus_mean_within_2v", abs(result["mean_dc_bus_v"] - 420) < 2),
                    (
                        "dc_bus_bounded_380_to_450v",
                        result["minimum_dc_bus_v"] > 380
                        and result["maximum_dc_bus_v"] < 450,
                    ),
                ]
            )
        if reactive:
            checks.extend(
                [
                    (
                        "reactive_tracking_within_5_percent",
                        abs(result["fundamental_reactive_var"] / reactive - 1) < 0.05,
                    ),
                    (
                        "apparent_tracking_within_half_percent",
                        result["apparent_power_va"] <= 2500 * 1.005,
                    ),
                ]
            )
    text = io.StringIO()
    writer = csv.DictWriter(text, fieldnames=list(rows[0]))
    writer.writeheader()
    writer.writerows(rows)
    csv_path = OUTPUT / (name + ".csv.gz")
    csv_path.write_bytes(gzip.compress(text.getvalue().encode(), mtime=0))
    sampled = rows[::40]
    points = " ".join(
        f"{55 + row['time_s'] / 1.2 * 900:.2f},{190 - row['grid_current_a'] * 4:.2f}"
        for row in sampled
    )
    refs = " ".join(
        f"{55 + row['time_s'] / 1.2 * 900:.2f},{190 - row['reference_current_a'] * 4:.2f}"
        for row in sampled
    )
    svg_path = OUTPUT / (name + ".svg")
    bus_label = (
        "940uF dynamic DC link"
        if event in ["dc_bus_power_step", "dc_bus_epoch_delay"]
        else "Ideal420Vbus"
    )
    svg_path.write_text(
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 360"><rect width="1000" height="360" fill="#f4f7fb"/><g fill="#26354b" font-family="sans-serif"><text x="40" y="30" font-size="18">{name}: actual C / averaged LCL plant</text><text x="55" y="340">0s</text><text x="920" y="340">1.2s</text><text x="40" y="65" font-size="13">Teal: grid current. Blue: current reference. {bus_label}; no PWM/parasitic/hardware proof.</text></g><polyline fill="none" stroke="#315aab" stroke-width="1" points="{refs}"/><polyline fill="none" stroke="#008d80" stroke-width="1.5" points="{points}"/></svg>'
    )
    return {
        "id": name,
        "nominal_hz": hz,
        "grid_rms_v": rms,
        "event": event,
        "status": "passed" if all(value for _, value in checks) else "failed",
        "checks": [{"id": key, "passed": value} for key, value in checks],
        "metrics": result,
        "trace_rows": len(rows),
        "artifacts": [identity(csv_path), identity(svg_path)],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    sources = [
        Path(__file__).resolve(),
        FW / "src/grid.c",
        FW / "src/sine-table.inc",
        FW / "include/neo_grid.h",
        PROJECT / "specification.json",
    ]
    inputs = [identity(path) for path in sources]
    compiler = run(["clang", "--version"]).splitlines()[0]
    path = OUTPUT / "report.json"
    if args.check:
        report = json.loads(path.read_text())
        if (
            report["status"] != "passed"
            or report["inputs"] != inputs
            or report["compiler"] != compiler
            or report["python_version"] != sys.version.split()[0]
            or report["zlib_version"] != zlib.ZLIB_RUNTIME_VERSION
        ):
            raise ValueError(
                "Grid SIL source/tool/status changed; execute fresh evidence."
            )
        for item in report["artifacts"]:
            if identity(ROOT / item["path"]) != item:
                raise ValueError("Grid SIL artifact identity changed.")
        print("Actual C grid SIL source/tool/trace identities verified.")
        return
    OUTPUT.mkdir(parents=True, exist_ok=True)
    cases = [
        (f"grid-{hz}hz-{rms}v", hz, rms, "steady")
        for hz in [50, 60]
        for rms in [180, 230, 260]
    ]
    cases.extend(
        (f"rated-50hz-{rms}v", 50, rms, "rated_power") for rms in [180, 230, 260]
    )
    cases.extend(
        (f"pf08-{sign}-{hz}hz", hz, 230, "q_" + sign)
        for hz in [50, 60]
        for sign in ["lag", "lead"]
    )
    cases.extend(
        (name, 50, 230, name)
        for name in [
            "power_step",
            "frequency_step",
            "voltage_sag",
            "phase_step",
            "stale_sample",
            "hardware_trip",
            "peer_lost",
            "dc_bus_power_step",
            "adc_filter_delay",
            "pwm_epoch_delay",
            "dc_bus_epoch_delay",
        ]
    )
    with tempfile.TemporaryDirectory(prefix="neo-grid-sil-") as temporary:
        binary = Path(temporary) / "grid.dylib"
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
                str(FW / "src/grid.c"),
                "-o",
                str(binary),
            ]
        )
        library = ctypes.CDLL(str(binary))
        library.neo_grid_sizeof.restype = ctypes.c_size_t
        library.neo_grid_init.argtypes = [ctypes.c_void_p, ctypes.c_uint]
        library.neo_grid_sample.argtypes = [
            ctypes.c_void_p,
            ctypes.POINTER(ctypes.c_float),
            ctypes.POINTER(ctypes.c_float),
        ]
        results = []
        for name, hz, rms, event in cases:
            item = case(library, name, hz, rms, event)
            results.append(item)
            print(
                json.dumps(
                    {"id": name, "status": item["status"], "metrics": item["metrics"]}
                ),
                flush=True,
            )
    report = {
        "schema_version": 1,
        "kind": "actual_c_averaged_grid_software_in_loop",
        "status": "passed"
        if all(item["status"] == "passed" for item in results)
        else "failed",
        "inputs": inputs,
        "compiler": compiler,
        "python_version": sys.version.split()[0],
        "zlib_version": zlib.ZLIB_RUNTIME_VERSION,
        "sample_rate_hz": FS,
        "plant": {
            "L1_h": L1,
            "L2_h": L2,
            "Cf_f": CF,
            "Rd_ohm": RD,
            "R1_ohm": R1,
            "R2_ohm": R2,
            "dynamic_case_dc_capacitance_f": 0.00094,
            "series_resistances_are": "analyst_assumptions_not_selected_parts",
        },
        "cases": results,
        "artifacts": [item for result in results for item in result["artifacts"]],
        "assumptions": [
            "Averaged full-bridge command held for25us; no transistor switching,deadtime or parasitics.",
            "RK4 LCL with ideal grid;420VDCbus is ideal except the explicitly declared940uF DC-energy power-step case.",
            "Instantaneous modeled relay closure with ideally precharged filter; relay switching/inrush/islanding are not qualified.",
            "Ideal relay opening resets stored LCL states to zero; fault cases verify C trip/latch decisions, not discharge, flyback or relay-opening transients.",
            "Except declaredADC/epoch cases, delivered DC-power telemetry has no sensor/transport error; dynamic cases use constant1200W then1400W. Before PLL lock the DC link is ideally held precharged.",
            "The adc_filter_delay case additionally models10us analog RC filtering, one25us measurement-frame delay and declared12bit ADC ranges; these are design assumptions, not measured/calibrated hardware timing.",
            "The pwm_epoch_delay and dc_bus_epoch_delay cases add another25us command preload delay to that sensor model, with relay closure deferred until the first modeled active PWM epoch. This is a declared conservative transport model, not measured hardware timing.",
            "Qpositive means inductive/lagging injected current; iref=sqrt2/Vrms*(P*sin(theta)-Q*cos(theta)). PF0.8 cases request2000W+/-1500var at2500VA, not2500W at0.8PF. The0.5percent modeled apparent tracking tolerance is not a hardware rating increase.",
            "ActualCPLL/PR/buslimit implementation is compiled directly; calibratedtargetISR and physicaltransport remain separate gates.",
        ],
        "engineering_approved": False,
        "manufacturing_ready": False,
        "physical_validation": "not_performed",
    }
    path.write_text(json.dumps(report, indent=2) + "\n")
    if report["status"] != "passed":
        raise SystemExit(1)


if __name__ == "__main__":
    main()
