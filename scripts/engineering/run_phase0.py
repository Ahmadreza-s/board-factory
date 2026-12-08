"""Run the fixed STM32 reference through real engineering tools and retain evidence."""

import argparse
import csv
import html
import json
import math
import re
import shutil
import sys
import uuid
import zipfile
from datetime import UTC, datetime

from common import REFERENCE, ROOT, TOOLS, read_json, require, run, sha256, write_json
from doctor import inspect_tools
from kicad_data import board_info, prepare_library_tables
from verification import (
    reset_parameters,
    validate_fixed_contract,
    verify_drill_outputs,
    verify_firmware,
    verify_pinmap,
    verify_simulation,
)


def native_findings(path):
    data = read_json(path)
    if not any(key in data for key in ["violations", "sheets", "unconnected_items"]):
        raise ValueError(f"Unrecognized native report structure: {path.name}")
    items = []

    def visit(value):
        if isinstance(value, dict):
            if "severity" in value:
                items.append(value)
            else:
                for child in value.values():
                    visit(child)
        elif isinstance(value, list):
            for child in value:
                visit(child)

    visit(data)
    return {
        "errors": sum(item["severity"] == "error" for item in items),
        "warnings": sum(item["severity"] == "warning" for item in items),
        "findings": items,
    }


def build_firmware(out, contract):
    validate_fixed_contract(contract)
    signals = contract["signals"]
    library = TOOLS / "libopencm3"
    lock = read_json(ROOT / "engineering/toolchain.lock.json")["source_dependencies"][
        "libopencm3"
    ]
    if (
        run(["git", "-C", library, "rev-parse", "HEAD"])["output"].strip()
        != lock["revision"]
    ):
        raise ValueError("libopencm3 source revision differs from lock")
    if run(["git", "-C", library, "status", "--porcelain", "--untracked-files=no"])[
        "output"
    ].strip():
        raise ValueError("Pinned libopencm3 source contains modified tracked files")
    destination = out / "firmware"
    shutil.copytree(REFERENCE / "firmware", destination / "source")
    generated = destination / "generated"
    generated.mkdir()
    firmware = contract["firmware"]
    header = {
        "BF_CLOCK_HZ": firmware["clock_hz"],
        "BF_UART_BAUD": firmware["uart_baud"],
        "BF_LED_PIN": signals["led"]["pin"],
        "BF_UART_TX_PIN": signals["uart_tx"]["pin"],
        "BF_UART_RX_PIN": signals["uart_rx"]["pin"],
        "BF_UART_AF": signals["uart_tx"]["alternate_function"],
        "BF_ADC_PIN": signals["adc"]["pin"],
        "BF_ADC_CHANNEL": signals["adc"]["channel"],
    }
    (generated / "hardware.h").write_text(
        "#pragma once\n"
        + "\n".join(f"#define {key} {value}U" for key, value in header.items())
        + "\n"
    )
    write_json(destination / "hardware-contract.json", contract)
    build = destination / "build"
    run(
        [
            require("cmake"),
            "-S",
            destination / "source",
            "-B",
            build,
            "-G",
            "Ninja",
            "-DCMAKE_SYSTEM_NAME=Generic",
            "-DCMAKE_SYSTEM_PROCESSOR=arm",
            "-DCMAKE_TRY_COMPILE_TARGET_TYPE=STATIC_LIBRARY",
            "-DCMAKE_C_COMPILER=" + require("arm-none-eabi-gcc"),
            "-DLIBOPENCM3_DIR=" + str(library),
            "-DHARDWARE_HEADER=" + str(generated),
        ],
        log=out / "logs/firmware-configure.log",
    )
    run([require("cmake"), "--build", build], log=out / "logs/firmware-build.log")
    for kind, extension in [("ihex", "hex"), ("binary", "bin")]:
        run(
            [
                require("arm-none-eabi-objcopy"),
                "-O",
                kind,
                build / "application.elf",
                destination / ("application." + extension),
            ],
            log=out / ("logs/firmware-" + extension + ".log"),
        )
    symbols = run(
        [require("arm-none-eabi-nm"), "-n", build / "application.elf"],
        log=out / "logs/firmware-symbols.log",
    )["output"]
    run(
        [require("arm-none-eabi-objdump"), "-f", build / "application.elf"],
        log=out / "logs/firmware-object.log",
    )
    attributes = run(
        [require("arm-none-eabi-readelf"), "-A", build / "application.elf"],
        log=out / "logs/firmware-attributes.log",
    )["output"]
    if not re.search(r"Tag_CPU_arch:\s+v6S-M", attributes):
        raise ValueError(
            "ELF CPU attributes do not identify the Cortex-M0 ARMv6S-M target"
        )
    result = verify_firmware(destination / "application.bin", contract, symbols)
    write_json(destination / "verification.json", result)
    return result


