#!/usr/bin/env python3
"""Cross-compile the independent NEO firmware and execute host control/register checks."""

import argparse
import hashlib
import json
import shutil
import struct
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "engineering/projects/neo-reference/firmware"
SPEC = SOURCE.parent / "specification.json"
PINS = SOURCE.parent / "cad/mcu-pin-map.json"


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def run(args):
    result = subprocess.run(
        [str(v) for v in args], cwd=ROOT, capture_output=True, text=True, check=False
    )
    if result.returncode:
        raise RuntimeError(
            "Command failed: "
            + " ".join(str(v) for v in args)
            + "\n"
            + result.stdout
            + result.stderr
        )
    return result.stdout


def tools():
    values = {}
    for name in [
        "arm-none-eabi-gcc",
        "arm-none-eabi-size",
        "arm-none-eabi-objcopy",
        "arm-none-eabi-readelf",
        "clang",
    ]:
        binary = shutil.which(name)
        if not binary:
            raise RuntimeError("Missing required tool: " + name)
        values[name] = {
            "path": str(Path(binary).resolve()),
            "version": run([binary, "--version"]).splitlines()[0],
            "sha256": digest(Path(binary).resolve()),
        }
    return values


def inputs():
    files = [
        p
        for folder in [
            SOURCE / "src",
            SOURCE / "include",
            SOURCE / "ld",
            SOURCE / "vendor",
        ]
        for p in folder.rglob("*")
        if p.is_file()
    ]
    files += [
        SPEC,
        PINS,
        Path(__file__),
        *sorted((ROOT / "tests").glob("neo-reference-firmware-*.c")),
    ]
    files += [
        p for p in [SOURCE / "README.md", SOURCE / "capabilities.json"] if p.is_file()
    ]
    return {str(p.relative_to(ROOT)): digest(p) for p in sorted(files)}


def board_header(domain, output):
    value = json.loads(PINS.read_text())
    assert value["part"] == "STM32G474VET6"
    bindings = value["controllers"][domain + "-control"]["bindings"]
    pins = [p for p in bindings if "_PWM_" in p["role"]]
    assert len(pins) == (12 if domain == "lv" else 4)
    rows = []
    for p in pins:
        gpio = p["gpio"]
        rows.append(
            "{"
            + ",".join(
                str(item)
                for item in (
                    ord(gpio[1]) - ord("A"),
                    int(gpio[2:]),
                    p["alternate_function"],
                )
            )
            + "}"
        )
    for role, gpio in {
        "GATE_ENABLE": "PD2",
        "HW_ARM": "PD3",
        "PERMIT_TX": "PD7",
        "PERMIT_RX": "PE0",
        "FAULT_N": "PA12",
    }.items():
        assert next(p for p in bindings if p["role"] == role)["gpio"] == gpio
    header = (
        "#include <stdint.h>\ntypedef struct{uint8_t port,pin,af;}neo_pin_binding;\n"
    )
    header += f"#define NEO_PWM_BINDING_COUNT {len(rows)}\n"
    header += (
        "static const neo_pin_binding neo_pwm_bindings[]={" + ",".join(rows) + "};\n"
    )
    roles = (
        [f"PV{i}_V_SENSE" for i in range(1, 5)]
        + [f"PV{i}_I_SENSE" for i in range(1, 5)]
        + ["PSFB_I_SENSE"]
        if domain == "lv"
        else ["GRID_V_SENSE", "GRID_I_SENSE", "DC_I_SENSE"]
    )
    adc_rows = []
    for index, role in enumerate([*roles, "BUS_SENSE", "TEMP_SENSE"]):
        header += f"#define NEO_ADC_{role}_INDEX {index}u\n"
        matching = [p for p in bindings if p["role"] == role]
        assert len(matching) == 1, "Missing/duplicate actual CAD ADC binding: " + role
        pin = matching[0]
        assert pin["function"].startswith("ADC1_IN")
        adc_rows.append(
            "{"
            + ",".join(
                str(item)
                for item in (
                    ord(pin["gpio"][1]) - ord("A"),
                    int(pin["gpio"][2:]),
                    int(pin["function"].removeprefix("ADC1_IN")),
                )
            )
            + "}"
        )
    for role, gpio in {
        "DEBUG_TX": "PD8",
        "DEBUG_RX": "PD9",
        "LINK_TX": "PD5",
        "LINK_RX": "PD6",
    }.items():
        pin = next(p for p in bindings if p["role"] == role)
        assert pin["gpio"] == gpio and pin["alternate_function"] == 7
    header += "typedef struct{uint8_t port,pin,channel;}neo_adc_binding;\n"
    header += f"#define NEO_ADC_BINDING_COUNT {len(adc_rows)}\n"
    header += (
        "static const neo_adc_binding neo_adc_bindings[]={"
        + ",".join(adc_rows)
        + "};\n"
    )
    output.write_text(header)


