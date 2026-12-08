"""Deterministic requirement coverage; prose cannot declare a check passed."""

import math


def requirement_coverage(design, stages, job):
    native = stages["native_design"]
    if native["erc"]["errors"] or native["drc"]["errors"]:
        raise ValueError("Native errors remain")
    for name in ("simulation", "firmware", "mechanics"):
        if stages[name].get("status") != "passed":
            raise ValueError(f"Missing successful {name} evidence")
    values = {
        "REQ-NATIVE": native["erc"]["errors"] + native["drc"]["errors"],
        "REQ-RC": stages["simulation"]["measured_cutoff_hz"],
        "REQ-FW": stages["firmware"]["binary_bytes"],
        "REQ-FIT": stages["mechanics"]["board_tray_interference_mm3"],
    }
    coverage = []
    for requirement in design["requirements"]:
        physical = (
            requirement["id"] == "REQ-PHYSICAL"
            and requirement["acceptance"] == "physical_test"
        )
        value = None if physical else values.get(requirement["id"])
        if not physical:
            low, high = requirement["minimum"], requirement["maximum"]
            if (
                value is None
                or not math.isfinite(value)
                or (low is not None and value < low)
                or (high is not None and value > high)
            ):
                raise ValueError(
                    f"Requirement {requirement['id']} lacks evidence within its limits"
                )
        coverage.append(
            {
                "requirement_id": requirement["id"],
                "tests": requirement["test_ids"],
                "status": "pending" if physical else "passed",
                "observed": value,
                "unit": requirement["unit"],
                "input_hash": job["input_hash"],
                "attempt_id": job["attempt_id"],
            }
        )
    return coverage
