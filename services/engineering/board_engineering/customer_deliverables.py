"""Serve narrowly scoped customer downloads from the exact approved pilot release."""

import hashlib
import io
import json
import math
import re
from contextlib import contextmanager
from dataclasses import dataclass
from zipfile import ZIP_DEFLATED, BadZipFile, ZipFile, ZipInfo

from .review import validate_review_zip
from .store import Conflict

MAX_PACKAGE_BYTES = 32 * 1024 * 1024
MAX_ROLE_BYTES = 64 * 1024 * 1024


@dataclass(frozen=True)
class Role:
    label: str
    detail: str
    required: frozenset[str]
    optional: frozenset[str] = frozenset()
    patterns: tuple[str, ...] = ()
    native_pending: bool = False


KICAD = frozenset(
    {
        "electronics/sensor-control.kicad_pcb",
        "electronics/sensor-control.kicad_pro",
        "electronics/sensor-control.kicad_sch",
        "electronics/fp-lib-table",
        "electronics/sym-lib-table",
    }
)
KICAD_LIBRARY = (
    r"electronics/lib/BoardFactory\.kicad_sym",
    r"electronics/lib/BoardFactory\.pretty/[\w.-]+\.kicad_mod",
    r"electronics/lib/(?:LICENSE-KiCad\.md|assets\.json|parts\.json|provenance\.json)",
)
ROLES = {
    "design": Role(
        "Design · KiCad",
        "Editable KiCad project, schematic, routed board, libraries and CAM files.",
        KICAD | {"manufacturing/positions.csv"},
        frozenset({"manufacturing/cam-readback.json"}),
        (
            *KICAD_LIBRARY,
            r"manufacturing/(?:gerbers|drill)/sensor-control[-\w.]+",
        ),
    ),
    "simulate": Role(
        "Simulate · MATLAB / Simulink",
        "Native ngspice deck, traces and checks. MATLAB/Simulink execution is pending.",
        frozenset({"simulation/verification.json", "simulation/adc0-nominal.cir"}),
        patterns=(r"simulation/[\w.-]+\.(?:cir|tsv)",),
        native_pending=True,
    ),
    "schematic": Role(
        "Schematic · Altium",
        "KiCad import handoff and reference schematic netlist for the Altium Import Wizard. A native Altium schematic and validation are pending.",
        KICAD | {"verification/schematic.net"},
        frozenset({"verification/native-summary.json"}),
        KICAD_LIBRARY,
        native_pending=True,
    ),
    "boq-bom": Role(
        "BOQ / BOM · FreeCAD",
        "Native FreeCAD enclosure, STEP/STL exports, modeled assembly quantities, electronics BOM and placements.",
        frozenset(
            {
                "mechanical/enclosure.FCStd",
                "mechanical/assembly.step",
                "mechanical/tray.step",
                "mechanical/tray.stl",
                "mechanical/lid.step",
                "mechanical/lid.stl",
                "mechanical/source-contract.json",
                "mechanical/verification.json",
                "manufacturing/bom.csv",
                "manufacturing/positions.csv",
                "ASSEMBLY.md",
            }
        ),
        frozenset(
            {
                "mechanical/parametric-source.FCStd",
                "mechanical/component-envelopes.step",
                "mechanical/board.step",
            }
        ),
    ),
    "test-debug": Role(
        "Test & Debug",
        "KiCad, native CAM and software verification reports, plus the bench plan for pending physical tests.",
        frozenset(
            {
                "verification/native-summary.json",
                "requirement-coverage.json",
                "firmware/verification.json",
                "manufacturing/cam-readback.json",
                "mechanical/verification.json",
            }
        ),
        frozenset(
            {
                "verification/readback.json",
                "verification/drill-readback.json",
                "simulation/verification.json",
                "firmware/host-tests/results.json",
                "firmware/register-simulation/results.json",
                "firmware/reproducibility.json",
                "firmware/memory.json",
                "bench/BRINGUP.md",
                "bench/test-points.json",
            }
        ),
    ),
}


def _run_gate(run):
    if run["skill_id"] != "stm32-sensor-control":
        return (
            "unavailable",
            "These customer deliverables are supported for STM32 sensor/control runs.",
        )
    if run["status"] in {"queued", "running", "cancelling"}:
        return (
            "pending_run",
            "Complete the engineering run before reviewing its delivery.",
        )
    if run["status"] != "succeeded":
        return "unavailable", "This run did not produce a successful pilot package."
    if run["review"] is None:
        return "unavailable", "Create a reviewed run for this historical design."
    if run["review"]["export"] is None:
        return (
            "awaiting_approval",
            "Approve export of the current review package first.",
        )
    return None


