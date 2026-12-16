#!/usr/bin/env python3
"""Run the actual portable C supervisor against an independent, explicitly idealized PV plant."""

from __future__ import annotations

import argparse
import csv
import ctypes
import hashlib
import json
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PROJECT = ROOT / "engineering/projects/neo-reference"
FIRMWARE = PROJECT / "firmware"
OUTPUT = PROJECT / "control-sil"
SHIM = r"""
#include "neo_control.h"
#include <stdlib.h>
typedef struct { neo_control c; neo_sample s; } context;
void *sil_new(int domain) {
    context *x = calloc(1, sizeof(context));
    neo_init(&x->c, domain ? NEO_HV : NEO_LV, 0);
    x->c.requested_mw = 2500000;
    return x;
}
void sil_free(void *p) { free(p); }
void sil_sample(void *p, int *v, int *i, int lv, int hv, int grid, int hz, int peer, int synced) {
    context *x = p;
    x->s = (neo_sample){ .valid=true,.synchronized=true,.hardware_arm=true,
        .peer_permit=peer,.grid_synced=synced,.pv_mask=15,.lv_bus_mv=lv,
        .hv_bus_mv=hv,.grid_rms_mv=grid,.grid_millihz=hz,.temperature_mc=25000 };
    for (int k=0;k<4;k++) { x->s.pv_mv[k]=v[k]; x->s.pv_ma[k]=i[k]; }
}
int sil_arm(void *p) { context *x=p; return neo_arm(&x->c,&x->s); }
void sil_step(void *p, unsigned ms) { context *x=p; neo_step(&x->c,&x->s,ms); }
unsigned sil_ref(void *p,int k) { return ((context*)p)->c.request.pv_ref_mv[k]; }
unsigned sil_power(void *p) { return ((context*)p)->c.request.power_limit_mw; }
unsigned sil_faults(void *p) { return ((context*)p)->c.faults; }
int sil_state(void *p) { return ((context*)p)->c.state; }
int sil_outputs(void *p) { neo_request *r=&((context*)p)->c.request; return r->boost||r->psfb||r->bridge||r->relay; }
"""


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


def pv_current(voltage, voc, isc, exponent=10):
    """Deliberately synthetic nonlinear DC source; not a named PV module or semiconductor model."""
    return max(0.0, isc * (1.0 - (max(0.0, voltage) / voc) ** exponent))


def pv_peak(voc, isc, exponent=10):
    voltage = voc * (1.0 / (exponent + 1.0)) ** (1.0 / exponent)
    return voltage * pv_current(voltage, voc, isc, exponent)


def configure(library):
    ptr, integer = ctypes.c_void_p, ctypes.c_int
    library.sil_new.argtypes = [integer]
    library.sil_new.restype = ptr
    library.sil_free.argtypes = [ptr]
    library.sil_sample.argtypes = [
        ptr,
        ctypes.POINTER(integer),
        ctypes.POINTER(integer),
        *([integer] * 6),
    ]
    library.sil_arm.argtypes = [ptr]
    library.sil_arm.restype = integer
    library.sil_step.argtypes = [ptr, ctypes.c_uint]
    library.sil_ref.argtypes = [ptr, integer]
    library.sil_ref.restype = ctypes.c_uint
    for name in ["sil_power", "sil_faults", "sil_state", "sil_outputs"]:
        function = getattr(library, name)
        function.argtypes = [ptr]
        function.restype = ctypes.c_uint


