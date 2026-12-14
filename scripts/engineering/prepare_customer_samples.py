"""Stage five reproducible downloads from the verified STM32 PIR sample."""

import argparse
import csv
import io
import json
import math
import re
import shutil
import stat
import tempfile
from pathlib import Path
from zipfile import ZIP_DEFLATED, BadZipFile, ZipFile, ZipInfo

from altium_handoff import digest, json_bytes, verify_handoff_members
from board_engineering.review import validate_review_zip


MAX_SOURCE = 64 * 1024 * 1024
MAX_EXPANDED = 160 * 1024 * 1024
SHA256 = re.compile(r"[0-9a-f]{64}")
SENSOR_NETLIST = "carrier/pir-interface-transient.cir"
SIMULINK_HELP = (
    "https://www.mathworks.com/help/simulink/ug/approach-modeling-programmatically.html"
)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def verify_source(archive):
    """Validate the original virtual package's separate file inventory."""
    entries = archive.infolist()
    names = {entry.filename for entry in entries}
    require(
        len(entries) == len(names) <= 500
        and sum(entry.file_size for entry in entries) <= MAX_EXPANDED,
        "Virtual evidence inventory is duplicated or too large",
    )
    for entry in entries:
        name = entry.filename
        require(
            not entry.is_dir()
            and not stat.S_ISLNK(entry.external_attr >> 16)
            and not any(char in name for char in "\\:\r\n")
            and all(part not in {"", ".", ".."} for part in name.split("/")),
            f"Invalid virtual evidence member: {name}",
        )
    check = {}
    for line in archive.read("SHA256SUMS").decode("ascii").splitlines():
        checksum, sep, name = line.partition("  ")
        require(
            sep and SHA256.fullmatch(checksum) and name not in check,
            "Malformed virtual evidence checksum manifest",
        )
        check[name] = checksum
    require(set(check) == names - {"SHA256SUMS"}, "Virtual evidence inventory mismatch")
    for name, checksum in check.items():
        require(
            digest(archive.read(name)) == checksum, f"Virtual evidence changed: {name}"
        )


def select(archive, paths):
    return {path: archive.read(path) for path in paths}


def json_file(archive, name):
    return json.loads(archive.read(name))


def require_pending(report):
    require(
        report.get("engineering_approved") is False
        and report.get("physical_testing") == "pending",
        "Customer sample cannot claim human approval or physical testing",
    )


def number(text, *, suffix=""):
    if suffix:
        require(text.endswith(suffix), "Unexpected units in the PIR pulse")
        text = text.removesuffix(suffix)
    require(
        re.fullmatch(
            r"[+\-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+\-]?[0-9]+)?", text
        ),
        "Invalid numeric value in the PIR model",
    )
    value = float(text)
    require(math.isfinite(value), "Invalid numeric range in the PIR model")
    return value


def matlab_builder(deck, evidence):
    """Generate the standalone RC builder from the native SPICE stimulus."""
    match = re.search(r"(?m)^VPIR sensor 0 PWL\(([^\r\n]*)\)$", deck.decode())
    require(match, "Expected a recorded PWL source in the low-voltage PIR deck")
    tokens = match[1].split()
    require(4 <= len(tokens) <= 200 and len(tokens) % 2 == 0, "Invalid PWL stimulus")
    points = []
    for stamp, voltage in zip(tokens[::2], tokens[1::2], strict=True):
        seconds = 0 if stamp == "0" else number(stamp, suffix="m") / 1000
        amplitude = number(voltage)
        require(
            0 <= amplitude <= 3.3 and (not points or seconds > points[-1][0]),
            "Expected strictly increasing low-voltage PWL points",
        )
        points.append((seconds, amplitude))
    resistance = evidence["series_input_resistance_ohm"]
    capacitance = evidence["effective_input_capacitance_f"]
    tau = resistance * capacitance
    require(
        0 < points[-1][0] <= 1
        and points[0] == (0, 0)
        and resistance > 0
        and capacitance > 0
        and math.isclose(tau, evidence["filter_time_constant_s"], rel_tol=1e-10),
        "Verified RC contract disagrees with the model inputs",
    )
    table = ";\n    ".join(
        f"{instant:.12g}, {amplitude:.12g}" for instant, amplitude in points
    )
    return f"""function modelPath = build_pir_input_model(outputDir)
% Build the sampled STM32 board's low-voltage PIR input RC circuit.
% The deck and traces are verified in ngspice. MATLAB/Simulink execution is pending.
if nargin == 0
    outputDir = pwd;
end
if ~isfolder(outputDir)
    mkdir(outputDir);
end
model = 'bf_pir_input_filter';
modelPath = fullfile(outputDir, [model '.slx']);
if bdIsLoaded(model) || isfile(modelPath)
    error('BoardFactory:ModelExists', 'Choose a fresh destination and close the existing model.');
end
load_system('simulink');
new_system(model);
cleanup = onCleanup(@() close_system(model, 0)); %#ok<NASGU>
workspace = get_param(model, 'ModelWorkspace');
assignin(workspace, 'pirInput', [
    {table}
]);
add_block('simulink/Sources/From Workspace', [model '/PIR input'], ...
    'VariableName', 'pirInput', 'Interpolate', 'on', 'Position', [25 65 100 95]);
add_block('simulink/Continuous/Transfer Fcn', [model '/Carrier R8-C8'], ...
    'Numerator', '[1]', 'Denominator', '[{tau:.12g} 1]', ...
    'Position', [160 60 260 100]);
add_block('simulink/Sinks/To Workspace', [model '/ADC input'], ...
    'VariableName', 'adcTrace', 'SaveFormat', 'Timeseries', ...
    'Position', [325 65 405 95]);
add_line(model, 'PIR input/1', 'Carrier R8-C8/1');
add_line(model, 'Carrier R8-C8/1', 'ADC input/1');
set_param(model, 'StopTime', '{points[-1][0]:.12g}', 'MaxStep', '1e-6', ...
    'Solver', 'ode45', 'RelTol', '1e-7', 'AbsTol', '1e-9', ...
    'ReturnWorkspaceOutputs', 'on');
save_system(model, modelPath);
end
""".encode()


