"""Exercise the Altium handoff with native KiCad and modeled Protel downloads."""

import argparse
import sys
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path
from zipfile import BadZipFile, ZipFile

from altium_handoff import (
    NETLIST,
    compare_connectivity,
    compare_handoff,
    digest,
    json_bytes,
    parse_kicad_xml,
    prepare_handoff,
    verify_handoff_members,
)
from common import require, run


SCHEMATIC = "electronics/sensor-control.kicad_sch"
README = """# Virtual Altium handoff validation

- `altium-handoff.zip` contains project files from the verified Board Factory archive.
- `native-kicad-netlist.xml` is a fresh netlist produced by KiCad on the extracted schematic.
- `modeled-protel.net` encodes that connectivity in the Protel Version 1 text syntax.
- `modeled-protel-moved-pin.net` moves one pin between two groups as a negative control.
- `report.json` records how the native export and both comparator cases performed.

The Protel files are local fixtures. A licensed Windows Altium session must still validate
its own import, export, ERC, PCB layout, and live MCP session. The run carries the source
package's pending physical test and engineering approval status.
"""


def canonical_groups(connected):
    return sorted((name, tuple(sorted(pins))) for pins, name in connected.items())


def encode_protel(components, groups):
    blocks = ["[\n" + reference + "\n\n\n]" for reference in sorted(components)]
    for name, pins in groups:
        if name != name.strip() or any(char in name for char in "\r\n"):
            raise ValueError(
                f"Net name requires escaping outside this fixture: {name!r}"
            )
        blocks.append(
            "\n".join(["(", name, *(f"{ref}-{pin}" for ref, pin in pins), ")"])
        )
    return ("\n\n".join(blocks) + "\n").encode("utf-8")


def move_one_pin(groups):
    if len(groups) < 2:
        raise ValueError("Moved-pin proof requires at least two connected nets")
    donor = next((index for index, (_, pins) in enumerate(groups) if len(pins) > 2), 0)
    recipient = 1 if donor == 0 else 0
    source_name, source_pins = groups[donor]
    target_name, target_pins = groups[recipient]
    reference, pin = source_pins[0]
    altered = list(groups)
    altered[donor] = source_name, source_pins[1:]
    altered[recipient] = target_name, tuple(sorted((*target_pins, source_pins[0])))
    return altered, {
        "reference": reference,
        "pin": pin,
        "from": source_name,
        "to": target_name,
    }


def validate_virtual_handoff(source, expected_sha256, evidence, kicad_cli):
    handoff = evidence / "altium-handoff.zip"
    prepared = prepare_handoff(source, expected_sha256, handoff)
    with tempfile.TemporaryDirectory(dir=evidence) as temp:
        scratch = Path(temp)
        with ZipFile(handoff) as archive:
            verify_handoff_members(archive)
            expected = parse_kicad_xml(archive.read(NETLIST))
            archive.extractall(
                scratch,
                members=[
                    name
                    for name in archive.namelist()
                    if name.startswith("electronics/")
                ],
            )
        native = evidence / "native-kicad-netlist.xml"
        version = run([kicad_cli, "version"], cwd=scratch, timeout=30)["output"].strip()
        run(
            [
                kicad_cli,
                "sch",
                "export",
                "netlist",
                "--format",
                "kicadxml",
                "--output",
                "../native-kicad-netlist.xml",
                SCHEMATIC,
            ],
            cwd=scratch,
            timeout=90,
            log=evidence / "native-kicad-export.log",
        )
        observed = parse_kicad_xml(native.read_bytes())
    fresh_check = compare_connectivity(expected, observed)
    if (
        fresh_check["status"] != "passed"
        or fresh_check["renamed_net_groups"]
        or expected[2] != observed[2]
    ):
        raise ValueError(
            "Native KiCad readback differs from the verified archived schematic netlist"
        )
    fresh_check["omitted_single_pin_nets"] = {
        "archived_kicad": expected[2],
        "fresh_kicad": observed[2],
    }

    components, connected, _ = observed
    groups = canonical_groups(connected)
    matching = evidence / "modeled-protel.net"
    matching.write_bytes(encode_protel(components, groups))
    moved = evidence / "modeled-protel-moved-pin.net"
    altered, mutation = move_one_pin(groups)
    moved.write_bytes(encode_protel(components, altered))
    handoff_sha256 = prepared["handoff_sha256"]
    positive = compare_handoff(handoff, matching, handoff_sha256)
    negative = compare_handoff(handoff, moved, handoff_sha256)
    if positive["status"] != "passed" or positive["renamed_net_groups"]:
        raise ValueError("Protel round trip changed the modeled connectivity")
    missing = {group["name"] for group in negative["missing_net_groups"]}
    unexpected = {group["name"] for group in negative["unexpected_net_groups"]}
    if (
        negative["status"] != "different"
        or not {mutation["from"], mutation["to"]} <= missing
        or mutation["to"] not in unexpected
    ):
        raise ValueError("The negative control did not detect the moved pin")

    report = {
        "status": "passed",
        "validation_scope": "Native KiCad schematic re-export and modeled Protel handoff",
        "design_revision": prepared["design_revision"],
        "accepted_input_sha256": prepared["accepted_input_sha256"],
        "source_review_zip_sha256": prepared["source_review_zip_sha256"],
        "handoff_sha256": handoff_sha256,
        "native_kicad": {
            "version_output": version,
            "connectivity_sha256": digest(
                json_bytes({"components": sorted(components), "connected": groups})
            ),
            "archive_comparison": fresh_check,
        },
        "modeled_protel": {
            "matching": positive,
            "moved_pin": {"mutation": mutation, "comparison": negative},
        },
        "altium_import": "pending_windows_verification",
        "live_mcp": "pending_windows_verification",
        "pcb_layout_in_altium": "pending_windows_verification",
        "physical_testing": prepared["physical_testing"],
        "engineering_approved": prepared["engineering_approved"],
    }
    (evidence / "README.md").write_text(README, encoding="utf-8")
    (evidence / "report.json").write_bytes(json_bytes(report))
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--review",
        type=Path,
        required=True,
        help="Verified source Board Factory review ZIP",
    )
    parser.add_argument(
        "--zip-sha256", required=True, help="Recorded SHA-256 of the source review ZIP"
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        required=True,
        help="New directory for validation evidence",
    )
    parser.add_argument(
        "--kicad-cli", type=Path, help="Override the existing KiCad CLI executable"
    )
    args = parser.parse_args()
    output = args.output_dir.absolute()
    try:
        if output.exists() or output.is_symlink():
            raise FileExistsError(f"Evidence directory already exists: {output}")
        output.parent.mkdir(parents=True, exist_ok=True)
        kicad = args.kicad_cli.resolve() if args.kicad_cli else require("kicad-cli")
        with tempfile.TemporaryDirectory(dir=output.parent) as temp:
            evidence = Path(temp)
            report = validate_virtual_handoff(
                args.review, args.zip_sha256.lower(), evidence, kicad
            )
            output.mkdir()
            try:
                evidence.replace(output)
            except BaseException:
                output.rmdir()
                raise
    except (
        OSError,
        RuntimeError,
        ValueError,
        KeyError,
        TypeError,
        ET.ParseError,
        BadZipFile,
    ) as error:
        parser.exit(2, f"{parser.prog}: {error}\n")
    sys.stdout.buffer.write(
        json_bytes({**report, "report": str(output / "report.json")})
    )


if __name__ == "__main__":
    main()
