"""Native tool adapter for the supported prompt-to-STM32 pipeline."""

import itertools
import json
import math
import re
import shutil

from .config import ROOT, digest, file_hash, write_json
from .intake import assess
from .models import EngineeringDesign, PromptRequest
from .pilot_evidence import dependency_hashes, native_findings, verify_readback
from .pilot_layout import measure_layout
from .pilot_model import check_rules, library


def native(command, *, out, name, timeout=300, cwd=None, env=None):
    from common import run

    return run(
        command, cwd=cwd, timeout=timeout, log=out / "logs" / (name + ".log"), env=env
    )


def preflight(out):
    from common import require
    from doctor import COMMANDS, inspect_tools

    result = inspect_tools([name for name in COMMANDS if name != "openocd"])
    for name, args, expected in [
        (
            "kicad-python",
            ["-c", "import pcbnew; print(pcbnew.GetBuildVersion())"],
            "10.0.8",
        ),
        (
            "freerouting",
            ["--help", "--usage_and_diagnostic_data.disable_analytics=true"],
            "2.6.0",
        ),
        ("cc", ["--version"], "clang"),
    ]:
        try:
            executable = require(name)
            response = native(
                [executable, *args], out=out, name="version-" + name, timeout=30
            )
            result["tools"][name] = {
                "path": executable,
                "available": expected in response["output"],
                "version_output": response["output"],
            }
        except RuntimeError as error:
            result["tools"][name] = {"available": False, "error": str(error)}
    result["ready"] = all(tool["available"] for tool in result["tools"].values())
    write_json(out / "toolchain.json", result)
    if not result["ready"]:
        raise RuntimeError(
            "Unavailable or incompatible tools: "
            + ", ".join(
                name for name, tool in result["tools"].items() if not tool["available"]
            )
            + ". Run engineering:bootstrap, engineering:bootstrap-routing and engineering:doctor"
        )
    return {
        "status": "passed",
        "scope": "Pinned KiCad Python, native Freerouting and compilation/simulation executables",
    }


def generate(out, design, root=ROOT):
    from common import require

    from .review import assert_fresh_native_output

    assert_fresh_native_output(out)
    folder = out / "electronics"
    folder.mkdir()
    shutil.copytree(root / "engineering/library/v1", folder / "lib")
    native(
        [
            require("kicad-python"),
            root / "scripts/engineering/pilot_native.py",
            "generate",
            out / "design.json",
            folder / "lib",
            folder,
        ],
        out=out,
        name="author-kicad",
    )
    write_json(out / "dependencies.json", dependency_hashes(design))
    trace = []
    for requirement in design.requirements:
        refs = (
            ["U2", "J1", "C1", "C2", "C3", "C4", "C5", "C6"]
            if requirement.id == "REQ-POWER"
            else [
                p.reference
                for p in design.parts
                if p.reference.startswith(("R8", "R9", "C8", "C9", "J6", "J7"))
            ]
            if requirement.id in ("REQ-RC", "REQ-ADC")
            else ["U1", "J3", "R3", "R4"]
            if requirement.id == "REQ-I2C"
            else ["U1"]
        )
        trace.append(
            {
                "requirement_id": requirement.id,
                "block": "power"
                if requirement.id == "REQ-POWER"
                else "analog"
                if requirement.id in ("REQ-RC", "REQ-ADC")
                else "firmware"
                if requirement.id.startswith("REQ-FW")
                else "system",
                "terminals": [
                    {"reference": p.reference, "pin": pin.number, "net": pin.net}
                    for p in design.parts
                    if p.reference in refs
                    for pin in p.pins
                    if pin.net
                ],
                "tests": requirement.test_ids,
                "artifacts": [
                    "design.json",
                    "verification/readback.json",
                    "requirement-coverage.json",
                ]
                + (
                    [
                        "firmware/hardware-contract.json",
                        "firmware/verification.json",
                        "firmware/host-tests/results.json",
                        "firmware/reproducibility.json",
                        "firmware/memory.json",
                    ]
                    if requirement.id.startswith("REQ-FW")
                    else [
                        "bench/BRINGUP.md",
                        "bench/custom_pcb.record.json",
                        "bench/development_board.record.json",
                    ]
                    if requirement.id == "REQ-PHYSICAL"
                    else []
                ),
            }
        )
    write_json(out / "traceability.json", trace)
    return {
        "status": "passed",
        "part_count": len(design.parts),
        "revision": design.revision,
        "pcb_layers": 2,
    }


