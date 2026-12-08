import json

import pytest
from board_engineering.checks import requirement_coverage
from board_engineering.migrate import reference_design
from board_engineering.models import EngineeringDesign
from board_engineering.registry import Registry
from jsonschema import Draft202012Validator
from pydantic import ValidationError


def test_native_fixture_migration_is_current_and_accounts_for_all_parts(registry):
    design = registry.fixture()
    assert design == reference_design()
    assert len(design.parts) == 36
    assert len(design.geometry.copper_layers) == 4
    assert len(design.geometry.mounting_holes) == 4
    assert len(design.firmware.signals) == 6
    assert len(next(p for p in design.parts if p.reference == "U1").pins) == 32
    # SOT-223 repeats one electrical pad in its native geometry. It is one terminal.
    regulator = next(p for p in design.parts if p.reference == "U2")
    assert len({p.number for p in regulator.pins}) == len(regulator.pins)


def test_generated_schema_validates_the_same_fixture(settings, registry):
    schema = json.loads(
        (settings.root / "engineering/contracts/engineering.schema.json").read_text()
    )
    Draft202012Validator.check_schema(schema)
    validator = Draft202012Validator(
        {"$ref": "#/$defs/EngineeringDesign", "$defs": schema["$defs"]}
    )
    validator.validate(registry.fixture().model_dump(mode="json"))


@pytest.mark.parametrize(
    "mutation",
    [
        "pin",
        "net",
        "gpio",
        "bounds",
        "evidence",
        "unknown_field",
        "unit",
        "range",
        "numeric-string",
    ],
)
def test_invalid_design_cannot_cross_the_python_boundary(registry, mutation):
    data = registry.fixture().model_dump(mode="json")
    if mutation == "pin":
        data["parts"][0]["pins"].append(data["parts"][0]["pins"][0])
    elif mutation == "net":
        data["nets"][0]["terminals"][0]["pin"] = "unknown"
    elif mutation == "gpio":
        data["firmware"]["signals"][0]["net"] = "wrong"
    elif mutation == "bounds":
        data["geometry"]["mounting_holes"][0]["x_mm"] = 10000
    elif mutation == "evidence":
        data["requirements"][0]["evidence_ids"] = ["unknown"]
    elif mutation == "unknown_field":
        data["execute"] = "arbitrary shell"
    elif mutation == "unit":
        data["geometry"]["units"] = "inch"
    elif mutation == "range":
        data["requirements"][0]["minimum"] = 10
    elif mutation == "numeric-string":
        data["geometry"]["width_mm"] = "69"
    with pytest.raises(ValidationError):
        EngineeringDesign.model_validate(data)


def test_unreviewed_manifest_cannot_grant_a_tool(tmp_path, registry):
    path = tmp_path / "engineering-skills/stm32-reference-verify/skill.json"
    path.parent.mkdir(parents=True)
    skill = registry.skill().model_dump(mode="json")
    skill["allowed_tools"].append("bash")
    path.write_text(json.dumps(skill))
    with pytest.raises(ValueError, match="reviewed handler"):
        Registry(tmp_path).skill()


def test_requirement_limits_are_checked_instead_of_trusting_stage_prose(registry):
    stages = {
        "native_design": {"erc": {"errors": 0}, "drc": {"errors": 0}},
        "simulation": {"status": "passed", "measured_cutoff_hz": 100},
        "firmware": {"status": "passed", "binary_bytes": 704},
        "mechanics": {"status": "passed", "board_tray_interference_mm3": 0},
    }
    with pytest.raises(ValueError, match="REQ-RC"):
        requirement_coverage(
            registry.fixture().model_dump(mode="json"),
            stages,
            {"input_hash": "a" * 64, "attempt_id": "one"},
        )
    stages["simulation"]["measured_cutoff_hz"] = 159.158
    coverage = requirement_coverage(
        registry.fixture().model_dump(mode="json"),
        stages,
        {"input_hash": "a" * 64, "attempt_id": "one"},
    )
    assert [r["status"] for r in coverage] == ["passed"] * 4 + ["pending"]
