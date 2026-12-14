"""Functional firmware generation, host verification and independent target rebuilds."""

import json
import re
import shutil
import struct

from .bench import generate_bench
from .config import file_hash, write_json


def hardware_header(design, spec):
    fw = design.firmware
    if (
        fw.application_version != "BF3-1.0.0"
        or fw.sample_rate_hz != spec.sample_rate_hz
        or fw.uart_baud != spec.uart_baud
    ):
        raise ValueError(
            "Application contract disagrees with the accepted hardware model"
        )
    macros = {
        "BF_CLOCK_HZ": fw.clock_hz,
        "BF_UART_BAUD": fw.uart_baud,
        "BF_SAMPLE_RATE_HZ": fw.sample_rate_hz,
        "BF_ADC_COUNT": spec.adc_channels,
        # RM0360 Table 75 with deliberately longer SCL high/low periods.
        "BF_I2C_TIMINGR": 0x10421317,
    }
    for signal in fw.signals:
        role = signal.role.upper()
        macros["BF_" + role + "_PORT"] = "GPIO" + signal.port
        macros["BF_" + role + "_PIN"] = signal.pin
        if signal.alternate_function is not None:
            macros["BF_" + role + "_AF"] = signal.alternate_function
        if signal.adc_channel is not None:
            macros["BF_" + role + "_CHANNEL"] = signal.adc_channel
    macros["BF_ADC_MASK"] = sum(
        1 << s.adc_channel for s in fw.signals if s.adc_channel is not None
    )
    return (
        "#pragma once\n"
        + "\n".join(
            f"#define {key} {value if isinstance(value, str) else str(value) + 'U'}"
            for key, value in macros.items()
        )
        + "\n"
    )


def verify_memory_and_vectors(image, symbols_text, design, stack_files):
    symbols = {
        m[2]: int(m[1], 16)
        for line in symbols_text.splitlines()
        if (m := re.fullmatch(r"([0-9a-fA-F]+)\s+\w\s+(\S+)", line))
    }
    names = (
        "_stack",
        "_sidata",
        "_data",
        "_edata",
        "_bss",
        "_ebss",
        "last_adc_samples",
        "SysTick_Handler",
        "Fault_Handler",
    )
    if any(n not in symbols for n in names):
        raise ValueError("Missing memory or interrupt symbols in target image")
    fw = design.firmware
    if not (
        fw.ram_start
        <= symbols["_data"]
        <= symbols["_edata"]
        <= symbols["_bss"]
        <= symbols["_ebss"]
        <= symbols["_stack"]
        == fw.ram_start + fw.ram_bytes
    ):
        raise ValueError("Target data/BSS/stack layout escapes the exact MCU RAM")
    count = len([s for s in fw.signals if s.adc_channel is not None])
    if (
        not symbols["_bss"]
        <= symbols["last_adc_samples"]
        <= symbols["_ebss"] - 2 * count
    ):
        raise ValueError("ADC sample array does not fit the linked RAM layout")
    if not fw.flash_start <= symbols["_sidata"] <= fw.flash_start + len(image):
        raise ValueError("Initialized data load address is outside the flash image")
    if symbols["_sidata"] + symbols["_edata"] - symbols["_data"] > fw.flash_start + len(
        image
    ):
        raise ValueError("Initialized data payload is truncated")
    for index, handler in [
        (2, "Fault_Handler"),
        (3, "Fault_Handler"),
        (15, "SysTick_Handler"),
    ]:
        vector = struct.unpack_from("<I", image, index * 4)[0]
        if vector != symbols[
            handler
        ] | 1 or not fw.flash_start <= vector - 1 < fw.flash_start + len(image):
            raise ValueError(
                "Interrupt vector does not target its reviewed linked handler"
            )
    frames = []
    for path in stack_files:
        for line in path.read_text().splitlines():
            fields = line.split("\t")
            if len(fields) != 3 or fields[2] != "static":
                raise ValueError("Dynamic or unknown firmware stack use")
            frames.append(
                {"function": fields[0].rsplit(":", 1)[-1], "bytes": int(fields[1])}
            )
    if not frames:
        raise ValueError("No compiler stack-usage evidence")
    # No recursion/VLAs in the reviewed sources. Sum *all* C frames, plus room for
    # compiler division helpers, exception entry and SysTick; this overbounds the call graph.
    conservative = sum(f["bytes"] for f in frames) + 256
    reserve = symbols["_stack"] - symbols["_ebss"]
    if reserve < 1024 or conservative > reserve:
        raise ValueError("Firmware cannot demonstrate its reserved stack budget")
    return {
        "data_bytes": symbols["_edata"] - symbols["_data"],
        "bss_bytes": symbols["_ebss"] - symbols["_bss"],
        "reserved_stack_bytes": reserve,
        "conservative_stack_bound_bytes": conservative,
        "stack_bound_scope": "Sum of all nonrecursive application C frames plus 256 bytes for compiler helpers/exception entry; physical high-water mark pending",
        "compiler_frames": frames,
        "systick_vector_verified": True,
    }


