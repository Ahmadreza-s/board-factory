"""Display live Mouser Search API observations for a hash-verified review ZIP."""

import argparse
import json
import os
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "services/engineering"))

from board_engineering.supplier_bom import (  # noqa: E402 -- project-local service package
    API_KEY_ENV,
    SupplierUnavailable,
    observe_bom,
    parts_from_review,
)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--review", type=Path, required=True)
    parser.add_argument(
        "--zip-sha256", required=True, help="Recorded digest from Board Factory"
    )
    parser.add_argument("--board-quantity", type=int, default=1)
    args = parser.parse_args(argv)
    try:
        revision, parts = parts_from_review(args.review, args.zip_sha256)
        report = observe_bom(
            parts,
            design_revision=revision,
            api_key=os.environ.get(API_KEY_ENV, ""),
            board_quantity=args.board_quantity,
        )
    except SupplierUnavailable as failure:
        print(
            f"Mouser lookup unavailable: {failure.reason}. Configure {API_KEY_ENV}.",
            file=sys.stderr,
        )
        return 2
    except (ValueError, KeyError, TypeError, OSError, zipfile.BadZipFile):
        print(
            "Supply lookup requires a valid review archive, digest and board quantity.",
            file=sys.stderr,
        )
        return 2
    report["revision_source_sha256"] = args.zip_sha256
    print(json.dumps(report, indent=2))
    return 0 if report["status"] == "complete" else 1


if __name__ == "__main__":
    sys.exit(main())
