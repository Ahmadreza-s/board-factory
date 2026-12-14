"""Generate and validate the low-voltage KiCad interface used by the virtual PIR demo."""

import argparse
import json
import math
import sys
import threading
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

from common import ROOT, require, run

sys.path.insert(0, str(ROOT / "services/engineering"))

from board_engineering.api import create_app
from board_engineering.config import Settings, write_json
from board_engineering.pilot_model import library
from board_engineering.pilot_runner import measurement
from board_engineering.review import validate_review_zip
from board_engineering.worker import work_one
from fastapi.testclient import TestClient


PROMPT = (
    "Design an STM32F030K6 sensor and control board with a regulated 5 V supply, "
    "1 analog input from 0 to 3.0 V, a nominal filter cutoff of 160 Hz, I2C at "
    "100 kHz, UART at 9600 baud, SWD and one logic control output. "
    "Board size 86 x 58 mm. The analog input receives an emulated PIR signal."
)
REVIEWER = "Virtual PIR test runner"


def build_board(output):
    settings = Settings(root=ROOT, data=output / "service")
    app = create_app(settings)
    with TestClient(app) as client:
        prompt = {"prompt": PROMPT}
        assessment = client.post("/intake", json=prompt).raise_for_status().json()
        if assessment["status"] != "ready":
            raise ValueError(f"PIR carrier requirements need review: {assessment}")
        draft = {
            "skill_id": "stm32-sensor-control",
            "design": assessment["design"],
            "prompt_request": prompt,
        }
        plan = client.post("/reviews/plan", json=draft).raise_for_status().json()
        approval = {
            "run": draft,
            "input_hash": plan["input_hash"],
            "reviewer": REVIEWER,
            "brief": True,
            "parts": True,
            "changes": True,
        }
        record = client.post("/reviews/runs", json=approval).raise_for_status().json()
        run_url = f"/runs/{record['id']}"
        if not work_one(app.state.store, "virtual-pir-worker", threading.Event()):
            raise RuntimeError(
                "The engineering worker did not claim the PIR carrier run"
            )
        finished = client.get(run_url).raise_for_status().json()
        if finished["status"] != "succeeded":
            raise RuntimeError(f"PIR carrier run failed: {finished['error']}")
        package = next(
            item
            for item in finished["artifacts"]
            if item["path"].endswith("/outputs/review.zip")
        )
        artifact_url = f"{run_url}/artifacts/{package['id']}"
        if client.get(artifact_url).status_code != 409:
            raise ValueError(
                "The package was available before the simulated export approval"
            )
        reviewed = (
            client.post(
                run_url + "/export-review",
                json={
                    "reviewer": REVIEWER,
                    "input_hash": finished["input_hash"],
                    "artifact_id": package["id"],
                    "sha256": package["sha256"],
                },
            )
            .raise_for_status()
            .json()
        )
        archive = output / "pir-board-review.zip"
        archive.write_bytes(client.get(artifact_url).raise_for_status().content)
    verified = validate_review_zip(
        archive,
        expected_revision=finished["design_revision"],
        expected_input_hash=finished["input_hash"],
        expected_zip_sha256=package["sha256"],
    )
    return archive, verified, reviewed


def check_interfaces(native_netlist, design):
    schematic = ET.fromstring(native_netlist)
    native = {
        net.get("name"): {(node.get("ref"), node.get("pin")) for node in net}
        for net in schematic.findall("./nets/net")
    }
    modeled = {
        net["name"]: {(pin["reference"], pin["pin"]) for pin in net["terminals"]}
        for net in design["nets"]
    }
    expected = {
        "SENSOR0": {("J6", "2"), ("R8", "1")},
        "ADC0": {("R8", "2"), ("C8", "1"), ("U1", "6")},
        "CONTROL": {("U1", "14"), ("R6", "1"), ("R7", "1")},
        "CONTROL_OUT": {("R6", "2"), ("J5", "2")},
    }
    for net, terminals in expected.items():
        if not (modeled.get(net) == native.get(net) == terminals):
            raise ValueError(
                f"PIR interface differs from accepted connectivity at {net}"
            )
    expected_ground = {("J5", "3"), ("J6", "3"), ("C8", "2"), ("R7", "2")}
    if not expected_ground <= native.get("GND", set()) & modeled.get("GND", set()):
        raise ValueError("The low-voltage interface ground connections are incomplete")
    signals = {
        item["role"]: (item["port"], item["pin"], item["net"])
        for item in design["firmware"]["signals"]
    }
    if signals.get("adc0") != ("A", 0, "ADC0") or signals.get("control") != (
        "B",
        0,
        "CONTROL",
    ):
        raise ValueError(
            "The generated firmware pin contract disagrees with the verified interface"
        )
    return {
        "checked_pir_signal_nets": {
            net: [f"{ref}.{pin}" for ref, pin in sorted(terminals)]
            for net, terminals in expected.items()
        },
        "checked_ground_terminals": sorted(
            f"{ref}.{pin}" for ref, pin in expected_ground
        ),
        "simulated_pir_input": {
            "connector": "J6",
            "signal_pin": 2,
            "ground_pin": 3,
            "mcu_pin": "PA0",
        },
        "low_voltage_logic_output": {
            "connector": "J5",
            "signal_pin": 2,
            "ground_pin": 3,
            "mcu_pin": "PB0",
        },
    }