@contextmanager
def _approved_release(store, run):
    approval = run["review"]["export"]
    path, item = store.artifact(run["id"], approval["artifact_id"])
    result = run["result"]
    if (
        result is None
        or item["path"].split("/outputs/", 1)[-1] != "review.zip"
        or item["attempt_id"] != result["attempt_id"]
        or approval["input_hash"] != run["input_hash"]
        or approval["sha256"] != item["sha256"]
        or item["bytes"] > MAX_PACKAGE_BYTES
    ):
        raise Conflict(
            "The current approved package is unavailable for customer export"
        )
    try:
        review = validate_review_zip(
            path,
            expected_revision=run["design_revision"],
            expected_input_hash=run["input_hash"],
            expected_zip_sha256=approval["sha256"],
        )
        # Bind the in-memory bytes used to derive each download to the same approved
        # digest even if the underlying file changes after the first integrity check.
        with path.open("rb") as source:
            payload = source.read(MAX_PACKAGE_BYTES + 1)
        if (
            len(payload) != item["bytes"]
            or hashlib.sha256(payload).hexdigest() != approval["sha256"]
            or review["zip_sha256"] != approval["sha256"]
        ):
            raise ValueError("Approved release bytes changed")
        with ZipFile(io.BytesIO(payload)) as archive:
            manifest = json.loads(archive.read("release-manifest.json"))
            if (manifest["run_id"], manifest["attempt_id"]) != (
                run["id"],
                result["attempt_id"],
            ):
                raise ValueError(
                    "Approved release belongs to a different run or attempt"
                )
            yield archive, review
    except Conflict:
        raise
    except (
        OSError,
        KeyError,
        TypeError,
        ValueError,
        RuntimeError,
        BadZipFile,
    ) as error:
        raise Conflict(
            "The approved package failed integrity verification for customer delivery"
        ) from error


def _files_for(archive, spec):
    names = set(archive.namelist())
    if not spec.required <= names:
        return None
    selected = spec.required | (spec.optional & names)
    selected |= {
        path
        for path in names
        if any(re.fullmatch(pattern, path) for pattern in spec.patterns)
    }
    if sum(archive.getinfo(path).file_size for path in selected) > MAX_ROLE_BYTES:
        return None
    return sorted(selected)


def _spice_value(value):
    literal = re.fullmatch(r"(\d+(?:\.\d*)?|\.\d+)([a-z]+|e[+-]?\d+)?", value.lower())
    if not literal:
        raise ValueError("Expected a nonnegative nominal SPICE value")
    number, suffix = literal.groups()
    scales = {
        "t": 1e12,
        "g": 1e9,
        "meg": 1e6,
        "k": 1e3,
        "m": 1e-3,
        "u": 1e-6,
        "n": 1e-9,
        "p": 1e-12,
        "f": 1e-15,
    }
    if suffix and suffix in scales:
        result = float(number) * scales[suffix]
    else:
        result = float(number + (suffix or ""))
    if not math.isfinite(result):
        raise ValueError("Non-finite nominal SPICE value")
    return result


RC_DEVICES = {
    ("RSOURCE", "source", "sensor"),
    ("RFILTER", "sensor", "adc"),
    ("CFILTER", "adc", "0"),
    ("RLOAD", "adc", "0"),
    ("CLOAD", "adc", "0"),
}


