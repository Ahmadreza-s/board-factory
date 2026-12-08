"""Revision-bound physical test fixtures. Generated records contain no measurements."""

import json
from pathlib import Path

from .config import file_hash, write_json
from .models import BenchEvidenceManifest, BenchRecord


def template(design, firmware_hash, kind):
    def test(id, description, unit, low, high):
        return {
            "id": id,
            "description": description,
            "unit": unit,
            "minimum": low,
            "maximum": high,
        }

    tests = [
        test(
            "rail",
            "3.3 V rail, no output load; functional bring-up window",
            "V",
            3.2,
            3.4,
        ),
        test(
            "current",
            "Input current with declared sensor allowance and idle control",
            "A",
            0.0,
            0.1,
        ),
        test(
            "startup-low",
            "J5.2 control level during reset and before OUT 1",
            "V",
            0.0,
            0.4,
        ),
        test("output-high", "J5.2 after OUT 1, logic load at most 2 mA", "V", 2.4, 3.6),
        test(
            "lease-off", "Time from last OUT 1 to low, nominal 1 s lease", "s", 0.9, 1.1
        ),
        test("fault-off", "Control low after malformed UART command", "V", 0.0, 0.4),
        test(
            "uart-errors",
            "Framing/overrun/telemetry errors in a 60 s capture",
            "1",
            0.0,
            0.0,
        ),
        test(
            "i2c-match",
            "Byte mismatches against a reviewed sensor datasheet/register value",
            "1",
            0.0,
            0.0,
        ),
        test(
            "i2c-nack",
            "Time from final command bit to final ERR I2C byte; 5 ms bus deadline plus full TX queue/reply wire time and 20 ms margin",
            "s",
            0.0,
            0.005 + (255 + 16) * 10 / design.firmware.uart_baud + 0.02,
        ),
        test(
            "swd",
            "SWD identification/readback/verify mismatch count on exact target",
            "1",
            0.0,
            0.0,
        ),
        test(
            "watchdog",
            "Reset after halting the main loop while allowing IWDG to run",
            "s",
            0.2,
            1.5,
        ),
    ]
    for channel in [s for s in design.firmware.signals if s.adc_channel is not None]:
        tests += [
            test(
                f"{channel.role}-cadence",
                "Capture frequency over at least 60 s; HSI tolerance included",
                "Hz",
                design.firmware.sample_rate_hz * 0.94,
                design.firmware.sample_rate_hz * 1.06,
            ),
            test(
                f"{channel.role}-residual",
                "Maximum absolute millivolt residual at independent 0.5/1.5/2.5 V points after two-point calibration; functional limit only",
                "V",
                0.0,
                0.05,
            ),
        ]
    return BenchRecord.model_validate(
        {
            "schema_version": 1,
            "board_kind": kind,
            "design_revision": design.revision,
            "firmware_sha256": firmware_hash,
            "target": design.firmware.part_number,
            "measurements": tests,
            "calibrations": [
                {"channel": i}
                for i in range(
                    len(
                        [
                            s
                            for s in design.firmware.signals
                            if s.adc_channel is not None
                        ]
                    )
                )
            ],
            "notes": [
                "All observations are intentionally empty. These are proposed functional bring-up limits, not product accuracy qualification.",
                "Record instrument serial/calibration, wiring, sensor MPN/register reference, temperature and hashed raw evidence before claiming any measured result.",
                "Development-board results never establish custom-PCB operation. Only exact STM32F030K6T6 targets use these images.",
                "Calibration is volatile and must be reapplied after every reset. C in GET marks an operator-supplied coefficient, not metrological certification.",
            ],
        }
    )


