"""Deterministic synthesis for the reviewed low-voltage STM32 product family."""

import json
import math
import sys

from .config import ROOT, digest, file_hash
from .models import EngineeringDesign, PilotSpec

DEFAULT_PINS = {
    "adc0": "PA0",
    "adc1": "PA1",
    "uart_tx": "PA9",
    "uart_rx": "PA10",
    "i2c_scl": "PB6",
    "i2c_sda": "PB7",
    "control": "PB0",
    "led": "PB5",
    "swdio": "PA13",
    "swclk": "PA14",
}


class PinPlanningError(ValueError):
    pass


class FilterSelectionError(ValueError):
    pass


def library(root=ROOT):
    folder = root / "engineering/library/v1"
    records = json.loads((folder / "assets.json").read_text())
    for name, fingerprint in records.items():
        path = folder / name
        if (
            path.is_symlink()
            or not path.resolve().is_relative_to(folder.resolve())
            or file_hash(path) != fingerprint
        ):
            raise ValueError(f"Controlled library integrity failure: {name}")
    data = json.loads((folder / "parts.json").read_text())
    return data, digest(records)


def plan_pins(spec, data):
    pins = dict(DEFAULT_PINS)
    if spec.adc_channels == 1:
        del pins["adc1"]
    errors = []
    for role, pin in spec.pin_assignments.items():
        if role not in pins:
            errors.append(f"Unknown or inactive signal role: {role}")
        else:
            pins[role] = pin.upper()
    allowed = {
        "adc0": {"PA0", "PA1"},
        "adc1": {"PA0", "PA1"},
        "control": {"PB0", "PB1"},
        "uart_tx": {"PA9", "PB6"},
        "uart_rx": {"PA10", "PB7"},
        "i2c_scl": {"PB6"},
        "i2c_sda": {"PB7"},
        "led": {"PB5"},
        "swdio": {"PA13"},
        "swclk": {"PA14"},
    }
    owners = {}
    for role, pin in pins.items():
        if pin not in allowed[role]:
            errors.append(f"{role} cannot use {pin} in this exact MCU/package profile")
        if pin in ("PA13", "PA14") and role not in ("swdio", "swclk"):
            errors.append(f"{pin} is reserved for SWD")
        if pin in owners:
            errors.append(f"Pin conflict: {role} and {owners[pin]} both require {pin}")
        owners[pin] = role
    if errors:
        raise PinPlanningError("; ".join(errors))
    available = set(data["mcu_pinout"].values())
    if not set(pins.values()) <= available:
        raise PinPlanningError("A selected GPIO is absent from the LQFP32 pinout")
    return pins


def select_filter(spec, data):
    candidates = []
    for resistor in ("r1k", "r4k7", "r10k"):
        for capacitor in ("c10n", "c100n"):
            cutoff = 1 / (
                2
                * math.pi
                * data["parts"][resistor]["nominal"]
                * data["parts"][capacitor]["nominal"]
            )
            candidates.append(
                (abs(cutoff / spec.cutoff_hz - 1), resistor, capacitor, cutoff)
            )
    error, resistor, capacitor, cutoff = min(candidates)
    if error > spec.cutoff_tolerance_pct / 100:
        raise FilterSelectionError(
            "No reviewed RC combination meets the nominal cutoff. Supported nominal cutoffs (Hz): "
            + ", ".join(f"{c[3]:.3f}" for c in sorted(candidates, key=lambda x: x[3]))
        )
    return resistor, capacitor, cutoff