def _nominal_rc(payload):
    lines = []
    for line in payload.decode("utf-8").splitlines()[1:]:
        line = line.strip()
        if line == ".control":
            break
        if line and not line.startswith("*"):
            lines.append(line.split())
    if (
        len(lines) != 6
        or len(lines[0]) != 7
        or (
            lines[0][:4] != ["VINPUT", "source", "0", "DC"]
            or lines[0][5:] != ["AC", "1"]
            or any(len(line) != 4 for line in lines[1:])
            or {tuple(line[:3]) for line in lines[1:]} != RC_DEVICES
        )
    ):
        raise ValueError("Nominal SPICE deck does not match the supported RC topology")
    maximum = _spice_value(lines[0][4])
    values = {line[0]: _spice_value(line[3]) for line in lines[1:]}
    resistance = values["RSOURCE"] + values["RFILTER"]
    load = values["RLOAD"]
    capacitance = values["CFILTER"] + values["CLOAD"]
    if not (0 < maximum <= 3 and resistance > 0 and capacitance > 0 and load > 0):
        raise ValueError("Nominal SPICE deck has invalid circuit values")
    gain = load / (resistance + load)
    return {
        "step_v": maximum,
        "source_ohm": values["RSOURCE"],
        "filter_ohm": values["RFILTER"],
        "load_ohm": load,
        "filter_f": values["CFILTER"],
        "load_f": values["CLOAD"],
        "dc_gain": gain,
        "time_constant_s": resistance * gain * capacitance,
    }


def _matlab_inputs(archive):
    try:
        evidence = json.loads(archive.read("simulation/verification.json"))
        if evidence["status"] != "passed" or len(evidence["cutoff_hz"]) not in (1, 2):
            return None
        channels = []
        for index, cutoff in enumerate(evidence["cutoff_hz"]):
            path = f"simulation/adc{index}-nominal.cir"
            model = _nominal_rc(archive.read(path))
            if not isinstance(cutoff, (float, int)) or not math.isfinite(cutoff):
                return None
            if not math.isclose(
                cutoff, 1 / (2 * math.pi * model["time_constant_s"]), rel_tol=0.005
            ):
                return None
            channels.append(
                {
                    "channel": index,
                    "source_deck": path,
                    "ngspice_cutoff_hz": cutoff,
                    **model,
                }
            )
        return channels
    except (KeyError, TypeError, ValueError, ZeroDivisionError, OverflowError):
        return None


MATLAB_BUILDER = """function build_stm32_analog_model
% Rebuild the reviewed, loaded STM32 nominal RC input in Simulink.
% Native Simulink execution and physical testing remain pending.
folder = fileparts(mfilename('fullpath'));
data = jsondecode(fileread(fullfile(folder, 'nominal-channels.json')));
channels = data.channels;
model = 'board_factory_stm32_analog';
destination = fullfile(folder, [model '.slx']);
if bdIsLoaded(model) || exist(destination, 'file')
    error('Close the loaded model or choose a folder without an existing model.');
end
load_system('simulink');
new_system(model);
cleanup = onCleanup(@() close_system(model, 0)); %#ok<NASGU>
for k = 1:numel(channels)
    channel = channels(k);
    suffix = sprintf('_ADC%d', channel.channel);
    source = ['Input' suffix];
    plant = ['RC' suffix];
    sink = ['Output' suffix];
    y = 65 + 90 * (k - 1);
    add_block('simulink/Sources/Step', [model '/' source], 'Time', '0', ...
        'Before', '0', 'After', num2str(channel.step_v, 17), 'SampleTime', '0', ...
        'Position', [40 y 75 y+35]);
    add_block('simulink/Continuous/Transfer Fcn', [model '/' plant], ...
        'Numerator', num2str(channel.dc_gain, 17), ...
        'Denominator', mat2str([channel.time_constant_s 1], 17), ...
        'Position', [125 y 220 y+35]);
    add_block('simulink/Sinks/To Workspace', [model '/' sink], ...
        'SaveFormat', 'Timeseries', 'VariableName', ['trace' suffix], ...
        'Position', [275 y 360 y+35]);
    add_line(model, [source '/1'], [plant '/1']);
    add_line(model, [plant '/1'], [sink '/1']);
end
set_param(model, 'StopTime', num2str(8 * max([channels.time_constant_s]), 17), ...
    'MaxStep', num2str(min([channels.time_constant_s]) / 20, 17), 'Solver', 'ode45', ...
    'ReturnWorkspaceOutputs', 'on');
save_system(model, destination);
end
"""


def _availability(archive, role_id, spec):
    selected = _files_for(archive, spec)
    if selected is None:
        return (
            "unavailable",
            "This verified package lacks the required deliverables.",
            None,
            None,
        )
    nominal = _matlab_inputs(archive) if role_id == "simulate" else None
    detail = spec.detail
    if nominal:
        detail = (
            "MATLAB/Simulink model builder for this run's nominal loaded RC inputs, "
            "plus native ngspice evidence. Native MATLAB/Simulink execution is pending."
        )
    return (
        ("partial" if spec.native_pending else "available"),
        detail,
        selected,
        nominal,
    )