def check_native(out, folder, label):
    from common import require

    report = out / "verification" / label
    report.mkdir(parents=True, exist_ok=True)
    for kind, arguments in [("erc", ["sch", "erc"]), ("drc", ["pcb", "drc"])]:
        extension = ".kicad_sch" if kind == "erc" else ".kicad_pcb"
        extra = (
            []
            if kind == "erc"
            else ["--schematic-parity", "--refill-zones", "--save-board"]
        )
        native(
            [
                require("kicad-cli"),
                *arguments,
                "--format",
                "json",
                "--severity-all",
                *extra,
                "--output",
                report / (kind + ".json"),
                folder / ("sensor-control" + extension),
            ],
            out=out,
            name=label + "-" + kind,
        )
    return native_findings(report / "erc.json"), native_findings(report / "drc.json")


def export_design(out, design, root=ROOT):
    from common import require
    from verification import verify_drill_outputs

    folder = out / "electronics"
    source = folder / "sensor-control.kicad_pcb"
    initial_erc, initial_drc = check_native(out, folder, "unrouted")
    initial_board_report = json.loads(
        (out / "verification/unrouted/drc.json").read_text()
    )
    if (
        initial_erc["errors"]
        or any(f["severity"] == "error" for f in initial_board_report["violations"])
        or initial_drc["parity_issues"]
    ):
        raise ValueError(
            "Unrouted template has a non-routing ERC/DRC/parity defect; see verification/unrouted"
        )
    repairs = []
    (out / "routing").mkdir()
    baseline = out / "routing/unrouted.kicad_pcb"
    shutil.copyfile(source, baseline)
    profile = json.loads((root / "engineering/pilot-profile.json").read_text())
    for index, passes in enumerate(profile["repair"]["max_passes"]):
        shutil.copyfile(baseline, source)
        repair = out / "routing" / f"repair-{index + 1}"
        repair.mkdir(parents=True)
        dsn, session = repair / "board.dsn", repair / "routed.ses"
        native(
            [
                require("kicad-python"),
                root / "scripts/engineering/pilot_native.py",
                "dsn",
                source,
                dsn,
            ],
            out=out,
            name=f"dsn-{index}",
        )
        native(
            [
                require("freerouting"),
                "-de",
                str(dsn)
                + "+"
                + str(folder / "sensor-control.kicad_pro")
                + "+"
                + str(source),
                "-do",
                session,
                "--router.max_threads=2",
                f"--router.autorouter.max_passes={passes}",
                "--router.optimizer.enabled=false",
                "--usage_and_diagnostic_data.disable_analytics=true",
                "--user_data_path=" + str(repair / "user-data"),
            ],
            out=out,
            name=f"route-{index}",
        )
        if not session.is_file() or session.stat().st_size == 0:
            raise RuntimeError("Freerouting returned without a routing session")
        native(
            [
                require("kicad-python"),
                root / "scripts/engineering/pilot_native.py",
                "import",
                source,
                session,
                repair / "candidate.kicad_pcb",
            ],
            out=out,
            name=f"import-{index}",
        )
        # A candidate is checked next to its matching schematic/project; no stale
        # checked board is published as the final manufacturing source.
        shutil.copyfile(repair / "candidate.kicad_pcb", source)
        erc, drc = check_native(out, folder, f"repair-{index + 1}")
        shutil.copyfile(source, repair / "candidate.kicad_pcb")
        record = {
            "number": index + 1,
            "action": "Reroute identical model/netlist",
            "max_passes": passes,
            "input_model_hash": digest(design.model_dump(mode="json")),
            "before_unconnected": initial_drc["unconnected"]
            if index == 0
            else repairs[-1]["unconnected"],
            "errors": erc["errors"] + drc["errors"],
            "unconnected": drc["unconnected"],
            "parity_issues": drc["parity_issues"],
            "invalidated": ["pcb-checks", "manufacturing", "board-preview", "package"],
            "rerun": ["native-erc", "native-drc", "schematic-parity"],
            "candidate_sha256": file_hash(source),
        }
        repairs.append(record)
        write_json(
            out / "repair-history.json",
            {
                "max_attempts": 3,
                "original_unconnected": initial_drc["unconnected"],
                "attempts": repairs,
                "rules_relaxed": False,
            },
        )
        if (
            not record["errors"]
            and not record["unconnected"]
            and not record["parity_issues"]
        ):
            break
    else:
        raise RuntimeError(
            "Bounded routing repair exhausted; incomplete copper cannot produce a successful design"
        )
    netlist = out / "verification/schematic.net"
    native(
        [
            require("kicad-cli"),
            "sch",
            "export",
            "netlist",
            "--format",
            "kicadxml",
            "--output",
            netlist,
            folder / "sensor-control.kicad_sch",
        ],
        out=out,
        name="netlist",
    )
    readback = verify_readback(design, source, netlist, root)
    repairs[-1]["rerun"].append("model-readback")
    write_json(
        out / "repair-history.json",
        {
            "max_attempts": 3,
            "original_unconnected": initial_drc["unconnected"],
            "attempts": repairs,
            "rules_relaxed": False,
        },
    )
    write_json(out / "verification/readback.json", readback)
    write_json(out / "board-geometry.json", readback["geometry"])
    layout_readback = out / "verification/native-layout-readback.json"
    native(
        [
            require("kicad-python"),
            root / "scripts/engineering/pilot_native.py",
            "inspect",
            source,
            layout_readback,
        ],
        out=out,
        name="layout-native-readback",
    )
    layout = measure_layout(
        design,
        json.loads(layout_readback.read_text()),
        source,
        folder / "sensor-control.kicad_sch",
    )
    write_json(out / "verification/layout-quality.json", layout)
    if layout["failures"]:
        raise ValueError(
            "Native layout quality failed: " + "; ".join(layout["failures"])
        )
    layout_summary = {
        "status": layout["status"],
        "policy_id": layout["policy_id"],
        "evidence": "verification/layout-quality.json",
        "source_pcb_sha256": layout["source_pcb_sha256"],
        "minimum_courtyard_gap_mm": layout["placement"]["minimum_courtyard_gap_mm"],
        **layout["routing"],
    }
    manufacturing = out / "manufacturing"
    manufacturing.mkdir()
    native(
        [
            require("kicad-cli"),
            "sch",
            "export",
            "bom",
            "--fields",
            "Reference,Value,Footprint,MPN,QUANTITY",
            "--labels",
            "Reference,Value,Footprint,MPN,Quantity",
            "--output",
            manufacturing / "bom.csv",
            folder / "sensor-control.kicad_sch",
        ],
        out=out,
        name="bom",
    )
    native(
        [
            require("kicad-cli"),
            "sch",
            "export",
            "svg",
            "--output",
            out / "preview/schematic",
            folder / "sensor-control.kicad_sch",
        ],
        out=out,
        name="schematic-svg",
    )
    from pilot_schematic import write_layout_index

    write_layout_index(
        design.model_dump(mode="json"),
        folder / "sensor-control.kicad_sch",
        out / "preview/schematic/sensor-control.svg",
        out / "preview/schematic/layout.json",
    )
    native(
        [
            require("kicad-cli"),
            "pcb",
            "export",
            "gerbers",
            "--layers",
            "F.Cu,B.Cu,F.Mask,B.Mask,F.Silkscreen,B.Silkscreen,F.Paste,B.Paste,Edge.Cuts",
            "--use-drill-file-origin",
            "--output",
            manufacturing / "gerbers",
            source,
        ],
        out=out,
        name="gerbers",
    )
    native(
        [
            require("kicad-cli"),
            "pcb",
            "export",
            "drill",
            "--format",
            "excellon",
            "--excellon-units",
            "mm",
            "--excellon-zeros-format",
            "decimal",
            "--excellon-separate-th",
            "--drill-origin",
            "plot",
            "--output",
            manufacturing / "drill",
            source,
        ],
        out=out,
        name="drill",
    )
    native(
        [
            require("kicad-cli"),
            "pcb",
            "export",
            "pos",
            "--format",
            "csv",
            "--units",
            "mm",
            "--use-drill-file-origin",
            "--output",
            manufacturing / "positions.csv",
            source,
        ],
        out=out,
        name="positions",
    )
    pcb_preview = out / "preview/pcb/sensor-control.svg"
    pcb_preview.parent.mkdir(parents=True, exist_ok=True)
    # Use an isolated native KiCad plot theme. It changes plotting colours only;
    # no source board/SVG objects are hidden, rewritten or illustrated in code.
    # The official 10.0 colour-settings directory is version-specific.
    plot_settings = out / "preview/kicad-settings"
    plot_colors = plot_settings / "10.0/colors"
    plot_colors.mkdir(parents=True)
    shutil.copyfile(
        root / "scripts/engineering/preview-theme.json",
        plot_colors / "onyxun-inspection.json",
    )
    for name, layers, target, mirror in [
        ("pcb-svg", "F.Cu,F.Silkscreen,Edge.Cuts", pcb_preview, False),
        (
            "pcb-back-svg",
            "B.Cu,B.Mask,B.Fab,B.Silkscreen,Edge.Cuts",
            pcb_preview.with_name("sensor-control-back.svg"),
            True,
        ),
    ]:
        native(
            [
                require("kicad-cli"),
                "pcb",
                "export",
                "svg",
                "--mode-single",
                "--page-size-mode",
                "2",
                "--exclude-drawing-sheet",
                "--layers",
                layers,
                "--theme",
                "onyxun-inspection",
                *(["--mirror"] if mirror else []),
                "--output",
                target,
                source,
            ],
            out=out,
            name=name,
            env={"KICAD_CONFIG_HOME": str(plot_settings)},
        )
    if not pcb_preview.is_file() or not list((out / "preview/schematic").glob("*.svg")):
        raise ValueError("Native KiCad preview export is incomplete")
    drill = verify_drill_outputs(manufacturing / "drill", readback["geometry"])
    write_json(out / "verification/drill-readback.json", drill)
    write_json(
        out / "verification/native-summary.json",
        {
            "erc": erc,
            "drc": drc,
            "pinmap": {k: v for k, v in readback.items() if k != "geometry"},
            "drill_readback": drill,
            "layout_quality": layout_summary,
        },
    )
    return {
        "status": "passed_with_warnings"
        if erc["warnings"] + drc["warnings"]
        else "passed",
        "erc": erc,
        "drc": drc,
        "pinmap": {k: v for k, v in readback.items() if k != "geometry"},
        "drill_readback": drill,
        "repair_attempts": len(repairs),
        "layout_quality": layout_summary,
    }


