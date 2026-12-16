import csv
import importlib.util
import io
import json
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location(
    "neo_bom", ROOT / "scripts/lab/neo-reference-bom.py"
)
BOM = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(BOM)


def write(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value))


def part(reference="R1", value="10k", footprint="Resistor_SMD:R_0603_1608Metric"):
    return {
        "reference": reference,
        "value": value,
        "footprint": footprint,
        "manufacturer_part_number": None,
        "category": "resistors",
        "on_board": True,
        "pins": [{"number": "1"}, {"number": "2"}],
    }


@pytest.fixture
def fixture(tmp_path):
    project = tmp_path / "engineering/projects/neo-reference"
    catalog = json.loads(
        (
            ROOT / "engineering/projects/neo-reference/procurement/catalog.json"
        ).read_text()
    )
    catalog["engineering_metric_inputs"] = []
    write(project / "procurement/catalog.json", catalog)
    write(project / "specification.json", {"schema_version": 1})
    write(
        project / "component-evidence.json",
        {"parts": [{"id": "mcu", "mpn": "KNOWN-MCU"}]},
    )
    source = tmp_path / "scripts/lab/neo-reference-bom.py"
    source.parent.mkdir(parents=True)
    source.write_text("source identity fixture")
    boards = []
    for bid, quantity in [("control", 1), ("boost", 4)]:
        parts = [
            part(),
            part("R2", "4.7"),
            part("C1", "1u/25V effective>=0.7u", "Capacitor_SMD:C_0603_1608Metric"),
        ]
        parts[2]["category"] = "capacitors"
        relative = f"engineering/projects/neo-reference/cad/{bid}/parts.json"
        write(
            tmp_path / relative,
            {
                "schema_version": 1,
                "board_id": bid,
                "design_revision": "fixture-v1",
                "quantity": quantity,
                "parts": parts,
                "external_components": [
                    {
                        "reference": "L1",
                        "value": "custom47uH",
                        "footprint": "",
                        "on_board": False,
                    }
                ],
            },
        )
        boards.append(
            {
                "id": bid,
                "quantity": quantity,
                "parts_path": relative,
                "component_count": 3,
                "counts": {"mounting_features": 4},
            }
        )
    manifest = {
        "design_revision": "fixture-v1",
        "source_spec_sha256": BOM.sha((project / "specification.json").read_bytes()),
        "boards": boards,
    }
    write(project / "cad/manifest.json", manifest)
    return tmp_path, project, source, catalog


def report(fixture):
    root, project, source, _ = fixture
    return BOM.build_report(project, root, source)


def mutate_parts(fixture, callback):
    root, _, _, _ = fixture
    path = root / "engineering/projects/neo-reference/cad/control/parts.json"
    value = json.loads(path.read_text())
    callback(value)
    write(path, value)


def test_actual_board_multiplicity_categories_and_external_assemblies_are_separate(
    fixture,
):
    value = report(fixture)
    assert value["system"]["placed_component_count"] == 15
    assert value["system"]["board_instances"] == 5
    assert value["system"]["categories"] == {"capacitors": 5, "resistors": 10}
    assert value["system"]["mounting_features_excluded"] == 20
    assert value["system"]["logical_external_instances"] == 5
    assert value["system"]["physical_external_component_count"] is None
    assert all(
        item["physical_part_quantity"] is None for item in value["external_assemblies"]
    )


def test_nominal_bootstrap_and_gate_pulse_are_never_auto_qualified(fixture):
    value = report(fixture)
    by_ref = {
        row["reference"]: row for row in value["rows"] if row["board_id"] == "control"
    }
    assert by_ref["C1"]["status"] == "requires_effective_capacitance_review"
    assert by_ref["R2"]["status"] == "requires_gate_pulse_validation"
    assert by_ref["R1"]["candidate_mpn"] == "CRCW060310K0FKEA"
    assert all(row["candidate_promoted_to_cad"] is False for row in value["rows"])
    assert value["engineering_approved"] is value["manufacturing_ready"] is False


def test_existing_mpn_preserved_without_candidate_substitution(fixture):
    mutate_parts(
        fixture,
        lambda value: value["parts"][0].update(manufacturer_part_number="KNOWN-MCU"),
    )
    row = report(fixture)["rows"][0]
    assert row["original_mpn"] == "KNOWN-MCU"
    assert row["candidate_mpn"] is None
    assert row["status"] == "cad_selected_candidate"
    assert row["evidence_ids"] == ["engineering:mcu"]