def simulate(out, board, contract):
    folder = out / "simulation"
    folder.mkdir()
    resistance, capacitance = reset_parameters(board, contract)
    supply = contract["supply"]["nominal_v"]
    deck = f"""Board Factory reference reset network
* Actual PCB R3/C11. Ideal R/C only; MCU pin loading is outside this model.
VCC supply 0 DC {supply} AC 1
R3 supply reset {resistance:.12g}
C11 reset 0 {capacitance:.12g} IC=0
.control
set noaskquit
op
print v(reset)
ac dec 100 1 100000
let gain = mag(v(reset))
meas ac f_3db when gain=0.707106781187 fall=1
wrdata reset-ac.tsv gain
tran 1u {10 * resistance * capacitance:.12g} uic
meas tran t63 when v(reset)={supply * (1 - math.exp(-1)):.12g} rise=1
meas tran settled find v(reset) at={10 * resistance * capacitance:.12g}
wrdata reset-transient.tsv v(reset)
quit
.endc
.end
"""
    (folder / "reset.cir").write_text(deck)
    response = run(
        [require("ngspice"), "-b", "reset.cir"],
        cwd=folder,
        log=out / "logs/ngspice.log",
    )
    if re.search(
        r"(?:^|\n)(?:fatal error|error:|.*simulation interrupted|.*timestep too small)",
        response["output"],
        re.IGNORECASE,
    ):
        raise ValueError("ngspice reported a simulation error")
    result = verify_simulation(response["output"], resistance, capacitance, supply)
    for stem, x_name, y_name in [
        ("reset-ac", "frequency_hz", "gain_v_per_v"),
        ("reset-transient", "time_s", "reset_voltage_v"),
    ]:
        rows = [
            line.split()
            for line in (folder / (stem + ".tsv")).read_text().splitlines()
            if line.strip()
        ]
        if len(rows) < 10 or any(len(row) != 2 for row in rows):
            raise ValueError("Unexpected ngspice waveform data")
        with (folder / (stem + ".csv")).open("w", newline="") as handle:
            writer = csv.writer(handle)
            writer.writerow([x_name, y_name])
            writer.writerows(rows)
    write_json(folder / "verification.json", result)
    return result


