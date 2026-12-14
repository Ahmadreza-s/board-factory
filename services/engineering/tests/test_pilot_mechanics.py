import json
from types import SimpleNamespace

import pytest
from board_engineering.config import ROOT
from board_engineering.intake import EXAMPLE_PROMPT, assess
from board_engineering.models import PromptAnswers, PromptRequest
from board_engineering.pilot_mechanics import (
    cam_readback,
    mechanical_contract,
    simulate_fit_tolerances,
)


def pilot(**answers):
    result = assess(
        PromptRequest(prompt=EXAMPLE_PROMPT, answers=PromptAnswers(**answers))
    )
    assert result.status == "ready"
    return result.design


def test_enclosure_contract_uses_all_populated_courtyards_and_header_access(tmp_path):
    pcb = tmp_path / "board.kicad_pcb"
    pcb.write_text("accepted native fixture")
    design = pilot(adc_channels=2, uart_baud=115200)
    contract = mechanical_contract(design, pcb, ROOT)
    assert len(contract["components"]) == len(design.parts) - 4
    assert len([p for p in contract["components"] if p["connector"]]) == 7
    assert all(p["height_mm"] == 10.0 for p in contract["components"])
    assert len(contract["board"]["mounting_holes"]) == 4
    assert (
        not contract["engineering_approved"]
        and contract["physical_testing"] == "pending"
    )
    larger = pilot(width_mm=90.0, height_mm=65.0, adc_channels=2, uart_baud=115200)
    changed = mechanical_contract(larger, pcb, ROOT)
    assert contract["geometry_hash"] != changed["geometry_hash"]
    assert contract["contract_hash"] != changed["contract_hash"]
    pcb.write_text("edited native fixture")
    assert (
        mechanical_contract(design, pcb, ROOT)["contract_hash"]
        != contract["contract_hash"]
    )


def test_tolerance_stack_exposes_fastener_fit_risk_without_claiming_physical_evidence(
    tmp_path,
):
    pcb = tmp_path / "board.kicad_pcb"
    pcb.write_text("accepted native fixture")
    # Pin this adverse-clearance fixture to the intentionally tight legacy J6
    # location; product placement improvements must not weaken the regression.
    design = pilot()
    placements = [
        p.model_copy(update={"x_mm": 8.0, "y_mm": 13.0, "rotation_deg": 0.0})
        if p.reference == "J6"
        else p
        for p in design.geometry.placements
    ]
    design = design.model_copy(
        update={
            "geometry": design.geometry.model_copy(update={"placements": placements})
        }
    )
    contract = mechanical_contract(design, pcb, ROOT)
    board = contract["board"]
    origin_x = origin_y = 7.4
    native = {
        "board_origin_in_enclosure_mm": [origin_x, origin_y, 8.4],
        "board_dimensions_mm": [board["width_mm"], board["height_mm"], 1.6],
        "outer_dimensions_mm": [
            board["width_mm"] + 14.8,
            board["height_mm"] + 14.8,
            25.4,
        ],
        "bottom_pin_clearance_mm": 2.5,
        "connector_openings": [],
    }
    for component in contract["components"]:
        if component["connector"]:
            x0, y0, x1, y1 = component["bounds_mm"]
            native["connector_openings"].append(
                {
                    "reference": component["reference"],
                    "bounds_mm": [
                        x0 + origin_x - 1.5,
                        y0 + origin_y - 1.5,
                        x1 + origin_x + 1.5,
                        y1 + origin_y + 1.5,
                    ],
                }
            )

    result = simulate_fit_tolerances(contract, native)
    assert result == simulate_fit_tolerances(contract, native)
    assert result["physical_testing"] == "pending"
    assert result["engineering_approved"] is False
    assert result["source_contract_hash"] == contract["contract_hash"]
    assert result["cases"]["nominal_cad"]["non_positive_margins"] == []
    adverse = result["cases"]["illustrative_adverse_stack"]
    margins = {
        (row["check"], row["feature"]): row["margin_mm"] for row in adverse["results"]
    }
    assert margins["board_to_tray_xy", "board"] == pytest.approx(4.25)
    assert margins["component_to_lid_z", "tallest envelope"] == pytest.approx(1.84)
    assert margins["pin_tail_to_floor_z", "bottom pin envelope"] == pytest.approx(1.60)
    assert margins["header_access_xy", "J1"] == pytest.approx(0.30)
    assert margins["pcb_fastener_radial", "H1"] == pytest.approx(-0.09)
    assert margins["lid_fastener_radial", "four lid clearance bores"] == pytest.approx(
        -0.17
    )
    assert adverse["minimum_margin"] == {
        "check": "pcb_fastener_access_xy",
        "feature": "H1 / J6",
        "margin_mm": -0.375909,
    }
    assert len(adverse["non_positive_margins"]) == 6
    assert result["adverse_stack_zero_margin_limits"] == {
        "pcb_clearance_bore_nominal_diameter_mm": 2.88,
        "lid_clearance_bore_nominal_diameter_mm": 3.04,
        "pcb_fastener_access_gauge_diameter_mm": 5.248182,
    }

    opening = next(
        item for item in native["connector_openings"] if item["reference"] == "J1"
    )
    opening["bounds_mm"][0] += 0.4
    reduced = simulate_fit_tolerances(contract, native)["cases"][
        "illustrative_adverse_stack"
    ]
    assert {
        "check": "header_access_xy",
        "feature": "J1",
        "margin_mm": -0.10,
    } in reduced["non_positive_margins"]


