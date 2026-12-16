#!/usr/bin/env python3
"""Create source-bound procurement candidates from actual native board references.

No CAD part is silently promoted, no stock/price is invented, and external custom
assemblies are not counted as known physical bank components.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
import math
import re
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PROJECT = ROOT / "engineering/projects/neo-reference"
OUTPUT_NAMES = ("bom.json", "bom.csv", "external-assemblies.csv", "README.md")


def sha(data):
    return hashlib.sha256(data).hexdigest()


def file_identity(path, root=ROOT):
    data = path.read_bytes()
    return {
        "path": path.relative_to(root).as_posix(),
        "bytes": len(data),
        "sha256": sha(data),
    }


def json_bytes(value):
    return (
        json.dumps(value, indent=2, ensure_ascii=False, allow_nan=False) + "\n"
    ).encode()


def verify_inputs(inputs, root=ROOT):
    for item in inputs:
        path = root / item["path"]
        if not path.is_file() or file_identity(path, root) != item:
            raise ValueError(
                "Procurement source changed during evaluation: " + item["path"]
            )


def safe_file(root, project, name):
    if (
        not isinstance(name, str)
        or not name
        or Path(name).is_absolute()
        or "\\" in name
    ):
        raise ValueError("Invalid native source path")
    if any(part in ("", ".", "..") for part in name.split("/")):
        raise ValueError("Native source traversal is forbidden")
    lexical = root / name
    current = root
    for part in lexical.relative_to(root).parts:
        current /= part
        if current.is_symlink():
            raise ValueError("Native source links are forbidden")
    path = lexical.resolve()
    if not path.is_relative_to(project.resolve()) or not path.is_file():
        raise ValueError("Native source escapes reference project or is absent")
    return path


def validate_catalog(catalog):
    if catalog.get("schema_version") != 1:
        raise ValueError("Unsupported procurement catalog")
    sources = {item["id"] for item in catalog["sources"]}
    if len(sources) != len(catalog["sources"]):
        raise ValueError("Duplicate catalog source identity")
    parts = {item["id"]: item for item in catalog["parts"]}
    if len(parts) != len(catalog["parts"]):
        raise ValueError("Duplicate catalog part identity")
    for item in parts.values():
        if not item["mpn"] or not set(item["source_ids"]) <= sources:
            raise ValueError("A candidate lacks its primary evidence")
    for source in catalog["sources"]:
        digest, size = source.get("download_sha256"), source.get("download_bytes")
        if digest is not None and (
            not re.fullmatch("[a-f0-9]{64}", digest)
            or not isinstance(size, int)
            or size <= 0
        ):
            raise ValueError("Invalid primary document byte identity")
        if digest is None and size is not None:
            raise ValueError(
                "Unavailable vendor binaries cannot have invented byte identities"
            )
    reviews = catalog.get("capacitor_bank_reviews", [])
    if len({item["id"] for item in reviews}) != len(reviews):
        raise ValueError("Duplicate capacitor-bank review identity")
    reviewed = set()
    for item in reviews:
        if (
            not set(item["source_ids"]) <= sources
            or not set(item["geometry_example_ids"]) <= parts.keys()
        ):
            raise ValueError("A capacitor-bank review lacks its primary evidence")
        for example in item["geometry_example_ids"]:
            if (
                parts[example].get("selected_for_design") is not False
                or parts[example].get("bank_qualified") is not False
            ):
                raise ValueError("A geometry example cannot be a qualified bank")
        for reference in item["references"]:
            identity = (item["board_id"], reference)
            if identity in reviewed:
                raise ValueError("Duplicate capacitor-bank reference review")
            reviewed.add(identity)
    metric_inputs = catalog.get("engineering_metric_inputs", [])
    if len({item["id"] for item in metric_inputs}) != len(metric_inputs):
        raise ValueError("Duplicate engineering metric identity")
    review_ids = {item["id"] for item in reviews}
    if any(item["review_id"] not in review_ids for item in metric_inputs):
        raise ValueError("Engineering metric lacks its assembly review")
    return parts


def capacitor_stress_screens(spec):
    """Independent electrical screens, never capacitor qualification or a BOM count."""
    if not {"ratings", "buses", "stages"} <= spec.keys():
        return []
    ratings, buses = spec["ratings"], spec["buses"]
    boost = next(stage for stage in spec["stages"] if stage["id"] == "mppt-boost")
    voltage = buses["lv"]["nominal_v"]
    efficiency = boost["model_efficiency_assumption"]
    current = ratings["pv_channel_operating_current_max_a"]
    # This equal-power point is illustrative. It is not the firmware channel limit
    # or a claim that the AC output rating equals the upstream DC power budget.
    illustrative_power = ratings["maximum_output_power_w"] / ratings["pv_channels"]
    transition = illustrative_power / (efficiency * current)
    corners = [("minimum_pv_voltage", ratings["pv_operating_voltage_min_v"])]
    if (
        ratings["pv_operating_voltage_min_v"]
        <= transition
        <= ratings["pv_operating_voltage_max_v"]
    ):
        corners.append(("illustrative_equal_output_power", transition))
    points = []
    for label, vin in corners:
        duty = 1 - vin / voltage
        iout = efficiency * vin * current / voltage
        ripple_pp = (
            vin * duty / (boost["inductance_h"] * boost["switching_frequency_hz"])
        )
        baseline = iout * math.sqrt(duty / (1 - duty))
        points.append(
            {
                "id": label,
                "input_voltage_v": vin,
                "input_current_a": current,
                "output_voltage_v": voltage,
                "assumed_efficiency": efficiency,
                "output_power_w": iout * voltage,
                "duty": duty,
                "inductor_ripple_peak_to_peak_a": ripple_pp,
                "input_capacitor_triangle_rms_a": ripple_pp / math.sqrt(12),
                "output_capacitor_rectangular_rms_a": baseline,
                "output_capacitor_with_triangle_rms_a": math.sqrt(
                    baseline**2 + (1 - duty) * ripple_pp**2 / 12
                ),
            }
        )
    hv = buses["hv"]
    budget = hv.get("ripple_power_budget_w", ratings["maximum_output_power_w"])
    return [
        {
            "id": "boost_standalone_ccm_ripple",
            "status": "analytical_screen_not_bank_qualification",
            "source_ids": ["ti-boost-cap-current"],
            "equation": "Icout_rms^2=Iout^2*D/(1-D)+(1-D)*delta_IL_pp^2/12; Icin_rms=delta_IL_pp/sqrt(12)",
            "points": points,
            "conditions": [
                "Ideal CCM, resistive or constant output load, nominal bus, estimated efficiency and unsaturated nominal inductance. No actual current-sharing or temperature evidence.",
                "The equal-power point is illustrative, not an actual firmware channel-power limit or the upstream DC budget for the AC rating.",
                "Input cable/control transients and switching-edge currents are absent. Four-channel interleaving and local/shared bank redistribution are not assumed.",
                "A stiff output-voltage simulation boundary cannot qualify the real capacitor current.",
            ],
        },
        {
            "id": "hv_single_phase_line_ripple",
            "status": "analytical_screen_not_bank_qualification",
            "equation": "Ibank_2f_rms=P_ripple/(sqrt(2)*Vdc)",
            "ripple_power_budget_w": budget,
            "nominal_dc_voltage_v": hv["nominal_v"],
            "line_component_rms_a_at_nominal_v": budget
            / (math.sqrt(2) * hv["nominal_v"]),
            "ac_rating_only_baseline_rms_a": ratings["maximum_output_power_w"]
            / (math.sqrt(2) * hv["nominal_v"]),
            "conditions": [
                "Constant DC input and sinusoidal unity-power-factor single-phase output scenario; source loss-adjusted ripple budget where specified.",
                "This excludes switching ripple, ESR/ESL redistribution and temperature. Lower bus voltage raises the current.",
                "Combine spectral currents using manufacturer frequency factors and verify real current sharing, hotspot temperature, lifetime, voltage and vent clearances.",
            ],
        },
    ]


def header_candidate(part, family):
    match = re.fullmatch(
        r"Connector_PinHeader_2\.54mm:PinHeader_1x(\d{2})_P2\.54mm_Vertical",
        part["footprint"],
    )
    if not match:
        return None
    count = int(match[1])
    if not family["positions_min"] <= count <= family["positions_max"]:
        return None
    pins = [str(pin["number"]) for pin in part["pins"]]
    if set(pins) != {str(index) for index in range(1, count + 1)} or len(pins) != count:
        raise ValueError("Header candidate does not match actual symbol contact count")
    pads = {
        str(pad["number"]): pad for pad in part.get("pads", []) if pad.get("number")
    }
    if not pads:
        raise ValueError("Header candidate requires actual native pad coordinates")
    if pads:
        if set(pads) != set(pins):
            raise ValueError("Header symbol and native footprint contacts disagree")
        for index in range(1, count):
            a, b = pads[str(index)], pads[str(index + 1)]
            distance = math.hypot(a["x_mm"] - b["x_mm"], a["y_mm"] - b["y_mm"])
            if abs(distance - family["pitch_mm"]) > 0.02:
                raise ValueError("Header candidate does not match native pad pitch")
    return {
        "id": "tsw-" + str(count),
        "mpn": family["pattern"].format(positions=count),
        "manufacturer": family["manufacturer"],
        "source_ids": family["source_ids"],
    }


def choose(part, catalog, parts, known):
    original = part.get("manufacturer_part_number")
    value, footprint = part["value"], part["footprint"]
    base = value.split("/")[0].split()[0]
    result = {
        "candidate_mpn": None,
        "candidate_manufacturer": None,
        "catalog_id": None,
        "status": "unresolved_selection",
        "evidence_ids": [],
        "conditions": [],
        "candidate_promoted_to_cad": False,
    }
    if original:
        item = next((item for item in parts.values() if item["mpn"] == original), None)
        record = known.get(original)
        result.update(
            status="cad_selected_candidate"
            if record or item
            else "cad_mpn_requires_evidence_review",
            evidence_ids=["engineering:" + record["id"]]
            if record
            else item["source_ids"]
            if item
            else [],
        )
        result["conditions"] = [
            "Existing CAD MPN preserved; application, package, thermal and physical qualification are not inferred."
        ]
        if original == "74650194":
            result["conditions"].append(
                "85 A maximum at 20 C is conditional on PCB, lug and cable. All nine THR contacts require adequate current spreading; hot current, torque, fault current and system insulation remain unqualified."
            )
        if original == "MKP4O141006J00KSSD":
            result["conditions"].append(
                "The 1 uF / 1000 V example is 31.5 x 20 x 39.5 mm at 27.5 mm pitch. Its 150 V/us pulse criterion below 40 C does not qualify repetitive hot ripple current."
            )
        return result
    key = None
    if footprint == "Resistor_SMD:R_0603_1608Metric":
        key = {"10k": "r10k", "1k": "r1k", "20k": "r20k", "4.7": "r4r7"}.get(base)
        if key:
            result["status"] = "proposed_datasheet_candidate"
            result["conditions"] = [
                "Use standard0.1W/70C rating,75V maximum; apply film-temperature and PCB derating. No live lifecycle/stock check."
            ]
        if base == "4.7":
            result["status"] = "requires_gate_pulse_validation"
            result["conditions"] = [
                "Repetitive gate pulse energy, peak power and hot average dissipation must be checked;0.1W nominal is not qualification.",
                "Larger1206 candidate CRCW12064R70FKEA is0.25W/70C but requires real footprint/clearance and pulse review before substitution.",
            ]
    elif footprint == "Capacitor_SMD:C_0603_1608Metric":
        key = {"100n": "c100n", "10n": "c10n", "1u": "c1u", "4.7u": "c4u7"}.get(base)
        if key:
            result["status"] = "proposed_datasheet_candidate"
            result["conditions"] = [
                "Nominal value/package/voltage candidate only; DCbias,temperature,tolerance,aging and ESR must satisfy its actual circuit role.",
                "Manufacturer ordering suffixD and lifecycle require ordering confirmation; generic package3D is not a part-specific model.",
            ]
        if "effective" in value:
            result["status"] = "requires_effective_capacitance_review"
            result["conditions"].append(
                "Bootstrap requires at least0.7uF EFFECTIVE at12V; nominal1uF0603 does not establish that limit."
            )
        if base == "4.7u":
            result["conditions"].append(
                "Candidate usesX7S rather than an unspecified dielectric; verify regulator effective minimum and revised1.0mm maximum body height."
            )
    elif "MKDS-1,5-2-5.08" in footprint:
        if "PE / CHASSIS" in value:
            result["status"] = "requires_protective_earth_review"
            result["evidence_ids"] = ["phoenix-1715721"]
            result["conditions"] = [
                "A generic two-pole terminal does not establish a protective-earth bond. Verify the PE conductor, contact redundancy, fault-current withstand, fastener retention and chassis bonding against the actual protection design."
            ]
        elif "BIAS" in value and "18V" in value:
            key = "phoenix-generic"
            result["status"] = "proposed_datasheet_candidate"
            result["conditions"] = [
                "Candidate only for the declared18V low-current bias pair, not PV/DCpower interfaces. Actual current,wire,torque and pin dimensions still require review.",
                "A floating high-side18V supply is not SELV; harness-to-chassis insulation and common-mode spacing are separate unresolved system requirements.",
            ]
        else:
            result["status"] = "requires_power_connector_redesign"
            result["conditions"] = [
                "Stock1715721 is17.5A and400V III/2, below18A PVoperation/65Arms primary and420V nominal DCbus; its630V II/2 number cannot be substituted for an approved insulation category.",
                "Possible redesigns: one74650194 REDCUBEperpole with all9contacts and hot-current/lug/PCB verification, or1868076 32A630V III/2 with a different7.62mm footprint where current/voltage conditions permit.",
            ]
            result["evidence_ids"] = [
                "phoenix-1715721",
                "phoenix-1868076",
                "wurth-74650194",
            ]
    elif base == "470k":
        key = "r470k-hv"
        result["status"] = "requires_package_and_voltage_review"
        result["conditions"] = [
            "PR02Cu2W/500V electrical candidate;450V across470k dissipates0.431W. PR01's350V rating is insufficient.",
            "Check actualPR02body/lead bend/stand-off/courtyard and hot derating; no automatic9.9x3.6mm model match is claimed.",
        ]
    else:
        header = header_candidate(part, catalog["header_family"])
        if header:
            result.update(
                candidate_mpn=header["mpn"],
                candidate_manufacturer=header["manufacturer"],
                catalog_id=header["id"],
                status="proposed_datasheet_candidate",
                evidence_ids=header["source_ids"],
                conditions=[
                    catalog["header_family"]["scope"],
                    "Actual contact count/pitch match checked; tail,body,height,mating cable and powered-contact derating remain reviewed conditions.",
                ],
            )
    if key:
        candidate = parts[key]
        result.update(
            candidate_mpn=candidate["mpn"],
            candidate_manufacturer=candidate["manufacturer"],
            catalog_id=key,
            evidence_ids=candidate["source_ids"],
        )
    if not result["conditions"]:
        result["conditions"] = [
            "Exact physical component, package/rating and application evidence remain unselected; no fabricated MPN."
        ]
    return result


def build_report(project=PROJECT, root=ROOT, source_script=None):
    catalog_path = project / "procurement/catalog.json"
    catalog = json.loads(catalog_path.read_text())
    catalog_parts = validate_catalog(catalog)
    manifest_path = project / "cad/manifest.json"
    manifest = json.loads(manifest_path.read_text())
    spec_path, evidence_path = (
        project / "specification.json",
        project / "component-evidence.json",
    )
    specification = json.loads(spec_path.read_text())
    evidence = json.loads(evidence_path.read_text())
    known = {part["mpn"]: part for part in evidence["parts"]}
    inputs = [
        file_identity(path, root)
        for path in [
            source_script or Path(__file__).resolve(),
            catalog_path,
            manifest_path,
            spec_path,
            evidence_path,
        ]
    ]
    simulation_reviews = []
    for metric_input in catalog.get("engineering_metric_inputs", []):
        path = safe_file(root, project, metric_input["path"])
        metric = json.loads(path.read_text())
        inputs.append(file_identity(path, root))
        simulation_reviews.append(
            {
                **metric_input,
                "case_id": metric["id"],
                "status": metric["status"],
                "parameters": metric["parameters"],
                "measurement": metric["measurement"],
                "snubber": metric["metrics"]["snubber"],
                "physical_qualified": False,
            }
        )
    if manifest.get("source_spec_sha256") != sha(spec_path.read_bytes()):
        raise ValueError(
            "CAD specification identity changed; regenerate native CAD before procurement"
        )
    declared_inputs = manifest.get("input_sha256", {})
    evidence_name = evidence_path.relative_to(root).as_posix()
    if evidence_name in declared_inputs and declared_inputs[evidence_name] != sha(
        evidence_path.read_bytes()
    ):
        raise ValueError("CAD component-evidence identity changed")
    rows, external, boards = [], [], []
    bank_reviews = {
        (review["board_id"], reference): review
        for review in catalog.get("capacitor_bank_reviews", [])
        for reference in review["references"]
    }
    applicable_reviews = {}
    board_ids = set()
    for board in manifest["boards"]:
        bid, quantity = board["id"], board.get("quantity")
        if (
            bid in board_ids
            or not isinstance(quantity, int)
            or isinstance(quantity, bool)
            or quantity < 1
            or quantity > 16
        ):
            raise ValueError("Invalid board identity or physical instance count")
        board_ids.add(bid)
        path = safe_file(root, project, board["parts_path"])
        native = json.loads(path.read_text())
        inputs.append(file_identity(path, root))
        if (
            native["board_id"] != bid
            or native["quantity"] != quantity
            or native["design_revision"] != manifest["design_revision"]
        ):
            raise ValueError("Native parts identity disagrees with board manifest")
        refs = set()
        counts = Counter()
        selections = Counter()
        for part in native["parts"]:
            if part["reference"] in refs:
                raise ValueError("Duplicate placed reference on one native board")
            refs.add(part["reference"])
            if (
                part["footprint"].startswith("MountingHole:")
                or part.get("on_board") is False
            ):
                raise ValueError(
                    "Placed component list includes a mechanical or offboard artifact"
                )
            choice = choose(part, catalog, catalog_parts, known)
            row = {
                "board_id": bid,
                "board_quantity": quantity,
                "reference": part["reference"],
                "system_quantity": quantity,
                "category": part["category"],
                "value": part["value"],
                "footprint": part["footprint"],
                "original_mpn": part.get("manufacturer_part_number"),
                **choice,
            }
            rows.append(row)
            counts[part["category"]] += 1
            selections[choice["status"]] += 1
        if len(refs) != board["component_count"]:
            raise ValueError(
                "Native component count differs from actual parts inventory"
            )
        for item in native.get("external_components", []):
            if item["reference"] in refs:
                raise ValueError("Duplicate placed or external native reference")
            refs.add(item["reference"])
            if (
                item.get("footprint")
                or item.get("cached_footprint")
                or item.get("package_models")
                or item.get("physical_pin_map")
                or item.get("on_board") is True
                or item.get("physical_part_quantity") is not None
            ):
                raise ValueError(
                    "External logical assembly was given an unqualified physical footprint"
                )
            review = bank_reviews.get((bid, item["reference"]))
            if review:
                applicable_reviews[review["id"]] = review
            external.append(
                {
                    "board_id": bid,
                    "board_quantity": quantity,
                    "reference": item["reference"],
                    "value": item["value"],
                    "category": item.get("category", "unclassified"),
                    "footprint": "",
                    "original_mpn": item.get("manufacturer_part_number"),
                    "candidate_mpn": None,
                    "system_logical_instances": quantity,
                    "physical_part_quantity": None,
                    "status": "external_assembly_unselected",
                    "engineering_review_id": review["id"] if review else None,
                    "evidence_ids": review["source_ids"] if review else [],
                    "conditions": [
                        "Logical assembly instance is not a known winding,bank,wire or purchased component count."
                    ]
                    + (review["conditions"] if review else []),
                }
            )
        boards.append(
            {
                "id": bid,
                "quantity": quantity,
                "component_count_per_board": len(native["parts"]),
                "placed_system_quantity": len(native["parts"]) * quantity,
                "logical_external_assemblies_per_board": len(
                    native.get("external_components", [])
                ),
                "categories": [
                    {
                        "category": key,
                        "per_board": value,
                        "system_quantity": value * quantity,
                    }
                    for key, value in sorted(counts.items())
                ],
                "selection_counts_per_board": dict(sorted(selections.items())),
                "mounting_features_excluded": board.get("counts", {}).get(
                    "mounting_features", 0
                )
                * quantity,
            }
        )
    category_counts, status_counts = Counter(), Counter()
    for row in rows:
        category_counts[row["category"]] += row["system_quantity"]
        status_counts[row["status"]] += row["system_quantity"]
    external_categories = Counter()
    for row in external:
        external_categories[row["category"]] += row["system_logical_instances"]
    example_ids = {
        identifier
        for review in applicable_reviews.values()
        for identifier in review["geometry_example_ids"]
    }
    verify_inputs(inputs, root)
    return {
        "schema_version": 1,
        "kind": "independent_reference_procurement_candidates",
        "status": "partial",
        "design_revision": manifest["design_revision"],
        "python_version": sys.version.split()[0],
        "inputs": inputs,
        "boards": boards,
        "rows": rows,
        "external_assemblies": external,
        "engineering_reviews": {
            "capacitor_banks": list(applicable_reviews.values()),
            "capacitor_geometry_examples": [
                catalog_parts[identifier] for identifier in sorted(example_ids)
            ],
            "capacitor_stress_screens": capacitor_stress_screens(specification),
            "source_bound_simulation_reviews": simulation_reviews,
        },
        "system": {
            "board_instances": sum(board["quantity"] for board in boards),
            "placed_component_count": sum(row["system_quantity"] for row in rows),
            "unique_board_references": len(rows),
            "categories": dict(sorted(category_counts.items())),
            "selection_counts": dict(sorted(status_counts.items())),
            "original_cad_mpn_instances": sum(
                row["system_quantity"] for row in rows if row["original_mpn"]
            ),
            "new_candidate_mpn_instances": sum(
                row["system_quantity"] for row in rows if row["candidate_mpn"]
            ),
            "mounting_features_excluded": sum(
                board["mounting_features_excluded"] for board in boards
            ),
            "logical_external_instances": sum(
                item["system_logical_instances"] for item in external
            ),
            "physical_external_component_count": None,
            "logical_external_categories": dict(sorted(external_categories.items())),
            "logical_reviewed_capacitor_bank_instances": sum(
                row["system_logical_instances"]
                for row in external
                if row["engineering_review_id"] and row["category"] == "capacitors"
            ),
        },
        "catalog_source_ids": [source["id"] for source in catalog["sources"]],
        "limitations": catalog["limitations"],
        "engineering_approved": False,
        "manufacturing_ready": False,
        "order_placed": False,
        "candidate_promotion_performed": False,
    }


def outputs(report):
    stream = io.StringIO()
    columns = [
        "board_id",
        "board_quantity",
        "reference",
        "system_quantity",
        "category",
        "value",
        "footprint",
        "original_mpn",
        "candidate_mpn",
        "candidate_manufacturer",
        "status",
        "evidence_ids",
        "conditions",
    ]
    writer = csv.DictWriter(stream, fieldnames=columns)
    writer.writeheader()
    for row in report["rows"]:
        writer.writerow(
            {
                key: "; ".join(row[key]) if isinstance(row[key], list) else row[key]
                for key in columns
            }
        )
    external_stream = io.StringIO()
    external_columns = [
        "board_id",
        "board_quantity",
        "reference",
        "category",
        "value",
        "footprint",
        "original_mpn",
        "candidate_mpn",
        "system_logical_instances",
        "physical_part_quantity",
        "status",
        "engineering_review_id",
        "evidence_ids",
        "conditions",
    ]
    external_writer = csv.DictWriter(external_stream, fieldnames=external_columns)
    external_writer.writeheader()
    for row in report["external_assemblies"]:
        external_writer.writerow(
            {
                key: "; ".join(row[key]) if isinstance(row[key], list) else row[key]
                for key in external_columns
            }
        )
    review_lines = []
    for review in report["engineering_reviews"]["capacitor_banks"]:
        review_lines.append(
            f"- {review['board_id']} {', '.join(review['references'])}: "
            + " ".join(review["conditions"])
        )
    screen_lines = []
    for screen in report["engineering_reviews"]["capacitor_stress_screens"]:
        if screen["id"] == "boost_standalone_ccm_ripple":
            for point in screen["points"]:
                screen_lines.append(
                    f"- Boost {point['id']}: {point['input_voltage_v']:.3f} V, "
                    f"{point['input_current_a']:.3f} A input limit, "
                    f"{point['output_power_w']:.3f} W estimated output. "
                    f"Output capacitor rectangular-current RMS {point['output_capacitor_rectangular_rms_a']:.3f} A, "
                    f"with nominal inductor triangle {point['output_capacitor_with_triangle_rms_a']:.3f} A. "
                    f"Input capacitor triangle RMS is separately {point['input_capacitor_triangle_rms_a']:.3f} A."
                )
        else:
            screen_lines.append(
                f"- Single-phase HV link: {screen['ripple_power_budget_w']:.3f} W "
                f"ripple-power scenario, {screen['nominal_dc_voltage_v']:.1f} V "
                f"nominal bus, {screen['line_component_rms_a_at_nominal_v']:.3f} A "
                "aggregate line-frequency component before switching ripple."
            )
    for review in report["engineering_reviews"]["source_bound_simulation_reviews"]:
        snubber = review["snubber"]
        screen_lines.append(
            f"- Selected RC case {review['case_id']}: "
            f"R={snubber['resistance_ohm']:.3f} ohm, "
            f"C={snubber['capacitance_f'] * 1e12:.3f} pF; "
            f"resistor average {snubber['average_resistor_power_w']:.3f} W, "
            f"peak {snubber['peak_resistor_power_w']:.3f} W, "
            f"maximum captured reversal energy {snubber['maximum_energy_per_polarity_reversal_j'] * 1e6:.3f} uJ. "
            "These source-bound model measurements require a real thermal/pulse assembly; other cases can control other stresses."
        )
    bank_review = (
        "\n".join(review_lines)
        or "No reviewed bank reference occurs in this inventory."
    )
    stress_review = (
        "\n".join(screen_lines) or "No source-bound power-stage screen is available."
    )
    system = report["system"]
    readme = f"""# Independent reference procurement review

