"""Generate schema, fixture and skill contracts from the canonical Python models."""

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "services/engineering"))

from board_engineering.migrate import reference_design
from board_engineering.models import (
    ContractBundle,
    EngineeringDesign,
    PromptRequest,
    SkillOutput,
)


def generate():
    schema = ContractBundle.model_json_schema()
    schema["$schema"] = "https://json-schema.org/draft/2020-12/schema"
    schema["$id"] = "https://board-factory.local/engineering/v1"
    return {
        "engineering/contracts/engineering.schema.json": schema,
        "engineering/fixtures/stm32-reference.design.json": reference_design().model_dump(
            mode="json"
        ),
        "engineering-skills/stm32-reference-verify/input.schema.json": EngineeringDesign.model_json_schema(),
        "engineering-skills/stm32-reference-verify/output.schema.json": SkillOutput.model_json_schema(),
        "engineering-skills/stm32-sensor-control/input.schema.json": PromptRequest.model_json_schema(),
        "engineering-skills/stm32-sensor-control/output.schema.json": SkillOutput.model_json_schema(),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    for name, value in generate().items():
        path = ROOT / name
        if args.check:
            if not path.is_file() or json.loads(path.read_text()) != value:
                raise SystemExit(
                    f"Stale contract or fixture: {name}; run npm run engineering:contracts"
                )
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps(value, indent=2, ensure_ascii=False) + "\n")
    print("Engineering schemas and fixture are current")
