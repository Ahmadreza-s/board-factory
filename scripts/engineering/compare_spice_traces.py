"""Compare single-trace ngspice wrdata and LTspice text exports."""

import argparse
import hashlib
import json
import math
import sys
from bisect import bisect_left
from pathlib import Path, PurePosixPath
from zipfile import BadZipFile, ZipFile


def read_trace(data, label, axis):
    encoding = "utf-16" if data.startswith((b"\xff\xfe", b"\xfe\xff")) else "utf-8-sig"
    x_values, samples = [], []
    has_header = False
    for line_number, line in enumerate(data.decode(encoding).splitlines(), 1):
        parts = line.split()
        if not parts or line.lstrip().startswith(("#", ";")):
            continue
        if len(parts) != 2:
            raise ValueError(
                f"{label}:{line_number} requires one axis and one scalar trace"
            )
        if not x_values and not has_header and parts[0].casefold() == axis:
            has_header = True
            continue
        try:
            x, value = map(float, parts)
        except ValueError as exc:
            raise ValueError(
                f"{label}:{line_number} contains non-numeric data"
            ) from exc
        if not math.isfinite(x) or not math.isfinite(value):
            raise ValueError(f"{label}:{line_number} contains non-finite data")
        if x_values and x <= x_values[-1]:
            raise ValueError(f"{label}:{line_number} axis must strictly increase")
        x_values.append(x)
        samples.append(value)
    if len(x_values) < 2:
        raise ValueError(f"{label} requires at least two samples")
    return x_values, samples


def interpolate(trace, x):
    x_values, values = trace
    index = bisect_left(x_values, x)
    if index < len(x_values) and x_values[index] == x:
        return values[index]
    fraction = (x - x_values[index - 1]) / (x_values[index] - x_values[index - 1])
    return (1 - fraction) * values[index - 1] + fraction * values[index]


def compare(reference, candidate, start, stop, absolute, relative):
    reference_x, reference_y = reference
    candidate_x, _ = candidate
    start = reference_x[0] if start is None else start
    stop = reference_x[-1] if stop is None else stop
    if not all(map(math.isfinite, (start, stop, absolute, relative))):
        raise ValueError("Window bounds and tolerances must be finite")
    if start >= stop or absolute < 0 or relative < 0:
        raise ValueError("Use an increasing window and non-negative tolerances")
    if start < max(reference_x[0], candidate_x[0]) or stop > min(
        reference_x[-1], candidate_x[-1]
    ):
        raise ValueError("Both traces must cover the entire comparison window")

    samples = {start, stop}
    samples.update(x for x in reference_x if start < x < stop)
    samples.update(x for x in candidate_x if start < x < stop)
    # The relative allowance changes slope at reference zero crossings.
    for left, right, y_left, y_right in zip(
        reference_x[:-1],
        reference_x[1:],
        reference_y[:-1],
        reference_y[1:],
        strict=True,
    ):
        if relative and ((y_left < 0 < y_right) or (y_right < 0 < y_left)):
            scale = max(abs(y_left), abs(y_right))
            low, high = y_left / scale, y_right / scale
            zero = left + (right - left) * low / (low - high)
            if start < zero < stop:
                samples.add(zero)

    errors = []
    outside_tolerance = 0
    greatest_error = {"absolute_error": -1.0}
    first_violation = None
    for x in sorted(samples):
        expected, observed = interpolate(reference, x), interpolate(candidate, x)
        error = abs(expected - observed)
        allowance = absolute + relative * abs(expected)
        if not math.isfinite(error) or not math.isfinite(allowance):
            raise ValueError("Trace difference or tolerance exceeds numeric range")
        errors.append(error)
        point = {
            "axis_value": x,
            "ngspice": expected,
            "comparison": observed,
            "absolute_error": error,
            "allowed_absolute_error": allowance,
        }
        if error > allowance:
            outside_tolerance += 1
            if first_violation is None:
                first_violation = point
        if error > greatest_error["absolute_error"]:
            greatest_error = point
    # Scale before squaring so valid large samples cannot overflow the RMSE.
    peak = max(errors)
    rms = (
        peak * math.sqrt(math.fsum((x / peak) ** 2 for x in errors) / len(errors))
        if peak
        else 0.0
    )
    return {
        "status": "fail" if outside_tolerance else "pass",
        "comparison_window": [start, stop],
        "absolute_tolerance": absolute,
        "relative_tolerance": relative,
        "interpolation": "piecewise_linear_at_both_grids",
        "sample_count": len(samples),
        "samples_outside_tolerance": outside_tolerance,
        "sample_rmse": rms,
        "greatest_absolute_error": greatest_error,
        "first_tolerance_violation": first_violation,
    }