def plant(library):
    handle = library.sil_new(0)
    voltages = [26.0, 30.0, 34.0, 40.0]
    vocs = [45.0, 46.0, 50.0, 56.0]
    rows = []
    try:
        for ms in range(0, 20001, 5):
            illumination = [1.0] * 4 if ms < 10000 else [0.55, 0.8, 0.4, 0.9]
            currents = [
                pv_current(v, voc, 18 * light)
                for v, voc, light in zip(voltages, vocs, illumination)
            ]
            vpv = (ctypes.c_int * 4)(*(round(value * 1000) for value in voltages))
            ipv = (ctypes.c_int * 4)(*(round(value * 1000) for value in currents))
            library.sil_sample(handle, vpv, ipv, 80000, 420000, 230000, 50000, 1, 1)
            if ms == 0 and not library.sil_arm(handle):
                raise ValueError(
                    "Actual C supervisor refused the declared healthy SIL start."
                )
            library.sil_step(handle, ms)
            if library.sil_faults(handle):
                raise ValueError(
                    "Unexpected supervisor fault in healthy idealized plant."
                )
            reference = [library.sil_ref(handle, i) / 1000 for i in range(4)]
            powers = [v * i for v, i in zip(voltages, currents)]
            peaks = [pv_peak(voc, 18 * light) for voc, light in zip(vocs, illumination)]
            power_limit = library.sil_power(handle) / 1000
            permission_cap = min(2500, sum(voltages) * 18 * 0.90, 230 * 11.36)
            if power_limit > permission_cap + 0.1:
                raise ValueError(
                    "Supervisor permission exceeds the voltage/current/rating envelope."
                )
            if ms % 20 == 0:
                rows.append(
                    {
                        "time_s": ms / 1000,
                        "state": library.sil_state(handle),
                        "permission_limit_w": power_limit,
                        "measured_pv_w": sum(powers),
                        **{
                            f"pv{i + 1}_{field}": value
                            for i in range(4)
                            for field, value in [
                                ("voltage_v", voltages[i]),
                                ("current_a", currents[i]),
                                ("reference_v", reference[i]),
                                ("tracking_ratio", powers[i] / peaks[i]),
                            ]
                        },
                    }
                )
            for i in range(4):
                if reference[i] > 0:
                    voltages[i] += 0.25 * (reference[i] - voltages[i])
        windows = []
        for start, end in [(8, 9.98), (18, 20)]:
            selected = [row for row in rows if start <= row["time_s"] <= end]
            ratios = [
                sum(row[f"pv{i + 1}_tracking_ratio"] for row in selected)
                / len(selected)
                for i in range(4)
            ]
            if min(ratios) < 0.985:
                raise ValueError(
                    f"P&O failed nonlinear-plant convergence window {start}: {ratios}"
                )
            windows.append(
                {
                    "window_s": [start, end],
                    "mean_tracking_ratio_by_channel": ratios,
                    "minimum_required": 0.985,
                }
            )
        return rows, windows
    finally:
        library.sil_free(handle)


def fault_cases(library):
    evidence = []
    for case, parameters, expected in [
        ("lv_bus_undervoltage", (70000, 420000, 230000, 50000, 1, 1), 32),
        ("hv_bus_overvoltage", (80000, 451000, 230000, 50000, 1, 1), 64),
        ("lost_peer", (80000, 420000, 230000, 50000, 0, 1), 4),
        ("lost_grid_synchronization", (80000, 420000, 230000, 50000, 1, 0), 128),
        ("unsupported_275vac", (80000, 420000, 275000, 50000, 1, 1), 128),
    ]:
        handle = library.sil_new(1)
        values = (ctypes.c_int * 4)(40000, 40000, 40000, 40000)
        currents = (ctypes.c_int * 4)(10000, 10000, 10000, 10000)
        try:
            library.sil_sample(
                handle, values, currents, 80000, 420000, 230000, 50000, 1, 1
            )
            if not library.sil_arm(handle):
                raise ValueError("Fault fixture cannot enter healthy startup.")
            for ms in range(0, 701, 5):
                library.sil_step(handle, ms)
            if library.sil_state(handle) != 3 or not library.sil_outputs(handle):
                raise ValueError("Fault fixture never reached supervised RUN.")
            library.sil_sample(handle, values, currents, *parameters)
            library.sil_step(handle, 705)
            faults = library.sil_faults(handle)
            if (
                not faults & expected
                or library.sil_outputs(handle)
                or library.sil_power(handle)
            ):
                raise ValueError(
                    "Injected fault did not synchronously latch and remove software requests: "
                    + case
                )
            library.sil_sample(
                handle, values, currents, 80000, 420000, 230000, 50000, 1, 1
            )
            library.sil_step(handle, 710)
            if library.sil_outputs(handle) or not library.sil_faults(handle):
                raise ValueError(
                    "Fault recovered outputs without explicit clear/arm: " + case
                )
            evidence.append(
                {
                    "id": case,
                    "status": "passed",
                    "software_response_bound_ms": 5,
                    "latched_mask": faults,
                }
            )
        finally:
            library.sil_free(handle)
    return evidence


