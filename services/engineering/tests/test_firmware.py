import importlib.util
import json
import os
import pty
import select
import struct
import threading

import pytest
from board_engineering.bench import generate_bench, template, validate_record
from board_engineering.config import ROOT, file_hash
from board_engineering.intake import EXAMPLE_PROMPT, assess
from board_engineering.models import BenchRecord, PromptAnswers, PromptRequest
from board_engineering.pilot_evidence import coverage
from board_engineering.pilot_firmware import (
    assert_reproducible,
    hardware_header,
    verify_memory_and_vectors,
)
from pydantic import ValidationError


def pilot(**answers):
    result = assess(
        PromptRequest(prompt=EXAMPLE_PROMPT, answers=PromptAnswers(**answers))
    )
    assert result.status == "ready"
    return result


def module(name, file):
    spec = importlib.util.spec_from_file_location(name, file)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


def test_actual_portable_c_logic_under_sanitizers(tmp_path):
    from shutil import which

    host = module("firmware_tests", ROOT / "scripts/engineering/test_pilot_firmware.py")
    result = host.run_host_tests(
        ROOT / "engineering/pilot-firmware", tmp_path, which("cc")
    )
    assert result["groups"] == 4 and result["assertions"] >= 104000
    assert result["fuzz_bytes"] == 100000


def test_generated_contract_preserves_reversed_logical_adc_and_control_assignments():
    result = pilot(
        adc_channels=2,
        uart_baud=115200,
        sample_rate_hz=37,
        pin_assignments={"adc0": "PA1", "adc1": "PA0", "control": "PB1"},
    )
    header = hardware_header(result.design, result.spec)
    for line in (
        "BF_ADC0_CHANNEL 1U",
        "BF_ADC1_CHANNEL 0U",
        "BF_ADC_MASK 3U",
        "BF_CONTROL_PIN 1U",
        "BF_SAMPLE_RATE_HZ 37U",
        "BF_UART_BAUD 115200U",
        "BF_I2C_SCL_PORT GPIOB",
        "BF_I2C_SDA_PIN 7U",
        "BF_UART_TX_AF 1U",
    ):
        assert "#define " + line in header
    with pytest.raises(ValueError, match="disagrees"):
        hardware_header(
            result.design, result.spec.model_copy(update={"sample_rate_hz": 38})
        )


def image_fixture(tmp_path):
    image = bytearray(512)
    symbols = {
        "_stack": 0x20001000,
        "_sidata": 0x08000200,
        "_data": 0x20000000,
        "_edata": 0x20000000,
        "_bss": 0x20000000,
        "_ebss": 0x20000200,
        "last_adc_samples": 0x20000010,
        "SysTick_Handler": 0x08000100,
        "Fault_Handler": 0x08000120,
    }
    struct.pack_into("<I", image, 2 * 4, symbols["Fault_Handler"] | 1)
    struct.pack_into("<I", image, 3 * 4, symbols["Fault_Handler"] | 1)
    struct.pack_into("<I", image, 15 * 4, symbols["SysTick_Handler"] | 1)
    stack = tmp_path / "app.su"
    stack.write_text("source/bf_app.c:1:1:bf_tick\t32\tstatic\n")
    return image, symbols, stack


def symbol_text(symbols):
    return "\n".join(f"{value:08x} T {name}" for name, value in symbols.items())


@pytest.mark.parametrize(
    "mutation",
    [
        "systick",
        "fault",
        "bss",
        "sample",
        "data",
        "load",
        "stack",
        "dynamic",
        "missing",
    ],
)
def test_broken_target_vector_or_memory_evidence_fails(tmp_path, mutation):
    design = pilot().design
    image, symbols, stack = image_fixture(tmp_path)
    assert (
        verify_memory_and_vectors(image, symbol_text(symbols), design, [stack])[
            "reserved_stack_bytes"
        ]
        == 3584
    )
    if mutation == "systick":
        struct.pack_into("<I", image, 15 * 4, 0x08000131)
    elif mutation == "fault":
        struct.pack_into("<I", image, 3 * 4, 0x08000141)
    elif mutation == "bss":
        symbols["_ebss"] = 0x20002000
    elif mutation == "sample":
        symbols["last_adc_samples"] = 0x200001FF
    elif mutation == "data":
        symbols["_data"] = 0x10000000
    elif mutation == "load":
        symbols["_sidata"] = 0x09000000
    elif mutation == "stack":
        stack.write_text("main.c:1:1:main\t4096\tstatic\n")
    elif mutation == "dynamic":
        stack.write_text("main.c:1:1:main\t32\tdynamic,bounded\n")
    else:
        symbols.pop("SysTick_Handler")
    with pytest.raises(ValueError):
        verify_memory_and_vectors(image, symbol_text(symbols), design, [stack])