def _metadata(run, role_id, status, detail, selected):
    return {
        "id": role_id,
        "label": ROLES[role_id].label,
        "status": status,
        "detail": detail,
        "download_path": f"/runs/{run['id']}/deliverables/{role_id}"
        if selected
        else None,
        "filename": f"board-factory-{role_id}.zip" if selected else None,
    }


def list_deliverables(store, run_id):
    run = store.get(run_id)
    output = {
        "run_id": run_id,
        "design_revision": run["design_revision"],
        "package_sha256": None,
        "engineering_approved": False,
        "physical_testing": "pending",
    }
    if gate := _run_gate(run):
        return {
            **output,
            "roles": [_metadata(run, role, *gate, None) for role in ROLES],
        }
    with _approved_release(store, run) as (archive, review):
        roles = []
        for role_id, spec in ROLES.items():
            status, detail, selected, _ = _availability(archive, role_id, spec)
            roles.append(_metadata(run, role_id, status, detail, selected))
        return {**output, "package_sha256": review["zip_sha256"], "roles": roles}


def _add_bytes(archive, manifest, path, payload):
    archive.writestr(ZipInfo(path), payload, compress_type=ZIP_DEFLATED)
    manifest.append(
        {
            "path": path,
            "bytes": len(payload),
            "sha256": hashlib.sha256(payload).hexdigest(),
        }
    )


def get_deliverable(store, run_id, role_id):
    spec = ROLES[role_id]
    run = store.get(run_id)
    if gate := _run_gate(run):
        raise Conflict(gate[1])
    with _approved_release(store, run) as (source, review):
        status, detail, selected, nominal = _availability(source, role_id, spec)
        if selected is None:
            raise Conflict(detail)
        identity = {
            "schema_version": 1,
            "role": role_id,
            "status": status,
            "run_id": run_id,
            "design_revision": review["design_revision"],
            "input_hash": review["input_hash"],
            "approved_package_sha256": review["zip_sha256"],
            "engineering_approved": False,
            "physical_testing": "pending",
        }
        notes = []
        if role_id == "schematic":
            notes.append(
                "Keep the local libraries alongside the .kicad_pro, .kicad_sch and .kicad_pcb files. "
                "Use Altium Designer's KiCad Import Wizard with the native project and compare the "
                "imported schematic to verification/schematic.net."
            )
        if nominal:
            notes.append(
                "In MATLAB, run matlab/build_stm32_analog_model.m from its folder with Simulink "
                "installed. The builder creates a local .slx containing the loaded RC transfer "
                "functions. The step inputs describe this nominal analog model."
            )
        members = []
        buffer = io.BytesIO()
        with ZipFile(buffer, "w") as delivery:
            for path in selected:
                _add_bytes(delivery, members, path, source.read(path))
            if nominal:
                _add_bytes(
                    delivery,
                    members,
                    "matlab/build_stm32_analog_model.m",
                    MATLAB_BUILDER.encode(),
                )
                _add_bytes(
                    delivery,
                    members,
                    "matlab/nominal-channels.json",
                    (
                        json.dumps(
                            {
                                "design_revision": run["design_revision"],
                                "channels": nominal,
                            },
                            indent=2,
                        )
                        + "\n"
                    ).encode(),
                )
            if role_id == "boq-bom":
                _add_bytes(
                    delivery,
                    members,
                    "mechanical/modeled-boq.csv",
                    b"item,quantity,evidence\nTray,1,tray.step\nLid,1,lid.step\n",
                )
                notes.append(
                    "The mechanical BOQ counts the modeled tray and lid. Review fasteners and assembly requirements in ASSEMBLY.md."
                )
            readme = "\n\n".join(
                [
                    f"# {spec.label}",
                    detail,
                    f"Design revision `{run['design_revision']}`.",
                    *notes,
                    "These files derive from the approved export. Engineering approval and physical testing remain pending.",
                ],
            )
            _add_bytes(delivery, members, "DELIVERY.md", (readme + "\n").encode())
            delivery.writestr(
                ZipInfo("delivery-manifest.json"),
                (json.dumps({**identity, "files": members}, indent=2) + "\n").encode(),
                compress_type=ZIP_DEFLATED,
            )
    return buffer.getvalue(), f"board-factory-{role_id}.zip"