Status: partial; no procurement release, component purchase or manufacturing approval.

This inventory comes from actual native CAD references at `{report["design_revision"]}`. It contains {system["placed_component_count"]} placed component instances across {system["board_instances"]} PCB instances, excluding {system["mounting_features_excluded"]} mounting features. {system["original_cad_mpn_instances"]} instances already have CAD MPNs; {system["new_candidate_mpn_instances"]} additional instances have a separately recorded datasheet-backed candidate. Candidate names do not overwrite native CAD and are not qualified substitutions.

`bom.csv` and `bom.json` preserve per-board references, system multiplicity, original MPNs, candidate MPNs, evidence and unresolved conditions. `catalog.json` records primary manufacturer URLs, page locators and exact source hashes where retrieval succeeded. No price, stock or current lifecycle claim is made. Original vendor documents are not republished.

The {system["logical_external_instances"]} external logical assembly instances are separate from physical purchased-part quantities. A transformer, winding or capacitor bank cannot be counted as one qualified purchased part without its construction/BOM. Its physical component quantity remains unknown.

`external-assemblies.csv` records those logical instances separately. An empty physical quantity means unknown, never zero or one. Geometry-example MPNs in `bom.json` are supporting evidence for unresolved bank design; they are not BOM selections and do not increase either native-selected or candidate-selected counts.