def synthesize(spec: PilotSpec, request_hash: str, root=ROOT):
    data, lib_hash = library(root)
    mapping = plan_pins(spec, data)
    resistor_key, capacitor_key, cutoff = select_filter(spec, data)
    sys.path.insert(0, str(root / "scripts/engineering"))
    from pilot_sexpr import child, children, loads

    symbols = {
        s[1]: s
        for s in children(
            loads((root / "engineering/library/v1/BoardFactory.kicad_sym").read_text()),
            "symbol",
        )
    }
    cx, cy = spec.width_mm / 2, spec.height_mm / 2
    compact = spec.width_mm < 80 or spec.height_mm < 55
    choices, placements, net_assignments = {}, {}, {}

    def add(ref, key, nets, x, y, rotation=0):
        choices[ref] = key
        net_assignments[ref] = nets
        placements[ref] = {
            "reference": ref,
            "x_mm": float(x),
            "y_mm": float(y),
            "rotation_deg": float(rotation),
            "side": "top",
        }

    gpio_nets = {
        role: ("ADC" + role[-1] if role.startswith("adc") else role.upper())
        for role in mapping
    }
    mcu_nets = {
        pad: (
            "3V3"
            if name in ("VDD", "VDDA")
            else "GND"
            if name == "VSS"
            else "NRST"
            if name == "NRST"
            else "BOOT0"
            if name == "BOOT0"
            else None
        )
        for pad, name in data["mcu_pinout"].items()
    }
    for role, pin in mapping.items():
        pad = next(pad for pad, name in data["mcu_pinout"].items() if name == pin)
        mcu_nets[pad] = gpio_nets[role]
    add("U1", "mcu", mcu_nets, cx, cy)
    # Place by the actual controlled pad geometry, not an arbitrary symbol grid.
    # LQFP32: VDD1 is west/north, VDD17 east/south, VDDA5 west;
    # PB5/6/7/BOOT0 are north and PB0/1 south. Coordinates use Y up.
    power_x = 12.5 if compact else 16
    power_y = spec.height_mm - (10 if compact else 14)
    add("U2", "ldo", {"1": "GND", "2": "3V3", "3": "5V"}, power_x, power_y, 180)
    add(
        "J1",
        "header2",
        {"1": "5V", "2": "GND"},
        12 if compact else 4,
        spec.height_mm - (4 if compact else 13),
        270 if compact else 0,
    )
    add("C1", "c4u7", {"1": "5V", "2": "GND"}, power_x - 4, power_y, 180)
    add("C2", "c4u7", {"1": "3V3", "2": "GND"}, power_x + 4, power_y + 0.95)
    add("C3", "c100n", {"1": "3V3", "2": "GND"}, cx - 7.15, cy + 4.3, 180)
    add("C4", "c100n", {"1": "3V3", "2": "GND"}, cx + 7.3, cy - 2.8)
    add("C5", "c10n", {"1": "3V3", "2": "GND"}, cx - 6.45, cy + 0.55, 270)
    add("C6", "c1u", {"1": "3V3", "2": "GND"}, cx - 6.45, cy - 3.1, 90)
    add("R1", "r10k", {"1": "3V3", "2": "NRST"}, cx - 11.5, cy + 6.6)
    add("C7", "c100n", {"1": "NRST", "2": "GND"}, cx - 7.7, cy + 6.9)
    add("R2", "r10k", {"1": "BOOT0", "2": "GND"}, cx - 1.8, cy + 7.2, 270)
    add(
        "J2",
        "header4",
        {"1": "3V3", "2": "UART_TX", "3": "UART_RX", "4": "GND"},
        spec.width_mm - 4,
        cy + 1.27,
    )
    add(
        "J3",
        "header4",
        {"1": "3V3", "2": "I2C_SCL", "3": "I2C_SDA", "4": "GND"},
        cx - (7 if compact else 15),
        spec.height_mm - 4,
        270,
    )
    add("R3", "r4k7", {"1": "3V3", "2": "I2C_SCL"}, cx + 0.8, cy + 7.2, 90)
    add("R4", "r4k7", {"1": "3V3", "2": "I2C_SDA"}, cx - 4.8, cy + 7.3, 90)
    add(
        "J4",
        "header5",
        {"1": "3V3", "2": "GND", "3": "SWDIO", "4": "SWCLK", "5": "NRST"},
        cx + (8 if compact else 4),
        spec.height_mm - 4,
        270,
    )
    add("R5", "r1k", {"1": "3V3", "2": "LED_A"}, cx + 4.1, cy + 11.8, 90)
    add("D1", "led", {"1": "LED", "2": "LED_A"}, cx + 4.1, cy + 8.0, 270)
    add("R6", "r330", {"1": "CONTROL", "2": "CONTROL_OUT"}, cx + 4.2, cy - 7.2, 90)
    add("R7", "r10k", {"1": "CONTROL", "2": "GND"}, cx + 1.2, cy - 7.2, 90)
    add(
        "J5",
        "header3",
        {"1": "3V3", "2": "CONTROL_OUT", "3": "GND"},
        cx + 14,
        4,
        90,
    )
    for index in range(spec.adc_channels):
        # Preserve locality to PA0/PA1 when the caller swaps channel roles.
        slot = int(mapping[f"adc{index}"][-1])
        add(
            f"J{6 + index}",
            "header3",
            {"1": "3V3", "2": f"SENSOR{index}", "3": "GND"},
            4,
            cy + 4 - slot * 9 if compact else cy + 1.27 - slot * 11.77,
        )
        add(
            f"R{8 + index}",
            resistor_key,
            {"1": f"SENSOR{index}", "2": f"ADC{index}"},
            cx - 14.6,
            cy - 1.1 - slot * 2.25,
        )
        add(
            f"C{8 + index}",
            capacitor_key,
            {"1": f"ADC{index}", "2": "GND"},
            cx - 9.4,
            cy - 1.1 - slot * 2.25,
            180,
        )
    for i, (x, y) in enumerate(
        [
            (4, 4),
            (spec.width_mm - 4, 4),
            (4, spec.height_mm - 4),
            (spec.width_mm - 4, spec.height_mm - 4),
        ]
    ):
        add(f"H{i + 1}", "mount", {}, x, y)
    sources = [
        {
            "id": "brief",
            "title": "User prompt and explicit answers",
            "locator": "prompt:" + request_hash,
            "revision": request_hash,
            "kind": "source_fact",
        },
        {
            "id": "pilot-profile",
            "title": "Reviewed sensor/control family and declared assumptions",
            "locator": "engineering/pilot-profile.json",
            "revision": "1.2.0",
            "kind": "assumption",
        },
        {
            "id": "controlled-library",
            "title": "Reviewed pin, symbol, footprint and component library",
            "locator": "engineering/library/v1/parts.json",
            "revision": lib_hash,
            "kind": "source_fact",
        },
        {
            "id": "firmware-registers",
            "title": "ST STM32F0x0 reference manual: ADC, SysTick, USART, I2C and IWDG",
            "locator": "https://www.st.com/resource/en/reference_manual/DM00091010.pdf",
            "revision": "RM0360 Rev 5, May 2023",
            "kind": "source_fact",
        },
        {
            "id": "firmware-policy",
            "title": "Reviewed portable firmware, protocol and proposed functional bench criteria",
            "locator": "engineering/pilot-firmware/README.md",
            "revision": "BF3-1.0.0",
            "kind": "assumption",
        },
    ]
    parts, nets = [], {}
    for ref, key in choices.items():
        item = data["parts"][key]
        symbol = symbols[item["symbol"]]
        pins = []
        for unit in children(symbol, "symbol"):
            for pin in children(unit, "pin"):
                number = str(child(pin, "number")[1])
                net = net_assignments[ref].get(number)
                kind = str(pin[1])
                kind = {
                    "power_in": "power",
                    "power_out": "power",
                    "open_collector": "output",
                }.get(kind, kind)
                if kind not in ("input", "output", "bidirectional", "power", "passive"):
                    kind = "unspecified"
                pins.append(
                    {
                        "number": number,
                        "name": str(child(pin, "name")[1]),
                        "electrical_type": kind,
                        "net": net,
                        "no_connect": net is None,
                    }
                )
                if net:
                    nets.setdefault(net, []).append({"reference": ref, "pin": number})
        if not pins:
            pins = [
                {
                    "number": "mount-1",
                    "name": "NPTH mounting hole",
                    "electrical_type": "passive",
                    "net": None,
                    "no_connect": True,
                }
            ]
        parts.append(
            {
                "reference": ref,
                "value": item["value"],
                "manufacturer_part_number": item["mpn"],
                "package": item["package"],
                "symbol": "BoardFactory:" + item["symbol"],
                "footprint": "BoardFactory:" + item["footprint"],
                "library_revision": lib_hash,
                "evidence_ids": ["controlled-library"],
                "pins": pins,
            }
        )
    signals = []
    for role, pin in mapping.items():
        channel = int(pin[-1]) if role.startswith("adc") else None
        af = data["alternate_functions"].get(pin, {}).get(role)
        pad = next(pad for pad, name in data["mcu_pinout"].items() if name == pin)
        signals.append(
            {
                "role": role,
                "terminal": {"reference": "U1", "pin": pad},
                "net": gpio_nets[role],
                "port": pin[1],
                "pin": int(pin[2:]),
                "alternate_function": af,
                "adc_channel": channel,
                "active_low": role == "led",
            }
        )
    requirements = [
        (
            "REQ-NATIVE",
            "Zero native ERC/DRC errors and complete schematic/PCB/model parity",
            "1",
            0,
            0,
            "native_check",
            ["native_design"],
        ),
        (
            "REQ-RC",
            "Nominal per-channel input filter cutoff, with explicit component-tolerance envelope reported separately",
            "Hz",
            spec.cutoff_hz * (1 - spec.cutoff_tolerance_pct / 100),
            spec.cutoff_hz * (1 + spec.cutoff_tolerance_pct / 100),
            "simulation",
            ["simulation"],
        ),
        (
            "REQ-ADC",
            "Nominal ADC input maximum stays within the declared supported range",
            "V",
            0,
            spec.adc_max_v,
            "simulation",
            ["simulation"],
        ),
        (
            "REQ-I2C",
            "100 kHz I2C rise time at assumed maximum 100 pF bus capacitance",
            "s",
            0,
            1e-6,
            "simulation",
            ["simulation"],
        ),
        (
            "REQ-POWER",
            "Declared rail current budget including external sensor allowance",
            "A",
            0,
            0.1,
            "inspection",
            ["rules"],
        ),
        (
            "REQ-FW",
            "Functional firmware builds for the exact MCU within its flash budget",
            "byte",
            1,
            32768,
            "build",
            ["firmware"],
        ),
        (
            "REQ-FW-HOST",
            "Portable ADC/scaling/scheduler/protocol/control and I2C fault-injection tests pass under memory and undefined-behavior sanitizers",
            "1",
            4,
            4,
            "build",
            ["firmware_host"],
        ),
        (
            "REQ-FW-REPRO",
            "Independent build directories produce identical ELF, BIN and HEX images",
            "1",
            3,
            3,
            "build",
            ["firmware_reproducibility"],
        ),
        (
            "REQ-FW-STACK",
            "Static RAM leaves at least 1024 bytes for the stack; reviewed conservative compiler frame sum fits that reserve",
            "byte",
            1024,
            4096,
            "build",
            ["firmware_memory"],
        ),
        (
            "REQ-MECHANICS",
            "Revision-bound native enclosure and independent STEP/STL/clearance readback have no critical conflicts within the declared component-envelope assumptions",
            "1",
            0,
            0,
            "native_check",
            ["mechanics"],
        ),
        (
            "REQ-CAM",
            "Independent Gerber/drill/BOM/placement readback matches accepted board connectivity and geometry",
            "1",
            0,
            0,
            "native_check",
            ["cam_readback"],
        ),
        (
            "REQ-PHYSICAL",
            "Validate actual power, ADC accuracy, timing, I2C, UART, control and SWD on assembled hardware",
            "1",
            None,
            None,
            "physical_test",
            ["physical_bringup"],
        ),
    ]
    revision = (
        "p3-"
        + digest(
            {
                "spec": spec.model_dump(mode="json"),
                "request_hash": request_hash,
                "library_hash": lib_hash,
            }
        )[:20]
    )
    model = EngineeringDesign.model_validate(
        {
            "schema_version": 1,
            "id": "stm32-sensor-" + request_hash[:16],
            "revision": revision,
            "title": f"STM32 sensor/control · {spec.adc_channels} analog channel(s)",
            "requirements": [
                {
                    "id": i,
                    "statement": s,
                    "unit": u,
                    "minimum": float(a) if a is not None else None,
                    "maximum": float(b) if b is not None else None,
                    "acceptance": m,
                    "test_ids": t,
                    "evidence_ids": ["brief", "pilot-profile", "controlled-library"]
                    + (
                        ["firmware-registers", "firmware-policy"]
                        if i.startswith("REQ-FW") or i == "REQ-PHYSICAL"
                        else []
                    ),
                }
                for i, s, u, a, b, m, t in requirements
            ],
            "sources": sources,
            "parts": parts,
            "nets": [
                {
                    "name": name,
                    "domain": "3.3V"
                    if name == "3V3"
                    else "5V"
                    if name == "5V"
                    else "ground"
                    if name == "GND"
                    else None,
                    "terminals": terminals,
                }
                for name, terminals in sorted(nets.items())
            ],
            "geometry": {
                "units": "mm",
                "coordinate_system": "board-lower-left-x-right-y-up",
                "kicad_origin": {"x_mm": 100.0, "y_mm": 100.0},
                "width_mm": spec.width_mm,
                "height_mm": spec.height_mm,
                "thickness_mm": 1.6,
                "copper_layers": ["F.Cu", "B.Cu"],
                "outline_source": "Generated rectangular pilot outline",
                "mounting_holes": [
                    {
                        "reference": f"H{i + 1}",
                        "x_mm": float(x),
                        "y_mm": float(y),
                        "diameter_mm": 2.7,
                    }
                    for i, (x, y) in enumerate(
                        [
                            (4, 4),
                            (spec.width_mm - 4, 4),
                            (4, spec.height_mm - 4),
                            (spec.width_mm - 4, spec.height_mm - 4),
                        ]
                    )
                ],
                "placements": list(placements.values()),
                "clearance_mm": 0.2,
                "copper_edge_clearance_mm": 0.3,
                "component_height_assumption_mm": 10.0,
            },
            "firmware": {
                "mcu_reference": "U1",
                "part_number": "STM32F030K6T6TR",
                "cpu": "cortex-m0",
                "flash_start": 0x08000000,
                "flash_bytes": 32768,
                "ram_start": 0x20000000,
                "ram_bytes": 4096,
                "clock_hz": 8000000,
                "clock_source": "Internal HSI; no external crystal",
                "uart_baud": spec.uart_baud,
                "sample_rate_hz": spec.sample_rate_hz,
                "application_version": "BF3-1.0.0",
                "signals": signals,
            },
            "assumptions": [
                "Regulated 5 V ±5% input; 3.3 V rail tolerance follows the MCP1700 datasheet",
                "Single-ended low-impedance sensors (source resistance ≤100 Ohm); normal inputs remain within 0–3.0 V",
                "RC target is nominal; 1% resistor/10% capacitor and 0–100 Ohm source sweeps are reported",
                "The RC network conditions nominal sensor inputs; anti-alias filtering is not qualified by this profile",
                "I2C 100 kHz, bus capacitance ≤100 pF; external pull-ups must be accounted for",
                "Control is a 3.3 V logic output for ≤2 mA loads; no actuator driver",
                "External sensors share the regulated rail, with a declared total current allowance",
                f"Selected nominal RC cutoff: {cutoff:.6f} Hz",
                "BF3 firmware: nominal 3.3 V ADC scaling until measured two-point calibration; calibration is volatile",
                "Control is explicitly commanded for a renewable 1000 ms lease; reset and detected faults default low",
                "I2C supports bounded 8-bit register reads on a single-master standard-mode bus; sensor-specific decoding is external",
            ],
            "unknowns": [
                "Physical bring-up, EMC/ESD, thermal and regulator transient behavior remain unverified",
                "Capacitor effective capacitance under DC bias and procurement substitutions require engineering review",
                "Register adapter, ADC absolute accuracy, serial timing and watchdog/output timing require physical evidence",
                "Enclosure uses assumed component heights and service openings; mating-plug fit, material, fasteners, thermal performance and production approval remain unqualified",
            ],
        }
    )
    # Revision identity includes the complete synthesized model, including
    # placement, assumptions and firmware pins, rather than only the brief.
    return model.model_copy(
        update={
            "revision": "p3-"
            + digest(model.model_dump(mode="json", exclude={"revision"}))[:20]
        }
    )