def transient(output, part_values):
    resistor, capacitor, series_output = (
        part_values[ref] for ref in ("R8", "C8", "R6")
    )
    effective_cap = capacitor + 10e-12
    tau = resistor * effective_cap
    high = 2.8
    load = 10000
    deck = output / "pir-interface-transient.cir"
    deck.write_text(
        f"""Board Factory virtual low-voltage PIR carrier interface
* Settled source, 100 us glitch, and 20 ms motion pulse. Both inputs are ideal.
VPIR sensor 0 PWL(0 0 1m 0 1.001m {high} 1.101m {high} 1.102m 0 10m 0 10.001m {high} 30m {high} 30.001m 0 40m 0)
R8 sensor adc {resistor}
C8 adc 0 {effective_cap}
VGPIODRIVE gpio 0 PULSE(0 3.3 14m 1u 1u 10m 50m)
R6 gpio control_out {series_output}
RLOAD control_out 0 {load}
.control
set noaskquit
tran 10u 40m
meas tran glitch_peak MAX v(adc) FROM=0 TO=5m
meas tran adc_motion FIND v(adc) AT=15m
meas tran adc_quiet FIND v(adc) AT=39m
meas tran control_high FIND v(control_out) AT=16m
meas tran control_low FIND v(control_out) AT=28m
wrdata pir-interface-transient.tsv v(sensor) v(adc) v(control_out)
quit
.endc
.end
"""
    )
    response = run(
        [require("ngspice"), "-b", deck.name],
        cwd=output,
        log=output / "pir-interface-ngspice.log",
    )
    observed = {
        name: measurement(response["output"], name)
        for name in (
            "glitch_peak",
            "adc_motion",
            "adc_quiet",
            "control_high",
            "control_low",
        )
    }
    expected = {
        "glitch_peak": high * -math.expm1(-0.000101 / tau),
        "adc_motion": high * -math.expm1(-0.004999 / tau),
        "adc_quiet": high * math.exp(-0.008999 / tau),
        "control_high": 3.3 * load / (load + series_output),
        "control_low": 0.0,
    }
    if any(
        not math.isclose(value, expected[name], abs_tol=0.005)
        for name, value in observed.items()
    ):
        raise ValueError(
            f"Native ngspice disagrees with independent RC/GPIO predictions: {observed}"
        )
    return {
        "status": "passed",
        "observed_v": observed,
        "expected_v": expected,
        "absolute_check_tolerance_v": 0.005,
        "filter_time_constant_s": tau,
        "series_input_resistance_ohm": resistor,
        "effective_input_capacitance_f": effective_cap,
        "ideal_pir_active_v": high,
        "modeled_output_load_ohm": load,
        "modeled_output_current_ma": observed["control_high"] / load * 1000,
        "scope": "Native ngspice, independently driven low-voltage PIR and GPIO stimuli; application behavior is simulated separately.",
    }


def board_evidence(output, archive, verified, reviewed):
    with zipfile.ZipFile(archive) as source:
        design = json.loads(source.read("design.json"))
        interface = check_interfaces(source.read("verification/schematic.net"), design)
        native_check = json.loads(source.read("verification/native-summary.json"))
        cam = json.loads(source.read("manufacturing/cam-readback.json"))
        firmware = json.loads(source.read("firmware/verification.json"))
    if (
        design["geometry"]["copper_layers"] != ["F.Cu", "B.Cu"]
        or native_check["erc"]["errors"] != 0
        or native_check["drc"]["errors"] != 0
        or native_check["drc"]["unconnected"] != 0
        or native_check["drc"]["parity_issues"] != 0
        or cam["status"] != "passed"
        or cam["critical_conflicts"] != 0
        or cam["design_revision"] != design["revision"]
        or reviewed["engineering_approved"]
        or firmware["physical_execution"] != "not tested"
    ):
        raise ValueError("The carrier failed native, CAM, or evidence scope checks")

    definitions, _ = library(ROOT)
    by_mpn = {
        part["mpn"]: part["nominal"]
        for part in definitions["parts"].values()
        if "nominal" in part
    }
    part_values = {
        part["reference"]: by_mpn[part["manufacturer_part_number"]]
        for part in design["parts"]
        if part["reference"] in ("R8", "C8", "R6")
    }
    return {
        "status": "passed",
        "evidence_kind": "native_low_voltage_pir_interface_and_modeled_signals",
        "design_revision": design["revision"],
        "publication": verified,
        "board_dimensions_mm": {
            axis: design["geometry"][axis]
            for axis in ("width_mm", "height_mm", "thickness_mm")
        },
        "copper_layers": design["geometry"]["copper_layers"],
        "native_checks": {
            "erc_errors": 0,
            "drc_errors": 0,
            "unconnected": 0,
            "parity_issues": 0,
        },
        "cam": cam,
        "interface": interface,
        "ngspice": transient(output, part_values),
        "firmware": {
            "application": design["firmware"]["application_version"],
            "role": "BF3 ADC telemetry and leased control transport. The companion standalone PIR firmware is built and evaluated separately.",
            "physical_execution": firmware["physical_execution"],
        },
        "approval_provenance": "Automated UI/API workflow test; generation and export approval labels are virtual.",
        "engineering_approved": False,
        "physical_testing": "pending",
        "scope": "Two-layer regulated 5 V carrier and emulated PIR signal. The hardware interface and outputs are low voltage.",
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    output = args.output.resolve()
    if output.exists():
        parser.error("Choose a new directory to preserve previous runs")
    output.mkdir(parents=True)
    archive, verified, reviewed = build_board(output)
    evidence_path = output / "pir-board-evidence.json"
    write_json(evidence_path, board_evidence(output, archive, verified, reviewed))
    print(json.dumps({"board": str(archive), "evidence": str(evidence_path)}))


if __name__ == "__main__":
    main()