def measurement(output, name):
    match = re.search(
        r"^\s*" + re.escape(name) + r"\s*=\s*([+-]?[\d.]+(?:e[+-]?\d+)?)",
        output,
        re.MULTILINE | re.IGNORECASE,
    )
    if not match or not math.isfinite(float(match[1])):
        raise ValueError(f"ngspice did not produce a finite {name} measurement")
    return float(match[1])


# ST DS9773 Rev 5, ADC electrical characteristics. Use the specified maximum
# switch resistance, sample capacitance and clock as the modeled corner.
ADC_SWITCH_OHM = 1000
ADC_HOLD_F = 8e-12
ADC_CLOCK_HZ = 14_000_000
ADC_SAMPLE_CYCLES = 239.5
ADC_VDDA_V = 3.3
ADC_SAMPLE_S = ADC_SAMPLE_CYCLES / ADC_CLOCK_HZ
ADC_HALF_LSB_V = ADC_VDDA_V / (2 * 4096)
ADC_PIN_PARASITIC_F = 10e-12


def adc_retained_fraction(series_ohm, filter_f):
    # Two-capacitor linear solution for an initially settled filter followed by
    # a hold capacitor connected with its initial voltage at the opposite rail.
    input_rate = 1 / (series_ohm * filter_f)
    switch_rate = 1 / (ADC_SWITCH_OHM * filter_f)
    hold_rate = 1 / (ADC_SWITCH_OHM * ADC_HOLD_F)
    rate_sum = input_rate + switch_rate + hold_rate
    rate_product = input_rate * hold_rate
    fast = (rate_sum + math.sqrt(rate_sum**2 - 4 * rate_product)) / 2
    slow = rate_product / fast
    slow_weight = (fast - hold_rate) / (fast - slow)
    return slow_weight * math.exp(-slow * ADC_SAMPLE_S) + (1 - slow_weight) * math.exp(
        -fast * ADC_SAMPLE_S
    )