def validate_record(data, design, firmware_hash, evidence_root=None):
    record = BenchRecord.model_validate(data)
    expected = template(design, firmware_hash, record.board_kind)
    if (
        record.design_revision != design.revision
        or record.firmware_sha256 != firmware_hash
    ):
        raise ValueError("Bench evidence belongs to different design/firmware inputs")
    if {t.id for t in record.measurements} != {t.id for t in expected.measurements}:
        raise ValueError("Bench evidence omits or changes mandatory test identities")
    for observed in record.measurements:
        criterion = next(t for t in expected.measurements if t.id == observed.id)
        if (observed.unit, observed.minimum, observed.maximum) != (
            criterion.unit,
            criterion.minimum,
            criterion.maximum,
        ):
            raise ValueError(
                "Bench criterion was changed; review a new fixture revision"
            )
    if [c.channel for c in record.calibrations] != [
        c.channel for c in expected.calibrations
    ]:
        raise ValueError("Bench calibration channels differ from hardware")
    if record.status == "complete" and any(
        c.raw_low is None for c in record.calibrations
    ):
        raise ValueError("Complete bring-up needs measured channel calibration")
    for item in [*record.measurements, *record.calibrations]:
        if item.evidence_path:
            relative = Path(item.evidence_path)
            if (
                relative.is_absolute()
                or ".." in relative.parts
                or evidence_root is None
            ):
                raise ValueError(
                    "Physical evidence needs a bounded relative file in the record evidence directory"
                )
            path = Path(evidence_root) / relative
            if (
                path.is_symlink()
                or not path.resolve().is_relative_to(Path(evidence_root).resolve())
                or not path.is_file()
                or file_hash(path) != item.evidence_sha256
            ):
                raise ValueError(
                    "Physical evidence is missing, changed or outside the record directory"
                )
            evidence = BenchEvidenceManifest.model_validate_json(path.read_text())
            identity = {
                "board_kind": record.board_kind,
                "unit_serial": record.unit_serial,
                "design_revision": record.design_revision,
                "firmware_sha256": record.firmware_sha256,
            }
            if evidence.identity.model_dump(mode="json") != identity:
                raise ValueError(
                    "Physical evidence identity differs from the exact board kind/unit/revision/firmware"
                )
            if hasattr(item, "observed"):
                observed = next(
                    (o for o in evidence.observations if o.id == item.id), None
                )
                if observed is None or (
                    observed.observed,
                    observed.unit,
                    observed.instrument_id,
                ) != (item.observed, item.unit, item.instrument_id):
                    raise ValueError(
                        "Recorded measurement differs from its scoped evidence observation"
                    )
            else:
                observed = next(
                    (c for c in evidence.calibrations if c.channel == item.channel),
                    None,
                )
                keys = (
                    "raw_low",
                    "raw_high",
                    "measured_low_mv",
                    "measured_high_mv",
                    "instrument_id",
                )
                if observed is None or any(
                    getattr(observed, k) != getattr(item, k) for k in keys
                ):
                    raise ValueError(
                        "Recorded calibration differs from its scoped evidence observation"
                    )
            for raw in evidence.raw_files:
                relative_raw = Path(raw.path)
                raw_path = path.parent / relative_raw
                if (
                    relative_raw.is_absolute()
                    or ".." in relative_raw.parts
                    or raw_path.is_symlink()
                    or not raw_path.resolve().is_relative_to(
                        Path(evidence_root).resolve()
                    )
                    or not raw_path.is_file()
                    or file_hash(raw_path) != raw.sha256
                ):
                    raise ValueError(
                        "Raw physical evidence is missing, changed or outside the record directory"
                    )
                if raw_path.suffix == ".json":
                    captured = json.loads(raw_path.read_text())
                    if (
                        isinstance(captured, dict)
                        and "identity" in captured
                        and captured["identity"] != identity
                    ):
                        raise ValueError(
                            "Raw capture belongs to a different board kind/unit/revision/firmware"
                        )
    return record