def reviewed_trace(args):
    service = Path(__file__).resolve().parents[2] / "services" / "engineering"
    sys.path.insert(0, str(service))
    from board_engineering.review import validate_review_zip

    trace_path = PurePosixPath(args.review_trace)
    if trace_path.parent != PurePosixPath("simulation") or trace_path.suffix != ".tsv":
        raise ValueError("Select a simulation/*.tsv entry from the review ZIP")
    review = validate_review_zip(
        args.review_zip,
        expected_zip_sha256=args.expected_zip_sha256,
        expected_revision=args.expected_revision,
        expected_input_hash=args.expected_input_hash,
    )
    with args.review_zip.open("rb") as source:
        if (
            hashlib.file_digest(source, "sha256").hexdigest()
            != args.expected_zip_sha256
        ):
            raise ValueError("Review ZIP changed after verification")
        source.seek(0)
        with ZipFile(source) as archive:
            data = archive.read(trace_path.as_posix())
        source.seek(0)
        if (
            hashlib.file_digest(source, "sha256").hexdigest()
            != args.expected_zip_sha256
        ):
            raise ValueError("Review ZIP changed while reading the trace")
    return data, f"{args.review_zip}!/{trace_path}", review


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    baseline = parser.add_mutually_exclusive_group(required=True)
    baseline.add_argument("--ngspice", type=Path, help="Native two-column wrdata text")
    baseline.add_argument(
        "--review-zip", type=Path, help="Verified Board Factory review ZIP"
    )
    parser.add_argument(
        "--review-trace", help="simulation/*.tsv path in the review ZIP"
    )
    parser.add_argument("--expected-zip-sha256")
    parser.add_argument("--expected-revision")
    parser.add_argument("--expected-input-hash")
    candidate = parser.add_mutually_exclusive_group(required=True)
    candidate.add_argument(
        "--ltspice", type=Path, help="LTspice two-column text export"
    )
    candidate.add_argument(
        "--analytical-fixture", type=Path, help="Synthetic comparison trace"
    )
    parser.add_argument(
        "--quantity", required=True, help="Trace name and unit, e.g. 'V(bus) [V]'"
    )
    parser.add_argument("--axis", choices=("time", "frequency"), default="time")
    parser.add_argument("--start", type=float)
    parser.add_argument("--stop", type=float)
    parser.add_argument("--absolute-tolerance", type=float, required=True)
    parser.add_argument(
        "--relative-tolerance",
        type=float,
        default=0.0,
        help="Fraction of reference magnitude",
    )
    parser.add_argument(
        "--output", type=Path, help="Write the JSON report to a new file"
    )
    args = parser.parse_args(argv)
    if args.review_zip and not (args.review_trace and args.expected_zip_sha256):
        parser.error("--review-zip needs --review-trace and --expected-zip-sha256")
    if args.ngspice and any(
        (
            args.review_trace,
            args.expected_zip_sha256,
            args.expected_revision,
            args.expected_input_hash,
        )
    ):
        parser.error("Review package options require --review-zip")
    try:
        if args.review_zip:
            baseline_data, baseline_label, review = reviewed_trace(args)
        else:
            baseline_data, baseline_label, review = (
                args.ngspice.read_bytes(),
                str(args.ngspice),
                None,
            )
        candidate_path = args.ltspice or args.analytical_fixture
        candidate_data = candidate_path.read_bytes()
        result = compare(
            read_trace(baseline_data, baseline_label, args.axis),
            read_trace(candidate_data, str(candidate_path), args.axis),
            args.start,
            args.stop,
            args.absolute_tolerance,
            args.relative_tolerance,
        )
        result.update(
            quantity=args.quantity,
            axis=args.axis,
            comparison_kind="supplied_ltspice_export"
            if args.ltspice
            else "analytical_fixture",
            ngspice={
                "source": baseline_label,
                "sha256": hashlib.sha256(baseline_data).hexdigest(),
            },
            candidate={
                "source": str(candidate_path),
                "sha256": hashlib.sha256(candidate_data).hexdigest(),
            },
        )
        if review is not None:
            result["review_package"] = review
        evidence = json.dumps(result, indent=2, allow_nan=False) + "\n"
        if args.output:
            with args.output.open("x", encoding="utf-8") as output:
                output.write(evidence)
        else:
            print(evidence, end="")
    except (OSError, ValueError, BadZipFile, KeyError) as error:
        parser.error(str(error))
    return int(result["status"] == "fail")


if __name__ == "__main__":
    sys.exit(main())