def export_hardware(out, contract):
    folder = out / "electronics"
    shutil.copytree(REFERENCE / "hardware", folder)
    stem = contract["hardware_basename"]
    schematic, pcb = folder / (stem + ".kicad_sch"), folder / (stem + ".kicad_pcb")
    reports = out / "verification"
    reports.mkdir(exist_ok=True)
    project = folder / (stem + ".kicad_pro")
    project_data = read_json(project)
    rules = project_data["board"]["design_settings"]["rules"]
    old_rules = dict(rules)
    rules["min_clearance"] = max(rules.get("min_clearance", 0), 0.2)
    rules["min_copper_edge_clearance"] = max(
        rules.get("min_copper_edge_clearance", 0), 0.25
    )
    write_json(project, project_data)
    write_json(
        reports / "rule-policy.json",
        {
            "purpose": "Explicit reference fixture rule floors; does not establish a manufacturer capability",
            "upstream_rules": old_rules,
            "effective_rules": rules,
        },
    )
    kicad = require("kicad-cli")
    write_json(reports / "library-tables.json", prepare_library_tables(folder, kicad))
    manufacturing = out / "manufacturing"
    manufacturing.mkdir()
    run(
        [
            kicad,
            "sch",
            "erc",
            "--format",
            "json",
            "--severity-all",
            "--output",
            reports / "erc.json",
            schematic,
        ],
        log=out / "logs/kicad-erc.log",
    )
    run(
        [
            kicad,
            "pcb",
            "drc",
            "--format",
            "json",
            "--severity-all",
            "--schematic-parity",
            "--refill-zones",
            "--save-board",
            "--output",
            reports / "drc.json",
            pcb,
        ],
        timeout=300,
        log=out / "logs/kicad-drc.log",
    )
    netlist = reports / "schematic.net"
    run(
        [
            kicad,
            "sch",
            "export",
            "netlist",
            "--format",
            "kicadxml",
            "--output",
            netlist,
            schematic,
        ],
        log=out / "logs/kicad-netlist.log",
    )
    run(
        [
            kicad,
            "sch",
            "export",
            "svg",
            "--output",
            out / "preview/schematic",
            schematic,
        ],
        log=out / "logs/kicad-schematic-svg.log",
    )
    run(
        [
            kicad,
            "sch",
            "export",
            "bom",
            "--output",
            manufacturing / "bom.csv",
            schematic,
        ],
        log=out / "logs/kicad-bom.log",
    )
    run(
        [
            kicad,
            "pcb",
            "export",
            "gerbers",
            "--layers",
            ",".join(
                contract["pcb"]["copper_layers"]
                + [
                    "F.Mask",
                    "B.Mask",
                    "F.SilkS",
                    "B.SilkS",
                    "F.Paste",
                    "B.Paste",
                    "Edge.Cuts",
                ]
            ),
            "--use-drill-file-origin",
            "--output",
            manufacturing / "gerbers",
            pcb,
        ],
        log=out / "logs/kicad-gerbers.log",
    )
    run(
        [
            kicad,
            "pcb",
            "export",
            "drill",
            "--drill-origin",
            "plot",
            "--excellon-units",
            "mm",
            "--excellon-zeros-format",
            "decimal",
            "--excellon-separate-th",
            "--output",
            manufacturing / "drill",
            pcb,
        ],
        log=out / "logs/kicad-drill.log",
    )
    run(
        [
            kicad,
            "pcb",
            "export",
            "pos",
            "--use-drill-file-origin",
            "--format",
            "csv",
            "--units",
            "mm",
            "--output",
            manufacturing / "positions.csv",
            pcb,
        ],
        log=out / "logs/kicad-positions.log",
    )
    run(
        [
            kicad,
            "pcb",
            "export",
            "step",
            "--board-only",
            "--output",
            out / "board.step",
            pcb,
        ],
        timeout=300,
        log=out / "logs/kicad-step.log",
    )
    for key in ["gerbers", "drill"]:
        files = list((manufacturing / key).glob("*"))
        if not files or any(path.stat().st_size == 0 for path in files):
            raise ValueError(f"Missing or empty native manufacturing output: {key}")
    geometry = board_info(pcb)
    write_json(out / "board-geometry.json", geometry)
    mapping = verify_pinmap(geometry, contract, netlist)
    write_json(reports / "pinmap.json", mapping)
    drill_check = verify_drill_outputs(manufacturing / "drill", geometry)
    write_json(reports / "drill-readback.json", drill_check)
    erc, drc = (
        native_findings(reports / "erc.json"),
        native_findings(reports / "drc.json"),
    )
    checks = {"erc": erc, "drc": drc, "pinmap": mapping, "drill_readback": drill_check}
    write_json(reports / "native-summary.json", checks)
    return geometry, checks