def test_power_terminal_cannot_be_promoted_from_nominal_pitch_alone(fixture):
    _, _, _, catalog = fixture
    item = part(
        "J1",
        "420V BUS",
        "TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-2-5.08_1x02_P5.08mm_Horizontal",
    )
    selected = BOM.choose(item, catalog, BOM.validate_catalog(catalog), {})
    assert selected["candidate_mpn"] is None
    assert selected["status"] == "requires_power_connector_redesign"
    assert "phoenix-1715721" in selected["evidence_ids"]


def test_header_candidate_matches_actual_contacts_and_pitch(fixture):
    _, _, _, catalog = fixture
    item = part(
        "J1", "DEBUG", "Connector_PinHeader_2.54mm:PinHeader_1x03_P2.54mm_Vertical"
    )
    item["pins"] = [{"number": str(index)} for index in range(1, 4)]
    item["pads"] = [
        {"number": str(index), "x_mm": 1.0, "y_mm": index * 2.54}
        for index in range(1, 4)
    ]
    assert (
        BOM.header_candidate(item, catalog["header_family"])["mpn"] == "TSW-103-07-G-S"
    )
    item["pads"][1]["y_mm"] += 0.5
    with pytest.raises(ValueError, match="pad pitch"):
        BOM.header_candidate(item, catalog["header_family"])
    item["pins"].pop()
    with pytest.raises(ValueError, match="contact count"):
        BOM.header_candidate(item, catalog["header_family"])


def test_changed_specification_is_not_bound_to_stale_cad(fixture):
    _, project, _, _ = fixture
    write(project / "specification.json", {"changed": True})
    with pytest.raises(ValueError, match="specification identity changed"):
        report(fixture)


def test_duplicate_placed_reference_rejected(fixture):
    mutate_parts(fixture, lambda value: value["parts"][1].update(reference="R1"))
    with pytest.raises(ValueError, match="Duplicate placed"):
        report(fixture)


def test_external_bank_cannot_masquerade_as_finished_physical_part(fixture):
    mutate_parts(
        fixture,
        lambda value: value["external_components"][0].update(footprint="Invented:Bank"),
    )
    with pytest.raises(ValueError, match="unqualified physical footprint"):
        report(fixture)


def test_catalog_unknown_evidence_and_fake_binary_hashes_rejected(fixture):
    _, _, _, catalog = fixture
    catalog["parts"][0]["source_ids"] = ["missing"]
    with pytest.raises(ValueError, match="primary evidence"):
        BOM.validate_catalog(catalog)
    catalog["parts"][0]["source_ids"] = ["vishay-crcw"]
    catalog["sources"][0]["download_bytes"] = 0
    with pytest.raises(ValueError, match="byte identity"):
        BOM.validate_catalog(catalog)


def test_path_traversal_and_symbolic_source_links_rejected(fixture):
    root, project, _, _ = fixture
    with pytest.raises(ValueError, match="traversal"):
        BOM.safe_file(root, project, "engineering/../private.json")
    outside = root / "outside.json"
    outside.write_text("{}")
    link = project / "cad/link.json"
    link.symlink_to(outside)
    with pytest.raises(ValueError, match="links"):
        BOM.safe_file(root, project, link.relative_to(root).as_posix())


def test_deterministic_outputs_preserve_context_and_provenance(fixture):
    value = report(fixture)
    first, second = BOM.outputs(value), BOM.outputs(report(fixture))
    assert first == second
    assert "candidate_mpn" in first["bom.csv"].decode()
    assert len(value["inputs"]) == 7
    assert "15 placed component instances" in first["README.md"].decode()


def test_source_mutation_after_inventory_evaluation_is_rejected(fixture):
    root, project, _, _ = fixture
    value = report(fixture)
    write(project / "cad/control/parts.json", {"changed": True})
    with pytest.raises(ValueError, match="changed during evaluation"):
        BOM.verify_inputs(value["inputs"], root)


