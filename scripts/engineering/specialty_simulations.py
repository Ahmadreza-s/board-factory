"""Run or import fixed Simulink, Simscape Electrical and Keysight ADS reference evidence."""

import argparse
import csv
import hashlib
import json
import os
import platform
import shutil
import sys
from pathlib import Path

from common import ROOT, discover, run, sha256, write_json
from specialty_traces import numbers, read_bounded, reference_trace, verify_trace


FIXTURES = ROOT / "engineering" / "specialty"
ENGINES = {
    "simulink": "proportional-control-step",
    "simscape-electrical": "electrical-rc-step",
    "ads": "rf-series-rl-two-port",
}
MATLAB_FIXTURES = {
    "simulink": ("board_factory_simulink_reference.m", "bf_closed_loop_reference.slx"),
    "simscape-electrical": (
        "board_factory_simscape_reference.m",
        "bf_electrical_reference.slx",
    ),
}
EVIDENCE_NAME = "specialty-evidence.json"
SCOPE = {
    "simulink": "Fixed closed-loop proportional controller and first-order linear plant.",
    "simscape-electrical": "Fixed 1 V step into a Simscape RC network with a Simscape Electrical voltage sensor.",
    "ads": "Fixed passive 50-ohm two-port with a lumped series R-L network. Layout-dependent EM and SI/PI require distinct models and licenses.",
}


def directory_executable(paths):
    return next(
        (
            path.resolve()
            for path in paths
            if path.is_file() and os.access(path, os.X_OK)
        ),
        None,
    )


def matlab_executable():
    matlab = discover("matlab")
    if matlab or "BOARD_FACTORY_MATLAB" in os.environ:
        return matlab
    bundles = Path("/Applications").glob("MATLAB_R*.app/bin/matlab")
    distributions = Path("/usr/local/MATLAB").glob("R*/bin/matlab")
    return directory_executable(sorted((*bundles, *distributions), reverse=True))


def ads_executable():
    simulator = discover("hpeesofsim")
    if simulator or "BOARD_FACTORY_HPEESOFSIM" in os.environ:
        return simulator
    home = os.environ.get("HPEESOF_DIR")
    if home:
        return directory_executable(
            Path(home) / "bin" / name for name in ("hpeesofsim", "hpeesofsim.exe")
        )
    return None


def tool_status():
    """Detect configured executables without consuming a license or running user input."""
    matlab = matlab_executable()
    ads = ads_executable()
    ads_python = discover("ads-python")
    capabilities = {}
    for engine, executable, detail in (
        (
            "simulink",
            matlab,
            "MATLAB batch executable found. Simulink execution is verified by a native reference run.",
        ),
        (
            "simscape-electrical",
            matlab,
            "MATLAB batch executable found. Simscape Electrical requires R2025a or later and a successful native reference run.",
        ),
        (
            "ads",
            ads and ads_python,
            "Simulator and the configured ADS Python interpreter were found. A native reference run checks license and dataset extraction.",
        ),
    ):
        if not executable:
            detail = (
                "A MATLAB batch executable was not found. Configure BOARD_FACTORY_MATLAB."
                if engine in MATLAB_FIXTURES
                else "Keysight ADS batch simulation needs hpeesofsim and an ADS Python interpreter. Configure BOARD_FACTORY_HPEESOFSIM and BOARD_FACTORY_ADS_PYTHON on the ADS workstation."
            )
        capabilities[engine] = {
            "available": bool(executable),
            "state": "detected" if executable else "unavailable",
            "detail": detail,
            "native_verified": False,
            "trace_import": "touchstone-1x-s2p"
            if engine == "ads"
            else "time-value-csv",
            "profile": ENGINES[engine],
        }
    return capabilities


def copy_fixture(name, output):
    path = output / name
    shutil.copyfile(FIXTURES / name, path)
    return path


def run_matlab(engine, output):
    matlab = matlab_executable()
    if matlab is None:
        raise RuntimeError(
            "The configured MATLAB executable disappeared before execution"
        )
    script, model = MATLAB_FIXTURES[engine]
    source = copy_fixture(script, output)
    helper = copy_fixture("bf_write_matlab_trace.m", output)
    run(
        [matlab, "-batch", source.stem],
        cwd=output,
        timeout=360,
        log=output / "native-engine.log",
    )
    result = output / "native-trace.csv"
    return result, [source, helper, output / model, result]


def run_ads(output):
    ads = ads_executable()
    vendor_python = discover("ads-python")
    if ads is None or vendor_python is None:
        raise RuntimeError("An ADS executable disappeared before execution")
    netlist = copy_fixture("reference.ads", output)
    exporter = copy_fixture("bf_export_ads_dataset.py", output)
    run(
        [ads, "-r", "bf_series_rl.raw", netlist.name],
        cwd=output,
        timeout=180,
        log=output / "native-engine.log",
    )
    run(
        [vendor_python, exporter.name],
        cwd=output,
        timeout=60,
        log=output / "native-export.log",
    )
    result = output / "native-trace.s2p"
    return result, [
        netlist,
        exporter,
        output / "bf_series_rl.ds",
        result,
        output / "native-export.log",
    ]


