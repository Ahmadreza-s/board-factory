"""Prepare a verified KiCad-to-Altium handoff and compare a Protel netlist."""

import argparse
import hashlib
import json
import os
import re
import stat
import sys
import tempfile
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

from common import ROOT, sha256

sys.path.insert(0, str(ROOT / "services/engineering"))


MANIFEST = "handoff-manifest.json"
NETLIST = "verification/schematic.net"
MAX_NETLIST = 16 * 1024 * 1024
MAX_HANDOFF = 128 * 1024 * 1024
EXPECTED_SEED = {
    "electronics/sensor-control.kicad_sch",
    "electronics/sensor-control.kicad_pcb",
    "electronics/sensor-control.kicad_pro",
    "electronics/sym-lib-table",
    "electronics/fp-lib-table",
    "manufacturing/bom.csv",
    NETLIST,
}

README = """# Board Factory Altium import pilot

This archive contains a low-voltage KiCad project and the original manufacturing
reference outputs. The handoff manifest identifies the verified source review ZIP.

1. Extract the archive and keep the project and local libraries together.
2. In Altium Designer on Windows, use **File > Import Wizard > KiCad Design Files**
   to import the schematic, PCB, and requested libraries from `electronics/` into
   a scratch project. Check the import log, layer mapping, and reference designators.
3. Open its schematic and select **Design > Netlist For Project > Protel**.
   Export the Protel Version 1 text format and run the Board Factory `compare` command.
4. Review the report and use Altium's native ERC and PCB checks for the next gates.

The comparison covers schematic component references and electrically connected pin
groups. The source manufacturability review, Windows import, live MCP connection,
physical testing, and engineering approval have their own acceptance criteria.

[Altium KiCad Importer](https://www.altium.com/documentation/altium-designer/design-tools-interfacing/kicad-import)

[Altium schematic netlist export](https://www.altium.com/documentation/altium-designer/design-tools-interfacing)
"""


def json_bytes(value):
    return (json.dumps(value, indent=2, sort_keys=True) + "\n").encode()


def digest(payload):
    return hashlib.sha256(payload).hexdigest()


def is_handoff_file(name):
    return name in {"README.md", NETLIST, "verification/native-summary.json"} or (
        name.startswith(("electronics/", "manufacturing/"))
        and not name.endswith(".kicad_prl")
    )


def verify_handoff_members(archive):
    infos = archive.infolist()
    names = {info.filename for info in infos}
    if (
        len(infos) != len(names)
        or len(infos) > 5000
        or not (EXPECTED_SEED | {MANIFEST, "README.md"}) <= names
        or sum(info.file_size for info in infos) > MAX_HANDOFF
    ):
        raise ValueError("Invalid handoff archive inventory")
    for info in infos:
        name = info.filename
        if (
            info.is_dir()
            or stat.S_ISLNK(info.external_attr >> 16)
            or not all(part and part not in {".", ".."} for part in name.split("/"))
            or "\\" in name
            or ":" in name
            or (name != MANIFEST and not is_handoff_file(name))
        ):
            raise ValueError("Unexpected handoff archive member")
    if archive.getinfo(MANIFEST).file_size > 2 * 1024 * 1024:
        raise ValueError("Oversized handoff manifest")
    metadata = json.loads(archive.read(MANIFEST))
    if (
        metadata["schema_version"] != 1
        or metadata["status"] != "prepared"
        or metadata["engineering_approved"] is not False
        or not re.fullmatch(r"[a-f0-9]{64}", metadata["source_review_zip_sha256"])
        or not re.fullmatch(r"[a-f0-9]{64}", metadata["accepted_input_sha256"])
        or not metadata["design_revision"]
        or set(metadata["files_sha256"]) != names - {MANIFEST}
    ):
        raise ValueError("Invalid handoff manifest")
    for name, fingerprint in metadata["files_sha256"].items():
        with archive.open(name) as member:
            if hashlib.file_digest(member, "sha256").hexdigest() != fingerprint:
                raise ValueError(f"Handoff input changed: {name}")
    return metadata


def normalized_identifier(value):
    if not value or re.search(r"[\s\[\]()]", value):
        raise ValueError(f"Invalid netlist pin or reference: {value!r}")
    return value.upper()


def add_component(components, reference):
    reference = normalized_identifier(reference)
    if reference in components:
        raise ValueError(f"Duplicate component reference: {reference}")
    components.add(reference)