@pytest.mark.parametrize("mutation", ["edge", "screw", "bottom", "height", "hole"])
def test_unsupported_or_colliding_mechanical_inputs_are_blocked(tmp_path, mutation):
    design = pilot()
    pcb = tmp_path / "board.kicad_pcb"
    pcb.write_text("native fixture")
    geometry = design.geometry
    placements = list(geometry.placements)
    index = next(i for i, p in enumerate(placements) if p.reference == "R5")
    if mutation == "edge":
        placements[index] = placements[index].model_copy(update={"x_mm": 0.1})
    elif mutation == "screw":
        placements[index] = placements[index].model_copy(
            update={"x_mm": 4.0, "y_mm": 4.0}
        )
    elif mutation == "bottom":
        placements[index] = placements[index].model_copy(update={"side": "bottom"})
    elif mutation == "height":
        geometry = geometry.model_copy(update={"component_height_assumption_mm": 0.0})
    else:
        holes = list(geometry.mounting_holes)
        holes[0] = holes[0].model_copy(update={"diameter_mm": 2.0})
        geometry = geometry.model_copy(update={"mounting_holes": holes})
    design = design.model_copy(
        update={"geometry": geometry.model_copy(update={"placements": placements})}
    )
    with pytest.raises(ValueError):
        mechanical_contract(design, pcb, ROOT)


def cam_fixture(folder):
    electronics = folder / "electronics"
    gerbers, drills = folder / "manufacturing/gerbers", folder / "manufacturing/drill"
    for path in (electronics, gerbers, drills):
        path.mkdir(parents=True)
    (electronics / "sensor-control.kicad_pcb").write_text("""(kicad_pcb
      (setup (aux_axis_origin 100 100))
      (footprint "BoardFactory:R" (at 102 96)
        (property "Reference" "R1")
        (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu"))
        (pad "2" smd rect (at 2 0) (size 1 1) (layers "F.Cu")))
      (footprint "BoardFactory:Mount" (at 118 92)
        (property "Reference" "H1")
        (pad "" np_thru_hole circle (at 0 0) (size 2.7 2.7) (drill 2.7) (layers "*.Cu" "*.Mask")))
      (via (at 104 97) (size 0.6) (drill 0.3))
      (segment (start 102 96) (end 104 97) (width 0.25) (layer "F.Cu"))
      (segment (start 104 97) (end 108 97) (width 0.25) (layer "B.Cu"))
      (zone (filled_polygon (layer "B.Cu") (pts (xy 100 100) (xy 120 100) (xy 120 90) (xy 100 90))))
    )""")
    header = "%FSLAX46Y46*%\n%MOMM*%\n%LPD*%\nG01*\n"
    front = (
        "%TF.FileFunction,Copper,L1,Top*%\n"
        + header
        + """%TO.P,R1,1*%
X2000000Y4000000D03*
%TO.P,R1,2*%
X4000000Y4000000D03*
%TD*%
%TA.AperFunction,ViaPad*%
%ADD11C,0.600000*%
%TD*%
D11*
X4000000Y3000000D03*
%TA.AperFunction,Conductor*%
%ADD12C,0.250000*%
%TD*%
D12*
X2000000Y4000000D02*
X4000000Y3000000D01*
M02*
"""
    )
    back = (
        "%TF.FileFunction,Copper,L2,Bot*%\n"
        + header
        + """%TA.AperFunction,ViaPad*%
%ADD11C,0.600000*%
%TD*%
D11*
X4000000Y3000000D03*
%TA.AperFunction,Conductor*%
%ADD12C,0.250000*%
%TD*%
D12*
X4000000Y3000000D02*
X8000000Y3000000D01*
G36*
X0Y0D02*
X20000000Y0D01*
X20000000Y10000000D01*
X0Y10000000D01*
X0Y0D01*
G37*
M02*
"""
    )
    profile = (
        "%TF.FileFunction,Profile,NP*%\n"
        + header
        + """X0Y0D02*
X20000000Y0D01*
X20000000Y10000000D01*
X0Y10000000D01*
X0Y0D01*
M02*
"""
    )
    (gerbers / "board-F_Cu.gtl").write_text(front)
    (gerbers / "board-B_Cu.gbl").write_text(back)
    (gerbers / "board-Edge_Cuts.gm1").write_text(profile)
    drill_header = "M48\n; FORMAT={-:-/ absolute / metric / decimal}\nMETRIC\n"
    (drills / "board-PTH.drl").write_text(
        drill_header + "T1C0.300\n%\nG90\nT1\nX4.0Y3.0\nM30\n"
    )
    (drills / "board-NPTH.drl").write_text(
        drill_header + "T1C2.700\n%\nG90\nT1\nX18.0Y8.0\nM30\n"
    )
    (folder / "manufacturing/bom.csv").write_text(
        "Reference,Value,Footprint,MPN,Quantity\nR1,1000,BoardFactory:R,RES-1K,1\n"
    )
    (folder / "manufacturing/positions.csv").write_text(
        "Ref,Val,Package,PosX,PosY,Rot,Side\nR1,1000,R,2,4,0,top\n"
    )
    part = SimpleNamespace(
        reference="R1",
        value="1000",
        footprint="BoardFactory:R",
        manufacturer_part_number="RES-1K",
    )
    geometry = SimpleNamespace(
        width_mm=20.0,
        height_mm=10.0,
        placements=[
            SimpleNamespace(
                reference="R1", x_mm=2.0, y_mm=4.0, rotation_deg=0.0, side="top"
            )
        ],
    )
    return SimpleNamespace(
        revision="cam-test-v1",
        parts=[part, SimpleNamespace(reference="H1")],
        geometry=geometry,
    )