def generate_bench(out, design, firmware_hash, spec):
    folder = out / "bench"
    for kind in ("development_board", "custom_pcb"):
        write_json(
            folder / (kind + ".record.json"),
            template(design, firmware_hash, kind).model_dump(mode="json"),
        )
    write_json(folder / "record.schema.json", BenchRecord.model_json_schema())
    write_json(
        folder / "evidence.schema.json", BenchEvidenceManifest.model_json_schema()
    )
    terminals = []
    placements = {p.reference: p for p in design.geometry.placements}
    for part in design.parts:
        if part.reference.startswith("J") or part.reference in (
            "R2",
            "R8",
            "R9",
            "C2",
            "C5",
        ):
            placement = placements[part.reference]
            for pin in part.pins:
                net = next(
                    (
                        n.name
                        for n in design.nets
                        if any(
                            t.reference == part.reference and t.pin == pin.number
                            for t in n.terminals
                        )
                    ),
                    None,
                )
                terminals.append(
                    {
                        "reference": part.reference,
                        "pin": pin.number,
                        "net": net,
                        "component_origin_mm": [placement.x_mm, placement.y_mm],
                        "coordinate_system": "Board model: lower-left, x right/y up; individual pad position is in native KiCad",
                    }
                )
    write_json(
        folder / "test-points.json",
        {"design_revision": design.revision, "terminals": terminals},
    )
    (
        folder / "BRINGUP.md"
    ).write_text(f"""# STM32 functional bring-up — {design.revision}

Target: STM32F030K6T6TR only. Firmware BIN SHA-256: `{firmware_hash}`.
Nominal acquisition: {spec.sample_rate_hz} Hz/channel, UART {spec.uart_baud} baud, 8N1, 3.3 V TTL.
No board has been programmed by generation. Record software evidence separately from all physical observations.

1. Inspect the unpowered assembly against BOM/native files; check 5 V/GND and 3.3 V/GND resistance and orientation. Use current-limited regulated 5 V (start at 100 mA), a calibrated DMM, oscilloscope/logic analyzer, precision 0–3.0 V source, 3.3 V USB UART, ST-Link/OpenOCD and a reviewed 3.3 V I2C sensor or fixture. Connect common ground. Do not connect a PC RS-232 voltage-level port. J1 supplies power; J4.1 is voltage sense, not a second power input.
2. Measure the 3.3 V rail, idle current, NRST/BOOT0 and J5.2 low before programming. Stop on abnormal current/rail levels. Test-point pin/net map is test-points.json; verify physical pin 1 in native KiCad. J2: 1=3V3, 2=MCU TX, 3=MCU RX, 4=GND; J3: 1=3V3, 2=SCL, 3=SDA, 4=GND; J4: 1=3V3, 2=GND, 3=SWDIO, 4=SWCLK, 5=NRST; J5: 1=3V3, 2=control out, 3=GND. J6/J7: 1=3V3, 2=analog sensor input, 3=GND. The MCU side of each RC is R8/C8 or R9/C9. Inspect probe loading.
3. Identify the exact connected MCU before any erase. Save existing firmware if required. After reviewing this binary, an explicit operator command may program/verify using `openocd -f interface/stlink.cfg -f target/stm32f0x.cfg -c 'program firmware/build/application.elf verify reset exit'` from the package root. Generation never runs this command. A different development MCU needs a reviewed target adaptation.
4. Open UART; wait for A0/A1 raw frames and PING/STAT. Capture at least 60 s and count channel frames, timing, gaps and malformed lines. STAT reports fault bits, samples, missed deadlines and dropped TX frames. Use GET per channel for raw/mV/N-or-C. Millivolts initially assume exactly 3300 mV; raw codes are authoritative until measured calibration.
5. Disconnect normal sensors and apply two measured calibration voltages (suggested 0.1 V and 2.8 V within the hardware 0–3.0 V envelope). Normal declared sensor range is {spec.adc_min_v}–{spec.adc_max_v} V. Record source voltage and settled raw counts, averaging repeated readings externally. Require raw span >=256. Send `CAL channel rawLow rawHigh measuredLow_mV measuredHigh_mV`, then check independent points inside the declared sensor range (for 0–3 V, use 0.5/1.5/2.5 V). Record residuals; the proposed 50 mV functional limit does not certify application accuracy. Repeat CAL after reset; coefficients are RAM-only. The hardware ADC self-calibration runs at every boot.
6. With a reviewed sensor/module within the external current allowance, inspect its datasheet and pull-ups. `I2C 48 00 2` is only an example: choose a documented safe 8-bit register pointer/address before sending. Verify byte order/value externally. No generic sensor interpretation or arbitrary write is implemented. Test absent-address NACK and stuck-line timeout; the firmware resets its peripheral and releases open-drain pins, but a physically stuck slave can require operator recovery/power cycling.
7. With only a logic load <=2 mA at J5.2, send CLEAR, then OUT 1. Renew deliberately before the 1000 ms lease expires. Verify OUT 0, reset, invalid command, UART errors and stale ADC all return low. SysTick also expires the lease while a main-loop transaction is waiting; the independent watchdog resets a stalled main loop. Its 624/32 settings target about 0.5 s at nominal 40 kHz LSI; measure actual timing. Do not use this bench protocol as an actuator safety system.
8. Fill development_board.record.json OR custom_pcb.record.json with the actual unit, operator, instruments and raw evidence hashes. Custom-PCB assembly revision must match this design. Never copy a development-board pass into a PCB record. Validate using the matching repository's bench validator. Keep incomplete measurements pending; no generated result constitutes engineering approval.
""")
    return {
        "status": "generated_pending_measurements",
        "test_points": len(terminals),
        "records": ["development_board", "custom_pcb"],
        "physical_execution": "not tested",
    }
