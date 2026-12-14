"""Read a local Board Factory benchmark report in Streamlit."""

import json
import sys
from pathlib import Path

import streamlit as st

MAX_REPORT_BYTES = 4 * 1024 * 1024
MAX_CASES = 10_000
SPLITS = {"development": "Development", "held_out": "Held-out prompts"}
TIMINGS = {
    "minimum_ms": "Minimum",
    "median_ms": "Median",
    "p95_ms": "95th percentile",
    "maximum_ms": "Maximum",
}
STATUSES = {
    "passed": "Passed",
    "failed": "Failed",
    "pending": "Pending",
    "evaluated": "Evaluated",
    "not_provided": "Not provided",
}
SUMMARY = ("cases", "passed", "failed", "false_acceptances")


def _count(value):
    return type(value) is int and 0 <= value <= MAX_CASES


def _case(row):
    return (
        isinstance(row, dict)
        and all(
            isinstance(row.get(key), str) and 0 < len(row[key]) <= 128
            for key in ("case_id", "expected_status", "actual_status")
        )
        and row.get("split") in SPLITS
        and type(row.get("passed")) is bool
        and type(row.get("deterministic")) is bool
    )


def read_report(payload):
    if len(payload) > MAX_REPORT_BYTES:
        raise ValueError("Choose a benchmark report smaller than 4 MiB.")
    try:
        report = json.loads(payload)
        intake = report["intake"]
        rows = intake["results"]
        splits = intake["splits"]
        summary = [intake[key] for key in SUMMARY]
        timing = [intake["timing"][key] for key in TIMINGS]
        if (
            type(report["schema_version"]) is int
            and report["schema_version"] == 1
            and report["engineering_approved"] is False
            and intake["status"] in ("passed", "failed")
            and report["packages"]["status"] in ("passed", "not_provided")
            and report["physical_feedback"]["status"] in ("pending", "evaluated")
            and all(_count(value) for value in summary)
            and intake["passed"] + intake["failed"] == intake["cases"]
            and isinstance(splits, dict)
            and all(
                name in SPLITS
                and _count(value["cases"])
                and _count(value["passed"])
                and value["passed"] <= value["cases"]
                for name, value in splits.items()
            )
            and all(
                type(value) in (float, int) and 0 <= value <= 1e15 for value in timing
            )
            and isinstance(rows, list)
            and len(rows) == intake["cases"]
            and all(_case(row) for row in rows)
        ):
            return report
    except (ValueError, KeyError, TypeError, RecursionError):
        pass
    raise ValueError(
        "Choose a valid version 1 Board Factory engineering benchmark report."
    )


def render(report):
    intake = report["intake"]
    for column, key in zip(st.columns(len(SUMMARY)), SUMMARY, strict=True):
        column.metric(key.replace("_", " ").capitalize(), intake[key])

    checks = [
        ("Intake benchmark", intake["status"]),
        ("Package verification", report["packages"]["status"]),
        ("Physical feedback", report["physical_feedback"]["status"]),
    ]
    for column, (label, status) in zip(st.columns(len(checks)), checks, strict=True):
        column.metric(label, STATUSES[status])
    st.caption(
        "Held-out prompts are software benchmark cases. Engineering approval is pending."
    )

    st.header("Prompt cases")
    split = st.selectbox("Dataset split", ["All cases", *SPLITS.values()])
    failed_only = st.checkbox("Only failed cases")
    visible = [
        {
            "Case": row["case_id"],
            "Dataset split": SPLITS[row["split"]],
            "Expected": row["expected_status"],
            "Observed": row["actual_status"],
            "Result": "Passed" if row["passed"] else "Failed",
            "Deterministic": "Yes" if row["deterministic"] else "No",
        }
        for row in intake["results"]
        if (split == "All cases" or split == SPLITS[row["split"]])
        and (not failed_only or not row["passed"])
    ]
    if visible:
        st.dataframe(visible, hide_index=True)
    else:
        st.info("No cases match these filters.")

    with st.expander("Split totals and timing"):
        for name, split_result in intake["splits"].items():
            st.text(
                f"{SPLITS[name]} · {split_result['passed']} of {split_result['cases']} passed"
            )
        for key, label in TIMINGS.items():
            st.text(f"{label} · {intake['timing'][key]:.3f} ms")


def main(args):
    st.set_page_config(page_title="Engineering benchmark", layout="wide")
    st.title("Engineering benchmark")
    if len(args) > 1:
        st.error("Provide one local JSON report path or choose a file in the viewer.")
        return
    try:
        if args:
            path = Path(args[0])
            if not path.is_file():
                raise OSError
            with path.open("rb") as source:
                report = read_report(source.read(MAX_REPORT_BYTES + 1))
        else:
            upload = st.file_uploader(
                "Choose a local Board Factory report", type="json", max_upload_size=4
            )
            if upload is None:
                return
            report = read_report(upload.getvalue())
    except OSError:
        st.error("The selected report could not be opened.")
        return
    except ValueError as error:
        st.error(str(error))
        return
    render(report)


if __name__ == "__main__":
    main(sys.argv[1:])