def normalize_nets(components, raw_nets):
    connected = {}
    seen_names, seen_pins = set(), set()
    omitted_single_pin_nets = 0
    for name, pins in raw_nets:
        if not name or name in seen_names:
            raise ValueError(f"Missing or duplicate net name: {name!r}")
        seen_names.add(name)
        for reference, pin in pins:
            if reference not in components:
                raise ValueError(f"Unknown component on {name}: {reference}")
            if (reference, pin) in seen_pins:
                raise ValueError(f"Duplicate pin assignment: {reference}-{pin}")
            seen_pins.add((reference, pin))
        if len(pins) == 1:
            omitted_single_pin_nets += 1
        elif len(pins) > 1:
            connected[tuple(sorted(pins))] = name
        else:
            raise ValueError(f"Empty net: {name}")
    if not components or not connected:
        raise ValueError("Netlist must contain components and connected pin groups")
    return components, connected, omitted_single_pin_nets


def parse_kicad_xml(payload):
    if len(payload) > MAX_NETLIST:
        raise ValueError("Unsupported KiCad XML document")
    contents = payload.decode("utf-8-sig")
    if re.search(r"<!\s*(DOCTYPE|ENTITY)", contents, re.IGNORECASE):
        raise ValueError("Unsupported KiCad XML document")
    root = ET.fromstring(contents)
    if root.tag != "export":
        raise ValueError("Expected a KiCad schematic XML netlist")
    components = set()
    for component in root.findall("./components/comp"):
        reference = component.get("ref", "")
        if not reference.startswith("#"):
            add_component(components, reference)
    raw_nets = [
        (
            net.get("name", ""),
            [
                (
                    normalized_identifier(node.get("ref")),
                    normalized_identifier(node.get("pin")),
                )
                for node in net.findall("node")
                if not node.get("ref", "").startswith("#")
            ],
        )
        for net in root.findall("./nets/net")
    ]
    return normalize_nets(components, raw_nets)


def protel_blocks(contents):
    closing = None
    for index, value in enumerate(contents.splitlines(), start=1):
        line = value.strip()
        if closing is None:
            if not line:
                continue
            if line not in {"[", "("}:
                raise ValueError(f"Expected a Protel Version 1 block at line {index}")
            closing = "]" if line == "[" else ")"
            body = []
        elif line == closing:
            if not body or not body[0]:
                raise ValueError(f"Protel block lacks a name at line {index}")
            yield closing, body
            closing = None
        elif line in {"[", "]", "(", ")"}:
            raise ValueError(f"Invalid Protel block delimiter at line {index}")
        else:
            body.append(line)
    if closing is not None:
        raise ValueError("Unterminated Protel netlist block")


def protel_pin(token, components):
    candidates = []
    for index, char in enumerate(token):
        if char == "-" and token[:index].upper() in components:
            candidates.append((token[:index], token[index + 1 :]))
    if len(candidates) != 1:
        raise ValueError(f"Invalid or ambiguous Protel pin: {token}")
    reference, pin = candidates[0]
    return normalized_identifier(reference), normalized_identifier(pin)


def parse_protel(payload):
    if len(payload) > MAX_NETLIST:
        raise ValueError("Protel netlist exceeds the allowed size")
    if payload.startswith((b"\xff\xfe", b"\xfe\xff")):
        contents = payload.decode("utf-16")
    else:
        try:
            contents = payload.decode("utf-8-sig")
        except UnicodeDecodeError:
            contents = payload.decode("cp1252")
    components, blocks = set(), []
    for closing, body in protel_blocks(contents):
        if closing == "]":
            add_component(components, body[0])
        else:
            blocks.append(body)
    raw_nets = [
        (body[0], [protel_pin(pin, components) for pin in body[1:] if pin])
        for body in blocks
    ]
    return normalize_nets(components, raw_nets)


def write_handoff(output, metadata, source):
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as temp:
        candidate = Path(temp) / "handoff.zip"
        with (
            zipfile.ZipFile(source) as origin,
            zipfile.ZipFile(
                candidate, "w", compression=zipfile.ZIP_DEFLATED
            ) as archive,
        ):
            names = {name for name in origin.namelist() if is_handoff_file(name)}
            if not EXPECTED_SEED <= names:
                raise ValueError("Verified source lacks the required Altium seed files")
            if sum(origin.getinfo(name).file_size for name in names) > MAX_HANDOFF:
                raise ValueError("Source payload exceeds the allowed handoff size")
            expected = {
                item["path"]: item["sha256"]
                for item in json.loads(origin.read("release-manifest.json"))["files"]
            }
            files = {}
            for name in sorted(names - {"README.md"}):
                payload = origin.read(name)
                files[name] = digest(payload)
                if files[name] != expected[name]:
                    raise ValueError(f"Source changed while preparing handoff: {name}")
                if name == NETLIST:
                    parse_kicad_xml(payload)
                archive.writestr(zipfile.ZipInfo(name), payload, zipfile.ZIP_DEFLATED)
            files["README.md"] = digest(README.encode())
            archive.writestr(zipfile.ZipInfo("README.md"), README, zipfile.ZIP_DEFLATED)
            archive.writestr(
                zipfile.ZipInfo(MANIFEST),
                json_bytes({**metadata, "files_sha256": files}),
                zipfile.ZIP_DEFLATED,
            )
        if sha256(source) != metadata["source_review_zip_sha256"]:
            raise ValueError("Source review ZIP changed while preparing handoff")
        with zipfile.ZipFile(candidate) as archive:
            verify_handoff_members(archive)
        # Publish only a complete archive and preserve an existing user file.
        os.link(candidate, output)


