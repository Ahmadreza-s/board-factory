"""Build a review-only part proposal from ChilaBoard and local source observations."""

import argparse
import csv
import hashlib
import json
from collections import Counter, defaultdict
from datetime import UTC, date, datetime
from pathlib import Path
from urllib.parse import urlsplit

from search_chilaboard import load_catalog, part_numbers, search


def object_value(value, name):
    if not isinstance(value, dict):
        raise ValueError(f"{name} must be an object")  # noqa: TRY004 - uniform input validation contract
    return value


def text_field(record, key):
    value = record.get(key)
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"{key} must be a nonblank string")
    return value.strip()


def array(value, name):
    if not isinstance(value, list):
        raise ValueError(f"{name} must be an array")  # noqa: TRY004 - uniform input validation contract
    return value


def https_url(record):
    value = text_field(record, "url")
    parsed = urlsplit(value)
    if parsed.scheme != "https" or not parsed.hostname or parsed.username is not None:
        raise ValueError("Evidence URL must be an HTTPS source without credentials")
    return value


def calendar_date(value):
    parsed = date.fromisoformat(value)
    if parsed.isoformat() != value:
        raise ValueError("Date must use YYYY-MM-DD")
    return parsed


def part_identity(value):
    record = object_value(value, "part")
    return {key: text_field(record, key) for key in ("manufacturer", "mpn", "package")}


def part_key(part):
    return part["manufacturer"].casefold(), part["mpn"].casefold()


def package_key(part):
    # Keep decimal points and size separators so 1.0x1.0 never matches 10x10.
    return "".join(
        char for char in part["package"].casefold() if char not in " \t\r\n()-"
    )


def normalize_observation(value, as_of):
    row = object_value(value, "observation")
    datasheet = object_value(row.get("datasheet"), "datasheet")
    pages = array(datasheet.get("pages"), "pages")
    if not pages or any(type(page) is not int or page < 1 for page in pages):
        raise ValueError("Datasheet pages must contain positive PDF page numbers")

    supplier = object_value(row.get("supplier"), "supplier")
    observed_on = calendar_date(text_field(supplier, "observed_on"))
    if observed_on > as_of:
        raise ValueError("Supplier observation date is later than the report date")
    available = supplier.get("available_quantity")
    if available is not None and (type(available) is not int or available < 0):
        raise ValueError("available_quantity must be null or a nonnegative integer")
    order_packaging = supplier.get("order_packaging")
    if order_packaging is not None:
        order_packaging = text_field(supplier, "order_packaging")

    return {
        "part": part_identity(row.get("part")),
        "datasheet": {"url": https_url(datasheet), "pages": sorted(set(pages))},
        "supplier": {
            "name": text_field(supplier, "name"),
            "sku": text_field(supplier, "sku"),
            "url": https_url(supplier),
            "observed_on": observed_on.isoformat(),
            "age_days": (as_of - observed_on).days,
            "available_quantity": available,
            "order_packaging": order_packaging,
        },
    }


def normalize_line(value):
    row = object_value(value, "line")
    part = part_identity(row.get("part"))
    quantity = row.get("quantity")
    if type(quantity) is not int or quantity < 1:
        raise ValueError("Requested quantity must be a positive integer")
    alternates = []
    seen = {part_key(part)}
    for alternate_value in array(row.get("alternates", []), "alternates"):
        alternate = object_value(alternate_value, "alternate")
        alternative = part_identity(alternate.get("part"))
        key = part_key(alternative)
        if key in seen:
            raise ValueError("An alternate must have a distinct manufacturer and MPN")
        seen.add(key)
        variant = text_field(alternate, "variant")
        if variant not in {"prototype", "production"}:
            raise ValueError("Alternate variant must be prototype or production")
        alternates.append(
            {
                "part": alternative,
                "variant": variant,
                "rationale": text_field(alternate, "rationale"),
            }
        )
    return {
        "reference": text_field(row, "reference"),
        "part": part,
        "quantity": quantity,
        "alternates": alternates,
    }