Important open selections include effective bootstrap capacitance, repetitive gate-resistor pulses, regulator capacitance at operating temperature, capacitor-bank ripple/ESR/life, and power terminals. Stock 1715721 has a nominal current of 17.5 A and a 400 V rating for III/2; it cannot be automatically assigned to 18 A PV, 65 Arms primary or 420 V bus interfaces. The sourced REDCUBE and larger-pitch Phoenix alternatives require actual layout, lug, wire, thermal and insulation review. WIMA DC bypass candidates likewise have real dimensions and pulse criteria; catalog pulse values do not qualify repetitive ripple current at operating temperature.

## Capacitor-bank review

{bank_review}

## Source-bound electrical screens

{stress_review}

These are analytical screens, not physical bank qualification. The illustrative equal-power boost point is not a firmware power limit or the upstream DC budget for the AC rating. Generic CCM assumptions, nominal inductance and estimated efficiency omit actual interstage current sharing, switching edges, cable effects and heating. The HV scenario assumes constant input power and a sinusoidal single-phase output. Actual capacitor spectral current, manufacturer frequency factors, ESR/ESL, hotspot temperature, lifetime, voltage margin and vent clearances remain necessary.

Reproduce with `.venv-engineering/bin/python scripts/lab/neo-reference-bom.py`; verify unchanged source/output identities with the same command plus `--check`. Source or native-part changes fail freshness rather than silently updating a reviewed inventory.
"""
    return {
        "bom.json": json_bytes(report),
        "bom.csv": stream.getvalue().encode(),
        "external-assemblies.csv": external_stream.getvalue().encode(),
        "README.md": readme.encode(),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    report = build_report()
    data = outputs(report)
    target = PROJECT / "procurement"
    if args.check:
        index = json.loads((target / "index.json").read_text())
        if (
            index["inputs"] != report["inputs"]
            or index["python_version"] != report["python_version"]
        ):
            raise ValueError("Procurement input/tool identity changed")
        expected_artifacts = [file_identity(target / name) for name in OUTPUT_NAMES]
        if index.get("artifacts") != expected_artifacts:
            raise ValueError("Procurement artifact index changed")
        for name, expected in data.items():
            if (target / name).read_bytes() != expected:
                raise ValueError("Procurement inventory/output changed: " + name)
        for item in index["artifacts"]:
            if file_identity(ROOT / item["path"]) != item:
                raise ValueError("Procurement artifact hash changed")
        print(
            "Procurement source/tool/inventory hashes verified; engineering selections remain partial."
        )
        return
    target.mkdir(parents=True, exist_ok=True)
    verify_inputs(report["inputs"])
    for name, value in data.items():
        (target / name).write_bytes(value)
    index = {
        "schema_version": 1,
        "status": "partial",
        "kind": "procurement_candidate_index",
        "design_revision": report["design_revision"],
        "python_version": report["python_version"],
        "inputs": report["inputs"],
        "system": report["system"],
        "artifacts": [file_identity(target / name) for name in OUTPUT_NAMES],
        "engineering_approved": False,
        "manufacturing_ready": False,
    }
    verify_inputs(report["inputs"])
    (target / "index.json").write_bytes(json_bytes(index))
    print(json.dumps(report["system"], indent=2))


if __name__ == "__main__":
    main()
