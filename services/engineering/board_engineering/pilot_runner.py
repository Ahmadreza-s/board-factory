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
from .pilot_model import check_rules, library


def native(command, *, out, name, timeout=300, cwd=None):
    from common import run

    return run(command, cwd=cwd, timeout=timeout, log=out / "logs" / (name + ".log"))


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
            "F.Cu,B.Cu,Edge.Cuts,F.Silkscreen",
            "--output",
            pcb_preview,
            source,
        ],
        out=out,
        name="pcb-svg",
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


def simulate(out, design, spec, root=ROOT):
    from common import require

    folder = out / "simulation"
    folder.mkdir()
    data, _ = library(root)
    parts = {p.reference: p for p in design.parts}
    by_mpn = {p["mpn"]: p for p in data["parts"].values() if p["mpn"]}
    nominal = []
    maximum = []
    envelopes = []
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
CLOAD adc 0 10p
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
                [require("ngspice"), "-b", stem + ".cir"],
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
            expected = 1 / (2 * math.pi * (r + rs) * (c + 1e-11))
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
    pull_part = by_mpn[parts["R3"].manufacturer_part_number]
    pull_max = pull_part["nominal"] * (1 + pull_part["tolerance"])
    deck = f"""Board Factory I2C rise model at worst pull-up tolerance, 100 pF bus
VSUPPLY supply 0 3.3
RPULL supply bus {pull_max:.12g}
CBUS bus 0 100p IC=0
.control
set noaskquit
tran 1n 5u uic
meas tran t30 when v(bus)=0.99 rise=1
meas tran t70 when v(bus)=2.31 rise=1
let rise = t70-t30
print rise
wrdata i2c-rise.tsv v(bus)
quit
.endc
.end
"""
    (folder / "i2c.cir").write_text(deck)
    response = native(
        [require("ngspice"), "-b", "i2c.cir"],
        out=out,
        name="i2c-simulation",
        cwd=folder,
    )
    rise = measurement(response["output"], "rise")
    if not 0 < rise < 1e-6 or abs(rise / (0.84729786 * pull_max * 100e-12) - 1) > 0.005:
        raise ValueError(
            "I2C model violates rise-time limits or independent calculation"
        )
    result = {
        "status": "passed",
        "cutoff_hz": nominal,
        "maximum_adc_v": max(maximum),
        "i2c_rise_s": rise,
        "tolerance_envelopes": envelopes,
        "model_scope": "Passive sensor RC/static input and I2C pull-up RC only; no ADC switching, regulator, firmware, transmission-line or physical accuracy simulation",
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