def test_reproducibility_compares_all_images_and_rejects_a_mutation(tmp_path):
    first, second = tmp_path / "first", tmp_path / "second"
    first.mkdir()
    second.mkdir()
    for name in ("application.elf", "application.bin", "application.hex"):
        (first / name).write_bytes(b"reviewed image")
        (second / name).write_bytes(b"reviewed image")
    assert assert_reproducible(first, second)["matched_images"] == 3
    (second / "application.elf").write_bytes(b"changed debug/source identity")
    with pytest.raises(ValueError, match="different"):
        assert_reproducible(first, second)


def test_generated_bench_records_have_no_invented_measurements_and_pinmap_is_model_bound(
    tmp_path,
):
    result = pilot(adc_channels=2, uart_baud=115200)
    generate_bench(tmp_path, result.design, "a" * 64, result.spec)
    for kind in ("development_board", "custom_pcb"):
        data = json.loads((tmp_path / f"bench/{kind}.record.json").read_text())
        record = validate_record(data, result.design, "a" * 64)
        assert record.board_kind == kind and record.status == "pending"
        assert all(
            m.observed is None and m.status == "pending" for m in record.measurements
        )
        assert all(c.raw_low is None for c in record.calibrations)
    points = json.loads((tmp_path / "bench/test-points.json").read_text())["terminals"]
    assert (
        next(t["net"] for t in points if t["reference"] == "J7" and t["pin"] == "2")
        == "SENSOR1"
    )
    assert (
        next(t["net"] for t in points if t["reference"] == "R2" and t["pin"] == "1")
        == "BOOT0"
    )


@pytest.mark.parametrize(
    "mutation",
    ["revision", "binary", "omit", "limits", "false-pass", "identity", "nan"],
)
def test_incomplete_or_wrong_physical_records_cannot_claim_completion(mutation):
    result = pilot()
    data = template(result.design, "a" * 64, "custom_pcb").model_dump(mode="json")
    if mutation == "revision":
        data["design_revision"] = "different-board"
    elif mutation == "binary":
        data["firmware_sha256"] = "b" * 64
    elif mutation == "omit":
        data["measurements"].pop()
    elif mutation == "limits":
        data["measurements"][0]["maximum"] = 100.0
    elif mutation == "false-pass":
        data["measurements"][0]["status"] = "passed"
    elif mutation == "nan":
        data["measurements"][0]["observed"] = float("nan")
    else:
        data["status"] = "complete"
    with pytest.raises((ValueError, ValidationError)):
        validate_record(data, result.design, "a" * 64)


def test_development_board_record_cannot_replace_custom_assembly_evidence(tmp_path):
    result = pilot()
    evidence = tmp_path / "measurement.json"
    raw = tmp_path / "simulated.raw"
    raw.write_text("Unit-test fixture only; no physical observation.\n")
    data = template(result.design, "a" * 64, "development_board").model_dump(
        mode="json"
    )
    data.update(
        status="complete",
        unit_serial="test-001",
        board_name="Test fixture",
        operator="Test",
        recorded_at="2026-12-09T10:00:00+03:30",
    )
    for item in data["measurements"]:
        item.update(
            status="passed",
            observed=item["minimum"],
            instrument_id="test-instrument",
            evidence_sha256="0" * 64,
            evidence_path=evidence.name,
        )
    for item in data["calibrations"]:
        item.update(
            raw_low=100,
            raw_high=3900,
            measured_low_mv=100,
            measured_high_mv=3000,
            instrument_id="test-instrument",
            evidence_sha256="0" * 64,
            evidence_path=evidence.name,
        )
    manifest = {
        "schema_version": 1,
        "identity": {
            k: data[k]
            for k in ("board_kind", "unit_serial", "design_revision", "firmware_sha256")
        },
        "observations": [
            {k: t[k] for k in ("id", "observed", "unit", "instrument_id")}
            for t in data["measurements"]
        ],
        "calibrations": [
            {
                k: c[k]
                for k in (
                    "channel",
                    "raw_low",
                    "raw_high",
                    "measured_low_mv",
                    "measured_high_mv",
                    "instrument_id",
                )
            }
            for c in data["calibrations"]
        ],
        "raw_files": [{"path": raw.name, "sha256": file_hash(raw)}],
    }
    evidence.write_text(json.dumps(manifest))
    for item in [*data["measurements"], *data["calibrations"]]:
        item["evidence_sha256"] = file_hash(evidence)
    assert validate_record(data, result.design, "a" * 64, tmp_path).status == "complete"
    assert BenchRecord.model_validate(data).board_kind == "development_board"
    data["board_kind"] = "custom_pcb"
    with pytest.raises(ValueError, match="assembly revision"):
        validate_record(data, result.design, "a" * 64, tmp_path)
    data["assembly_revision"] = result.design.revision
    with pytest.raises(ValueError, match="identity differs"):
        validate_record(data, result.design, "a" * 64, tmp_path)
    data["board_kind"] = "development_board"
    raw.write_text("modified")
    with pytest.raises(ValueError, match="changed"):
        validate_record(data, result.design, "a" * 64, tmp_path)


