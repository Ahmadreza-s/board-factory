"""Check or deliberately refresh the reviewed component asset hash manifest."""

import argparse
import json

from common import ROOT, sha256, write_json


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    folder = ROOT / "engineering/library/v1"
    current = {
        path.relative_to(folder).as_posix(): sha256(path)
        for path in sorted(folder.rglob("*"))
        if path.is_file() and path.name != "assets.json"
    }
    path = folder / "assets.json"
    if args.check:
        if json.loads(path.read_text()) != current:
            raise SystemExit(
                "Reviewed component library hashes changed; review the sources before refreshing their lock"
            )
    else:
        write_json(path, current)
    print("Controlled library assets are current")


if __name__ == "__main__":
    main()