def describe_candidate(part, required_quantity, catalog, observations):
    manufacturer, mpn = part_key(part)
    package = package_key(part)
    library = []
    for entry in search(catalog, part["mpn"], None):
        if entry["match"] != "exact":
            continue
        library.append(
            {
                **entry,
                "mpn_label_matches": mpn
                in {value.casefold() for value in part_numbers(entry)},
                "manufacturer_label_matches": entry["manufacturer"].casefold()
                == manufacturer,
                "package_label_matches": bool(package)
                and package_key(entry) == package,
            }
        )

    supplier_sources, conflicts = [], []
    offers = defaultdict(list)
    for source in observations:
        if package_key(source["part"]) != package:
            conflicts.append(source)
            continue
        supplier = source["supplier"]
        available = supplier["available_quantity"]
        coverage = "unknown"
        if available is not None:
            coverage = (
                "covers_at_observation"
                if available >= required_quantity
                else "below_required"
            )
        observation = {**source, "quantity_coverage": coverage}
        supplier_sources.append(observation)
        offers[(supplier["name"].casefold(), supplier["sku"].casefold())].append(
            observation
        )

    covered, quantity_conflict = False, False
    for history in offers.values():
        latest = max(row["supplier"]["observed_on"] for row in history)
        latest_quantities = set()
        for row in history:
            row["is_latest_observation"] = row["supplier"]["observed_on"] == latest
            if row["is_latest_observation"]:
                latest_quantities.add(row["supplier"]["available_quantity"])
        if len(latest_quantities) > 1:
            quantity_conflict = True
        else:
            (available,) = latest_quantities
            covered |= available is not None and available >= required_quantity

    issues = []
    if not any(row["mpn_label_matches"] for row in library):
        issues.append("catalog_mpn_unresolved")
    if not any(
        row["mpn_label_matches"] and row["manufacturer_label_matches"]
        for row in library
    ):
        issues.append("catalog_manufacturer_unresolved")
    if not any(
        row["mpn_label_matches"]
        and row["manufacturer_label_matches"]
        and row["package_label_matches"]
        for row in library
    ):
        issues.append("catalog_package_unresolved")
    if not supplier_sources:
        issues.append("exact_supplier_and_datasheet_evidence_missing")
    if conflicts:
        issues.append("supplier_physical_package_conflict")
    if not covered:
        issues.append("required_quantity_not_supported_by_observations")
    if quantity_conflict:
        issues.append("latest_supplier_quantity_conflict")
    if supplier_sources and not any(
        row["is_latest_observation"] and row["supplier"]["order_packaging"]
        for row in supplier_sources
    ):
        issues.append("supplier_order_packaging_unreported")

    return {
        "part": part,
        "status": "unresolved" if issues else "ready_for_review",
        "required_quantity": required_quantity,
        "catalog_candidates": library,
        "supplier_observations": supplier_sources,
        "conflicting_package_observations": conflicts,
        "issues": issues,
    }


def build_proposal(request, catalog, as_of):
    request = object_value(request, "request")
    revision = text_field(request, "design_revision")
    lines = [normalize_line(row) for row in array(request.get("lines"), "lines")]
    if not lines or len({row["reference"].casefold() for row in lines}) != len(lines):
        raise ValueError("Include at least one line and use unique references")

    observations = defaultdict(list)
    for row in array(request.get("observations", []), "observations"):
        source = normalize_observation(row, as_of)
        observations[part_key(source["part"])].append(source)

    required = Counter()
    for row in lines:
        required[part_key(row["part"]) + (package_key(row["part"]),)] += row["quantity"]

    proposals = []
    for row in lines:
        part = row["part"]
        key = part_key(part)
        total = required[key + (package_key(part),)]
        proposals.append(
            {
                "reference": row["reference"],
                "requested_quantity": row["quantity"],
                "primary": describe_candidate(part, total, catalog, observations[key]),
                "alternates": [
                    {
                        **alternate,
                        **describe_candidate(
                            alternate["part"],
                            row["quantity"],
                            catalog,
                            observations[part_key(alternate["part"])],
                        ),
                    }
                    for alternate in row["alternates"]
                ],
            }
        )
    return {
        "schema_version": 1,
        "status": "pending_human_review",
        "design_revision": revision,
        "as_of": as_of.isoformat(),
        "observation_scope": "Historical supplier quantities supplied in the request",
        "lines": proposals,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("catalog", type=Path, help="Path to ChilaBoard CSV")
    parser.add_argument(
        "request", type=Path, help="Local part request and source observations"
    )
    parser.add_argument("--sha256", help="Expected ChilaBoard catalog SHA-256")
    parser.add_argument("--as-of", default=datetime.now(UTC).date().isoformat())
    args = parser.parse_args()
    try:
        payload = args.catalog.read_bytes()
        fingerprint = hashlib.sha256(payload).hexdigest()
        if args.sha256 and args.sha256.casefold() != fingerprint:
            raise ValueError("The catalog SHA-256 does not match the expected value")
        catalog, encoding, rejected = load_catalog(payload)
        request = args.request.read_bytes()
        proposal = build_proposal(
            json.loads(request), catalog, calendar_date(args.as_of)
        )
    except (OSError, ValueError, csv.Error) as error:
        parser.error(str(error))
    proposal["request_sha256"] = hashlib.sha256(request).hexdigest()
    proposal["catalog"] = {
        "filename": args.catalog.name,
        "sha256": fingerprint,
        "encoding": encoding,
        "catalog_records": len(catalog),
        "rejected_source_lines": rejected,
    }
    print(json.dumps(proposal, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