def test_bank_geometry_examples_do_not_become_purchased_parts(fixture):
    _, project, _, catalog = fixture
    catalog["capacitor_bank_reviews"][0]["board_id"] = "control"
    catalog["capacitor_bank_reviews"][0]["references"] = ["C9"]
    write(project / "procurement/catalog.json", catalog)
    mutate_parts(
        fixture,
        lambda value: value["external_components"].append(
            {
                "reference": "C9",
                "value": "470u/160V BANK TARGET",
                "category": "capacitors",
                "footprint": "",
                "on_board": False,
            }
        ),
    )
    value = report(fixture)
    assert value["system"]["placed_component_count"] == 15
    assert value["system"]["logical_external_instances"] == 6
    assert value["system"]["logical_reviewed_capacitor_bank_instances"] == 1
    bank = next(row for row in value["external_assemblies"] if row["reference"] == "C9")
    assert bank["physical_part_quantity"] is bank["candidate_mpn"] is None
    assert bank["engineering_review_id"] == "mppt-output-bank"
    examples = value["engineering_reviews"]["capacitor_geometry_examples"]
    assert examples[0]["mpn"] == "EKMQ161ELL471MM40S"
    assert examples[0]["body_max_dh_mm"] == [18.5, 41.5]
    assert examples[0]["selected_for_design"] is examples[0]["bank_qualified"] is False
    csv_rows = list(
        csv.DictReader(
            io.StringIO(BOM.outputs(value)["external-assemblies.csv"].decode())
        )
    )
    assert all(row["physical_part_quantity"] == "" for row in csv_rows)
    assert all(row["candidate_mpn"] == "" for row in csv_rows)


@pytest.mark.parametrize("reference", ["R1", "L1"])
def test_external_and_placed_references_cannot_be_double_counted(fixture, reference):
    mutate_parts(
        fixture,
        lambda value: value["external_components"].append(
            {
                "reference": reference,
                "value": "unknown",
                "footprint": "",
                "on_board": False,
            }
        ),
    )
    with pytest.raises(ValueError, match="Duplicate placed or external"):
        report(fixture)


def test_geometry_example_cannot_be_marked_as_bank_qualified(fixture):
    _, _, _, catalog = fixture
    example = next(p for p in catalog["parts"] if p["id"] == "bulk-160-geometry")
    example["bank_qualified"] = True
    with pytest.raises(ValueError, match="geometry example"):
        BOM.validate_catalog(catalog)


def test_capacitor_screens_distinguish_input_and_output_current():
    spec = {
        "ratings": {
            "maximum_output_power_w": 2500,
            "pv_channels": 4,
            "pv_channel_operating_current_max_a": 18,
            "pv_operating_voltage_min_v": 16,
            "pv_operating_voltage_max_v": 55,
        },
        "buses": {"lv": {"nominal_v": 80}, "hv": {"nominal_v": 420}},
        "stages": [
            {
                "id": "mppt-boost",
                "model_efficiency_assumption": 0.98,
                "inductance_h": 47e-6,
                "switching_frequency_hz": 250000,
            }
        ],
    }
    boost, hv = BOM.capacitor_stress_screens(spec)
    low, illustrative = boost["points"]
    assert low["output_capacitor_rectangular_rms_a"] == pytest.approx(7.056)
    assert low["input_capacitor_triangle_rms_a"] == pytest.approx(0.3144716360)
    assert low["output_capacitor_with_triangle_rms_a"] > 7.056
    assert illustrative["output_power_w"] == pytest.approx(625)
    assert illustrative["output_capacitor_rectangular_rms_a"] == pytest.approx(
        8.7622681852
    )
    assert hv["line_component_rms_a_at_nominal_v"] == pytest.approx(4.2089689356)
    assert boost["status"] == "analytical_screen_not_bank_qualification"


def test_actual_simulation_metric_is_bound_and_read_without_qualification(fixture):
    root, project, _, catalog = fixture
    relative = "engineering/projects/neo-reference/simulation/fixture/metrics.json"
    catalog["engineering_metric_inputs"] = [
        {
            "id": "fixture-pulse",
            "review_id": "psfb-secondary-snubber",
            "path": relative,
            "scope": "Independent measurement fixture",
        }
    ]
    write(project / "procurement/catalog.json", catalog)
    write(
        root / relative,
        {
            "id": "fixture-case",
            "status": "passed",
            "parameters": {"snubber_r_ohm": 350},
            "measurement": {"start_s": 0.01, "stop_s": 0.02},
            "metrics": {
                "snubber": {
                    "resistance_ohm": 350,
                    "capacitance_f": 400e-12,
                    "average_resistor_power_w": 22,
                    "peak_resistor_power_w": 250,
                    "maximum_energy_per_polarity_reversal_j": 66e-6,
                }
            },
        },
    )
    value = report(fixture)
    source = next(item for item in value["inputs"] if item["path"] == relative)
    assert source["sha256"] == BOM.sha((root / relative).read_bytes())
    pulse = value["engineering_reviews"]["source_bound_simulation_reviews"][0]
    assert pulse["snubber"]["average_resistor_power_w"] == 22
    assert pulse["physical_qualified"] is False
    assert "22.000 W" in BOM.outputs(value)["README.md"].decode()
