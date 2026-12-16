#!/usr/bin/env python3
"""Run real, stage-isolated ngspice switching tests for the independent NEO candidate.

Only standard-library Python and an installed ngspice executable are required.
These ideal-switch models are not manufacturer circuits or hardware qualification.
"""

from __future__ import annotations

import argparse
import csv
import gzip
import hashlib
import html
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
from array import array
from bisect import bisect_left, bisect_right
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SPEC = ROOT / "engineering/projects/neo-reference/specification.json"
OUTPUT = ROOT / "engineering/projects/neo-reference/simulation"
VERSION = 1


def sha(data):
    return hashlib.sha256(data).hexdigest()


def sha_file(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        while chunk := stream.read(1024 * 1024):
            digest.update(chunk)
    return digest.hexdigest()


def write_json(path, value):
    path.write_text(json.dumps(value, indent=2, allow_nan=False) + "\n")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def stage(spec, name):
    return next(item for item in spec["stages"] if item["id"] == name)


def scenarios(spec):
    cases = []
    psfb = stage(spec, "isolated-psfb")
    leakage = psfb["primary_referred_leakage_model_h"]
    selected_r = psfb["secondary_snubber"]["resistance_ohm"]
    selected_c = psfb["secondary_snubber"]["capacitance_f"]
    for voltage in [16, 20, 30, 40, 55]:
        cases.append(
            {
                "id": f"mppt-{voltage}v",
                "stage": "mppt",
                "voltages": [voltage],
                "irradiance": [1],
                "enabled": True,
                "outcome": "pass",
            }
        )
    cases += [
        {
            "id": "mppt-four-mismatched",
            "stage": "mppt",
            "voltages": [16, 20, 40, 55],
            "irradiance": [1, 0.75, 0.5, 0.9],
            "enabled": True,
            "outcome": "pass",
        },
        {
            "id": "mppt-16v-cold-inhibit",
            "stage": "mppt",
            "voltages": [16],
            "irradiance": [1],
            "enabled": False,
            "outcome": "inhibited",
        },
        {
            "id": "mppt-disabled-gate-fault",
            "stage": "mppt",
            "voltages": [30],
            "irradiance": [1],
            "enabled": False,
            "outcome": "fault_detected",
        },
    ]
    for resistance, capacitance, label in [
        (150, 220e-12, "baseline"),
        (220, 470e-12, "470p"),
        (220, 1e-9, "1n"),
        (220, 2.2e-9, "2p2n"),
        (330, 1e-9, "330r-1n"),
    ]:
        cases.append(
            {
                "id": "psfb-snubber-" + label,
                "stage": "psfb",
                "lv": 77.4,
                "leakage_h": leakage,
                "on_resistance_ohm": 0.0034,
                "load_step": False,
                "duration_s": 0.1,
                "snubber_r_ohm": resistance,
                "snubber_c_f": capacitance,
                "legacy_rectifier_model": True,
                "outcome": "characterize",
            }
        )
    for lv in [77.4, 80, 82.6]:
        cases.append(
            {
                "id": "psfb-lv-" + str(lv).replace(".", "p") + "v",
                "stage": "psfb",
                "lv": lv,
                "leakage_h": leakage,
                "on_resistance_ohm": 0.0034,
                "load_step": False,
                "outcome": "pass",
            }
        )
    cases += [
        {
            "id": "psfb-load-step",
            "stage": "psfb",
            "lv": 80,
            "leakage_h": leakage,
            "on_resistance_ohm": 0.0034,
            "load_step": True,
            "outcome": "pass",
        },
        {
            "id": "psfb-hot-ron-corner",
            "stage": "psfb",
            "lv": 77.4,
            "leakage_h": leakage,
            "on_resistance_ohm": 0.007,
            "load_step": False,
            "outcome": "pass",
        },
        {
            "id": "psfb-leakage-fault",
            "stage": "psfb",
            "lv": 77.4,
            "leakage_h": 5e-6,
            "on_resistance_ohm": 0.0034,
            "load_step": False,
            "outcome": "fault_detected",
        },
    ]
    for r_label, r_scale in [("rlo", 0.95), ("rhi", 1.05)]:
        for c_label, c_scale in [("clo", 0.8), ("chi", 1.2)]:
            cases.append(
                {
                    "id": f"psfb-tolerance-{r_label}-{c_label}",
                    "stage": "psfb",
                    "lv": 82.6,
                    "leakage_h": leakage,
                    "on_resistance_ohm": 0.007,
                    "diode_forward_v": 2.8,
                    "load_step": False,
                    "snubber_r_ohm": selected_r * r_scale,
                    "snubber_c_f": selected_c * c_scale,
                    "outcome": "pass",
                }
            )
    cases.append(
        {
            "id": "psfb-high-lv-hot-low-load-step",
            "stage": "psfb",
            "lv": 82.6,
            "leakage_h": leakage,
            "on_resistance_ohm": 0.007,
            "diode_forward_v": 2.8,
            "load_step": True,
            "snubber_r_ohm": selected_r * 0.95,
            "snubber_c_f": selected_c * 0.8,
            "outcome": "pass",
        }
    )
    for label, multiplier in [("low", 0.5), ("high", 2)]:
        cases.append(
            {
                "id": "psfb-rectifier-c-sensitivity-" + label,
                "stage": "psfb",
                "lv": 82.6,
                "leakage_h": leakage,
                "on_resistance_ohm": 0.007,
                "diode_forward_v": 2.8,
                "rectifier_capacitance_multiplier": multiplier,
                "load_step": False,
                "snubber_r_ohm": selected_r * 0.95,
                "snubber_c_f": selected_c * 0.8,
                "outcome": "pass",
            }
        )
    for grid in [220, 230, 240]:
        for hz in [50, 60]:
            cases.append(
                {
                    "id": f"bridge-{grid}v-{hz}hz",
                    "stage": "bridge",
                    "grid": grid,
                    "hz": hz,
                    "power": 2500,
                    "load_step": False,
                    "inhibit": False,
                    "outcome": "pass",
                }
            )
    cases.append(
        {
            "id": "bridge-220v-50hz-convergence-50ns",
            "stage": "bridge",
            "grid": 220,
            "hz": 50,
            "power": 2500,
            "load_step": False,
            "inhibit": False,
            "maximum_step_s": 50e-9,
            "outcome": "pass",
        }
    )
    cases += [
        {
            "id": "bridge-hot-ron-corner",
            "stage": "bridge",
            "grid": 230,
            "hz": 50,
            "power": 2500,
            "on_resistance_ohm": 0.100,
            "load_step": False,
            "inhibit": False,
            "outcome": "pass",
        },
        {
            "id": "bridge-16v-derated",
            "stage": "bridge",
            "grid": 230,
            "hz": 50,
            "power": 4 * 16 * 18 * spec["equations"]["stage_efficiency_product"],
            "load_step": False,
            "inhibit": False,
            "outcome": "pass",
        },
        {
            "id": "bridge-power-step",
            "stage": "bridge",
            "grid": 230,
            "hz": 50,
            "power": 2500,
            "load_step": True,
            "inhibit": False,
            "outcome": "pass",
        },
        {
            "id": "bridge-external-inhibit",
            "stage": "bridge",
            "grid": 230,
            "hz": 50,
            "power": 2500,
            "load_step": False,
            "inhibit": True,
            "outcome": "inhibited",
        },
        {"id": "lcl-passive-ac", "stage": "lcl_ac", "outcome": "pass"},
    ]
    return cases


def control_block(analysis, start, stop, maximum_step, aliases, print_step=None):
    lets = "\n".join("let " + label + " = " + expr for label, expr in aliases)
    names = " ".join(label for label, _ in aliases)
    return f""".control
set wr_vecnames
set wr_singlescale
set numdgt=17
{analysis if analysis else f"tran {print_step or maximum_step:g} {stop:g} {start:g} {maximum_step:g} uic"}
{lets}
wrdata native.tsv {names}
quit
.endc
.end
"""


def mppt_deck(spec, case):
    boost = stage(spec, "mppt-boost")
    period = 1 / boost["switching_frequency_hz"]
    edge = 20e-9
    ramp = (period - 2 * edge) / 2
    band = boost["deadtime_s"] / (2 * ramp)
    pieces = [
        "Independent reference synchronous boost; synthetic PV I/V curve, not a module model",
        "Vbus bus 0 80",
        f"Vcarrier car 0 PULSE(0 1 0 {ramp:g} {ramp:g} {edge:g} {period:g})",
        "Cbus bus 0 2200u ic=80",
    ]
    aliases = []
    for index, (voltage, irradiance) in enumerate(
        zip(case["voltages"], case["irradiance"], strict=True), 1
    ):
        imp = 18 * irradiance
        exponent = 44
        voc = voltage * (exponent + 1) ** (1 / exponent)
        isc = imp * (exponent + 1) / exponent
        initial = voltage if case["enabled"] else voc
        on = 1 if case["enabled"] else 0
        pieces.append(f"""* Channel {index}: analytic synthetic knee Vmp={voltage}V, Imp={imp}A, Voc={voc:g}V.
Bpv{index} 0 src{index} I={isc:.17g}*max(0,1-pow(max(v(pv{index})/{voc:.17g},0),44))
Vpv{index} src{index} pv{index} 0
Cpv{index} pv{index} 0 47u ic={initial:g}
Rpv{index} pv{index} 0 1meg
L{index} pv{index} lx{index} {boost["inductance_h"]:g} ic={imp if on else 0:g}
Rl{index} lx{index} sw{index} .006
Sl{index} sw{index} 0 gl{index} 0 SWLV
Sh{index} sw{index} out{index} gh{index} 0 SWLV
Dl{index} 0 sw{index} DLV
Dh{index} sw{index} out{index} DLV
Vout{index} out{index} bus 0
Berr{index} 0 integ{index} I=20*(v(pv{index})-{voltage:g})
Cint{index} integ{index} 0 1 ic=0
Rint{index} integ{index} 0 1g
Bcmd{index} cmd{index} 0 V=min(.94,max(.04,1-{voltage:g}/80+{band:g}+.02*(v(pv{index})-{voltage:g})+v(integ{index})))
Bgl{index} gl{index} 0 V=5*{on}*(v(car)<v(cmd{index})-{band:g})
Bgh{index} gh{index} 0 V=5*{on}*(v(car)>v(cmd{index})+{band:g})
""")
        aliases += [
            (f"pv{index}_v", f"v(pv{index})"),
            (f"pv{index}_a", f"i(Vpv{index})"),
            (f"l{index}_a", f"i(L{index})"),
            (f"out{index}_a", f"i(Vout{index})"),
            (f"gate{index}_lo", f"v(gl{index})"),
            (f"gate{index}_hi", f"v(gh{index})"),
        ]
    pieces += [
        ".model SWLV SW(Ron=.004 Roff=100meg Vt=2.5 Vh=.05)",
        ".model DLV D(Is=1n N=1 Rs=.004 Cjo=20p)",
        ".options reltol=.002 abstol=1n method=gear",
    ]
    stop, start = 0.008, 0.007
    pieces.append(control_block(None, start, stop, 25e-9, aliases))
    return "\n".join(pieces), {
        "start_s": start,
        "stop_s": stop,
        "maximum_step_s": 25e-9,
        "aliases": [name for name, _ in aliases],
        "plot": ["pv1_v", "l1_a"],
        "boundary": "Stiff ideal 80 V sink; PV1..4 voltage loops independent; MPP targets supplied, P&O firmware not modeled.",
    }


def psfb_deck(spec, case):
    converter = stage(spec, "isolated-psfb")
    lv = case["lv"]
    ratio = converter["transformer_turns_ratio_secondary_to_primary"]
    command_maximum = converter.get("maximum_command_duty", 0.94)
    conductance = 1 / case["on_resistance_ohm"]
    snubber_r = case.get(
        "snubber_r_ohm", converter["secondary_snubber"]["resistance_ohm"]
    )
    snubber_c = case.get("snubber_c_f", converter["secondary_snubber"]["capacitance_f"])
    diode_name = "DPS" if case.get("legacy_rectifier_model") else "DRECT"
    diode_forward = case.get(
        "diode_forward_v",
        converter.get("rectifier_forward_drop_model_hot_v", 2.8)
        if case["on_resistance_ohm"] > 0.0034
        else converter.get("rectifier_forward_drop_model_nominal_v", 1.45),
    )
    fit = converter["rectifier_model"]["quasistatic_fit"]
    temperature, ideality, saturation, current = (
        fit["fit_temperature_c"],
        fit["ideality_factor"],
        fit["saturation_current_a"],
        fit["reference_current_a"],
    )
    thermal_voltage = 8.617333262145e-5 * (temperature + 273.15)
    diode_resistance = (
        diode_forward - ideality * thermal_voltage * math.log(current / saturation + 1)
    ) / current
    capacitance = converter["rectifier_high_bias_capacitance_model_f"] * case.get(
        "rectifier_capacitance_multiplier", 1
    )
    rectifier_model = (
        ""
        if case.get("legacy_rectifier_model")
        else f"""* Quasistatic10A forward-point fit; fixed high-bias C only, NOT a vendor nonlinear diode model.
.model DRECT D(Is={saturation:g} N={ideality:g} Rs={diode_resistance:.17g} TNOM={temperature:g})
Crect1 sr dc {capacitance:g}
Crect2 sn dc {capacitance:g}
Crect3 ret sr {capacitance:g}
Crect4 ret sn {capacitance:g}
"""
    )
    frequency = converter["switching_frequency_hz"]
    lm = spec["magnetics"]["transformer"]["magnetizing_inductance_nominal_h"]
    secondary = lm * ratio * ratio
    resistance = 420**2 / 2500
    deadband = math.sin(math.pi * frequency * converter["deadtime_s"])
    load_step = case["load_step"]
    load = f"Rload out 0 {resistance * 2 if load_step else resistance:g}\n"
    if load_step:
        load += f"Sload out load2 step 0 SLOAD\nRload2 load2 0 {resistance * 2:g}\nVstep step 0 PULSE(0 5 20m 1u 1u 1 2)\n.model SLOAD SW(Ron=.001 Roff=1g Vt=2.5 Vh=.1)\n"
    fraction = "(.5+.5*(time>20m))" if load_step else "1"
    deck = f"""Independent isolated PSFB; coupled linear windings and explicit assumed leakage
Vdc bus 0 {lv:g}
Clv bus 0 2200u ic={lv:g}
BaH bus a I=v(bus,a)*(1e-8+({conductance:.17g}-1e-8)*.5*(1+tanh(4*(v(gah)-2.5))))
BaL a 0 I=v(a)*(1e-8+({conductance:.17g}-1e-8)*.5*(1+tanh(4*(v(gal)-2.5))))
BbH bus b I=v(bus,b)*(1e-8+({conductance:.17g}-1e-8)*.5*(1+tanh(4*(v(gbh)-2.5))))
BbL b 0 I=v(b)*(1e-8+({conductance:.17g}-1e-8)*.5*(1+tanh(4*(v(gbl)-2.5))))
DaH a bus DPS
DaL 0 a DPS
DbH b bus DPS
DbL 0 b DPS
Cblock a cb 100u ic=0
Rp cb p .003
Lleak p pp {case["leakage_h"]:g} ic=0
Lp pp b {lm:g} ic=0
Ls s sn {secondary:g} ic=0
Ktx Lp Ls 1
Rs s sr .12
Rref sn 0 1g
Rsnub sr sx {snubber_r:g}
Csnub sx sn {snubber_c:g}
D1 sr dc {diode_name}
D2 sn dc {diode_name}
D3 ret sr {diode_name}
D4 ret sn {diode_name}
Rret ret 0 .001
Ldc dc dl {converter["output_inductance_h"]:g} ic={2500 / 420 * (0.5 if load_step else 1):g}
Rdc dl out .12
Chv out 0 940u ic=420
{load}Rbleed out 0 100k
Bint 0 integ I=300*(420-v(out))
Cint integ 0 1 ic=0
Rint integ 0 1g
Bcmd cmd 0 V=min({command_maximum:g},max(.1,(425+2*(420-v(out))+v(integ)-10*(i(Ldc)-v(out)/{resistance:g}*{fraction}))/({lv:g}*{ratio:g})))
BgaH gah 0 V=2.5*(1+tanh(50*(sin(2*pi*{frequency:g}*time)-{deadband:.17g})))
BgaL gal 0 V=2.5*(1+tanh(50*(-sin(2*pi*{frequency:g}*time)-{deadband:.17g})))
BgbH gbh 0 V=2.5*(1+tanh(50*(sin(2*pi*{frequency:g}*time-pi*v(cmd))-{deadband:.17g})))
BgbL gbl 0 V=2.5*(1+tanh(50*(-sin(2*pi*{frequency:g}*time-pi*v(cmd))-{deadband:.17g})))
.model DPS D(Is=1n N=1 Rs=.01 Cjo=50p)
{rectifier_model}
.temp {temperature:g}
.options reltol=.002 abstol=1n method=gear
"""
    aliases = [
        ("hv_v", "v(out)"),
        ("dc_a", "i(Ldc)"),
        ("input_a", "i(Vdc)"),
        ("primary_v", "v(a)-v(b)"),
        ("secondary_v", "v(sr)-v(sn)"),
        ("duty", "v(cmd)"),
        ("primary_a", "i(Lp)"),
        ("secondary_a", "i(Ls)"),
        ("block_v", "v(a)-v(cb)"),
        ("snubber_r_v", "v(sr)-v(sx)"),
        ("diode1_reverse_v", "v(dc)-v(sr)"),
        ("diode2_reverse_v", "v(dc)-v(sn)"),
        ("diode3_reverse_v", "v(sr)-v(ret)"),
        ("diode4_reverse_v", "v(sn)-v(ret)"),
        ("gate_a_hi", "v(gah)"),
        ("gate_a_lo", "v(gal)"),
        ("gate_b_hi", "v(gbh)"),
        ("gate_b_lo", "v(gbl)"),
    ]
    stop = case.get("duration_s", 0.1)
    start = case.get("capture_start_s", 0 if load_step else stop - 0.002)
    maximum_step = case.get("maximum_step_s", 100e-9)
    deck += control_block(None, start, stop, maximum_step, aliases)
    return deck, {
        "start_s": start,
        "stop_s": stop,
        "maximum_step_s": maximum_step,
        "aliases": [name for name, _ in aliases],
        "plot": ["hv_v", "dc_a"],
        "boundary": "Ideal precharged 420 V capacitor and stiff LV source; linear ideal-ratio transformer with assumed leakage, analog behavioral damping/PI, no core saturation or ZVS qualification.",
    }


def delayed_gate(name, request, enable, deadtime, initial=0):
    capacitance = deadtime / (math.log(2) * 1000)
    return f"""* Functional turn-on delay / fast reset; not physical gate-driver components.
Breq_{name} req_{name} 0 V=2.5*(1+tanh(150*({request})))
Rdelay_{name} req_{name} delay_{name} 1000
Cdelay_{name} delay_{name} 0 {capacitance:.17g} ic={initial:.17g}
Breset_{name} delay_{name} req_{name} I=(v(delay_{name},req_{name})+sqrt(v(delay_{name},req_{name})^2+1e-10))/20
B{name} {name} 0 V=2.5*{enable}*(1+tanh(10*(v(delay_{name})-2.5)))
"""


def phase_carrier(offset, duration, period, ramp, hold):
    def value(instant):
        phase = instant % period
        if phase < ramp:
            return -1 + 2 * phase / ramp
        if phase < ramp + hold:
            return 1
        if phase < 2 * ramp + hold:
            return 1 - 2 * (phase - ramp - hold) / ramp
        return -1

    instants = {0.0, duration}
    for cycle in range(
        math.floor(offset / period) - 1, math.ceil((offset + duration) / period) + 1
    ):
        for point in [0, ramp, ramp + hold, 2 * ramp + hold, period]:
            local = round(cycle * period + point - offset, 15)
            if 0 < local < duration:
                instants.add(local)
    return (
        "Vcarrier car 0 PWL("
        + " ".join(
            f"{local:.17g} {value(offset + local):.17g}" for local in sorted(instants)
        )
        + ")"
    )


def bridge_deck(spec, case):
    inverter = stage(spec, "grid-inverter")
    lcl = inverter["lcl"]
    on_resistance = case.get(
        "on_resistance_ohm", inverter.get("switch_on_resistance_nominal_ohm", 0.063)
    )
    conductance = 1 / on_resistance
    converter_dcr = lcl["converter_inductor_resistance_model_ohm"]
    grid_dcr = lcl["grid_inductor_resistance_model_ohm"]
    grid, hz = case["grid"], case["hz"]
    power = min(case["power"], grid * 11.36, 2500)
    peak = math.sqrt(2) * power / grid
    period = 1 / inverter["switching_frequency_hz"]
    edge = 20e-9
    ramp = (period - 2 * edge) / 2
    2 * inverter["deadtime_s"] / period
    fraction = "(.4+.6*(time>40m))" if case["load_step"] else "1"
    enable = "(time<40m)" if case["inhibit"] else "1"
    replay = case.get("_edge")
    initial = replay["state"] if replay else {}
    offset = replay["absolute_start_s"] if replay else 0
    fine_duration = 4 * period
    carrier = (
        phase_carrier(offset, fine_duration, period, ramp, edge)
        if replay
        else f"Vcarrier car 0 PULSE(-1 1 0 {ramp:g} {ramp:g} {edge:g} {period:g})"
    )
    grid_source = (
        f"Bgrid grd b V={math.sqrt(2) * grid:.17g}*sin(2*pi*{hz:g}*time)"
        if replay
        else f"Vgrid grd b SIN(0 {math.sqrt(2) * grid:.17g} {hz:g})"
    )
    gates = "\n".join(
        delayed_gate(
            name,
            expression,
            enable,
            inverter["deadtime_s"],
            initial.get("delay_" + name + "_v", 0),
        )
        for name, expression in [
            ("gah", "v(cmd)-v(car)"),
            ("gal", "-v(cmd)+v(car)"),
            ("gbh", "-v(cmd)-v(car)"),
            ("gbl", "v(cmd)+v(car)"),
        ]
    )
    deck = f"""Independent 420 V SPWM Hbridge with LCL and ideal voltage-grid boundary
Vdc bus 0 420
* Stiff ideal DC-link boundary; its parallel capacitance would be redundant here.
{grid_source}
Rgrid grid grd {grid_dcr:g}
L2 c grid {lcl["grid_inductance_h"]:g} ic={initial.get("grid_a", 0):.17g}
L1 a lx {lcl["converter_inductance_h"]:g} ic={initial.get("converter_a", 0):.17g}
Rl lx c {converter_dcr:g}
Rcf c cf {lcl["capacitor_series_damping_ohm"]:g}
Cf cf b {lcl["shunt_capacitance_f"]:g} ic={initial.get("cap_v", 0):.17g}
BaH bus a I=v(bus,a)*(1e-8+({conductance:.17g}-1e-8)*.5*(1+tanh(4*(v(gah)-2.5))))
BaL a 0 I=v(a)*(1e-8+({conductance:.17g}-1e-8)*.5*(1+tanh(4*(v(gal)-2.5))))
BbH bus b I=v(bus,b)*(1e-8+({conductance:.17g}-1e-8)*.5*(1+tanh(4*(v(gbh)-2.5))))
BbL b 0 I=v(b)*(1e-8+({conductance:.17g}-1e-8)*.5*(1+tanh(4*(v(gbl)-2.5))))
* Constant high-bias per-device Coss94pF, not a nonlinear vendor charge model.
CaH bus a 94p ic={420 - initial.get("leg_a_v", 210):.17g}
CaL a 0 94p ic={initial.get("leg_a_v", 210):.17g}
CbH bus b 94p ic={420 - initial.get("leg_b_v", 210):.17g}
CbL b 0 94p ic={initial.get("leg_b_v", 210):.17g}
DaH a bus DHV
DaL 0 a DHV
DbH b bus DHV
DbL 0 b DHV
{carrier}
Bref ref 0 V=min(1,time/.01)*{peak:.17g}*{fraction}*sin(2*pi*{hz:g}*time)
Bint 0 integ I=.008*(v(ref)-i(L2))
Cint integ 0 1u ic={initial.get("control_integral_v", 0):.17g}
Rint integ 0 1e15
Bcmd cmd 0 V=min(.95,max(-.95,(v(grd,b)+{converter_dcr + grid_dcr:g}*v(ref)+{lcl["converter_inductance_h"] + lcl["grid_inductance_h"]:g}*{peak:.17g}*2*pi*{hz:g}*cos(2*pi*{hz:g}*time)*min(1,time/.01)*{fraction}+25*(v(ref)-i(L2))+v(integ))/420))
{gates}
.model DHV D(Is=2.4976474409956e-16 N=2 Rs=0.04 Tnom=25)
.temp 25
.options reltol=.002 abstol=1n method=gear
"""
    if replay:
        deck = re.sub(r"\btime\b", f"(time+{offset:.17g})", deck)
        deck += (
            ".ic "
            + " ".join(
                f"v({node})={value:.17g}"
                for node, value in replay["node_guesses"].items()
            )
            + "\n"
        )
    aliases = [
        ("grid_v", "v(grd)-v(b)"),
        ("grid_a", "i(L2)"),
        ("reference_a", "v(ref)"),
        ("filter_v", "v(c)-v(b)"),
        ("cap_v", "v(cf)-v(b)"),
        ("control_integral_v", "v(integ)"),
        ("carrier_v", "v(car)"),
        ("leg_a_v", "v(a)"),
        ("leg_b_v", "v(b)"),
        ("delay_gah_v", "v(delay_gah)"),
        ("delay_gal_v", "v(delay_gal)"),
        ("delay_gbh_v", "v(delay_gbh)"),
        ("delay_gbl_v", "v(delay_gbl)"),
        ("bridge_v", "v(a)-v(b)"),
        ("converter_a", "i(L1)"),
        ("input_a", "i(Vdc)"),
        ("modulation", "v(cmd)"),
        ("gate_a_hi", "v(gah)"),
        ("gate_a_lo", "v(gal)"),
        ("gate_b_hi", "v(gbh)"),
        ("gate_b_lo", "v(gbl)"),
    ]
    stop = 0.1 if case["load_step"] else 4 / hz
    start = 0.019 if case["load_step"] else stop - 2 / hz
    maximum_step = 25e-9 if replay else case.get("maximum_step_s", 250e-9)
    if replay:
        start, stop = 0, fine_duration
    deck += control_block(
        None, start, stop, maximum_step, aliases, 25e-12 if replay else None
    )
    return deck, {
        "start_s": start,
        "stop_s": stop,
        "maximum_step_s": maximum_step,
        "aliases": [name for name, _ in aliases],
        "plot": ["grid_v", "grid_a"],
        "boundary": "Ideal stiff420V link and ideal sinusoidal voltage-grid source; continuous PI/feedforward current loop, exact phase reference, no PLL, digitaldelay, impedance sweep or anti-islanding validation.",
    }


def ac_deck(spec, case):
    values = stage(spec, "grid-inverter")["lcl"]
    deck = f"""Independent passive LCL small-signal current-transfer model
Vac input 0 AC 1
L1 input lx {values["converter_inductance_h"]:g}
R1 lx c {values["converter_inductor_resistance_model_ohm"]:g}
Rcf c cf {values["capacitor_series_damping_ohm"]:g}
Cf cf 0 {values["shunt_capacitance_f"]:g}
L2 c grid {values["grid_inductance_h"]:g}
R2 grid sense {values["grid_inductor_resistance_model_ohm"]:g}
Vsense sense 0 0
.options reltol=.0001
"""
    aliases = [("current_real", "real(i(Vsense))"), ("current_imag", "imag(i(Vsense))")]
    deck += control_block("ac dec 160 10 1000000", 10, 1e6, 0, aliases)
    return deck, {
        "start_s": 10,
        "stop_s": 1e6,
        "maximum_step_s": None,
        "aliases": [name for name, _ in aliases],
        "plot": ["current_real", "current_imag"],
        "boundary": "Passive LCL current-transfer response into low ideal-grid resistance; not closed-loop digital or arbitrary-grid stability qualification.",
    }


def make_deck(spec, case):
    return {
        "mppt": mppt_deck,
        "psfb": psfb_deck,
        "bridge": bridge_deck,
        "lcl_ac": ac_deck,
    }[case["stage"]](spec, case)


def read_trace(path, config):
    columns = []
    with gzip.open(path, "rt") if path.suffix == ".gz" else path.open() as stream:
        headers = stream.readline().split()
        require(
            headers
            == (["frequency"] if config["maximum_step_s"] is None else ["time"])
            + config["aliases"],
            "Unexpected ngspice waveform vectors",
        )
        columns = [array("d") for _ in headers]
        for line in stream:
            values = list(map(float, line.split()))
            require(
                len(values) == len(headers) and all(map(math.isfinite, values)),
                "ngspice returned malformed or non-finite data",
            )
            require(
                not columns[0] or values[0] > columns[0][-1],
                "ngspice time/frequency must strictly increase",
            )
            for column, value in zip(columns, values, strict=True):
                column.append(value)
    require(len(columns[0]) > 100, "ngspice returned an incomplete waveform")
    tolerance = max(1e-9, config["maximum_step_s"] or 1e-6)
    require(
        abs(columns[0][-1] - config["stop_s"]) < tolerance,
        "ngspice did not reach the requested simulation end",
    )
    require(
        columns[0][0] >= config["start_s"] - tolerance,
        "ngspice trace starts outside its recorded measurement window",
    )
    return dict(zip(headers, columns, strict=True))


def mean(trace, fn, start=None, stop=None):
    times = next(iter(trace.values()))
    start = times[0] if start is None else start
    stop = times[-1] if stop is None else stop
    require(
        start < stop and start >= times[0] - 1e-6 and stop <= times[-1] + 1e-6,
        "Measurement window is outside the actual waveform",
    )
    start, stop = max(start, times[0]), min(stop, times[-1])
    total = 0.0
    covered = 0.0
    for index in range(1, len(times)):
        left, right = times[index - 1], times[index]
        a, b = max(left, start), min(right, stop)
        if a >= b:
            continue
        va, vb = fn(index - 1), fn(index)
        fa = va + (vb - va) * ((a - left) / (right - left))
        fb = va + (vb - va) * ((b - left) / (right - left))
        total += (b - a) * (fa + fb) / 2
        covered += b - a
    require(
        covered >= (stop - start) * 0.999,
        "Measurement window has missing simulator samples",
    )
    return total / covered


def rms(trace, name, start=None, stop=None):
    return math.sqrt(max(0, mean(trace, lambda i: trace[name][i] ** 2, start, stop)))


def gate_deadtime(trace, high, low):
    times = trace["time"]
    events = []
    for name in [high, low]:
        values = trace[name]
        for index in range(1, len(times)):
            previous, current = values[index - 1] > 2.5, values[index] > 2.5
            if previous != current:
                fraction = (2.5 - values[index - 1]) / (
                    values[index] - values[index - 1]
                )
                events.append(
                    (
                        times[index - 1] + fraction * (times[index] - times[index - 1]),
                        name,
                        current,
                    )
                )
    fallen = {}
    gaps = []
    for instant, name, enabled in sorted(events):
        other = low if name == high else high
        if not enabled:
            fallen[name] = instant
        elif other in fallen:
            gap = instant - fallen[other]
            if gap < 2 / 40000:
                gaps.append(gap)
    return min(gaps) if gaps else None


def max_pulse_energy(trace, voltage_name, resistance, period, start):
    times = trace["time"]
    values = trace[voltage_name]
    buckets = {}
    first = max(1, bisect_left(times, start))
    for i in range(first, len(times)):
        left, right = times[i - 1], times[i]
        a = max(left, start)
        pa, pb = values[i - 1] ** 2 / resistance, values[i] ** 2 / resistance
        while a < right - 1e-16:
            key = math.floor((a + 1e-15) / period)
            b = min(right, (key + 1) * period)
            fa = pa + (pb - pa) * (a - left) / (right - left)
            fb = pa + (pb - pa) * (b - left) / (right - left)
            buckets[key] = buckets.get(key, 0.0) + (b - a) * (fa + fb) / 2
            a = b
    complete = [
        energy
        for key, energy in buckets.items()
        if key * period >= start and (key + 1) * period <= times[-1]
    ]
    return max(complete) if complete else None


def metrics(spec, case, trace, gate_trace=None):
    kind = case["stage"]
    checks = []

    def check(name, value, ok, criterion):
        checks.append(
            {"id": name, "actual": value, "passed": bool(ok), "criterion": criterion}
        )

    result = {}
    if kind == "mppt":
        channels = []
        for index, (voltage, light) in enumerate(
            zip(case["voltages"], case["irradiance"], strict=True), 1
        ):
            vp, ip, il, io = (
                f"pv{index}_v",
                f"pv{index}_a",
                f"l{index}_a",
                f"out{index}_a",
            )
            pin = mean(trace, lambda i, vp=vp, ip=ip: trace[vp][i] * trace[ip][i])
            pout = 80 * mean(trace, lambda i, io=io: trace[io][i])
            target = voltage * 18 * light
            overlap = any(
                a > 2.5 and b > 2.5
                for a, b in zip(
                    trace[f"gate{index}_lo"], trace[f"gate{index}_hi"], strict=True
                )
            )
            deadtime = gate_deadtime(trace, f"gate{index}_hi", f"gate{index}_lo")
            item = {
                "channel": index,
                "target_vmp_v": voltage,
                "synthetic_peak_power_w": target,
                "pv_mean_v": mean(trace, lambda i, vp=vp: trace[vp][i]),
                "input_power_w": pin,
                "output_power_w": pout,
                "capture_fraction": pin / target,
                "measured_stage_efficiency": pout / pin if pin > 1 else None,
                "inductor_peak_a": max(map(abs, trace[il])),
                "gate_overlap": overlap,
                "minimum_gate_deadtime_s": deadtime,
            }
            channels.append(item)
            check(
                f"channel-{index}-no-overlap",
                overlap,
                not overlap,
                "No simultaneous high/low gate commands in actual samples",
            )
            if case["enabled"]:
                check(
                    f"channel-{index}-deadtime",
                    deadtime,
                    deadtime is not None
                    and deadtime > 0.8 * stage(spec, "mppt-boost")["deadtime_s"],
                    "Actual gate threshold crossings preserve at least80% of specified deadtime; not physical driver timing",
                )
                check(
                    f"channel-{index}-mpp-actuator",
                    item["pv_mean_v"],
                    abs(item["pv_mean_v"] - voltage) < voltage * 0.035,
                    "Known synthetic MPP reference tracked within3.5%; outerMPPT algorithm not simulated",
                )
                check(
                    f"channel-{index}-capture",
                    item["capture_fraction"],
                    0.94 < item["capture_fraction"] < 1.015,
                    "Measured PV power at least94% of exact synthetic curve maximum",
                )
                check(
                    f"channel-{index}-power-transfer",
                    pout,
                    0.75 * pin < pout < pin * 1.015,
                    "Positive boost output power below source input (within1.5% numerical allowance)",
                )
                check(
                    f"channel-{index}-current",
                    item["inductor_peak_a"],
                    item["inductor_peak_a"] < 25,
                    "Model inductor peak below declared25A target; not a hot saturation test",
                )
        result = {
            "channels": channels,
            "input_power_w": sum(item["input_power_w"] for item in channels),
            "output_power_w": sum(item["output_power_w"] for item in channels),
            "conditional_ac_budget_w": min(
                2500,
                sum(item["synthetic_peak_power_w"] for item in channels)
                * spec["equations"]["stage_efficiency_product"],
            ),
        }
        if not case["enabled"]:
            blocked = abs(result["output_power_w"]) < 0.5
            check(
                "inhibited-power",
                result["output_power_w"],
                blocked,
                "Externally inhibited bridge transfers less than0.5W",
            )
            if case["outcome"] == "fault_detected":
                check(
                    "fault-rejects-normal-operation",
                    result["output_power_w"],
                    result["output_power_w"] < 0.1 * 30 * 18,
                    "Disabled gate fault cannot satisfy normal30V power transfer",
                )
    elif kind == "psfb":
        end = trace["time"][-1]
        start = end - 0.002
        voltage = mean(trace, lambda i: trace["hv_v"][i], start, end)
        power = mean(
            trace, lambda i: trace["hv_v"][i] ** 2 / (420**2 / 2500), start, end
        )
        pin = -case["lv"] * mean(trace, lambda i: trace["input_a"][i], start, end)
        last = [i for i, t in enumerate(trace["time"]) if t >= start]
        ripple = max(trace["hv_v"][i] for i in last) - min(
            trace["hv_v"][i] for i in last
        )
        overlap = any(
            trace[f"gate_{leg}_hi"][i] > 2.5 and trace[f"gate_{leg}_lo"][i] > 2.5
            for leg in ["a", "b"]
            for i in range(len(trace["time"]))
        )
        result = {
            "hv_mean_v": voltage,
            "hv_ripple_pp_v": ripple,
            "output_power_w": power,
            "input_power_w": pin,
            "measured_stage_efficiency": power / pin
            if pin > 0 and case["outcome"] != "fault_detected"
            else None,
            "output_to_input_power_ratio": power / pin if pin > 0 else None,
            "hv_capacitor_energy_rate_w": 0.5
            * spec["buses"]["hv"]["capacitance_f"]
            * (trace["hv_v"][last[-1]] ** 2 - trace["hv_v"][last[0]] ** 2)
            / (trace["time"][last[-1]] - trace["time"][last[0]]),
            "duty_mean": mean(trace, lambda i: trace["duty"][i], start, end),
            "primary_rms_a": rms(trace, "primary_a", start, end),
            "primary_peak_a": max(map(abs, trace["primary_a"])),
            "secondary_peak_v": max(map(abs, trace["secondary_v"])),
            "dc_block_mean_v": mean(trace, lambda i: trace["block_v"][i], start, end),
            "gate_overlap": overlap,
            "minimum_gate_deadtime_s": min(
                value
                for leg in ["a", "b"]
                if (value := gate_deadtime(trace, f"gate_{leg}_hi", f"gate_{leg}_lo"))
                is not None
            ),
        }
        resistance = case.get(
            "snubber_r_ohm",
            stage(spec, "isolated-psfb")["secondary_snubber"]["resistance_ohm"],
        )
        snubber_power = mean(
            trace, lambda i: trace["snubber_r_v"][i] ** 2 / resistance, start, end
        )
        result["rectifier_reverse_peak_v"] = {
            f"D{number}": max(0, max(trace[f"diode{number}_reverse_v"]))
            for number in range(1, 5)
        }
        result["snubber"] = {
            "networks": 1,
            "resistance_ohm": resistance,
            "capacitance_f": case.get(
                "snubber_c_f",
                stage(spec, "isolated-psfb")["secondary_snubber"]["capacitance_f"],
            ),
            "average_resistor_power_w": snubber_power,
            "peak_resistor_power_w": max(
                value * value / resistance for value in trace["snubber_r_v"]
            ),
            "maximum_energy_per_polarity_reversal_j": max_pulse_energy(
                trace,
                "snubber_r_v",
                resistance,
                1 / (2 * stage(spec, "isolated-psfb")["switching_frequency_hz"]),
                trace["time"][0],
            ),
            "energy_per_primary_period_j": snubber_power
            / stage(spec, "isolated-psfb")["switching_frequency_hz"],
            "physical_resistor_or_capacitor_qualified": False,
            "average_power_window_s": [max(start, trace["time"][0]), end],
            "peak_and_pulse_window_s": [trace["time"][0], end],
        }
        converter = stage(spec, "isolated-psfb")
        lm = spec["magnetics"]["transformer"]["magnetizing_inductance_nominal_h"]
        ratio = converter["transformer_turns_ratio_secondary_to_primary"]

        def stored_energy(i):
            energy = 0.5 * spec["buses"]["hv"]["capacitance_f"] * trace["hv_v"][i] ** 2
            energy += 0.5 * converter["output_inductance_h"] * trace["dc_a"][i] ** 2
            energy += (
                0.5
                * lm
                * (trace["primary_a"][i] + ratio * trace["secondary_a"][i]) ** 2
            )
            energy += 0.5 * case["leakage_h"] * trace["primary_a"][i] ** 2
            energy += 0.5 * 100e-6 * trace["block_v"][i] ** 2
            energy += (
                0.5
                * result["snubber"]["capacitance_f"]
                * (trace["secondary_v"][i] - trace["snubber_r_v"][i]) ** 2
            )
            if not case.get("legacy_rectifier_model"):
                capacitance = converter[
                    "rectifier_high_bias_capacitance_model_f"
                ] * case.get("rectifier_capacitance_multiplier", 1)
                energy += sum(
                    0.5 * capacitance * trace[f"diode{number}_reverse_v"][i] ** 2
                    for number in range(1, 5)
                )
            return energy

        storage = (stored_energy(last[-1]) - stored_energy(last[0])) / (
            trace["time"][last[-1]] - trace["time"][last[0]]
        )
        result["accounted_storage_power_w"] = storage
        result["storage_accounting"] = (
            "HVcapacitor/outputinductor/ideal-coupled magnetic+leakage/DCblock/snubber/fixedrectifiercapacitors. Generic body-junction charge and virtual controller power are excluded; not physical efficiency."
        )
        result["storage_corrected_model_power_ratio"] = (
            power / (pin - storage) if pin > storage else None
        )
        result["model_loss_after_accounted_storage_w"] = pin - power - storage
        result["steady_storage_below_one_percent"] = abs(storage) <= 0.01 * max(pin, 1)
        target = (
            1000
            if case.get("legacy_rectifier_model")
            else stage(spec, "isolated-psfb").get(
                "rectifier_reverse_transient_target_v", 1400
            )
        )
        rating = 1200 if case.get("legacy_rectifier_model") else 1700
        reverse_peak = max(result["rectifier_reverse_peak_v"].values())
        result["rectifier_model_rating_v"] = rating
        result["rectifier_model_design_target_v"] = target
        result["rectifier_design_target_met"] = reverse_peak <= target
        result["rectifier_absolute_model_limit_exceeded"] = reverse_peak > rating
        if not result["steady_storage_below_one_percent"]:
            result["measured_stage_efficiency"] = None
        regulation = abs(voltage - 420) < 5
        if case["outcome"] == "fault_detected":
            check(
                "excess-leakage-rejects-regulation",
                voltage,
                not regulation,
                "Injected5uH assumed leakage cannot satisfy420±5V at declared maxduty",
            )
        else:
            if case["outcome"] != "characterize":
                check(
                    "rectifier-reverse-stress",
                    reverse_peak,
                    reverse_peak <= target,
                    "Every modeled rectifierK−A peak below declared candidate transient target; physical nonlinear stress still unqualified",
                )
            check(
                "hv-regulation",
                voltage,
                regulation,
                "Measured420V±5V stage output under explicit model assumptions",
            )
            check(
                "ripple",
                ripple,
                ripple < 5,
                "Last2ms output ripple below5Vpp in the stage-isolated model",
            )
            check(
                "power-transfer",
                power,
                2300 < power < 2600 and pin > power * 0.97 and pin < power * 1.6,
                "Actual isolated stage transfers nominal-load power; efficiency budget is NOT a qualification criterion",
            )
        check(
            "no-gate-overlap",
            overlap,
            not overlap,
            "Neither primary bridge leg has simultaneous gate commands",
        )
        check(
            "gate-deadtime",
            result["minimum_gate_deadtime_s"],
            result["minimum_gate_deadtime_s"]
            > 0.8 * stage(spec, "isolated-psfb")["deadtime_s"],
            "Actual threshold crossings preserve at least80% of specified200ns command deadtime",
        )
        check(
            "phase-command-bound",
            max(trace["duty"]),
            max(trace["duty"])
            <= stage(spec, "isolated-psfb").get("maximum_command_duty", 0.94) + 1e-6,
            "Phase command constrained to specification command maximum; actual effective commutated duty is lower",
        )
        if case["load_step"]:
            pre = mean(trace, lambda i: trace["dc_a"][i], 0.015, 0.019)
            post = mean(trace, lambda i: trace["dc_a"][i], 0.036, 0.04)
            result.update(
                pre_step_current_a=pre,
                post_step_current_a=post,
                step_voltage_min_v=min(trace["hv_v"]),
                step_voltage_max_v=max(trace["hv_v"]),
            )
            check(
                "actual-load-step",
                post / pre,
                1.7 < post / pre < 2.3,
                "Actual output inductor current responds to50→100% switched resistive load",
            )
    elif kind == "bridge":
        require(
            gate_trace is not None,
            "Bridge gate criteria require a fresh fine-resolution native replay",
        )
        end = trace["time"][-1]
        start = end - 2 / case["hz"]
        vrms, irms = rms(trace, "grid_v", start, end), rms(trace, "grid_a", start, end)
        power = mean(
            trace, lambda i: trace["grid_v"][i] * trace["grid_a"][i], start, end
        )
        pin = -420 * mean(trace, lambda i: trace["input_a"][i], start, end)
        omega = math.tau * case["hz"]
        sine = 2 * mean(
            trace,
            lambda i: trace["grid_a"][i] * math.sin(omega * trace["time"][i]),
            start,
            end,
        )
        cosine = 2 * mean(
            trace,
            lambda i: trace["grid_a"][i] * math.cos(omega * trace["time"][i]),
            start,
            end,
        )
        fundamental = math.hypot(sine, cosine) / math.sqrt(2)
        error = math.sqrt(
            mean(
                trace,
                lambda i: (trace["grid_a"][i] - trace["reference_a"][i]) ** 2,
                start,
                end,
            )
        )
        overlap = any(
            values[f"gate_{leg}_hi"][i] > 2.5 and values[f"gate_{leg}_lo"][i] > 2.5
            for values in [trace, gate_trace]
            for leg in ["a", "b"]
            for i in range(len(values["time"]))
        )
        target = min(case["power"], case["grid"] * 11.36, 2500)
        result = {
            "grid_rms_v": vrms,
            "grid_rms_a": irms,
            "output_power_w": power,
            "input_power_w": pin,
            "target_power_w": target,
            "power_factor": power / (vrms * irms) if irms > 1e-9 else 0,
            "fundamental_rms_a": fundamental,
            "residual_distortion_ratio": math.sqrt(max(0, irms**2 - fundamental**2))
            / fundamental
            if fundamental > 1e-6
            else None,
            "current_phase_degrees": math.degrees(math.atan2(cosine, sine)),
            "current_tracking_error_rms_a": error,
            "converter_peak_a": max(
                max(map(abs, trace["converter_a"])),
                max(map(abs, gate_trace["converter_a"])),
            ),
            "modulation_peak": max(map(abs, trace["modulation"])),
            "gate_overlap": overlap,
            "minimum_gate_deadtime_s": None
            if case["inhibit"]
            else min(
                value
                for leg in ["a", "b"]
                if (
                    value := gate_deadtime(
                        gate_trace, f"gate_{leg}_hi", f"gate_{leg}_lo"
                    )
                )
                is not None
            ),
        }
        check(
            "grid-source",
            vrms,
            abs(vrms - case["grid"]) < 0.1,
            "Actual ideal grid-source waveform matches caseVrms",
        )
        check(
            "no-gate-overlap",
            overlap,
            not overlap,
            "No simultaneous gate commands on either Hbridge leg",
        )
        if case["inhibit"]:
            check(
                "external-inhibit-response",
                irms,
                irms < 0.35 and abs(power) < 5,
                "External gate inhibit removes active injection; passiveLCL capacitor current can remain",
            )
            check(
                "normal-power-rejected",
                power,
                abs(power) < target * 0.01,
                "Normal power criterion fails after injected inhibit; this is not anti-islanding detection",
            )
        else:
            check(
                "gate-deadtime",
                result["minimum_gate_deadtime_s"],
                result["minimum_gate_deadtime_s"]
                > 0.8 * stage(spec, "grid-inverter")["deadtime_s"],
                "Actual threshold crossings preserve at least80% of specified200ns command deadtime",
            )
            check(
                "power-tracking",
                power,
                abs(power - target) < target * 0.05,
                "Measured active injection within5% of requested model command",
            )
            check(
                "current-tracking",
                error,
                error < 0.6,
                "Actual LCL grid-current RMS tracking error below0.6A",
            )
            check(
                "phase-power-factor",
                result["power_factor"],
                result["power_factor"] > 0.995,
                "Ideal known-phase model PF>0.995, not PLL/grid-code evidence",
            )
            check(
                "residual-distortion",
                result["residual_distortion_ratio"],
                result["residual_distortion_ratio"] < 0.06,
                "Wideband residual-to-fundamental RMS<6%; not a standardizedTHD measurement",
            )
            check(
                "current-target",
                result["converter_peak_a"],
                result["converter_peak_a"] < 25,
                "Measured converter-side peak below25A model magnetic target",
            )
            check(
                "dc-power-direction",
                pin,
                pin > power * 0.97 and pin < power * 1.3,
                "Actual DC input supplies AC injection; no efficiency qualification",
            )
        if case["load_step"]:
            pre = mean(
                trace, lambda i: trace["grid_v"][i] * trace["grid_a"][i], 0.02, 0.04
            )
            result["pre_step_power_w"] = pre
            check(
                "actual-power-step",
                pre,
                850 < pre < 1150 and power > 2300,
                "Physical switching trace responds to1000→2500W current-reference step",
            )
    else:
        values = stage(spec, "grid-inverter")["lcl"]
        predicted = (
            math.sqrt(
                (values["converter_inductance_h"] + values["grid_inductance_h"])
                / (
                    values["converter_inductance_h"]
                    * values["grid_inductance_h"]
                    * values["shunt_capacitance_f"]
                )
            )
            / math.tau
        )
        frequencies = trace["frequency"]
        magnitude = [
            math.hypot(a, b)
            for a, b in zip(trace["current_real"], trace["current_imag"], strict=True)
        ]
        near = [
            i
            for i, frequency in enumerate(frequencies)
            if predicted * 0.7 <= frequency <= predicted * 1.2
        ]
        peak = max(near, key=lambda i: magnitude[i])
        at1k = min(range(len(frequencies)), key=lambda i: abs(frequencies[i] - 1000))
        at40k = min(range(len(frequencies)), key=lambda i: abs(frequencies[i] - 40000))
        attenuation = 20 * math.log10(magnitude[at40k] / magnitude[at1k])
        result = {
            "undamped_analytical_resonance_hz": predicted,
            "damped_local_peak_hz": frequencies[peak],
            "damped_local_peak_gain_a_per_v": magnitude[peak],
            "switching_to_1khz_attenuation_db": attenuation,
            "current_transfer_phase_at_40khz_degrees": math.degrees(
                math.atan2(trace["current_imag"][at40k], trace["current_real"][at40k])
            ),
        }
        check(
            "resonance-region",
            frequencies[peak],
            0.7 * predicted < frequencies[peak] < 1.1 * predicted,
            "Native damped filter local resonance lies near analyticalLCL pole, not closedloop stability",
        )
        check(
            "switching-attenuation",
            attenuation,
            attenuation < -35,
            "Native passive current-transfer attenuation40kHz versus1kHz exceeds35dB",
        )
    return {
        "metrics": result,
        "checks": checks,
        "status": "passed" if all(item["passed"] for item in checks) else "failed",
    }


def write_gzip_trace(path, names, rows):
    with (
        path.open("wb") as output,
        gzip.GzipFile(
            fileobj=output, mode="wb", compresslevel=9, mtime=0
        ) as compressed,
    ):
        compressed.write(("\t".join(names) + "\n").encode())
        for row in rows:
            compressed.write(
                (
                    "\t".join(
                        f"{value:.17g}" if i == 0 else f"{value:.10g}"
                        for i, value in enumerate(row)
                    )
                    + "\n"
                ).encode()
            )


def published_audit(folder, trace, case, spec):
    """Publish actual sampled vectors; retain the complete solver trace separately/private."""
    names = list(trace)
    audit_names = names
    if case["stage"] == "bridge":
        audit_names = [
            "time",
            "grid_v",
            "grid_a",
            "reference_a",
            "filter_v",
            "bridge_v",
            "converter_a",
            "input_a",
            "modulation",
        ]
    elif case["stage"] == "psfb":
        audit_names = [
            "time",
            "hv_v",
            "dc_a",
            "input_a",
            "primary_a",
            "secondary_a",
            "secondary_v",
            "snubber_r_v",
            "block_v",
            "duty",
        ]
    axis = trace[names[0]]
    if case["stage"] == "lcl_ac":
        write_gzip_trace(
            folder / "audit-waveform.tsv.gz", names, zip(*trace.values(), strict=True)
        )
        return {
            "method": "all native frequency points; values serialized to10 significant digits",
            "samples": len(axis),
            "step_s": None,
            "edge_window_s": None,
        }
    step = {
        "mppt": 100e-9,
        "psfb": 500e-9 if case.get("load_step") else 100e-9,
        "bridge": 1e-6,
    }[case["stage"]]
    count = math.floor((axis[-1] - axis[0]) / step)
    position = 0

    def interpolated():
        nonlocal position
        for point in range(count + 1):
            instant = axis[0] + point * step
            while position + 1 < len(axis) and axis[position + 1] < instant:
                position += 1
            if position + 1 == len(axis):
                position -= 1
            fraction = (instant - axis[position]) / (
                axis[position + 1] - axis[position]
            )
            yield [instant] + [
                trace[name][position]
                + fraction * (trace[name][position + 1] - trace[name][position])
                for name in audit_names[1:]
            ]

    write_gzip_trace(folder / "audit-waveform.tsv.gz", audit_names, interpolated())
    current = {"mppt": "l1_a", "psfb": "primary_a", "bridge": "converter_a"}[
        case["stage"]
    ]
    peak = max(range(len(axis)), key=lambda i: abs(trace[current][i]))
    switching = {
        "mppt": "mppt-boost",
        "psfb": "isolated-psfb",
        "bridge": "grid-inverter",
    }[case["stage"]]
    period = 1 / stage(spec, switching)["switching_frequency_hz"]
    left = max(axis[0], min(axis[-1] - 4 * period, axis[peak] - 2 * period))
    first, last = bisect_left(axis, left), bisect_right(axis, left + 4 * period)
    write_gzip_trace(
        folder / "edge-waveform.tsv.gz",
        names,
        ([trace[name][i] for name in names] for i in range(first, last)),
    )
    voltage_window = None
    if case["stage"] == "psfb":
        worst = max(
            range(len(axis)),
            key=lambda i: max(
                trace[f"diode{number}_reverse_v"][i] for number in range(1, 5)
            ),
        )
        voltage_left = max(
            axis[0], min(axis[-1] - 4 * period, axis[worst] - 2 * period)
        )
        va, vb = (
            bisect_left(axis, voltage_left),
            bisect_right(axis, voltage_left + 4 * period),
        )
        write_gzip_trace(
            folder / "edge-stress.tsv.gz",
            names,
            ([trace[name][i] for name in names] for i in range(va, vb)),
        )
        voltage_window = [axis[va], axis[vb - 1]]
    return {
        "method": "uniform-time linear interpolation between actual adaptive ngspice samples; not an averaged behavioral replacement",
        "samples": count + 1,
        "published_vectors": audit_names,
        "step_s": step,
        "value_significant_digits": 10,
        "time_significant_digits": 17,
        "edge_window_s": [axis[first], axis[last - 1]],
        "edge_stress_window_s": voltage_window,
        "edge_method": "actual adaptive points around largest observed converter current; all gate-overlap checks still use entire private adaptive trace",
        "audit_limitations": "Fixed-time samples can alias narrow switching input-current pulses. Exact power/edge measurements use full adaptive trace; reproduce or inspect private original for strict audit.",
    }


def preview_files(folder, trace, config):
    names = list(trace)
    if "grid_v" in trace:
        names = [
            "time",
            "grid_v",
            "grid_a",
            "reference_a",
            "bridge_v",
            "converter_a",
            "input_a",
        ]
    elif "hv_v" in trace:
        names = [
            "time",
            "hv_v",
            "dc_a",
            "input_a",
            "primary_a",
            "secondary_v",
            "snubber_r_v",
        ]
    length = len(trace[names[0]])
    indices = sorted(
        set([0, length - 1] + [round(i * (length - 1) / 2499) for i in range(2500)])
    )
    with (folder / "waveform.csv").open("w", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(names)
        writer.writerows([f"{trace[name][i]:.12g}" for name in names] for i in indices)
    time = trace[names[0]]
    logarithmic = names[0] == "frequency"
    xmin, xmax = (
        (math.log10(time[0]), math.log10(time[-1]))
        if logarithmic
        else (time[0], time[-1])
    )
    panels = []
    for panel, name in enumerate(config["plot"]):
        values = trace[name]
        ymin, ymax = min(values), max(values)
        padding = max((ymax - ymin) * 0.08, 0.01)
        ymin -= padding
        ymax += padding
        y0 = 62 + panel * 186
        points = []
        for i in indices:
            x = math.log10(time[i]) if logarithmic else time[i]
            points.append(
                f"{72 + (x - xmin) / (xmax - xmin) * 850:.2f},{y0 + 145 - (values[i] - ymin) / (ymax - ymin) * 128:.2f}"
            )
        panels.append(
            f'<text x="72" y="{y0 + 4}" fill="#d2deed" font-size="13">{html.escape(name)} · {ymin:.4g} … {ymax:.4g}</text><rect x="72" y="{y0 + 16}" width="850" height="130" fill="none" stroke="#263c56"/><polyline points="{" ".join(points)}" fill="none" stroke="{"#63c9e8" if panel == 0 else "#b9e18f"}" stroke-width="1.2"/>'
        )
    axis = "frequency (Hz, log scale)" if logarithmic else "time (s)"
    svg = f'<svg xmlns="http://www.w3.org/2000/svg" width="980" height="480" viewBox="0 0 980 480"><rect width="980" height="480" fill="#101e31"/><text x="32" y="28" fill="#edf3fa" font-family="sans-serif" font-size="16">Actual ngspice waveform · {html.escape(folder.name)}</text><text x="32" y="48" fill="#c0cfdf" font-family="sans-serif" font-size="11">Stage-isolated ideal-switch reference; physical validation not performed.</text><g font-family="sans-serif">{"".join(panels)}<text x="72" y="460" fill="#c0cfdf" font-size="12">{axis}: {time[0]:.6g} … {time[-1]:.6g} · actual preview subsamples; sampled audit and dense-edge traces included</text></g></svg>\n'
    (folder / "waveform.svg").write_text(svg)


def file_entry(root, path, label=None):
    data = path.read_bytes()
    relative = path.relative_to(root).as_posix()
    media = {
        ".json": "application/json",
        ".svg": "image/svg+xml",
        ".csv": "text/csv",
        ".gz": "application/gzip",
        ".cir": "text/plain",
        ".log": "text/plain",
    }.get(path.suffix, "text/plain")
    return {
        "id": relative.replace("/", ":"),
        "path": relative,
        "bytes": len(data),
        "sha256": sha(data),
        "media_type": media,
        "label": label or path.name,
    }


def model_assumptions(spec):
    psfb = stage(spec, "isolated-psfb")
    grid = stage(spec, "grid-inverter")
    return {
        "semiconductor_models": "Finite-on-resistance ideal switches / smooth controlled conductances and generic diode equations; no vendor nonlinear charge or temperature models.",
        "gate_command": "Normalized0..5V mathematical commands; not physical12V/18V gate bias or driver timing qualification.",
        "pv": {
            "curve": "I=Isc*max(0,1-(max(V,0)/Voc)^44)",
            "exponent": 44,
            "current_at_mpp_a": 18,
            "irradiance": "explicit case multipliers",
            "control": "Known synthetic MPP voltage references tracked by independent analogPI boost loops; no executed P&O algorithm or module dataset.",
        },
        "boost": {
            "switch_ron_ohm": 0.004,
            "inductor_dcr_ohm": 0.006,
            "input_capacitance_f": 47e-6,
            "voltage_kp": 0.02,
            "voltage_ki": 20,
            "output_boundary_v": 80,
        },
        "psfb": {
            "turns_ratio": psfb["transformer_turns_ratio_secondary_to_primary"],
            "magnetizing_inductance_h": spec["magnetics"]["transformer"][
                "magnetizing_inductance_nominal_h"
            ],
            "coupling": 1,
            "leakage_h": psfb["primary_referred_leakage_model_h"],
            "switch_ron_nominal_ohm": 0.0034,
            "switch_ron_stress_ohm": 0.007,
            "primary_series_resistance_ohm": 0.003,
            "secondary_series_resistance_ohm": 0.12,
            "dc_filter_resistance_ohm": 0.12,
            "dc_block_capacitance_f": 100e-6,
            "secondary_snubber": psfb["secondary_snubber"],
            "rectifier_model": psfb["rectifier_model"],
            "legacy_characterization": "The five explicitly legacy_rectifier_model cases retain the earlier generic1200V diode/RC alternatives; their failed design-target flags remain visible and are not qualification of the selected1700V part.",
            "control": {
                "voltage_kp": 2,
                "voltage_ki": 300,
                "current_damping_ohm": 10,
                "command_maximum": psfb["maximum_command_duty"],
            },
            "limits": "Linear coupled windings and assumed R/C/leakage only; no core loss/saturation, winding construction, ZVS, insulation, diode recovery or avalanche qualification.",
        },
        "grid": {
            "switch_ron_nominal_ohm": grid["switch_on_resistance_nominal_ohm"],
            "switch_ron_stress_ohm": grid["switch_on_resistance_stress_ohm"],
            "lcl": grid["lcl"],
            "current_kp_ohm": 25,
            "current_ki": 8000,
            "deadtime_block": "FunctionalRC turn-on delay and fast mathematical reset; not purchased driver components.250ns full cycles quantify RMS/power; fresh25ns state/phase-preserving replay quantifies gate gaps.",
            "dc_link_boundary": "The ideal420V source clamps link voltage; parallel940uF is omitted as mathematically redundant in BOTH coarse/fine bridge models. Actual dynamic940uF is tested in PSFB. No bridge link-energy/ripple validation.",
            "body_diode": {
                "model": "D(Is=2.4976474409956e-16,N=2,Rs=.04,Tnom=25) at TEMP25C",
                "sourced_point": "VSD2.8V typical at20A,VGS0,TC25C; ST DS14383 Rev2 p4 Table7",
                "analyst_fit": "N2 and Rs40mohm are declared shape assumptions; Is fits exactly the sourced20A point. Not a vendor nonlinear/recovery/thermal model.",
                "source": "https://www.st.com/resource/en/datasheet/sct040h65g3-7.pdf",
                "source_pdf_sha256": "0f38626754ef54c712fc3ad84c4f3a0cc7dd8dfe83562b328cd95d6b05459770",
            },
            "output_capacitance": {
                "per_device_f": 94e-12,
                "sourced_point": "Coss94pF typical at400V,f1MHz,VGS0; ST DS14383 Rev2 p3 Table4",
                "approximation": "Constant high-bias value per drain-source; does not reproduce nonlinear Qoss/Eoss, recovery, Miller coupling or thermal behavior.",
                "initial_state": "Coarse ideal precharged420V bus with each leg210V, all four Coss210V. Fresh replay preserves actual coarse leg voltages and each capacitor420-Vleg/Vleg.",
                "source": "https://www.st.com/resource/en/datasheet/sct040h65g3-7.pdf",
                "source_pdf_sha256": "0f38626754ef54c712fc3ad84c4f3a0cc7dd8dfe83562b328cd95d6b05459770",
            },
            "controller_matrix_scaling": "Virtual C1u/Bint.008/Rleak1e15 retains Ki8000 and1e9s leak time exactly; these are numerical control states, not purchased components.",
            "current_limit_command_rms_a": 11.36,
            "reference_ramp_s": 0.01,
            "control": "ContinuousPI+idealgridfeedforward+knownphase; noPLL/sampledcontroller/firmware/antiislanding detector.",
            "cascade_power_budget": "Derated16V case uses specified efficiency product as command assumption; the stages are not simulated as an interconnected inverter.",
        },
    }


def retain_native_trace(native, private):
    private.parent.mkdir(parents=True, exist_ok=True)
    with (
        native.open("rb") as source,
        private.open("wb") as destination,
        gzip.GzipFile(
            fileobj=destination, mode="wb", compresslevel=6, mtime=0
        ) as compressed,
    ):
        shutil.copyfileobj(source, compressed, length=1024 * 1024)
    metadata = {
        "path": str(private.relative_to(ROOT))
        if private.is_relative_to(ROOT)
        else str(private),
        "bytes": private.stat().st_size,
        "sha256": sha_file(private),
        "uncompressed_bytes": native.stat().st_size,
        "uncompressed_sha256": sha_file(native),
        "published": False,
    }
    native.unlink()
    return metadata


BRIDGE_STATE_FIELDS = (
    "leg_a_v",
    "leg_b_v",
    "converter_a",
    "grid_a",
    "cap_v",
    "control_integral_v",
    "delay_gah_v",
    "delay_gal_v",
    "delay_gbh_v",
    "delay_gbl_v",
)


def edge_checkpoint(spec, trace, source_hash):
    times = trace["time"]
    period = 1 / stage(spec, "grid-inverter")["switching_frequency_hz"]
    peak = max(range(len(times)), key=lambda i: abs(trace["converter_a"][i]))
    latest = max(0, bisect_right(times, times[-1] - 4 * period) - 1)
    index = min(latest, max(0, bisect_left(times, times[peak] - 2 * period)))
    b = trace["leg_b_v"][index]
    guesses = {
        "bus": 420.0,
        "a": trace["leg_a_v"][index],
        "b": b,
        "c": trace["filter_v"][index] + b,
        "cf": trace["cap_v"][index] + b,
        "grd": trace["grid_v"][index] + b,
    }
    return {
        "source_trace_sha256": source_hash,
        "source_sample_index": index,
        "absolute_start_s": times[index],
        "absolute_end_s": times[index] + 4 * period,
        "state": {name: trace[name][index] for name in BRIDGE_STATE_FIELDS},
        "node_guesses": guesses,
    }


def fresh_edge_replay(folder, spec, case, trace, tool, timeout, raw_root):
    checkpoint = edge_checkpoint(spec, trace, sha_file(folder / "native.tsv"))
    replay_case = {**case, "_edge": checkpoint}
    deck, config = bridge_deck(spec, replay_case)
    fine = folder / "fine-edge"
    fine.mkdir()
    (fine / "circuit.cir").write_text(deck)
    run = subprocess.run(
        [str(tool), "-b", "circuit.cir"],
        cwd=fine,
        capture_output=True,
        text=True,
        timeout=timeout,
        check=False,
    )
    log = run.stdout + "\n" + run.stderr
    (fine / "ngspice.log").write_text(log)
    require(
        run.returncode == 0
        and not re.search(
            r"(?im)(?:^Error[: ]|simulation(?:\(s\))? aborted|timestep too small|^fatal)",
            log,
        ),
        "Native fine-edge replay failed: " + log[-1200:],
    )
    actual = read_trace(fine / "native.tsv", config)
    errors = {
        name: abs(actual[name][0] - value)
        for name, value in checkpoint["state"].items()
    }
    require(
        all(
            error <= 0.002 * max(1, abs(checkpoint["state"][name]))
            for name, error in errors.items()
        ),
        "Fine native replay did not preserve the actual coarse conserved state",
    )
    private = retain_native_trace(
        fine / "native.tsv", raw_root / case["id"] / "fine-native.tsv.gz"
    )
    write_gzip_trace(
        folder / "edge-waveform.tsv.gz",
        list(actual),
        zip(*actual.values(), strict=True),
    )
    replay = {
        "checkpoint": checkpoint,
        "measurement": config,
        "private_adaptive_trace": private,
        "initial_state_absolute_errors": errors,
        "phase_equivalence": "Grid/controller time is local+absolute_start_s; carrierPWL is the identical original triangle with20ns top/bottom holds. Every conservedL/C/Coss/control/delay state comes from one exact coarse native sample.",
        "metric_scope": "Fresh25ns four-carrier-period worst-current inspection; not a full-cycle timing or physical driver qualification.",
    }
    return actual, replay


def checked_private_trace(raw, config):
    private = ROOT / raw["path"]
    require(
        private.is_file()
        and private.stat().st_size == raw["bytes"]
        and sha_file(private) == raw["sha256"],
        "Private native trace missing or modified; reproduce the recorded ngspice command",
    )
    digest, length = hashlib.sha256(), 0
    with gzip.open(private, "rb") as stream:
        while data := stream.read(1024 * 1024):
            digest.update(data)
            length += len(data)
            require(
                length <= 2 * 1024 * 1024 * 1024,
                "Native trace exceeds verification size bound",
            )
    require(
        length == raw["uncompressed_bytes"]
        and digest.hexdigest() == raw["uncompressed_sha256"],
        "Uncompressed native trace fingerprint differs",
    )
    return read_trace(private, config)


def resolution_convergence(report, output):
    by_id = {case["id"]: case for case in report["cases"]}
    coarse, reference = (
        by_id.get("bridge-220v-50hz"),
        by_id.get("bridge-220v-50hz-convergence-50ns"),
    )
    if not coarse or not reference:
        return None
    if coarse["status"] != "passed" or reference["status"] != "passed":
        return {"status": "failed", "reason": "Both actual baseline runs must succeed"}
    decks = [
        (output / case["files"]["deck"]).read_text().split(".control")[0]
        for case in [coarse, reference]
    ]
    require(
        decks[0] == decks[1],
        "Convergence reference changed an electrical component or controller, not only resolution",
    )
    comparisons = []
    for metric, bound, relative in [
        ("output_power_w", 0.01, True),
        ("input_power_w", 0.01, True),
        ("grid_rms_a", 0.01, True),
        ("power_factor", 0.001, False),
        ("current_phase_degrees", 1.0, False),
        ("residual_distortion_ratio", 0.01, False),
        ("converter_peak_a", 1.0, False),
    ]:
        actual, baseline = coarse["metrics"][metric], reference["metrics"][metric]
        error = (
            abs(actual - baseline) / abs(baseline)
            if relative
            else abs(actual - baseline)
        )
        comparisons.append(
            {
                "metric": metric,
                "coarse": actual,
                "reference": baseline,
                "error": error,
                "error_kind": "relative" if relative else "absolute",
                "bound": bound,
                "passed": error <= bound,
            }
        )
    return {
        "schema_version": 1,
        "kind": "native-resolution-convergence",
        "status": "passed" if all(item["passed"] for item in comparisons) else "failed",
        "source": report["source"],
        "tool_sha256": report["tool"]["sha256"],
        "electrical_deck_sha256": sha(decks[0].encode()),
        "coarse": {
            "case_id": coarse["id"],
            "maximum_step_s": coarse["measurement"]["maximum_step_s"],
            "raw": coarse["private_adaptive_trace"],
        },
        "reference": {
            "case_id": reference["id"],
            "maximum_step_s": reference["measurement"]["maximum_step_s"],
            "raw": reference["private_adaptive_trace"],
        },
        "comparisons": comparisons,
        "scope": "Functional switched-stage numerical screening. Residual distortion uses a1-percentage-point convergence band and is not tight standardizedTHD, EMI or grid-code evidence. Gate gaps use independent25ns replays in both cases.",
    }


def verify(output, spec_path=SPEC, executable=None, allow_partial=False):
    report = json.loads((output / "evidence.json").read_text())
    spec = json.loads(spec_path.read_text())
    require(
        report["kind"] == "ngspice-switching-reference-evidence"
        and report["schema_version"] == VERSION,
        "Unknown simulation evidence format",
    )
    require(
        report["status"] in ["passed", "partial"],
        "Native simulation evidence is failed or incomplete",
    )
    require(
        report["models"] == model_assumptions(spec),
        "Recorded model assumptions changed",
    )
    require(
        report["source"]["spec_sha256"] == sha(spec_path.read_bytes()),
        "Simulation specification changed; run ngspice again",
    )
    require(
        report["source"]["pipeline_sha256"] == sha(Path(__file__).read_bytes()),
        "Simulation executable changed; run ngspice again",
    )
    tool = Path(executable or report["tool"]["path"])
    require(
        tool.is_file() and sha(tool.read_bytes()) == report["tool"]["sha256"],
        "Simulation tool identity changed or is unavailable",
    )
    expected = {item["id"] for item in scenarios(spec)}
    actual = {item["id"] for item in report["cases"]}
    require(
        len(actual) == len(report["cases"]) and (allow_partial or actual == expected),
        "Simulation case coverage is incomplete",
    )
    require(
        report["status"] == ("partial" if actual != expected else "passed"),
        "Simulation evidence is failed or has an inconsistent completion status",
    )
    require(
        all(
            item["status"] == "passed"
            and item["checks"]
            and all(check["passed"] for check in item["checks"])
            for item in report["cases"]
        ),
        "A native simulation criterion failed",
    )
    indexed = set()
    for item in report["files"]:
        path = output / item["path"]
        require(
            path.resolve().is_relative_to(output.resolve())
            and item["path"] not in indexed,
            "Unsafe or duplicate simulation artifact path",
        )
        indexed.add(item["path"])
        require(
            path.is_file()
            and path.stat().st_size == item["bytes"]
            and sha(path.read_bytes()) == item["sha256"],
            "Simulation artifact changed or is missing: " + item["path"],
        )
    for case in report["cases"]:
        require(
            all(path in indexed for path in case["files"].values()),
            "A simulation case refers to unindexed evidence",
        )
        expected_case = next(
            item for item in scenarios(spec) if item["id"] == case["id"]
        )
        deck, config = make_deck(spec, expected_case)
        require(
            (output / case["files"]["deck"]).read_text() == deck,
            "Recorded simulation deck differs from current executable model",
        )
        require(
            case["parameters"]
            == {
                key: value
                for key, value in expected_case.items()
                if key not in ["id", "stage", "outcome"]
            }
            and case["expected_outcome"] == expected_case["outcome"]
            and case["stage"] == expected_case["stage"],
            "Simulation scenario parameters or fault classification changed",
        )
        raw = case["private_adaptive_trace"]
        require(
            raw["uncompressed_sha256"] == case["raw_trace_sha256"],
            "Native source trace identity differs",
        )
        actual_trace = checked_private_trace(raw, config)
        gate_trace = None
        if case["stage"] == "bridge":
            replay = case["edge_replay"]
            checkpoint = edge_checkpoint(spec, actual_trace, case["raw_trace_sha256"])
            require(
                checkpoint == replay["checkpoint"],
                "Fine checkpoint is not the exact recorded coarse native state",
            )
            fine_deck, fine_config = bridge_deck(
                spec, {**expected_case, "_edge": checkpoint}
            )
            require(
                fine_deck == (output / case["files"]["fine_deck"]).read_text()
                and fine_config == replay["measurement"],
                "Fine replay parameters/absolute stimulus phase differ from current model",
            )
            gate_trace = checked_private_trace(
                replay["private_adaptive_trace"], fine_config
            )
        observed = metrics(spec, expected_case, actual_trace, gate_trace)
        require(
            observed["metrics"] == case["metrics"]
            and observed["checks"] == case["checks"]
            and observed["status"] == case["status"],
            "Recorded metrics/checks disagree with actual native waveform",
        )
        require(
            json.loads((output / case["files"]["metrics"]).read_text()) == case,
            "Case metrics artifact differs from release evidence",
        )
    convergence = resolution_convergence(report, output)
    if not allow_partial or convergence:
        require(
            convergence
            and convergence["status"] == "passed"
            and json.loads((output / "resolution-convergence.json").read_text())
            == convergence,
            "Native full-cycle numerical convergence evidence is absent or differs",
        )
    return report


def run_case(target, spec, case, tool, timeout, raw_root):
    folder = target / "cases" / case["id"]
    folder.mkdir(parents=True)
    deck, config = make_deck(spec, case)
    (folder / "circuit.cir").write_text(deck)
    record = {
        "id": case["id"],
        "stage": case["stage"],
        "status": "failed",
        "expected_outcome": case["outcome"],
        "parameters": {
            key: value
            for key, value in case.items()
            if key not in ["id", "stage", "outcome"]
        },
        "measurement": config,
    }
    print("Running " + case["id"], flush=True)
    try:
        try:
            run = subprocess.run(
                [str(tool), "-b", "circuit.cir"],
                cwd=folder,
                capture_output=True,
                text=True,
                timeout=timeout,
                check=False,
            )
            log = run.stdout + "\n" + run.stderr
        except subprocess.TimeoutExpired as error:
            log = (
                (error.stdout or b"").decode(errors="replace")
                + "\n"
                + (error.stderr or b"").decode(errors="replace")
                + "\nNative ngspice timed out.\n"
            )
            (folder / "ngspice.log").write_text(log)
            raise ValueError("Native ngspice timed out: " + case["id"]) from error
        (folder / "ngspice.log").write_text(log)
        require(
            run.returncode == 0
            and not re.search(
                r"(?im)(?:^Error[: ]|simulation(?:\(s\))? aborted|timestep too small|^fatal|^error on line)",
                log,
            ),
            "Native ngspice failed: " + case["id"] + "\n" + log[-1600:],
        )
        trace = read_trace(folder / "native.tsv", config)
        record["measurement"] = dict(
            **config, actual_samples=len(next(iter(trace.values())))
        )
        record["measurement"]["published_sampling"] = published_audit(
            folder, trace, case, spec
        )
        gate_trace = None
        if case["stage"] == "bridge":
            gate_trace, replay = fresh_edge_replay(
                folder, spec, case, trace, tool, timeout, raw_root
            )
            record["edge_replay"] = replay
            sample = record["measurement"]["published_sampling"]
            sample["coarse_candidate_edge_window_s"] = sample["edge_window_s"]
            sample["edge_window_s"] = [gate_trace["time"][0], gate_trace["time"][-1]]
            sample["edge_absolute_window_s"] = [
                instant + replay["checkpoint"]["absolute_start_s"]
                for instant in sample["edge_window_s"]
            ]
            sample["edge_method"] = (
                "Fresh25ns ngspice replay from exact actual coarse L/C/controller/delay state and absolute stimulus phase; actual fine points, not interpolated coarse gaps."
            )
            record["measurement"]["metric_resolution"] = {
                "rms_power_phase": f"Full native grid cycles with {config['maximum_step_s']:.9g}s maximum solverstep",
                "deadtime_nonoverlap": "Fresh25ns worst-current four-carrier-period native replay plus all coarse sampled overlap checks",
                "converter_peak": "Maximum observed across coarse and fine native traces",
            }
        result = metrics(spec, case, trace, gate_trace)
        record.update(**result)
        preview_files(folder, trace, config)
    except (ValueError, FileNotFoundError) as error:
        record.update(
            status="failed",
            metrics={},
            checks=[
                {
                    "id": "native-execution",
                    "actual": str(error),
                    "passed": False,
                    "criterion": "ngspice must execute successfully and return a fresh complete finite waveform",
                }
            ],
        )
    if (folder / "native.tsv").exists():
        record["private_adaptive_trace"] = retain_native_trace(
            folder / "native.tsv", raw_root / case["id"] / "native.tsv.gz"
        )
        record["raw_trace_sha256"] = record["private_adaptive_trace"][
            "uncompressed_sha256"
        ]
        record["private_adaptive_trace"]["reproduce_command"] = (
            "python3 scripts/lab/neo-reference-simulate.py --case "
            + case["id"]
            + " --output dist/lab/neo-reference-reproduce/"
            + case["id"]
        )
    # Stable named roles allow consumers to inspect the exact evidence instead of guessing files.
    record["files"] = {
        name: f"cases/{case['id']}/{filename}"
        for name, filename in {
            "deck": "circuit.cir",
            "log": "ngspice.log",
            "waveform": "waveform.csv",
            "raw_waveform": "audit-waveform.tsv.gz",
            "edge_waveform": "edge-waveform.tsv.gz",
            "edge_stress": "edge-stress.tsv.gz",
            "fine_deck": "fine-edge/circuit.cir",
            "fine_log": "fine-edge/ngspice.log",
            "metrics": "metrics.json",
            "plot": "waveform.svg",
        }.items()
        if name == "metrics" or (folder / filename).exists()
    }
    write_json(folder / "metrics.json", record)
    print(case["id"] + ": " + record["status"], flush=True)
    return record, [
        file_entry(target, path) for path in sorted(folder.rglob("*")) if path.is_file()
    ]


def simulate(
    output=OUTPUT,
    spec_path=SPEC,
    executable=None,
    selected=None,
    timeout=240,
    raw_output=None,
    jobs=1,
):
    spec_bytes = spec_path.read_bytes()
    spec = json.loads(spec_bytes)
    require(spec["family_id"] == "neo-independent-2500", "Unsupported reference family")
    tool = Path(executable or shutil.which("ngspice") or "").resolve()
    if not tool.is_file() or not os.access(tool, os.X_OK):
        output.mkdir(parents=True, exist_ok=True)
        write_json(
            output / "evidence.json",
            {
                "schema_version": VERSION,
                "kind": "ngspice-switching-reference-evidence",
                "status": "failed",
                "executed_at": datetime.now(UTC).isoformat(),
                "error": "Installed ngspice is required; no numerical substitute is accepted",
                "source": {
                    "spec_sha256": sha(spec_bytes),
                    "pipeline_sha256": sha(Path(__file__).read_bytes()),
                },
                "tool": None,
                "cases": [],
                "files": [],
                "summary": {
                    "cases_executed": 0,
                    "required_cases": len(scenarios(spec)),
                    "checks_passed": 0,
                    "checks_total": 0,
                    "failed_cases": ["native-tool-unavailable"],
                },
            },
        )
        raise ValueError(
            "Installed ngspice is required; no numerical substitute is accepted"
        )
    version = subprocess.run(
        [str(tool), "--version"],
        capture_output=True,
        text=True,
        timeout=10,
        check=False,
    )
    require(
        version.returncode == 0 and "ngspice" in version.stdout.lower(),
        "ngspice version check failed",
    )
    all_cases = scenarios(spec)
    cases = [case for case in all_cases if selected is None or case["id"] in selected]
    require(
        cases and (selected is None or set(selected) == {case["id"] for case in cases}),
        "Unknown simulation case",
    )
    output.parent.mkdir(parents=True, exist_ok=True)
    work_root = ROOT / "dist/lab/neo-reference-work"
    work_root.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(
        prefix="neo-switching-", dir=work_root
    ) as temporary:
        target = Path(temporary)
        raw_root = (raw_output or ROOT / "dist/lab/neo-reference-raw") / target.name
        report = {
            "schema_version": VERSION,
            "kind": "ngspice-switching-reference-evidence",
            "status": "running",
            "executed_at": datetime.now(UTC).isoformat(),
            "tool": {
                "path": str(tool.resolve()),
                "version": version.stdout.strip(),
                "sha256": sha(tool.read_bytes()),
            },
            "source": {
                "spec_path": str(spec_path.relative_to(ROOT))
                if spec_path.is_relative_to(ROOT)
                else str(spec_path),
                "spec_sha256": sha(spec_bytes),
                "pipeline_sha256": sha(Path(__file__).read_bytes()),
                "design_revision": spec["design_revision"],
                "source_pdf_sha256": spec["source_basis"]["pdf_sha256"],
            },
            "scope": {
                "physical_validation": "not_performed",
                "engineering_approved": False,
                "manufacturing_ready": False,
                "stage_isolated": True,
                "integrated_inverter_validated": False,
                "digital_controller_validated": False,
                "grid_safety_validated": False,
                "limitations": [
                    "New independent circuit models; no manufacturer internal design or vendor semiconductor models.",
                    "Synthetic analytic PV curves and supplied MPP voltage references; no real PV data or executed P&O firmware.",
                    "PSFB linear coupled windings, assumed leakage/snubber/DC blocking and analog controller; no saturation, ZVS, winding/core loss or insulation qualification.",
                    "Hbridge ideal grid phase/source and analog PI; no PLL, digitaldelay, arbitrary grid impedance or island detection.",
                    "No parasitic layout, nonlinear device charge/recovery, thermal, EMI, surge, dielectric, leakage, grid-code or physical testing.",
                    "Stiff precharged stage boundaries do not prove full-system startup, link-energy balance or cascade efficiency.",
                ],
            },
            "cases": [],
            "files": [],
        }
        report["models"] = model_assumptions(spec)
        require(jobs in [1, 2, 4], "Use one, two or four independent ngspice workers")
        with ThreadPoolExecutor(max_workers=jobs) as executor:
            for record, files in executor.map(
                lambda case: run_case(target, spec, case, tool, timeout, raw_root),
                cases,
            ):
                report["cases"].append(record)
                report["files"] += files
        failed = [case["id"] for case in report["cases"] if case["status"] != "passed"]
        convergence = resolution_convergence(report, target)
        if convergence is not None:
            write_json(target / "resolution-convergence.json", convergence)
            report["files"].append(
                file_entry(target, target / "resolution-convergence.json")
            )
            if convergence["status"] != "passed":
                failed.append("resolution-convergence")
        if (output / "evidence.json").exists():
            previous_bytes = (output / "evidence.json").read_bytes()
            previous = json.loads(previous_bytes)
            if previous.get("status") == "failed":
                history = {
                    "schema_version": 1,
                    "kind": "superseded-native-design-failures",
                    "original_evidence_sha256": sha(previous_bytes),
                    "source": previous["source"],
                    "tool_sha256": previous["tool"]["sha256"]
                    if previous.get("tool")
                    else None,
                    "summary": previous.get("summary"),
                    "failed_cases": [
                        case for case in previous["cases"] if case["status"] != "passed"
                    ],
                    "scope": "Historical failed native models/timeouts are preserved as failures; their source identity is not rebound to this release.",
                }
                write_json(target / "design-iterations.json", history)
                report["files"].append(
                    file_entry(target, target / "design-iterations.json")
                )
        report["status"] = (
            "failed"
            if failed
            else "partial"
            if selected is not None and len(cases) != len(all_cases)
            else "passed"
        )
        report["summary"] = {
            "cases_executed": len(cases),
            "required_cases": len(all_cases),
            "checks_passed": sum(
                check["passed"] for case in report["cases"] for check in case["checks"]
            ),
            "checks_total": sum(len(case["checks"]) for case in report["cases"]),
            "expected_faults_detected": sum(
                case["status"] == "passed"
                and case["expected_outcome"] in ["fault_detected", "inhibited"]
                for case in report["cases"]
            ),
            "failed_cases": failed,
            "unselected_characterizations": [
                case["id"]
                for case in report["cases"]
                if case["expected_outcome"] == "characterize"
            ],
            "characterizations_failing_old_design_target": [
                case["id"]
                for case in report["cases"]
                if case["expected_outcome"] == "characterize"
                and not case["metrics"].get("rectifier_design_target_met", False)
            ],
        }
        (target / "README.md").write_text(
            "# Actual ngspice reference simulations\n\nRun `python3 scripts/lab/neo-reference-simulate.py --jobs 4` to execute every case freshly. One, two or four isolated workers are supported. `--check` verifies current specification/executable/tool/artifact fingerprints and recomputes metrics from the exact retained private adaptive traces; it does not rerun ngspice. Missing private originals require the recorded reproduction command.\n\nThese are stage-isolated ideal-switch engineering models, not manufacturer circuits or hardware qualification. Read evidence.json scope, models and every measurement boundary. Synthetic PV reference tracking is not executed MPPT firmware. Continuous analog PI/known grid phase is not digital control or PLL qualification.\n\nFull17-digit solver output is preserved only under ignored `dist/lab/neo-reference-raw/` with exact hashes and reproduction commands. Published `audit-waveform.tsv.gz` contains fixed-time linear interpolation of actual solver samples (10 significant signal digits); `edge-waveform.tsv.gz` and PSFB `edge-stress.tsv.gz` retain dense actual points near worst current and rectifier voltage. Small CSV/SVG previews subsample actual points. Fixed-time audit vectors can alias narrow switching pulses; exact power and all gate checks use the private adaptive originals. No artificial averaged replacement supplies native evidence.\n\nThe Hbridge adds a source-backed20A body-diode point fit and constant94pF high-bias Coss per device. Both are declared approximations, not a vendor nonlinear charge/thermal/recovery model. Coarse legs start symmetrically precharged210V; fine replay preserves actual leg capacitor states. The virtual PI-state rescaling preserves the identical loop gains.\n\nThe rectifier is a quasistatic10A forward-point fit with fixed high-bias capacitance, not a vendor nonlinear device/temperature model. The selected1700V candidate is checked against1400V modeled reverse transients. Five explicit legacy1200V/RC characterizations preserve rejected alternatives; successful characterization means data was produced, not that those alternatives meet the old voltage target. Snubber losses and pulse requirements are measured, and the assembly remains unqualified.\n\nFault/inhibit cases pass only when the injected fault is observed. This does not make the faulty circuit an operating design or prove fault detection. No integrated full-system startup, cascade efficiency, arbitrary-grid/digital-loop stability, EMI, thermal, insulation, anti-islanding or physical safety qualification is established. Engineering approval and manufacturing readiness remain false.\n"
        )
        report["files"].append(file_entry(target, target / "README.md"))
        write_json(target / "evidence.json", report)
        if output.exists():
            require(
                (output / "evidence.json").is_file(),
                "Refusing to replace a directory not owned by the simulation generator",
            )
            shutil.rmtree(output)
        shutil.copytree(target, output)
        require(not failed, "Native simulation criteria failed: " + ", ".join(failed))
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--spec", type=Path, default=SPEC)
    parser.add_argument("--output", type=Path, default=OUTPUT)
    parser.add_argument("--ngspice")
    parser.add_argument("--case", action="append", dest="selected")
    parser.add_argument("--timeout", type=int, default=240)
    parser.add_argument("--jobs", type=int, choices=[1, 2, 4], default=1)
    parser.add_argument(
        "--raw-output",
        type=Path,
        help="Private full adaptive traces; default ignored dist/lab/neo-reference-raw",
    )
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    try:
        if args.check:
            report = verify(args.output.resolve(), args.spec.resolve(), args.ngspice)
            print(
                "Verified current native simulation evidence: "
                + str(report["summary"]["cases_executed"])
                + " cases"
            )
        else:
            report = simulate(
                args.output.resolve(),
                args.spec.resolve(),
                args.ngspice,
                args.selected,
                args.timeout,
                args.raw_output.resolve() if args.raw_output else None,
                args.jobs,
            )
            print(json.dumps(report["summary"]))
    except (ValueError, FileNotFoundError, subprocess.TimeoutExpired) as error:
        print(str(error), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