def power_cap_cases(library):
    evidence = []
    for name, voltage, current, grid, expected in [
        ("nameplate_cap", 55000, 18000, 230000, 2500000),
        ("low_pv_derating", 16000, 18000, 230000, 1036800),
        ("ac_current_cap", 55000, 18000, 180000, 2044800),
    ]:
        handle = library.sil_new(0)
        start_v = (ctypes.c_int * 4)(40000, 40000, 40000, 40000)
        start_i = (ctypes.c_int * 4)(10000, 10000, 10000, 10000)
        try:
            library.sil_sample(
                handle, start_v, start_i, 80000, 420000, grid, 50000, 1, 1
            )
            if not library.sil_arm(handle):
                raise ValueError("Power-cap fixture cannot start: " + name)
            for ms in range(0, 701, 5):
                library.sil_step(handle, ms)
            values = (ctypes.c_int * 4)(*([voltage] * 4))
            currents = (ctypes.c_int * 4)(*([current] * 4))
            library.sil_sample(
                handle, values, currents, 80000, 420000, grid, 50000, 1, 1
            )
            for ms in range(705, 2501, 5):
                library.sil_step(handle, ms)
            actual = library.sil_power(handle)
            if library.sil_faults(handle) or actual != expected:
                raise ValueError(f"Power cap differs in {name}: {actual} != {expected}")
            evidence.append(
                {
                    "id": name,
                    "status": "passed",
                    "pv_voltage_v": voltage / 1000,
                    "pv_current_a": current / 1000,
                    "grid_voltage_v": grid / 1000,
                    "actual_limit_w": actual / 1000,
                    "expected_limit_w": expected / 1000,
                }
            )
        finally:
            library.sil_free(handle)
    return evidence


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    sources = [
        Path(__file__).resolve(),
        FIRMWARE / "include/neo_control.h",
        FIRMWARE / "src/control.c",
        FIRMWARE / "src/protocol.c",
        PROJECT / "specification.json",
    ]
    inputs = [identity(path) for path in sources]
    compiler = run(["clang", "--version"]).splitlines()[0]
    report_path = OUTPUT / "report.json"
    if args.check:
        report = json.loads(report_path.read_text())
        if (
            report["inputs"] != inputs
            or report["compiler"] != compiler
            or report["python_version"] != sys.version.split()[0]
        ):
            raise ValueError(
                "Control SIL source/tool identity changed; execute fresh evidence."
            )
        for item in report["artifacts"]:
            if identity(ROOT / item["path"]) != item:
                raise ValueError("Control SIL artifact changed.")
        print("Control SIL source/tool/artifact identities verified.")
        return
    OUTPUT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="neo-control-sil-") as directory:
        scratch = Path(directory)
        shim = scratch / "sil.c"
        binary = scratch / "sil.dylib"
        shim.write_text(SHIM)
        command = [
            "clang",
            "-std=c11",
            "-Wall",
            "-Wextra",
            "-Werror",
            "-O2",
            "-shared",
            "-fPIC",
            "-I",
            str(FIRMWARE / "include"),
            str(shim),
            str(FIRMWARE / "src/control.c"),
            str(FIRMWARE / "src/protocol.c"),
            "-o",
            str(binary),
        ]
        run(command)
        library = ctypes.CDLL(str(binary))
        configure(library)
        rows, windows = plant(library)
        faults = fault_cases(library)
        caps = power_cap_cases(library)
    csv_path = OUTPUT / "pv-control.csv"
    with csv_path.open("w", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)
    colors = ["#008d80", "#315aab", "#a15d21", "#8a4890"]
    curves = []
    for index, color in enumerate(colors):
        points = " ".join(
            f"{60 + row['time_s'] / 20 * 910:.2f},{300 - row[f'pv{index + 1}_voltage_v'] / 60 * 240:.2f}"
            for row in rows
        )
        curves.append(
            f'<polyline fill="none" stroke="{color}" stroke-width="2" points="{points}"/>'
        )
    svg = (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 360"><rect width="1000" height="360" fill="#f4f7fb"/><g font-family="sans-serif" fill="#26354b"><text x="32" y="30" font-size="18">Actual C MPPT supervisor — synthetic PV plant</text><text x="60" y="335">0 s</text><text x="910" y="335">20 s</text><text x="15" y="70">60 V</text><text x="15" y="300">0 V</text><text x="60" y="355" font-size="12">Irradiance changes at 10 s; ideal voltage actuator. Converter stability remains unverified.</text></g>'
        + "".join(curves)
        + "</svg>"
    )
    svg_path = OUTPUT / "pv-control.svg"
    svg_path.write_text(svg)
    report = {
        "schema_version": 1,
        "kind": "control_software_in_loop",
        "status": "passed",
        "compiler": compiler,
        "python_version": sys.version.split()[0],
        "inputs": inputs,
        "artifacts": [identity(csv_path), identity(svg_path)],
        "trace_rows": len(rows),
        "tracking_windows": windows,
        "fault_cases": faults,
        "power_cap_cases": caps,
        "assumptions": [
            "Synthetic nonlinear PV I=Isc*(1-(V/Voc)^10); no claimed named-module performance.",
            "Ideal first-order voltage actuator follows the actual C voltage-reference request; no switching converter/bus regulator simulated.",
            "80/420V buses and grid RMS/frequency/synchronization are externally provided ideal measurements.",
            "Software fault response sampled at5ms does not establish hardware protection latency.",
            "The supervisor limit is an upper permission envelope fromPVvoltage*18A*0.900, not actual available or delivered power. ActualDCpower feedback and energy dispatch are tested separately.",
        ],
        "not_verified": [
            "grid_PLL",
            "PR_current_loop",
            "bus_regulation",
            "converter_closed_loop_stability",
            "physical_hardware",
            "grid_connection",
        ],
        "engineering_approved": False,
        "manufacturing_ready": False,
        "physical_validation": "not_performed",
    }
    report_path.write_text(json.dumps(report, indent=2) + "\n")
    print(
        json.dumps(
            {
                "status": report["status"],
                "trace_rows": len(rows),
                "tracking_windows": windows,
                "fault_cases": len(faults),
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
