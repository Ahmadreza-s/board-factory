"""Run the versioned intake benchmark and optionally audit actual completed run packages."""

import argparse
import json
import sys
from pathlib import Path

from common import ROOT

sys.path.insert(0, str(ROOT / "services/engineering"))

from board_engineering.config import file_hash, write_json
from board_engineering.evaluation import (
    evaluate_intake,
    evaluate_packages,
    evaluate_physical,
    evaluate_simulated_feedback,
)
from board_engineering.models import EngineeringDesign

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--repeats", type=int, default=3)
    parser.add_argument("--acceptance", type=Path)
    parser.add_argument("--physical-dataset", type=Path)
    parser.add_argument(
        "--simulate-feedback",
        action="store_true",
        help="Evaluate a modeled ADC population using the accepted --design",
    )
    parser.add_argument("--design", type=Path)
    parser.add_argument("--firmware", type=Path)
    args = parser.parse_args()
    if args.output.exists():
        parser.error("Use a new output file to preserve prior evaluation evidence")
    if args.simulate_feedback and args.design is None:
        parser.error("--simulate-feedback requires --design")
    design = (
        EngineeringDesign.model_validate_json(args.design.read_text())
        if args.design
        else None
    )
    intake = evaluate_intake(ROOT, args.repeats)
    package = (
        evaluate_packages(args.acceptance)
        if args.acceptance
        else {"status": "not_provided", "runs": []}
    )
    physical = evaluate_physical(
        args.physical_dataset,
        design=design,
        firmware_hash=file_hash(args.firmware) if args.firmware else None,
    )
    result = {
        "schema_version": 1,
        "intake": intake,
        "packages": package,
        "physical_feedback": physical,
        "engineering_approved": False,
    }
    summary = {
        "status": intake["status"],
        "cases": intake["cases"],
        "passed": intake["passed"],
        "false_acceptances": intake["false_acceptances"],
        "packages": package["status"],
        "physical_feedback": physical["status"],
        "evidence": str(args.output),
    }
    if args.simulate_feedback:
        simulation = evaluate_simulated_feedback(design)
        result["simulated_feedback"] = simulation
        summary["simulated_feedback"] = simulation["status"]
    write_json(args.output, result)
    print(json.dumps(summary, indent=2))
    if intake["status"] != "passed":
        raise SystemExit(1)
