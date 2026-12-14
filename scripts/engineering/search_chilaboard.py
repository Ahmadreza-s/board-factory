"""Search a local ChilaBoard catalog for candidate Altium symbols and footprints."""

import argparse
import csv
import hashlib
import io
import json
import re
from pathlib import Path, PurePosixPath


KINDS = {"SCHLIB": "symbol", "PCBLIB": "footprint"}
COLUMNS = {
    "name": "NAME",
    "description": "DESCRIPTION",
    "library_path": "PATH",
    "package": ".PACKAGE",
    "manufacturer_part_number": ".MANF_P#",
    "manufacturer": ".MANF",
    "height": "HEIGHT",
}


def load_catalog(payload):
    encoding = "utf-8-sig"
    try:
        contents = payload.decode(encoding)
    except UnicodeDecodeError:
        encoding = "cp1252"
        contents = payload.decode(encoding)

    reader = csv.DictReader(io.StringIO(contents, newline=""), strict=True)
    required = {"TYPE", *COLUMNS.values()}
    if not reader.fieldnames or not required.issubset(reader.fieldnames):
        raise ValueError("The CSV does not contain the expected ChilaBoard columns")

    records, rejected = [], []
    for row in reader:
        entry = {
            key: (row.get(column) or "").strip() for key, column in COLUMNS.items()
        }
        kind = (row.get("TYPE") or "").strip().upper()
        library = PurePosixPath(entry["library_path"])
        if (
            kind not in KINDS
            or not entry["name"]
            or library.is_absolute()
            or ".." in library.parts
            or library.suffix.lower() != f".{kind.lower()}"
        ):
            rejected.append(reader.line_num)
            continue
        records.append({**entry, "kind": KINDS[kind], "source_line": reader.line_num})
    if not records:
        raise ValueError("The ChilaBoard catalog has no valid library records")
    return records, encoding, rejected


def part_numbers(entry):
    return tuple(
        value.strip()
        for value in re.split(r"[,;]", entry["manufacturer_part_number"])
        if value.strip()
    )


def search(records, query, kind):
    keywords = query.casefold().split()
    if not keywords:
        raise ValueError("Enter a part number, description, or package to search for")

    phrase = " ".join(keywords)
    ranked = []
    for entry in records:
        if kind and entry["kind"] != kind:
            continue
        identities = [
            value.casefold() for value in (entry["name"], *part_numbers(entry))
        ]
        if phrase in identities:
            rank = "exact"
        elif any(value.startswith(phrase) for value in identities):
            rank = "prefix"
        else:
            fields = " ".join(
                entry[key].casefold()
                for key in (
                    "name",
                    "manufacturer_part_number",
                    "description",
                    "package",
                    "manufacturer",
                )
            )
            if not all(word in fields for word in keywords):
                continue
            rank = "text"
        ranked.append({**entry, "match": rank})
    order = {"exact": 0, "prefix": 1, "text": 2}
    return sorted(
        ranked, key=lambda entry: (order[entry["match"]], entry["source_line"])
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "catalog", type=Path, help="Path to the upstream ChilaBoard CSV"
    )
    parser.add_argument("query", help="Part number, description, or package")
    parser.add_argument("--kind", choices=tuple(KINDS.values()))
    parser.add_argument("--limit", type=int, default=20)
    parser.add_argument(
        "--sha256", help="Verify the catalog against an expected SHA-256"
    )
    args = parser.parse_args()
    if args.limit < 1:
        parser.error("--limit must be positive")
    try:
        payload = args.catalog.read_bytes()
        fingerprint = hashlib.sha256(payload).hexdigest()
        if args.sha256 and args.sha256.casefold() != fingerprint:
            raise ValueError("The catalog SHA-256 does not match the expected value")
        records, encoding, rejected = load_catalog(payload)
        matches = search(records, args.query, args.kind)
    except (OSError, ValueError, csv.Error) as error:
        parser.error(str(error))

    print(
        json.dumps(
            {
                "status": "candidates_only",
                "source": {
                    "filename": args.catalog.name,
                    "sha256": fingerprint,
                    "encoding": encoding,
                    "catalog_records": len(records),
                    "rejected_source_lines": rejected,
                },
                "query": args.query,
                "match_count": len(matches),
                "results": matches[: args.limit],
            },
            ensure_ascii=False,
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