def assembly_quantities(mechanical, verification):
    require(
        verification.get("assembly_step_solids") == 3,
        "Expected the three-solid FreeCAD tray/lid/board assembly",
    )
    holes = mechanical["board"]["mounting_holes"]
    rows = (
        ("Enclosure tray", 1, "modeled piece", "mechanical/tray.step"),
        ("Enclosure lid", 1, "modeled piece", "mechanical/lid.step"),
        ("Carrier PCB", 1, "modeled piece", "mechanical/board.step"),
        (
            "Carrier mounting positions",
            len(holes),
            "feature count",
            "mechanical/source-contract.json",
        ),
    )
    target = io.StringIO(newline="")
    writer = csv.writer(target, lineterminator="\n")
    writer.writerow(("item", "quantity", "scope", "source"))
    writer.writerows(rows)
    return target.getvalue().encode()


def write_package(target, revision, source_sha, intro, files):
    readme = (
        "# Board Factory STM32 PIR sample\n\n"
        f"Design revision: {revision}\n\n{intro}\n\n"
        "Prototype sample. Engineering approval and physical testing remain pending.\n\n"
        f"Source virtual evidence ZIP SHA-256: {source_sha}\n"
    )
    files = {"README.md": readme.encode(), **files}
    files["SHA256SUMS"] = "".join(
        f"{digest(data)}  {name}\n" for name, data in sorted(files.items())
    ).encode()
    with ZipFile(target, "x") as package:
        for name, data in sorted(files.items()):
            info = ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            info.external_attr = (stat.S_IFREG | 0o644) << 16
            package.writestr(info, data, compress_type=ZIP_DEFLATED)
    raw = target.read_bytes()
    return {"filename": target.name, "bytes": len(raw), "sha256": digest(raw)}


def stage(archive_path, expected_sha, output):
    require(bool(SHA256.fullmatch(expected_sha)), "Specify a lowercase SHA-256 digest")
    require(not output.exists(), "Choose a new output directory")
    require(
        archive_path.stat().st_size <= MAX_SOURCE, "The source archive is too large"
    )
    raw = archive_path.read_bytes()
    require(digest(raw) == expected_sha, "Source ZIP differs from the expected SHA-256")
    output.parent.mkdir(parents=True, exist_ok=True)
    with (
        tempfile.TemporaryDirectory(dir=output.parent) as scratch,
        ZipFile(io.BytesIO(raw)) as source,
    ):
        work = Path(scratch)
        verify_source(source)
        overview = json_file(source, "pir-virtual-evidence.json")
        board_evidence = json_file(source, "carrier/pir-board-evidence.json")
        altium = json_file(source, "altium-handoff/report.json")
        for report in (overview, board_evidence, altium):
            require_pending(report)
            require(
                report["status"] == "passed", "Sample workflow evidence did not pass"
            )
        revision = overview["carrier_revision"]
        require(
            re.fullmatch(r"p3-[a-f0-9]{20}", revision)
            and revision
            == board_evidence["design_revision"]
            == altium["design_revision"],
            "Sample evidence belongs to another design revision",
        )
        board_zip = work / "carrier.zip"
        board_zip.write_bytes(source.read("carrier/pir-board-review.zip"))
        release_sha = overview["carrier_review_sha256"]
        result = validate_review_zip(
            board_zip, expected_revision=revision, expected_zip_sha256=release_sha
        )
        handoff = source.read("altium-handoff/altium-handoff.zip")
        with ZipFile(io.BytesIO(handoff)) as archive:
            metadata = verify_handoff_members(archive)
        require(
            release_sha
            == metadata["source_review_zip_sha256"]
            == altium["source_review_zip_sha256"]
            and revision == metadata["design_revision"]
            and result["input_hash"] == metadata["accepted_input_sha256"]
            and digest(handoff) == altium["handoff_sha256"],
            "Altium handoff reports a different carrier release",
        )
        packages = compile_packages(
            source, board_zip, revision, handoff, board_evidence, expected_sha, work
        )
        manifest = {
            "schema_version": 1,
            "sample": "stm32-pir",
            "design_revision": revision,
            "source_archive_sha256": expected_sha,
            "engineering_approved": False,
            "physical_testing": "pending",
            "packages": packages,
        }
        (work / "manifest.json").write_bytes(json_bytes(manifest))
        board_zip.unlink()
        output.mkdir()
        try:
            for path in sorted(work.iterdir()):
                path.rename(output / path.name)
        except OSError:
            shutil.rmtree(output)
            raise
    return manifest


