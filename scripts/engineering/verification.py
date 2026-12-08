"""Independent checks of the fixed board, numeric results and firmware image."""

import math
import re
import struct
import xml.etree.ElementTree as ET


def validate_fixed_contract(contract):
    mcu = contract["mcu"]
    if (
        mcu["part_number"] != "STM32F030K6T6TR"
        or mcu["cpu"] != "cortex-m0"
        or mcu["flash_bytes"] != 32768
        or mcu["ram_bytes"] != 4096
    ):
        raise ValueError(
            "This fixed firmware fixture supports only STM32F030K6T6TR, Cortex-M0, 32 KiB flash and 4 KiB RAM"
        )
    if contract["firmware"]["clock_hz"] != 8000000:
        raise ValueError("Fixed firmware requires the 8 MHz HSI clock")
    signals = contract["signals"]
    expected = {
        "led": ("B", 5),
        "uart_tx": ("A", 9),
        "uart_rx": ("A", 10),
        "adc": ("A", 0),
    }
    if any(
        (signals[name]["port"], signals[name]["pin"]) != value
        for name, value in expected.items()
    ):
        raise ValueError(
            "Firmware pin assignment is outside the reviewed fixed fixture"
        )
    if signals["adc"]["channel"] != 0 or not signals["led"]["active_low"]:
        raise ValueError("Unsupported ADC channel or LED polarity")
    if (
        signals["uart_tx"]["alternate_function"] != 1
        or signals["uart_rx"]["alternate_function"] != 1
    ):
        raise ValueError("Unsupported UART alternate function")


def numeric_value(value):
    match = re.fullmatch(
        r"\s*(\d+(?:\.\d+)?)\s*([pnumk]?)(?:f|ohms?)?\s*", value.lower()
    )
    if not match:
        raise ValueError(f"Unsupported nominal component value: {value}")
    scale = {"p": 1e-12, "n": 1e-9, "u": 1e-6, "m": 1e-3, "": 1, "k": 1e3}
    return float(match[1]) * scale[match[2]]


def verify_pinmap(board, contract, netlist):
    if board["copper_layers"] != contract["pcb"]["copper_layers"]:
        raise ValueError(
            "Board copper layers differ from the reference stack-up contract"
        )
    for dimension in ["width_mm", "height_mm", "thickness_mm"]:
        if abs(board[dimension] - contract["pcb"][dimension]) > 1e-5:
            raise ValueError(f"Reference PCB dimension mismatch: {dimension}")
    parts = {part["reference"]: part for part in board["parts"]}
    mcu = parts[contract["mcu"]["reference"]]
    if (
        mcu["value"] != contract["mcu"]["schematic_value"]
        or mcu["footprint"] != contract["mcu"]["footprint"]
    ):
        raise ValueError(
            "Reference MCU value or physical package differs from the hardware contract"
        )
    schematic = ET.parse(netlist).getroot()
    pin_nets = {}
    for net in schematic.findall("./nets/net"):
        for node in net.findall("node"):
            key = (node.get("ref"), node.get("pin"))
            if key in pin_nets and pin_nets[key] != net.get("name"):
                raise ValueError(f"Schematic pin belongs to two nets: {key}")
            pin_nets[key] = net.get("name")
    component_refs = {
        component.get("ref") for component in schematic.findall("./components/comp")
    }
    differences = []
    comparisons = 0
    for reference, part in parts.items():
        if reference not in component_refs:
            # Mounting holes must also exist in the source schematic.
            differences.append(f"PCB reference missing from schematic: {reference}")
        for pad in part["pads"]:
            if (
                not pad["pin"]
                or not pad["net"]
                or pad["net"].startswith("unconnected-")
            ):
                continue
            comparisons += 1
            if pin_nets.get((reference, pad["pin"])) != pad["net"]:
                differences.append(
                    f"{reference}.{pad['pin']}: PCB={pad['net']}, schematic={pin_nets.get((reference, pad['pin']))}"
                )
    for name, signal in contract["signals"].items():
        for reference, pad in [
            (mcu["reference"], signal["mcu_pad"]),
            (signal["connector"], signal["connector_pad"]),
        ]:
            nets = {
                item["net"] for item in parts[reference]["pads"] if item["pin"] == pad
            }
            if (
                nets != {signal["net"]}
                or pin_nets.get((reference, pad)) != signal["net"]
            ):
                differences.append(
                    f"Contract signal mismatch: {name} at {reference}.{pad}"
                )
    if differences:
        raise ValueError("Pin/net readback failed:\n" + "\n".join(differences))
    return {
        "status": "passed",
        "checked_connected_pads": comparisons,
        "contract_signals": len(contract["signals"]),
        "mcu": contract["mcu"]["part_number"],
    }


def reset_parameters(board, contract):
    parts = {part["reference"]: part for part in board["parts"]}
    spec = contract["simulation"]
    resistor, capacitor = parts[spec["resistor"]], parts[spec["capacitor"]]
    if {pad["net"] for pad in resistor["pads"]} != {
        spec["input_net"],
        spec["output_net"],
    }:
        raise ValueError("Reset resistor is not connected as specified")
    if {pad["net"] for pad in capacitor["pads"]} != {
        spec["output_net"],
        spec["ground_net"],
    }:
        raise ValueError("Reset capacitor is not connected as specified")
    return numeric_value(resistor["value"]), numeric_value(capacitor["value"])