def simulate_adc_sample(out, folder, executable, stem, r, c, rs, spec):
    item = stem + "-sample-hold"
    total_r = r + rs
    total_c = c + ADC_PIN_PARASITIC_F
    low, high = spec.adc_min_v, spec.adc_max_v
    deck = f"""Board Factory sample-and-hold settling: {stem}
* Time zero closes an ideal ADC switch. The source/filter is already settled.
* The hold capacitor starts at the opposite reference rail in each direction.
VHIGH high 0 {high:.16g}
VLOW low 0 {low:.16g}
RFHI high adc_hi {total_r:.16g}
RFLO low adc_lo {total_r:.16g}
CFHI adc_hi 0 {total_c:.16g} IC={high:.16g}
CFLO adc_lo 0 {total_c:.16g} IC={low:.16g}
RSHI adc_hi hold_hi {ADC_SWITCH_OHM}
RSLO adc_lo hold_lo {ADC_SWITCH_OHM}
CSHI hold_hi 0 {ADC_HOLD_F} IC=0
CSLO hold_lo 0 {ADC_HOLD_F} IC={ADC_VDDA_V}
.control
set noaskquit
tran 10n {ADC_SAMPLE_S * 1.01:.16g} uic
let rise_error = v(high) - v(hold_hi)
let fall_error = v(hold_lo) - v(low)
meas tran rise_v FIND rise_error AT={ADC_SAMPLE_S:.16g}
meas tran fall_v FIND fall_error AT={ADC_SAMPLE_S:.16g}
quit
.endc
.end
"""
    (folder / (item + ".cir")).write_text(deck)
    response = native([executable, "-b", item + ".cir"], out=out, name=item, cwd=folder)
    result = [measurement(response["output"], key) for key in ("rise_v", "fall_v")]
    fraction = adc_retained_fraction(total_r, total_c)
    expected = [high * fraction, (ADC_VDDA_V - low) * fraction]
    # Allow for ngspice transient interpolation and printed measurement precision.
    if any(
        not math.isclose(value, model, abs_tol=1e-8, rel_tol=0.005)
        for value, model in zip(result, expected, strict=True)
    ):
        raise ValueError(
            f"ADC settling simulation disagrees with linear analysis: {stem}"
        )
    return {
        "rise_error_v": abs(result[0]),
        "fall_error_v": abs(result[1]),
        "analytical_rise_error_v": expected[0],
        "analytical_fall_error_v": expected[1],
        "max_error_v": max(map(abs, result)),
        "deck": f"simulation/{item}.cir",
    }