def check_rules(design, spec, root=ROOT):
    data, fingerprint = library(root)
    plan_pins(spec, data)
    expected = synthesize(
        spec, next(s.revision for s in design.sources if s.id == "brief"), root
    )
    if design != expected:
        raise ValueError("Design differs from the deterministic reviewed synthesis")
    mcu = next(p for p in design.parts if p.reference == "U1")
    if {p.number: p.name for p in mcu.pins} != data["mcu_pinout"]:
        raise ValueError("Exact MCU pinout does not match the reviewed device source")
    ldo = next(p for p in design.parts if p.reference == "U2")
    if {p.number: p.name for p in ldo.pins} != data["ldo_pinout"]:
        raise ValueError("LDO pin mapping differs from the reviewed package")
    for pad in ("1", "5", "17"):
        if next(p for p in mcu.pins if p.number == pad).net != "3V3":
            raise ValueError("Every VDD/VDDA pin must share the 3.3 V supply")
    for pad in ("16", "32"):
        if next(p for p in mcu.pins if p.number == pad).net != "GND":
            raise ValueError("Every VSS pin must connect to ground")
    budget = (20 + spec.sensor_current_ma + 3.5 + 2 + 2 + 20) / 1000
    if budget > 0.1 or spec.supply_v * 1.05 > data["parts"]["ldo"]["maximum_input_v"]:
        raise ValueError("Supply or power budget exceeds the reviewed limits")
    return {
        "status": "passed",
        "library_hash": fingerprint,
        "mcu_pin_count": 32,
        "unused_gpio_explicit": True,
        "supply_current_budget_a": budget,
        "external_sensor_allowance_ma": spec.sensor_current_ma,
        "ldo_dissipation_upper_estimate_w": (5.25 - 3.201) * budget,
        "checks": [
            "Exact MPN/package/symbol/pad mapping",
            "All supply and ground pins connected",
            "Per-VDD decoupling and VDDA 10nF+1uF",
            "Defined NRST and BOOT0",
            "Reserved SWD and valid alternate functions",
            "No GPIO conflicts",
            "3.3V-domain compatibility",
            "Regulator envelope and declared current budget",
            "Two-layer geometry and explicit no-connects",
        ],
        "physical_validation": "pending",
    }
