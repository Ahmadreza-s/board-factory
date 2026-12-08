"""Run functional firmware generation without repeating the native PCB routing stage."""

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "services/engineering"))

from board_engineering.config import write_json
from board_engineering.intake import EXAMPLE_PROMPT, assess
from board_engineering.models import PromptAnswers, PromptRequest
from board_engineering.pilot_firmware import build

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--dual", action="store_true")
    parser.add_argument("--swap-adc", action="store_true")
    parser.add_argument("--rate", type=int, default=10)
    args = parser.parse_args()
    args.output = args.output.resolve()
    if args.output.exists() and any(args.output.iterdir()):
        parser.error("Use a new empty output directory")
    args.output.mkdir(parents=True, exist_ok=True)
    assignments = (
        {"adc0": "PA1", "adc1": "PA0", "control": "PB1"} if args.swap_adc else {}
    )
    request = PromptRequest(
        prompt=EXAMPLE_PROMPT,
        answers=PromptAnswers(
            adc_channels=2 if args.dual else 1,
            uart_baud=115200 if args.dual else 9600,
            sample_rate_hz=args.rate,
            pin_assignments=assignments,
        ),
    )
    result = assess(request)
    if result.status != "ready":
        raise SystemExit(result.model_dump_json())
    write_json(args.output / "design.json", result.design.model_dump(mode="json"))
    write_json(args.output / "intake.json", result.model_dump(mode="json"))
    print(
        json.dumps(
            build(args.output, result.design, result.spec, ROOT / ".tools", ROOT),
            indent=2,
        )
    )
