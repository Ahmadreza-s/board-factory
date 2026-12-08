"""Independently verify a generated prototype directory or ZIP and its pending review."""

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "services/engineering"))

from board_engineering.review import validate_release, validate_review_zip

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("path", type=Path)
    parser.add_argument("--revision")
    parser.add_argument("--input-hash")
    parser.add_argument("--zip-sha256")
    args = parser.parse_args()
    if args.path.is_file():
        result = validate_review_zip(
            args.path,
            expected_revision=args.revision,
            expected_input_hash=args.input_hash,
            expected_zip_sha256=args.zip_sha256,
        )
    else:
        if args.zip_sha256:
            parser.error("--zip-sha256 applies only to a ZIP file")
        result = validate_release(
            args.path,
            expected_revision=args.revision,
            expected_input_hash=args.input_hash,
        )
    print(json.dumps(result, indent=2))
