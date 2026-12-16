"""Author and inspect independent NEO reference KiCad projects.

This generator creates real editable native objects and records native ERC/DRC,
netlist parity and copper metrics. It never equates autorouting with electrical,
thermal, isolation or grid qualification. Power modules with open design gates
remain placement/routing drafts and carry no manufacturing authorization.
"""

from __future__ import annotations

import argparse
import copy
import hashlib
import json
import math
import re
import shutil
import subprocess
import sys
import uuid
import xml.etree.ElementTree as ET
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/engineering"))
from common import discover, run, sha256, write_json
from pilot_sexpr import Atom as A
from pilot_sexpr import child, children, dumps, loads

SHARE = ROOT / ".tools/apps/KiCad/KiCad.app/Contents/SharedSupport"
DEFAULT_OUTPUT = ROOT / "engineering/projects/neo-reference/cad"
DEFAULT_SPEC = ROOT / "engineering/projects/neo-reference/specification.json"
G4_SYMBOL = "MCU_ST_STM32G4:STM32G474VETx"
R_FP = "Resistor_SMD:R_0603_1608Metric"
C_FP = "Capacitor_SMD:C_0603_1608Metric"
SYMBOL_CACHE = {}


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def uid(revision, name):
    return str(uuid.uuid5(uuid.NAMESPACE_URL, revision + ":" + name))


def record(path, root, **extra):
    return {
        "path": path.relative_to(root).as_posix(),
        "sha256": sha256(path),
        "bytes": path.stat().st_size,
        **extra,
    }


def category(reference, symbol):
    if reference.startswith("H"):
        return "mounting"
    return {
        "R": "resistors",
        "C": "capacitors",
        "U": "ics",
        "J": "connectors",
        "D": "diodes",
        "Q": "transistors",
        "L": "magnetics",
        "T": "magnetics",
        "F": "protection",
        "K": "relays",
    }.get(reference[0], "other")


def symbol_definition(identifier):
    if identifier in SYMBOL_CACHE:
        return copy.deepcopy(SYMBOL_CACHE[identifier])
    library, name = identifier.split(":", 1)
    if library == "NeoReference" and name == "IPT034N15NM6":
        definition = symbol_definition("Transistor_FET:IPT012N08N5")
        definition[1] = name
        for node in children(definition, "symbol"):
            node[1] = name + "_" + "_".join(str(node[1]).rsplit("_", 2)[-2:])
        for prop in children(definition, "property"):
            if prop[1] == "Value":
                prop[2] = name
            if prop[1] == "Reference" and name == "SCT040H65G3_7":
                prop[2] = "Q"
        SYMBOL_CACHE[identifier] = definition
        return copy.deepcopy(definition)
    if library == "NeoReference" and name in ("UCC27211ADRM", "SCT040H65G3_7"):
        if name == "UCC27211ADRM":
            mapping = [
                ("1", "VDD", "power_in"),
                ("2", "HB", "power_in"),
                ("3", "HO", "output"),
                ("4", "HS", "passive"),
                ("5", "HI", "input"),
                ("6", "LI", "input"),
                ("7", "VSS", "power_in"),
                ("8", "LO", "output"),
                ("9", "EP_VSS", "passive"),
            ]
        else:
            mapping = [
                ("1", "G", "passive"),
                ("2", "KELVIN_S", "passive"),
                *[(str(i), "POWER_S", "passive") for i in range(3, 8)],
                ("8", "D_TAB", "passive"),
            ]
        definition = symbol_definition("NeoReference:ISO7742FDW")
        definition[1] = name
        for node in children(definition, "symbol"):
            node[1] = name + "_" + "_".join(str(node[1]).rsplit("_", 2)[-2:])
        unit = children(definition, "symbol")[-1]
        unit[2:] = []
        for index, (number, label, kind) in enumerate(mapping):
            left = index < math.ceil(len(mapping) / 2)
            offset = index if left else index - math.ceil(len(mapping) / 2)
            unit.append(
                [
                    A("pin"),
                    A(kind),
                    A("line"),
                    [
                        A("at"),
                        -15.24 if left else 15.24,
                        7.62 - offset * 2.54,
                        0 if left else 180,
                    ],
                    [A("length"), 5.08],
                    [A("name"), label, effects()],
                    [A("number"), number, effects()],
                ]
            )
        for prop in children(definition, "property"):
            if prop[1] == "Value":
                prop[2] = name
            if prop[1] == "Reference" and name == "SCT040H65G3_7":
                prop[2] = "Q"
        SYMBOL_CACHE[identifier] = definition
        return copy.deepcopy(definition)
    if library == "NeoReference" and name == "SN74LVC08APW":
        definition = symbol_definition("NeoReference:ISO7742FDW")
        definition[1] = name
        for node in children(definition, "symbol"):
            node[1] = name + "_" + "_".join(str(node[1]).rsplit("_", 2)[-2:])
        unit = children(definition, "symbol")[-1]
        unit[2:] = []
        names = {
            1: "1A",
            2: "1B",
            3: "1Y",
            4: "2A",
            5: "2B",
            6: "2Y",
            7: "GND",
            8: "3Y",
            9: "3A",
            10: "3B",
            11: "4Y",
            12: "4A",
            13: "4B",
            14: "VCC",
        }
        for number in range(1, 15):
            left = number <= 7
            y = 7.62 - ((number - 1) if left else (14 - number)) * 2.54
            kind = (
                "power_in"
                if number in (7, 14)
                else "output"
                if number in (3, 6, 8, 11)
                else "input"
            )
            unit.append(
                [
                    A("pin"),
                    A(kind),
                    A("line"),
                    [A("at"), -15.24 if left else 15.24, y, 0 if left else 180],
                    [A("length"), 5.08],
                    [A("name"), names[number], effects()],
                    [A("number"), str(number), effects()],
                ]
            )
        for prop in children(definition, "property"):
            if prop[1] == "Value":
                prop[2] = name
            if prop[1] == "Reference" and name == "SCT040H65G3_7":
                prop[2] = "Q"
        SYMBOL_CACHE[identifier] = definition
        return copy.deepcopy(definition)
    if library == "NeoReference" and name == "ISO7742FDW":
        pins = [
            ("1", "VCC1", "power_in", -15.24, 10.16, 0),
            ("2", "GND1", "power_in", -15.24, 7.62, 0),
            ("3", "INA", "input", -15.24, 5.08, 0),
            ("4", "INB", "input", -15.24, 2.54, 0),
            ("5", "OUTC", "output", -15.24, 0, 0),
            ("6", "OUTD", "output", -15.24, -2.54, 0),
            ("7", "EN1", "input", -15.24, -5.08, 0),
            ("8", "GND1", "passive", -15.24, -7.62, 0),
            ("16", "VCC2", "power_in", 15.24, 10.16, 180),
            ("15", "GND2", "power_in", 15.24, 7.62, 180),
            ("14", "OUTA", "output", 15.24, 5.08, 180),
            ("13", "OUTB", "output", 15.24, 2.54, 180),
            ("12", "INC", "input", 15.24, 0, 180),
            ("11", "IND", "input", 15.24, -2.54, 180),
            ("10", "EN2", "input", 15.24, -5.08, 180),
            ("9", "GND2", "passive", 15.24, -7.62, 180),
        ]
        s = [
            A("symbol"),
            name,
            [A("pin_names"), [A("offset"), 0.508]],
            [A("in_bom"), A("yes")],
            [A("on_board"), A("yes")],
            [A("property"), "Reference", "U", [A("at"), 0, 15.24, 0], effects()],
            [A("property"), "Value", name, [A("at"), 0, 12.7, 0], effects()],
            [
                A("symbol"),
                name + "_0_1",
                [
                    A("rectangle"),
                    [A("start"), -10.16, 12.7],
                    [A("end"), 10.16, -10.16],
                    [A("stroke"), [A("width"), 0.254], [A("type"), A("default")]],
                    [A("fill"), [A("type"), A("background")]],
                ],
            ],
            [A("symbol"), name + "_1_1"],
        ]
        for number, label, kind, x, y, angle in pins:
            s[-1].append(
                [
                    A("pin"),
                    A(kind),
                    A("line"),
                    [A("at"), x, y, angle],
                    [A("length"), 5.08],
                    [A("name"), label, effects()],
                    [A("number"), number, effects()],
                ]
            )
        SYMBOL_CACHE[identifier] = s
        return copy.deepcopy(s)
    path = SHARE / "symbols" / (library + ".kicad_sym")
    definitions = {str(n[1]): n for n in children(loads(path.read_text()), "symbol")}

    def resolve(name):
        selected = copy.deepcopy(definitions[name])
        parent = child(selected, "extends")
        if parent:
            base = resolve(str(parent[1]))
            inherited = [
                copy.deepcopy(n)
                for n in base[2:]
                if not (isinstance(n, list) and str(n[0]) in ("property", "extends"))
            ]
            selected = [
                selected[0],
                selected[1],
                *inherited,
                *[
                    n
                    for n in selected[2:]
                    if not (isinstance(n, list) and str(n[0]) == "extends")
                ],
            ]
        return selected

    result = resolve(name)
    result[1] = name
    for unit in children(result, "symbol"):
        unit[1] = (
            name
            + "_"
            + str(unit[1]).rsplit("_", 2)[-2]
            + "_"
            + str(unit[1]).rsplit("_", 1)[-1]
        )
    SYMBOL_CACHE[identifier] = result
    return copy.deepcopy(result)


def effects(size=1.27, justify=None, hidden=False):
    result = [A("effects"), [A("font"), [A("size"), size, size]]]
    if justify:
        result.append([A("justify"), A(justify)])
    if hidden:
        result.append([A("hide"), A("yes")])
    return result


def pins_for(identifier):
    result = []
    for unit in children(symbol_definition(identifier), "symbol"):
        unit_number = int(str(unit[1]).rsplit("_", 2)[-2])
        for pin in children(unit, "pin"):
            result.append(
                {
                    "number": str(child(pin, "number")[1]),
                    "name": str(child(pin, "name")[1]),
                    "electrical_type": str(pin[1]),
                    "at": [float(v) for v in child(pin, "at")[1:]],
                    "unit": max(1, unit_number),
                }
            )
    return result


def part(
    reference,
    value,
    symbol,
    footprint,
    nets,
    x,
    y,
    *,
    mpn=None,
    rotation=0,
    group="support",
    basis=None,
    on_board=True,
):
    known = pins_for(symbol)
    pin_ids = {p["number"] for p in known}
    unknown = set(nets) - pin_ids
    if unknown:
        raise ValueError(
            "Unknown actual symbol pins for " + reference + ": " + repr(unknown)
        )
    result = {
        "reference": reference,
        "value": value,
        "manufacturer_part_number": mpn,
        "symbol": symbol,
        "footprint": footprint,
        "pins": [{**p, "net": nets.get(p["number"])} for p in known],
        "position_mm": [x, y],
        "rotation_deg": rotation,
        "schematic_group": group,
        "category": category(reference, symbol),
        "selection_status": "selected-datasheet" if mpn else "value-footprint-only",
        "basis": basis
        or "Value/package choice; procurement and tolerance qualification pending.",
        "on_board": on_board,
    }
    if not on_board:
        result.update(
            footprint="",
            physical_pin_map=None,
            selection_status="custom-unqualified",
            placement_status="external-not-placed",
        )
    return result


def connector(ref, title, nets, x, y, *, rotation=0, group="interfaces"):
    count = len(nets)
    return part(
        ref,
        title,
        f"Connector_Generic:Conn_01x{count:02d}",
        f"Connector_PinHeader_2.54mm:PinHeader_1x{count:02d}_P2.54mm_Vertical",
        {str(i + 1): net for i, net in enumerate(nets)},
        x,
        y,
        rotation=rotation,
        group=group,
        basis="Domain-referenced auxiliary/signal header; not a high-current power connector.",
    )


