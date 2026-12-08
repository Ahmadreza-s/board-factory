"""Independent readback, requirement coverage and input dependency invalidation."""

import json
import math
import re
import sys
import xml.etree.ElementTree as ET

from .config import ROOT, digest


def native_findings(path):
    report = json.loads(path.read_text())
    findings = [
        *report.get("violations", []),
        *report.get("unconnected_items", []),
        *report.get("schematic_parity", []),
    ]
    for sheet in report.get("sheets", []):
        findings.extend(sheet.get("violations", []))
    default_editor_checks = {
        "single_global_label",
        "four_way_junction",
        "simulation_model_issue",
        "footprint_filter",
        "missing_courtyard",
        "track_not_centered_on_via",
        "tuning_profile_track_geometries",
        "footprint_filters_mismatch",
        "footprint_type_mismatch",
    }
    if any(
        check["key"] not in default_editor_checks
        for check in report.get("ignored_checks", [])
    ):
        raise ValueError("A required native check has been disabled")
    if any(f.get("severity") == "exclusion" for f in findings):
        raise ValueError(
            "Explicit native finding exclusions are not allowed in the pilot"
        )
    return {
        "errors": sum(f.get("severity") == "error" for f in findings),
        "warnings": sum(f.get("severity") == "warning" for f in findings),
        "parity_issues": len(report.get("schematic_parity", [])),
        "unconnected": len(report.get("unconnected_items", [])),
        "findings": findings,
        "default_editor_checks_not_run": report.get("ignored_checks", []),
    }


def verify_readback(design, pcb_file, netlist, root=ROOT):
    sys.path.insert(0, str(root / "scripts/engineering"))
    from kicad_data import board_info, children, parse_sexpr, property_value

    geometry = board_info(pcb_file)
    expected_geometry = design.geometry
    for key in ("width_mm", "height_mm", "thickness_mm", "copper_layers"):
        if geometry[key] != getattr(expected_geometry, key):
            raise ValueError(f"Native PCB geometry disagrees with model: {key}")
    expected = {p.reference: p for p in design.parts}
    board_parts = {p["reference"]: p for p in geometry["parts"]}
    if set(expected) != set(board_parts):
        raise ValueError("Native PCB has missing or extra parts")
    schematic = ET.parse(netlist).getroot()
    xml_parts = {
        p.get("ref"): p
        for p in schematic.findall("./components/comp")
        if not p.get("ref").startswith("#")
    }
    if set(expected) != set(xml_parts):
        raise ValueError("Native schematic has missing or extra physical parts")
    xml_pins = {}
    for net in schematic.findall("./nets/net"):
        for node in net.findall("node"):
            key = (node.get("ref"), node.get("pin"))
            if key[0].startswith("#"):
                continue
            if key in xml_pins:
                raise ValueError("Schematic pin belongs to more than one net")
            xml_pins[key] = net.get("name")
    footprints = {
        property_value(p, "Reference"): p
        for p in children(parse_sexpr(pcb_file.read_text()), "footprint")
    }
    connected, noconnect = 0, 0

    def normalized(net):
        return None if not net or net.startswith("unconnected-(") else net

    for reference, part in expected.items():
        actual = board_parts[reference]
        if actual["value"] != part.value or actual["footprint"] != part.footprint:
            raise ValueError(f"Native value/package mismatch: {reference}")
        if (
            property_value(footprints[reference], "MPN") or None
        ) != part.manufacturer_part_number:
            raise ValueError(f"Native MPN mismatch: {reference}")
        xml = xml_parts[reference]
        if (
            xml.findtext("value") != part.value
            or xml.findtext("footprint") != part.footprint
        ):
            raise ValueError(f"Schematic value/package mismatch: {reference}")
        fields = {
            field.get("name"): field.text for field in xml.findall("./fields/field")
        }
        if (fields.get("MPN") or None) != part.manufacturer_part_number:
            raise ValueError(f"Schematic MPN mismatch: {reference}")
        pads = {p["pin"]: normalized(p["net"]) for p in actual["pads"] if p["pin"]}
        for pin in part.pins:
            if pin.number == "mount-1":
                continue
            if (
                pin.number not in pads
                or pads[pin.number] != pin.net
                or normalized(xml_pins.get((reference, pin.number))) != pin.net
            ):
                raise ValueError(
                    f"Model/schematic/PCB connectivity differs at {reference}.{pin.number}"
                )
            if pin.no_connect:
                noconnect += 1
            else:
                connected += 1
    expected_holes = {
        (h.reference, round(h.x_mm, 4), round(h.y_mm, 4), h.diameter_mm)
        for h in expected_geometry.mounting_holes
    }
    actual_holes = {
        (h["reference"], round(h["x_mm"], 4), round(h["y_mm"], 4), h["diameter_mm"])
        for h in geometry["mounting_holes"]
    }
    if expected_holes != actual_holes:
        raise ValueError("Mounting holes differ from the accepted model")
    return {
        "status": "passed",
        "checked_connected_pads": connected,
        "checked_no_connects": noconnect,
        "contract_signals": len(design.firmware.signals),
        "checked_parts": len(expected),
        "mcu": design.firmware.part_number,
        "geometry": geometry,
    }


