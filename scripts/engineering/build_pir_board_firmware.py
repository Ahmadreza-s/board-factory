"""Verify and build a standalone STM32F030 PIR image for the virtual carrier."""

import argparse
import hashlib
import json
import re
import shutil
import tempfile
import zipfile
from pathlib import Path

from common import ROOT, TOOLS, read_json, require, run, sha256, write_json
from run_pir_board import check_interfaces, validate_review_zip
from verification import verify_target_image

from board_engineering.models import EngineeringDesign
from board_engineering.pilot_firmware import verify_memory_and_vectors


SOURCE = ROOT / "engineering/pir-policy-firmware"
LIBRARY = TOOLS / "libopencm3"
NATIVE_SOURCE = {
    "hardware.h": "firmware/generated/hardware.h",
    "memory.ld": "firmware/source/memory.ld",
    "runtime.c": "firmware/source/runtime.c",
    "startup.c": "firmware/source/startup.c",
}
IMAGES = [f"pir-controller.{extension}" for extension in ("elf", "bin", "hex")]


def verify_dependency():
    lock = read_json(ROOT / "engineering/toolchain.lock.json")["source_dependencies"]
    expected = lock["libopencm3"]["revision"]
    revision = run(["git", "-C", LIBRARY, "rev-parse", "HEAD"])["output"].strip()
    changes = run(["git", "-C", LIBRARY, "status", "--porcelain", "-uno"])["output"]
    if revision != expected or changes.strip():
        raise ValueError("libopencm3 headers differ from the pinned source")
    return revision


def compile_host(output):
    compiler = require("cc")
    args = [
        compiler,
        "-std=c11",
        "-Wall",
        "-Wextra",
        "-Werror",
        "-pedantic",
        SOURCE / "policy.c",
    ]
    tests = output / "pir-policy-tests"
    run(
        [
            *args,
            "-fsanitize=address,undefined",
            "-fno-sanitize-recover=all",
            SOURCE / "test.c",
            "-o",
            tests,
        ],
        log=output / "host-compile.log",
    )
    result = run([tests], log=output / "host-execute.log")
    run(
        [*args, SOURCE / "replay.c", "-o", output / "pir-policy-replay"],
        log=output / "replay-compile.log",
    )
    return {
        "status": "passed",
        "summary": result["output"].strip(),
        "sanitizers": ["address", "undefined"],
    }


def compile_target(directory, sources, executable, objcopy, log_folder):
    directory.mkdir()
    for name, contents in sources.items():
        (directory / name).write_bytes(contents)
    flags = ["-mcpu=cortex-m0", "-mthumb"]
    objects = []
    for name in ("startup", "runtime", "policy", "target"):
        obj = name + ".o"
        objects.append(obj)
        run(
            [
                executable,
                *flags,
                "-DSTM32F0",
                "-std=gnu11",
                "-Os",
                "-g",
                "-ffreestanding",
                "-fno-builtin",
                "-fno-common",
                "-ffunction-sections",
                "-fdata-sections",
                "-fstack-usage",
                "-Wall",
                "-Wextra",
                "-Werror",
                f"-ffile-prefix-map={directory}=.",
                f"-ffile-prefix-map={LIBRARY}=libopencm3",
                "-I" + str(LIBRARY / "include"),
                "-c",
                name + ".c",
                "-o",
                obj,
            ],
            cwd=directory,
            log=log_folder / f"arm-{name}.log",
        )
    run(
        [
            executable,
            *flags,
            "-nostdlib",
            "-Tmemory.ld",
            "-Wl,--gc-sections,--build-id=none,-Map=pir-controller.map",
            *objects,
            "-lgcc",
            "-o",
            IMAGES[0],
        ],
        cwd=directory,
        log=log_folder / "arm-link.log",
    )
    for image, output_format in zip(IMAGES[1:], ("binary", "ihex"), strict=True):
        run([objcopy, "-O", output_format, IMAGES[0], image], cwd=directory)