def controller_board(identifier, mapping):
    hv = identifier == "hv-control"
    hundred = 200 if hv else 100
    prefix = "HV" if hv else "LV"
    ground = "HV_GND" if hv else "LV_GND"
    v3, v5 = "3V3_" + prefix, "AUX5_" + prefix
    pins = {entry["pin"]: prefix + "_" + entry["role"] for entry in mapping["bindings"]}
    for pin in ("24", "49", "64", "75", "100", "6"):
        pins[pin] = v3
    pins.update(
        {
            "37": v3,
            "36": v3,
            **{p: ground for p in ("23", "48", "63", "74", "99", "35")},
        }
    )
    pins["95"] = prefix + "_BOOT0"
    parts = [
        part(
            f"U{hundred + 1}",
            "STM32G474VET6",
            G4_SYMBOL,
            "Package_QFP:LQFP-100_14x14mm_P0.5mm",
            pins,
            57,
            43,
            mpn="STM32G474VET6",
            group="controller",
            basis="ST DS12288 Rev6; exact LQFP100 pad/AF contract in mcu-pin-map.json.",
        )
    ]
    parts.append(
        part(
            f"U{hundred + 2}",
            "TLV75533PDBVR",
            "Regulator_Linear:TLV75533PDBV",
            "Package_TO_SOT_SMD:SOT-23-5",
            {"1": v5, "2": ground, "3": v5, "5": v3},
            18,
            19,
            mpn="TLV75533PDBVR",
            group="power",
            basis="TI tlv755p datasheet pinout and ceramic >=1uF stability; 5V auxiliary supplied externally.",
        )
    )
    r, c, j = hundred, hundred, hundred

    def cap(value, net, x, y, group="decoupling"):
        nonlocal c
        c += 1
        parts.append(
            part(
                f"C{c}",
                value,
                "Device:C",
                C_FP,
                {"1": net, "2": ground},
                x,
                y,
                group=group,
            )
        )

    def resistor(value, a, b, x, y, group="safety"):
        nonlocal r
        r += 1
        parts.append(
            part(f"R{r}", value, "Device:R", R_FP, {"1": a, "2": b}, x, y, group=group)
        )

    def conn(title, nets, x, y, rotation=0, group="interfaces"):
        nonlocal j
        j += 1
        parts.append(
            connector(f"J{j}", title, nets, x, y, rotation=rotation, group=group)
        )

    cap("1u/16V", v5, 13, 19, "power")
    cap("1u/10V", v3, 24, 19, "power")
    # One local bypass per VDD pin, with a bulk/analog bypass in the same domain.
    for x, y in [(47, 32), (68, 33), (68, 53), (46, 54), (44, 43)]:
        cap("100n/10V", v3, x, y)
    cap("4.7u/10V", v3, 41, 30)
    cap("1u/10V", v3, 41, 35)
    resistor("10k", prefix + "_BOOT0", ground, 38, 27)
    resistor("10k", prefix + "_RESET_N", v3, 39, 60)
    cap("100n/10V", prefix + "_RESET_N", 44, 60, "debug")
    resistor("10k", prefix + "_GATE_ENABLE", ground, 78, 25)
    resistor("10k", prefix + "_HW_ARM", ground, 83, 25)
    resistor("10k", prefix + "_PERMIT_TX", ground, 78, 30)
    resistor("10k", prefix + "_PERMIT_RX", ground, 83, 30)
    resistor("10k", prefix + "_FAULT_N", ground, 83, 35)
    if hv:
        resistor("10k", "HV_RELAY_ENABLE", ground, 78, 35)
    conn("5V AUXILIARY / " + prefix, [v5, ground], 8, 12)
    conn(
        "SWD / " + prefix + " DOMAIN",
        [v3, prefix + "_SWDIO", ground, prefix + "_SWCLK", prefix + "_RESET_N", ground],
        35,
        72,
        rotation=90,
        group="debug",
    )
    conn(
        "DEBUG UART / " + prefix,
        [v3, prefix + "_DEBUG_TX", prefix + "_DEBUG_RX", ground],
        55,
        72,
        rotation=90,
        group="debug",
    )
    conn(
        "ARM / FAULT / " + prefix,
        [v3, prefix + "_HW_ARM", prefix + "_FAULT_N", prefix + "_GATE_ENABLE", ground],
        89,
        12,
    )
    output_roles = [
        entry["role"] for entry in mapping["bindings"] if "PWM" in entry["role"]
    ]
    for bank in range(math.ceil(len(output_roles) / 4)):
        roles = output_roles[bank * 4 : (bank + 1) * 4]
        conn(
            "DRIVER LOGIC " + str(bank + 1),
            [
                v3,
                ground,
                *[prefix + "_" + role for role in roles],
                prefix + "_GATE_ENABLE",
                prefix + "_FAULT_N",
            ],
            111,
            8 + bank * 22,
        )
    sense = [entry["role"] for entry in mapping["bindings"] if "SENSE" in entry["role"]]
    for bank in range(math.ceil(len(sense) / 4)):
        roles = sense[bank * 4 : (bank + 1) * 4]
        nets = [v3, ground]
        for index, role in enumerate(roles):
            x, y = [12, 31, 70][bank], 38 + index * 5
            external = prefix + "_" + role + "_IN"
            net = prefix + "_" + role
            resistor("1k", external, net, x, y, "analog")
            cap("10n/10V", net, x + 6, y, "analog")
            nets.append(external)
        conn(
            "ANALOG 0..3.3V " + str(bank + 1),
            nets,
            8 + bank * 27,
            68,
            rotation=90,
            group="analog",
        )
    # Hardware permit requires all four independent logical conditions. Raw PWM
    # never goes straight to a power-driver connector.
    valid_ref = "U204" if hv else "U103"
    permits = {
        "1": prefix + "_GATE_ENABLE",
        "2": prefix + "_HW_ARM",
        "3": prefix + "_ARMED_LOCAL",
        "4": prefix + "_FAULT_N",
        "5": prefix + "_PERMIT_RX",
        "6": prefix + "_PEER_HEALTHY",
        "7": ground,
        "8": prefix + "_VALID_PERMIT",
        "9": prefix + "_ARMED_LOCAL",
        "10": prefix + "_PEER_HEALTHY",
        "11": None,
        "12": ground,
        "13": ground,
        "14": v3,
    }
    if hv:
        permits.update(
            {
                "11": "HV_RELAY_ENABLE_PERMITTED",
                "12": "HV_RELAY_ENABLE",
                "13": "HV_VALID_PERMIT",
            }
        )
    parts.append(
        part(
            valid_ref,
            "SN74LVC08APWR",
            "NeoReference:SN74LVC08APW",
            "Package_SO:TSSOP-14_4.4x5mm_P0.65mm",
            permits,
            52 if hv else 78,
            64 if hv else 13,
            mpn="SN74LVC08APWR",
            group="permit-logic",
            basis="TI SN74LVC08A source-verified quad-AND pinout; valid=(gate_enable & arm) & (fault_n & peer_permit).",
        )
    )
    cap("100n/10V", v3, 58.5 if hv else 84.5, 64 if hv else 13, "permit-logic")
    for bank in range(math.ceil(len(output_roles) / 4)):
        gate_pins = {"7": ground, "14": v3}
        triplets = [
            ("1", "2", "3"),
            ("4", "5", "6"),
            ("9", "10", "8"),
            ("12", "13", "11"),
        ]
        for offset, (a, b, out) in enumerate(triplets):
            role_index = bank * 4 + offset
            if role_index < len(output_roles):
                raw = prefix + "_" + output_roles[role_index]
                gated = raw + "_PERMITTED"
                gate_pins.update({a: raw, b: prefix + "_VALID_PERMIT", out: gated})
                resistor(
                    "10k",
                    raw,
                    ground,
                    96 if hv else 83 + (role_index // 6) * 5,
                    58 + role_index * 5 if hv else 40 + (role_index % 6) * 5,
                    "permit-logic",
                )
                for endpoint in parts:
                    if endpoint["reference"].startswith("J"):
                        for pin in endpoint["pins"]:
                            if pin["net"] == raw:
                                pin["net"] = gated
            else:
                gate_pins.update({a: ground, b: ground, out: None})
        gate_ref = (205 if hv else 104) + bank
        parts.append(
            part(
                "U" + str(gate_ref),
                "SN74LVC08APWR",
                "NeoReference:SN74LVC08APW",
                "Package_SO:TSSOP-14_4.4x5mm_P0.65mm",
                gate_pins,
                96,
                48 if hv else 18 + bank * 22,
                mpn="SN74LVC08APWR",
                group="permit-logic",
                basis="TI quad-AND physical pinout; each gate masks one PWM with independent hardware valid permit.",
            )
        )
        cap("100n/10V", v3, 102, 48 if hv else 18 + bank * 22, "permit-logic")
    if hv:
        # Native pads leave a measured7.25mm gap. The declared7mm strip is a
        # non-certified layout policy, not an approved insulation construction.
        iso = {
            "1": "3V3_LV_LINK",
            "2": "LV_GND_LINK",
            "3": "LV_LINK_TX",
            "4": "LV_PERMIT_TX",
            "5": "LV_LINK_RX",
            "6": "LV_PERMIT_RX",
            "7": "3V3_LV_LINK",
            "8": "LV_GND_LINK",
            "16": v3,
            "15": ground,
            "14": "HV_LINK_RX",
            "13": "HV_PERMIT_RX",
            "12": "HV_LINK_TX",
            "11": "HV_PERMIT_TX",
            "10": v3,
            "9": ground,
        }
        parts.append(
            part(
                "U203",
                "ISO7742FDWR",
                "NeoReference:ISO7742FDW",
                "Package_SO:SOIC-16W_7.5x10.3mm_P1.27mm",
                iso,
                26,
                48,
                mpn="ISO7742FDWR",
                rotation=0,
                group="isolation",
                basis="TI ISO7742 pinout, FDW default-low wide-body; PCB geometry is a draft, isolation certification remains pending.",
            )
        )
        conn(
            "ISOLATED LV PEER",
            [
                "3V3_LV_LINK",
                "LV_GND_LINK",
                "LV_LINK_TX",
                "LV_LINK_RX",
                "LV_PERMIT_TX",
                "LV_PERMIT_RX",
            ],
            8,
            30,
            group="isolation",
        )
        parts.append(
            part(
                "C299",
                "100n/10V",
                "Device:C",
                C_FP,
                {"1": "3V3_LV_LINK", "2": "LV_GND_LINK"},
                17,
                43,
                group="isolation",
            )
        )
        cap("100n/10V", v3, 34, 43, "isolation")
        conn("GRID RELAY LOGIC", [v3, "HV_RELAY_ENABLE_PERMITTED", ground], 111, 62)
    else:
        conn(
            "ISOLATED PEER CABLE",
            [v3, ground, "LV_LINK_TX", "LV_LINK_RX", "LV_PERMIT_TX", "LV_PERMIT_RX"],
            8,
            29,
            group="isolation",
        )
    if hv:
        # Move all HV-referenced circuitry to the right of the isolated LV island.
        for item in parts:
            if (
                item["reference"] in ("U203", "C299")
                or item["value"] == "ISOLATED LV PEER"
            ):
                continue
            if item["schematic_group"] == "safety":
                ri = (int(item["reference"][1:]) % 100) - 1
                item["position_mm"] = [93 + (ri // 4) * 10, 8 + (ri % 4) * 5]
            elif item["position_mm"][0] < 80:
                item["position_mm"][0] += 30 if item["position_mm"][0] < 25 else 20
        # Keep out every copper layer between the two exact isolator pad banks.
        keepouts = [
            {
                "id": "iso-link-barrier",
                "polygon_mm": [[22.5, 0], [29.5, 0], [29.5, 85], [22.5, 85]],
                "layers": "all-copper",
                "forbid": ["tracks", "vias", "copper-pours", "pads"],
                "allowed_package_bridge": "U203",
                "scope": "Declared layout policy only; not certified insulation.",
            }
        ]
    else:
        keepouts = []
    for entry in parts:
        for pin in entry["pins"]:
            if pin["net"]:
                pin["net"] = (
                    pin["net"]
                    .replace("_LINK_TX", "_UART_TX")
                    .replace("_LINK_RX", "_UART_RX")
                )
    return {
        "id": identifier,
        "title": prefix + " domain STM32G474 controller",
        "purpose": "Detailed domain-referenced controller and signal/auxiliary interfaces; external power stages and auxiliary supply required.",
        "domain": ground,
        "quantity": 1,
        "width_mm": 120,
        "height_mm": 85,
        "thickness_mm": 1.6,
        "layers": 4,
        "parts": parts,
        "external_power_nets": [v5, ground]
        + (["3V3_LV_LINK", "LV_GND_LINK"] if hv else []),
        "route": True,
        "unresolved_gates": [
            "PWM/ADC/PLL and grid-control firmware is not commissioned.",
            "No physical, EMC, thermal, surge or isolation qualification.",
            "Value/package-only passives and headers need procurement selection.",
        ]
        + (
            [
                "ISO7742 barrier layout and creepage/clearance under applicable safety conditions require independent review."
            ]
            if hv
            else []
        ),
        "keepouts": keepouts,
        "domain_aliases": ({"HV_DC_N": "HV_GND"} if hv else {}),
    }


def power_boards(specification, evidence):
    """Real circuit objects, with unfinished custom assemblies off-board.

    Logical winding/capacitor interfaces never pretend to be an approved bobbin,
    finished magnetic part, high-current connector or insulation construction.
    """
    selected = {p["id"]: p for p in evidence["parts"]}
    common_gates = [
        "Native power copper is a review candidate; current sharing, commutation loops, thermal paths, snubbers and protection require independent physical qualification.",
        "Power auxiliary/bias supplies, sensing, precharge and disconnect hardware remain unqualified.",
        "Custom magnetics and external capacitor banks have no approved physical pin map or winding/thermal design.",
        "No grid, manufacturing, EMC, surge or isolation authorization.",
        "Via-in-pad cap/fill, solder voiding, barrel plating and copper weights are declared process candidates, not an approved board-factory stack-up.",
    ]
    boards = []

    def base(identifier, title, width, height, quantity=1, domain="LV_GND"):
        return {
            "id": identifier,
            "title": title,
            "purpose": "Native editable power circuit with real placed selected semiconductor packages and deliberate copper attempts; incomplete power engineering remains explicitly blocked.",
            "domain": domain,
            "quantity": quantity,
            "width_mm": width,
            "height_mm": height,
            "thickness_mm": 1.6,
            "layers": 2,
            "parts": [],
            "external_power_nets": [],
            "route": False,
            "local_copper": [],
            "keepouts": [],
            "unresolved_gates": list(common_gates),
        }

    def add(
        b,
        ref,
        value,
        symbol,
        footprint,
        nets,
        x,
        y,
        mpn=None,
        *,
        external=False,
        basis=None,
        rotation=0,
    ):
        p = part(
            ref,
            value,
            symbol,
            footprint,
            nets,
            x,
            y,
            mpn=mpn,
            rotation=rotation,
            group="power",
            on_board=not external,
            basis=basis,
        )
        if external:
            p.update(
                {
                    "footprint": "",
                    "selection_status": "custom-unqualified",
                    "physical_pin_map": None,
                    "placement_status": "external-not-placed",
                    "basis": basis
                    or "Logical terminals only. Finished part, physical land pattern, ratings and construction remain unselected.",
                }
            )
        b["parts"].append(p)
        return p

    def passive(b, ref, value, a, z, x, y, kind=None, external=False, footprint=None):
        kind = kind or ref[0]
        return add(
            b,
            ref,
            value,
            "Device:" + kind,
            footprint or (R_FP if kind == "R" else C_FP),
            {"1": a, "2": z},
            x,
            y,
            external=external,
        )

    def port(b, ref, value, nets, x, y, logic=False):
        if logic:
            p = connector(ref, value, nets, x, y)
        else:
            # This is a real unselected connector land pattern, not a rating claim.
            p = part(
                ref,
                value,
                "Connector_Generic:Conn_01x02",
                "TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-2-5.08_1x02_P5.08mm_Horizontal",
                {str(i + 1): n for i, n in enumerate(nets)},
                x,
                y,
                basis="Value/footprint-only terminal interface. Current/voltage/creepage rating and procurement MPN are unselected; never authorize manufacturing or energization from this draft.",
            )
        b["parts"].append(p)
        return p

    def local(b, first, second, width=0.4, waypoints=None):
        b["local_copper"].append(
            {
                "pads": [list(first), list(second)],
                "width_mm": width,
                "waypoints_mm": waypoints or [],
                "scope": "Actual same-net local pad-to-pad copper; current and switching performance remain unqualified.",
            }
        )

    def low_leg(b, index, switch, pwm_h, pwm_l, x, y):
        prefix = str(index)
        high, low = "Q" + prefix + "1", "Q" + prefix + "2"
        driver = "U" + prefix + "1"
        logic = "U" + prefix + "2"
        gh, gl = prefix + "_GH", prefix + "_GL"
        ho, lo = prefix + "_HO", prefix + "_LO"
        hb = prefix + "_HB"
        valid = prefix + "_VALID"
        ph, pl = prefix + "_PERMITTED_H", prefix + "_PERMITTED_L"
        add(
            b,
            high,
            selected["lv-mosfet"]["mpn"],
            "NeoReference:IPT034N15NM6",
            "Package_TO_SOT_SMD:Infineon_PG-HSOF-8-1",
            {"1": gh, "2": switch, "3": "LV80_P"},
            x + 30,
            y,
            selected["lv-mosfet"]["mpn"],
            basis="Infineon physical G1,S2..8,drain tab mapped explicitly to stock merged CAD pads1G/2S/3D; final land-pattern/thermal qualification pending.",
        )
        add(
            b,
            low,
            selected["lv-mosfet"]["mpn"],
            "NeoReference:IPT034N15NM6",
            "Package_TO_SOT_SMD:Infineon_PG-HSOF-8-1",
            {"1": gl, "2": "LV_GND", "3": switch},
            x + 30,
            y + 27,
            selected["lv-mosfet"]["mpn"],
            basis="Explicit HSOF merged-source/drain-tab mapping; commutation/thermal layout remains draft.",
        )
        add(
            b,
            driver,
            "UCC27211ADRMR",
            "NeoReference:UCC27211ADRM",
            "Package_SON:WSON-8-1EP_4x4mm_P0.8mm_EP2.2x3mm",
            {
                "1": "BIAS12_LV",
                "2": hb,
                "3": ho,
                "4": switch,
                "5": ph,
                "6": pl,
                "7": "LV_GND",
                "8": lo,
                "9": "LV_GND",
            },
            x,
            y + 15,
            "UCC27211ADRMR",
            basis="TI source-verified DRM8+EP pinout; physical EP represented as native pad9. Bootstrap1uF25V is a target; hot effectivecap/current gate remains open.",
        )
        lg = {
            "1": pwm_h,
            "2": valid,
            "3": ph,
            "4": pwm_l,
            "5": valid,
            "6": pl,
            "7": "LV_GND",
            "8": valid,
            "9": "GATE_ENABLE",
            "10": "FAULT_N",
            "11": None,
            "12": "LV_GND",
            "13": "LV_GND",
            "14": "3V3_LV",
        }
        add(
            b,
            logic,
            "SN74LVC08APWR",
            "NeoReference:SN74LVC08APW",
            "Package_SO:TSSOP-14_4.4x5mm_P0.65mm",
            lg,
            x - 20,
            y + 15,
            "SN74LVC08APWR",
            basis="Independent combinational mask: valid=gate_enable AND fault_n; both already controller-permitted PWMs also AND valid. Input and permit pulldowns make disconnected controls fail low.",
        )
        passive(b, "R" + prefix + "1", "4.7", ho, gh, x + 20, y - 4.2)
        passive(b, "R" + prefix + "2", "4.7", lo, gl, x + 20, y + 22.8)
        passive(b, "R" + prefix + "3", "10k", gh, switch, x + 39, y + 10)
        passive(b, "R" + prefix + "4", "10k", gl, "LV_GND", x + 39, y + 37)
        for offset, net in enumerate([pwm_h, pwm_l, "GATE_ENABLE", "FAULT_N", ph, pl]):
            passive(
                b,
                "R" + prefix + str(5 + offset),
                "10k",
                net,
                "LV_GND",
                x - 20 + (offset // 3) * 6,
                y + 29 + (offset % 3) * 4,
            )
        passive(
            b, "C" + prefix + "1", "1u/25V effective>=0.7u", hb, switch, x + 6, y + 5
        )
        passive(b, "C" + prefix + "2", "1u/25V", "BIAS12_LV", "LV_GND", x - 6, y + 12)
        passive(b, "C" + prefix + "3", "100n/25V", "BIAS12_LV", "LV_GND", x - 6, y + 18)
        passive(b, "C" + prefix + "4", "100n/10V", "3V3_LV", "LV_GND", x - 25, y + 9)
        local(
            b,
            (driver, "3"),
            ("R" + prefix + "1", "1"),
            waypoints=[[x - 4, y + 15.4], [x - 4, y - 4.2]],
        )
        local(b, ("R" + prefix + "1", "2"), (high, "1"))
        local(
            b,
            (driver, "8"),
            ("R" + prefix + "2", "1"),
            waypoints=[[x + 5, y + 13.8], [x + 5, y + 22.8]],
        )
        local(b, ("R" + prefix + "2", "2"), (low, "1"))
        local(b, (high, "2"), (low, "3"), 2)
        b.setdefault("internal_power_declarations", []).append(
            {
                "net": hb,
                "basis": "Driver internal bootstrap diode charges HB from 12V supply relative to actual HS switch node.",
            }
        )
        return high, low, driver

    boost = base(
        "mppt-boost", "Single-channel synchronous MPPT boost card", 120, 100, 4
    )
    port(boost, "J301", "PV INPUT / RATING UNSELECTED", ["PV_P", "LV_GND"], 10, 15)
    port(boost, "J302", "80V BUS / RATING UNSELECTED", ["LV80_P", "LV_GND"], 104, 15)
    port(boost, "J303", "EXTERNAL 47uH WINDING INTERFACE", ["PV_P", "BOOST_SW"], 42, 12)
    passive(
        boost,
        "L301",
        "47uH / >=25A saturation TARGET",
        "PV_P",
        "BOOST_SW",
        0,
        0,
        "L",
        True,
    )
    low_leg(boost, 30, "BOOST_SW", "PWM_H_PERMITTED", "PWM_L_PERMITTED", 42, 36)
    port(
        boost,
        "J304",
        "CONTROL / AUXILIARY",
        [
            "3V3_LV",
            "LV_GND",
            "PWM_H_PERMITTED",
            "PWM_L_PERMITTED",
            "GATE_ENABLE",
            "FAULT_N",
            "BIAS12_LV",
            "LV_GND",
        ],
        10,
        72,
        True,
    )
    passive(
        boost,
        "C305",
        "470u/160V TARGET",
        "LV80_P",
        "LV_GND",
        95,
        53,
        footprint="Capacitor_THT:CP_Radial_D12.5mm_P5.00mm",
    )
    passive(
        boost,
        "C306",
        "470u/100V TARGET",
        "PV_P",
        "LV_GND",
        16,
        32,
        footprint="Capacitor_THT:CP_Radial_D12.5mm_P5.00mm",
    )
    local(boost, ("J301", "1"), ("J303", "1"), 2, [[10, 7], [42, 7]])
    local(boost, ("Q301", "3"), ("J302", "1"), 2)
    boost["external_power_nets"] = [
        "PV_P",
        "LV80_P",
        "LV_GND",
        "3V3_LV",
        "BIAS12_LV",
        "BOOST_SW",
    ]
    boards.append(boost)

    psfb = base(
        "isolated-psfb",
        "Isolated PSFB primary and secondary reference",
        225,
        150,
        domain="LV_GND / isolated HV_DC_N",
    )
    port(psfb, "J401", "80V BUS / RATING UNSELECTED", ["LV80_P", "LV_GND"], 10, 15)
    low_leg(psfb, 40, "PSFB_A", "PSFB_AH_PERMITTED", "PSFB_AL_PERMITTED", 40, 36)
    low_leg(psfb, 41, "PSFB_B", "PSFB_BH_PERMITTED", "PSFB_BL_PERMITTED", 40, 99)
    port(
        psfb,
        "J402",
        "PSFB CONTROL / BIAS",
        [
            "3V3_LV",
            "LV_GND",
            "PSFB_AH_PERMITTED",
            "PSFB_AL_PERMITTED",
            "PSFB_BH_PERMITTED",
            "PSFB_BL_PERMITTED",
            "GATE_ENABLE",
            "FAULT_N",
            "BIAS12_LV",
            "LV_GND",
        ],
        10,
        108,
        True,
    )
    dcblock = next(
        row["value"]
        for c in evidence["reference_circuits"]
        if c["id"] == "psfb"
        for row in c["connections"]
        if row["component"] == "CDC_BLOCK"
    )
    passive(psfb, "C420", dcblock, "PSFB_A", "PRI_A", 0, 0, external=True)
    port(psfb, "J403", "EXTERNAL DC-BLOCK BANK", ["PSFB_A", "PRI_A"], 84, 15)
    transformer = specification["magnetics"]["transformer"]
    turns = (
        str(transformer["primary_turns_candidate"])
        + ":"
        + str(transformer["secondary_turns_candidate"])
    )
    add(
        psfb,
        "T401",
        "CUSTOM ISOLATING TRANSFORMER " + turns,
        "Device:Transformer_1P_1S",
        "",
        {"1": "PRI_A", "2": "PSFB_B", "3": "SEC_A", "4": "SEC_B"},
        0,
        0,
        external=True,
        basis="Logical primary/secondary terminals only; no bobbin pin map, winding, safety insulation, leakage or finished part is established.",
    )
    port(psfb, "J404", "EXTERNAL PRIMARY WINDING", ["PRI_A", "PSFB_B"], 98, 38)
    port(psfb, "J405", "EXTERNAL SECONDARY WINDING", ["SEC_A", "SEC_B"], 126, 38)
    rectifier = selected["secondary-rectifier"]["mpn"]
    for ref, k, a, x, y in [
        ("D401", "RECT_P", "SEC_A", 145, 25),
        ("D402", "RECT_P", "SEC_B", 170, 25),
        ("D403", "SEC_A", "HV_DC_N", 145, 65),
        ("D404", "SEC_B", "HV_DC_N", 170, 65),
    ]:
        add(
            psfb,
            ref,
            rectifier,
            "Device:D_Schottky",
            "Package_TO_SOT_THT:TO-247-2_Vertical",
            {"1": k, "2": a},
            x,
            y,
            rectifier,
            basis="Selected primary datasheet physical pin1K,pin2A,tabK. Native editable topology; cooling/voltage-transient/clamp design remains blocked.",
        )
    passive(
        psfb,
        "L401",
        "1mH >=10Arms >=15A saturation OUTPUT CHOKE TARGET",
        "RECT_P",
        "HV420_P",
        0,
        0,
        "L",
        True,
    )
    port(psfb, "J406", "EXTERNAL DC OUTPUT CHOKE", ["RECT_P", "HV420_P"], 193, 18)
    for i, x in enumerate([160, 202]):
        passive(
            psfb,
            "C" + str(430 + i),
            "470u/500V TARGET",
            "HV420_P",
            "HV_DC_N",
            x,
            105,
            footprint="Capacitor_THT:CP_Radial_D35.0mm_P10.00mm_SnapIn",
        )
        passive(
            psfb,
            "R" + str(430 + i),
            "470k/2W >=500V TARGET",
            "HV420_P",
            "HV_DC_N",
            x,
            133,
            footprint="Resistor_THT:R_Axial_DIN0411_L9.9mm_D3.6mm_P15.24mm_Horizontal",
        )
    port(psfb, "J407", "420V BUS / RATING UNSELECTED", ["HV420_P", "HV_DC_N"], 210, 55)
    passive(
        psfb,
        "C440",
        "2200u/125V minimum SHARED LV BUS TARGET",
        "LV80_P",
        "LV_GND",
        0,
        0,
        external=True,
    )
    port(
        psfb,
        "J408",
        "EXTERNAL SHARED LV BUS CAPACITOR BANK",
        ["LV80_P", "LV_GND"],
        84,
        132,
    )
    local(psfb, ("D401", "1"), ("D402", "1"), 2, [[145, 18], [170, 18]])
    local(psfb, ("D403", "2"), ("D404", "2"), 2, [[147.54, 73], [172.54, 73]])
    psfb["keepouts"] = [
        {
            "id": "primary-secondary-policy",
            "polygon_mm": [[109, 0], [117, 0], [117, 150], [109, 150]],
            "layers": "all-copper",
            "forbid": ["tracks", "vias", "copper-pours", "pads"],
            "scope": "Declared isolation partition only; no insulation construction or certification.",
        }
    ]
    psfb["external_power_nets"] = [
        "LV80_P",
        "LV_GND",
        "3V3_LV",
        "BIAS12_LV",
        "PSFB_A",
        "PSFB_B",
        "SEC_A",
        "SEC_B",
        "RECT_P",
        "HV420_P",
        "HV_DC_N",
    ]
    boards.append(psfb)

    grid = base(
        "grid-inverter",
        "650V SiC bridge and external LCL interface",
        200,
        145,
        domain="HV_DC_N / grid-interface-draft",
    )
    port(
        grid, "J501", "420V DC BUS / RATING UNSELECTED", ["HV420_P", "HV_DC_N"], 12, 15
    )
    for leg, x in [("A", 50), ("B", 128)]:
        suffix = "50" if leg == "A" else "51"
        switch = "H_" + leg
        high, low = "Q" + suffix + "1", "Q" + suffix + "2"
        gh, gl = "G" + leg + "H", "G" + leg + "L"
        for ref, gate, source, drain, y in [
            (high, gh, switch, "HV420_P", 38),
            (low, gl, "HV_DC_N", switch, 86),
        ]:
            pins = {
                "1": gate,
                "2": source,
                "8": drain,
                **{str(i): source for i in range(3, 8)},
            }
            add(
                grid,
                ref,
                "SCT040H65G3-7",
                "NeoReference:SCT040H65G3_7",
                "Package_TO_SOT_SMD:TO-263-7_TabPin8",
                pins,
                x + 20,
                y,
                "SCT040H65G3-7",
                basis="ST H2PAK7 physical1G/2KelvinS/3..7powerS/tabD; native tabnumber8explicit. Kelvin, gate-loop and land-pattern review remain required.",
            )
        drv = "U" + suffix + "1"
        add(
            grid,
            drv,
            "UCC21520DWR",
            "Driver_FET:UCC21520DW",
            "Package_SO:SOIC-16W_7.5x10.3mm_P1.27mm",
            {
                "1": "GRID_PWM_" + leg + "H_PERMITTED",
                "2": "GRID_PWM_" + leg + "L_PERMITTED",
                "3": "3V3_HV",
                "4": "HV_DC_N",
                "5": "DISABLE_" + leg,
                "6": "DT_" + leg,
                "8": "3V3_HV",
                "9": "HV_DC_N",
                "10": "OUT_" + leg + "L",
                "11": "BIAS18_LOW",
                "14": switch,
                "15": "OUT_" + leg + "H",
                "16": "BIAS18_" + leg,
            },
            x - 5,
            62,
            "UCC21520DWR",
            basis="TI source-verified 16pins; active-high DIS pulled up. High-side18Vbias explicitly floats on actualswitch source; biasconverter remains external/unqualified.",
        )
        passive(grid, "R" + suffix + "1", "4.7", "OUT_" + leg + "H", gh, x + 3, 34.19)
        passive(grid, "R" + suffix + "2", "4.7", "OUT_" + leg + "L", gl, x + 3, 82.19)
        passive(grid, "R" + suffix + "3", "10k", gh, switch, x + 37, 38)
        passive(grid, "R" + suffix + "4", "10k", gl, "HV_DC_N", x + 37, 86)
        passive(grid, "R" + suffix + "5", "10k", "DISABLE_" + leg, "3V3_HV", x - 10, 48)
        passive(
            grid,
            "R" + suffix + "6",
            "20k / 200ns nominal",
            "DT_" + leg,
            "HV_DC_N",
            x - 10,
            76,
        )
        passive(
            grid,
            "R" + suffix + "7",
            "10k",
            "GRID_PWM_" + leg + "H_PERMITTED",
            "HV_DC_N",
            x - 19,
            49,
        )
        passive(
            grid,
            "R" + suffix + "8",
            "10k",
            "GRID_PWM_" + leg + "L_PERMITTED",
            "HV_DC_N",
            x - 19,
            54,
        )
        passive(grid, "C" + suffix + "1", "1u/25V", "BIAS18_" + leg, switch, x + 7, 50)
        passive(grid, "C" + suffix + "2", "1u/25V", "BIAS18_LOW", "HV_DC_N", x + 7, 75)
        passive(grid, "C" + suffix + "3", "100n/10V", "3V3_HV", "HV_DC_N", x - 18, 70)
        port(
            grid,
            ("J509" if leg == "A" else "J510"),
            "ISOLATED18V HIGH-SIDE BIAS " + leg,
            ["BIAS18_" + leg, switch],
            x + 27,
            15,
        )
        local(
            grid,
            (drv, "15"),
            ("R" + suffix + "1", "1"),
            waypoints=[[x + 1.5, 58.825], [x + 1.5, 34.19]],
        )
        local(grid, ("R" + suffix + "1", "2"), (high, "1"))
        local(
            grid,
            (drv, "10"),
            ("R" + suffix + "2", "1"),
            waypoints=[[x + 1.5, 65.175], [x + 1.5, 82.19]],
        )
        local(grid, ("R" + suffix + "2", "2"), (low, "1"))
        local(grid, (high, "3"), (low, "8"), 2)
    port(
        grid,
        "J502",
        "GRID CONTROL / DISABLE MUST STAY HIGH",
        [
            "3V3_HV",
            "HV_DC_N",
            "GRID_PWM_AH_PERMITTED",
            "GRID_PWM_AL_PERMITTED",
            "GRID_PWM_BH_PERMITTED",
            "GRID_PWM_BL_PERMITTED",
            "DISABLE_A",
            "DISABLE_B",
        ],
        12,
        110,
        True,
    )
    port(grid, "J503", "LOW-SIDE18V BIAS", ["BIAS18_LOW", "HV_DC_N"], 32, 15)
    passive(grid, "L501", "1mH INVERTER LCL TARGET", "H_A", "LCL_MID", 0, 0, "L", True)
    passive(
        grid, "R520", "4.7ohm DAMPING TARGET", "LCL_MID", "CF_HIGH", 0, 0, "R", True
    )
    passive(grid, "C520", "2.2u/305VAC FILM TARGET", "CF_HIGH", "H_B", 0, 0, "C", True)
    passive(
        grid,
        "L502",
        "470uH GRID LCL TARGET",
        "LCL_MID",
        "GRID_L_DRAFT",
        0,
        0,
        "L",
        True,
    )
    port(grid, "J504", "EXTERNAL INVERTER LCL CHOKE", ["H_A", "LCL_MID"], 65, 117)
    port(grid, "J505", "EXTERNAL DAMPED FILM BRANCH", ["LCL_MID", "H_B"], 100, 117)
    port(grid, "J506", "EXTERNAL GRID LCL CHOKE", ["LCL_MID", "GRID_L_DRAFT"], 135, 117)
    port(
        grid,
        "J507",
        "GRID INTERFACE DRAFT / NOT A GRID CONNECTION",
        ["GRID_L_DRAFT", "H_B"],
        175,
        117,
    )
    port(grid, "J508", "PE / CHASSIS INTERFACE ONLY", ["PE", "CHASSIS"], 175, 15)
    grid["external_power_nets"] = [
        "HV420_P",
        "HV_DC_N",
        "3V3_HV",
        "H_A",
        "H_B",
        "BIAS18_A",
        "BIAS18_B",
        "BIAS18_LOW",
    ]
    grid["unresolved_gates"].append(
        "DISABLE pullups keep both UCC21520s disabled; no energized operation until independent hardware permit-to-disable circuit, two-pole disconnect, precharge, PE/chassis bond and grid protection are designed and verified."
    )
    boards.append(grid)
    refine_power_layouts(boards, specification)
    return boards


def refine_power_layouts(boards, specification):
    """Place actual compact switching pockets and selected interface candidates.

    This is native authoring, not a renderer transform. The copper and library
    objects below are independently read back by KiCad and by the release audit.
    """

    def at(board, ref, x, y, angle=0):
        item = next(p for p in board["parts"] if p["reference"] == ref)
        item.update(position_mm=[x, y], rotation_deg=angle)
        return item

    def local(board, first, second, width=0.4, points=None, layer="F.Cu"):
        board["local_copper"].append(
            {
                "pads": [list(first), list(second)],
                "width_mm": width,
                "waypoints_mm": points or [],
                "layer": layer,
            }
        )

    def low_pocket(board, suffix, x, y, logic_x, logic_y):
        placements = {
            "Q" + suffix + "1": (x - 13, y - 11.5, 180),
            "Q" + suffix + "2": (x + 5, y - 11.5, 180),
            "U" + suffix + "1": (x, y, 0),
            "U" + suffix + "2": (logic_x, logic_y, 0),
            "R" + suffix + "1": (x - 5, y - 4, 180),
            "R" + suffix + "2": (x + 7, y - 4, 0),
            "R" + suffix + "3": (x - 7.75, y - 4, 270),
            "R" + suffix + "4": (x + 10.25, y - 4, 270),
            "C" + suffix + "1": (x - 3.7, y + 0.4, 270),
            "C" + suffix + "2": (x - 4.3, y - 2.2, 180),
            "C" + suffix + "3": (x - 0.3, y - 3.3, 0),
            "C" + suffix + "4": (logic_x - 7, logic_y, 0),
        }
        for offset in range(6):
            placements["R" + suffix + str(5 + offset)] = (
                logic_x - 3 + (offset // 2) * 6,
                logic_y + 10 + (offset % 2) * 4,
                0,
            )
        for ref, pos in placements.items():
            at(board, ref, *pos)
        driver = "U" + suffix + "1"
        local(
            board,
            (driver, "3"),
            ("R" + suffix + "1", "1"),
            points=[[x - 2.6, y + 0.4], [x - 2.6, y - 4]],
        )
        local(board, ("R" + suffix + "1", "2"), ("Q" + suffix + "1", "1"))
        local(board, (driver, "2"), ("C" + suffix + "1", "1"), layer="B.Cu")
        local(board, (driver, "4"), ("C" + suffix + "1", "2"))
        local(board, (driver, "8"), ("R" + suffix + "2", "1"))
        local(board, ("R" + suffix + "2", "2"), ("Q" + suffix + "2", "1"))
        local(board, ("C" + suffix + "3", "1"), (driver, "1"))
        local(board, ("C" + suffix + "3", "2"), (driver, "9"), 0.5)

    def power_terminals(board, references):
        replacements = {}
        updated = []
        for item in board["parts"]:
            if item["reference"] not in references:
                updated.append(item)
                continue
            old_ref = item["reference"]
            x, y = item["position_mm"]
            for offset, pin in enumerate(item["pins"]):
                ref = old_ref + str(offset + 1)
                replacements[(old_ref, pin["number"])] = (ref, "1")
                terminal = part(
                    ref,
                    item["value"] + " / pole " + str(offset + 1),
                    "Connector_Generic:Conn_01x01",
                    "TerminalBlock_Wuerth:Wuerth_REDCUBE-THR_WP-THRBU_74650194_THR",
                    {"1": pin["net"]},
                    x,
                    y + offset * 20,
                    mpn="74650194",
                    group="power-interfaces",
                    basis="Wuerth74650194 datasheet: M4 blind thread, nine THR contacts, 85A maximum at20C dependent on PCB/lug/cable, torque1.2Nm. Candidate only; hot-current, voltage/isolation, solder and busbar qualification remain blocked.",
                )
                terminal["single_node_terminal"] = True
                updated.append(terminal)
        board["parts"] = updated
        for route in board["local_copper"]:
            route["pads"] = [
                list(replacements.get(tuple(p), tuple(p))) for p in route["pads"]
            ]
        board["power_terminal_source"] = (
            "https://www.we-online.com/components/products/datasheet/74650194.pdf"
        )

    for board in boards:
        board["local_copper"] = []
        board["route_power_signals"] = True
        board["layers"] = 4
        board["candidate_copper_um"] = 69.6 if board["id"] == "mppt-boost" else 139.2
        external_banks = {
            "mppt-boost": {"C305", "C306"},
            "isolated-psfb": {"C430", "C431"},
        }.get(board["id"], set())
        for item in board["parts"]:
            if item["reference"] in external_banks:
                item.update(
                    on_board=False,
                    footprint="",
                    physical_pin_map=None,
                    selection_status="custom-unqualified",
                    placement_status="external-not-placed",
                    basis="External unselected capacitor-bank electrical target on actual M4 rail interfaces. The prior generic radial geometry does not establish a credible voltage/ripple/lifetime/height fit. Physical bank, HF bypass and short commutation connection remain blocking gates.",
                )
        if board["id"] == "mppt-boost":
            low_pocket(board, "30", 79, 56.5, 24, 67)
            at(board, "C305", 98, 55)
            at(board, "C306", 25, 30)
            power_terminals(board, {"J301", "J302", "J303"})
            board["power_geometry"] = "mppt-solid-planes-v1"
        elif board["id"] == "isolated-psfb":
            low_pocket(board, "40", 62, 53, 20, 64)
            low_pocket(board, "41", 62, 111, 20, 122)
            at(board, "C414", 26.5, 122)
            at(board, "J408", 84, 118)
            power_terminals(
                board, {"J401", "J403", "J404", "J405", "J406", "J407", "J408"}
            )
            snubber = next(
                s for s in specification["stages"] if s["id"] == "isolated-psfb"
            )["secondary_snubber"]
            # The physical pulse assembly is unselected; native electrical
            # symbols have no misleading miniature SMD footprint.
            board["parts"].extend(
                [
                    part(
                        "R450",
                        str(snubber.get("resistance_ohm", 330))
                        + "ohm pulse bank TARGET",
                        "Device:R",
                        "",
                        {"1": "SEC_A", "2": "SNUBBER_MID"},
                        0,
                        0,
                        on_board=False,
                        basis="Modeled secondary series-RC branch; pulse/average dissipation, finished assembly and land pattern unqualified.",
                    ),
                    part(
                        "C450",
                        format(snubber["capacitance_f"] * 1e12, "g")
                        + "pF >=2kV pulse TARGET",
                        "Device:C",
                        "",
                        {"1": "SNUBBER_MID", "2": "SEC_B"},
                        0,
                        0,
                        on_board=False,
                        basis="330pF from frozen worst-case model; actual pulse capacitor and physical assembly unselected.",
                    ),
                ]
            )
            board["unresolved_gates"].append(
                "Rectifier metal cases are cathode nets: D401/D402=RECT_P, D403=SEC_A, D404=SEC_B. A common bare heatsink shorts switching nodes; insulation/thermal construction is mandatory and unqualified."
            )
        else:
            for suffix, leg, x in [("50", "A", 58), ("51", "B", 136)]:
                placements = {
                    "Q" + suffix + "1": (x, 47, 180),
                    "Q" + suffix + "2": (x + 20, 47, 180),
                    "U" + suffix + "1": (x + 17, 64, 90),
                    "R" + suffix + "1": (x + 10.2, 54, 180),
                    "R" + suffix + "2": (x + 24.5, 54, 0),
                    "R" + suffix + "3": (x + 4, 54, 0),
                    "R" + suffix + "4": (x + 31, 54, 0),
                    "R" + suffix + "5": (x + 11.5, 73, 0),
                    "R" + suffix + "6": (x + 20, 75.5, 0),
                    "R" + suffix + "7": (x + 7, 64, 0),
                    "R" + suffix + "8": (x + 7, 68, 0),
                    "C" + suffix + "1": (x + 14, 55.8, 0),
                    "C" + suffix + "2": (x + 19.5, 55.8, 0),
                    "C" + suffix + "3": (x + 17, 73, 0),
                }
                for ref, pos in placements.items():
                    at(board, ref, *pos)
                high_return, low_return = "K_" + leg, "K_N" + leg
                mapping = {
                    ("Q" + suffix + "1", "2"): high_return,
                    ("Q" + suffix + "2", "2"): low_return,
                    ("U" + suffix + "1", "14"): high_return,
                    ("U" + suffix + "1", "9"): low_return,
                    ("R" + suffix + "3", "2"): high_return,
                    ("R" + suffix + "4", "2"): low_return,
                    ("C" + suffix + "1", "2"): high_return,
                    ("C" + suffix + "2", "2"): low_return,
                    (("J509" if leg == "A" else "J510"), "2"): high_return,
                }
                for item in board["parts"]:
                    for pin in item["pins"]:
                        if (item["reference"], pin["number"]) in mapping:
                            pin["net"] = mapping[(item["reference"], pin["number"])]
                        if pin["net"] in ("DISABLE_A", "DISABLE_B"):
                            pin["net"] = "GRID_DISABLE"
                for net in (high_return, low_return):
                    board.setdefault("internal_power_declarations", []).append(
                        {
                            "net": net,
                            "basis": "SCT driver-source pin2 joins its own source die internally; no PCB net tie to the high-current source path.",
                        }
                    )
                local(board, ("U" + suffix + "1", "15"), ("R" + suffix + "1", "1"))
                local(board, ("R" + suffix + "1", "2"), ("Q" + suffix + "1", "1"))
                local(
                    board,
                    ("U" + suffix + "1", "10"),
                    ("R" + suffix + "2", "1"),
                    points=[[x + 20.175, 57.6]],
                )
                local(board, ("R" + suffix + "2", "2"), ("Q" + suffix + "2", "1"))
                local(
                    board,
                    ("U" + suffix + "1", "16"),
                    ("C" + suffix + "1", "1"),
                    layer="B.Cu",
                )
            at(board, "J509", 92, 35)
            at(board, "J510", 170, 35)
            at(board, "J508", 190, 15)
            for ref, x in [("C530", 54), ("C531", 132)]:
                film = part(
                    ref,
                    "1u/1000V local switching film candidate",
                    "Device:C",
                    "Capacitor_THT:C_Rect_L31.5mm_W20.0mm_P27.50mm_MKS4",
                    {"1": "HV420_P", "2": "HV_DC_N"},
                    x,
                    27.5,
                    mpn="MKP4O141006J00KSSD",
                    basis="WIMA2026 catalogue pp48/49:31.5x20x39.5mm,p27.5. Actual hot switching ripple/pulse life and purchased-part fit unqualified.",
                )
                film.update(
                    height_envelope_mm=39.5,
                    model_scope="datasheet-dimension envelope; not manufacturer STEP",
                )
                board["parts"].append(film)
            # A real combinational active-high disable interface, with low
            # permit inputs and pulled-up DIS, replaces the former open inputs.
            control = next(p for p in board["parts"] if p["reference"] == "J502")
            for pin in control["pins"]:
                if pin["number"] == "7":
                    pin["net"] = "GATE_ENABLE"
                if pin["number"] == "8":
                    pin["net"] = "FAULT_N"
            control["value"] = "GRID CONTROL / HARDWARE MASK"
            board["parts"].extend(
                [
                    part(
                        "U520",
                        "SN74LVC08APWR",
                        "NeoReference:SN74LVC08APW",
                        "Package_SO:TSSOP-14_4.4x5mm_P0.65mm",
                        {
                            "1": "GATE_ENABLE",
                            "2": "FAULT_N",
                            "3": "GRID_VALID",
                            "4": "HV_DC_N",
                            "5": "HV_DC_N",
                            "6": None,
                            "7": "HV_DC_N",
                            "8": None,
                            "9": "HV_DC_N",
                            "10": "HV_DC_N",
                            "11": None,
                            "12": "HV_DC_N",
                            "13": "HV_DC_N",
                            "14": "3V3_HV",
                        },
                        30,
                        82,
                        mpn="SN74LVC08APWR",
                    ),
                    part(
                        "U521",
                        "SN74LVC1G04DBVR",
                        "74xGxx:74LVC1G04",
                        "Package_TO_SOT_SMD:SOT-23-5",
                        {
                            "2": "GRID_VALID",
                            "3": "HV_DC_N",
                            "4": "GRID_DISABLE",
                            "5": "3V3_HV",
                        },
                        40,
                        82,
                        mpn="SN74LVC1G04DBVR",
                        basis="TI SCES214AF DBV1NC,2A,3GND,4Y,5VCC; DIS=NOT(gate_enable AND fault_n). Physical startup/trip timing remains unqualified.",
                    ),
                    part(
                        "R540",
                        "10k",
                        "Device:R",
                        R_FP,
                        {"1": "GATE_ENABLE", "2": "HV_DC_N"},
                        23,
                        88,
                    ),
                    part(
                        "R541",
                        "10k",
                        "Device:R",
                        R_FP,
                        {"1": "FAULT_N", "2": "HV_DC_N"},
                        29,
                        88,
                    ),
                    part(
                        "R542",
                        "10k",
                        "Device:R",
                        R_FP,
                        {"1": "GRID_VALID", "2": "HV_DC_N"},
                        39,
                        88,
                    ),
                    part(
                        "C540",
                        "100n/10V",
                        "Device:C",
                        C_FP,
                        {"1": "3V3_HV", "2": "HV_DC_N"},
                        35,
                        76,
                    ),
                    part(
                        "C541",
                        "100n/10V",
                        "Device:C",
                        C_FP,
                        {"1": "3V3_HV", "2": "HV_DC_N"},
                        44,
                        82,
                    ),
                ]
            )
            at(board, "U520", 30, 82, 180)
            local(board, ("U520", "3"), ("U521", "2"), 0.25)
            power_terminals(board, {"J501", "J504", "J505", "J506", "J507"})
            board["unresolved_gates"] = [
                g
                for g in board["unresolved_gates"]
                if not g.startswith("DISABLE pullups")
            ]
            board["unresolved_gates"].append(
                "Actual default-high hardware disable logic is present. Startup, fault latency, deadtime, isolated bias, PE/chassis bond, precharge and grid disconnect/protection still require physical qualification."
            )


def cache_libraries(board, directory):
    lib = directory / "lib"
    pretty = lib / "NeoReference.pretty"
    pretty.mkdir(parents=True, exist_ok=True)
    cached, sources = {}, []
    for p in board["parts"]:
        original = p["symbol"]
        key = original.replace(":", "__")
        if original not in cached:
            definition = symbol_definition(original)
            definition[1] = key
            for unit in children(definition, "symbol"):
                suffix = str(unit[1]).rsplit("_", 2)[-2:]
                unit[1] = key + "_" + "_".join(suffix)
            cached[original] = definition
        p["cached_symbol"] = "NeoReference:" + key
        if not p.get("on_board", True):
            p["cached_footprint"] = ""
            p["package_models"] = []
            continue
        fp_library, fp_name = p["footprint"].split(":", 1)
        source = (
            SHARE / "footprints" / (fp_library + ".pretty") / (fp_name + ".kicad_mod")
        )
        if not source.is_file():
            raise ValueError("Missing actual footprint: " + str(source))
        fp_key = fp_library + "__" + fp_name
        target = pretty / (fp_key + ".kicad_mod")
        content = source.read_text()
        native_footprint = loads(content)
        override = None
        if p.get("manufacturer_part_number") == "C6D10170H":
            for pad in children(native_footprint, "pad"):
                drill = child(pad, "drill")
                if drill:
                    drill[1] = 1.8
                    child(pad, "size")[1:3] = [2.8, 4.5]
            override = "Wolfspeed C6D10170H p5 maximum1.33x0.68mm rectangular lead has1.494mm diagonal. Local finished-hole target1.8mm, pad2.8x4.5mm; stock10.9mm pitch retained versus10.88mm BSC. Board-process hole/lead/annular tolerances and case insulation remain unqualified."
        if p.get("manufacturer_part_number") == "SCT040H65G3-7":
            for pad in children(native_footprint, "pad"):
                if str(pad[1]) == "8":
                    child(pad, "size")[1:3] = [9.75, 12.2]
                elif str(pad[1]) in {str(n) for n in range(1, 8)}:
                    child(pad, "at")[1] = -8.775
                    child(pad, "size")[1:3] = [3.5, 0.8]
            for line in children(native_footprint, "fp_line"):
                layer = child(line, "layer")
                if layer and str(layer[1]) == "F.CrtYd":
                    for tag in ("start", "end"):
                        point = child(line, tag)
                        point[1] = -10.775 if float(point[1]) < 0 else 6.625
                        point[2] = -6.35 if float(point[2]) < 0 else 6.35
            override = "ST DS14383 p9 recommended H2PAK7 land pattern: drain9.75x12.20mm, leads3.50x0.80mm, overall toe-to-drain16.90mm. Local lead centersX=-8.775 and drain centerX=1.5 preserve package-model frame. Courtyard enlarged0.25mm. Manufacturing paste/thermal/process and purchased-device fit remain unqualified."
        if p.get("height_envelope_mm"):
            native_footprint = [
                n
                for n in native_footprint
                if not (isinstance(n, list) and str(n[0]) == "model")
            ]
        if override:
            p["land_pattern_override"] = override
        content = dumps(native_footprint) + "\n"
        p["package_models"] = []
        for model in children(loads(content), "model"):
            stored = str(model[1])
            relative = re.sub(r"\$\{KICAD\d+_3DMODEL_DIR\}/", "", stored)
            candidate = SHARE / "3dmodels" / relative
            if not candidate.is_file() and candidate.suffix == ".wrl":
                candidate = candidate.with_suffix(".step")
            substitution = None
            if not candidate.is_file() and candidate.name.startswith(
                "WSON-8-1EP_4x4mm_P0.8mm"
            ):
                candidate = candidate.parent / "WSON-8_4x4mm_P0.8mm.step"
                substitution = "Generic 4x4mm WSON8 external package only; no claim that this 3D model qualifies the selected exposed-pad land pattern."
            info = {
                "original_path": stored,
                "available": candidate.is_file(),
                "native_transform": {
                    str(n[0]): n[1:] for n in model[2:] if isinstance(n, list)
                },
                "model_substitution_scope": substitution,
            }
            if candidate.is_file():
                digest = sha256(candidate)
                model_target = lib / "models" / (digest[:12] + "-" + candidate.name)
                model_target.parent.mkdir(exist_ok=True)
                shutil.copyfile(candidate, model_target)
                content = content.replace(
                    stored, "${KIPRJMOD}/lib/models/" + model_target.name
                )
                info.update(
                    {
                        "path": model_target.relative_to(directory).as_posix(),
                        "sha256": digest,
                        "scope": "generic-kicad-package",
                    }
                )
            p["package_models"].append(info)
        target.write_text(content)
        p["cached_footprint"] = "NeoReference:" + fp_key
        sources.append(
            {
                "reference": p["reference"],
                "symbol": original,
                "footprint": p["footprint"],
                "footprint_sha256": sha256(source),
                "local_land_pattern_override": override,
            }
        )
    flag = symbol_definition("power:PWR_FLAG")
    flag[1] = "PWR_FLAG"
    cached["power:PWR_FLAG"] = flag
    (lib / "NeoReference.kicad_sym").write_text(
        dumps(
            [
                A("kicad_symbol_lib"),
                [A("version"), 20241209],
                [A("generator"), A("kicad_symbol_editor")],
                *cached.values(),
            ]
        )
        + "\n"
    )
    for filename, tag, path in [
        ("sym-lib-table", "sym_lib_table", "${KIPRJMOD}/lib/NeoReference.kicad_sym"),
        ("fp-lib-table", "fp_lib_table", "${KIPRJMOD}/lib/NeoReference.pretty"),
    ]:
        (directory / filename).write_text(
            dumps(
                [
                    A(tag),
                    [A("version"), 7],
                    [
                        A("lib"),
                        [A("name"), "NeoReference"],
                        [A("type"), "KiCad"],
                        [A("uri"), path],
                        [A("options"), ""],
                        [A("descr"), "Independent reference controlled native library"],
                    ],
                ]
            )
            + "\n"
        )
    for license_file in (DEFAULT_OUTPUT / "licenses").glob("*"):
        if license_file.is_file():
            target = lib / "licenses" / license_file.name
            target.parent.mkdir(exist_ok=True)
            shutil.copyfile(license_file, target)
    write_json(
        lib / "provenance.json",
        {
            "scope": "Official installed KiCad symbols/footprints and generic package models; custom ISO7742 symbol from cited TI pinout.",
            "parts": sources,
            "source_repositories": [
                "https://gitlab.com/kicad/libraries/kicad-symbols",
                "https://gitlab.com/kicad/libraries/kicad-footprints",
                "https://gitlab.com/kicad/libraries/kicad-packages3D",
            ],
            "snapshot": "Installed KiCad10.0.8 distribution, exactfileSHA256 recorded; no upstream Git revision invented",
            "license": "CC-BY-SA-4.0 with KiCad electronic-design exception; redistributable selected library subsets retain this license and upstream attribution.",
        },
    )


def schematic(board, directory, revision):
    root_id = uid(revision, board["id"] + ":schematic")
    definitions = {}
    for p in board["parts"]:
        key = p["cached_symbol"]
        definition = symbol_definition(p["symbol"])
        definition[1] = key
        for unit in children(definition, "symbol"):
            unit[1] = (
                key.split(":")[1] + "_" + "_".join(str(unit[1]).rsplit("_", 2)[-2:])
            )
        definitions[key] = definition
    flag = symbol_definition("power:PWR_FLAG")
    flag[1] = "NeoReference:PWR_FLAG"
    definitions["NeoReference:PWR_FLAG"] = flag
    result = [
        A("kicad_sch"),
        [A("version"), 20250114],
        [A("generator"), A("eeschema")],
        [A("uuid"), root_id],
        [A("paper"), "A2"],
        [
            A("title_block"),
            [A("title"), "Independent NEO reference / " + board["title"]],
            [A("rev"), revision],
            [A("comment"), 1, "ENGINEERING DRAFT / NOT GRID OR MANUFACTURING APPROVED"],
            [
                A("comment"),
                2,
                "Native pin connectivity; unresolved gates recorded in verification.json",
            ],
        ],
        [A("lib_symbols"), *definitions.values()],
    ]
    instances, serial, positions = {}, 0, {}

    def u(name):
        return [A("uuid"), uid(revision, board["id"] + ":" + name)]

    def text(value, x, y, size=1.27):
        result.append(
            [
                A("text"),
                value,
                [A("at"), x, y, 0],
                effects(size, "left"),
                u("text:" + value),
            ]
        )

    text(board["title"], 15.24, 15.24, 2.54)
    text("Native editable circuit / " + board["purpose"], 15.24, 22.86)
    text("OPEN GATES: " + " / ".join(board["unresolved_gates"][:2]), 15.24, 30.48)

    def instantiate(
        reference,
        value,
        lib_id,
        pin_data,
        x,
        y,
        unit=1,
        footprint="",
        mpn="",
        on_board=True,
    ):
        nonlocal serial
        sid = uid(revision, board["id"] + ":symbol:" + reference + ":" + str(unit))
        instances.setdefault(reference, sid)
        node = [
            A("symbol"),
            [A("lib_id"), lib_id],
            [A("at"), x, y, 0],
            [A("unit"), unit],
            [
                A("in_bom"),
                A("yes") if on_board and not reference.startswith("H") else A("no"),
            ],
            [A("on_board"), A("yes") if on_board else A("no")],
            [A("dnp"), A("no")],
            [A("uuid"), sid],
        ]
        is_mcu = lib_id.endswith("STM32G474VETx")
        fy = y - (
            78.74
            if is_mcu
            else max([p["at"][1] for p in pin_data if p["unit"] == unit] or [2.54])
            + 6.35
        )
        for name, content, at, hidden in [
            ("Reference", reference, (x, fy), False),
            ("Value", value, (x, fy + 2.54), False),
            ("Footprint", footprint, (x, y), True),
            ("Datasheet", "", (x, y), True),
            ("MPN", mpn or "", (x, y), True),
        ]:
            node.append(
                [
                    A("property"),
                    name,
                    content,
                    [A("at"), *at, 0],
                    effects(1.27, None, hidden),
                ]
            )
        occupied = {}
        for pin in pin_data:
            if pin["unit"] != unit:
                continue
            number, net = pin["number"], pin["net"]
            dx, dy, angle = pin["at"]
            at = (round(x + dx, 6), round(y - dy, 6))
            node.append([A("pin"), number, u("pin:" + reference + ":" + number)])
            if at in occupied:
                if occupied[at] != net:
                    raise ValueError("Stacked pins disagree: " + reference)
                continue
            occupied[at] = net
            serial += 1
            if net is None:
                result.append([A("no_connect"), [A("at"), *at], u("nc:" + str(serial))])
                continue
            direction = (-math.cos(math.radians(angle)), math.sin(math.radians(angle)))
            end = (
                round(at[0] + 3.81 * direction[0], 6),
                round(at[1] + 3.81 * direction[1], 6),
            )
            result.append(
                [
                    A("wire"),
                    [A("pts"), [A("xy"), *at], [A("xy"), *end]],
                    [A("stroke"), [A("width"), 0], [A("type"), A("default")]],
                    u("wire:" + str(serial)),
                ]
            )
            vertical = abs(direction[1]) > 0.5
            result.append(
                [
                    A("global_label"),
                    net,
                    [A("shape"), A("bidirectional")],
                    [A("at"), *end, 90 if vertical else 0],
                    effects(
                        1.0,
                        "right"
                        if direction[0] < -0.5 or direction[1] > 0.5
                        else "left",
                    ),
                    u("net:" + str(serial)),
                ]
            )
        node.append(
            [
                A("instances"),
                [
                    A("project"),
                    board["id"],
                    [
                        A("path"),
                        "/" + root_id,
                        [A("reference"), reference],
                        [A("unit"), unit],
                    ],
                ],
            ]
        )
        result.append(node)

    index = 0
    for p in board["parts"]:
        units = sorted({pin["unit"] for pin in p["pins"]}) or [1]
        for unit in units:
            is_mcu = p["symbol"] == G4_SYMBOL
            if is_mcu:
                x, y = 91.44, 160.02
            else:
                x, y = (
                    (177.8 if board["id"].endswith("control") else 45.72)
                    + (index % 8)
                    * (50.8 if board["id"].endswith("control") else 68.58),
                    60.96 + (index // 8) * 31.75,
                )
                index += 1
            instantiate(
                p["reference"],
                p["value"],
                p["cached_symbol"],
                p["pins"],
                x,
                y,
                unit,
                p["cached_footprint"],
                p["manufacturer_part_number"],
                p.get("on_board", True),
            )
            positions[p["reference"]] = {"x_mm": x, "y_mm": y, "unit": unit}
    for index, net in enumerate(
        [
            *board["external_power_nets"],
            *[p["net"] for p in board.get("internal_power_declarations", [])],
        ]
    ):
        ref = "#FLG" + str(index + 1)
        instantiate(
            ref,
            "PWR_FLAG",
            "NeoReference:PWR_FLAG",
            [{**p, "net": net} for p in pins_for("power:PWR_FLAG")],
            22.86 + index * 38.1,
            378.46,
            on_board=False,
        )
    text(
        "Auxiliary/power-source and switched-reference declarations (PWR_FLAG); not measured supply proof",
        15.24,
        393.7,
    )
    (directory / (board["id"] + ".kicad_sch")).write_text(dumps(result) + "\n")
    write_json(
        directory / "schematic-positions.json",
        {
            "positions": positions,
            "paper": "A2",
            "scope": "Native exact symbol positions; electrical nets exported separately.",
        },
    )
    return root_id, instances


def author_board(board, directory, revision, root_id, instances):
    import pcbnew as pcb

    native = pcb.BOARD()
    native.SetFileName(str(directory / (board["id"] + ".kicad_pcb")))
    native.SetCopperLayerCount(board.get("layers", 2))
    native.GetDesignSettings().SetBoardThickness(pcb.FromMM(board["thickness_mm"]))
    origin = (50, 50)
    nets = {}
    for p in board["parts"]:
        for pin in p["pins"]:
            name = (
                pin["net"]
                or "unconnected-("
                + p["reference"]
                + "-"
                + pin["name"]
                + "-Pad"
                + pin["number"]
                + ")"
            )
            if name not in nets:
                info = pcb.NETINFO_ITEM(native, name)
                native.Add(info)
                nets[name] = info
    for p in board["parts"]:
        if not p.get("on_board", True):
            continue
        name = p["cached_footprint"].split(":", 1)[1]
        fp = pcb.FootprintLoad(str(directory / "lib/NeoReference.pretty"), name)
        if not fp:
            raise ValueError("Could not load actual footprint " + name)
        fp.SetReference(p["reference"])
        fp.SetValue(p["value"])
        fp.SetFPID(pcb.LIB_ID("NeoReference", name))
        fp.SetField("MPN", p["manufacturer_part_number"] or "")
        fp.GetField("MPN").SetVisible(False)
        for field, value in {
            "HeightEnvelopeMm": p.get("height_envelope_mm"),
            "ModelScope": p.get("model_scope"),
            "LandPatternBasis": p.get("land_pattern_override"),
        }.items():
            if value is not None:
                fp.SetField(field, str(value))
                fp.GetField(field).SetVisible(False)
        x, y = p["position_mm"]
        fp.SetPosition(
            pcb.VECTOR2I(pcb.FromMM(origin[0] + x), pcb.FromMM(origin[1] + y))
        )
        fp.SetOrientationDegrees(p.get("rotation_deg", 0))
        path = pcb.KIID_PATH()
        path.push_back(pcb.KIID(root_id))
        path.push_back(pcb.KIID(instances[p["reference"]]))
        fp.SetPath(path)
        for pad in fp.Pads():
            number = pad.GetNumber()
            if not number:
                continue
            pin = next((pin for pin in p["pins"] if pin["number"] == number), None)
            if not pin:
                raise ValueError(
                    "Footprint pad absent in actual symbol "
                    + p["reference"]
                    + ":"
                    + number
                )
            pad.SetNet(
                nets[
                    pin["net"]
                    or "unconnected-("
                    + p["reference"]
                    + "-"
                    + pin["name"]
                    + "-Pad"
                    + number
                    + ")"
                ]
            )
        if p.get("single_node_terminal"):
            main = next(pad for pad in fp.Pads() if pad.GetNumber() == "1")
            for pad in fp.Pads():
                pad.SetNet(main.GetNet())
        for item in (fp.Reference(), fp.Value()):
            item.SetTextSize(pcb.VECTOR2I(pcb.FromMM(0.8), pcb.FromMM(0.8)))
            item.SetTextThickness(pcb.FromMM(0.12))
        fp.Value().SetVisible(False)
        if p["reference"].startswith(("C", "H")):
            fp.Reference().SetVisible(False)
        if board.get("route_power_signals") and p["reference"].startswith(("R", "U")):
            fp.Reference().SetVisible(False)
        if p["reference"].startswith("J"):
            ref_at = fp.GetPosition()
            fp.Reference().SetPosition(
                pcb.VECTOR2I(
                    ref_at.x
                    + pcb.FromMM(
                        3.8
                        if p["reference"] == "J104" and board["id"] == "lv-control"
                        else -3.8
                    ),
                    ref_at.y,
                )
            )
            fp.Reference().SetTextAngle(pcb.EDA_ANGLE(90, pcb.DEGREES_T))
        if p.get("single_node_terminal"):
            ref_at = fp.GetPosition()
            fp.Reference().SetPosition(pcb.VECTOR2I(ref_at.x, ref_at.y - pcb.FromMM(8)))
            fp.Reference().SetTextAngle(pcb.EDA_ANGLE(0, pcb.DEGREES_T))
        if board["id"] == "hv-control" and p["reference"] == "J207":
            ref_at = fp.GetPosition()
            fp.Reference().SetPosition(pcb.VECTOR2I(ref_at.x, ref_at.y - pcb.FromMM(4)))
            fp.Reference().SetTextAngle(pcb.EDA_ANGLE(0, pcb.DEGREES_T))
        native.Add(fp)
    width, height = board["width_mm"], board["height_mm"]
    for start, end in [
        ((0, 0), (width, 0)),
        ((width, 0), (width, height)),
        ((width, height), (0, height)),
        ((0, height), (0, 0)),
    ]:
        edge = pcb.PCB_SHAPE()
        edge.SetShape(pcb.SHAPE_T_SEGMENT)
        edge.SetLayer(pcb.Edge_Cuts)
        edge.SetStart(
            pcb.VECTOR2I(
                pcb.FromMM(origin[0] + start[0]), pcb.FromMM(origin[1] + start[1])
            )
        )
        edge.SetEnd(
            pcb.VECTOR2I(pcb.FromMM(origin[0] + end[0]), pcb.FromMM(origin[1] + end[1]))
        )
        edge.SetWidth(pcb.FromMM(0.05))
        native.Add(edge)
    for label, x, y in [
        (board["id"] + " / DRAFT", width / 2, 4),
        (
            "NO GRID OR FACTORY APPROVAL",
            width / 2,
            98 if board["id"] == "grid-inverter" else height - 3,
        ),
    ]:
        t = pcb.PCB_TEXT(native)
        t.SetText(label)
        t.SetPosition(
            pcb.VECTOR2I(pcb.FromMM(origin[0] + x), pcb.FromMM(origin[1] + y))
        )
        t.SetLayer(pcb.F_SilkS)
        t.SetTextSize(pcb.VECTOR2I(pcb.FromMM(1), pcb.FromMM(1)))
        t.SetTextThickness(pcb.FromMM(0.15))
        native.Add(t)
    # Only declared native pad-to-pad copper is authored here. Remaining routes
    # are delegated to the router and independently counted by KiCad DRC.
    pads = {
        (fp.GetReference(), pad.GetNumber()): pad
        for fp in native.GetFootprints()
        for pad in fp.Pads()
        if pad.GetNumber()
    }
    for item in board.get("local_copper", []):
        a, b = (pads[tuple(key)] for key in item["pads"])
        if a.GetNetname() != b.GetNetname() or not a.GetNetname():
            raise ValueError("Local copper endpoints have different actual nets")
        points = [
            a.GetPosition(),
            *[
                pcb.VECTOR2I(pcb.FromMM(50 + x), pcb.FromMM(50 + y))
                for x, y in item.get("waypoints_mm", [])
            ],
            b.GetPosition(),
        ]
        for start, end in zip(points, points[1:]):  # noqa: RUF007 -- Native KiCad bundles Python 3.9.
            track = pcb.PCB_TRACK(native)
            track.SetStart(start)
            track.SetEnd(end)
            track.SetNetCode(a.GetNetCode())
            layer = pcb.B_Cu if item.get("layer") == "B.Cu" else pcb.F_Cu
            track.SetLayer(layer)
            track.SetWidth(pcb.FromMM(item.get("width_mm", 0.25)))
            native.Add(track)
        if item.get("layer") == "B.Cu":
            for point in (points[0], points[-1]):
                via = pcb.PCB_VIA(native)
                via.SetPosition(point)
                via.SetWidth(pcb.FromMM(0.6))
                via.SetDrill(pcb.FromMM(0.3))
                via.SetLayerPair(pcb.F_Cu, pcb.B_Cu)
                via.SetViaType(pcb.VIATYPE_THROUGH)
                via.SetNetCode(a.GetNetCode())
                native.Add(via)
    for policy in board.get("keepouts", []):
        area = pcb.ZONE(native)
        area.SetIsRuleArea(True)
        layers = pcb.LSET()
        for layer in native.GetEnabledLayers().CuStack():
            layers.addLayer(layer)
        area.SetLayerSet(layers)
        area.SetDoNotAllowTracks(True)
        area.SetDoNotAllowVias(True)
        area.SetDoNotAllowZoneFills(True)
        area.SetDoNotAllowPads(True)
        area.SetDoNotAllowFootprints(False)
        outline = area.Outline()
        outline.NewOutline()
        for x, y in policy["polygon_mm"]:
            outline.Append(pcb.FromMM(50 + x), pcb.FromMM(50 + y))
        native.Add(area)
    rules = native.GetDesignSettings()
    rules.m_MinClearance = pcb.FromMM(0.2)
    rules.m_TrackMinWidth = pcb.FromMM(0.15)
    rules.m_ViasMinSize = pcb.FromMM(0.6)
    rules.m_MinThroughDrill = pcb.FromMM(0.3)
    rules.m_CopperEdgeClearance = pcb.FromMM(0.3)
    rules.SetAuxOrigin(pcb.VECTOR2I(pcb.FromMM(50), pcb.FromMM(50 + height)))
    pcb.SaveBoard(str(directory / (board["id"] + ".kicad_pcb")), native)
    project = {
        "meta": {"filename": board["id"] + ".kicad_pro", "version": 1},
        "board": {
            "design_settings": {
                "rules": {
                    "min_clearance": 0.2,
                    "min_track_width": 0.15,
                    "min_connection": 0.15,
                    "min_via_diameter": 0.6,
                    "min_through_hole_diameter": 0.3,
                    "min_copper_edge_clearance": 0.3,
                    "min_hole_clearance": 0.25,
                }
            }
        },
        "net_settings": {
            "classes": [
                {
                    "name": "Default",
                    "clearance": 0.2,
                    "track_width": 0.25,
                    "via_diameter": 0.6,
                    "via_drill": 0.3,
                    "microvia_diameter": 0.3,
                    "microvia_drill": 0.1,
                }
            ],
            "version": 4,
        },
    }
    write_json(directory / (board["id"] + ".kicad_pro"), project)


def route_board(board, directory, passes):
    import pcbnew as pcb

    path = directory / (board["id"] + ".kicad_pcb")
    native = pcb.LoadBoard(str(path))
    dsn, ses = directory / "reports/routing.dsn", directory / "reports/routing.ses"
    if not pcb.ExportSpecctraDSN(native, str(dsn)):
        raise ValueError("Native DSN export failed")
    router = discover("freerouting")
    if not router:
        return {
            "attempted": False,
            "reason": "Pinned freerouting unavailable; routes remain explicit partial CAD.",
        }
    try:
        routed = run(
            [router, "-de", dsn, "-do", ses, "-mp", str(passes), "-mt", "2"],
            timeout=240,
            log=directory / "reports/routing.log",
        )
        if not ses.is_file() or not pcb.ImportSpecctraSES(native, str(ses)):
            raise ValueError("Native routing session import failed")
        pcb.SaveBoard(str(path), native)
        return {
            "attempted": True,
            "session_imported": True,
            "exit_code": routed["exit_code"],
            "scope": "Actual native trace connectivity; no signal-integrity, current, thermal or isolation qualification.",
        }
    except RuntimeError as error:
        return {
            "attempted": True,
            "session_imported": False,
            "reason": str(error)[-1200:],
        }


def dsn_block(text, tag):
    # DSN's special string_quote declaration is not a normal quoted string.
    # Parse only the balanced network/wiring blocks instead of guessing escapes.
    start = text.index("(" + tag)
    depth, quoted, escaped = 0, False, False
    for index in range(start, len(text)):
        character = text[index]
        if escaped:
            escaped = False
            continue
        if character == "\\" and quoted:
            escaped = True
            continue
        if character == '"':
            quoted = not quoted
        if not quoted:
            if character == "(":
                depth += 1
            elif character == ")":
                depth -= 1
                if depth == 0:
                    return start, index + 1
    raise ValueError("Unbalanced native DSN " + tag)


def route_power_signals(board, directory, passes, *, complete_power=False):
    """Route logic/bias/gate geometry without disguising power as0.25mm traces."""
    import pcbnew as pcb

    power = {
        "PV_P",
        "LV80_P",
        "LV_GND",
        "BOOST_SW",
        "PSFB_A",
        "PSFB_B",
        "PRI_A",
        "SEC_A",
        "SEC_B",
        "RECT_P",
        "HV420_P",
        "HV_DC_N",
        "H_A",
        "H_B",
        "LCL_MID",
        "GRID_L_DRAFT",
        "PE",
        "CHASSIS",
    }
    path = directory / (board["id"] + ".kicad_pcb")
    native = pcb.LoadBoard(str(path))
    stem = "power-routing" if complete_power else "signal-routing"
    dsn, ses = (
        directory / ("reports/" + stem + ".dsn"),
        directory / ("reports/" + stem + ".ses"),
    )
    count = native.GetCopperLayerCount()
    if not complete_power:
        native.SetCopperLayerCount(2)
    if not pcb.ExportSpecctraDSN(native, str(dsn)):
        raise ValueError("Native power-signal DSN export failed")
    native.SetCopperLayerCount(count)
    text = dsn.read_text()
    start, end = dsn_block(text, "network")
    network = loads(text[start:end])
    updated, policy = [A("network")], []
    groups = {"logic": [], "gate": [], "aux": [], "power": []}
    for net in children(network, "net"):
        label = str(net[1])
        before = [str(n) for n in child(net, "pins")[1:]]
        after = list(before)
        if label in power and not complete_power:
            after = [
                p
                for p in before
                if not p.startswith(("J", "Q", "D"))
                and p.split("-")[0]
                not in {"C305", "C306", "C430", "C431", "C530", "C531"}
            ]
            if label in {"LV_GND", "BOOST_SW", "PSFB_A", "PSFB_B"}:
                after += [p for p in before if p.startswith("Q") and p.endswith("-2")]
        if label.startswith("unconnected-"):
            after = []
        updated.append([A("net"), net[1], [A("pins"), *[A(p) for p in after]]])
        policy.append(
            {
                "net": label,
                "all_pins": before,
                "routing_pins": after,
                "held_power_pins": [p for p in before if p not in after],
            }
        )
        if after:
            group = (
                "power"
                if complete_power and label in power
                else (
                    "aux"
                    if label in power
                    or "BIAS" in label
                    or "3V3" in label
                    or label.endswith("_HB")
                    else "gate"
                    if label.startswith("K_")
                    or any(k in label for k in ("_GH", "_GL", "_HO", "_LO", "OUT_"))
                    else "logic"
                )
            )
            groups[group].append(net[1])
    for name, width in [("logic", 250), ("gate", 400), ("aux", 500), ("power", 3000)]:
        if groups[name]:
            updated.append(
                [
                    A("class"),
                    A("signal_" + name),
                    *groups[name],
                    [
                        A("circuit"),
                        [
                            A("use_via"),
                            "Via[0-3]_1600:800_um"
                            if name == "power"
                            else "Via[0-3]_600:300_um"
                            if complete_power
                            else "Via[0-1]_600:300_um",
                        ],
                    ],
                    [
                        A("rule"),
                        [A("width"), width],
                        [A("clearance"), 1000 if name == "power" else 200],
                    ],
                ]
            )
    text = text[:start] + dumps(updated) + text[end:]
    # Pre-authored compact pad escapes are physical obstacles and must remain;
    # removing them before routing and restoring later can create real shorts.
    start, end = dsn_block(text, "wiring")
    wiring = loads(text[start:end])
    for item in wiring[1:]:
        kind = child(item, "type")
        if kind:
            kind[1] = A("protect")
    text = text[:start] + dumps(wiring) + text[end:]
    if complete_power:
        start, end = dsn_block(text, "library")
        library = loads(text[start:end])
        library.append(
            [
                A("padstack"),
                "Via[0-3]_1600:800_um",
                *[
                    [A("shape"), [A("circle"), A(layer), 1600]]
                    for layer in ("F.Cu", "In1.Cu", "In2.Cu", "B.Cu")
                ],
                [A("attach"), A("off")],
            ]
        )
        text = text[:start] + dumps(library) + text[end:]
        start, end = dsn_block(text, "structure")
        structure = loads(text[start:end])
        child(structure, "via").append("Via[0-3]_1600:800_um")
        text = text[:start] + dumps(structure) + text[end:]
    dsn.write_text(text)
    write_json(
        directory / ("reports/" + stem + "-policy.json"),
        {
            "source_pcb_sha256": sha256(path),
            "nets": policy,
            "width_mm": {"logic": 0.25, "gate": 0.4, "aux": 0.5},
            "scope": "Only low-current controls/bias and compact gate escapes use these widths. Main power connectivity is authored separately as native polygons and via arrays. Gate pulse-current/inductance and creepage qualification remain pending.",
        },
    )
    result = run(
        [
            discover("freerouting"),
            "-de",
            dsn,
            "-do",
            ses,
            "-mp",
            str(passes),
            "-mt",
            "2",
        ],
        timeout=240,
        log=directory / ("reports/" + stem + ".log"),
    )
    if not pcb.ImportSpecctraSES(native, str(ses)):
        raise ValueError("Power-signal native SES import failed")
    for via in native.GetTracks():
        if isinstance(via, pcb.PCB_VIA):
            via.SetViaType(pcb.VIATYPE_THROUGH)
            via.SetLayerPair(pcb.F_Cu, pcb.B_Cu)
    vias = [v for v in native.GetTracks() if isinstance(v, pcb.PCB_VIA)]
    reinforced = []
    for first in vias:
        if first.GetNetname() not in {"PSFB_A", "PSFB_B"} or first.GetWidth(
            pcb.F_Cu
        ) > pcb.FromMM(0.61):
            continue
        for second in vias:
            if (
                first is second
                or first.GetNetname() != second.GetNetname()
                or second.GetWidth(pcb.F_Cu) > pcb.FromMM(0.61)
            ):
                continue
            distance = math.hypot(
                first.GetPosition().x - second.GetPosition().x,
                first.GetPosition().y - second.GetPosition().y,
            )
            if 0 < distance < pcb.FromMM(0.7):
                first.SetWidth(pcb.FromMM(0.8))
                second.SetWidth(pcb.FromMM(0.8))
                reinforced.append(
                    {
                        "net": first.GetNetname(),
                        "diameter_mm": 0.8,
                        "reason": "Widen actual annular copper at close same-net reference vias; no minimum-width rule waived.",
                    }
                )
    write_json(
        directory / "reports/via-annular-reinforcement.json", {"changes": reinforced}
    )
    pcb.SaveBoard(str(path), native)
    return {
        "attempted": True,
        "session_imported": True,
        "exit_code": result["exit_code"],
        "scope": "Actual signal/gate/bias route; native power polygons and held interfaces are independently counted.",
    }


def author_power_copper(board, directory):
    """Actual filled copper and process assumptions, never a current-rating claim."""
    import pcbnew as pcb

    path = directory / (board["id"] + ".kicad_pcb")
    native = pcb.LoadBoard(str(path))
    plans, via_groups = [], []

    def zone(net, layer, points, priority=1):
        copper = pcb.ZONE(native)
        copper.SetLayer(layer)
        copper.SetNetCode(native.FindNet(net).GetNetCode())
        copper.SetAssignedPriority(priority)
        copper.SetLocalClearance(pcb.FromMM(0.3))
        copper.SetMinThickness(pcb.FromMM(0.4))
        copper.SetPadConnection(pcb.ZONE_CONNECTION_FULL)
        outline = copper.Outline()
        outline.NewOutline()
        for x, y in points:
            outline.Append(pcb.FromMM(50 + x), pcb.FromMM(50 + y))
        native.Add(copper)
        plans.append(
            {
                "net": net,
                "layer": native.GetLayerName(layer),
                "polygon_mm": points,
                "connection": "solid",
                "candidate_copper_um": board["candidate_copper_um"],
            }
        )

    def rectangle(net, layer, x1, y1, x2, y2, priority=1):
        zone(net, layer, [[x1, y1], [x2, y1], [x2, y2], [x1, y2]], priority)

    def corridor(net, layer, points, width, priority=2):
        for first, second in zip(points, points[1:]):  # noqa: RUF007 -- Native Python3.9.
            if first[0] != second[0] and first[1] != second[1]:
                raise ValueError(
                    "Power corridor requires explicit orthogonal native sections"
                )
            rectangle(
                net,
                layer,
                min(first[0], second[0]) - width / 2,
                min(first[1], second[1]) - width / 2,
                max(first[0], second[0]) + width / 2,
                max(first[1], second[1]) + width / 2,
                priority,
            )

    def vias(net, xs, ys):
        count = 0
        for x in xs:
            for y in ys:
                point = pcb.VECTOR2I(pcb.FromMM(50 + x), pcb.FromMM(50 + y))
                if any(
                    isinstance(t, pcb.PCB_VIA) and t.GetPosition() == point
                    for t in native.GetTracks()
                ):
                    continue
                via = pcb.PCB_VIA(native)
                via.SetPosition(point)
                via.SetWidth(pcb.FromMM(0.8))
                via.SetDrill(pcb.FromMM(0.4))
                via.SetLayerPair(pcb.F_Cu, pcb.B_Cu)
                via.SetViaType(pcb.VIATYPE_THROUGH)
                via.SetNetCode(native.FindNet(net).GetNetCode())
                native.Add(via)
                count += 1
        via_groups.append(
            {
                "net": net,
                "count": count,
                "drill_mm": 0.4,
                "diameter_mm": 0.8,
                "assumed_min_plating_mm": 0.020,
                "total_plating_section_mm2": count * math.pi * 0.4 * 0.020,
            }
        )

    if board["id"] == "mppt-boost":
        rectangle("LV_GND", pcb.In1_Cu, 0.5, 0.5, 119.5, 99.5, 0)
        rectangle("LV80_P", pcb.In2_Cu, 0.5, 0.5, 119.5, 99.5, 0)
        for layer in (pcb.F_Cu, pcb.B_Cu):
            rectangle("PV_P", layer, 3.5, 5.5, 48.5, 21.5)
            zone(
                "BOOST_SW",
                layer,
                [
                    [35.5, 25.5],
                    [48.5, 25.5],
                    [48.5, 27],
                    [75, 27],
                    [75, 39.8],
                    [85.6, 39.8],
                    [85.6, 50.2],
                    [73, 50.2],
                    [73, 48.4],
                    [69.85, 48.4],
                    [68, 47.5],
                    [68, 37],
                    [35.5, 37],
                ],
                2,
            )
        rectangle("LV80_P", pcb.F_Cu, 59.5, 39.8, 65, 50.2, 2)
        rectangle("LV_GND", pcb.F_Cu, 87.85, 39.8, 95, 48.4, 2)
        vias("LV80_P", [60.6, 61.8, 63.0], [41.6, 42.8, 44, 45.2, 46.4, 47.6, 48.8])
        vias("LV_GND", [91.5, 92.7, 93.9], [41, 42.2, 43.4, 44.6, 45.8, 47])
        vias("BOOST_SW", [72.5, 73.7, 74.9, 76.1], [41.5, 42.7, 43.9, 45.1, 46.3, 47.5])
        vias("LV_GND", [73.925], [54.3])
    elif board["id"] == "isolated-psfb":
        # Two actual, disjoint power domains. The8mm native rule strip remains
        # empty on every layer; no plane silently bridges the transformer.
        rectangle("LV_GND", pcb.In1_Cu, 0.5, 0.5, 108.5, 149.5, 0)
        rectangle("LV80_P", pcb.In2_Cu, 0.5, 0.5, 108.5, 149.5, 0)
        rectangle("HV_DC_N", pcb.In1_Cu, 117.5, 0.5, 224.5, 149.5, 0)
        rectangle("HV420_P", pcb.In2_Cu, 117.5, 0.5, 224.5, 149.5, 0)
        for layer in (pcb.F_Cu, pcb.B_Cu):
            zone(
                "PSFB_A",
                layer,
                [
                    [52.5, 36],
                    [60, 36],
                    [60, 22],
                    [78, 9],
                    [90, 9],
                    [90, 21],
                    [70, 32],
                    [69, 46.7],
                    [52.5, 46.7],
                ],
                2,
            )
            zone(
                "PSFB_B",
                layer,
                [
                    [52.5, 94],
                    [58, 94],
                    [58, 72],
                    [78, 64],
                    [91.9, 51.9],
                    [104.1, 51.9],
                    [104.1, 64.1],
                    [69, 77],
                    [69, 104.7],
                    [52.5, 104.7],
                ],
                2,
            )
            rectangle("PRI_A", layer, 77.9, 28.9, 104.1, 44.1, 2)
        for layer in (pcb.In1_Cu, pcb.In2_Cu):
            zone(
                "PSFB_B",
                layer,
                [
                    [52.5, 94],
                    [58, 94],
                    [58, 72],
                    [78, 64],
                    [91.9, 51.9],
                    [104.1, 51.9],
                    [104.1, 64.1],
                    [69, 77],
                    [69, 104.7],
                    [52.5, 104.7],
                ],
                2,
            )
        for cy in (41.5, 99.5):
            rectangle("LV80_P", pcb.F_Cu, 42.5, cy - 5.2, 48, cy + 5.2, 2)
            rectangle("LV_GND", pcb.F_Cu, 70.85, cy - 5.2, 80, cy + 3.4, 2)
            vias("LV80_P", [43.6, 44.8, 46], [cy - 3.4 + i * 1.2 for i in range(7)])
            vias("LV_GND", [74.8, 76, 77.2], [cy - 4 + i * 1.2 for i in range(6)])
            vias(
                "PSFB_A" if cy == 41.5 else "PSFB_B",
                [55.5, 56.7, 57.9, 59.1],
                [cy - 3.5 + i * 1.2 for i in range(6)],
            )
        corridor("SEC_A", pcb.B_Cu, [[126, 38], [137, 38], [137, 65], [145, 65]], 6)
        corridor("SEC_A", pcb.B_Cu, [[155.9, 25], [155.9, 38], [137, 38]], 6)
        corridor(
            "SEC_B",
            pcb.F_Cu,
            [
                [126, 58],
                [137, 58],
                [137, 78],
                [165, 78],
                [165, 45],
                [180.9, 45],
                [180.9, 25],
            ],
            6,
        )
        corridor("SEC_B", pcb.F_Cu, [[165, 65], [170, 65]], 6)
        corridor("RECT_P", pcb.B_Cu, [[145, 25], [145, 12], [193, 12], [193, 18]], 6)
        corridor("RECT_P", pcb.B_Cu, [[170, 25], [170, 12]], 6)
    elif board["id"] == "grid-inverter":
        rectangle("HV_DC_N", pcb.In1_Cu, 0.5, 0.5, 199.5, 144.5, 0)
        rectangle("HV420_P", pcb.In2_Cu, 0.5, 0.5, 199.5, 144.5, 0)
        for x, net in ((58, "H_A"), (136, "H_B")):
            for layer in (pcb.F_Cu, pcb.B_Cu):
                rectangle(net, layer, x + 6.8, 40.65, x + 23.6, 49.1, 2)
            rectangle("HV420_P", pcb.F_Cu, x - 6.375, 40.9, x + 3.375, 53.1, 2)
            rectangle("HV_DC_N", pcb.F_Cu, x + 27, 40.65, x + 37, 48.9, 2)
            vias(
                "HV420_P",
                [x - 5.5 + i * 1.2 for i in range(7)],
                [42 + i * 1.2 for i in range(8)],
            )
            vias(
                "HV_DC_N",
                [x + 33, x + 34.2, x + 35.4],
                [42 + i * 1.2 for i in range(5)],
            )
            vias(
                net,
                [x + 15, x + 16.2, x + 17.4, x + 18.6],
                [42 + i * 1.2 for i in range(5)],
            )
        for layer in (pcb.B_Cu, pcb.In1_Cu):
            corridor(
                "H_A",
                layer,
                [[76, 45], [76, 53], [98, 53], [98, 96], [65, 96], [65, 117]],
                8,
            )
            corridor(
                "H_B",
                layer,
                [[154, 45], [154, 53], [190, 53], [190, 137], [175, 137]],
                8,
            )
            corridor("H_B", layer, [[190, 105], [113, 105], [113, 137], [100, 137]], 8)
        corridor("LCL_MID", pcb.F_Cu, [[65, 137], [85, 137], [85, 117], [135, 117]], 8)
        corridor(
            "GRID_L_DRAFT",
            pcb.F_Cu,
            [[135, 137], [155, 137], [155, 117], [175, 117]],
            8,
        )
    # Every nine-contact terminal has real solid copper on both outer layers;
    # source/body/lug/solder capability is still an independent release gate.
    terminals = {
        p["reference"] for p in board["parts"] if p.get("single_node_terminal")
    }
    for footprint in native.GetFootprints():
        if footprint.GetReference() in terminals:
            x, y = (
                pcb.ToMM(footprint.GetPosition().x) - 50,
                pcb.ToMM(footprint.GetPosition().y) - 50,
            )
            net = next(p for p in footprint.Pads() if p.GetNumber()).GetNetname()
            for layer in (pcb.F_Cu, pcb.B_Cu):
                rectangle(net, layer, x - 6.1, y - 6.1, x + 6.1, y + 6.1, 3)
    # One physical conductor may have several authored rectangular sections.
    # Union equal-net/layer/priority polygons natively, rather than leaving
    # intersecting zone objects or suppressing KiCad's zones_intersect finding.
    changed = True
    while changed:
        changed = False
        zones = [z for z in native.Zones() if not z.GetIsRuleArea()]
        for index, first in enumerate(zones):
            for second in zones[index + 1 :]:
                if (
                    first.GetNetname(),
                    first.GetLayer(),
                    first.GetAssignedPriority(),
                ) != (
                    second.GetNetname(),
                    second.GetLayer(),
                    second.GetAssignedPriority(),
                ):
                    continue
                combined = pcb.SHAPE_POLY_SET(first.Outline())
                combined.BooleanAdd(second.Outline())
                # KiCad native zone objects hold one connected outer contour.
                # Disjoint lands must remain separate physical zone objects.
                if combined.OutlineCount() == 1:
                    first.Outline().BooleanAdd(second.Outline())
                    native.Remove(second)
                    changed = True
                    break
            if changed:
                break
    if any(z.Outline().OutlineCount() != 1 for z in native.Zones()):
        raise ValueError("Native power zone contains disconnected outer contours")
    native.BuildConnectivity()
    pcb.ZONE_FILLER(native).Fill(native.Zones())
    pcb.SaveBoard(str(path), native)
    # Pin a real native stack-up. These are declared process candidates, not a
    # fabrication-house stack-up or a measured copper/plating specification.
    root = loads(path.read_text())
    setup = child(root, "setup")
    previous = child(setup, "stackup")
    if previous:
        setup.remove(previous)
    cu = board["candidate_copper_um"] / 1000
    center = round(board["thickness_mm"] - 4 * cu - 0.4, 6)
    layers = [
        ("F.Cu", "copper", cu),
        ("dielectric1", "prepreg", 0.2),
        ("In1.Cu", "copper", cu),
        ("dielectric2", "core", center),
        ("In2.Cu", "copper", cu),
        ("dielectric3", "prepreg", 0.2),
        ("B.Cu", "copper", cu),
    ]
    stack = [A("stackup")]
    for name, kind, thickness in layers:
        item = [A("layer"), name, [A("type"), kind], [A("thickness"), thickness]]
        if kind != "copper":
            item.extend(
                [
                    [A("material"), "FR4 candidate"],
                    [A("epsilon_r"), 4.5],
                    [A("loss_tangent"), 0.02],
                ]
            )
        stack.append(item)
    setup.insert(1, stack)
    path.write_text(dumps(root) + "\n")
    # The native parser must accept and retain this editable stack-up.
    native = pcb.LoadBoard(str(path))
    pcb.SaveBoard(str(path), native)
    actual_stack = child(child(loads(path.read_text()), "setup"), "stackup")
    if not actual_stack:
        raise ValueError("Native KiCad did not retain power stack-up")
    write_json(
        directory / "power-copper-plan.json",
        {
            "schema_version": 1,
            "board_id": board["id"],
            "source_pcb_sha256": sha256(path),
            "layers": 4,
            "copper_um_per_layer_candidate": board["candidate_copper_um"],
            "native_stackup": actual_stack,
            "zones": plans,
            "via_groups": via_groups,
            "plating_assumption_mm": 0.020,
            "scope": "Actual native copper geometry and declared process/DC-screen inputs only. Current crowding, hot resistance, switching loss, solder/lug/via sharing, thermal, EMI and insulation require independent physical qualification. No factory/grid approval.",
        },
    )


def prune_native_track_stubs(board, directory):
    """Remove actual unconnected route ends; keep findings and recheck all nets."""
    if not board.get("route_power_signals"):
        return
    import pcbnew as pcb

    path = directory / (board["id"] + ".kicad_pcb")
    removed = []
    for iteration in range(4):
        report_path = (
            directory / "reports" / ("stub-inspection-" + str(iteration) + ".json")
        )
        run(
            [
                discover("kicad-cli"),
                "pcb",
                "drc",
                "--format",
                "json",
                "--output",
                report_path,
                path,
            ],
            log=report_path.with_suffix(".log"),
            allowed=(0, 5),
        )
        report = json.loads(report_path.read_text())
        identifiers = {
            item["uuid"]
            for finding in report.get("violations", [])
            if finding["type"] == "track_dangling"
            for item in finding["items"]
        }
        if not identifiers:
            break
        native = pcb.LoadBoard(str(path))
        found = False
        for track in list(native.GetTracks()):
            if (
                not isinstance(track, pcb.PCB_VIA)
                and track.m_Uuid.AsString() in identifiers
            ):
                removed.append(
                    {
                        "uuid": track.m_Uuid.AsString(),
                        "net": track.GetNetname(),
                        "length_mm": pcb.ToMM(track.GetLength()),
                        "reason": "Native DRC identifies an actual dangling route end; physical track removed and full terminal/connectivity checks repeated.",
                    }
                )
                native.Remove(track)
                found = True
        if not found:
            raise ValueError("Native dangling-track finding did not match a real track")
        native.BuildConnectivity()
        pcb.ZONE_FILLER(native).Fill(native.Zones())
        pcb.SaveBoard(str(path), native)
    write_json(
        directory / "reports/removed-track-stubs.json",
        {
            "removed": removed,
            "source_pcb_sha256": sha256(path),
            "scope": "Geometry cleanup only; no native finding was filtered from final verification.",
        },
    )
    plan_path = directory / "power-copper-plan.json"
    plan = json.loads(plan_path.read_text())
    plan["source_pcb_sha256"] = sha256(path)
    write_json(plan_path, plan)


def screen_native_power_conductors(board, directory):
    """Measure actual filled-zone cuts and track/barrel geometry for review.

    A few sampled cross-sections are not a field solver or a certified global
    bottleneck search. Every resistance below is an explicitly assumed uniform
    DC-conductor screen, not an operating-temperature prediction.
    """
    if not board.get("route_power_signals"):
        return
    import pcbnew as pcb

    path = directory / (board["id"] + ".kicad_pcb")
    native = pcb.LoadBoard(str(path))

    def cuts(outline, x):
        points = [outline.CPoint(i) for i in range(outline.PointCount())]
        crossing = []
        for a, b in zip(points, points[1:] + points[:1]):
            if (a.x <= x < b.x) or (b.x <= x < a.x):
                crossing.append(a.y + (b.y - a.y) * (x - a.x) / (b.x - a.x))
        crossing.sort()
        return [(crossing[i], crossing[i + 1]) for i in range(0, len(crossing) - 1, 2)]

    def subtract(intervals, holes):
        for low, high in holes:
            result = []
            for a, b in intervals:
                if high <= a or low >= b:
                    result.append((a, b))
                else:
                    if a < low:
                        result.append((a, low))
                    if high < b:
                        result.append((high, b))
            intervals = result
        return intervals

    def width(net, layer, relative_x):
        x = pcb.FromMM(50 + relative_x)
        intervals = []
        for zone in native.Zones():
            if (
                zone.GetIsRuleArea()
                or zone.GetNetname() != net
                or not zone.GetLayerSet().Contains(layer)
            ):
                continue
            polygon = zone.GetFilledPolysList(layer)
            for index in range(polygon.OutlineCount()):
                section = cuts(polygon.COutline(index), x)
                for hole in range(polygon.HoleCount(index)):
                    section = subtract(section, cuts(polygon.CHole(index, hole), x))
                intervals.extend(section)
        merged = []
        for a, b in sorted(intervals):
            if merged and a <= merged[-1][1]:
                merged[-1] = (merged[-1][0], max(b, merged[-1][1]))
            else:
                merged.append((a, b))
        return sum(b - a for a, b in merged) / 1e6

    sections = []
    if board["id"] == "mppt-boost":
        for net, xs, length, current in [
            ("PV_P", [20, 25, 30, 35], 60, 18),
            ("BOOST_SW", [50, 55, 60, 65], 45, 18),
        ]:
            values = [
                {
                    "x_mm": x,
                    "width_mm_by_layer": {
                        native.GetLayerName(layer): width(net, layer, x)
                        for layer in (pcb.F_Cu, pcb.B_Cu)
                    },
                }
                for x in xs
            ]
            minimum = min(sum(v["width_mm_by_layer"].values()) for v in values)
            area = minimum * board["candidate_copper_um"] / 1000
            rho = 1.724e-8 * (1 + 0.00393 * (100 - 20))
            resistance = rho * (length / 1000) / (area * 1e-6) if area > 0 else None
            sections.append(
                {
                    "net": net,
                    "sampled_sections": values,
                    "minimum_sum_of_parallel_widths_at_samples_mm": minimum,
                    "candidate_copper_section_mm2": area,
                    "screen_length_mm_assumption": length,
                    "dc_current_a_assumption": current,
                    "uniform_copper_temperature_c_assumption": 100,
                    "uniform_strip_resistance_ohm": resistance,
                    "uniform_strip_i2r_w": None
                    if resistance is None
                    else current * current * resistance,
                }
            )
    plan = json.loads((directory / "power-copper-plan.json").read_text())
    actual_vias = [t for t in native.GetTracks() if isinstance(t, pcb.PCB_VIA)]
    barrels = [
        {
            "net": t.GetNetname(),
            "x_mm": pcb.ToMM(t.GetPosition().x) - 50,
            "y_mm": pcb.ToMM(t.GetPosition().y) - 50,
            "diameter_mm": pcb.ToMM(t.GetWidth(pcb.F_Cu)),
            "drill_mm": pcb.ToMM(t.GetDrillValue()),
            "assumed_plated_section_mm2": math.pi * pcb.ToMM(t.GetDrillValue()) * 0.020,
        }
        for t in actual_vias
    ]
    tracks = [
        t
        for t in native.GetTracks()
        if not isinstance(t, pcb.PCB_VIA) and pcb.ToMM(t.GetWidth()) >= 2.999
    ]
    power_tracks = [
        {
            "net": t.GetNetname(),
            "layer": native.GetLayerName(t.GetLayer()),
            "width_mm": pcb.ToMM(t.GetWidth()),
            "length_mm": pcb.ToMM(t.GetLength()),
            "copper_section_mm2_candidate": pcb.ToMM(t.GetWidth())
            * board["candidate_copper_um"]
            / 1000,
        }
        for t in tracks
    ]
    terminals = []
    refs = {p["reference"] for p in board["parts"] if p.get("single_node_terminal")}
    for footprint in native.GetFootprints():
        if footprint.GetReference() in refs:
            contacts = [p for p in footprint.Pads() if p.GetNumber() == "1"]
            terminals.append(
                {
                    "reference": footprint.GetReference(),
                    "mpn": "74650194",
                    "native_contact_count": len(contacts),
                    "native_drills_mm": [
                        pcb.ToMM(p.GetDrillSize().x) for p in contacts
                    ],
                    "nets": sorted({p.GetNetname() for p in contacts}),
                    "qualification": "85Aat20C source maximum only; actual board/lug/cable/solder/hot-current capability and insulation unqualified.",
                }
            )
    write_json(
        directory / "power-conductor-screen.json",
        {
            "schema_version": 1,
            "board_id": board["id"],
            "source_pcb_sha256": sha256(path),
            "power_copper_plan_sha256": sha256(directory / "power-copper-plan.json"),
            "factory_approved": False,
            "method": "Native filled polygon/holes ray intersections; native track/via/contact dimensions; explicitly assumed uniform-strip DC screen.",
            "copper_um_candidate": board["candidate_copper_um"],
            "native_hole_plating_mm_candidate": pcb.ToMM(
                native.GetDesignSettings().GetHolePlatingThickness()
            ),
            "sampled_main_conductor_sections": sections,
            "native_wide_tracks": power_tracks,
            "native_vias": barrels,
            "via_array_plating_assumptions": plan["via_groups"],
            "m4_contact_readback": terminals,
            "limitations": [
                "Sampled cuts do not establish the global minimum current path or current-sharing distribution.",
                "No AC skin/proximity/commutation loss, thermal solution, current-crowding, contact resistance or physical temperature evidence.",
                "Copper weight and minimum20um barrel plating must be agreed with the manufacturer; via-in-pad cap/fill and solder quality remain gates.",
                "65Arms primary,18A PV and grid current ratings require independent native-path/thermal/EMI review and physical tests, regardless of zero DRC/airwires.",
            ],
        },
    )


def export_controller_cam(board, directory, revision, verification):
    if (
        board["id"] not in ("lv-control", "hv-control")
        or not verification["native_checks_passed"]
    ):
        return []
    cli = discover("kicad-cli")
    path = directory / (board["id"] + ".kicad_pcb")
    destination = directory / "cam"
    destination.mkdir(exist_ok=True)
    for stale in destination.iterdir():
        if stale.is_file():
            stale.unlink()
    exports = []
    for kind, arguments in [
        (
            "gerber",
            [
                "gerbers",
                "--no-protel-ext",
                "--layers",
                "F.Cu,In1.Cu,In2.Cu,B.Cu,F.Mask,B.Mask,F.Silkscreen,B.Silkscreen,F.Paste,B.Paste,Edge.Cuts",
            ],
        ),
        ("drill", ["drill", "--format", "excellon", "--excellon-separate-th"]),
    ]:
        command = [cli, "pcb", "export", *arguments, "--output", destination, path]
        log = directory / "reports" / ("cam-" + kind + ".log")
        run(command, log=log)
        command_record = log.with_suffix(".command.json")
        exports.append(
            {
                "kind": kind,
                "command": [str(a) for a in command],
                "command_record_path": command_record.relative_to(ROOT).as_posix(),
                "command_record_sha256": sha256(command_record),
                "log_path": log.relative_to(ROOT).as_posix(),
                "log_sha256": sha256(log),
            }
        )
    files = [
        record(
            p,
            ROOT,
            media_type="application/octet-stream",
            artifact_role="controller-cam-inspection",
            inspection_only=True,
        )
        for p in sorted(destination.iterdir())
        if p.suffix.lower() in (".gbr", ".gbrjob", ".drl")
    ]
    if not any(Path(p["path"]).suffix == ".drl" for p in files) or not any(
        Path(p["path"]).suffix == ".gbr" for p in files
    ):
        raise ValueError("Native controller CAM export omitted Gerber or drill outputs")
    proof = destination / "inspection-proof.json"
    write_json(
        proof,
        {
            "schema_version": 1,
            "board_id": board["id"],
            "design_revision": revision,
            "inspection_only": True,
            "manufacturing_approved": False,
            "source_pcb_sha256": sha256(path),
            "source_schematic_sha256": verification["source_schematic_sha256"],
            "verification_sha256": sha256(directory / "verification.json"),
            "native_counts": {
                k: verification["counts"][k]
                for k in (
                    "erc_errors",
                    "erc_warnings",
                    "drc_errors",
                    "drc_warnings",
                    "unconnected_items",
                    "schematic_parity_issues",
                )
            },
            "exports": exports,
            "files": files,
        },
    )
    return [
        *files,
        record(
            proof,
            ROOT,
            board_id=board["id"],
            artifact_role="controller-cam-inspection-proof",
            media_type="application/json",
            inspection_only=True,
        ),
    ]


def readback(board, directory):
    import pcbnew as pcb

    native = pcb.LoadBoard(str(directory / (board["id"] + ".kicad_pcb")))
    records, native_nodes = [], {}
    original = {p["reference"]: p for p in board["parts"]}
    for fp in native.GetFootprints():
        ref = fp.GetReference()
        if ref.startswith("H"):
            continue
        p = copy.deepcopy(original[ref])
        x, y = pcb.ToMM(fp.GetPosition().x), pcb.ToMM(fp.GetPosition().y)
        p["native_placement"] = {
            "x_mm": x,
            "y_mm": y,
            "rotation_deg": fp.GetOrientationDegrees(),
        }
        p["board_placement"] = {
            "x_mm": x - 50,
            "y_mm": board["height_mm"] - (y - 50),
            "rotation_deg": -fp.GetOrientationDegrees(),
            "side": "top",
        }
        p["pads"] = [
            {
                "number": pad.GetNumber(),
                "net": pad.GetNetname(),
                "x_mm": pcb.ToMM(pad.GetPosition().x),
                "y_mm": pcb.ToMM(pad.GetPosition().y),
            }
            for pad in fp.Pads()
            if pad.GetNumber()
        ]
        for pad in p["pads"]:
            if not pad["net"].startswith("unconnected-("):
                native_nodes[(ref, pad["number"])] = pad["net"]
        records.append(p)
    tracks = list(native.GetTracks())
    data = {
        "schema_version": 1,
        "board_id": board["id"],
        "dimensions_mm": [board["width_mm"], board["height_mm"], board["thickness_mm"]],
        "origin_native_mm": [50, 50],
        "coordinate_system": "board-lower-left-x-right-y-up",
        "native_coordinate_system": "KiCad-absolute-mm-x-right-y-down",
        "parts": sorted(records, key=lambda p: p["reference"]),
        "mounting_holes": [
            {
                "reference": "H" + str(i + 1),
                "x_mm": x,
                "y_mm": board["height_mm"] - y,
                "diameter_mm": 3.2,
            }
            for i, (x, y) in enumerate(
                [
                    (4, 4),
                    (board["width_mm"] - 4, 4),
                    (board["width_mm"] - 4, board["height_mm"] - 4),
                    (4, board["height_mm"] - 4),
                ]
            )
        ],
        "keepouts": board.get("keepouts", []),
        "metrics": {
            "component_count": len(records),
            "mounting_features": 4,
            "tracks": sum(1 for t in tracks if not isinstance(t, pcb.PCB_VIA)),
            "vias": sum(1 for t in tracks if isinstance(t, pcb.PCB_VIA)),
            "copper_length_mm": sum(pcb.ToMM(t.GetLength()) for t in tracks),
            "layers": native.GetCopperLayerCount(),
        },
        "source_pcb_sha256": sha256(directory / (board["id"] + ".kicad_pcb")),
    }
    return data, native_nodes


def verify_board(board, directory, revision):
    cli = discover("kicad-cli")
    sch, pcb_path = (
        directory / (board["id"] + ".kicad_sch"),
        directory / (board["id"] + ".kicad_pcb"),
    )
    reports = directory / "reports"
    commands = [
        (
            [
                cli,
                "sch",
                "erc",
                "--format",
                "json",
                "--output",
                reports / "erc.json",
                sch,
            ],
            "erc",
        ),
        (
            [
                cli,
                "pcb",
                "drc",
                "--format",
                "json",
                "--schematic-parity",
                "--output",
                reports / "drc.json",
                pcb_path,
            ],
            "drc",
        ),
        (
            [
                cli,
                "sch",
                "export",
                "netlist",
                "--format",
                "kicadxml",
                "--output",
                reports / "netlist.xml",
                sch,
            ],
            "netlist",
        ),
    ]
    for command, name in commands:
        run(command, timeout=120, log=reports / (name + ".log"), allowed=(0, 5))
    netlist = ET.parse(reports / "netlist.xml").getroot()
    schematic_nodes = {
        (node.attrib["ref"], node.attrib["pin"]): net.attrib["name"]
        for net in netlist.findall("./nets/net")
        for node in net.findall("node")
        if not node.attrib["ref"].startswith("#")
        and not net.attrib["name"].startswith("unconnected-(")
    }
    data, native_nodes = readback(board, directory)
    intended = {
        (p["reference"], pin["number"]): pin["net"]
        for p in board["parts"]
        for pin in p["pins"]
        if pin["net"]
    }
    parity = {
        "intended_node_count": len(intended),
        "schematic_node_count": len(schematic_nodes),
        "pcb_node_count": len(native_nodes),
        "expected_placed_node_count": sum(
            p.get("on_board", True) and bool(pin["net"])
            for p in board["parts"]
            for pin in p["pins"]
        ),
        "schematic_matches_intent": schematic_nodes == intended,
        "pcb_matches_intent": native_nodes
        == {
            key: net
            for key, net in intended.items()
            if next(p for p in board["parts"] if p["reference"] == key[0]).get(
                "on_board", True
            )
        },
        "mismatches": [
            {
                "reference": key[0],
                "pin": key[1],
                "intended": intended.get(key),
                "schematic": schematic_nodes.get(key),
                "pcb": native_nodes.get(key),
            }
            for key in sorted(set(intended) | set(schematic_nodes) | set(native_nodes))
            if not (
                intended.get(key) == schematic_nodes.get(key)
                and (
                    not next(
                        (
                            p.get("on_board", True)
                            for p in board["parts"]
                            if p["reference"] == key[0]
                        ),
                        True,
                    )
                    or intended.get(key) == native_nodes.get(key)
                )
            )
        ],
    }
    erc = json.loads((reports / "erc.json").read_text())
    drc = json.loads((reports / "drc.json").read_text())
    erc_items = [
        v for sheet in erc.get("sheets", []) for v in sheet.get("violations", [])
    ]
    violations = drc.get("violations", [])
    unrouted = drc.get("unconnected_items", [])
    counts = {
        "erc_errors": sum(v.get("severity") == "error" for v in erc_items),
        "erc_warnings": sum(v.get("severity") == "warning" for v in erc_items),
        "drc_errors": sum(v.get("severity") == "error" for v in violations),
        "drc_warnings": sum(v.get("severity") == "warning" for v in violations),
        "unconnected_items": len(unrouted),
        "schematic_parity_issues": len(drc.get("schematic_parity", [])),
        **data["metrics"],
    }
    native_passed = (
        parity["schematic_matches_intent"]
        and parity["pcb_matches_intent"]
        and counts["erc_errors"]
        == counts["erc_warnings"]
        == counts["drc_errors"]
        == counts["drc_warnings"]
        == counts["unconnected_items"]
        == counts["schematic_parity_issues"]
        == 0
        and counts["tracks"] > 0
    )
    verification = {
        "schema_version": 1,
        "board_id": board["id"],
        "design_revision": revision,
        "status": "native-cad-checked-reference"
        if native_passed
        else "partial-native-draft",
        "native_checks_passed": native_passed,
        "factory_approved": False,
        "grid_approved": False,
        "physical_testing": "not-performed",
        "counts": counts,
        "connectivity": parity,
        "unresolved_gates": board["unresolved_gates"],
        "scope": board["purpose"],
        "source_pcb_sha256": data["source_pcb_sha256"],
        "source_schematic_sha256": sha256(sch),
    }
    data.update(
        {
            "external_components": [
                p for p in board["parts"] if not p.get("on_board", True)
            ],
            "domain_aliases": board.get("domain_aliases", {}),
            "revision": revision,
            "title": board["title"],
            "domain": board["domain"],
            "quantity": board.get("quantity", 1),
            "unresolved_gates": board["unresolved_gates"],
        }
    )
    write_json(directory / "design.json", data)
    write_json(
        directory / "parts.json",
        {
            "schema_version": 1,
            "board_id": board["id"],
            "design_revision": revision,
            "quantity": board.get("quantity", 1),
            "parts": data["parts"],
            "external_components": data["external_components"],
        },
    )
    write_json(reports / "pcb-readback.json", data)
    write_json(reports / "connectivity.json", parity)
    write_json(directory / "verification.json", verification)
    return data, verification


def export_previews(board, directory):
    cli = discover("kicad-cli")
    preview = directory / "preview"
    preview.mkdir(exist_ok=True)
    run(
        [
            cli,
            "sch",
            "export",
            "svg",
            "--output",
            preview,
            directory / (board["id"] + ".kicad_sch"),
        ],
        log=directory / "reports/preview-schematic.log",
    )
    source = preview / (board["id"] + ".svg")
    if source.exists():
        source.replace(preview / "schematic.svg")
    for side, layers, mirrored in [
        ("top", "F.Cu,F.Silkscreen,Edge.Cuts", False),
        ("bottom", "B.Cu,B.Silkscreen,Edge.Cuts", True),
    ]:
        command = [
            cli,
            "pcb",
            "export",
            "svg",
            "--mode-single",
            "--page-size-mode",
            "2",
            "--exclude-drawing-sheet",
            "--layers",
            layers,
            "--output",
            preview / ("pcb-" + side + ".svg"),
        ]
        if mirrored:
            command.append("--mirror")
        run(
            [*command, directory / (board["id"] + ".kicad_pcb")],
            log=directory / ("reports/preview-" + side + ".log"),
        )


def source_regions(board, directory, revision):
    svg = directory / "preview/schematic.svg"
    native = directory / (board["id"] + ".kicad_sch")
    view_box = [float(v) for v in ET.parse(svg).getroot().attrib["viewBox"].split()]
    positions = json.loads((directory / "schematic-positions.json").read_text())[
        "positions"
    ]
    regions = []

    def add(identifier, title, bounds, references):
        x, y, w, h = bounds
        x = max(view_box[0], x)
        y = max(view_box[1], y)
        w = min(w, view_box[0] + view_box[2] - x)
        h = min(h, view_box[1] + view_box[3] - y)
        regions.append(
            {
                "id": identifier,
                "title": title,
                "bounds": [round(n, 4) for n in [x, y, w, h]],
                "references": references,
            }
        )

    for item in board["parts"]:
        ref = item["reference"]
        at = positions[ref]
        x, y = at["x_mm"], at["y_mm"]
        if item["symbol"] == G4_SYMBOL:
            add(
                "controller-overview",
                "Controller / complete100-pin native symbol",
                [25, 65, 145, 200],
                [ref],
            )
            for index in range(4):
                add(
                    "controller-bank-" + str(index + 1),
                    "Controller / pin bank " + str(index + 1),
                    [40, 74 + index * 43, 123, 55],
                    [ref],
                )
        else:
            xx = [x]
            yy = [y - 12]
            for pin in item["pins"]:
                px, py, angle = pin["at"]
                px, py = x + px, y - py
                xx.append(px)
                yy.append(py)
                if pin["net"]:
                    dx, dy = (
                        -math.cos(math.radians(angle)),
                        math.sin(math.radians(angle)),
                    )
                    extension = 3.81 + len(pin["net"]) * 0.72
                    xx.append(px + dx * extension)
                    yy.append(py + dy * extension)
            left, top, right, bottom = (
                min(xx) - 6,
                min(yy) - 6,
                max(xx) + 6,
                max(yy) + 6,
            )
            add(
                "part-" + ref.lower(),
                ref + " / " + item["value"],
                [left, top, max(36, right - left), max(27, bottom - top)],
                [ref],
            )
    default = (
        "controller-bank-2"
        if board["id"].endswith("control")
        else next(r["id"] for r in regions if r["references"][0].startswith("Q"))
    )
    index = {
        "schema_version": 1,
        "board_id": board["id"],
        "design_revision": revision,
        "preview_sha256": sha256(svg),
        "schematic_sha256": sha256(native),
        "paper": "A2",
        "view_box": view_box,
        "default_region_id": default,
        "regions": regions,
        "basis": "Bounds derived from exact native symbol/pin/wire-label authoring coordinates, clipped to actual exported SVG viewBox; no browser inferred coordinates.",
    }
    write_json(directory / "preview/schematic-regions.json", index)


def write_system_cad_contracts(boards, output, revision):
    by_id = {board["id"]: board for board in boards}
    if set(by_id) != {
        "lv-control",
        "hv-control",
        "mppt-boost",
        "isolated-psfb",
        "grid-inverter",
    }:
        return []

    def endpoint(board_id, reference, pin, instance=None):
        item = next(p for p in by_id[board_id]["parts"] if p["reference"] == reference)
        terminal = next(p for p in item["pins"] if p["number"] == str(pin))
        if not terminal["net"]:
            raise ValueError("Harness endpoint has no actual native net")
        return {
            "board_id": board_id,
            "instance": instance or board_id,
            "reference": reference,
            "pin": str(pin),
            "native_net": terminal["net"],
        }

    links = []
    for channel in range(1, 5):
        source_ref = "J105" if channel <= 2 else "J106"
        high, low = (3, 4) if channel % 2 else (5, 6)
        for source, target in [(1, 1), (2, 2), (high, 3), (low, 4), (7, 5), (8, 6)]:
            links.append(
                {
                    "source": endpoint("lv-control", source_ref, source),
                    "target": endpoint(
                        "mppt-boost", "J304", target, "mppt-boost-" + str(channel)
                    ),
                    "scope": "Explicit two-card fanout; not a straight-through eight-pin cable.",
                }
            )
    for source_id, source_ref, target_id, target_ref in [
        ("lv-control", "J107", "isolated-psfb", "J402"),
        ("hv-control", "J205", "grid-inverter", "J502"),
    ]:
        for pin in range(1, 9):
            links.append(
                {
                    "source": endpoint(source_id, source_ref, pin),
                    "target": endpoint(target_id, target_ref, pin),
                }
            )
    peer_refs = {}
    for board_id, label in [
        ("lv-control", "ISOLATED PEER CABLE"),
        ("hv-control", "ISOLATED LV PEER"),
    ]:
        peer_refs[board_id] = next(
            p["reference"] for p in by_id[board_id]["parts"] if p["value"] == label
        )
    for pin in range(1, 7):
        links.append(
            {
                "source": endpoint("lv-control", peer_refs["lv-control"], pin),
                "target": endpoint("hv-control", peer_refs["hv-control"], pin),
                "scope": "Six-wire LV-domain link to the isolator LV island; never joins LV_GND to HV_GND/HV_DC_N.",
            }
        )
    auxiliary = [
        {
            "board_id": "mppt-boost",
            "instances": 4,
            "reference": "J304",
            "pins": {"7": "BIAS12_LV", "8": "LV_GND"},
        },
        {
            "board_id": "isolated-psfb",
            "instances": 1,
            "reference": "J402",
            "pins": {"9": "BIAS12_LV", "10": "LV_GND"},
        },
        {
            "board_id": "grid-inverter",
            "instances": 1,
            "reference": "J503",
            "pins": {"1": "BIAS18_LOW", "2": "HV_DC_N"},
        },
        {
            "board_id": "grid-inverter",
            "instances": 1,
            "reference": "J509",
            "pins": {"1": "BIAS18_A", "2": "K_A"},
        },
        {
            "board_id": "grid-inverter",
            "instances": 1,
            "reference": "J510",
            "pins": {"1": "BIAS18_B", "2": "K_B"},
        },
    ]
    for port in auxiliary:
        for pin, net in port["pins"].items():
            if endpoint(port["board_id"], port["reference"], pin)["native_net"] != net:
                raise ValueError(
                    "Actual auxiliary harness net differs from declared bias domain"
                )
    harness_path = output / "harness-contract.json"
    write_json(
        harness_path,
        {
            "schema_version": 1,
            "design_revision": revision,
            "factory_approved": False,
            "logic_links": links,
            "separate_auxiliary_interfaces": auxiliary,
            "scope": "Logical inter-board source/target pin contract read from actual authored native objects. Cable/connector mechanics, edge timing, bias supplies and insulation remain unqualified. Dedicated fast hardware trips are required.",
        },
    )
    circuits_path = output / "power-circuits.json"
    write_json(
        circuits_path,
        {
            "schema_version": 1,
            "design_revision": revision,
            "boards": [
                {
                    "id": board["id"],
                    "quantity": board["quantity"],
                    "components": [
                        {
                            "reference": p["reference"],
                            "mpn": p["manufacturer_part_number"],
                            "on_board": p["on_board"],
                            "footprint": p["cached_footprint"],
                            "pins": {
                                pin["number"]: pin["net"]
                                for pin in p["pins"]
                                if pin["net"]
                            },
                        }
                        for p in board["parts"]
                        if not p["reference"].startswith("H")
                    ],
                    "package_intrinsic_source_connections": [
                        {
                            "reference": p["reference"],
                            "kelvin_pin": "2",
                            "power_source_pins": ["3", "4", "5", "6", "7"],
                            "scope": "Internal die/source connection only; deliberately no external PCB net tie.",
                        }
                        for p in board["parts"]
                        if p["manufacturer_part_number"] == "SCT040H65G3-7"
                    ],
                }
                for board in boards
                if board.get("route_power_signals")
            ],
            "scope": "Independent native circuit contract for actual XML/pad review; external custom assemblies have empty footprints and no approved physical pin map.",
        },
    )
    return [record(harness_path, ROOT), record(circuits_path, ROOT)]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--spec", type=Path, default=DEFAULT_SPEC)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--verify", action="store_true")
    parser.add_argument("--board")
    parser.add_argument("--route-passes", type=int, default=6)
    args = parser.parse_args()
    args.spec, args.output = args.spec.resolve(), args.output.resolve()
    if not args.spec.is_file():
        raise ValueError(
            "Stable architecture specification is required before CAD generation: "
            + str(args.spec)
        )
    map_path = args.output / "mcu-pin-map.json"
    power_path = ROOT / "engineering/projects/neo-reference/component-evidence.json"
    inputs = {
        str(args.spec.relative_to(ROOT)): sha256(args.spec),
        str(Path(__file__).relative_to(ROOT)): sha256(Path(__file__)),
        str(map_path.relative_to(ROOT)): sha256(map_path),
    }
    if power_path.is_file():
        inputs[str(power_path.relative_to(ROOT))] = sha256(power_path)
    revision = "neo-cad-" + hashlib.sha256(canonical(inputs).encode()).hexdigest()[:20]
    manifest_path = args.output / "manifest.json"
    if args.check:
        manifest = json.loads(manifest_path.read_text())
        if manifest["input_sha256"] != inputs:
            raise ValueError(
                "CAD inputs changed; regenerate all dependent native outputs"
            )
        for artifact in manifest["files"]:
            path = ROOT / artifact["path"]
            if (
                not path.is_file()
                or sha256(path) != artifact["sha256"]
                or path.stat().st_size != artifact["bytes"]
            ):
                raise ValueError("CAD output changed or is absent: " + str(path))
        print("Native CAD freshness passed: " + revision)
        return
    try:
        import pcbnew  # noqa: F401
    except ImportError:
        python = discover("kicad-python")
        if not python:
            raise RuntimeError("Installed native KiCad Python is required")
        raise SystemExit(
            subprocess.call([str(python), str(Path(__file__)), *sys.argv[1:]], cwd=ROOT)
        )
    pin_map = json.loads(map_path.read_text())
    actual_mcu_pins = {p["number"]: p["name"] for p in pins_for(G4_SYMBOL)}
    for controller in pin_map["controllers"].values():
        for binding in controller["bindings"]:
            if actual_mcu_pins.get(binding["pin"]) != binding["gpio"]:
                raise ValueError(
                    "MCU physical pin contract differs from actual native symbol: "
                    + repr(binding)
                )
    if args.verify:
        prior = json.loads((args.output / "cad-input.json").read_text())
        if prior["design_revision"] != revision:
            raise ValueError(
                "Native CAD source revision changed; regenerate before --verify"
            )
    boards = [
        controller_board(identifier, mapping)
        for identifier, mapping in pin_map["controllers"].items()
    ]
    if power_path.is_file():
        boards.extend(
            power_boards(
                json.loads(args.spec.read_text()), json.loads(power_path.read_text())
            )
        )
    if args.verify:
        boards = prior["boards"]
    if args.board:
        boards = [b for b in boards if b["id"] == args.board]
        if not boards:
            raise ValueError("Unknown board ID")
    index = []
    for b in boards:
        if not any(p["reference"].startswith("H") for p in b["parts"]):
            for hi, (hx, hy) in enumerate(
                [
                    (4, 4),
                    (b["width_mm"] - 4, 4),
                    (b["width_mm"] - 4, b["height_mm"] - 4),
                    (4, b["height_mm"] - 4),
                ]
            ):
                b["parts"].append(
                    part(
                        "H" + str(hi + 1),
                        "Mounting hole 3.2mm",
                        "Mechanical:MountingHole",
                        "MountingHole:MountingHole_3.2mm_M3",
                        {},
                        hx,
                        hy,
                        group="mechanical",
                        basis="Declared mounting feature; excluded from populated BOM.",
                    )
                )
        duplicates = [
            ref
            for ref, count in Counter(p["reference"] for p in b["parts"]).items()
            if count > 1
        ]
        if duplicates:
            raise ValueError("Duplicate physical references: " + repr(duplicates))
        directory = args.output / b["id"]
        if not args.verify and directory.exists():
            shutil.rmtree(directory)
        (directory / "reports").mkdir(parents=True, exist_ok=True)
        print("Native CAD: " + b["id"], flush=True)
        if not args.verify:
            cache_libraries(b, directory)
            root_id, instances = schematic(b, directory, revision)
            author_board(b, directory, revision, root_id, instances)
            if b.get("route_power_signals"):
                author_power_copper(b, directory)
            routing = (
                route_power_signals(b, directory, args.route_passes)
                if b.get("route_power_signals")
                else route_board(b, directory, args.route_passes)
                if b.get("route", False)
                else {
                    "attempted": False,
                    "reason": "Power placement/local-copper draft; high-current routing and isolation/thermal constraints remain unqualified.",
                }
            )
            write_json(directory / "reports/routing-status.json", routing)
            if b.get("route_power_signals"):
                import pcbnew as pcb

                power_path_native = directory / (b["id"] + ".kicad_pcb")
                native = pcb.LoadBoard(str(power_path_native))
                native.BuildConnectivity()
                pcb.ZONE_FILLER(native).Fill(native.Zones())
                pcb.SaveBoard(str(power_path_native), native)
                copper_plan_path = directory / "power-copper-plan.json"
                copper_plan = json.loads(copper_plan_path.read_text())
                copper_plan["source_pcb_sha256"] = sha256(power_path_native)
                write_json(copper_plan_path, copper_plan)
        prune_native_track_stubs(b, directory)
        data, verification = verify_board(b, directory, revision)
        screen_native_power_conductors(b, directory)
        export_previews(b, directory)
        source_regions(b, directory, revision)
        counts = dict(Counter(p["category"] for p in data["parts"]))
        counts["populated_parts"] = len(data["parts"])
        counts["mounting_features"] = 4
        artifacts = [
            record(
                directory / "preview" / name,
                ROOT,
                board_id=b["id"],
                preview_kind=kind,
                media_type="image/svg+xml",
            )
            for name, kind in [
                ("schematic.svg", "schematic"),
                ("pcb-top.svg", "pcb"),
                ("pcb-bottom.svg", "pcb_back"),
            ]
        ]
        artifacts.extend(
            [
                record(
                    directory / (b["id"] + ".kicad_sch"),
                    ROOT,
                    board_id=b["id"],
                    artifact_role="native-schematic",
                    media_type="application/x-kicad-schematic",
                ),
                record(
                    directory / (b["id"] + ".kicad_pcb"),
                    ROOT,
                    board_id=b["id"],
                    artifact_role="native-pcb",
                    media_type="application/x-kicad-pcb",
                ),
                record(
                    directory / "preview/schematic-regions.json",
                    ROOT,
                    board_id=b["id"],
                    artifact_role="schematic-regions",
                    media_type="application/json",
                ),
            ]
        )
        artifacts.extend(export_controller_cam(b, directory, revision, verification))
        index.append(
            {
                "source_schematic_path": (directory / (b["id"] + ".kicad_sch"))
                .relative_to(ROOT)
                .as_posix(),
                "source_pcb_path": (directory / (b["id"] + ".kicad_pcb"))
                .relative_to(ROOT)
                .as_posix(),
                "schematic_regions_path": (directory / "preview/schematic-regions.json")
                .relative_to(ROOT)
                .as_posix(),
                "external_component_count": len(data["external_components"]),
                "id": b["id"],
                "label": b["title"],
                "title": b["title"],
                "purpose": b["purpose"],
                "domain": b["domain"],
                "quantity": b.get("quantity", 1),
                "status": verification["status"],
                "basis": "Actual native KiCad symbol/pad/net objects and exported verification reports",
                "dimensions_mm": data["dimensions_mm"],
                "component_count": len(data["parts"]),
                "counts": counts,
                "artifacts": artifacts,
                "design_path": (directory / "design.json").relative_to(ROOT).as_posix(),
                "parts_path": (directory / "parts.json").relative_to(ROOT).as_posix(),
                "verification_path": (directory / "verification.json")
                .relative_to(ROOT)
                .as_posix(),
                "unresolved_gates": b["unresolved_gates"],
            }
        )
        print(
            json.dumps(
                {
                    "board": b["id"],
                    "status": verification["status"],
                    "counts": verification["counts"],
                }
            ),
            flush=True,
        )
    write_json(
        args.output / "cad-input.json",
        {"schema_version": 1, "design_revision": revision, "boards": boards},
    )
    files = [
        record(p, ROOT)
        for b in boards
        for p in sorted((args.output / b["id"]).rglob("*"))
        if p.is_file()
        and p.suffix not in (".dsn", ".ses", ".log")
        and not p.name.endswith(".command.json")
    ]
    files.append(record(args.output / "cad-input.json", ROOT))
    files.extend(write_system_cad_contracts(boards, args.output, revision))
    files.append(record(map_path, ROOT))
    if (args.output / "NOTICE.md").is_file():
        files.append(record(args.output / "NOTICE.md", ROOT))
    files.extend(
        record(p, ROOT)
        for p in sorted((args.output / "licenses").glob("*"))
        if p.is_file()
    )
    manifest = {
        "schema_version": 1,
        "design_revision": revision,
        "source_spec_sha256": sha256(args.spec),
        "input_sha256": inputs,
        "scope": "Independent modular engineering reference with detailed native controller CAD and explicitly qualified/partial power module drafts",
        "status": "engineering-reference-not-factory-approved",
        "factory_approved": False,
        "grid_approved": False,
        "boards": index,
        "files": files,
        "unresolved_gates": [
            "No grid connection, product equivalence, certification or manufacturing authorization.",
            "Independent thermal/EMI/surge/protection/magnetics design and physical validation remain required.",
        ],
    }
    write_json(manifest_path, manifest)
    print("Native CAD manifest: " + str(manifest_path), flush=True)


if __name__ == "__main__":
    main()