def test_pseudo_terminal_capture_preserves_raw_hash_and_never_grants_physical_pass(
    tmp_path,
):
    capture = module(
        "serial_capture", ROOT / "engineering/pilot-firmware/serial_capture.py"
    )
    master, slave = pty.openpty()
    stop = threading.Event()

    def device():
        pending = b""
        while not stop.is_set():
            ready, _, _ = select.select([master], [], [], 0.02)
            if not ready:
                continue
            pending += os.read(master, 4096)
            while b"\n" in pending:
                line, pending = pending.split(b"\n", 1)
                if line == b"PING":
                    os.write(
                        master,
                        b"boot diagnostic\r\nERR FRAME\r\nA0 0800\r\nOK BF3\r\nA0 0801\r\n",
                    )
                elif line == b"GET 0":
                    os.write(master, b"V0 2049 1651 N\r\nA0 0802\r\n")

    thread = threading.Thread(target=device)
    thread.start()
    try:
        result = capture.capture(
            os.ttyname(slave),
            9600,
            0.1,
            tmp_path / "capture",
            ["PING", "GET 0"],
            identity={"board_kind": "simulated_pty"},
        )
        assert (
            result["physical_test_status"] == "observations_only"
            and not result["engineering_approved"]
        )
        assert result["raw_sha256"] == file_hash(tmp_path / "capture/uart.raw")
        assert result["frames"] == 3
        assert [d["line"] for d in result["diagnostics"]] == [
            "boot diagnostic",
            "ERR FRAME",
        ]
        assert [r["command"] for r in result["responses"]] == ["PING", "GET 0"]
    finally:
        stop.set()
        thread.join(timeout=2)
        os.close(master)
        os.close(slave)


def test_host_capture_rejects_output_or_i2c_without_explicit_bench_option(tmp_path):
    capture = module(
        "serial_capture_options", ROOT / "engineering/pilot-firmware/serial_capture.py"
    )
    for command in (
        "OUT 1",
        " OUT 1",
        " OUT  1 ",
        "I2C 48 00 2",
        " I2C 48 00 2 ",
        "PING\nOUT 1",
    ):
        with pytest.raises(ValueError):
            capture.capture("/no-device", 9600, 1, tmp_path / "unused", [command])
    assert not (tmp_path / "unused").exists()


@pytest.mark.parametrize("mutation", ["host", "missing-hash", "hash-mismatch", "stack"])
def test_firmware_success_text_cannot_replace_complete_evidence(mutation):
    result = pilot()
    stages = {
        "native_design": {
            "erc": {"errors": 0},
            "drc": {"errors": 0, "parity_issues": 0, "unconnected": 0},
        },
        "rules": {"status": "passed", "supply_current_budget_a": 0.0675},
        "simulation": {
            "status": "passed",
            "maximum_adc_v": 3.0,
            "cutoff_hz": [159.139],
            "i2c_rise_s": 4e-7,
        },
        "firmware": {
            "status": "passed",
            "binary_bytes": 4500,
            "host_tests": {"status": "passed", "groups": 4, "fuzz_bytes": 100000},
            "reproducibility": {
                "status": "passed",
                "matched_images": 3,
                "hashes": {
                    name: {"first": "a" * 64, "second": "a" * 64}
                    for name in (
                        "application.elf",
                        "application.bin",
                        "application.hex",
                    )
                },
            },
            "memory": {
                "reserved_stack_bytes": 3500,
                "conservative_stack_bound_bytes": 900,
            },
        },
    }
    job = {"input_hash": "a" * 64, "attempt_id": "test"}
    stages["mechanics"] = {
        "status": "passed",
        "critical_conflicts": 0,
        "cam_readback": {"status": "passed", "critical_conflicts": 0},
    }
    accepted = coverage(result.design.model_dump(mode="json"), stages, job)
    assert len([r for r in accepted if r["status"] == "passed"]) == 11
    assert accepted[-1]["status"] == "pending"
    if mutation == "host":
        stages["firmware"]["host_tests"]["fuzz_bytes"] = 0
    elif mutation == "missing-hash":
        stages["firmware"]["reproducibility"]["hashes"].pop("application.elf")
    elif mutation == "hash-mismatch":
        stages["firmware"]["reproducibility"]["hashes"]["application.bin"]["second"] = (
            "b" * 64
        )
    else:
        stages["firmware"]["memory"]["conservative_stack_bound_bytes"] = 4000
    with pytest.raises(ValueError):
        coverage(result.design.model_dump(mode="json"), stages, job)