def test_independent_cam_reads_pad_tracks_zone_vias_drill_bom_and_placement(tmp_path):
    result = cam_readback(tmp_path, cam_fixture(tmp_path), ROOT)
    assert result["critical_conflicts"] == 0
    assert result["copper_pad_centers"] == {"F.Cu": 2, "B.Cu": 0}
    assert result["copper_track_segments"] == {"F.Cu": 1, "B.Cu": 1}
    assert result["filled_zone_contour_edges"] == {"F.Cu": 0, "B.Cu": 4}
    assert result["drill_counts"] == {"PTH": 1, "NPTH": 1}
    assert result["bom_rows"] == result["placement_rows"] == 1
    assert (
        json.loads((tmp_path / "manufacturing/cam-readback.json").read_text())["status"]
        == "passed"
    )


@pytest.mark.parametrize(
    "mutation",
    [
        "pad",
        "track",
        "width",
        "via",
        "zone",
        "outline",
        "drill",
        "bom",
        "placement",
        "polarity",
        "truncated",
    ],
)
def test_changed_manufacturing_primitive_or_metadata_fails_cam(tmp_path, mutation):
    design = cam_fixture(tmp_path)
    files = {
        "pad": (
            "gerbers/board-F_Cu.gtl",
            "X2000000Y4000000D03*",
            "X3000000Y4000000D03*",
        ),
        "track": ("gerbers/board-F_Cu.gtl", "X4000000Y3000000D01*", ""),
        "width": ("gerbers/board-F_Cu.gtl", "%ADD12C,0.250000*%", "%ADD12C,0.300000*%"),
        "via": (
            "gerbers/board-F_Cu.gtl",
            "X4000000Y3000000D03*",
            "X4100000Y3000000D03*",
        ),
        "zone": ("gerbers/board-B_Cu.gbl", "X0Y10000000D01*", "X0Y9000000D01*"),
        "outline": (
            "gerbers/board-Edge_Cuts.gm1",
            "X20000000Y10000000D01*",
            "X19000000Y10000000D01*",
        ),
        "drill": ("drill/board-PTH.drl", "X4.0Y3.0", "X4.01Y3.0"),
        "bom": ("bom.csv", "RES-1K", "UNREVIEWED"),
        "placement": ("positions.csv", "R,2,4,0,top", "R,3,4,0,top"),
        "polarity": ("gerbers/board-F_Cu.gtl", "%LPD*%", "%LPC*%"),
        "truncated": ("gerbers/board-F_Cu.gtl", "M02*", ""),
    }
    path, before, after = files[mutation]
    path = tmp_path / "manufacturing" / path
    path.write_text(path.read_text().replace(before, after))
    with pytest.raises(ValueError):
        cam_readback(tmp_path, design, ROOT)
    assert not (tmp_path / "manufacturing/cam-readback.json").exists()
