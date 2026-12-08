"""Validate physical measurements against the exact generated firmware and board fixture."""

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "services/engineering"))
from board_engineering.bench import validate_record
from board_engineering.config import file_hash
from board_engineering.models import EngineeringDesign

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--design", type=Path, required=True)
    parser.add_argument("--firmware", type=Path, required=True)
    parser.add_argument("--record", type=Path, required=True)
    args = parser.parse_args()
    import json

    record = validate_record(
        json.loads(args.record.read_text()),
        EngineeringDesign.model_validate_json(args.design.read_text()),
        file_hash(args.firmware),
        args.record.parent,
    )
    print(
        f"Valid {record.status} record: {record.board_kind}; engineering approval remains open"
    )
