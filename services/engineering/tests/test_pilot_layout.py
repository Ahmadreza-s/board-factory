"""Regression criteria independent of the placement author's centre offsets."""

import itertools
import json
import math
import sys

import pytest
from board_engineering.config import ROOT
from board_engineering.intake import EXAMPLE_PROMPT, assess
from board_engineering.models import PromptAnswers, PromptRequest
from board_engineering.pilot_layout import (
    measure_layout,
    rectangle_gap,
    schematic_composition,
    top_route_length,
)
from board_engineering.pilot_runner import check_native, generate, native

sys.path.insert(0, str(ROOT / "scripts/engineering"))
from common import discover, require
from pilot_schematic import schematic
from pilot_sexpr import child, children, loads


def pilot(**answers):
    result = assess(
        PromptRequest(prompt=EXAMPLE_PROMPT, answers=PromptAnswers(**answers))
    )
    assert result.status == "ready"
    return result.design


def geometry_from_controlled_footprints(design):
    """Read actual courtyard/pad offsets, including asymmetric THT rotation."""
    result = {}
    placements = {p.reference: p for p in design.geometry.placements}
    for part in design.parts:
        if part.reference.startswith("H"):
            continue
        placement = placements[part.reference]
        angle = math.radians(placement.rotation_deg)

        def world(point, placement=placement, angle=angle):
            x, y = float(point[1]), float(point[2])
            return (
                placement.x_mm + x * math.cos(angle) - y * math.sin(angle),
                placement.y_mm - x * math.sin(angle) - y * math.cos(angle),
            )

        obj = loads(
            (
                ROOT
                / "engineering/library/v1/BoardFactory.pretty"
                / (part.footprint.split(":")[1] + ".kicad_mod")
            ).read_text()
        )
        points = [
            world(child(item, tag))
            for item in obj
            if isinstance(item, list)
            and child(item, "layer", [None, None])[1] == "F.CrtYd"
            for tag in ("start", "end")
        ]
        result[part.reference] = {
            "bounds": [
                min(p[0] for p in points),
                min(p[1] for p in points),
                max(p[0] for p in points),
                max(p[1] for p in points),
            ],
            "pads": {pad[1]: world(child(pad, "at")) for pad in children(obj, "pad")},
        }
    return result


def test_compact_defaults_keep_exact_electronics_and_honor_legacy_dimensions():
    compact = pilot()
    legacy = pilot(width_mm=80.0, height_mm=55.0)
    assert (compact.geometry.width_mm, compact.geometry.height_mm) == (60, 40)
    assert compact.parts == legacy.parts
    assert compact.nets == legacy.nets
    assert compact.firmware == legacy.firmware
    assert compact.geometry.width_mm * compact.geometry.height_mm == 2400
    assert legacy.geometry.width_mm * legacy.geometry.height_mm == 4400
    no_dimensions = EXAMPLE_PROMPT.replace(" Board size 60 x 40 mm.", "")
    implicit = assess(PromptRequest(prompt=no_dimensions))
    assert implicit.status == "ready"
    assert (implicit.spec.width_mm, implicit.spec.height_mm) == (60, 40)
    assert any("width_mm=60" in decision for decision in implicit.decisions)
    assert not any(f.field == "width_mm" for f in implicit.facts)
    explicit = assess(
        PromptRequest(prompt=EXAMPLE_PROMPT.replace("60 x 40", "90 x 65"))
    )
    assert explicit.status == "ready"
    assert (explicit.spec.width_mm, explicit.spec.height_mm) == (90, 65)
    too_small = assess(
        PromptRequest(prompt=EXAMPLE_PROMPT.replace("60 x 40", "50 x 35"))
    )
    assert too_small.status == "unsupported" and too_small.design is None


@pytest.mark.parametrize(
    "width,height",
    [(60, 40), (65, 45), (60, 75), (100, 40), (80, 55), (85, 60), (90, 65), (100, 75)],
)
@pytest.mark.parametrize(
    "channels,pins",
    [
        (1, {}),
        (1, {"adc0": "PA1", "control": "PB1"}),
        (2, {"adc0": "PA1", "adc1": "PA0", "control": "PB1"}),
    ],
)
def test_all_supported_sizes_and_pin_swaps_keep_real_pad_locality(
    width, height, channels, pins
):
    design = pilot(
        width_mm=float(width),
        height_mm=float(height),
        adc_channels=channels,
        pin_assignments=pins,
    )
    actual = geometry_from_controlled_footprints(design)
    for first, second in itertools.combinations(actual.values(), 2):
        assert rectangle_gap(first["bounds"], second["bounds"]) >= 0.25 - 1e-6
    for component in actual.values():
        x0, y0, x1, y1 = component["bounds"]
        assert min(x0, y0, width - x1, height - y1) >= 1
        for hole in design.geometry.mounting_holes:
            dx = max(x0 - hole.x_mm, hole.x_mm - x1, 0)
            dy = max(y0 - hole.y_mm, hole.y_mm - y1, 0)
            assert math.hypot(dx, dy) >= 3

    def distance(ref, number, target, pin):
        return math.dist(actual[ref]["pads"][number], actual[target]["pads"][pin])

    for cap, pad in (("C3", "1"), ("C4", "17"), ("C5", "5")):
        assert distance(cap, "1", "U1", pad) <= 2.6
    assert distance("C6", "1", "U1", "5") <= 3.0
    assert distance("C1", "1", "U2", "3") <= 2.6
    assert distance("C2", "1", "U2", "2") <= 2.6
    assert distance("C7", "1", "U1", "4") <= 9
    assert distance("R1", "2", "U1", "4") <= 9
    for signal in design.firmware.signals:
        if signal.role.startswith("adc"):
            capacitor = "C" + str(8 + int(signal.role[-1]))
            assert distance(capacitor, "1", "U1", signal.terminal.pin) <= 4.5
    # All interfaces remain edge-accessible; the pin-1 origin is not a centred
    # bounding box for the asymmetric 1xn header footprints.
    for placement in design.geometry.placements:
        if placement.reference.startswith("J"):
            assert (
                min(
                    placement.x_mm,
                    placement.y_mm,
                    width - placement.x_mm,
                    height - placement.y_mm,
                )
                <= 4.5
            )