def main():
    global PINS
    canonical_pins = PINS.resolve()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=SOURCE / "build")
    parser.add_argument("--check", action="store_true")
    parser.add_argument(
        "--pin-map",
        type=Path,
        default=PINS,
        help="Diagnostic-only reviewed pin map; custom maps cannot overwrite canonical firmware/build.",
    )
    args = parser.parse_args()
    PINS = args.pin_map.resolve()
    output = args.output.resolve()
    if PINS != canonical_pins and output.is_relative_to(SOURCE / "build"):
        raise ValueError(
            "Custom pin maps are diagnostic-only; choose an external output directory."
        )
    if (
        output == SOURCE
        or output == ROOT
        or (
            output.is_relative_to(SOURCE)
            and not output.is_relative_to(SOURCE / "build")
        )
    ):
        raise ValueError(
            "Choose firmware/build or a dedicated external build directory."
        )
    if not args.check:
        output.mkdir(parents=True, exist_ok=True)
    manifest = output / "firmware-build.json"
    current_inputs, current_tools = inputs(), tools()
    vendor = json.loads((SOURCE / "vendor/sources.json").read_text())
    for item in vendor["files"]:
        assert digest(SOURCE / "vendor" / item["file"]) == item["sha256"], (
            "Pinned vendor header/license changed"
        )
    if args.check:
        previous = json.loads(manifest.read_text())
        assert previous["inputs_sha256"] == current_inputs, (
            "Stale firmware sources/specification/pin map"
        )
        assert previous["tools"] == current_tools, "Firmware toolchain changed"
        for item in previous["artifacts"]:
            assert digest(output / item["path"]) == item["sha256"], (
                "Compiled artifact changed: " + item["path"]
            )
        for name in [
            "host-control",
            "host-grid",
            "lv-register-tests",
            "hv-register-tests",
            "lv-runtime-tests",
            "hv-runtime-tests",
        ]:
            assert json.loads(run([output / name]))["status"] == "passed"
        print("Independent NEO firmware artifacts, inputs and host checks are current")
        return
    manifest.unlink(missing_ok=True)
    common = [
        "-std=c11",
        "-Os",
        "-g",
        "-ffreestanding",
        "-fno-builtin",
        "-ffp-contract=off",
        "-ffunction-sections",
        "-fdata-sections",
        "-Wall",
        "-Wextra",
        "-Werror",
    ]
    host_common = [flag for flag in common if flag != "-g"]
    for name in [
        "host-control",
        "host-grid",
        "lv-register-tests",
        "hv-register-tests",
        "lv-runtime-tests",
        "hv-runtime-tests",
    ]:
        shutil.rmtree(output / (name + ".dSYM"), ignore_errors=True)
    (output / "control.o").unlink(missing_ok=True)
    includes = [
        "-I" + str(SOURCE / p) for p in ["include", "include/adapters", "vendor"]
    ]
    core = [
        SOURCE / "src/control.c",
        SOURCE / "src/protocol.c",
        SOURCE / "src/grid.c",
        SOURCE / "src/lv.c",
    ]
    host = shutil.which("clang")
    run(
        [
            host,
            *host_common,
            *includes,
            *core,
            ROOT / "tests/neo-reference-firmware-host.c",
            "-o",
            output / "host-control",
        ]
    )
    behavior = json.loads(run([output / "host-control"]))
    run(
        [
            host,
            *host_common,
            *includes,
            SOURCE / "src/grid.c",
            ROOT / "tests/neo-reference-firmware-grid.c",
            "-lm",
            "-o",
            output / "host-grid",
        ]
    )
    grid_report = json.loads(run([output / "host-grid"]))
    run(
        [
            host,
            *host_common,
            *includes,
            "-shared",
            "-fPIC",
            SOURCE / "src/grid.c",
            "-o",
            output / "grid-host.dylib",
        ]
    )
    reports, artifacts = {}, []
    gcc = shutil.which("arm-none-eabi-gcc")
    for domain, number in [("lv", 0), ("hv", 1)]:
        folder = output / domain
        folder.mkdir(exist_ok=True)
        board_header(domain, folder / "board-contract.h")
        extra = [
            "-I" + str(folder),
            "-DNEO_DOMAIN=" + str(number),
            "-DNEO_PHYSICAL_ARMING=0",
        ]
        run(
            [
                host,
                *host_common,
                *includes,
                *extra,
                SOURCE / "src/hardware.c",
                *core,
                ROOT / "tests/neo-reference-firmware-registers.c",
                "-o",
                output / (domain + "-register-tests"),
            ]
        )
        register_report = json.loads(run([output / (domain + "-register-tests")]))
        target_runtime = [SOURCE / "src/calibration.c", SOURCE / "src/target_runtime.c"]
        run(
            [
                host,
                *host_common,
                *includes,
                *extra,
                SOURCE / "src/hardware.c",
                *target_runtime,
                *core,
                ROOT / "tests/neo-reference-firmware-runtime.c",
                "-lm",
                "-o",
                output / (domain + "-runtime-tests"),
            ]
        )
        runtime_report = json.loads(run([output / (domain + "-runtime-tests")]))
        elf, binary, mapfile = (
            output / (domain + ".elf"),
            output / (domain + ".bin"),
            output / (domain + ".map"),
        )
        sources = [
            *core,
            *target_runtime,
            SOURCE / "src/hardware.c",
            SOURCE / "src/main.c",
            SOURCE / "src/runtime.c",
            SOURCE / "src/startup.S",
        ]
        run(
            [
                gcc,
                *common,
                *includes,
                *extra,
                "-mcpu=cortex-m4",
                "-mthumb",
                "-mfpu=fpv4-sp-d16",
                "-mfloat-abi=hard",
                *sources,
                "-nostdlib",
                "-Wl,--gc-sections",
                "-Wl,-Map=" + str(mapfile),
                "-T",
                SOURCE / "ld/stm32g474ve.ld",
                "-lgcc",
                "-o",
                elf,
            ]
        )
        run(["arm-none-eabi-objcopy", "-O", "binary", elf, binary])
        size = run(["arm-none-eabi-size", elf])
        inspection = run(["arm-none-eabi-readelf", "-W", "-h", "-l", "-s", "-A", elf])
        assert (
            "ARM" in inspection
            and "Reset_Handler" in inspection
            and "neo_hw_init" in inspection
        )
        symbols = {}
        for line in inspection.splitlines():
            columns = line.split()
            if len(columns) >= 8 and columns[3] == "FUNC":
                symbols[columns[-1]] = int(columns[1], 16)
        payload = binary.read_bytes()
        stack, reset = struct.unpack_from("<II", payload)
        assert (
            0x20000000 < stack <= 0x20010000
            and reset & 1
            and 0x08000000 < reset < 0x08080000
        )
        vectors = {}
        for name, irq in [
            ("DMA1_Channel1_IRQHandler", 11),
            ("USART2_IRQHandler", 38),
            ("USART3_IRQHandler", 39),
        ]:
            vector = struct.unpack_from("<I", payload, (16 + irq) * 4)[0]
            assert vector == symbols[name] | 1, "Actual vector does not bind " + name
            vectors[name] = {"irq": irq, "address": hex(vector)}
        assert "neo_runtime_dma_irq" in symbols, (
            "Target runtime was removed from the image"
        )
        (output / (domain + "-elf.txt")).write_text(inspection)
        (output / (domain + "-size.txt")).write_text(size)
        reports[domain] = {
            "status": "compiled_default_off",
            "vector_stack": hex(stack),
            "vector_reset": hex(reset),
            "register_tests": register_report,
            "runtime_tests": runtime_report,
            "interrupt_vectors": vectors,
            "size": size,
        }
    (output / "host-tests.json").write_text(json.dumps(behavior, indent=2) + "\n")
    (output / "grid-tests.json").write_text(json.dumps(grid_report, indent=2) + "\n")
    for path in sorted(output.rglob("*")):
        if (
            path.is_file()
            and path.name != "firmware-build.json"
            and path.suffix != ".o"
        ):
            artifacts.append(
                {
                    "path": str(path.relative_to(output)),
                    "bytes": path.stat().st_size,
                    "sha256": digest(path),
                }
            )
    result = {
        "schema_version": 1,
        "status": "passed",
        "part": "STM32G474VET6",
        "domains": reports,
        "inputs_sha256": current_inputs,
        "tools": current_tools,
        "artifacts": artifacts,
        "build_options": {
            "common": common,
            "target": ["cortex-m4", "thumb", "fpv4-sp-d16", "hard-float"],
            "physical_arming": 0,
            "system_clock_hz": 128000000,
        },
        "host_tests": behavior,
        "grid_tests": grid_report,
        "source_bindings": {
            "pin_map": {
                "path": str(PINS),
                "sha256": digest(PINS),
                "canonical": PINS == canonical_pins,
            }
        },
        "qualification": {
            "release_eligible_pin_map": PINS == canonical_pins,
            "physical_outputs_enabled": False,
            "board_flashed": False,
            "hardware_hil": False,
            "grid_pll_closed_loop": False,
            "current_regulator_closed_loop": False,
            "grid_control_api_version": 3,
            "reactive_power_command": True,
            "apparent_power_limit_va": 2500,
            "max_requested_abs_reactive_var": 1500,
            "physical_reactive_power_qualified": False,
            "portable_grid_algorithms_implemented": True,
            "portable_lv_algorithms_implemented": True,
            "legacy_closed_loop_flags_scope": "Physical qualification; independent averaged-model results are recorded separately.",
            "host_pll_cases_passed": True,
            "independent_lcl_plant_evidence_required": True,
            "adc_physical_calibration": False,
            "peer_measurement_protocol": True,
            "target_adc_dma_control_path_bound": True,
            "factory_calibration_valid": False,
            "target_isr_execution_time_measured": False,
            "engineering_approved": False,
        },
    }
    manifest.write_text(json.dumps(result, indent=2, sort_keys=True) + "\n")
    print("Independent NEO firmware compiled and host checks passed: " + str(manifest))


if __name__ == "__main__":
    try:
        main()
    except (AssertionError, OSError, RuntimeError, ValueError) as error:
        print(str(error), file=sys.stderr)
        raise SystemExit(1)