def simulate_i2c_rise(out, folder, executable, pull_max, load_pf):
    stem = "i2c" if load_pf == 100 else f"i2c-{load_pf}pf"
    waveform = "i2c-rise" if load_pf == 100 else f"{stem}-rise"
    deck = f"""Board Factory I2C rise model at worst pull-up tolerance, {load_pf} pF bus
VSUPPLY supply 0 3.3
RPULL supply bus {pull_max:.12g}
CBUS bus 0 {load_pf}p IC=0
.control
set noaskquit
tran 1n 5u uic
meas tran t30 when v(bus)=0.99 rise=1
meas tran t70 when v(bus)=2.31 rise=1
let rise = t70-t30
print rise
wrdata {waveform}.tsv v(bus)
quit
.endc
.end
"""
    (folder / (stem + ".cir")).write_text(deck)
    response = native(
        [executable, "-b", stem + ".cir"],
        out=out,
        name=stem + "-simulation",
        cwd=folder,
    )
    rise = measurement(response["output"], "rise")
    expected = math.log(0.7 / 0.3) * pull_max * load_pf * 1e-12
    if not math.isclose(rise, expected, rel_tol=0.005):
        raise ValueError(f"I2C rise disagrees with RC calculation at {load_pf} pF")
    return {
        "capacitance_pf": load_pf,
        "rise_s": rise,
        "within_declared_bus_capacitance": load_pf <= 100,
        "below_rise_limit": rise < 1e-6,
    }


