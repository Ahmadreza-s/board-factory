#!/usr/bin/env python3
"""Independent numerical, netlist and native-evidence acceptance for the inverter.

This module deliberately imports no design producer, CAD generator, simulation
metrics implementation or target controller. Missing evidence stays pending.
"""

from __future__ import annotations

import argparse
import cmath
import csv
import gzip
import hashlib
import json
import math
import os
import shutil
import struct
import subprocess
import xml.etree.ElementTree as ET
from itertools import pairwise
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
PROJECT = ROOT / "engineering/projects/neo-reference"


class AcceptanceError(ValueError):
    """A numerical, source-identity or engineering claim is inconsistent."""


def positive(value: Any, label: str, *, zero: bool = False) -> float:
    if isinstance(value, bool) or not isinstance(value, (float, int)):
        raise AcceptanceError(f"{label} must be a finite number with explicit units")
    result = float(value)
    if not math.isfinite(result) or (result < 0 if zero else result <= 0):
        raise AcceptanceError(f"{label} is outside its physical domain")
    return result


def fraction(value: Any, label: str, *, inclusive: bool = True) -> float:
    result = positive(value, label)
    if result > 1 or (not inclusive and result == 1):
        raise AcceptanceError(f"{label} must be no greater than one")
    return result


def digest(path: Path) -> dict[str, Any]:
    data = path.read_bytes()
    return {"bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}


def verify_file(root: Path, item: dict[str, Any]) -> Path:
    path = (root / item["path"]).resolve()
    if not path.is_relative_to(root.resolve()) or not path.is_file():
        raise AcceptanceError("Evidence path escapes its source root or is missing")
    identity = digest(path)
    if identity != {"bytes": item.get("bytes"), "sha256": item.get("sha256")}:
        raise AcceptanceError(f"Actual source/evidence bytes differ: {item['path']}")
    return path


def power_envelope(
    pv_voltage_v: float,
    input_current_limit_a: float,
    channels: int,
    efficiencies: list[float],
    rated_ac_power_w: float,
) -> dict[str, float]:
    vin = positive(pv_voltage_v, "PV voltage [V]")
    limit = positive(input_current_limit_a, "PV current limit [A]")
    rating = positive(rated_ac_power_w, "AC target [W]")
    if isinstance(channels, bool) or not isinstance(channels, int) or channels < 1:
        raise AcceptanceError("Independent input count must be a positive integer")
    if not efficiencies:
        raise AcceptanceError("Stage efficiencies must be explicit assumptions")
    eta = math.prod(fraction(value, "Stage efficiency") for value in efficiencies)
    available = channels * vin * limit * eta
    ac = min(rating, available)
    return {
        "pv_available_w": channels * vin * limit,
        "assumed_efficiency": eta,
        "conditional_ac_limit_w": ac,
        "required_pv_current_for_nameplate_a": rating / (channels * vin * eta),
        "minimum_pv_voltage_for_nameplate_v": rating / (channels * limit * eta),
    }


def boost_metrics(
    input_v: float,
    bus_v: float,
    average_current_a: float,
    inductance_h: float,
    switching_hz: float,
) -> dict[str, float | str]:
    vin = positive(input_v, "Boost input [V]")
    vout = positive(bus_v, "Boost output [V]")
    current = positive(average_current_a, "Boost mean inductor current [A]", zero=True)
    inductance = positive(inductance_h, "Boost inductance [H]")
    frequency = positive(switching_hz, "Boost switching frequency [Hz]")
    if vin >= vout:
        raise AcceptanceError("A boost stage needs an output above its input")
    duty = 1 - vin / vout
    ripple = vin * duty / (inductance * frequency)
    rms_squared = current * current + ripple * ripple / 12
    return {
        "ideal_duty": duty,
        "inductor_ripple_pp_a": ripple,
        "inductor_peak_a": current + ripple / 2,
        "inductor_minimum_a": current - ripple / 2,
        "inductor_rms_a": math.sqrt(rms_squared),
        "low_side_switch_rms_a": math.sqrt(duty * rms_squared),
        "high_side_switch_rms_a": math.sqrt((1 - duty) * rms_squared),
        "conduction_mode": "CCM"
        if current > ripple / 2
        else "CCM formula outside domain",
    }


def psfb_metrics(
    lv_bus_min_v: float,
    hv_output_v: float,
    secondary_to_primary_ratio: float,
    rectifier_and_copper_reserve_v: float,
    usable_effective_duty_max: float,
    primary_conduction_drop_v: float = 0,
) -> dict[str, float]:
    low = positive(lv_bus_min_v, "PSFB minimum LV bus [V]")
    high = positive(hv_output_v, "PSFB output [V]")
    ratio = positive(secondary_to_primary_ratio, "PSFB Ns/Np")
    secondary_drop = positive(
        rectifier_and_copper_reserve_v, "Secondary reserve [V]", zero=True
    )
    primary_drop = positive(
        primary_conduction_drop_v, "Primary path drop [V]", zero=True
    )
    maximum = fraction(
        usable_effective_duty_max, "Maximum usable effective duty", inclusive=False
    )
    if low <= primary_drop:
        raise AcceptanceError("Primary conduction drop exhausts the available bus")
    required = (high + secondary_drop) / ((low - primary_drop) * ratio)
    if required >= maximum:
        raise AcceptanceError(
            "PSFB cannot regulate the declared corner with its usable effective duty"
        )
    return {
        "required_effective_duty": required,
        "usable_effective_duty_max": maximum,
        "effective_duty_headroom": maximum - required,
        "ideal_maximum_output_with_reserve_v": (low - primary_drop) * ratio * maximum
        - secondary_drop,
    }


def flux_metrics(
    applied_primary_v: float,
    applied_primary_duty: float,
    switching_hz: float,
    primary_turns: int,
    effective_area_m2: float,
    design_peak_flux_limit_t: float,
) -> dict[str, float]:
    voltage = positive(applied_primary_v, "Applied primary amplitude [V]")
    duty = fraction(applied_primary_duty, "Primary applied bipolar duty")
    frequency = positive(switching_hz, "Transformer frequency [Hz]")
    area = positive(effective_area_m2, "Core effective area [m^2]")
    limit = positive(design_peak_flux_limit_t, "Declared design peak flux limit [T]")
    if (
        isinstance(primary_turns, bool)
        or not isinstance(primary_turns, int)
        or primary_turns < 1
    ):
        raise AcceptanceError("Primary turns must be a positive integer")
    # Symmetric bipolar waveform: each positive pulse spans D/(2*f),
    # changing B from -Bpk to +Bpk. DC bias/reset balance is a separate gate.
    peak = voltage * duty / (4 * frequency * primary_turns * area)
    if peak > limit:
        raise AcceptanceError(
            "Transformer analytical flux exceeds the declared design bound"
        )
    return {
        "analytical_peak_flux_t": peak,
        "design_limit_t": limit,
        "flux_margin_t": limit - peak,
    }


def psfb_leakage_metrics(
    available_primary_v: float,
    switching_hz: float,
    primary_leakage_h: float,
    turns_ratio: float,
    secondary_peak_a: float,
    magnetizing_peak_a: float,
    maximum_command_duty: float,
) -> dict[str, float]:
    voltage = positive(available_primary_v, "Commutation available primary voltage [V]")
    frequency = positive(switching_hz, "Commutation switching frequency [Hz]")
    leakage = positive(primary_leakage_h, "Primary-referred leakage [H]")
    ratio = positive(turns_ratio, "Secondary/primary ratio")
    secondary = positive(secondary_peak_a, "Worst secondary peak current [A]")
    magnetizing = positive(magnetizing_peak_a, "Worst magnetizing peak [A]", zero=True)
    command = fraction(
        maximum_command_duty, "Maximum primary command duty", inclusive=False
    )
    primary = ratio * secondary + magnetizing
    # Each half-cycle reverses +I to -I through Llk. The resulting 2*L*I/V
    # interval occupies twice that fraction of a complete switching period.
    duty_loss = 4 * frequency * leakage * primary / voltage
    available = command - duty_loss
    if available <= 0:
        raise AcceptanceError(
            "Leakage-current commutation exhausts the available PSFB duty"
        )
    return {
        "primary_commutation_current_budget_a": primary,
        "commutation_duty_loss": duty_loss,
        "effective_duty_available_after_commutation": available,
    }


def bus_metrics(
    capacitance_f: float,
    bus_v: float,
    output_power_w: float,
    line_frequency_hz: float,
) -> dict[str, float]:
    capacitance = positive(capacitance_f, "DC-link capacitance [F]")
    voltage = positive(bus_v, "DC-link nominal voltage [V]")
    power = positive(output_power_w, "Single-phase output power [W]", zero=True)
    frequency = positive(line_frequency_hz, "Line frequency [Hz]")
    omega = 2 * math.pi * frequency
    square_swing = power / (omega * capacitance)
    if square_swing >= voltage * voltage:
        raise AcceptanceError(
            "DC-link energy cannot support the declared twice-line-frequency swing"
        )
    minimum = math.sqrt(voltage * voltage - square_swing)
    maximum = math.sqrt(voltage * voltage + square_swing)
    return {
        "stored_nominal_energy_j": 0.5 * capacitance * voltage * voltage,
        "twice_line_energy_amplitude_j": power / (2 * omega),
        "exact_energy_model_min_v": minimum,
        "exact_energy_model_max_v": maximum,
        "exact_energy_model_ripple_pp_v": maximum - minimum,
        "small_ripple_pp_v": power / (omega * capacitance * voltage),
        "approximate_ripple_current_rms_a": power / (math.sqrt(2) * voltage),
    }


def lcl_metrics(
    inverter_inductance_h: float,
    grid_inductance_h: float,
    capacitance_f: float,
    damping_ohm: float,
    line_voltage_rms_v: float,
    line_frequency_hz: float,
    real_power_w: float,
    available_bus_min_v: float,
    grid_extra_inductance_h: float = 0,
    power_factor: float = 1,
) -> dict[str, float]:
    first = positive(inverter_inductance_h, "Inverter L [H]")
    second = positive(grid_inductance_h, "Grid L [H]") + positive(
        grid_extra_inductance_h, "External grid L [H]", zero=True
    )
    capacitance = positive(capacitance_f, "LCL C [F]")
    resistor = positive(damping_ohm, "Series capacitor damping [ohm]", zero=True)
    voltage = positive(line_voltage_rms_v, "Grid RMS voltage [V]")
    frequency = positive(line_frequency_hz, "Grid frequency [Hz]")
    power = positive(real_power_w, "Real output power [W]", zero=True)
    bus = positive(available_bus_min_v, "Available bus minimum [V]")
    pf = fraction(power_factor, "Power factor")
    omega = 2 * math.pi * frequency
    grid_current = power / (voltage * pf) * cmath.exp(-1j * math.acos(pf))
    capacitor_voltage = voltage + grid_current * (1j * omega * second)
    capacitor_current = capacitor_voltage / (resistor + 1 / (1j * omega * capacitance))
    inverter_current = grid_current + capacitor_current
    bridge_voltage = capacitor_voltage + inverter_current * (1j * omega * first)
    return {
        "undamped_resonance_hz": math.sqrt(
            (first + second) / (first * second * capacitance)
        )
        / (2 * math.pi),
        "grid_current_rms_a": abs(grid_current),
        "inverter_current_rms_a": abs(inverter_current),
        "capacitor_current_rms_a": abs(capacitor_current),
        "series_damping_loss_w": abs(capacitor_current) ** 2 * resistor,
        "required_bridge_peak_v": abs(bridge_voltage) * math.sqrt(2),
        "required_ideal_modulation": abs(bridge_voltage) * math.sqrt(2) / bus,
        "nominal_capacitor_reactive_var": omega * capacitance * voltage * voltage,
    }


def discharge_metrics(
    capacitance_f: float, resistance_ohm: float, initial_v: float, final_v: float
) -> dict[str, float]:
    capacitance = positive(capacitance_f, "Discharge C [F]")
    resistance = positive(resistance_ohm, "Discharge R [ohm]")
    initial = positive(initial_v, "Initial voltage [V]")
    final = positive(final_v, "Declared final voltage [V]")
    if final >= initial:
        raise AcceptanceError(
            "Discharge final voltage must be below its initial voltage"
        )
    return {
        "initial_resistor_power_w": initial * initial / resistance,
        "time_to_declared_voltage_s": resistance
        * capacitance
        * math.log(initial / final),
        "released_capacitor_energy_j": 0.5
        * capacitance
        * (initial * initial - final * final),
    }


def read_netlist(
    path: Path,
) -> tuple[dict[tuple[str, str], str], dict[str, dict[str, Any]]]:
    root = ET.parse(path).getroot()
    if root.tag != "export":
        raise AcceptanceError("Expected an actual KiCad XML netlist")
    components: dict[str, dict[str, Any]] = {}
    for component in root.findall("./components/comp"):
        ref = component.attrib["ref"]
        if ref in components:
            raise AcceptanceError("Duplicate component reference in exported netlist")
        components[ref] = {
            "value": component.findtext("value"),
            "footprint": component.findtext("footprint"),
            "datasheet": component.findtext("datasheet"),
            "fields": {
                field.attrib["name"]: field.text
                for field in component.findall("./fields/field")
            },
        }
    pins: dict[tuple[str, str], str] = {}
    for net in root.findall("./nets/net"):
        for node in net.findall("node"):
            pin = (node.attrib["ref"], node.attrib["pin"])
            if pin in pins:
                raise AcceptanceError(
                    "One physical pin belongs to more than one native net"
                )
            if pin[0] not in components:
                raise AcceptanceError("Net references an unknown native component")
            pins[pin] = net.attrib["name"]
    return pins, components


def check_net_semantics(
    pins: dict[tuple[str, str], str],
    required_connections: list[dict[str, Any]],
    isolated_groups: list[list[list[str]]],
) -> dict[str, int]:
    count = 0
    for rule in required_connections:
        nodes = [(str(node[0]), str(node[1])) for node in rule["nodes"]]
        if not nodes or any(node not in pins for node in nodes):
            raise AcceptanceError(
                f"Required physical component pin is absent: {rule['id']}"
            )
        values = {pins[node] for node in nodes}
        if len(values) != 1 or (rule.get("net") and values != {rule["net"]}):
            raise AcceptanceError(
                f"Native component pins violate topology: {rule['id']}"
            )
        count += len(nodes)
    for group in isolated_groups:
        groups = [{pins[(str(ref), str(pin))] for ref, pin in nodes} for nodes in group]
        for index, first in enumerate(groups):
            if any(first.intersection(second) for second in groups[index + 1 :]):
                raise AcceptanceError(
                    "Declared galvanic domains share an actual native copper net"
                )
    return {
        "required_pin_connections_checked": count,
        "isolation_cutsets_checked": len(isolated_groups),
    }


def inspect_critical_topology(
    board_id: str, pins: dict[tuple[str, str], str]
) -> dict[str, Any]:
    """Use independently reviewed device/CAD pad maps, not producer net rules.

    The stock TOLL footprint deliberately merges physical source leads 2..8
    into CAD pad 2 and the drain tab into CAD pad 3. H2PAK7 uses CAD pad 8
    for its drain tab. These are explicit land-pattern mappings, not claims
    that the manufacturer's physical drain pin is numbered 3 or 8.
    """
    expected: dict[str, dict[str, str]] = {}
    cutsets: list[list[list[str]]] = []
    if board_id == "mppt-boost":
        expected = {
            "Q301": {"1": "30_GH", "2": "BOOST_SW", "3": "LV80_P"},
            "Q302": {"1": "30_GL", "2": "LV_GND", "3": "BOOST_SW"},
            "L301": {"1": "PV_P", "2": "BOOST_SW"},
            "U301": {
                "1": "BIAS12_LV",
                "2": "30_HB",
                "3": "30_HO",
                "4": "BOOST_SW",
                "5": "30_PERMITTED_H",
                "6": "30_PERMITTED_L",
                "7": "LV_GND",
                "8": "30_LO",
                "9": "LV_GND",
            },
        }
    elif board_id == "isolated-psfb":
        expected = {
            "Q401": {"1": "40_GH", "2": "PSFB_A", "3": "LV80_P"},
            "Q402": {"1": "40_GL", "2": "LV_GND", "3": "PSFB_A"},
            "Q411": {"1": "41_GH", "2": "PSFB_B", "3": "LV80_P"},
            "Q412": {"1": "41_GL", "2": "LV_GND", "3": "PSFB_B"},
            "D401": {"1": "RECT_P", "2": "SEC_A"},
            "D402": {"1": "RECT_P", "2": "SEC_B"},
            "D403": {"1": "SEC_A", "2": "HV_DC_N"},
            "D404": {"1": "SEC_B", "2": "HV_DC_N"},
            "T401": {"1": "PRI_A", "2": "PSFB_B", "3": "SEC_A", "4": "SEC_B"},
            "C420": {"1": "PSFB_A", "2": "PRI_A"},
            "L401": {"1": "RECT_P", "2": "HV420_P"},
        }
        cutsets = [
            [
                [["T401", "1"], ["T401", "2"], ["Q402", "2"]],
                [["T401", "3"], ["T401", "4"], ["D403", "2"]],
            ]
        ]
    elif board_id == "grid-inverter":
        for ref, gate, kelvin, source, drain in (
            ("Q501", "GAH", "K_A", "H_A", "HV420_P"),
            ("Q502", "GAL", "K_NA", "HV_DC_N", "H_A"),
            ("Q511", "GBH", "K_B", "H_B", "HV420_P"),
            ("Q512", "GBL", "K_NB", "HV_DC_N", "H_B"),
        ):
            expected[ref] = {
                "1": gate,
                "2": kelvin,
                "8": drain,
                **{str(i): source for i in range(3, 8)},
            }
        expected.update(
            {
                "L501": {"1": "H_A", "2": "LCL_MID"},
                "L502": {"1": "LCL_MID", "2": "GRID_L_DRAFT"},
                "U501": {"9": "K_NA", "14": "K_A"},
                "U511": {"9": "K_NB", "14": "K_B"},
            }
        )
    elif board_id == "hv-control":
        expected["U203"] = {
            "1": "3V3_LV_LINK",
            "2": "LV_GND_LINK",
            "3": "LV_UART_TX",
            "4": "LV_PERMIT_TX",
            "5": "LV_UART_RX",
            "6": "LV_PERMIT_RX",
            "7": "3V3_LV_LINK",
            "8": "LV_GND_LINK",
            "9": "HV_GND",
            "10": "3V3_HV",
            "11": "HV_PERMIT_TX",
            "12": "HV_UART_TX",
            "13": "HV_PERMIT_RX",
            "14": "HV_UART_RX",
            "15": "HV_GND",
            "16": "3V3_HV",
        }
        cutsets = [[[["U203", "1"], ["U203", "2"]], [["U203", "16"], ["U203", "15"]]]]
    rules = [
        {"id": f"{board_id}/{reference}/{pad}", "nodes": [[reference, pad]], "net": net}
        for reference, mapping in expected.items()
        for pad, net in mapping.items()
    ]
    return {
        **check_net_semantics(pins, rules, cutsets),
        "scope": "Fixed physical/CAD pad-map and power-topology oracle; not finished protection, insulation or land-pattern qualification",
        "intrinsic_package_source_connections": [
            {
                "reference": reference,
                "kelvin_pin": "2",
                "power_source_pins": ["3", "4", "5", "6", "7"],
                "connection": "Intrinsic MOSFET source connection; externally separate gate-return nets are intentional, no external PCB short required",
            }
            for reference in ("Q501", "Q502", "Q511", "Q512")
        ]
        if board_id == "grid-inverter"
        else [],
        "sources": [
            "https://www.infineon.com/dgdl/Infineon-IPT034N15NM6-DataSheet-v01_00-EN.pdf?fileId=8ac78c8c93dda25b0194f95a304b134b",
            "https://www.st.com/resource/en/datasheet/sct040h65g3-7.pdf",
            "https://www.ti.com/lit/ds/symlink/iso7742.pdf",
        ],
    }


def forbid_unearned_approval(value: Any) -> None:
    forbidden = {
        "engineering_approved",
        "manufacturing_ready",
        "production_inverter_complete",
        "grid_connection_qualified",
        "grid_approved",
        "thermal_qualified",
        "insulation_qualified",
        "ip67_qualified",
        "factory_approved",
        "exact_growatt_implementation",
    }
    if isinstance(value, dict):
        for key, item in value.items():
            if key in forbidden and item is not False:
                raise AcceptanceError(f"Unverified approval/identity claim: {key}")
            forbid_unearned_approval(item)
    elif isinstance(value, list):
        for item in value:
            forbid_unearned_approval(item)


def native_command(
    command: list[str], directory: Path, label: str, allowed: tuple[int, ...] = (0,)
) -> dict[str, Any]:
    directory.mkdir(parents=True, exist_ok=True)
    environment = dict(os.environ)
    environment["LC_ALL"] = "C"
    if Path(command[0]).name == "kicad-cli":
        share = Path(command[0]).resolve().parent.parent / "SharedSupport"
        if (share / "symbols").is_dir():
            environment["KICAD10_SYMBOL_DIR"] = str(share / "symbols")
            environment["KICAD10_FOOTPRINT_DIR"] = str(share / "footprints")
    result = subprocess.run(
        command,
        cwd=ROOT,
        capture_output=True,
        text=True,
        timeout=180,
        check=False,
        env=environment,
    )
    log = directory / (label + ".log")
    log.write_text(result.stdout + result.stderr)
    record = {
        "command": command,
        "exit_code": result.returncode,
        "log": str(log),
        **digest(log),
    }
    (directory / (label + ".command.json")).write_text(
        json.dumps(record, indent=2) + "\n"
    )
    if result.returncode not in allowed:
        raise AcceptanceError(f"Actual native command failed: {label}; see {log}")
    return record


def inspect_cad(
    project: Path,
    spec: dict[str, Any],
    *,
    rerun: bool = False,
    work: Path | None = None,
) -> dict[str, Any] | None:
    path = project / "cad/manifest.json"
    if not path.is_file():
        return None
    manifest = json.loads(path.read_text())
    forbid_unearned_approval(manifest)
    if (
        manifest["source_spec_sha256"]
        != digest(project / "specification.json")["sha256"]
    ):
        raise AcceptanceError("Native CAD belongs to a different specification")
    for name, expected in manifest["input_sha256"].items():
        if digest(ROOT / name)["sha256"] != expected:
            raise AcceptanceError(f"Native CAD input changed: {name}")
    for item in manifest["files"]:
        verify_file(ROOT, item)
    pin_map = json.loads((project / "cad/mcu-pin-map.json").read_text())
    boards = []
    for board in manifest["boards"]:
        directory = (ROOT / board["verification_path"]).parent
        verification = json.loads((directory / "verification.json").read_text())
        forbid_unearned_approval(verification)
        sch = directory / (board["id"] + ".kicad_sch")
        pcb = directory / (board["id"] + ".kicad_pcb")
        if (
            verification["source_schematic_sha256"] != digest(sch)["sha256"]
            or verification["source_pcb_sha256"] != digest(pcb)["sha256"]
        ):
            raise AcceptanceError(
                "CAD report is not bound to the actual schematic and PCB"
            )
        reports = directory / "reports"
        commands = []
        if rerun:
            if work is None:
                raise AcceptanceError(
                    "Independent native execution requires an isolated work directory"
                )
            candidates = [
                os.environ.get("BOARD_FACTORY_KICAD_CLI"),
                shutil.which("kicad-cli"),
                str(ROOT / ".tools/apps/KiCad/KiCad.app/Contents/MacOS/kicad-cli"),
                "/Applications/KiCad/KiCad.app/Contents/MacOS/kicad-cli",
            ]
            cli = next(
                (
                    str(Path(candidate).resolve())
                    for candidate in candidates
                    if candidate and Path(candidate).is_file()
                ),
                None,
            )
            if cli is None:
                raise AcceptanceError(
                    "The actual installed native KiCad CLI is unavailable"
                )
            reports = work / "native-cad" / board["id"]
            reports.mkdir(parents=True, exist_ok=True)
            commands.append(
                native_command(
                    [
                        cli,
                        "sch",
                        "export",
                        "netlist",
                        "--format",
                        "kicadxml",
                        "--output",
                        str(reports / "netlist.xml"),
                        str(sch),
                    ],
                    reports,
                    "netlist",
                )
            )
            commands.append(
                native_command(
                    [
                        cli,
                        "sch",
                        "erc",
                        "--format",
                        "json",
                        "--output",
                        str(reports / "erc.json"),
                        str(sch),
                    ],
                    reports,
                    "erc",
                    (0, 5),
                )
            )
            commands.append(
                native_command(
                    [
                        cli,
                        "pcb",
                        "drc",
                        "--format",
                        "json",
                        "--schematic-parity",
                        "--output",
                        str(reports / "drc.json"),
                        str(pcb),
                    ],
                    reports,
                    "drc",
                    (0, 5),
                )
            )
        pins, components = read_netlist(reports / "netlist.xml")
        parts_payload = json.loads((directory / "parts.json").read_text())
        quantity = parts_payload["quantity"]
        if type(quantity) is not int or quantity < 1:
            raise AcceptanceError(
                "Native board quantity is not a positive whole number"
            )
        parts = parts_payload["parts"]
        external = parts_payload.get("external_components", [])
        if any(
            part.get("on_board") is not False
            or part.get("physical_pin_map") is not None
            for part in external
        ):
            raise AcceptanceError(
                "External custom symbols must retain explicit unknown physical mapping"
            )
        intended = {
            (p["reference"], str(pin["number"])): pin["net"]
            for p in parts + external
            for pin in p["pins"]
            if pin.get("net") and not pin["net"].startswith("unconnected-(")
        }
        actual = {
            node: net
            for node, net in pins.items()
            if not node[0].startswith("#") and not net.startswith("unconnected-(")
        }
        if intended != actual:
            raise AcceptanceError(
                "Native schematic physical pins differ from the documented intended circuit"
            )
        topology = inspect_critical_topology(board["id"], actual)
        if any(components[part["reference"]].get("footprint") for part in external):
            raise AcceptanceError(
                "External custom logical symbol falsely declares a native physical footprint"
            )
        readback = json.loads((directory / "reports/pcb-readback.json").read_text())
        board_pins = {
            (part["reference"], str(pin["number"])): pin["net"]
            for part in readback["parts"]
            for pin in part["pads"]
            if pin.get("net") and not pin["net"].startswith("unconnected-(")
        }
        external_refs = {part["reference"] for part in external}
        placed = {
            node: net for node, net in actual.items() if node[0] not in external_refs
        }
        if any(node[0] in external_refs for node in board_pins) or placed != board_pins:
            raise AcceptanceError(
                "Native PCB pad nets differ from the actual schematic: "
                + board["id"]
                + "; "
                + str(
                    [
                        (node, placed.get(node), board_pins.get(node))
                        for node in set(placed) | set(board_pins)
                        if placed.get(node) != board_pins.get(node)
                    ][:6]
                )
            )
        physical = 0
        if board["id"] in pin_map["controllers"]:
            mapping = pin_map["controllers"][board["id"]]
            prefix = "LV" if board["id"] == "lv-control" else "HV"
            reference = mapping["reference"]
            if components[reference]["value"] != spec["control"]["mcu_part"]:
                raise AcceptanceError(
                    "Controller native component differs from the selected MCU"
                )
            for binding in mapping["bindings"]:
                # The architecture names the isolated USART2 cable UART_TX/RX;
                # the MCU role calls the same reviewed interface LINK_TX/RX.
                role_net = {"LINK_TX": "UART_TX", "LINK_RX": "UART_RX"}.get(
                    binding["role"], binding["role"]
                )
                if pins.get((reference, binding["pin"])) != prefix + "_" + role_net:
                    raise AcceptanceError(
                        "Native MCU signal differs from its declared role net: "
                        + board["id"]
                        + "/"
                        + binding["role"]
                        + " pad"
                        + binding["pin"]
                        + "; actual="
                        + str(pins.get((reference, binding["pin"])))
                    )
                physical += 1
        erc = json.loads((reports / "erc.json").read_text())
        drc = json.loads((reports / "drc.json").read_text())
        erc_items = [
            item
            for sheet in erc.get("sheets", [])
            for item in sheet.get("violations", [])
        ]
        counts = {
            "erc_errors": sum(item.get("severity") == "error" for item in erc_items),
            "erc_warnings": sum(
                item.get("severity") == "warning" for item in erc_items
            ),
            "drc_errors": sum(
                item.get("severity") == "error" for item in drc.get("violations", [])
            ),
            "drc_warnings": sum(
                item.get("severity") == "warning" for item in drc.get("violations", [])
            ),
            "unconnected_items": len(drc.get("unconnected_items", [])),
            "schematic_parity_issues": len(drc.get("schematic_parity", [])),
        }
        for key, value in counts.items():
            if value != verification["counts"][key]:
                raise AcceptanceError(
                    f"Actual native report count differs from its declared summary: {board['id']}/{key}"
                )
        complete = (
            all(
                counts[key] == 0
                for key in (
                    "erc_errors",
                    "erc_warnings",
                    "drc_errors",
                    "drc_warnings",
                    "unconnected_items",
                    "schematic_parity_issues",
                )
            )
            and verification["counts"]["tracks"] > 0
        )
        if verification["native_checks_passed"] != complete:
            raise AcceptanceError(
                "Native layout completeness flag contradicts its actual routing/ERC/DRC state"
            )
        boards.append(
            {
                "id": board["id"],
                "design_revision": manifest["design_revision"],
                "source_schematic_sha256": digest(sch)["sha256"],
                "source_pcb_sha256": digest(pcb)["sha256"],
                "counts": counts,
                "tracks": verification["counts"]["tracks"],
                "vias": verification["counts"]["vias"],
                "native_pin_connections": len(actual),
                "placed_parts": len(parts),
                "quantity": quantity,
                "external_logical_components": len(external),
                "reviewed_mcu_pads": physical,
                "independent_topology": topology,
                "native_checks_passed": complete,
                "pending_gates": verification["unresolved_gates"],
                "independent_native_commands": commands,
            }
        )
    declared = {board["id"] for board in spec["cad_boards"]}
    actual_ids = {board["id"] for board in boards}
    return {
        "boards": boards,
        "all_declared_boards_present": declared <= actual_ids,
        "all_boards_natively_connected": declared <= actual_ids
        and all(board["native_checks_passed"] for board in boards),
        "finished_power_and_isolation_design": False,
        "system_counts": {
            "physical_boards": sum(board["quantity"] for board in boards),
            "placed_parts": sum(
                board["placed_parts"] * board["quantity"] for board in boards
            ),
            "external_logical_instances": sum(
                board["external_logical_components"] * board["quantity"]
                for board in boards
            ),
            "external_finished_physical_quantities": None,
        },
        "manifest": str(path.relative_to(ROOT)),
    }


def inspect_control_sil(project: Path) -> dict[str, Any] | None:
    path = project / "control-sil/report.json"
    if not path.is_file():
        return None
    report = json.loads(path.read_text())
    forbid_unearned_approval(report)
    for item in report["inputs"] + report["artifacts"]:
        verify_file(ROOT, item)
    with (project / "control-sil/pv-control.csv").open(newline="") as stream:
        rows = list(csv.DictReader(stream))
    if len(rows) != report["trace_rows"] or len(rows) < 100:
        raise AcceptanceError("Control SIL trace is missing actual reported samples")
    recovered = []
    for window in report["tracking_windows"]:
        selected = [
            row
            for row in rows
            if window["window_s"][0] <= float(row["time_s"]) <= window["window_s"][1]
        ]
        if len(selected) < 10:
            raise AcceptanceError(
                "Control tracking claim lacks an actual steady-window trace"
            )
        channels = []
        for index in range(1, 5):
            samples = [
                (float(row[f"pv{index}_voltage_v"]), float(row[f"pv{index}_current_a"]))
                for row in selected
            ]
            # Recover Isc and Voc from the actual trace's declared I=Isc-a*V^10
            # plant, then derive its MPP analytically. Do not trust its ratio column.
            xs = [voltage**10 for voltage, _ in samples]
            ys = [current for _, current in samples]
            xmean, ymean = math.fsum(xs) / len(xs), math.fsum(ys) / len(ys)
            variance = math.fsum((x - xmean) ** 2 for x in xs)
            if variance == 0:
                raise AcceptanceError(
                    "No varying PV samples exist to independently identify the declared plant"
                )
            slope = (
                math.fsum(
                    (x - xmean) * (y - ymean) for x, y in zip(xs, ys, strict=True)
                )
                / variance
            )
            isc = ymean - slope * xmean
            if slope >= 0 or isc <= 0:
                raise AcceptanceError(
                    "Actual SIL current/voltage trace contradicts the declared PV plant"
                )
            voc = (-isc / slope) ** 0.1
            vmp = voc * (1 / 11) ** 0.1
            pmp = vmp * isc * 10 / 11
            ratios = [voltage * current / pmp for voltage, current in samples]
            mean = math.fsum(ratios) / len(ratios)
            if mean < 0.985:
                raise AcceptanceError(
                    "Actual C P&O trace does not reach the declared synthetic-plant MPP bound"
                )
            if not math.isclose(
                mean, window["mean_tracking_ratio_by_channel"][index - 1], abs_tol=2e-7
            ):
                raise AcceptanceError(
                    "Control tracking summary differs from independent PV-curve recovery"
                )
            channels.append(
                {
                    "channel": index,
                    "recovered_voc_v": voc,
                    "recovered_isc_a": isc,
                    "analytical_mpp_w": pmp,
                    "independent_mean_tracking_ratio": mean,
                }
            )
        recovered.append({"window_s": window["window_s"], "channels": channels})
    if any(case["status"] != "passed" for case in report["fault_cases"]):
        raise AcceptanceError("A recorded software fault case did not latch off")
    return {
        "trace_rows": len(rows),
        "tracking_windows": recovered,
        "reported_fault_cases": report["fault_cases"],
        "native_input_and_output_hashes_verified": len(report["inputs"])
        + len(report["artifacts"]),
        "scope": "Actual C P&O/supervisor with a synthetic PV plant and ideal voltage actuator; not converter-loop, PLL or hardware timing verification",
        "not_verified": report["not_verified"],
        "evidence": str(path.relative_to(ROOT)),
    }


def evaluate_specification(spec: dict[str, Any]) -> dict[str, Any]:
    """Recompute declared analytical bounds, retaining physical/model assumptions."""
    forbid_unearned_approval(spec)
    if spec.get("schema_version") != 1 or not str(spec.get("family_id", "")).startswith(
        "neo-independent"
    ):
        raise AcceptanceError("A separate versioned independent design is required")
    basis = spec["source_basis"]
    if basis.get("is_manufacturer_internal_design") is not False:
        raise AcceptanceError("The source PDF is not a recovered internal circuit")
    ratings = spec["ratings"]
    stages = {stage["id"]: stage for stage in spec["stages"]}
    boost = stages["mppt-boost"]
    psfb = stages["isolated-psfb"]
    inverter = stages["grid-inverter"]
    low = spec["buses"]["lv"]
    high = spec["buses"]["hv"]
    channels = ratings["pv_channels"]
    if (
        boost["instances"] != channels
        or psfb["instances"] != 1
        or inverter["instances"] != 1
    ):
        raise AcceptanceError(
            "Declared stage multiplicity differs from the selected architecture"
        )
    expected_min = (
        low["nominal_v"] - low["regulation_half_range_v"] - low["ripple_peak_budget_v"]
    )
    expected_max = (
        low["nominal_v"] + low["regulation_half_range_v"] + low["ripple_peak_budget_v"]
    )
    if not math.isclose(low["minimum_design_v"], expected_min) or not math.isclose(
        low["maximum_design_v"], expected_max
    ):
        raise AcceptanceError("LV bus corners omit declared regulation/ripple")
    efficiencies = [
        stages[name]["model_efficiency_assumption"]
        for name in ("mppt-boost", "isolated-psfb", "grid-inverter")
    ]
    if not math.isclose(
        math.prod(efficiencies),
        spec["equations"]["stage_efficiency_product"],
        rel_tol=1e-12,
    ):
        raise AcceptanceError(
            "Power budget does not multiply the actual declared efficiencies"
        )
    firmware_efficiency = (
        positive(
            spec["control"]["firmware_power_budget_efficiency_permille"],
            "Firmware available-power efficiency [permille]",
        )
        / 1000
    )
    if firmware_efficiency > math.prod(efficiencies):
        raise AcceptanceError(
            "Firmware power availability exceeds the declared conservative cascade efficiency"
        )
    pv_voltages = sorted(
        {
            ratings["pv_operating_voltage_min_v"],
            ratings["pv_startup_voltage_v"],
            30,
            40,
            ratings["pv_operating_voltage_max_v"],
        }
    )
    envelopes = [
        {
            "pv_v": voltage,
            **power_envelope(
                voltage,
                ratings["pv_channel_operating_current_max_a"],
                channels,
                efficiencies,
                ratings["maximum_output_power_w"],
            ),
        }
        for voltage in pv_voltages
    ]
    if (
        envelopes[0]["conditional_ac_limit_w"] < ratings["maximum_output_power_w"]
        and ratings["full_power_all_pv_voltages_claimed"] is not False
    ):
        raise AcceptanceError(
            "The low-voltage PV input cannot supply the claimed full output power"
        )
    boosts = []
    for voltage in pv_voltages:
        for bus in (expected_min, expected_max):
            row = boost_metrics(
                voltage,
                bus,
                ratings["pv_channel_operating_current_max_a"],
                boost["inductance_h"],
                boost["switching_frequency_hz"],
            )
            if (
                row["inductor_peak_a"] > boost["inductor_saturation_current_target_a"]
                or row["inductor_rms_a"] > boost["inductor_rms_current_target_a"]
            ):
                raise AcceptanceError(
                    "Declared boost magnetic current target is below the independent ripple/peak bound"
                )
            boosts.append({"pv_v": voltage, "bus_v": bus, **row})
    if (
        low["capacitor_voltage_rating_min_v"] <= low["trip_range_v"][1]
        or boost["minimum_mosfet_vds_rating_v"]
        <= low["switch_transient_design_limit_v"]
    ):
        raise AcceptanceError(
            "LV rating floor does not exceed the declared voltage stress"
        )
    reserve = (
        psfb["rectifier_forward_drop_assumption_per_diode_v"]
        * psfb["rectifier_diodes_conducting"]
        + psfb["dc_filter_drop_reserve_v"]
    )
    conversion = psfb_metrics(
        expected_min,
        high["nominal_v"],
        psfb["transformer_turns_ratio_secondary_to_primary"],
        reserve,
        psfb["maximum_usable_effective_duty"],
        psfb["primary_bridge_copper_drop_reserve_v"],
    )
    duty_budget = (
        1
        - psfb["commutation_duty_loss_budget_fraction"]
        - psfb["deadtime_duty_budget_fraction"]
        - psfb["other_duty_reserve_fraction"]
    )
    if not math.isclose(
        duty_budget, psfb["maximum_usable_effective_duty"], abs_tol=1e-12
    ):
        raise AcceptanceError(
            "PSFB usable duty does not preserve its declared reserves"
        )
    core = spec["magnetics"]["transformer"]
    if not math.isclose(
        core["secondary_turns_candidate"] / core["primary_turns_candidate"],
        psfb["transformer_turns_ratio_secondary_to_primary"],
    ):
        raise AcceptanceError(
            "Declared transformer ratio differs from the actual candidate turns"
        )
    if not (
        low["trip_range_v"][1] * psfb["transformer_turns_ratio_secondary_to_primary"]
        < psfb["rectifier_reverse_transient_target_v"]
        < psfb["rectifier_reverse_voltage_rating_v"]
    ):
        raise AcceptanceError(
            "Rectifier secondary-voltage/transient target has no rating headroom"
        )
    flux = flux_metrics(
        core["maximum_applied_primary_v_for_flux_screen"],
        1,
        psfb["switching_frequency_hz"],
        core["primary_turns_candidate"],
        core["minimum_area_mm2"] * 1e-6,
        core["flux_density_target_max_t"],
    )
    inductance = core["al_nominal_nh"] * 1e-9 * core["primary_turns_candidate"] ** 2
    if not math.isclose(
        inductance, core["magnetizing_inductance_nominal_h"], rel_tol=1e-12
    ):
        raise AcceptanceError(
            "AL and candidate turns do not support the claimed magnetizing inductance"
        )
    buses = []
    # Budget an equally modulated inverter loss at twice line frequency.
    # This is an analytical bound, not a measured loss waveform.
    dc_power = (
        ratings["maximum_output_power_w"] / inverter["model_efficiency_assumption"]
    )
    if not math.isclose(high["ripple_power_budget_w"], dc_power, rel_tol=1e-10):
        raise AcceptanceError(
            "Link ripple power omits the declared inverter-loss budget"
        )
    for frequency in ratings["grid_nominal_frequency_hz"]:
        buses.append(
            {
                "line_hz": frequency,
                **bus_metrics(
                    high["capacitance_f"], high["nominal_v"], dc_power, frequency
                ),
            }
        )
    bus_min = (
        min(row["exact_energy_model_min_v"] for row in buses)
        - high["regulation_half_range_v"]
    )
    bus_max = (
        max(
            max(
                row["exact_energy_model_max_v"],
                high["nominal_v"] + row["small_ripple_pp_v"] / 2,
            )
            for row in buses
        )
        + high["regulation_half_range_v"]
    )
    if (
        bus_max >= high["trip_range_v"][1]
        or high["capacitor_voltage_rating_min_v"] <= high["trip_range_v"][1]
    ):
        raise AcceptanceError(
            "Declared HV ripple/regulation corner reaches the fault/rating boundary"
        )
    for key, actual in (
        ("minimum_normal_analytical_v", bus_min),
        ("maximum_normal_analytical_v", bus_max),
    ):
        if not math.isclose(high[key], actual, abs_tol=1e-7):
            raise AcceptanceError(
                "Declared normal-link corner differs from independent energy/ripple bounds"
            )
    hot_reserve = (
        psfb["rectifier_hot_forward_drop_budget_per_diode_v"]
        * psfb["rectifier_diodes_conducting"]
        + psfb["dc_filter_drop_reserve_v"]
    )
    hot_conversion = psfb_metrics(
        expected_min,
        bus_max,
        psfb["transformer_turns_ratio_secondary_to_primary"],
        hot_reserve,
        psfb["maximum_usable_effective_duty"],
        psfb["primary_bridge_copper_drop_reserve_v"],
    )
    magnetizing_minimum = inductance * 0.8  # Published TDK AL lower tolerance.
    magnetizing_peak = core["maximum_applied_primary_v_for_flux_screen"] / (
        4 * psfb["switching_frequency_hz"] * magnetizing_minimum
    )
    secondary_peak = (
        ratings["maximum_output_power_w"]
        / (inverter["model_efficiency_assumption"] * bus_min)
        + psfb["secondary_filter_ripple_budget_peak_to_peak_a"] / 2
    )
    leakage = psfb_leakage_metrics(
        expected_min - psfb["primary_bridge_copper_drop_reserve_v"],
        psfb["switching_frequency_hz"],
        psfb["primary_referred_leakage_model_h"],
        psfb["transformer_turns_ratio_secondary_to_primary"],
        secondary_peak,
        magnetizing_peak,
        psfb["maximum_command_duty"],
    )
    if (
        leakage["commutation_duty_loss"] > psfb["commutation_duty_loss_budget_fraction"]
        or hot_conversion["required_effective_duty"]
        > leakage["effective_duty_available_after_commutation"]
    ):
        raise AcceptanceError(
            "Worst reflected-current leakage exceeds usable PSFB duty reserve"
        )
    required_command = (
        hot_conversion["required_effective_duty"] + leakage["commutation_duty_loss"]
    )
    utilization = (
        required_command
        + psfb["deadtime_duty_budget_fraction"]
        + psfb["other_duty_reserve_fraction"]
    )
    if required_command > psfb["maximum_command_duty"] or utilization > 1:
        raise AcceptanceError(
            "PSFB primary command and total-period timing are not feasible"
        )
    if (
        psfb["primary_dc_block_rms_current_target_a"]
        < psfb["primary_winding_rms_current_target_a"]
    ):
        raise AcceptanceError(
            "Series primary blocking-capacitor RMS target is below the winding current target"
        )
    copper_fill = (
        core["primary_turns_candidate"]
        * core["primary_conductor_copper_area_target_mm2"]
        + core["secondary_turns_candidate"]
        * core["secondary_conductor_copper_area_target_mm2"]
    ) / core["coil_former_winding_window_mm2"]
    if copper_fill >= 1 or not math.isclose(
        copper_fill, core["bare_copper_fill_fraction"], rel_tol=1e-12
    ):
        raise AcceptanceError(
            "Candidate bare copper does not fit its declared winding window"
        )
    lcl = inverter["lcl"]
    filters = []
    candidate_range = ratings["grid_candidate_operating_range_v"]
    current_limit = ratings["grid_continuous_current_limit_a"]
    filter_reserve = ratings["grid_filter_control_voltage_reserve_peak_v"]
    if not (
        ratings["grid_source_range_v"][0]
        <= candidate_range[0]
        < candidate_range[1]
        <= ratings["grid_source_range_v"][1]
    ):
        raise AcceptanceError(
            "Candidate grid window must fit its explicitly cited source window"
        )
    if candidate_range[1] < ratings["grid_source_range_v"][1] and not ratings.get(
        "grid_source_upper_range_unmet_v"
    ):
        raise AcceptanceError("The unmet source voltage window must remain explicit")
    reserved_modulation = (math.sqrt(2) * candidate_range[1] + filter_reserve) / bus_min
    if reserved_modulation > inverter["maximum_model_modulation_index"]:
        raise AcceptanceError(
            "Candidate maximum grid voltage exceeds low-bus modulation headroom"
        )
    voltages = sorted(set(ratings["grid_simulation_voltages_v"] + candidate_range))
    for voltage in voltages:
        for frequency in ratings["grid_nominal_frequency_hz"]:
            for pf in (1, ratings["power_factor_candidate_min_magnitude"]):
                power = min(
                    ratings["maximum_output_power_w"],
                    min(
                        ratings["maximum_output_apparent_power_va"],
                        voltage * current_limit,
                    )
                    * pf,
                )
                row = lcl_metrics(
                    lcl["converter_inductance_h"],
                    lcl["grid_inductance_h"],
                    lcl["shunt_capacitance_f"],
                    lcl["capacitor_series_damping_ohm"],
                    voltage,
                    frequency,
                    power,
                    bus_min,
                    power_factor=pf,
                )
                if row["inverter_current_rms_a"] > lcl["inductor_rms_current_target_a"]:
                    raise AcceptanceError(
                        "The filter's declared RMS current target is insufficient"
                    )
                if (
                    row["required_bridge_peak_v"]
                    > math.sqrt(2) * voltage + filter_reserve
                ):
                    raise AcceptanceError(
                        "LCL phasor demand exhausts the declared filter/control reserve"
                    )
                filters.append(
                    {
                        "grid_rms_v": voltage,
                        "line_hz": frequency,
                        "power_factor": pf,
                        "real_power_w": power,
                        **row,
                    }
                )
    return {
        "scope": "Independent analytical bounds; actual custom components, losses and control remain unqualified",
        "power_envelope": envelopes,
        "boost_corners": boosts,
        "psfb_corner": conversion,
        "psfb_hot_normal_link_peak_corner": hot_conversion,
        "psfb_current_leakage_and_command": {
            **leakage,
            "secondary_peak_budget_a": secondary_peak,
            "primary_magnetizing_peak_a": magnetizing_peak,
            "required_command_duty": required_command,
            "total_period_utilization": utilization,
            "actual_winding_and_leakage_qualified": False,
        },
        "bare_copper_fill_fraction": copper_fill,
        "transformer_flux": {
            **flux,
            "nominal_magnetizing_inductance_h": inductance,
            "finished_winding_qualified": False,
        },
        "hv_bus": buses,
        "hv_min_including_regulation_v": bus_min,
        "hv_max_including_regulation_v": bus_max,
        "lcl_grid_corners": filters,
        "candidate_grid_range_v": candidate_range,
        "firmware_power_availability_efficiency": firmware_efficiency,
        "grid_continuous_current_limit_a": current_limit,
        "candidate_reserved_modulation_at_bus_min": reserved_modulation,
        "source_upper_voltage_reserved_modulation": (
            math.sqrt(2) * ratings["grid_source_range_v"][1] + filter_reserve
        )
        / bus_min,
        "equally_modulated_loss_ripple_screen": [
            {
                "line_hz": frequency,
                **bus_metrics(
                    high["capacitance_f"],
                    high["nominal_v"],
                    ratings["maximum_output_power_w"]
                    / inverter["model_efficiency_assumption"],
                    frequency,
                ),
            }
            for frequency in ratings["grid_nominal_frequency_hz"]
        ],
        "full_source_range_verified": False,
    }


def spectral_metrics(
    time: list[float], voltage: list[float], current: list[float], frequency: float
) -> dict[str, float]:
    count = len(time)
    if count < 100 or len(voltage) != count or len(current) != count:
        raise AcceptanceError(
            "Too few actual grid samples for independent harmonic analysis"
        )
    angular = 2 * math.pi * positive(frequency, "Harmonic frequency [Hz]")
    sine = [math.sin(angular * value) for value in time]
    cosine = [math.cos(angular * value) for value in time]
    bases = [[1.0] * count, sine, cosine]
    matrix = [
        [math.fsum(a * b for a, b in zip(left, right, strict=True)) for right in bases]
        for left in bases
    ]

    def fit(values):
        augmented = [
            matrix[index][:]
            + [math.fsum(a * b for a, b in zip(values, basis, strict=True))]
            for index, basis in enumerate(bases)
        ]
        for column in range(3):
            pivot = max(range(column, 3), key=lambda row: abs(augmented[row][column]))
            augmented[column], augmented[pivot] = augmented[pivot], augmented[column]
            divisor = augmented[column][column]
            if abs(divisor) < 1e-12:
                raise AcceptanceError("Grid fundamental fit is singular")
            augmented[column] = [value / divisor for value in augmented[column]]
            for row in range(3):
                if row != column:
                    multiplier = augmented[row][column]
                    augmented[row] = [
                        a - multiplier * b
                        for a, b in zip(augmented[row], augmented[column], strict=True)
                    ]
        return [row[-1] for row in augmented]

    iv = fit(current)
    vv = fit(voltage)
    fundamental = math.hypot(iv[1], iv[2]) / math.sqrt(2)
    residual = [
        value - iv[0] - iv[1] * sn - iv[2] * cs
        for value, sn, cs in zip(current, sine, cosine, strict=True)
    ]
    harmonic_square = 0.0
    for harmonic in range(2, 41):
        sn = [math.sin(harmonic * angular * value) for value in time]
        cs = [math.cos(harmonic * angular * value) for value in time]
        ss = math.fsum(value * value for value in sn)
        cc = math.fsum(value * value for value in cs)
        sc = math.fsum(a * b for a, b in zip(sn, cs, strict=True))
        ys = math.fsum(a * b for a, b in zip(residual, sn, strict=True))
        yc = math.fsum(a * b for a, b in zip(residual, cs, strict=True))
        determinant = ss * cc - sc * sc
        a = (ys * cc - yc * sc) / determinant
        b = (yc * ss - ys * sc) / determinant
        harmonic_square += (a * a + b * b) / 2
    rms_i = math.sqrt(math.fsum(value * value for value in current) / count)
    rms_v = math.sqrt(math.fsum(value * value for value in voltage) / count)
    power = math.fsum(a * b for a, b in zip(voltage, current, strict=True)) / count
    phase = (
        math.degrees(math.atan2(iv[2], iv[1]) - math.atan2(vv[2], vv[1])) + 180
    ) % 360 - 180
    fundamental_voltage = math.hypot(vv[1], vv[2]) / math.sqrt(2)
    return {
        "current_rms_a": rms_i,
        "voltage_rms_v": rms_v,
        "mean_power_w": power,
        "fundamental_current_rms_a": fundamental,
        "fundamental_voltage_rms_v": fundamental_voltage,
        "current_voltage_phase_deg": phase,
        "fundamental_active_w": fundamental_voltage
        * fundamental
        * math.cos(math.radians(phase)),
        "fundamental_reactive_var": -fundamental_voltage
        * fundamental
        * math.sin(math.radians(phase)),
        "harmonic_2_to_40_thd": math.sqrt(harmonic_square) / fundamental
        if fundamental > 1e-9
        else 0,
        "power_factor": power / (rms_v * rms_i) if rms_v * rms_i > 1e-9 else 0,
    }


def capacitor_charge_integral(
    rows: list[dict[str, float]], plant: dict[str, Any]
) -> tuple[float, float]:
    """Integrate actual branch current with endpoint derivative correction.

    A 40kHz trace need not resolve the LCL transient well enough for a plain
    trapezoid. The cubic-Hermite endpoint correction uses the declared physical
    inductor equations, holding the actual sampled inverter command during
    each interval. Both uncorrected and corrected quadratures are retained.
    """
    corrected = []
    trapezoid = []

    def slope(row: dict[str, float], source: float) -> float:
        first = row["converter_current_a"]
        second = row["grid_current_a"]
        midpoint = row["capacitor_voltage_v"] + plant["Rd_ohm"] * (first - second)
        return (source - plant["R1_ohm"] * first - midpoint) / plant["L1_h"] - (
            midpoint - plant["R2_ohm"] * second - row["grid_voltage_v"]
        ) / plant["L2_h"]

    for first, second in pairwise(rows):
        step = second["time_s"] - first["time_s"]
        basic = (
            step
            / 2
            * (
                first["converter_current_a"]
                - first["grid_current_a"]
                + second["converter_current_a"]
                - second["grid_current_a"]
            )
        )
        source = first.get("inverter_applied_v", first["inverter_command_v"])
        trapezoid.append(basic)
        corrected.append(
            basic + step * step / 12 * (slope(first, source) - slope(second, source))
        )
    return math.fsum(corrected), math.fsum(trapezoid)


def inspect_grid_sil(project: Path) -> dict[str, Any] | None:
    path = project / "grid-sil/report.json"
    if not path.is_file():
        return None
    report = json.loads(path.read_text())
    forbid_unearned_approval(report)
    for item in report["inputs"] + report.get("artifacts", []):
        verify_file(ROOT, item)
    sample_rate = positive(report["sample_rate_hz"], "Grid SIL sample rate [Hz]")
    specification = json.loads((project / "specification.json").read_text())
    inverter = next(
        stage for stage in specification["stages"] if stage["id"] == "grid-inverter"
    )
    lcl = inverter["lcl"]
    for field, selected in (
        ("L1_h", "converter_inductance_h"),
        ("L2_h", "grid_inductance_h"),
        ("Cf_f", "shunt_capacitance_f"),
        ("Rd_ohm", "capacitor_series_damping_ohm"),
        ("R1_ohm", "converter_inductor_resistance_model_ohm"),
        ("R2_ohm", "grid_inductor_resistance_model_ohm"),
    ):
        if not math.isclose(report["plant"][field], lcl[selected], rel_tol=1e-12):
            raise AcceptanceError(
                "Actual grid plant differs from its declared physical LCL parameter: "
                + field
            )
    if sample_rate != inverter["switching_frequency_hz"]:
        raise AcceptanceError(
            "Actual C grid model does not use its declared40kHz control sampling"
        )
    capacitance = positive(report["plant"]["Cf_f"], "Actual LCL plant capacitance [F]")
    reactive_matrix = {
        f"pf08-{direction}-{frequency}hz": (
            1500 if direction == "lag" else -1500,
            frequency,
        )
        for direction in ("lag", "lead")
        for frequency in (50, 60)
    }
    if not set(reactive_matrix) <= {case["id"] for case in report["cases"]}:
        raise AcceptanceError(
            "Grid model omits the required50/60Hz lead/lag reactive setpoint cases"
        )
    results = []
    for case in report["cases"]:
        if case["status"] != "passed" or any(
            not item["passed"] for item in case["checks"]
        ):
            raise AcceptanceError("An actual C grid-control scenario did not pass")
        for item in case["artifacts"]:
            verify_file(ROOT, item)
        trace = next(
            ROOT / item["path"]
            for item in case["artifacts"]
            if item["path"].endswith(".csv.gz")
        )
        with gzip.open(trace, "rt", newline="") as stream:
            rows = [
                {key: float(value) for key, value in row.items()}
                for row in csv.DictReader(stream)
            ]
        if (
            len(rows) != case["trace_rows"]
            or len(rows) < 1000
            or any(not math.isfinite(value) for row in rows for value in row.values())
        ):
            raise AcceptanceError(
                "Actual grid SIL trace is missing, nonfinite or truncated"
            )
        if any(
            abs((second["time_s"] - first["time_s"]) * sample_rate - 1) > 1e-8
            for first, second in pairwise(rows)
        ):
            raise AcceptanceError(
                "Grid SIL sample timing differs from its declared control sampling"
            )
        count = case["metrics"]["window_samples"]
        selected = rows[-count:]
        active = math.fsum(row["active"] for row in selected) / len(selected)
        rms = math.sqrt(
            math.fsum(row["grid_current_a"] ** 2 for row in selected) / len(selected)
        )
        power = math.fsum(
            row["grid_current_a"] * row["grid_voltage_v"] for row in selected
        ) / len(selected)
        if not math.isclose(
            rms, case["metrics"]["grid_current_rms_a"], rel_tol=1e-9, abs_tol=1e-8
        ) or not math.isclose(
            power, case["metrics"]["mean_grid_power_w"], rel_tol=1e-9, abs_tol=1e-7
        ):
            raise AcceptanceError(
                "Grid report RMS/power differ from the actual dense samples"
            )
        measured: dict[str, Any] = {
            "id": case["id"],
            "dense_samples": len(rows),
            "window_samples": len(selected),
            "current_rms_a": rms,
            "mean_power_w": power,
            "active_fraction": active,
        }
        if active > 0.99:
            voltage_rms = math.sqrt(
                math.fsum(row["grid_voltage_v"] ** 2 for row in selected)
                / len(selected)
            )
            request = math.fsum(row["power_request_w"] for row in selected) / len(
                selected
            )
            current_limit = specification["ratings"]["grid_continuous_current_limit_a"]
            permitted = min(
                request,
                specification["ratings"]["maximum_output_power_w"],
                voltage_rms * current_limit,
            )
            if "delivered_dc_power_w" in selected[0]:
                permitted = min(
                    permitted,
                    math.fsum(row["delivered_dc_power_w"] for row in selected)
                    / len(selected),
                )
            if power < 0 or power > permitted * 1.03 or rms > current_limit * 1.03:
                raise AcceptanceError(
                    "Actual C grid power/current exceeds independent source/request/nameplate caps"
                )
            measured["independent_conditional_power_cap_w"] = permitted
            crossings = []
            for first, second in pairwise(selected):
                if first["grid_voltage_v"] < 0 <= second["grid_voltage_v"]:
                    fraction = -first["grid_voltage_v"] / (
                        second["grid_voltage_v"] - first["grid_voltage_v"]
                    )
                    crossings.append(
                        first["time_s"]
                        + fraction * (second["time_s"] - first["time_s"])
                    )
            if len(crossings) < 3:
                raise AcceptanceError(
                    "No actual grid cycles support the PLL/harmonic claim"
                )
            frequency = (len(crossings) - 1) / (crossings[-1] - crossings[0])
            spectral = spectral_metrics(
                [row["time_s"] for row in selected],
                [row["grid_voltage_v"] for row in selected],
                [row["grid_current_a"] for row in selected],
                frequency,
            )
            requested_q = math.fsum(
                row.get("reactive_request_var", 0) for row in selected
            ) / len(selected)
            if case["id"] in reactive_matrix:
                required_q, required_frequency = reactive_matrix[case["id"]]
                if (
                    requested_q != required_q
                    or abs(frequency - required_frequency) > 0.01
                ):
                    raise AcceptanceError(
                        "Labeled nonunity-PF case does not execute its required signedQ/frequency"
                    )
            requested_phase = -math.degrees(math.atan2(requested_q, permitted))
            phase_error = (
                spectral["current_voltage_phase_deg"] - requested_phase + 180
            ) % 360 - 180
            measured.update(
                requested_reactive_var=requested_q,
                requested_current_phase_deg=requested_phase,
                phase_tracking_error_deg=phase_error,
            )
            if spectral["harmonic_2_to_40_thd"] >= 0.03 or abs(phase_error) >= 3:
                raise AcceptanceError(
                    "Independent grid harmonics/phase exceed the stated model bound"
                )
            if (
                abs(
                    spectral["harmonic_2_to_40_thd"]
                    - case["metrics"]["harmonic_2_to_40_thd"]
                )
                > 0.003
                or abs(
                    abs(phase_error)
                    - abs(case["metrics"]["fundamental_phase_error_deg"])
                )
                > 0.1
            ):
                raise AcceptanceError(
                    "Grid harmonic/phase summary differs materially from independent fitting"
                )
            if requested_q and (
                abs(spectral["fundamental_reactive_var"] / requested_q - 1) >= 0.05
                or spectral["fundamental_voltage_rms_v"] * rms
                > specification["ratings"]["maximum_output_apparent_power_va"] * 1.005
            ):
                raise AcceptanceError(
                    "Actual C nonunity-PF reactive/apparent output violates its declared model bounds"
                )
            if abs(frequency - case["metrics"]["mean_estimated_frequency_hz"]) > 0.2:
                raise AcceptanceError(
                    "Actual C PLL frequency differs from independently measured grid zero crossings"
                )
            charge_residuals = []
            trapezoid_residuals = []
            charge_scales = []
            for start in range(0, len(selected) - 20, 20):
                segment = selected[start : start + 21]
                integral, trapezoid = capacitor_charge_integral(
                    segment, report["plant"]
                )
                delta = capacitance * (
                    segment[-1]["capacitor_voltage_v"]
                    - segment[0]["capacitor_voltage_v"]
                )
                charge_residuals.append(abs(delta - integral))
                trapezoid_residuals.append(abs(delta - trapezoid))
                charge_scales.append(abs(delta))
            maximum = max(charge_residuals)
            if maximum > max(1e-7, 0.01 * max(charge_scales)):
                raise AcceptanceError(
                    "Actual averaged LCL trace violates capacitor charge/KCL consistency"
                )
            measured.update(
                spectral=spectral,
                independent_grid_frequency_hz=frequency,
                capacitor_charge_kcl_maximum_residual_c=maximum,
                capacitor_charge_trapezoid_maximum_residual_c=max(trapezoid_residuals),
                capacitor_charge_quadrature="Cubic-Hermite endpoint derivative correction, held sampled command; 0.5ms charge windows, maximum 1% of peak charge or 0.1uC",
            )
        else:
            if active != 0 or not any(row["tripped"] for row in rows) or rms > 1e-8:
                raise AcceptanceError(
                    "Faulted software model did not retain its ideal-disconnected state"
                )
            measured["fault_scope"] = (
                "Actual C trip/latch decision with ideal relay/state reset; no inductive energy, opening-current or hardware timing qualification"
            )
        results.append(measured)
    return {
        "cases": results,
        "source_and_trace_hashes_verified": True,
        "scope": "Actual compiled C PLL/PR/bus-limit against an averaged RK4 LCL/ideal bus/grid; no PWM, HIL or hardware qualification",
        "evidence": str(path.relative_to(ROOT)),
    }


def inspect_lv_sil(project: Path) -> dict[str, Any] | None:
    path = project / "lv-sil/report.json"
    if not path.is_file():
        return None
    report = json.loads(path.read_text())
    forbid_unearned_approval(report)
    for item in report["inputs"] + report.get("artifacts", []):
        verify_file(ROOT, item)
    spec = json.loads((project / "specification.json").read_text())
    stages = {stage["id"]: stage for stage in spec["stages"]}
    plant = report["plant"]
    for actual, expected in (
        (plant["boost_inductance_h"], stages["mppt-boost"]["inductance_h"]),
        (
            plant["psfb_output_inductance_h"],
            stages["isolated-psfb"]["output_inductance_h"],
        ),
        (
            plant["primary_referred_leakage_h"],
            stages["isolated-psfb"]["primary_referred_leakage_model_h"],
        ),
        (
            plant["turns_ratio"],
            stages["isolated-psfb"]["transformer_turns_ratio_secondary_to_primary"],
        ),
    ):
        if not math.isclose(actual, expected, rel_tol=1e-12):
            raise AcceptanceError(
                "Actual multistage LV plant differs from its declared physical parameters"
            )
    required = {
        "steady",
        "nominal_capacitance",
        "irradiance_step",
        "curtailment_step",
        "input_current_limit",
        "adc_quantization",
        "peer_fault",
        "stale_sample",
        "dc_overcurrent",
    }
    if {case["id"] for case in report["cases"]} != required or len(
        report["cases"]
    ) != len(required):
        raise AcceptanceError(
            "Actual LV-loop evidence omits a required disturbance/fault case"
        )
    results = []
    for case in report["cases"]:
        if case["status"] != "passed" or not all(
            item["passed"] for item in case["checks"]
        ):
            raise AcceptanceError("An actual C LV-loop scenario failed")
        for item in case["artifacts"]:
            verify_file(ROOT, item)
        trace = next(
            ROOT / item["path"]
            for item in case["artifacts"]
            if item["path"].endswith(".csv.gz")
        )
        with gzip.open(trace, "rt", newline="") as stream:
            rows = [
                {key: float(value) for key, value in row.items()}
                for row in csv.DictReader(stream)
            ]
        if (
            len(rows) != case["trace_rows"]
            or len(rows) < 1000
            or any(not math.isfinite(value) for row in rows for value in row.values())
        ):
            raise AcceptanceError("Actual LV control trace is incomplete or nonfinite")
        if any(
            abs((second["time_s"] - first["time_s"]) * report["sample_rate_hz"] - 5)
            > 1e-8
            for first, second in pairwise(rows)
        ):
            raise AcceptanceError(
                "LV public trace is not the declared fifth50kHz sample subset"
            )
        selected = [row for row in rows if row["time_s"] >= 0.5]
        mean = lambda key, selected=selected: (
            math.fsum(row[key] for row in selected) / len(selected)
        )
        bus = mean("lv_bus_v")
        power = spec["buses"]["hv"]["nominal_v"] * mean("psfb_output_current_a")
        peak_pv = max(
            row[f"pv{i}_inductor_current_a"] for row in rows for i in range(1, 5)
        )
        lower = min(row["lv_bus_v"] for row in rows)
        upper = max(row["lv_bus_v"] for row in rows)
        metrics = case["metrics"]
        for value, expected in (
            (bus, metrics["lv_bus_mean_v"]),
            (power, metrics["mean_output_power_w"]),
            (peak_pv, metrics["pv_inductor_peak_a"]),
            (lower, metrics["lv_bus_min_v"]),
            (upper, metrics["lv_bus_max_v"]),
        ):
            if not math.isclose(value, expected, rel_tol=1e-10, abs_tol=1e-8):
                raise AcceptanceError(
                    "Actual LV-loop samples differ from their reported numerical metrics"
                )
        if any(
            not (
                0
                <= row["psfb_phase"]
                <= stages["isolated-psfb"]["maximum_command_duty"] + 1e-6
            )
            or any(not 0 <= row[f"pv{i}_low_duty"] <= 0.88001 for i in range(1, 5))
            for row in rows
        ):
            raise AcceptanceError(
                "Actual C LV duty/phase request exceeded its modeled command limits"
            )
        measured: dict[str, Any] = {
            "id": case["id"],
            "actual_public_samples": len(rows),
            "sample_scope": "Every fifth actual50kHz step;100us public trace, full C execution is source-bound",
            "lv_bus_mean_v": bus,
            "lv_bus_min_v": lower,
            "lv_bus_max_v": upper,
            "output_mean_power_w": power,
            "pv_inductor_peak_a": peak_pv,
        }
        if case["id"] in {"peer_fault", "stale_sample", "dc_overcurrent"}:
            post = [row for row in rows if row["time_s"] >= 0.201]
            if not all(
                row["tripped"] == 1 and row["gate_mask"] == 0 and row["psfb_phase"] == 0
                for row in post
            ):
                raise AcceptanceError(
                    "Actual C LV fault did not latch requests and gate masks off"
                )
            measured["fault_scope"] = (
                "Actual C request latch; passive stored energy, hardware switching and relay opening are not modeled"
            )
        else:
            if (
                any(row["tripped"] for row in rows)
                or abs(bus - 80) >= 1
                or lower <= spec["buses"]["lv"]["trip_range_v"][0]
                or upper >= spec["buses"]["lv"]["trip_range_v"][1]
                or peak_pv
                >= stages["mppt-boost"]["inductor_saturation_current_target_a"]
            ):
                raise AcceptanceError(
                    "Actual C multistage LV plant violates its declared voltage/current operating bounds"
                )
            pv_power = math.fsum(
                sum(
                    row[f"pv{i}_voltage_v"] * row[f"pv{i}_source_current_a"]
                    for i in range(1, 5)
                )
                for row in selected
            ) / len(selected)
            permitted = min(mean("upstream_limit_w"), pv_power)
            if not 0 <= power <= permitted * 1.03:
                raise AcceptanceError(
                    "Actual LV delivered power exceeds its independent PV/upstream supply bound"
                )
            errors = [
                math.fsum(
                    abs(row[f"pv{i}_voltage_v"] - row[f"pv{i}_reference_v"])
                    for row in selected
                )
                / len(selected)
                for i in range(1, 5)
            ]
            if (
                case["id"] not in {"curtailment_step", "input_current_limit"}
                and max(errors) >= 0.8
            ):
                raise AcceptanceError(
                    "Actual C PV-voltage loop does not track the declared model target"
                )
            residuals = []
            for offset in range(0, len(selected) - 20, 20):
                segment = selected[offset : offset + 21]
                current = lambda row: (
                    sum(
                        (1 - row[f"pv{i}_low_duty"]) * row[f"pv{i}_inductor_current_a"]
                        for i in range(1, 5)
                    )
                    - row["psfb_input_current_a"]
                )
                charge = math.fsum(
                    (current(a) + current(b)) * (b["time_s"] - a["time_s"]) / 2
                    for a, b in pairwise(segment)
                )
                measured_charge = case["lv_capacitance_f"] * (
                    segment[-1]["lv_bus_v"] - segment[0]["lv_bus_v"]
                )
                residuals.append(abs(charge - measured_charge))
            if max(residuals) > 10e-6:
                raise AcceptanceError(
                    "Actual100us LV trace violates the10uC/2ms steady capacitor-charge budget"
                )
            measured.update(
                pv_source_mean_power_w=pv_power,
                independent_supply_power_cap_w=permitted,
                pv_mean_tracking_errors_v=errors,
                lv_capacitor_charge_max_residual_c=max(residuals),
                charge_scope="Steady-window2ms integration of actual100us published samples;10uC maximum residual, not an every20us plant-step proof",
            )
        results.append(measured)
    return {
        "cases": results,
        "source_and_trace_hashes_verified": True,
        "scope": "Actual compiled C cascaded PV/current and LV-bus/PSFB-input loops against declared averaged RK4 synthetic-PV/precharged/stiff-HV plant; analytic MPP references supplied separately from P&O SIL; no full integrated startup, physical timing, semiconductor parasitics or hardware qualification",
        "evidence": path.relative_to(ROOT).as_posix(),
    }


def inspect_arm_elf(path: Path, binary: Path) -> dict[str, Any]:
    data = path.read_bytes()
    image = binary.read_bytes()
    if len(data) < 52 or data[:7] != b"\x7fELF\x01\x01\x01":
        raise AcceptanceError(
            "Target image is not an actual little-endian ELF32 object"
        )
    kind, machine = struct.unpack_from("<HH", data, 16)
    entry, program_offset = struct.unpack_from("<II", data, 24)
    program_size, program_count = struct.unpack_from("<HH", data, 42)
    if (
        kind != 2
        or machine != 40
        or program_size != 32
        or not (0x08000001 <= entry < 0x08080000)
        or not entry & 1
    ):
        raise AcceptanceError(
            "Target image is not a linked Thumb/ARM STM32G474 executable"
        )
    if len(image) < 8:
        raise AcceptanceError("Target binary has no real initial vector table")
    stack, reset = struct.unpack_from("<II", image)
    if not (0x20000000 < stack <= 0x20018000) or stack % 8 or reset != entry:
        raise AcceptanceError(
            "Target stack/reset vector is outside conservative G474 main-SRAM/Flash bounds"
        )
    loads = []
    vectors_match = False
    entry_loads_code = False
    for index in range(program_count):
        offset = program_offset + index * program_size
        if offset + program_size > len(data):
            raise AcceptanceError("Truncated actual ELF program headers")
        ptype, file_offset, virtual, physical, files, memory, flags, alignment = (
            struct.unpack_from("<IIIIIIII", data, offset)
        )
        if ptype != 1:
            continue
        if files > memory or file_offset + files > len(data):
            raise AcceptanceError("ELF load segment exceeds actual file/memory bounds")
        flash = 0x08000000 <= virtual < virtual + memory <= 0x08080000
        ram = 0x20000000 <= virtual < virtual + memory <= 0x20018000
        ccm = 0x10000000 <= virtual < virtual + memory <= 0x10008000
        if memory and not (flash or ram or ccm):
            raise AcceptanceError("ELF claims memory outside the selected MCU")
        if physical == 0x08000000 and data[file_offset : file_offset + 8] == image[:8]:
            vectors_match = True
        if flags & 1 and virtual <= (entry & ~1) < virtual + files:
            entry_loads_code = True
        if files and 0x08000000 <= physical < 0x08080000:
            binary_offset = physical - 0x08000000
            if (
                image[binary_offset : binary_offset + files]
                != data[file_offset : file_offset + files]
            ):
                raise AcceptanceError(
                    "Actual BIN does not match the ELF flash/data-load bytes"
                )
        loads.append(
            {
                "virtual": hex(virtual),
                "load": hex(physical),
                "file_bytes": files,
                "memory_bytes": memory,
                "flags": flags,
                "alignment": alignment,
            }
        )
    if not loads or not vectors_match or not entry_loads_code:
        raise AcceptanceError(
            "Actual ELF loadable flash vector or executable reset code is missing"
        )
    section_offset = struct.unpack_from("<I", data, 32)[0]
    section_size, section_count = struct.unpack_from("<HH", data, 46)
    symbols: dict[str, int] = {}
    wanted = {
        "DMA1_Channel1_IRQHandler",
        "USART2_IRQHandler",
        "USART3_IRQHandler",
        "Default_Handler",
    }
    if section_count:
        if section_size != 40 or section_offset + section_count * section_size > len(
            data
        ):
            raise AcceptanceError("Actual ELF section/symbol metadata is truncated")
        sections = [
            struct.unpack_from(
                "<IIIIIIIIII", data, section_offset + index * section_size
            )
            for index in range(section_count)
        ]
        for section in sections:
            if section[1] != 2:
                continue
            offset, length, link, stride = (
                section[4],
                section[5],
                section[6],
                section[9],
            )
            if stride != 16 or link >= len(sections) or offset + length > len(data):
                raise AcceptanceError("Actual ELF symbol table exceeds its file")
            strings = sections[link]
            names = data[strings[4] : strings[4] + strings[5]]
            for position in range(offset, offset + length, stride):
                name_offset, value = struct.unpack_from("<II", data, position)
                if name_offset >= len(names):
                    raise AcceptanceError(
                        "Actual ELF symbol name is outside its string table"
                    )
                name = (
                    names[name_offset:]
                    .split(b"\0", 1)[0]
                    .decode("ascii", errors="replace")
                )
                if name in wanted:
                    symbols[name] = value
    interrupts = {}
    for name, irq in (
        ("DMA1_Channel1_IRQHandler", 11),
        ("USART2_IRQHandler", 38),
        ("USART3_IRQHandler", 39),
    ):
        if name not in symbols:
            continue
        vector_offset = 4 * (16 + irq)
        if vector_offset + 4 > len(image):
            raise AcceptanceError(
                "Actual target binary lacks a declared runtime interrupt vector"
            )
        vector = struct.unpack_from("<I", image, vector_offset)[0]
        address = symbols[name]
        code = any(
            segment["flags"] & 1
            and int(segment["virtual"], 16)
            <= (address & ~1)
            < int(segment["virtual"], 16) + segment["file_bytes"]
            for segment in loads
        )
        if not (vector == address and address & 1 and code) or address == symbols.get(
            "Default_Handler"
        ):
            raise AcceptanceError(
                "Actual runtime IRQ vector does not enter its own loaded Thumb handler"
            )
        interrupts[name] = {"irq": irq, "vector": hex(vector), "symbol": hex(address)}
    return {
        "machine": "ARM ELF32 little-endian",
        "entry": hex(entry),
        "vector_reset": hex(reset),
        "vector_stack": hex(stack),
        "load_segments": loads,
        "actual_runtime_interrupt_vectors": interrupts,
        "elf": digest(path),
        "bin": digest(binary),
    }


def inspect_firmware(
    project: Path, *, rerun: bool = False, work: Path | None = None
) -> dict[str, Any] | None:
    path = project / "firmware/build/firmware-build.json"
    if not path.is_file():
        return None
    report = json.loads(path.read_text())
    forbid_unearned_approval(report)
    for name, value in report["inputs_sha256"].items():
        if digest(ROOT / name)["sha256"] != value:
            raise AcceptanceError(f"Target firmware source changed: {name}")
    for item in report["artifacts"]:
        verify_file(path.parent, item)
    for tool in report["tools"].values():
        if digest(Path(tool["path"]))["sha256"] != tool["sha256"]:
            raise AcceptanceError("Actual target/compiler tool bytes changed")
    if report["part"] != "STM32G474VET6" or report["host_tests"]["status"] != "passed":
        raise AcceptanceError("Firmware part or actual host-test result differs")
    pin_source = report.get("source_bindings", {}).get("pin_map")
    if pin_source:
        if (
            pin_source.get("canonical") is not True
            or report["qualification"].get("release_eligible_pin_map") is not True
        ):
            raise AcceptanceError("Diagnostic target image uses a noncanonical pin map")
        if digest(Path(pin_source["path"]))["sha256"] != pin_source["sha256"]:
            raise AcceptanceError("Target image pin-map source bytes changed")
    outputs = {}
    for domain in ("lv", "hv"):
        result = inspect_arm_elf(
            path.parent / (domain + ".elf"), path.parent / (domain + ".bin")
        )
        source = report["domains"][domain]
        if (
            report["qualification"].get("target_adc_dma_control_path_bound")
            and len(result["actual_runtime_interrupt_vectors"]) != 3
        ):
            raise AcceptanceError(
                "Runtime peripheral-path claim lacks actual DMA/UART interrupt vectors"
            )
        if (
            report["qualification"].get("target_adc_dma_control_path_bound")
            and source.get("runtime_tests", {}).get("status") != "passed"
        ):
            raise AcceptanceError(
                "Target runtime-path claim lacks actual runtime injection tests"
            )
        if (
            source["status"] != "compiled_default_off"
            or source["register_tests"]["status"] != "passed"
        ):
            raise AcceptanceError(
                "Target default-off/register-test state is inconsistent"
            )
        if int(source["vector_stack"], 16) != int(result["vector_stack"], 16) or int(
            source["vector_reset"], 16
        ) != int(result["vector_reset"], 16):
            raise AcceptanceError(
                "Firmware summary does not match the actual target vectors"
            )
        result["register_contract"] = source["register_tests"]
        outputs[domain] = result
    commands = []
    if rerun:
        if work is None:
            raise AcceptanceError(
                "Independent native execution needs a retained work directory"
            )
        executables = {
            "host-control": report["host_tests"],
            **{
                domain + "-register-tests": report["domains"][domain]["register_tests"]
                for domain in ("lv", "hv")
            },
        }
        if report.get("grid_tests"):
            executables["host-grid"] = report["grid_tests"]
        for domain in ("lv", "hv"):
            if report["domains"][domain].get("runtime_tests"):
                executables[domain + "-runtime-tests"] = report["domains"][domain][
                    "runtime_tests"
                ]
        for binary, expected in executables.items():
            command = native_command(
                [str(path.parent / binary)], work / "firmware", binary
            )
            if json.loads(Path(command["log"]).read_text()) != expected:
                raise AcceptanceError(
                    "Fresh actual host execution differs from its declared result: "
                    + binary
                )
            commands.append(command)
        tool = report["tools"]["arm-none-eabi-readelf"]["path"]
        for domain in ("lv", "hv"):
            commands.append(
                native_command(
                    [tool, "-h", "-l", "-SW", str(path.parent / (domain + ".elf"))],
                    work / "firmware",
                    domain + "-readelf",
                )
            )
    qualification = report["qualification"]
    for field in (
        "physical_outputs_enabled",
        "board_flashed",
        "hardware_hil",
        "grid_pll_closed_loop",
        "current_regulator_closed_loop",
        "adc_physical_calibration",
    ):
        if qualification.get(field) is not False:
            raise AcceptanceError(
                "Unverified physical/closed-loop firmware state was promoted"
            )
    for field in ("factory_calibration_valid", "target_isr_execution_time_measured"):
        if qualification.get(field, False) is not False:
            raise AcceptanceError(
                "Unperformed target calibration/timing was promoted: " + field
            )
    return {
        "domains": outputs,
        "host_tests": report["host_tests"],
        "qualification": qualification,
        "independent_native_commands": commands,
        "scope": "Real ARM target images and actual C/register-shadow tests; no operational grid controller or HIL claim",
        "evidence": str(path.relative_to(ROOT)),
    }


def inspect_mechanics(project: Path) -> dict[str, Any] | None:
    path = project / "mechanics/index.json"
    if not path.is_file():
        return None
    index = json.loads(path.read_text())
    forbid_unearned_approval(index)
    for artifact in index.get("artifacts", []):
        verify_file(project, artifact)
    boards = []
    for board in index["boards"]:
        for artifact in board["artifacts"]:
            verify_file(project, artifact)
        pcb = project / board["source_pcb_path"]
        if digest(pcb)["sha256"] != board["source_pcb_sha256"]:
            raise AcceptanceError("3D board references a different actual native PCB")
        directory = project / "mechanics" / board["id"]
        contract = json.loads((directory / "assembly-contract.json").read_text())
        readback = json.loads((directory / "native-readback.json").read_text())
        verification = json.loads((directory / "verification.json").read_text())
        forbid_unearned_approval(verification)
        if any(
            item["source_pcb_sha256"] != board["source_pcb_sha256"]
            for item in (contract, readback, verification)
        ):
            raise AcceptanceError(
                "Mechanical contract/readback is stale for its actual PCB"
            )
        for model_path, model_sha in readback.get("source_models", {}).items():
            if digest(ROOT / model_path)["sha256"] != model_sha:
                raise AcceptanceError(
                    "Actual source package model differs from mechanical readback"
                )
        raw = (directory / "board-assembly.glb").read_bytes()
        if (
            len(raw) < 28
            or len(raw) > 12 * 1024 * 1024
            or struct.unpack_from("<III", raw) != (0x46546C67, 2, len(raw))
        ):
            raise AcceptanceError("Native assembly is not a bounded actual GLB2 file")
        json_length, json_kind = struct.unpack_from("<II", raw, 12)
        if json_kind != 0x4E4F534A:
            raise AcceptanceError("Assembly lacks its real GLB JSON chunk")
        doc = json.loads(raw[20 : 20 + json_length])
        binary_offset = 20 + json_length
        binary_length, binary_kind = struct.unpack_from("<II", raw, binary_offset)
        if binary_kind != 0x004E4942 or binary_offset + 8 + binary_length != len(raw):
            raise AcceptanceError("Assembly binary chunk is inconsistent")
        binary = memoryview(raw)[binary_offset + 8 :]
        if (
            len(doc.get("buffers", [])) != 1
            or any("uri" in buffer for buffer in doc["buffers"])
            or doc.get("images")
            or doc.get("extensionsRequired")
        ):
            raise AcceptanceError(
                "Native GLB must be self-contained, without fetched or compressed replacement geometry"
            )
        metadata = doc["asset"]["extras"]
        if (
            metadata["sourcePcbSha256"] != board["source_pcb_sha256"]
            or metadata["designRevision"] != board["design_revision"]
            or metadata["contractHash"] != contract["contract_hash"]
        ):
            raise AcceptanceError(
                "Actual GLB is not bound to its native PCB/revision/contract"
            )
        expected = {part["reference"]: part for part in readback["components"]}
        found = {}
        all_bounds = [[math.inf] * 3, [-math.inf] * 3]
        triangles = 0
        pcb_top = []

        def values(
            accessor_id: int, expected_type: str, component: int, doc=doc, binary=binary
        ):
            accessor = doc["accessors"][accessor_id]
            if (
                accessor["type"] != expected_type
                or accessor["componentType"] != component
                or accessor.get("sparse")
            ):
                raise AcceptanceError(
                    "Assembly uses an unsupported or unbounded accessor"
                )
            view = doc["bufferViews"][accessor["bufferView"]]
            if view["buffer"] != 0:
                raise AcceptanceError("Assembly accessor references an external buffer")
            count = accessor["count"]
            fields = 3 if expected_type == "VEC3" else 1
            size = fields * 4
            start = view.get("byteOffset", 0) + accessor.get("byteOffset", 0)
            stride = view.get("byteStride", size)
            if (
                not isinstance(count, int)
                or count < 1
                or count > 2_000_000
                or start + (count - 1) * stride + size > len(binary)
            ):
                raise AcceptanceError(
                    "Assembly accessor exceeds its actual binary bytes"
                )
            pattern = "<" + ("f" if component == 5126 else "I") * fields
            return [
                struct.unpack_from(pattern, binary, start + index * stride)
                for index in range(count)
            ]

        for node in doc["nodes"]:
            if "mesh" not in node:
                continue
            if any(key in node for key in ("matrix", "rotation", "scale")):
                raise AcceptanceError(
                    "Undocumented component transforms prevent independent native-anchor checking"
                )
            extra = node.get("extras", {})
            reference = extra.get("reference")
            translate = node.get("translation", [0, 0, 0])
            is_pcb = node.get("name") == "PCB" and extra.get("kind") == "pcb"
            if reference and not is_pcb:
                if (
                    reference not in expected
                    or reference in found
                    or extra.get("kind") not in ("package-model", "component-envelope")
                ):
                    raise AcceptanceError(
                        "GLB contains invented/duplicate/undeclared component references"
                    )
                origin = expected[reference]["position_mm"]
                if (
                    abs(translate[0] * 1000 - origin[0]) > 1e-4
                    or abs(-translate[2] * 1000 - origin[1]) > 1e-4
                ):
                    raise AcceptanceError(
                        "Actual GLB component anchor differs from the native PCB"
                    )
                found[reference] = extra["kind"]
            for primitive in doc["meshes"][node["mesh"]]["primitives"]:
                if primitive.get("mode", 4) != 4:
                    raise AcceptanceError(
                        "Native assembly must contain actual triangle geometry"
                    )
                positions = values(primitive["attributes"]["POSITION"], "VEC3", 5126)
                normals = values(primitive["attributes"]["NORMAL"], "VEC3", 5126)
                if len(normals) != len(positions) or any(
                    not all(math.isfinite(value) for value in normal)
                    or abs(math.fsum(value * value for value in normal) - 1) > 0.001
                    for normal in normals
                ):
                    raise AcceptanceError(
                        "Losslessly encoded native geometry has invalid/missing vertex normals"
                    )
                indices = [
                    item[0] for item in values(primitive["indices"], "SCALAR", 5125)
                ]
                if len(indices) % 3 or max(indices) >= len(positions):
                    raise AcceptanceError(
                        "Assembly triangle indices are outside actual vertices"
                    )
                world = [
                    [
                        (p[0] + translate[0]) * 1000,
                        -(p[2] + translate[2]) * 1000,
                        (p[1] + translate[1]) * 1000,
                    ]
                    for p in positions
                ]
                for point in world:
                    if not all(math.isfinite(value) for value in point):
                        raise AcceptanceError(
                            "Assembly contains non-finite coordinates"
                        )
                    for axis in range(3):
                        all_bounds[0][axis] = min(all_bounds[0][axis], point[axis])
                        all_bounds[1][axis] = max(all_bounds[1][axis], point[axis])
                triangles += len(indices) // 3
                if is_pcb:
                    thickness = board["dimensions_mm"][2]
                    for offset in range(0, len(indices), 3):
                        triangle = [
                            world[index] for index in indices[offset : offset + 3]
                        ]
                        if all(abs(point[2] - thickness) < 2e-4 for point in triangle):
                            pcb_top.append(triangle)
        if set(found) != set(expected) or len(found) != metadata["componentCount"]:
            raise AcceptanceError(
                "Native GLB component inventory differs from actual PCB references"
            )
        expected_bounds = verification["assembly_bounds_mm"]
        if any(
            abs(all_bounds[side][axis] - expected_bounds[side][axis]) > 0.01
            for side in range(2)
            for axis in range(3)
        ):
            raise AcceptanceError(
                "Actual native GLB bounds differ from its measured geometry report"
            )
        if not pcb_top:
            raise AcceptanceError("Actual PCB top surface is absent from the assembly")
        holes = 0
        for hole in readback["mounting_holes"]:
            x = hole.get("x_mm", hole.get("xMm"))
            y = hole.get("y_mm", hole.get("yMm"))
            if x is None:
                x, y = hole["position_mm"][:2]
            for triangle in pcb_top:
                signs = []
                for first, second in zip(
                    triangle, triangle[1:] + triangle[:1], strict=True
                ):
                    signs.append(
                        (second[0] - first[0]) * (y - first[1])
                        - (second[1] - first[1]) * (x - first[0])
                    )
                area = (triangle[1][0] - triangle[0][0]) * (
                    triangle[2][1] - triangle[0][1]
                ) - (triangle[1][1] - triangle[0][1]) * (
                    triangle[2][0] - triangle[0][0]
                )
                if abs(area) > 1e-6 and (min(signs) >= -1e-6 or max(signs) <= 1e-6):
                    raise AcceptanceError(
                        "A native GLB PCB triangle closes a real mounting hole"
                    )
            holes += 1
        boards.append(
            {
                "id": board["id"],
                "source_pcb_sha256": board["source_pcb_sha256"],
                "component_anchors_checked": len(found),
                "package_models": sum(
                    kind == "package-model" for kind in found.values()
                ),
                "declared_envelopes": sum(
                    kind == "component-envelope" for kind in found.values()
                ),
                "actual_triangles": triangles,
                "actual_bounds_mm": all_bounds,
                "mount_holes_open_checked": holes,
                "status": "source_bound_native_geometry_only",
                "producer_status": board.get("status"),
                "retained_placement_findings": verification.get("placement", {}),
            }
        )
    return {
        "boards": boards,
        "evidence": str(path.relative_to(ROOT)),
        "scope": "Native PCB geometry/package or declared envelope inspection; no full-inverter enclosure, thermal or insulation qualification",
    }


def inspect_fine_replay(
    case: dict[str, Any],
    spec: dict[str, Any],
    coarse_state: dict[str, float] | None,
    coarse_peak_time: float | None,
    published: Path | None,
) -> dict[str, Any]:
    replay = case["edge_replay"]
    checkpoint = replay["checkpoint"]
    config = replay["measurement"]
    if (
        coarse_state is None
        or checkpoint["source_trace_sha256"]
        != case["private_adaptive_trace"]["uncompressed_sha256"]
    ):
        raise AcceptanceError(
            "Fine gate checkpoint is not bound to an actual coarse native sample"
        )
    if checkpoint["absolute_start_s"] != coarse_state["time"] or any(
        value != coarse_state[name] for name, value in checkpoint["state"].items()
    ):
        raise AcceptanceError(
            "Fine gate checkpoint changed a conserved actual coarse L/C/controller state"
        )
    inverter = next(stage for stage in spec["stages"] if stage["id"] == "grid-inverter")
    period = 1 / inverter["switching_frequency_hz"]
    if not math.isclose(
        checkpoint["absolute_end_s"] - checkpoint["absolute_start_s"],
        4 * period,
        rel_tol=1e-10,
    ):
        raise AcceptanceError(
            "Fine gate checkpoint does not cover four actual carrier periods"
        )
    if (
        coarse_peak_time is None
        or not checkpoint["absolute_start_s"]
        <= coarse_peak_time
        <= checkpoint["absolute_end_s"] + 1e-12
    ):
        raise AcceptanceError("Fine replay omits the actual coarse worst-current phase")
    if config["maximum_step_s"] > 25e-9 * 1.00001:
        raise AcceptanceError(
            "Fine gate replay has insufficient native time resolution"
        )
    raw_identity = replay["private_adaptive_trace"]
    raw = Path(raw_identity["path"])
    raw = raw if raw.is_absolute() else ROOT / raw
    verify_file(raw.parent, {**raw_identity, "path": raw.name})
    with gzip.open(raw, "rb") as stream:
        content = stream.read()
    if (
        len(content) != raw_identity["uncompressed_bytes"]
        or hashlib.sha256(content).hexdigest() != raw_identity["uncompressed_sha256"]
    ):
        raise AcceptanceError("Fine native gate data differs from its complete raw SHA")
    lines = content.decode("ascii").splitlines()
    headers = lines[0].split()
    if headers != ["time"] + config["aliases"]:
        raise AcceptanceError("Fine native gate vectors changed")
    rows = [
        dict(zip(headers, map(float, line.split()), strict=True)) for line in lines[1:]
    ]
    if len(rows) < 100 or any(
        not math.isfinite(value) for row in rows for value in row.values()
    ):
        raise AcceptanceError("Fine native gate run is incomplete or nonfinite")
    if abs(rows[-1]["time"] - 4 * period) > 1e-10:
        raise AcceptanceError("Fine native gate run did not reach its declared end")
    if any(
        not 0 < second["time"] - first["time"] <= 25e-9 * 1.00001
        for first, second in pairwise(rows)
    ):
        raise AcceptanceError("Fine native gate samples exceed25ns or reverse time")
    initial_errors = {
        name: abs(rows[0][name] - value) for name, value in checkpoint["state"].items()
    }
    if any(
        error > 0.002 * max(1, abs(checkpoint["state"][name]))
        for name, error in initial_errors.items()
    ):
        raise AcceptanceError(
            "Fresh native fine initial conditions differ materially from conserved coarse states"
        )
    params = case["parameters"]
    omega = math.tau * params["hz"]
    reference_peak = (
        math.sqrt(2)
        * min(params["power"], params["grid"] * 11.36, 2500)
        / params["grid"]
    )
    edge = 20e-9
    ramp = (period - 2 * edge) / 2
    phase_errors = {"grid_v": 0.0, "reference_a": 0.0, "carrier_v": 0.0}
    for row in rows:
        absolute = row["time"] + checkpoint["absolute_start_s"]
        position = absolute % period
        if position < ramp:
            carrier = -1 + 2 * position / ramp
        elif position < ramp + edge:
            carrier = 1
        elif position < 2 * ramp + edge:
            carrier = 1 - 2 * (position - ramp - edge) / ramp
        else:
            carrier = -1
        expected = {
            "grid_v": math.sqrt(2) * params["grid"] * math.sin(omega * absolute),
            "reference_a": min(1, absolute / 0.01)
            * reference_peak
            * (0.4 if params["load_step"] and absolute <= 0.04 else 1)
            * math.sin(omega * absolute),
            "carrier_v": carrier,
        }
        for name, value in expected.items():
            phase_errors[name] = max(phase_errors[name], abs(row[name] - value))
            if not math.isclose(row[name], value, rel_tol=1e-7, abs_tol=2e-6):
                raise AcceptanceError(
                    "Fine native replay changed the absolute grid/reference/PWM phase: "
                    + name
                )
    gaps = []
    fallen: dict[str, float] = {}
    for high, low in (("gate_a_hi", "gate_a_lo"), ("gate_b_hi", "gate_b_lo")):
        if any(row[high] > 2.5 and row[low] > 2.5 for row in rows):
            raise AcceptanceError("Fresh fine native gate samples overlap")
        for first, second in pairwise(rows):
            states = {name: first[name] > 2.5 for name in (high, low)}
            events = []
            for name in (high, low):
                if states[name] != (second[name] > 2.5):
                    crossing = first["time"] + (second["time"] - first["time"]) * (
                        2.5 - first[name]
                    ) / (second[name] - first[name])
                    events.append((crossing, name, second[name] > 2.5))
            for crossing, name, on in sorted(events):
                other = low if name == high else high
                states[name] = on
                if states[high] and states[low]:
                    raise AcceptanceError(
                        "Fresh fine gate crossings overlap between recorded samples"
                    )
                if not on:
                    fallen[name] = crossing
                elif other in fallen and crossing - fallen[other] < 2 * period:
                    gaps.append(crossing - fallen[other])
    deadtime = min(gaps) if gaps else None
    if not params["inhibit"] and (
        deadtime is None or deadtime <= 0.8 * inverter["deadtime_s"]
    ):
        raise AcceptanceError(
            "Fresh fine native gate deadtime is below the stated command-model bound"
        )
    public_points = 0
    if published is not None:
        with gzip.open(published, "rt") as stream:
            public_headers = stream.readline().split()
            if public_headers != headers:
                raise AcceptanceError(
                    "Published fine gate vectors differ from actual native data"
                )
            for actual, line in zip(rows, stream, strict=True):
                values = list(map(float, line.split()))
                if len(values) != len(headers) or any(
                    not math.isclose(actual[name], value, rel_tol=2e-8, abs_tol=2e-8)
                    for name, value in zip(headers, values, strict=True)
                ):
                    raise AcceptanceError(
                        "Published fine gate plot is not the actual fresh solver trace"
                    )
                public_points += 1
    return {
        "native_samples": len(rows),
        "minimum_deadtime_s": deadtime,
        "initial_state_absolute_errors": initial_errors,
        "absolute_phase_maximum_errors": phase_errors,
        "actual_public_edge_samples_verified": public_points,
        "converter_peak_a": max(abs(row["converter_a"]) for row in rows),
        "raw_sha256_verified": True,
        "scope": "Fresh25ns four-carrier-period worst-current replay plus complete coarse sampled-overlap inspection; no full-cycle fine timing, physical driver or full-link-energy qualification",
    }


def inspect_spice_trace(
    raw: Path, case: dict[str, Any], spec: dict[str, Any], published: Path | None = None
) -> dict[str, Any]:
    """Stream the complete actual adaptive trace, not its plot/downsample.

    Integrals use actual nonuniform timestamps and clipped endpoint values.
    Gate state transitions are threshold-interpolated and chronologically
    ordered, including events that could overlap between recorded samples.
    """
    kind = case["stage"]
    config = case["measurement"]
    parameters = case["parameters"]
    stages = {item["id"]: item for item in spec["stages"]}
    start, stop = config["start_s"], config["stop_s"]
    requested_stop = stop
    if kind == "psfb":
        start = stop - 0.002
    elif kind == "bridge":
        start = stop - 2 / parameters["hz"]
    stage_id = {
        "mppt": "mppt-boost",
        "psfb": "isolated-psfb",
        "bridge": "grid-inverter",
    }.get(kind)
    expected_gates: list[tuple[str, str]] = []
    if kind == "mppt":
        expected_gates = [
            (f"gate{i}_hi", f"gate{i}_lo")
            for i in range(1, len(parameters["voltages"]) + 1)
        ]
    elif kind in ("psfb", "bridge"):
        expected_gates = [(f"gate_{leg}_hi", f"gate_{leg}_lo") for leg in ("a", "b")]
    integrals: dict[str, float] = {}
    snubber_pulse_energy: dict[int, float] = {}
    peaks: dict[str, float] = {}
    reverse_peaks: dict[str, float] = {}
    gate_gaps: list[float] = []
    fallen: dict[str, float] = {}
    overlap = False
    previous: dict[str, float] | None = None
    first = None
    samples = 0
    total_bytes = 0
    raw_hasher = hashlib.sha256()
    covered = 0.0
    maximum_step = 0.0
    ac_points = []
    selected_min = math.inf
    selected_max = -math.inf
    published_samples: list[dict[str, float]] = []
    published_checked = 0
    replay = case.get("edge_replay") if kind == "bridge" else None
    coarse_state = None
    coarse_peak_time = None
    if published is not None:
        with published.open(newline="") as stream:
            published_samples = [
                {name: float(value) for name, value in row.items()}
                for row in csv.DictReader(stream)
            ]
        if not published_samples or len(published_samples) > 10_000:
            raise AcceptanceError("Published waveform preview is absent or unbounded")
        if kind != "lcl_ac":
            # Native TRAN decimal formatting can shift the requested60Hz end
            # by33ns. The actual final sample defines the last complete-cycle
            # measurement, and is verified against the raw end below.
            stop = published_samples[-1]["time"]
            if kind == "bridge":
                start = stop - 2 / parameters["hz"]
            elif kind == "psfb":
                start = stop - 0.002

    def quantities(row: dict[str, float]) -> dict[str, float]:
        if kind == "mppt":
            values = {}
            for index in range(1, len(parameters["voltages"]) + 1):
                values[f"pv{index}_v"] = row[f"pv{index}_v"]
                values[f"pin{index}"] = row[f"pv{index}_v"] * row[f"pv{index}_a"]
                values[f"pout{index}"] = 80 * row[f"out{index}_a"]
            return values
        if kind == "psfb":
            resistance = parameters.get(
                "snubber_r_ohm",
                stages["isolated-psfb"]["secondary_snubber"]["resistance_ohm"],
            )
            return {
                "hv_mean_v": row["hv_v"],
                "output_power_w": row["hv_v"] ** 2 / (420**2 / 2500),
                "input_power_w": -parameters["lv"] * row["input_a"],
                "primary_square_a": row["primary_a"] ** 2,
                "secondary_square_a": row["secondary_a"] ** 2,
                "output_inductor_square_a": row["dc_a"] ** 2,
                "snubber_power_w": row["snubber_r_v"] ** 2 / resistance,
                "duty": row["duty"],
            }
        omega = math.tau * parameters["hz"]
        return {
            "grid_square_v": row["grid_v"] ** 2,
            "grid_square_a": row["grid_a"] ** 2,
            "output_power_w": row["grid_v"] * row["grid_a"],
            "input_power_w": -420 * row["input_a"],
            "current_error_square_a": (row["grid_a"] - row["reference_a"]) ** 2,
            "fundamental_sine_a": 2 * row["grid_a"] * math.sin(omega * row["time"]),
            "fundamental_cosine_a": 2 * row["grid_a"] * math.cos(omega * row["time"]),
        }

    with gzip.open(raw, "rb") as stream:
        header_bytes = stream.readline()
        raw_hasher.update(header_bytes)
        total_bytes += len(header_bytes)
        headers = header_bytes.decode("ascii").split()
        axis = "frequency" if kind == "lcl_ac" else "time"
        if headers != [axis] + config["aliases"]:
            raise AcceptanceError(
                "Actual adaptive ngspice vector header differs from the declared model"
            )
        for line in stream:
            total_bytes += len(line)
            raw_hasher.update(line)
            values = [float(value) for value in line.split()]
            if len(values) != len(headers) or not all(
                math.isfinite(value) for value in values
            ):
                raise AcceptanceError(
                    "Actual adaptive ngspice data is nonfinite or malformed"
                )
            row = dict(zip(headers, values, strict=True))
            instant = row[axis]
            if previous is not None and instant <= previous[axis]:
                raise AcceptanceError(
                    "Actual native ngspice time/frequency does not strictly increase"
                )
            samples += 1
            first = instant if first is None else first
            if replay and samples - 1 == replay["checkpoint"]["source_sample_index"]:
                coarse_state = row.copy()
            while published_checked < len(published_samples):
                preview = published_samples[published_checked]
                # The CSV is an actual point subset serialized to12 significant
                # digits. Do not interpolate a fast switching edge at its
                # rounded timestamp and mistake roundoff for fabricated data.
                tolerance = (
                    max(
                        1e-17,
                        0.6 * 10 ** (math.floor(math.log10(abs(preview[axis]))) - 11),
                    )
                    if preview[axis]
                    else 1e-17
                )
                if instant < preview[axis] - tolerance:
                    break
                if axis not in preview or not set(preview) <= set(row):
                    raise AcceptanceError(
                        "Published waveform vectors differ from actual native data"
                    )
                if instant > preview[axis] + tolerance:
                    raise AcceptanceError(
                        "Published preview timestamp has no corresponding native solver sample"
                    )
                if any(
                    not math.isclose(preview[name], value, rel_tol=3e-8, abs_tol=3e-8)
                    for name, value in ((name, row[name]) for name in preview)
                ):
                    break
                published_checked += 1
            if kind == "lcl_ac":
                ac_points.append(row)
                previous = row
                continue
            if previous is not None:
                maximum_step = max(maximum_step, instant - previous[axis])
            for high, low in expected_gates:
                if row[high] > 2.5 and row[low] > 2.5:
                    overlap = True
                if previous is not None and not replay:
                    states = {name: previous[name] > 2.5 for name in (high, low)}
                    transitions = []
                    for name in (high, low):
                        if states[name] != (row[name] > 2.5):
                            crossing = previous[axis] + (instant - previous[axis]) * (
                                2.5 - previous[name]
                            ) / (row[name] - previous[name])
                            transitions.append((crossing, name, row[name] > 2.5))
                    for crossing, name, on in sorted(transitions):
                        other = low if name == high else high
                        states[name] = on
                        if states[high] and states[low]:
                            overlap = True
                        if not on:
                            fallen[name] = crossing
                        elif (
                            other in fallen
                            and crossing - fallen[other]
                            < 2 / stages[stage_id]["switching_frequency_hz"]
                        ):
                            gate_gaps.append(crossing - fallen[other])
            for name, value in row.items():
                if name == "converter_a" and abs(value) > peaks.get(name, -1):
                    coarse_peak_time = instant
                if name.endswith("_a") or name in (
                    "modulation",
                    "duty",
                    "secondary_v",
                    "snubber_r_v",
                ):
                    peaks[name] = max(peaks.get(name, 0), abs(value))
                if name.startswith("diode") and name.endswith("_reverse_v"):
                    reverse_peaks[name] = max(reverse_peaks.get(name, 0), value)
            if kind == "psfb":
                peaks["snubber_capacitor_v"] = max(
                    peaks.get("snubber_capacitor_v", 0),
                    abs(row["secondary_v"] - row["snubber_r_v"]),
                )
            if start <= instant <= stop and kind == "psfb":
                selected_min = min(selected_min, row["hv_v"])
                selected_max = max(selected_max, row["hv_v"])
            if previous is not None:
                if kind == "psfb":
                    half_period = 0.5 / stages[stage_id]["switching_frequency_hz"]
                    position, pulse_stop = previous[axis], instant
                    resistance = parameters.get(
                        "snubber_r_ohm",
                        stages[stage_id]["secondary_snubber"]["resistance_ohm"],
                    )
                    old_power = previous["snubber_r_v"] ** 2 / resistance
                    change = row["snubber_r_v"] ** 2 / resistance - old_power
                    while position < pulse_stop - 1e-16:
                        key = math.floor((position + 1e-15) / half_period)
                        boundary = min(pulse_stop, (key + 1) * half_period)
                        lower_power = old_power + change * (
                            position - previous[axis]
                        ) / (instant - previous[axis])
                        upper_power = old_power + change * (
                            boundary - previous[axis]
                        ) / (instant - previous[axis])
                        snubber_pulse_energy[key] = (
                            snubber_pulse_energy.get(key, 0)
                            + (boundary - position) * (lower_power + upper_power) / 2
                        )
                        position = boundary
                left, right = max(previous[axis], start), min(instant, stop)
                if left < right:
                    old_quantities, new_quantities = (
                        quantities(previous),
                        quantities(row),
                    )
                    for name, old in old_quantities.items():
                        change = new_quantities[name] - old
                        lower = old + change * (left - previous[axis]) / (
                            instant - previous[axis]
                        )
                        upper = old + change * (right - previous[axis]) / (
                            instant - previous[axis]
                        )
                        integrals[name] = (
                            integrals.get(name, 0)
                            + (right - left) * (lower + upper) / 2
                        )
                    covered += right - left
            previous = row
    identity = case["private_adaptive_trace"]
    if (
        raw_hasher.hexdigest() != identity["uncompressed_sha256"]
        or total_bytes != identity["uncompressed_bytes"]
    ):
        raise AcceptanceError(
            "Complete adaptive ngspice bytes differ from the recorded native raw hash"
        )
    if samples != config["actual_samples"] or previous is None or samples < 100:
        raise AcceptanceError("Actual native trace is incomplete")
    if kind != "lcl_ac" and maximum_step > config["maximum_step_s"] * 1.00001:
        raise AcceptanceError(
            "Actual adaptive native samples exceed the declared solver time resolution"
        )
    if published_checked != len(published_samples):
        raise AcceptanceError(
            "Published waveform extends beyond the actual native trace"
        )
    if abs(previous[axis] - stop) > max(1e-9, config["maximum_step_s"] or 1e-6):
        raise AcceptanceError("Actual native solver did not reach its declared end")
    if abs(previous[axis] - requested_stop) > max(
        1e-9, config["maximum_step_s"] or 1e-6
    ):
        raise AcceptanceError(
            "Actual native solver end differs from its requested analysis limit"
        )
    if published_samples and not math.isclose(
        published_samples[-1][axis], previous[axis], rel_tol=1e-11, abs_tol=1e-14
    ):
        raise AcceptanceError("Published preview omits the actual final native sample")
    result: dict[str, Any] = {
        "actual_adaptive_samples": samples,
        "raw_sha256_verified": True,
        "raw_uncompressed_bytes": total_bytes,
        "first_axis": first,
        "last_axis": previous[axis],
        "maximum_observed_step_s": maximum_step,
        "actual_preview_samples_verified": published_checked,
    }
    if kind == "lcl_ac":
        lcl = stages["grid-inverter"]["lcl"]
        resonance = (
            math.sqrt(
                (lcl["converter_inductance_h"] + lcl["grid_inductance_h"])
                / (
                    lcl["converter_inductance_h"]
                    * lcl["grid_inductance_h"]
                    * lcl["shunt_capacitance_f"]
                )
            )
            / math.tau
        )
        magnitude = lambda row: math.hypot(row["current_real"], row["current_imag"])
        local = max(
            (
                row
                for row in ac_points
                if 0.7 * resonance <= row["frequency"] <= 1.2 * resonance
            ),
            key=magnitude,
        )
        low = min(ac_points, key=lambda row: abs(row["frequency"] - 1000))
        high = min(ac_points, key=lambda row: abs(row["frequency"] - 40000))
        attenuation = 20 * math.log10(magnitude(high) / magnitude(low))
        if not (
            0.7 * resonance < local["frequency"] < 1.1 * resonance and attenuation < -35
        ):
            raise AcceptanceError(
                "Actual passive LCL AC response violates the declared attenuation/resonance model bounds"
            )
        result.update(
            damped_local_peak_hz=local["frequency"],
            switching_to_1khz_attenuation_db=attenuation,
        )
        return result
    if covered < 0.999 * (stop - max(start, first)):
        raise AcceptanceError(
            "Actual ngspice measurement window lacks complete time coverage"
        )
    measured = {name: value / covered for name, value in integrals.items()}
    if overlap:
        raise AcceptanceError("Actual adaptive gate threshold crossings overlap")
    disabled = parameters.get("inhibit") or parameters.get("enabled") is False
    minimum_deadtime = min(gate_gaps) if gate_gaps else None
    if replay:
        fine = inspect_fine_replay(
            case,
            spec,
            coarse_state,
            coarse_peak_time,
            published.with_name("edge-waveform.tsv.gz") if published else None,
        )
        minimum_deadtime = fine["minimum_deadtime_s"]
        peaks["converter_a"] = max(peaks["converter_a"], fine["converter_peak_a"])
        result["fine_gate_replay"] = fine
    if not disabled and (
        minimum_deadtime is None
        or minimum_deadtime <= 0.8 * stages[stage_id]["deadtime_s"]
    ):
        raise AcceptanceError(
            "Actual adaptive gate edges do not preserve80% of specified command deadtime"
        )
    reported = case["metrics"]

    def compare(value: float, expected: float, label: str, tolerance: float = 1e-6):
        if not math.isclose(value, expected, rel_tol=tolerance, abs_tol=tolerance):
            raise AcceptanceError(
                f"Independent adaptive waveform measurement differs: {label}; measured={value!r}, recorded={expected!r}, tolerance={tolerance}"
            )

    if kind == "mppt":
        channels = []
        for index, (voltage, irradiation) in enumerate(
            zip(parameters["voltages"], parameters["irradiance"], strict=True), 1
        ):
            pin, pout = measured[f"pin{index}"], measured[f"pout{index}"]
            target = voltage * 18 * irradiation
            channel = reported["channels"][index - 1]
            compare(pin, channel["input_power_w"], "MPPT input power")
            compare(pout, channel["output_power_w"], "MPPT output power")
            peak = peaks[f"l{index}_a"]
            if not disabled and not (
                0.94 < pin / target < 1.015
                and 0.75 * pin < pout < 1.015 * pin
                and peak < 25
            ):
                raise AcceptanceError(
                    "Measured boost power/current violates the explicit model bounds"
                )
            channels.append(
                {
                    "input_power_w": pin,
                    "output_power_w": pout,
                    "conditional_capture_fraction": pin / target,
                    "inductor_peak_a": peak,
                }
            )
        if (
            disabled
            and abs(sum(channel["output_power_w"] for channel in channels)) >= 0.5
        ):
            raise AcceptanceError("Injected disabled boost still transfers model power")
        result["channels"] = channels
    elif kind == "psfb":
        for name in ("hv_mean_v", "input_power_w", "output_power_w"):
            compare(measured[name], reported[name], "PSFB " + name)
        compare(
            math.sqrt(measured["primary_square_a"]),
            reported["primary_rms_a"],
            "PSFB primary RMS",
        )
        compare(
            measured["snubber_power_w"],
            reported["snubber"]["average_resistor_power_w"],
            "Actual snubber loss",
        )
        half_period = 0.5 / stages[stage_id]["switching_frequency_hz"]
        pulse_energy = max(
            value
            for key, value in snubber_pulse_energy.items()
            if key * half_period >= first and (key + 1) * half_period <= stop
        )
        compare(
            pulse_energy,
            reported["snubber"]["maximum_energy_per_polarity_reversal_j"],
            "Actual snubber half-cycle pulse energy",
            1e-10,
        )
        resistor_peak = peaks["snubber_r_v"] ** 2 / parameters.get(
            "snubber_r_ohm", stages[stage_id]["secondary_snubber"]["resistance_ohm"]
        )
        compare(
            resistor_peak,
            reported["snubber"]["peak_resistor_power_w"],
            "Actual snubber peak power",
        )
        maximum_reverse = max(reverse_peaks.values())
        observed_loss = (
            4
            * stages[stage_id]["switching_frequency_hz"]
            * parameters["leakage_h"]
            * peaks["primary_a"]
            / (
                parameters["lv"]
                - stages[stage_id]["primary_bridge_copper_drop_reserve_v"]
            )
        )
        compare(
            maximum_reverse,
            max(reported["rectifier_reverse_peak_v"].values()),
            "PSFB rectifier reverse peak",
        )
        if case["expected_outcome"] == "pass":
            if (
                observed_loss
                > stages[stage_id]["commutation_duty_loss_budget_fraction"]
            ):
                raise AcceptanceError(
                    "Observed same-case primary-current/LV leakage screen exceeds the commutation duty budget"
                )
            if not (
                abs(measured["hv_mean_v"] - 420) < 5
                and 2300 < measured["output_power_w"] < 2600
                and selected_max - selected_min < 5
            ):
                raise AcceptanceError(
                    "Actual isolated stage does not regulate or transfer its modeled load"
                )
            if (
                maximum_reverse
                > stages[stage_id]["rectifier_reverse_transient_target_v"]
            ):
                raise AcceptanceError(
                    "Actual candidate rectifier exceeds its modeled transient target"
                )
            if (
                math.sqrt(measured["primary_square_a"])
                > stages[stage_id]["primary_winding_rms_current_target_a"]
                or math.sqrt(measured["secondary_square_a"])
                > stages[stage_id]["secondary_winding_rms_current_target_a"]
                or math.sqrt(measured["output_inductor_square_a"])
                > stages[stage_id]["output_inductor_rms_current_target_a"]
                or peaks["dc_a"]
                > stages[stage_id]["output_inductor_saturation_current_target_a"]
            ):
                raise AcceptanceError(
                    "Actual selected-stage winding/choke RMS or peak exceeds its declared custom-component target"
                )
            if (
                peaks["snubber_capacitor_v"]
                > stages[stage_id]["secondary_snubber"][
                    "capacitor_voltage_rating_target_min_v"
                ]
            ):
                raise AcceptanceError(
                    "Actual snubber capacitor stress exceeds its unselected assembly voltage target"
                )
        elif (
            case["expected_outcome"] == "fault_detected"
            and abs(measured["hv_mean_v"] - 420) < 5
        ):
            raise AcceptanceError(
                "Injected leakage fault was falsely accepted as a regulated design"
            )
        result.update(
            measured=measured,
            primary_rms_a=math.sqrt(measured["primary_square_a"]),
            primary_peak_a=peaks["primary_a"],
            observed_same_case_commutation_duty_screen=observed_loss,
            secondary_rms_a=math.sqrt(measured["secondary_square_a"]),
            snubber_capacitor_peak_v=peaks["snubber_capacitor_v"],
            snubber_maximum_half_cycle_energy_j=pulse_energy,
            snubber_peak_and_pulse_window_s=[first, previous[axis]],
            snubber_resistor_peak_power_w=resistor_peak,
            rectifier_reverse_peak_v=maximum_reverse,
            legacy_characterization=parameters.get("legacy_rectifier_model", False),
            modeled_rectifier_rating_v=1200
            if parameters.get("legacy_rectifier_model")
            else stages[stage_id]["rectifier_reverse_voltage_rating_v"],
            modeled_rectifier_voltage_target_met=maximum_reverse
            <= (
                1000
                if parameters.get("legacy_rectifier_model")
                else stages[stage_id]["rectifier_reverse_transient_target_v"]
            ),
        )
    elif kind == "bridge":
        vrms, irms = (
            math.sqrt(measured["grid_square_v"]),
            math.sqrt(measured["grid_square_a"]),
        )
        power = measured["output_power_w"]
        tracking = math.sqrt(measured["current_error_square_a"])
        pf = power / (vrms * irms) if irms > 1e-9 else 0
        fundamental = math.hypot(
            measured["fundamental_sine_a"], measured["fundamental_cosine_a"]
        ) / math.sqrt(2)
        phase = math.degrees(
            math.atan2(measured["fundamental_cosine_a"], measured["fundamental_sine_a"])
        )
        residual = (
            math.sqrt(max(0, irms**2 - fundamental**2)) / fundamental
            if fundamental > 1e-6
            else None
        )
        for name, value in (
            ("grid_rms_v", vrms),
            ("grid_rms_a", irms),
            ("output_power_w", power),
            ("input_power_w", measured["input_power_w"]),
            ("power_factor", pf),
            ("current_tracking_error_rms_a", tracking),
            ("fundamental_rms_a", fundamental),
            ("current_phase_degrees", phase),
        ):
            compare(value, reported[name], "Hbridge " + name)
        compare(
            peaks["converter_a"],
            reported["converter_peak_a"],
            "Hbridge actual coarse/fine converter peak",
        )
        if not disabled:
            compare(
                minimum_deadtime,
                reported["minimum_gate_deadtime_s"],
                "Hbridge fine gate timing",
                1e-12,
            )
        target = min(parameters["power"], parameters["grid"] * 11.36, 2500)
        if disabled:
            if not (irms < 0.35 and abs(power) < 5):
                raise AcceptanceError(
                    "Actual externally inhibited bridge retains active injection"
                )
        elif not (
            abs(power - target) < 0.05 * target
            and tracking < 0.6
            and pf > 0.995
            and residual is not None
            and residual < 0.06
            and peaks["converter_a"] < 25
        ):
            raise AcceptanceError(
                "Actual Hbridge trace violates its declared current/power model bounds"
            )
        if not disabled:
            compare(
                residual,
                reported["residual_distortion_ratio"],
                "Hbridge functional wideband residual",
            )
        result.update(
            grid_rms_v=vrms,
            grid_rms_a=irms,
            output_power_w=power,
            input_power_w=measured["input_power_w"],
            power_factor=pf,
            current_tracking_error_rms_a=tracking,
            fundamental_rms_a=fundamental,
            current_phase_degrees=phase,
            wideband_residual_ratio=residual,
            converter_peak_a=peaks["converter_a"],
        )
    result.update(
        minimum_gate_deadtime_s=minimum_deadtime,
        gate_overlap=False,
        measurement_window_s=[start, stop],
    )
    return result


def inspect_simulation(project: Path) -> dict[str, Any] | None:
    path = project / "simulation/evidence.json"
    if not path.is_file():
        return None
    report = json.loads(path.read_text())
    forbid_unearned_approval(report)
    if (
        report["source"]["spec_sha256"]
        != digest(project / "specification.json")["sha256"]
        or report["source"]["pipeline_sha256"]
        != digest(ROOT / "scripts/lab/neo-reference-simulate.py")["sha256"]
    ):
        raise AcceptanceError(
            "Actual ngspice evidence belongs to a different source/specification"
        )
    if digest(Path(report["tool"]["path"]))["sha256"] != report["tool"]["sha256"]:
        raise AcceptanceError("Actual ngspice executable bytes changed")
    if not (
        report["scope"]["stage_isolated"] is True
        and report["scope"]["integrated_inverter_validated"] is False
    ):
        raise AcceptanceError(
            "Stage-isolated simulations were promoted to a complete inverter claim"
        )
    for item in report["files"]:
        verify_file(path.parent, item)
    if (
        report["status"] != "passed"
        or len(report["cases"]) != report["summary"]["required_cases"]
    ):
        raise AcceptanceError(
            "The complete declared native simulation suite did not pass"
        )
    required = {
        *(f"mppt-{voltage}v" for voltage in (16, 20, 30, 40, 55)),
        "mppt-four-mismatched",
        "mppt-16v-cold-inhibit",
        "mppt-disabled-gate-fault",
        *(
            f"psfb-snubber-{label}"
            for label in ("baseline", "470p", "1n", "2p2n", "330r-1n")
        ),
        "psfb-lv-77p4v",
        "psfb-lv-80v",
        "psfb-lv-82p6v",
        "psfb-load-step",
        "psfb-hot-ron-corner",
        "psfb-leakage-fault",
        *(
            f"psfb-tolerance-{resistance}-{capacitance}"
            for resistance in ("rlo", "rhi")
            for capacitance in ("clo", "chi")
        ),
        "psfb-high-lv-hot-low-load-step",
        "psfb-rectifier-c-sensitivity-low",
        "psfb-rectifier-c-sensitivity-high",
        *(
            f"bridge-{voltage}v-{frequency}hz"
            for voltage in (220, 230, 240)
            for frequency in (50, 60)
        ),
        "bridge-hot-ron-corner",
        "bridge-16v-derated",
        "bridge-power-step",
        "bridge-external-inhibit",
        "bridge-220v-50hz-convergence-50ns",
        "lcl-passive-ac",
    }
    actual_ids = [case["id"] for case in report["cases"]]
    if set(actual_ids) != required or len(actual_ids) != len(required):
        raise AcceptanceError(
            "Native simulation evidence omits or duplicates a required independent corner/fault scenario"
        )
    spec = json.loads((project / "specification.json").read_text())
    results = []
    for case in report["cases"]:
        if case["status"] != "passed" or not all(
            item["passed"] for item in case["checks"]
        ):
            raise AcceptanceError(
                "An actual ngspice scenario failed its stated model boundary"
            )
        if case["stage"] == "bridge" and not case.get("edge_replay"):
            raise AcceptanceError(
                "Bridge timing evidence lacks a fresh fine-resolution native checkpoint replay"
            )
        private = case["private_adaptive_trace"]
        raw = Path(private["path"])
        raw = raw if raw.is_absolute() else ROOT / raw
        verify_file(raw.parent, {**private, "path": raw.name})
        log = (path.parent / case["files"]["log"]).read_text()
        if "ngspice" not in log.lower() or any(
            token in log.lower()
            for token in ("simulation aborted", "timestep too small", "fatal error")
        ):
            raise AcceptanceError(
                "Actual native ngspice execution log is missing or failed"
            )
        try:
            measured_case = inspect_spice_trace(
                raw, case, spec, path.parent / case["files"]["waveform"]
            )
        except AcceptanceError as error:
            raise AcceptanceError(case["id"] + ": " + str(error)) from error
        results.append(
            {
                "id": case["id"],
                "stage": case["stage"],
                "expected_outcome": case["expected_outcome"],
                **measured_case,
            }
        )
    recorded = {case["id"]: case for case in report["cases"]}
    measured = {case["id"]: case for case in results}
    coarse_id, baseline_id = "bridge-220v-50hz", "bridge-220v-50hz-convergence-50ns"
    coarse, baseline = measured[coarse_id], measured[baseline_id]
    if (
        recorded[coarse_id]["measurement"]["maximum_step_s"] != 250e-9
        or recorded[baseline_id]["measurement"]["maximum_step_s"] != 50e-9
    ):
        raise AcceptanceError(
            "Time-resolution qualification lacks its actual250ns/50ns full-cycle pair"
        )
    coarse_deck = (
        (path.parent / recorded[coarse_id]["files"]["deck"])
        .read_text()
        .split(".control", 1)[0]
    )
    fine_deck = (
        (path.parent / recorded[baseline_id]["files"]["deck"])
        .read_text()
        .split(".control", 1)[0]
    )
    if coarse_deck != fine_deck:
        raise AcceptanceError(
            "Resolution reference changed the actual device/boundary/stimulus model"
        )
    convergence = []
    for metric, limit, relative in (
        ("output_power_w", 0.01, True),
        ("input_power_w", 0.01, True),
        ("grid_rms_a", 0.01, True),
        ("power_factor", 0.001, False),
        ("current_phase_degrees", 1, False),
        ("wideband_residual_ratio", 0.01, False),
        ("converter_peak_a", 1, False),
    ):
        error = abs(coarse[metric] - baseline[metric])
        if relative:
            error /= max(abs(baseline[metric]), 1e-12)
        if error > limit:
            raise AcceptanceError(
                "Native resolution comparison exceeds the declared functional error bound: "
                + metric
            )
        convergence.append(
            {
                "metric": metric,
                "coarse250ns": coarse[metric],
                "baseline50ns": baseline[metric],
                "error": error,
                "limit": limit,
                "error_kind": "relative" if relative else "absolute",
            }
        )
    convergence_path = path.parent / "resolution-convergence.json"
    if not convergence_path.is_file():
        raise AcceptanceError(
            "Fresh native resolution-reference evidence file is absent"
        )
    convergence_record = json.loads(convergence_path.read_text())
    forbid_unearned_approval(convergence_record)
    if (
        convergence_record["source"] != report["source"]
        or convergence_record["tool_sha256"] != report["tool"]["sha256"]
        or convergence_record["electrical_deck_sha256"]
        != hashlib.sha256(coarse_deck.encode()).hexdigest()
    ):
        raise AcceptanceError(
            "Resolution comparison changed its exact source/tool/electrical-deck identity"
        )
    for label, identifier in (("coarse", coarse_id), ("reference", baseline_id)):
        if (
            convergence_record[label]["case_id"] != identifier
            or convergence_record[label]["raw"]
            != recorded[identifier]["private_adaptive_trace"]
        ):
            raise AcceptanceError(
                "Resolution comparison changed its fresh actual raw trace identity"
            )
    for item in convergence_record["comparisons"]:
        metric = (
            "wideband_residual_ratio"
            if item["metric"] == "residual_distortion_ratio"
            else item["metric"]
        )
        expected = next(value for value in convergence if value["metric"] == metric)
        if (
            item["bound"] != expected["limit"]
            or item["error_kind"] != expected["error_kind"]
            or not all(
                math.isclose(item[key], expected[target], rel_tol=1e-8, abs_tol=1e-9)
                for key, target in (
                    ("coarse", "coarse250ns"),
                    ("reference", "baseline50ns"),
                    ("error", "error"),
                )
            )
        ):
            raise AcceptanceError(
                "Resolution comparison summary differs from independently measured native traces"
            )
    return {
        "cases": results,
        "source_and_full_adaptive_hashes_verified": True,
        "resolution_convergence": {
            "measurements": convergence,
            "evidence": {
                "path": convergence_path.relative_to(ROOT).as_posix(),
                **digest(convergence_path),
            },
            "scope": "Functional full-cycle250ns/50ns agreement on the same actual model; not tight/standardizedTHD convergence or physical switching qualification",
        },
        "evidence": path.relative_to(ROOT).as_posix(),
        "scope": "Actual ngspice stage-isolated switching/linear models, explicit known-phase and analog-controller assumptions; not integrated firmware, real parasitic or physical/grid qualification",
    }


GATE_LABELS = {
    "N0": "Requirements and independent architecture",
    "N1": "Independent calculations and selected components",
    "N2": "Native full-inverter schematic and electrical semantics",
    "N3": "Executed simulation with declared model scope",
    "N4": "Target firmware and actual peripheral control",
    "N5": "Native complete PCB routing and source-bound 3D",
    "N6": "Independent digital reference package",
    "N7": "Physical, safety and grid qualification",
}


def evaluate(
    project: Path, *, rerun_native: bool = False, work: Path | None = None
) -> dict[str, Any]:
    spec_path = project / "specification.json"
    result: dict[str, Any] = {
        "schema_version": 1,
        "kind": "independent_inverter_acceptance",
        "status": "partial",
        "scope": "Independent reference design; no commercial internal-design or physical qualification claim",
        "oracle": {
            "path": Path(__file__).relative_to(ROOT).as_posix(),
            **digest(Path(__file__)),
            "producer_imports": False,
            "actual_native_rerun_requested": rerun_native,
        },
        "input_bindings": [
            {
                "path": Path(__file__).relative_to(ROOT).as_posix(),
                **digest(Path(__file__)),
            }
        ],
        "checks": [],
        "gates": [
            {
                "id": key,
                "label": label,
                "status": "pending",
                "detail": "Required final evidence has not yet been independently evaluated",
                "evidence": [],
            }
            for key, label in GATE_LABELS.items()
        ],
        "qualifications": {
            "exact_growatt_implementation": False,
            "digital_reference_complete": False,
            "production_inverter_complete": False,
            "engineering_approved": False,
            "manufacturing_ready": False,
            "physical_validation": "not_performed",
            "grid_connection_qualified": False,
            "source_wifi_implemented": False,
        },
        "capability_completion": [
            {
                "id": "wifi",
                "status": "not_implemented",
                "detail": "Independent UART control/peer links do not implement or inherit the source product's WiFi capability",
            },
            {
                "id": "full_source_grid_window",
                "status": "partial",
                "detail": "Candidate180–260Vac; source260–275Vac remains unmet",
            },
            {
                "id": "nonunity_power_factor",
                "status": "partial",
                "detail": "Analytical/software lead-lag cases are distinct from switched nonunity-PF and physical grid qualification",
            },
            {
                "id": "physical_enclosure_and_ip67",
                "status": "pending",
                "detail": "Native board/package inspection does not qualify a finished enclosure, thermal design, insulation or IP67",
            },
        ],
    }
    if not spec_path.is_file():
        result["checks"].append(
            {
                "id": "specification",
                "scope": "N0",
                "status": "pending",
                "detail": "No final independent specification exists",
                "evidence": [],
            }
        )
        return result
    relative = (
        spec_path.relative_to(ROOT).as_posix()
        if spec_path.is_relative_to(ROOT)
        else "specification.json"
    )
    result["input_bindings"].append({"path": relative, **digest(spec_path)})
    gates = {gate["id"]: gate for gate in result["gates"]}

    def binding(path: Path) -> str:
        name = (
            path.relative_to(ROOT).as_posix()
            if path.is_relative_to(ROOT)
            else str(path)
        )
        if not any(item["path"] == name for item in result["input_bindings"]):
            result["input_bindings"].append({"path": name, **digest(path)})
        return name

    def check(
        identifier: str, phase: str, path: Path, inspector, detail: str
    ) -> dict[str, Any] | None:
        evidence = [binding(path)] if path.is_file() else []
        try:
            measured = inspector()
            if measured is None:
                result["checks"].append(
                    {
                        "id": identifier,
                        "scope": phase,
                        "status": "pending",
                        "detail": "No executed source-bound evidence is present",
                        "evidence": evidence,
                    }
                )
                return None
            result["checks"].append(
                {
                    "id": identifier,
                    "scope": phase,
                    "status": "passed",
                    "detail": detail,
                    "measured": measured,
                    "evidence": evidence,
                }
            )
            gates[phase]["evidence"].extend(evidence)
            return measured
        except (
            AcceptanceError,
            KeyError,
            TypeError,
            ValueError,
            OSError,
            ET.ParseError,
            struct.error,
        ) as error:
            result["status"] = "failed"
            result["checks"].append(
                {
                    "id": identifier,
                    "scope": phase,
                    "status": "failed",
                    "detail": str(error),
                    "evidence": evidence,
                }
            )
            gates[phase].update(status="failed", detail=str(error))
            gates[phase]["evidence"].extend(evidence)
            return None

    spec: dict[str, Any] | None = None
    try:
        spec = json.loads(spec_path.read_text())
        values = evaluate_specification(spec)
        result["checks"].append(
            {
                "id": "independent-analytical-bounds",
                "scope": "N1",
                "status": "passed",
                "detail": "Recomputed source input/current/voltage/ripple/flux/filter bounds without producer imports",
                "measured": values,
                "evidence": [relative],
            }
        )
        gates["N0"].update(
            status="passed",
            detail="Independent architecture and declared operating assumptions parsed; physical/manufacturing claims remain false",
            evidence=[relative],
        )
        gates["N1"].update(
            status="partial",
            detail="Analytical bounds verified; custom magnetics, finished-part ratings/thermal and full source envelope still require evidence",
            evidence=[relative],
        )
    except (AcceptanceError, KeyError, TypeError, json.JSONDecodeError) as error:
        result["status"] = "failed"
        result["checks"].append(
            {
                "id": "independent-analytical-bounds",
                "scope": "N1",
                "status": "failed",
                "detail": str(error),
                "evidence": [relative],
            }
        )
        gates["N1"].update(status="failed", detail=str(error), evidence=[relative])
    for name in (
        "component-evidence.json",
        "requirements.json",
        "procurement/index.json",
        "procurement/bom.json",
    ):
        path = project / name
        if path.is_file():
            binding(path)
    if spec is not None:
        cad = check(
            "native-cad-and-fixed-pin-topology",
            "N2",
            project / "cad/manifest.json",
            lambda: inspect_cad(project, spec, rerun=rerun_native, work=work),
            "Read actual native netlists, PCB pad sets, fixed semiconductor/isolation maps, MCU roles and ERC/DRC; optional fresh native commands are retained",
        )
        if cad:
            gates["N2"].update(
                status="partial",
                detail="Native schematic and reviewed pin topology verified; unfinished power-stage protection, sensing, custom assemblies and independent isolation design remain open",
            )
            gates["N5"].update(
                status="partial",
                detail=f"Native reports retain {sum(board['counts']['unconnected_items'] for board in cad['boards'])} unconnected items and {sum(board['counts']['erc_warnings'] + board['counts']['drc_warnings'] for board in cad['boards'])} warnings; custom assemblies, high-current/thermal/insulation and manufacturing qualification remain open",
                evidence=gates["N5"]["evidence"] + gates["N2"]["evidence"],
            )

    simulation = check(
        "actual-ngspice-adaptive-waveforms",
        "N3",
        project / "simulation/evidence.json",
        lambda: inspect_simulation(project),
        "Recomputed actual private adaptive ngspice traces: byte hashes, weighted power/RMS, ordered deadtime crossings, reverse peaks and snubber losses",
    )
    if simulation and gates["N3"]["status"] != "failed":
        gates["N3"].update(
            status="partial",
            detail="Declared stage-isolated native scenarios pass their model-specific limits; full cascade startup, coupled digital regulation, device parasitics, thermal and physical protection are not thereby validated",
        )
    control = check(
        "actual-c-pv-control-sil",
        "N4",
        project / "control-sil/report.json",
        lambda: inspect_control_sil(project),
        "Recovered nonlinear PV parameters and analytic MPP independently from actual C-control trace samples",
    )
    grid = check(
        "actual-c-grid-control-sil",
        "N4",
        project / "grid-sil/report.json",
        lambda: inspect_grid_sil(project),
        "Recomputed dense-trace power, RMS, fundamental phase, harmonics and capacitor charge from actual compiled C grid-control scenarios",
    )
    lv = check(
        "actual-c-lv-multistage-sil",
        "N4",
        project / "lv-sil/report.json",
        lambda: inspect_lv_sil(project),
        "Recomputed actual C PV/current and LV-bus/PSFB-loop voltage, current, power, request limits and fault traces against independent physical supply bounds",
    )
    firmware = check(
        "actual-arm-target-and-host-tests",
        "N4",
        project / "firmware/build/firmware-build.json",
        lambda: inspect_firmware(project, rerun=rerun_native, work=work),
        "Verified real ARM ELF/BIN memory, vector and byte correspondence, source/tool hashes and safe actual host/register tests",
    )
    if (control or grid or lv or firmware) and gates["N4"]["status"] != "failed":
        gates["N4"].update(
            status="partial",
            detail="Actual C algorithms, modeled plants and real default-off ARM images are digital evidence; calibrated ISR/ADC/transport integration, flashing, HIL and real protection remain unverified",
        )
    if grid:
        reactive = [
            case for case in grid["cases"] if case.get("requested_reactive_var")
        ]
        next(
            item
            for item in result["capability_completion"]
            if item["id"] == "nonunity_power_factor"
        ).update(
            verified_software_cases=len(reactive),
            verified_native_switched_cases=0,
            observed_modeled_power_factor_range=[
                min(case["spectral"]["power_factor"] for case in reactive),
                max(case["spectral"]["power_factor"] for case in reactive),
            ],
        )
    mechanics = check(
        "actual-native-assembly-geometry",
        "N5",
        project / "mechanics/index.json",
        lambda: inspect_mechanics(project),
        "Checked actual GLB triangle geometry, package source identities, PCB component anchors, mounting bores and measured bounds",
    )
    if mechanics and gates["N5"]["status"] != "failed":
        gates["N5"].update(
            status="partial",
            detail="Actual native routing reports and source-bound geometry are inspected separately; stock-model courtyard findings, finished custom power assemblies and full-inverter mechanical/thermal/insulation review remain open",
        )
    gates["N6"].update(
        status="partial",
        detail="Source-bound partial digital evidence is evaluated here; packaging and a review receipt do not qualify unfinished inverter engineering",
    )
    gates["N7"].update(
        status="pending",
        detail="No powered prototype, safety/isolation/thermal qualification, calibrated HIL, anti-islanding or grid certification was performed",
    )
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", type=Path, default=PROJECT)
    parser.add_argument("--output", type=Path)
    parser.add_argument(
        "--work",
        type=Path,
        help="Isolated directory for retained independent actual tool logs",
    )
    parser.add_argument(
        "--rerun-native",
        action="store_true",
        help="Rerun actual KiCad netlist/ERC/DRC and safe firmware host/readelf commands",
    )
    parser.add_argument(
        "--strict",
        action="store_true",
        help="Return 2 while any required digital implementation gate remains partial/pending",
    )
    args = parser.parse_args()
    project = args.project.resolve()
    output = args.output or project / "acceptance.json"
    if args.rerun_native and args.work is None:
        parser.error(
            "--rerun-native requires --work for isolated actual command evidence"
        )
    result = evaluate(
        project,
        rerun_native=args.rerun_native,
        work=args.work.resolve() if args.work else None,
    )
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(result, indent=2, allow_nan=False) + "\n")
    print(f"Independent inverter acceptance: {result['status']} — {output}")
    if result["status"] == "failed":
        return 1
    return (
        2
        if args.strict and not result["qualifications"]["digital_reference_complete"]
        else 0
    )


if __name__ == "__main__":
    raise SystemExit(main())