def prepare_handoff(source, expected_sha256, output):
    from board_engineering.review import validate_review_zip

    review = validate_review_zip(source, expected_zip_sha256=expected_sha256)
    metadata = {
        "schema_version": 1,
        "status": "prepared",
        "design_revision": review["design_revision"],
        "accepted_input_sha256": review["input_hash"],
        "source_review_zip_sha256": review["zip_sha256"],
        "altium_import": "pending_windows_verification",
        "live_mcp": "pending_windows_verification",
        "engineering_approved": False,
        "physical_testing": "pending",
    }
    write_handoff(output, metadata, source)
    return {**metadata, "handoff": str(output), "handoff_sha256": sha256(output)}


def compare_connectivity(expected, observed):
    expected_components, expected_nets, expected_singletons = expected
    observed_components, observed_nets, observed_singletons = observed
    missing_groups = expected_nets.keys() - observed_nets.keys()
    extra_groups = observed_nets.keys() - expected_nets.keys()
    missing_components = expected_components - observed_components
    extra_components = observed_components - expected_components
    return {
        "status": "passed"
        if not any((missing_groups, extra_groups, missing_components, extra_components))
        else "different",
        "expected_component_count": len(expected_components),
        "observed_component_count": len(observed_components),
        "expected_connected_net_count": len(expected_nets),
        "observed_connected_net_count": len(observed_nets),
        "omitted_single_pin_nets": {
            "kicad": expected_singletons,
            "protel": observed_singletons,
        },
        "missing_components": sorted(missing_components),
        "unexpected_components": sorted(extra_components),
        "missing_net_groups": [
            {"name": expected_nets[group], "pins": group}
            for group in sorted(missing_groups)
        ],
        "unexpected_net_groups": [
            {"name": observed_nets[group], "pins": group}
            for group in sorted(extra_groups)
        ],
        "renamed_net_groups": [
            {
                "kicad": expected_nets[group],
                "protel": observed_nets[group],
                "pins": group,
            }
            for group in sorted(expected_nets.keys() & observed_nets.keys())
            if expected_nets[group] != observed_nets[group]
        ],
    }


def compare_handoff(handoff, altium_netlist, expected_sha256=None):
    with handoff.open("rb") as data:
        if expected_sha256:
            if (
                hashlib.file_digest(data, "sha256").hexdigest()
                != expected_sha256.lower()
            ):
                raise ValueError("Handoff ZIP differs from its recorded artifact hash")
            data.seek(0)
        with zipfile.ZipFile(data) as archive:
            metadata = verify_handoff_members(archive)
            with archive.open(NETLIST) as member:
                expected = parse_kicad_xml(member.read(MAX_NETLIST + 1))
    with altium_netlist.open("rb") as source:
        payload = source.read(MAX_NETLIST + 1)
    return {
        **compare_connectivity(expected, parse_protel(payload)),
        "design_revision": metadata["design_revision"],
        "accepted_input_sha256": metadata["accepted_input_sha256"],
        "source_review_zip_sha256": metadata["source_review_zip_sha256"],
        "observed_netlist_sha256": digest(payload),
        "observed_source": "supplied Protel Version 1 text",
        "altium_import": "pending_windows_verification",
        "live_mcp": "pending_windows_verification",
        "engineering_approved": False,
        "physical_testing": "pending",
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    prepare = commands.add_parser("prepare")
    prepare.add_argument("--review", type=Path, required=True)
    prepare.add_argument(
        "--zip-sha256", required=True, help="Recorded source review ZIP SHA-256"
    )
    prepare.add_argument("--output", type=Path, required=True)
    compare = commands.add_parser("compare")
    compare.add_argument("--handoff", type=Path, required=True)
    compare.add_argument("--altium-netlist", type=Path, required=True)
    compare.add_argument("--handoff-sha256", help="Recorded handoff ZIP SHA-256")
    args = parser.parse_args()
    try:
        if args.command == "prepare":
            result = prepare_handoff(args.review, args.zip_sha256.lower(), args.output)
        else:
            result = compare_handoff(
                args.handoff, args.altium_netlist, args.handoff_sha256
            )
    except (
        OSError,
        ValueError,
        KeyError,
        TypeError,
        ET.ParseError,
        zipfile.BadZipFile,
    ) as error:
        parser.exit(2, f"{parser.prog}: {error}\n")
    sys.stdout.buffer.write(json_bytes(result))
    if result["status"] == "different":
        raise SystemExit(1)


if __name__ == "__main__":
    main()