def simulate(out, design, spec, root=ROOT):
    from common import require

    folder = out / "simulation"
    folder.mkdir()
    data, _ = library(root)
    parts = {p.reference: p for p in design.parts}
    by_mpn = {p["mpn"]: p for p in data["parts"].values() if p["mpn"]}
    executable = require("ngspice")
    nominal = []
    maximum = []
    envelopes = []
    settling = []
    for index in range(spec.adc_channels):
        resistor = by_mpn[parts[f"R{8 + index}"].manufacturer_part_number]["nominal"]
        capacitor = by_mpn[parts[f"C{8 + index}"].manufacturer_part_number]["nominal"]
        variants = [
            ("nominal", resistor, capacitor, 0),
            *[
                (f"r{rt}_c{ct}_s{sr}", resistor * (1 + rt), capacitor * (1 + ct), sr)
                for rt, ct, sr in itertools.product(
                    (-0.01, 0.01), (-0.1, 0.1), (0, 100)
                )
            ],
        ]
        observations = []
        for label, r, c, rs in variants:
            stem = f"adc{index}-{label}"
            deck = f"""Board Factory supported sensor RC: {stem}
* Declared behavioral MCU input: 1 GOhm leakage and static 10 pF.
VINPUT source 0 DC {spec.adc_max_v:.12g} AC 1
RSOURCE source sensor {rs if rs else 1e-6:.12g}
RFILTER sensor adc {r:.12g}
CFILTER adc 0 {c:.12g}
RLOAD adc 0 1G
CLOAD adc 0 {ADC_PIN_PARASITIC_F:.12g}
.control
set noaskquit
op
print v(adc)
ac dec 150 1 1000000
let gain = mag(v(adc))
meas ac cutoff when gain=0.707106781187 fall=1
wrdata {stem}.tsv gain
quit
.endc
.end
"""
            (folder / (stem + ".cir")).write_text(deck)
            response = native(
                [executable, "-b", stem + ".cir"],
                out=out,
                name=stem,
                cwd=folder,
            )
            if re.search(
                r"(?:^|\n)(?:error:|fatal error|.*timestep too small)",
                response["output"],
                re.IGNORECASE,
            ):
                raise ValueError("ngspice reported a simulation failure")
            cutoff = measurement(response["output"], "cutoff")
            voltage = measurement(response["output"], "v(adc)")
            expected = 1 / (2 * math.pi * (r + rs) * (c + ADC_PIN_PARASITIC_F))
            if (
                abs(cutoff / expected - 1) > 0.003
                or not 0 <= voltage <= spec.adc_max_v + 1e-8
            ):
                raise ValueError(
                    "Sensor simulation disagrees with independent RC/input-range calculations"
                )
            observations.append(
                {
                    "case": label,
                    "resistance_ohm": r,
                    "capacitance_f": c,
                    "source_ohm": rs,
                    "cutoff_hz": cutoff,
                    "adc_v": voltage,
                    "sample_hold": simulate_adc_sample(
                        out, folder, executable, stem, r, c, rs, spec
                    ),
                }
            )
            if label == "nominal":
                nominal.append(cutoff)
                maximum.append(voltage)
                if abs(cutoff / spec.cutoff_hz - 1) > spec.cutoff_tolerance_pct / 100:
                    raise ValueError(
                        "Nominal cutoff does not meet the accepted requirement"
                    )
        envelopes.append(
            {
                "channel": index,
                "minimum_hz": min(v["cutoff_hz"] for v in observations),
                "maximum_hz": max(v["cutoff_hz"] for v in observations),
                "cases": observations,
            }
        )
        worst = max(observations, key=lambda case: case["sample_hold"]["max_error_v"])
        worst_error = worst["sample_hold"]["max_error_v"]
        settling.append(
            {
                "channel": index,
                "worst_case": worst["case"],
                "worst_error_v": worst_error,
                "above_half_lsb": worst_error > ADC_HALF_LSB_V,
            }
        )
    pull_part = by_mpn[parts["R3"].manufacturer_part_number]
    pull_max = pull_part["nominal"] * (1 + pull_part["tolerance"])
    i2c_loads = {
        pf: simulate_i2c_rise(out, folder, executable, pull_max, pf)
        for pf in (50, 100, 200, 400)
    }
    declared_bus = i2c_loads[100]
    if not declared_bus["below_rise_limit"]:
        raise ValueError("The declared 100 pF I2C model violates the rise-time limit")
    result = {
        "status": "passed",
        "cutoff_hz": nominal,
        "maximum_adc_v": max(maximum),
        "i2c_rise_s": declared_bus["rise_s"],
        "i2c_bus_loads": list(i2c_loads.values()),
        "tolerance_envelopes": envelopes,
        "adc_sample_hold": {
            "kind": "behavioral_model",
            "clock_hz": ADC_CLOCK_HZ,
            "sample_cycles": ADC_SAMPLE_CYCLES,
            "sample_s": ADC_SAMPLE_S,
            "switch_ohm": ADC_SWITCH_OHM,
            "sample_capacitance_f": ADC_HOLD_F,
            "assumed_pin_parasitic_f": ADC_PIN_PARASITIC_F,
            "half_lsb_v": ADC_HALF_LSB_V,
            "channels": settling,
            "reference": "STMicroelectronics DS9773 Rev 5, ADC characteristics",
            "scope": "One sampling window, initially settled input, and prior hold voltage at the opposite rail. Half an LSB is an advisory settling benchmark. The model omits switch charge injection, ADC conversion errors, noise, supply variation and physical accuracy.",
        },
        "model_scope": "Passive sensor RC, bounded ADC sample-and-hold, and I2C pull-up RC. Regulator dynamics, firmware execution, transmission-line behavior, and physical accuracy require separate evidence.",
    }
    write_json(folder / "verification.json", result)
    return result