def mechanics(out):
    folder = out / "mechanical"
    folder.mkdir()
    config = out / "freecad-user"
    config.mkdir()
    run(
        [require("freecadcmd"), ROOT / "scripts/engineering/freecad_enclosure.py"],
        timeout=300,
        env={
            "QT_QPA_PLATFORM": "offscreen",
            "FREECAD_USER_HOME": str(config),
            "BOARD_FACTORY_GEOMETRY": str(out / "board-geometry.json"),
            "BOARD_FACTORY_REFERENCE": str(out / "reference.json"),
            "BOARD_FACTORY_BOARD_STEP": str(out / "board.step"),
            "BOARD_FACTORY_MECHANICAL_OUT": str(folder),
        },
        log=out / "logs/freecad.log",
    )
    for name in [
        "enclosure.FCStd",
        "tray.step",
        "tray.stl",
        "lid.step",
        "lid.stl",
        "board.step",
        "verification.json",
    ]:
        if not (folder / name).is_file() or not (folder / name).stat().st_size:
            raise ValueError(f"FreeCAD did not produce required output: {name}")
    result = read_json(folder / "verification.json")
    if result.get("status") != "passed":
        raise ValueError("FreeCAD validation did not pass")
    return result


def finalize(out, report):
    write_json(out / "report.json", report)
    content = html.escape(json.dumps(report, indent=2))
    (out / "report.html").write_text(
        '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Board Factory Phase 0 evidence</title><style>body{font:15px/1.6 system-ui;max-width:1000px;margin:40px auto;padding:0 20px}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f3f5f4;padding:20px}h1{font-size:24px}</style><h1>STM32 reference execution evidence</h1><p>Toolchain execution and engineering acceptance are reported separately. Physical operation is untested.</p><pre>'
        + content
        + "</pre></html>"
    )
    file_records = []
    for path in sorted(out.rglob("*")):
        relative = path.relative_to(out)
        build_cache = relative.parts[:2] == ("firmware", "build") and path.name not in [
            "application.elf",
            "application.map",
        ]
        if path.is_file() and "freecad-user" not in relative.parts and not build_cache:
            file_records.append(
                {
                    "path": str(path.relative_to(out)),
                    "bytes": path.stat().st_size,
                    "sha256": sha256(path),
                }
            )
    manifest = {
        "schema_version": 1,
        "run_id": report["run_id"],
        "purpose": "Engineering reference review package",
        "engineering_approved": False,
        "toolchain_smoke_passed": report.get("toolchain_smoke_passed", False),
        "files": file_records,
    }
    manifest["source_inputs"] = [
        {"path": str(path.relative_to(ROOT)), "sha256": sha256(path)}
        for directory in [REFERENCE, ROOT / "scripts/engineering"]
        for path in sorted(directory.rglob("*"))
        if path.is_file() and "__pycache__" not in path.parts
    ]
    manifest["toolchain_lock_sha256"] = sha256(ROOT / "engineering/toolchain.lock.json")
    write_json(out / "release-manifest.json", manifest)
    package = out.with_suffix(".zip")
    with zipfile.ZipFile(package, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for item in file_records:
            archive.write(out / item["path"], item["path"])
        archive.write(out / "release-manifest.json", "release-manifest.json")
    write_json(
        out.parent / "latest.json",
        {
            "run_id": report["run_id"],
            "directory": str(out.relative_to(ROOT)),
            "package": str(package.relative_to(ROOT)),
            "toolchain_smoke_passed": report.get("toolchain_smoke_passed", False),
        },
    )
    print(f"Evidence: {out}\nPackage: {package}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--strict-native",
        action="store_true",
        help="Return failure for any native ERC/DRC error in addition to recording it",
    )
    args = parser.parse_args()
    run_id = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ") + "-" + uuid.uuid4().hex[:6]
    out = ROOT / "dist/engineering/phase-0" / run_id
    out.mkdir(parents=True)
    report = {
        "schema_version": 1,
        "run_id": run_id,
        "scope": "Fixed reference toolchain smoke run",
        "toolchain_smoke_passed": False,
        "engineering_approved": False,
        "stages": {},
        "open_items": [
            "Physical power, ADC, UART and SWD operation not tested",
            "Regulator stability and full board behavior not simulated",
            "Component sourcing, exact fitted tolerances and full engineering review pending",
            "Connector cutouts and measured component heights pending",
        ],
    }
    try:
        tools = inspect_tools()
        write_json(out / "toolchain.json", tools)
        if not tools["ready"]:
            raise RuntimeError(
                "Required executables are missing; inspect toolchain.json and run engineering:bootstrap"
            )
        contract = read_json(REFERENCE / "reference.json")
        validate_fixed_contract(contract)
        write_json(out / "reference.json", contract)
        shutil.copy2(REFERENCE / "upstream.json", out / "upstream.json")
        shutil.copy2(REFERENCE / "LOCAL-CHANGES.md", out / "reference-changes.md")
        shutil.copy2(
            ROOT / "engineering/toolchain.lock.json", out / "toolchain.lock.json"
        )
        (out / "README.md").write_text(
            "# STM32 reference review package\n\nOpen electronics/STM32F030K6T6TR_Devel.kicad_pro in KiCad. Manufacturing files, simulation inputs/results, firmware sources/binaries and mechanical models have separate folders. report.json and verification/ contain actual checks and remaining findings. release-manifest.json records SHA-256 hashes. This package has not been approved for production or tested on a physical board. See reference-changes.md and firmware/source/README.md.\n"
        )
        print("Running native KiCad checks, readback and exports", flush=True)
        board, native = export_hardware(out, contract)
        report["stages"]["native_design"] = {
            "status": "findings"
            if native["erc"]["errors"] + native["drc"]["errors"]
            else (
                "passed_with_warnings"
                if native["erc"]["warnings"] + native["drc"]["warnings"]
                else "passed"
            ),
            "erc_errors": native["erc"]["errors"],
            "erc_warnings": native["erc"]["warnings"],
            "drc_errors": native["drc"]["errors"],
            "drc_warnings": native["drc"]["warnings"],
            "pinmap": native["pinmap"],
            "drill_readback": native["drill_readback"],
        }
        if native["erc"]["errors"] + native["drc"]["errors"]:
            report["open_items"].append(
                "Native design errors prevent engineering acceptance; see verification/native-summary.json"
            )
        print("Simulating the actual nominal reset network", flush=True)
        report["stages"]["simulation"] = simulate(out, board, contract)
        print("Building and checking Cortex-M0 firmware", flush=True)
        report["stages"]["firmware"] = build_firmware(out, contract)
        print("Generating and validating headless FreeCAD solids", flush=True)
        report["stages"]["mechanics"] = mechanics(out)
        run(
            [
                require("openocd"),
                "-f",
                "interface/stlink.cfg",
                "-f",
                "target/stm32f0x.cfg",
                "-c",
                "shutdown",
            ],
            log=out / "logs/openocd-configuration.log",
        )
        report["stages"]["debugger_configuration"] = {
            "status": "passed",
            "scope": "ST-LINK and STM32F0 configuration loaded without initializing a probe",
            "physical_connection": "not tested",
        }
        report["toolchain_smoke_passed"] = True
        report["native_errors_resolved"] = (
            native["erc"]["errors"] + native["drc"]["errors"] == 0
        )
    except (OSError, RuntimeError, ValueError, KeyError) as error:
        report["failure"] = str(error)
        print(f"Phase 0 run failed: {error}", file=sys.stderr, flush=True)
    finally:
        finalize(out, report)
    success = report["toolchain_smoke_passed"] and (
        not args.strict_native or report.get("native_errors_resolved", False)
    )
    raise SystemExit(0 if success else 1)


if __name__ == "__main__":
    main()