def compile_packages(
    source, board_zip, revision, handoff, evidence, source_sha, output
):
    def package(name, readme, files):
        return write_package(
            output / f"{name}.zip", revision, source_sha, readme, files
        )

    with ZipFile(board_zip) as board:
        mechanical = json_file(board, "mechanical/source-contract.json")
        mechanical_report = json_file(board, "mechanical/verification.json")
        require_pending(mechanical_report)
        require(
            mechanical_report["status"] == "passed",
            "FreeCAD sample evidence did not pass",
        )
        bom = "manufacturing/bom.csv"
        positions = "manufacturing/positions.csv"
        cad_files = select(
            board,
            (
                name
                for name in board.namelist()
                if (
                    name.startswith(
                        (
                            "electronics/",
                            "manufacturing/gerbers/",
                            "manufacturing/drill/",
                        )
                    )
                    and not name.endswith(".kicad_prl")
                )
                or name in {bom, positions, "verification/native-summary.json"}
            ),
        )
        freecad_files = select(
            board,
            (
                name
                for name in board.namelist()
                if (
                    name.startswith("mechanical/")
                    and name.endswith((".FCStd", ".step", ".stl", ".json"))
                )
                or name in {bom, positions, "manufacturing/cam-readback.json"}
            ),
        )
        freecad_files["assembly-quantities.csv"] = assembly_quantities(
            mechanical, mechanical_report
        )
        test_files = select(
            board,
            (
                "verification/native-summary.json",
                "simulation/verification.json",
                "mechanical/verification.json",
                "manufacturing/cam-readback.json",
                "requirement-coverage.json",
                "review/review-record.json",
                "firmware/host-tests/results.json",
                "firmware/register-simulation/results.json",
                "firmware/verification.json",
                "bench/BRINGUP.md",
            ),
        )
        test_files.update(
            select(
                source,
                (
                    "analog-chain/analog-chain-evidence.json",
                    "analog-chain/cortex-m0-emulation.json",
                    "firmware/pir-firmware-evidence.json",
                    "altium-handoff/report.json",
                ),
            )
        )

    rc = evidence["ngspice"]
    require(
        rc["status"] == "passed", "The native PIR interface comparison did not pass"
    )
    sim_files = select(
        source,
        (
            SENSOR_NETLIST,
            "carrier/pir-interface-transient.tsv",
            "carrier/pir-interface-ngspice.log",
            "carrier/pir-board-evidence.json",
        ),
    )
    sim_files["build_pir_input_model.m"] = matlab_builder(sim_files[SENSOR_NETLIST], rc)
    return {
        "kicad": package(
            "kicad",
            "Open `electronics/sensor-control.kicad_pro` in KiCad. Keep the project and library directories together. Gerbers, drills, BOM, and placement data refer to this low-voltage reference.",
            cad_files,
        ),
        "simulation": package(
            "simulation",
            "The SPICE deck and waveform come from the native ngspice run. In licensed MATLAB with Simulink, run `build_pir_input_model` to create the low-voltage RC model. MATLAB/Simulink execution and the generated SLX are pending verification. The builder covers the RC input response.\n\n"
            f"[MathWorks programmatic modeling]({SIMULINK_HELP})",
            sim_files,
        ),
        "altium-handoff": package(
            "altium-handoff",
            "Extract the inner `altium-import-project.zip` and follow its importer instructions. The modeled Protel netlist was checked against native KiCad connectivity. Native Altium import, SchDoc, and Altium ERC remain pending.",
            {
                "altium-import-project.zip": handoff,
                **select(
                    source,
                    ("altium-handoff/report.json", "altium-handoff/modeled-protel.net"),
                ),
            },
        ),
        "freecad-bom": package(
            "freecad-bom",
            "Open `mechanical/enclosure.FCStd` for the tray and lid assembly. STEP, STL, modeled assembly quantities, and the original electronics BOM are included. Fastener selection and mechanical fit remain qualified only after physical review.",
            freecad_files,
        ),
        "test-debug": package(
            "test-debug",
            "Read the native CAD/CAM and ngspice reports, firmware host and register results, and the virtual Cortex-M0 scenarios. The bench bring-up document lists the still-pending hardware checks.",
            test_files,
        ),
    }


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--archive", type=Path, required=True)
    cli.add_argument("--sha256", required=True)
    cli.add_argument("--output", type=Path, required=True)
    args = cli.parse_args()
    try:
        result = stage(args.archive, args.sha256, args.output)
    except (BadZipFile, KeyError, OSError, ValueError) as error:
        cli.exit(1, f"Sample staging failed: {error}\n")
    print(f"Staged {len(result['packages'])} packages for {result['design_revision']}")


if __name__ == "__main__":
    main()