def verify_simulation(log, resistance, capacitance, supply):
    values = {}
    for key in ["v(reset)", "f_3db", "t63", "settled"]:
        match = re.search(
            r"^\s*" + re.escape(key) + r"\s*=\s*([+-]?[\d.]+(?:e[+-]?\d+)?)",
            log,
            flags=re.MULTILINE | re.IGNORECASE,
        )
        if not match:
            raise ValueError(f"Missing ngspice result: {key}")
        values[key] = float(match[1])
    if not all(math.isfinite(value) for value in values.values()):
        raise ValueError("Non-finite simulation result")
    expected_tau = resistance * capacitance
    expected_cutoff = 1 / (2 * math.pi * expected_tau)
    checks = {
        "dc_voltage": abs(values["v(reset)"] - supply) < 1e-6,
        "cutoff": abs(values["f_3db"] / expected_cutoff - 1) < 0.002,
        "time_constant": abs(values["t63"] / expected_tau - 1) < 0.002,
        "settled_voltage": abs(values["settled"] / supply - 1) < 0.001,
    }
    if not all(checks.values()):
        raise ValueError(
            f"Reset RC numeric acceptance failed: {checks}; results={values}"
        )
    return {
        "status": "passed",
        "scope": "Ideal nominal R/C reset network only",
        "resistance_ohm": resistance,
        "capacitance_f": capacitance,
        "supply_v": supply,
        "expected_cutoff_hz": expected_cutoff,
        "measured_cutoff_hz": values["f_3db"],
        "expected_tau_s": expected_tau,
        "measured_tau_s": values["t63"],
        "dc_v": values["v(reset)"],
        "settled_v": values["settled"],
        "acceptance_relative_error": 0.002,
    }


def verify_firmware(binary, contract, symbol_output):
    validate_fixed_contract(contract)
    return verify_target_image(binary, contract["mcu"], symbol_output)


def verify_target_image(binary, mcu, symbol_output, sample_symbol="last_adc_sample"):
    if (
        mcu["part_number"] != "STM32F030K6T6TR"
        or mcu["cpu"] != "cortex-m0"
        or mcu["flash_bytes"] != 32768
        or mcu["ram_bytes"] != 4096
    ):
        raise ValueError("Unreviewed firmware target or memory envelope")
    image = binary.read_bytes()
    if len(image) < 192:
        raise ValueError("Firmware is smaller than the Cortex-M0 vector table")
    if len(image) > mcu["flash_bytes"]:
        raise ValueError("Firmware exceeds the selected device flash")
    stack, reset = struct.unpack_from("<II", image)
    if stack != mcu["ram_start"] + mcu["ram_bytes"] or stack % 8:
        raise ValueError("Initial stack does not match the device RAM")
    if not reset & 1 or not mcu["flash_start"] <= (reset & ~1) < mcu[
        "flash_start"
    ] + len(image):
        raise ValueError("Invalid Cortex-M Thumb reset vector")
    symbols = {}
    for line in symbol_output.splitlines():
        match = re.match(r"^([0-9a-fA-F]+)\s+\w\s+(\S+)$", line)
        if match:
            symbols[match[2]] = int(match[1], 16)
    for name in ["Reset_Handler", "_stack", "_ebss", sample_symbol]:
        if name not in symbols:
            raise ValueError(f"Expected firmware symbol missing: {name}")
    if (symbols["Reset_Handler"] & ~1) != (reset & ~1):
        raise ValueError("Reset vector does not point to the linked Reset_Handler")
    stack_reserve = stack - symbols["_ebss"]
    if stack_reserve < 512:
        raise ValueError("Insufficient reserved stack")
    return {
        "status": "passed",
        "target": mcu["part_number"],
        "binary_bytes": len(image),
        "flash_limit_bytes": mcu["flash_bytes"],
        "initial_stack_pointer": hex(stack),
        "reset_vector": hex(reset),
        "reserved_stack_bytes": stack_reserve,
        "physical_execution": "not tested",
    }


def verify_drill_outputs(folder, board):
    nonplated = list(folder.glob("*-NPTH.drl"))
    plated = [path for path in folder.glob("*-PTH.drl") if "-NPTH" not in path.name]
    if len(nonplated) != 1 or len(plated) != 1:
        raise ValueError("Native drill export must separate PTH and NPTH files")
    tools = {}
    selected = None
    found = []
    for line in nonplated[0].read_text().splitlines():
        tool = re.fullmatch(r"T(\d+)C([\d.]+)", line)
        if tool:
            tools[tool[1]] = float(tool[2])
            continue
        selection = re.fullmatch(r"T(\d+)", line)
        if selection:
            selected = selection[1]
        position = re.fullmatch(r"X([+-]?[\d.]+)Y([+-]?[\d.]+)", line)
        if position:
            if selected not in tools:
                raise ValueError("Drill coordinate has no known tool diameter")
            found.append(
                (
                    round(float(position[1]), 4),
                    round(float(position[2]), 4),
                    tools[selected],
                )
            )
    origin_x, origin_y = board["fabrication_origin_mm"]
    expected = [
        (
            round(hole["x_mm"] + board["bounds_mm"]["min"][0] - origin_x, 4),
            round(hole["y_mm"] + origin_y - board["bounds_mm"]["max"][1], 4),
            hole["diameter_mm"],
        )
        for hole in board["mounting_holes"]
    ]
    if sorted(found) != sorted(expected):
        raise ValueError(
            f"NPTH drill positions or diameters differ from board holes: {found}"
        )
    return {
        "status": "passed",
        "nonplated_mounting_holes": len(found),
        "origin_source_mm": [origin_x, origin_y],
        "units": "mm",
        "plated_file": plated[0].name,
        "nonplated_file": nonplated[0].name,
    }