def test_top_route_proof_requires_actual_continuous_front_copper():
    def segment(start, end, layer="F.Cu", net="3V3"):
        return {"start_mm": start, "end_mm": end, "layer": layer, "net": net}

    traces = [segment([0, 0], [4, 0]), segment([2, 0], [2, 1])]
    assert top_route_length(traces, "3V3", [0, 0], [2, 1]) == 3
    assert (
        top_route_length(
            [segment([0, 0], [1, 0]), segment([1, 0], [2, 0], "B.Cu")],
            "3V3",
            [0, 0],
            [2, 0],
        )
        is None
    )
    assert (
        top_route_length(
            [segment([0, 0], [1, 0]), segment([1.01, 0], [2, 0])], "3V3", [0, 0], [2, 0]
        )
        is None
    )
    assert (
        top_route_length([segment([0, 0], [1, 0], net="GND")], "3V3", [0, 0], [1, 0])
        is None
    )


def test_schematic_is_a_wired_functional_drawing_with_visible_electrical_grid(tmp_path):
    design = pilot(adc_channels=2)
    schematic(design.model_dump(mode="json"), ROOT / "engineering/library/v1", tmp_path)
    path = tmp_path / "sensor-control.kicad_sch"
    source = loads(path.read_text())
    composition = schematic_composition(path)
    assert composition["paper"] == "A4"
    assert len(composition["functional_sections"]) == 9
    assert composition["physical_symbol_count"] == len(design.parts)
    title = child(source, "title_block")
    assert len(child(title, "rev")[1]) <= 11
    assert any(design.revision in str(item) for item in children(title, "comment"))
    assert composition["junction_count"] >= 10
    assert all(
        float(child(child(wire, "stroke"), "width")[1]) >= 0.1524
        for wire in children(source, "wire")
    )
    for wire in children(source, "wire"):
        for point in children(child(wire, "pts"), "xy"):
            assert all(
                abs(float(v) / 1.27 - round(float(v) / 1.27)) < 1e-5 for v in point[1:3]
            )
    # Series paths are actual wires between components, not just detached labels.
    wires = [
        [
            tuple(float(v) for v in point[1:3])
            for point in children(child(wire, "pts"), "xy")
        ]
        for wire in children(source, "wire")
    ]
    assert sum(math.dist(*wire) >= 10 for wire in wires) >= 12
    groups = composition["functional_groups"]
    assert groups["power"]["U2"][0] < groups["mcu"]["U1"][0] < groups["analog"]["R8"][0]


@pytest.mark.skipif(
    not discover("kicad-python") or not discover("kicad-cli"),
    reason="Pinned native KiCad is optional on test-only hosts",
)
@pytest.mark.parametrize(
    "channels,pins", [(1, {}), (2, {"adc0": "PA1", "adc1": "PA0", "control": "PB1"})]
)
def test_real_native_authoring_preserves_nets_and_quality_checks_detect_bad_pads(
    tmp_path, channels, pins
):
    design = pilot(adc_channels=channels, pin_assignments=pins)
    (tmp_path / "design.json").write_text(design.model_dump_json())
    generate(tmp_path, design)
    erc, drc = check_native(tmp_path, tmp_path / "electronics", "authoring")
    assert erc["errors"] == erc["warnings"] == drc["parity_issues"] == 0
    report = json.loads((tmp_path / "verification/authoring/drc.json").read_text())
    assert not [
        finding for finding in report["violations"] if finding["severity"] == "error"
    ]
    readback = tmp_path / "verification/native-layout.json"
    pcb = tmp_path / "electronics/sensor-control.kicad_pcb"
    sch = tmp_path / "electronics/sensor-control.kicad_sch"
    native(
        [
            require("kicad-python"),
            ROOT / "scripts/engineering/pilot_native.py",
            "inspect",
            pcb,
            readback,
        ],
        out=tmp_path,
        name="inspect-layout",
    )
    measured = json.loads(readback.read_text())
    original = measure_layout(design, measured, pcb, sch)
    # This is honestly still an unrouted board; a manufacturing ground plane is
    # added only after routing. All authored geometry/critical supply routes pass.
    assert original["failures"] == ["Native backside GND plane is missing"]
    cap = next(f for f in measured["footprints"] if f["reference"] == "C6")
    next(p for p in cap["pads"] if p["number"] == "1")["position_mm"][0] -= 5
    tampered = measure_layout(design, measured, pcb, sch)
    assert "Pad locality exceeds its limit: decoupling:C6" in tampered["failures"]
    assert (
        "Critical supply lacks its short top-copper route: decoupling:C6"
        in tampered["failures"]
    )