def run_open_crosscheck(engine, output):
    executable = discover("ngspice")
    if executable is None:
        raise RuntimeError(
            "The ngspice cross-check needs the local engineering toolchain"
        )
    deck = copy_fixture(f"{engine}-ngspice.cir", output)
    log = output / "ngspice.log"
    run([executable, "-b", deck.name], cwd=output, timeout=30, log=log)
    waveform = output / "trace.dat"
    header, *lines = read_bounded(waveform).decode("ascii").splitlines()
    if engine == "ads":
        if header.split() != [
            "frequency",
            "v(near1)",
            "v(near1)",
            "v(far1)",
            "v(far1)",
            "v(near2)",
            "v(near2)",
            "v(far2)",
            "v(far2)",
        ]:
            raise ValueError("Unexpected ngspice AC data columns")
        trace = output / "ngspice-trace.s2p"
        rows = [
            "! Independent ngspice analysis of the reviewed reference topology",
            "# Hz S RI R 50",
        ]
        for line in lines:
            frequency, a_re, a_im, b_re, b_im, c_re, c_im, d_re, d_im = numbers(
                line.split()
            )
            s_parameters = [
                2 * a_re - 1,
                2 * a_im,
                2 * b_re,
                2 * b_im,
                2 * d_re,
                2 * d_im,
                2 * c_re - 1,
                2 * c_im,
            ]
            rows.append(
                " ".join(f"{value:.16g}" for value in (frequency, *s_parameters))
            )
    else:
        if header.split() != ["time", "v(out)"]:
            raise ValueError("Unexpected ngspice transient data columns")
        trace = output / "ngspice-trace.csv"
        rows = ["time_s,value"] + [",".join(line.split()) for line in lines]
    trace.write_text("\n".join(rows) + "\n", encoding="ascii")
    return trace, [deck, log, waveform, trace]


def run_specialty(mode, engine, output, source=None):
    output.mkdir(parents=True, exist_ok=False)
    report = {
        "schema_version": 1,
        "engine": engine,
        "profile": ENGINES[engine],
        "scope": SCOPE[engine],
        "evidence_kind": {
            "run": "native_batch_attempt",
            "import": "external_trace_import_unverified_origin",
            "reference": "synthetic_analytic_fixture",
            "crosscheck": "independent_ngspice_crosscheck",
        }[mode],
        "native_verified": False,
        "engineering_approved": False,
        "physical_testing": "pending",
        "status": "failed",
    }
    suffix = "s2p" if engine == "ads" else "csv"
    try:
        files = []
        if mode == "run":
            capability = tool_status()[engine]
            if not capability["available"]:
                report.update(status="unavailable", detail=capability["detail"])
                write_json(output / EVIDENCE_NAME, report)
                return report
            trace, files = (
                run_ads(output) if engine == "ads" else run_matlab(engine, output)
            )
            raw = read_bounded(trace)
            if any(not item.is_file() or item.stat().st_size == 0 for item in files):
                raise ValueError(
                    "The native run did not produce all declared evidence files"
                )
            version = (
                read_bounded(output / "engine-version.txt").decode("utf-8").strip()
            )
            report["version_output"] = version
            files.extend([output / "native-engine.log", output / "engine-version.txt"])
        elif mode == "import":
            if source is None or source.suffix.lower() != f".{suffix}":
                raise ValueError(f"{engine} trace import requires a .{suffix} file")
            raw = read_bounded(source)
            trace = output / f"provided-trace.{suffix}"
            trace.write_bytes(raw)
            files.append(trace)
        elif mode == "crosscheck":
            trace, files = run_open_crosscheck(engine, output)
            raw = read_bounded(trace)
            report["solver"] = "ngspice"
        else:
            raw = reference_trace(engine)
            trace = output / f"synthetic-trace.{suffix}"
            trace.write_bytes(raw)
            files.append(trace)
        observed = verify_trace(engine, raw)
        report.update(observed)
        if mode == "run" and report["status"] == "passed":
            report.update(evidence_kind="native_batch_run", native_verified=True)
        report["source_trace"] = {
            "name": trace.name,
            "sha256": hashlib.sha256(raw).hexdigest(),
        }
        report["artifacts"] = [
            {"name": path.name, "sha256": sha256(path)} for path in files
        ]
    except (OSError, RuntimeError, ValueError, OverflowError, csv.Error) as error:
        report.update(status="failed", native_verified=False, detail=str(error)[-3500:])
    write_json(output / EVIDENCE_NAME, report)
    return report


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser(
        "doctor", help="Detect local executables and report import formats"
    )
    for operation in ("run", "import", "reference", "crosscheck"):
        command = commands.add_parser(operation)
        command.add_argument("engine", choices=ENGINES)
        command.add_argument(
            "--output", type=Path, required=True, help="New evidence directory"
        )
        if operation == "import":
            command.add_argument("--input", type=Path, required=True)
    args = parser.parse_args(argv)
    if args.command == "doctor":
        print(json.dumps({"host": platform.system(), "tools": tool_status()}, indent=2))
        return 0
    try:
        report = run_specialty(
            args.command,
            args.engine,
            args.output.resolve(),
            getattr(args, "input", None),
        )
    except OSError as error:
        print(str(error), file=sys.stderr)
        return 1
    print(f"{report['status']}: {args.output / EVIDENCE_NAME}")
    return {"passed": 0, "failed": 1, "unavailable": 2}[report["status"]]


if __name__ == "__main__":
    raise SystemExit(main())