def build(archive_path, output):
    output.mkdir(parents=True, exist_ok=False)
    carrier = validate_review_zip(archive_path)
    with zipfile.ZipFile(archive_path) as archive:
        raw_design = json.loads(archive.read("design.json"))
        carrier["interfaces"] = check_interfaces(
            archive.read("verification/schematic.net"), raw_design
        )
        sources = {name: archive.read(path) for name, path in NATIVE_SOURCE.items()}
        carrier["bf3_binary_sha256"] = hashlib.sha256(
            archive.read("firmware/application.bin")
        ).hexdigest()
    design = EngineeringDesign.model_validate(raw_design)
    sources.update(
        {
            name: (SOURCE / name).read_bytes()
            for name in ("policy.h", "policy.c", "target.c")
        }
    )
    host = compile_host(output)
    dependency = verify_dependency()
    gcc = require("arm-none-eabi-gcc")
    objcopy = require("arm-none-eabi-objcopy")
    with tempfile.TemporaryDirectory(prefix="pir-rebuild-", dir=output) as temp:
        first, second = (Path(temp) / name for name in ("first", "second"))
        compile_target(first, sources, gcc, objcopy, output / "first-build")
        compile_target(second, sources, gcc, objcopy, output / "repeat-build")
        images = {name: sha256(first / name) for name in IMAGES}
        if images != {name: sha256(second / name) for name in IMAGES}:
            raise ValueError("Independent target builds produced different images")

        elf = first / IMAGES[0]
        binary = first / IMAGES[1]
        symbols = run([require("arm-none-eabi-nm"), "-n", elf])["output"]
        attributes = run([require("arm-none-eabi-readelf"), "-A", elf])["output"]
        if not re.search(r"Tag_CPU_arch:\s+v6S-M", attributes):
            raise ValueError("Firmware ELF does not target Cortex-M0")
        target = verify_target_image(
            binary,
            design.firmware.model_dump(mode="json"),
            symbols,
            sample_symbol="last_adc_samples",
        )
        target["memory"] = verify_memory_and_vectors(
            binary.read_bytes(), symbols, design, sorted(first.glob("*.su"))
        )
        from_hex = first / "readback.bin"
        run([objcopy, "-I", "ihex", "-O", "binary", first / IMAGES[2], from_hex])
        if binary.read_bytes() != from_hex.read_bytes():
            raise ValueError("Intel HEX payload differs from the built binary")
        if images[IMAGES[1]] == carrier["bf3_binary_sha256"]:
            raise ValueError("Derived PIR image unexpectedly matches the BF3 image")

        (output / "arm-symbols.txt").write_text(symbols)
        (output / "arm-attributes.txt").write_text(attributes)
        for name in [*IMAGES, "pir-controller.map"]:
            shutil.copyfile(first / name, output / name)

    evidence = {
        "status": "passed",
        "carrier": carrier,
        "policy": {
            "warmup_ms": 500,
            "confirmation_ms": 50,
            "hold_ms": 800,
            "max_on_ms": 1800,
            "adc_sample_period_ms": 1,
            "adc_nominal_reference_v": 3.3,
            "adc_low_max": 992,
            "adc_high_min": 2482,
            "adc_valid_max": 3723,
            "stale_output_ticks_ms": 10,
        },
        "host_policy": host,
        "target": {
            **target,
            "standalone_image": True,
            "binary_base_address": hex(design.firmware.flash_start),
            "ihex_matches_binary": True,
            "reproducible_image_count": len(images),
            "compiler": run([gcc, "--version"])["output"].splitlines()[0],
            "libopencm3_revision": dependency,
            "physical_testing": "pending",
        },
        "images": images,
        "engineering_approved": False,
    }
    write_json(output / "pir-firmware-evidence.json", evidence)
    return evidence


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--carrier-review", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    evidence = build(args.carrier_review.resolve(), args.output.resolve())
    print(json.dumps(evidence, indent=2))


if __name__ == "__main__":
    main()
