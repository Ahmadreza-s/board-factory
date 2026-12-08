"""Import the existing native fixture into the shared model without inventing pin metadata."""

import json
import sys

from .config import ROOT, digest, file_hash
from .models import EngineeringDesign


def reference_design(root=ROOT):
    sys.path.insert(0, str(root / "scripts/engineering"))
    from kicad_data import board_info, child, children, parse_sexpr, property_value

    reference = root / "engineering/reference-stm32"
    contract = json.loads((reference / "reference.json").read_text())
    native = reference / "hardware" / (contract["hardware_basename"] + ".kicad_pcb")
    board = board_info(native)
    source_files = {
        str(p.relative_to(reference)): file_hash(p)
        for p in sorted(reference.rglob("*"))
        if p.is_file() and p.suffix != ".pyc"
    }
    revision = "ref-" + digest(source_files)[:16]
    low, high = board["bounds_mm"]["min"], board["bounds_mm"]["max"]
    parts, nets, placements = [], {}, []
    footprints = children(parse_sexpr(native.read_text()), "footprint")
    for footprint, part in zip(footprints, board["parts"], strict=True):
        ref = part["reference"]
        pins = []
        for i, pad in enumerate(part["pads"]):
            number = pad["pin"] or f"mount-{i + 1}"
            net = pad["net"] or None
            # KiCad's unconnected-* net names represent explicit unconnected pads.
            if net and net.startswith("unconnected-"):
                net = None
            name = next(
                (
                    role
                    for role, signal in contract["signals"].items()
                    if ref == "U1" and signal["mcu_pad"] == number
                ),
                number,
            )
            previous = next((pin for pin in pins if pin["number"] == number), None)
            if previous:
                if previous["net"] != net:
                    raise ValueError(
                        f"Repeated native pad {ref}.{number} has conflicting nets"
                    )
                continue
            pins.append(
                {
                    "number": number,
                    "name": name,
                    "electrical_type": "unspecified",
                    "net": net,
                    "no_connect": net is None,
                }
            )
            if net:
                nets.setdefault(net, []).append({"reference": ref, "pin": number})
        mpn = property_value(footprint, "mpn") or None
        if ref == "U1":
            mpn = contract["mcu"]["part_number"]
        parts.append(
            {
                "reference": ref,
                "value": part["value"],
                "manufacturer_part_number": mpn,
                "package": contract["mcu"]["package"] if ref == "U1" else None,
                "symbol": None,
                "footprint": part["footprint"],
                "library_revision": revision,
                "evidence_ids": ["native-reference"],
                "pins": pins,
            }
        )
        at = child(footprint, "at")
        placements.append(
            {
                "reference": ref,
                "x_mm": part["x_mm"] - low[0],
                "y_mm": high[1] - part["y_mm"],
                "rotation_deg": -(float(at[3]) if len(at) > 3 else 0),
                "side": "bottom" if child(footprint, "layer")[1] == "B.Cu" else "top",
            }
        )
    requirements = [
        (
            "REQ-NATIVE",
            "Native ERC/DRC have zero errors and matching connected pads",
            "1",
            0,
            0,
            "native_check",
            ["native_design"],
        ),
        (
            "REQ-RC",
            "Nominal reset RC cutoff agrees with 10 kOhm and 100 nF within 0.1%",
            "Hz",
            158.995,
            159.315,
            "simulation",
            ["simulation"],
        ),
        (
            "REQ-FW",
            "Firmware builds for the exact MCU within its flash memory",
            "byte",
            1,
            contract["mcu"]["flash_bytes"],
            "build",
            ["firmware"],
        ),
        (
            "REQ-FIT",
            "Board and tray solids have no intersecting volume",
            "mm3",
            0,
            0,
            "inspection",
            ["mechanics"],
        ),
        (
            "REQ-PHYSICAL",
            "Verify power, ADC, UART and SWD on assembled hardware",
            "1",
            None,
            None,
            "physical_test",
            ["physical_bringup"],
        ),
    ]
    design = {
        "schema_version": 1,
        "id": contract["id"],
        "revision": revision,
        "title": "Fixed STM32F030K6 reference",
        "requirements": [
            {
                "id": i,
                "statement": s,
                "unit": u,
                "minimum": a,
                "maximum": b,
                "acceptance": m,
                "test_ids": t,
                "evidence_ids": ["native-reference"],
            }
            for i, s, u, a, b, m, t in requirements
        ],
        "sources": [
            {
                "id": "native-reference",
                "title": "Pinned MIT STM32 native reference and local reviewed changes",
                "locator": "engineering/reference-stm32/upstream.json",
                "revision": revision,
                "kind": "source_fact",
            }
        ],
        "parts": parts,
        "nets": [
            {
                "name": n,
                "domain": "3.3V" if n == "VCC" else ("ground" if n == "GND" else None),
                "terminals": t,
            }
            for n, t in sorted(nets.items())
        ],
        "geometry": {
            "units": "mm",
            "coordinate_system": "board-lower-left-x-right-y-up",
            "kicad_origin": {"x_mm": low[0], "y_mm": high[1]},
            "width_mm": board["width_mm"],
            "height_mm": board["height_mm"],
            "thickness_mm": board["thickness_mm"],
            "copper_layers": board["copper_layers"],
            "outline_source": str(native.relative_to(root)),
            "mounting_holes": board["mounting_holes"],
            "placements": placements,
            "clearance_mm": 0.2,
            "copper_edge_clearance_mm": 0.25,
            "component_height_assumption_mm": 15,
        },
        "firmware": dict(
            mcu_reference="U1",
            part_number=contract["mcu"]["part_number"],
            cpu=contract["mcu"]["cpu"],
            **{
                k: contract["mcu"][k]
                for k in ["flash_start", "flash_bytes", "ram_start", "ram_bytes"]
            },
            **contract["firmware"],
            signals=[
                {
                    "role": role,
                    "terminal": {"reference": "U1", "pin": s["mcu_pad"]},
                    "net": s["net"],
                    "port": s["port"],
                    "pin": s["pin"],
                    "alternate_function": s.get("alternate_function"),
                    "adc_channel": s.get("channel"),
                    "active_low": s.get("active_low", False),
                }
                for role, s in contract["signals"].items()
            ],
        ),
        "assumptions": [
            contract["simulation"]["scope"],
            "15 mm component envelope; connector cutouts pending",
        ],
        "unknowns": [
            "Unimported symbol identifiers and electrical pin types remain unspecified",
            "Native library warnings require engineering disposition",
            "Physical operation has not been tested",
        ],
    }
    return EngineeringDesign.model_validate(design)