def assert_reproducible(primary, repeated):
    hashes = {
        name: {"first": file_hash(primary / name), "second": file_hash(repeated / name)}
        for name in ("application.elf", "application.bin", "application.hex")
    }
    if any(h["first"] != h["second"] for h in hashes.values()):
        raise ValueError(
            "Independent firmware builds produced different ELF/BIN/HEX images"
        )
    return {
        "status": "passed",
        "matched_images": 3,
        "hashes": hashes,
        "scope": "Two clean directories, same pinned compiler/dependency and accepted hardware contract; native map/log files are path dependent",
    }


def build(out, design, spec, tools, root):
    from common import require
    from verification import verify_target_image

    from .pilot_runner import native

    library = tools / "libopencm3"
    expected = json.loads((root / "engineering/toolchain.lock.json").read_text())[
        "source_dependencies"
    ]["libopencm3"]["revision"]
    revision = native(
        [require("git"), "-C", library, "rev-parse", "HEAD"],
        out=out,
        name="library-revision",
    )["output"].strip()
    dirty = native(
        [
            require("git"),
            "-C",
            library,
            "status",
            "--porcelain",
            "--untracked-files=no",
        ],
        out=out,
        name="library-clean",
    )["output"].strip()
    if revision != expected or dirty:
        raise ValueError("libopencm3 differs from its pinned source revision")
    folder = out / "firmware"
    source, generated = folder / "source", folder / "generated"
    shutil.copytree(root / "engineering/pilot-firmware", source)
    generated.mkdir()
    (generated / "hardware.h").write_text(hardware_header(design, spec))
    write_json(
        folder / "hardware-contract.json",
        {
            "firmware": design.firmware.model_dump(mode="json"),
            "requirements": spec.model_dump(mode="json"),
            "design_revision": design.revision,
            "protocol": "BF3-1.0.0",
            "i2c_timing": {
                "register": "0x10421317",
                "clock_hz": 8000000,
                "scl_low_nominal_us": 6.0,
                "scl_high_nominal_us": 5.0,
                "conservative_fast_hsi_frequency_upper_hz": 1050000 / 11,
                "mode": "Standard mode <=100 kHz, conservative periods; actual edges/timing unmeasured",
            },
            "calibration": "Nominal 3300 mV / 4095; optional volatile measured two-point coefficients",
            "control": {"default": "low", "lease_ms": 1000, "load_max_ma": 2},
        },
    )
    compiler = require("cc")
    host_command = [
        require("python3.12"),
        root / "scripts/engineering/test_pilot_firmware.py",
        "--source",
        source,
        "--cc",
        compiler,
    ]
    host = folder / "host-tests"
    native(
        [*host_command, "--output", host],
        out=out,
        name="firmware-host",
        timeout=120,
    )
    host_result = json.loads((host / "results.json").read_text())
    (host / "firmware-host-tests").unlink()
    register_output = folder / "register-simulation"
    native(
        [
            *host_command,
            "--output",
            register_output,
            "--generated",
            generated,
            "--libopencm3",
            library,
        ],
        out=out,
        name="firmware-register-simulation",
        timeout=120,
    )
    register_result = json.loads((register_output / "results.json").read_text())
    adc0 = next(signal for signal in design.firmware.signals if signal.role == "adc0")
    if (
        register_result["status"] != "passed"
        or register_result["adc_channels"] != spec.adc_channels
        or register_result["sample_rate_hz"] != spec.sample_rate_hz
        or register_result["uart_baud"] != spec.uart_baud
        or register_result["physical_adc0_channel"] != adc0.adc_channel
        or register_result["modeled_telemetry_frames_first_second"]
        != spec.adc_channels * spec.sample_rate_hz
        or register_result["modeled_output_lease_ms"] != 1000
    ):
        raise ValueError(
            "Firmware register simulation disagrees with the accepted design"
        )
    host_version = native(
        [compiler, "--version"], out=out, name="firmware-host-compiler"
    )["output"]

    def compile_target(base, label):
        build_dir = base / "build"
        native(
            [
                require("cmake"),
                "-S",
                base / "source",
                "-B",
                build_dir,
                "-G",
                "Ninja",
                "-DCMAKE_SYSTEM_NAME=Generic",
                "-DCMAKE_SYSTEM_PROCESSOR=arm",
                "-DCMAKE_TRY_COMPILE_TARGET_TYPE=STATIC_LIBRARY",
                "-DCMAKE_C_COMPILER=" + require("arm-none-eabi-gcc"),
                "-DLIBOPENCM3_DIR=" + str(library),
                "-DHARDWARE_HEADER=" + str(base / "generated"),
            ],
            out=out,
            name=f"firmware-{label}-configure",
        )
        native(
            [require("cmake"), "--build", build_dir],
            out=out,
            name=f"firmware-{label}-build",
        )
        shutil.copyfile(build_dir / "application.elf", base / "application.elf")
        for kind, extension in (("ihex", "hex"), ("binary", "bin")):
            native(
                [
                    require("arm-none-eabi-objcopy"),
                    "-O",
                    kind,
                    build_dir / "application.elf",
                    base / ("application." + extension),
                ],
                out=out,
                name=f"firmware-{label}-{extension}",
            )
        return build_dir

    build_dir = compile_target(folder, "primary")
    repeated = folder / "rebuild"
    shutil.copytree(source, repeated / "source")
    shutil.copytree(generated, repeated / "generated")
    compile_target(repeated, "independent")
    repro = assert_reproducible(folder, repeated)
    write_json(folder / "reproducibility.json", repro)
    shutil.rmtree(repeated)
    native(
        [
            require("arm-none-eabi-objcopy"),
            "-I",
            "ihex",
            "-O",
            "binary",
            folder / "application.hex",
            folder / "hex-readback.bin",
        ],
        out=out,
        name="firmware-hex-readback",
    )
    if (folder / "hex-readback.bin").read_bytes() != (
        folder / "application.bin"
    ).read_bytes():
        raise ValueError("HEX and BIN payloads disagree")
    (folder / "hex-readback.bin").unlink()
    symbols = native(
        [require("arm-none-eabi-nm"), "-n", build_dir / "application.elf"],
        out=out,
        name="firmware-symbols",
    )["output"]
    attributes = native(
        [require("arm-none-eabi-readelf"), "-A", build_dir / "application.elf"],
        out=out,
        name="firmware-attributes",
    )["output"]
    if not re.search(r"Tag_CPU_arch:\s+v6S-M", attributes):
        raise ValueError("Firmware ELF does not target Cortex-M0")
    result = verify_target_image(
        folder / "application.bin",
        design.firmware.model_dump(mode="json"),
        symbols,
        sample_symbol="last_adc_samples",
    )
    memory = verify_memory_and_vectors(
        (folder / "application.bin").read_bytes(),
        symbols,
        design,
        sorted(build_dir.rglob("*.su")),
    )
    write_json(folder / "memory.json", memory)
    result.update(
        design_revision=design.revision,
        adc_channels=spec.adc_channels,
        sample_rate_nominal_hz=spec.sample_rate_hz,
        host_tests=host_result,
        register_simulation=register_result,
        host_compiler=host_version,
        reproducibility=repro,
        memory=memory,
        scope="Portable application tests, a host register-adapter simulation, exact-target build/vector/RAM/stack checks and image reproducibility; physical execution remains untested",
    )
    result["bench"] = generate_bench(
        out, design, file_hash(folder / "application.bin"), spec
    )
    write_json(folder / "verification.json", result)
    return result