def build_firmware(out, design, spec, tools, root=ROOT):
    from .pilot_firmware import build

    return build(out, design, spec, tools, root)


def execute(stage, inputs, out, bundle, tools):
    request = PromptRequest.model_validate(bundle["request"]["prompt_request"])
    assessment = assess(request, inputs)
    if (
        assessment.status != "ready"
        or assessment.design.model_dump(mode="json") != bundle["request"]["design"]
    ):
        raise ValueError(
            "Frozen prompt/model no longer satisfies the reviewed synthesis boundary"
        )
    design = EngineeringDesign.model_validate(bundle["request"]["design"])
    spec = assessment.spec
    if stage == "validate":
        write_json(out / "design.json", design.model_dump(mode="json"))
        write_json(out / "intake.json", assessment.model_dump(mode="json"))
        write_json(out / "source-brief.json", request.model_dump(mode="json"))
        return {
            "status": "passed",
            "scope": "Prompt provenance, supported constraints, pin plan and exact model agree",
        }
    if stage == "preflight":
        return preflight(out)
    if stage == "synthesis":
        return generate(out, design, inputs)
    if stage == "rules":
        return check_rules(design, spec, inputs)
    if stage == "native_design":
        from .review import capture_native_baseline

        result = export_design(out, design, inputs)
        result["baseline"] = capture_native_baseline(
            out, design.revision, digest(bundle)
        )
        return result
    if stage in ("simulation", "firmware", "mechanics"):
        from .review import assert_native_unchanged

        native_result = json.loads((out / "stage-native_design.json").read_text())
        assert_native_unchanged(
            out, design.revision, digest(bundle), native_result["baseline"]["sha256"]
        )
    if stage == "simulation":
        return simulate(out, design, spec, inputs)
    if stage == "firmware":
        return build_firmware(out, design, spec, tools, inputs)
    if stage == "mechanics":
        from .pilot_mechanics import build

        return build(out, design, spec, tools, inputs)
    raise ValueError("Unknown supported-pilot stage")
