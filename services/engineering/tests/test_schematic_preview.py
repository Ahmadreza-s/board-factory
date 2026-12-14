"""Inspection navigation must follow actual native schematic geometry and bytes."""

import hashlib
import json
import sys

import pytest
from board_engineering.config import ROOT
from board_engineering.intake import EXAMPLE_PROMPT, assess
from board_engineering.models import PromptAnswers, PromptRequest

sys.path.insert(0, str(ROOT / "scripts/engineering"))
from pilot_schematic import schematic, write_layout_index
from pilot_sexpr import child, children, loads


def source(tmp_path, channels):
    result = assess(
        PromptRequest(
            prompt=EXAMPLE_PROMPT,
            answers=PromptAnswers(adc_channels=channels, width_mm=80, height_mm=55),
        )
    )
    assert result.status == "ready"
    model = result.design.model_dump(mode="json")
    schematic(model, ROOT / "engineering/library/v1", tmp_path)
    svg = tmp_path / "sensor-control.svg"
    svg.write_text('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 297 210"/>')
    return model, tmp_path / "sensor-control.kicad_sch", svg


@pytest.mark.parametrize("channels", [1, 2])
def test_a4_region_navigation_binds_delivered_geometry_and_part_inventory(
    tmp_path, channels
):
    model, sch, svg = source(tmp_path, channels)
    before = sch.read_bytes(), svg.read_bytes()
    index = write_layout_index(model, sch, svg, tmp_path / "layout.json")
    assert (sch.read_bytes(), svg.read_bytes()) == before
    assert index["schematic_sha256"] == hashlib.sha256(before[0]).hexdigest()
    assert index["preview_sha256"] == hashlib.sha256(before[1]).hexdigest()
    assert index["design_revision"] == model["revision"]
    assert index["paper"] == "A4"
    assert len(index["regions"]) == 12
    assert index["default_region_id"] == "power"
    actual = loads(sch.read_text())
    native_references = {
        next(p[2] for p in children(s, "property") if p[1] == "Reference")
        for s in children(actual, "symbol")
    }
    region_refs = {ref for r in index["regions"] for ref in r["references"]}
    assert region_refs == {part["reference"] for part in model["parts"]}
    assert region_refs <= native_references
    for region in index["regions"]:
        x, y, width, height = region["bounds"]
        assert 0 <= x < x + width <= 297
        assert 0 <= y < y + height <= 210
    details = [r for r in index["regions"] if r["id"].startswith("controller-")]
    assert len(details) == 2
    assert all(r["references"] == ["U1"] and r["bounds"][3] <= 43.18 for r in details)
    assert json.loads((tmp_path / "layout.json").read_text()) == index


def test_native_a4_annotation_size_and_reserved_drawing_sheet_area(tmp_path):
    _, sch, _ = source(tmp_path, 2)
    native = loads(sch.read_text())
    for node in children(native, "global_label") + children(native, "text"):
        assert (
            min(
                float(v)
                for v in child(child(child(node, "effects"), "font"), "size")[1:]
            )
            >= 1.27
        )
    for symbol in children(native, "symbol"):
        for prop in children(symbol, "property"):
            assert (
                min(
                    float(v)
                    for v in child(child(child(prop, "effects"), "font"), "size")[1:]
                )
                >= 1.27
            )
    for rectangle in children(native, "rectangle"):
        start, end = child(rectangle, "start"), child(rectangle, "end")
        assert 12 < float(start[1]) < float(end[1]) < 285
        assert 12 < float(start[2]) < float(end[2]) < 200
        # A4's native title block occupies the lower-right108x32mm.
        assert float(end[2]) <= 166 or float(end[1]) < 177


def test_region_index_rejects_wrong_source_revision_and_empty_svg(tmp_path):
    model, sch, svg = source(tmp_path, 1)
    with pytest.raises(ValueError, match="Missing native functional frame"):
        write_layout_index(
            {**model, "revision": "wrong-revision"}, sch, svg, tmp_path / "wrong.json"
        )
    svg.write_text('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 0 0"/>')
    with pytest.raises(ValueError, match="Empty native SVG"):
        write_layout_index(model, sch, svg, tmp_path / "wrong.json")