def dependency_hashes(design):
    data = design.model_dump(mode="json") if hasattr(design, "model_dump") else design
    electrical = digest(
        {"parts": data["parts"], "nets": data["nets"], "sources": data["sources"]}
    )
    mechanical = digest({"geometry": data["geometry"], "parts": data["parts"]})
    firmware = digest(
        {
            "firmware": data["firmware"],
            "electrical": electrical,
            "requirements": data["requirements"],
        }
    )
    return {
        "schematic": electrical,
        "pcb": digest({"electrical": electrical, "geometry": mechanical}),
        "simulation": digest(
            {"electrical": electrical, "requirements": data["requirements"]}
        ),
        "firmware": firmware,
        "mechanics": mechanical,
        "package": digest(data),
    }


def changed_artifacts(before, after):
    previous, current = dependency_hashes(before), dependency_hashes(after)
    return [name for name in previous if previous[name] != current[name]]


def coverage(design, stages, job):
    native = stages["native_design"]
    if (
        native["erc"]["errors"]
        or native["drc"]["errors"]
        or native["drc"]["parity_issues"]
        or native["drc"]["unconnected"]
    ):
        raise ValueError(
            "Unresolved native findings cannot produce successful coverage"
        )
    simulation = stages["simulation"]
    if any(
        stages[name].get("status") != "passed"
        for name in ("rules", "simulation", "firmware")
    ):
        raise ValueError("Required native/simulation/firmware evidence is missing")
    values = {
        "REQ-NATIVE": 0,
        "REQ-ADC": simulation["maximum_adc_v"],
        "REQ-I2C": simulation["i2c_rise_s"],
        "REQ-POWER": stages["rules"]["supply_current_budget_a"],
        "REQ-FW": stages["firmware"]["binary_bytes"],
        "REQ-FW-HOST": stages["firmware"].get("host_tests", {}).get("groups")
        if stages["firmware"].get("host_tests", {}).get("status") == "passed"
        else None,
        "REQ-FW-REPRO": stages["firmware"]
        .get("reproducibility", {})
        .get("matched_images")
        if stages["firmware"].get("reproducibility", {}).get("status") == "passed"
        else None,
        "REQ-FW-STACK": stages["firmware"]
        .get("memory", {})
        .get("reserved_stack_bytes"),
        "REQ-MECHANICS": stages.get("mechanics", {}).get("critical_conflicts")
        if stages.get("mechanics", {}).get("status") == "passed"
        else None,
        "REQ-CAM": stages.get("mechanics", {})
        .get("cam_readback", {})
        .get("critical_conflicts")
        if stages.get("mechanics", {}).get("cam_readback", {}).get("status") == "passed"
        else None,
    }
    result = []
    for requirement in design["requirements"]:
        physical = (
            requirement["id"] == "REQ-PHYSICAL"
            and requirement["acceptance"] == "physical_test"
        )
        observed = (
            simulation["cutoff_hz"]
            if requirement["id"] == "REQ-RC"
            else [values.get(requirement["id"])]
        )
        if not physical:
            for value in observed:
                if (
                    value is None
                    or not math.isfinite(value)
                    or (
                        requirement["minimum"] is not None
                        and value < requirement["minimum"]
                    )
                    or (
                        requirement["maximum"] is not None
                        and value > requirement["maximum"]
                    )
                ):
                    raise ValueError(
                        f"Requirement {requirement['id']} lacks evidence within limits"
                    )
        result.append(
            {
                "requirement_id": requirement["id"],
                "tests": requirement["test_ids"],
                "status": "pending" if physical else "passed",
                "observed": None if physical else observed,
                "unit": requirement["unit"],
                "input_hash": job["input_hash"],
                "attempt_id": job["attempt_id"],
            }
        )
    firmware = stages["firmware"]
    host = firmware.get("host_tests", {})
    repro = firmware.get("reproducibility", {})
    memory = firmware.get("memory", {})
    if any(r["id"] == "REQ-FW-HOST" for r in design["requirements"]):
        if (
            host.get("status") != "passed"
            or host.get("groups") != 4
            or host.get("fuzz_bytes") != 100000
        ):
            raise ValueError(
                "Portable firmware tests lack complete measured execution evidence"
            )
        hashes = repro.get("hashes", {})
        if (
            repro.get("status") != "passed"
            or repro.get("matched_images") != 3
            or set(hashes) != {"application.elf", "application.bin", "application.hex"}
            or any(
                v.get("first") != v.get("second")
                or not re.fullmatch(r"[a-f0-9]{64}", v.get("first", ""))
                for v in hashes.values()
            )
        ):
            raise ValueError(
                "Firmware reproducibility evidence is incomplete or disagrees"
            )
        if (
            not 0
            < memory.get("conservative_stack_bound_bytes", 0)
            <= memory.get("reserved_stack_bytes", 0)
        ):
            raise ValueError(
                "Firmware static stack bound is missing or outside reserve"
            )
    return result
