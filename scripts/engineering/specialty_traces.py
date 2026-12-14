"""Strict normalization and independent expectations for the specialty reference models."""

import cmath
import csv
import io
import math
from pathlib import Path

TRACE_LIMIT = 4 * 1024 * 1024
PORT_ORDER = ("s11", "s21", "s12", "s22")
RF_FREQUENCIES_HZ = tuple(step * 100_000_000 for step in range(1, 11))
REFERENCE_OHM = 50
STEP_AT_S = 0.001
STOP_AT_S = 0.016
TAU_S = 0.002
TIME_ABS_TOL = 0.003
TRANSMISSION_ABS_TOL = 0.001
TIME_SCALE = {"simulink": 0.8, "simscape-electrical": 1.0}
FREQUENCY_UNIT = {"HZ": 1, "KHZ": 1000, "MHZ": 1000000, "GHZ": 1000000000}


def read_bounded(path: Path) -> bytes:
    if not path.is_file():
        raise ValueError(f"{path.name} must be a regular file")
    with path.open("rb") as handle:
        raw = handle.read(TRACE_LIMIT + 1)
    if not raw or len(raw) > TRACE_LIMIT:
        raise ValueError(f"{path.name} is empty or exceeds {TRACE_LIMIT} bytes")
    return raw


def numbers(parts):
    values = tuple(map(float, parts))
    if not all(map(math.isfinite, values)):
        raise ValueError("Nonfinite values are outside the reference evidence format")
    return values


def increasing(samples, label):
    if len(samples) < 2 or any(
        previous[0] >= current[0]
        for previous, current in zip(samples, samples[1:])  # noqa: RUF007 - Python 3.9
    ):
        raise ValueError(
            f"Provide at least two strictly increasing {label} observations"
        )
    return samples


def read_time_csv(raw):
    reader = csv.reader(io.StringIO(raw.decode("utf-8-sig")), strict=True)
    header = next(reader, None)
    if header != ["time_s", "value"]:
        raise ValueError("CSV header must be time_s,value")
    rows = []
    for fields in reader:
        if len(fields) != 2:
            raise ValueError("Each time observation needs two numeric fields")
        time, value = numbers(fields)
        if time < 0:
            raise ValueError("Simulation time must be nonnegative")
        rows.append((time, value))
    return increasing(rows, "time")


def complex_pair(first, second, encoding):
    if encoding == "RI":
        return complex(first, second)
    if encoding == "MA" and first < 0:
        raise ValueError("Touchstone magnitudes must be nonnegative")
    amplitude = first if encoding == "MA" else 10 ** (first / 20)
    return cmath.rect(amplitude, math.radians(second))


def read_touchstone(raw):
    settings = None
    fields = []
    rows = []
    for line in raw.decode("utf-8-sig").splitlines():
        body = line.partition("!")[0].strip()
        if not body:
            continue
        if body.startswith("#"):
            option = body[1:].upper().split()
            if (
                settings is not None
                or len(option) != 5
                or option[0] not in FREQUENCY_UNIT
                or option[1] != "S"
                or option[2] not in {"RI", "MA", "DB"}
                or option[3] != "R"
            ):
                raise ValueError(
                    "Expected one Touchstone 1.x option line: # Hz S RI R 50"
                )
            (impedance,) = numbers(option[-1:])
            if impedance != REFERENCE_OHM:
                raise ValueError(
                    "The fixed ADS reference requires 50 ohm Touchstone data"
                )
            settings = (FREQUENCY_UNIT[option[0]], option[2])
            continue
        if settings is None or body.startswith("["):
            raise ValueError("Expected explicit Touchstone 1.x two-port data")
        fields.extend(body.split())
        while len(fields) >= 9:
            frequency, *pairs = numbers(fields[:9])
            del fields[:9]
            frequency *= settings[0]
            if not math.isfinite(frequency) or frequency <= 0:
                raise ValueError("RF frequencies must be positive and finite")
            values = tuple(
                complex_pair(pairs[index], pairs[index + 1], settings[1])
                for index in range(0, 8, 2)
            )
            rows.append((frequency, values))
    if fields:
        raise ValueError("Incomplete Touchstone two-port record")
    return increasing(rows, "frequency")


def control_reference(engine, time):
    return -TIME_SCALE[engine] * math.expm1(-max(0, time - STEP_AT_S) / TAU_S)


def rf_reference(frequency):
    series = complex(20, math.tau * frequency * 10e-9)
    denominator = 2 * REFERENCE_OHM + series
    reflection = series / denominator
    transmission = 2 * REFERENCE_OHM / denominator
    return reflection, transmission, transmission, reflection


def reference_trace(engine):
    if engine == "ads":
        lines = [
            "! Synthetic closed-form series R-L two-port, not ADS output",
            "# Hz S RI R 50",
        ]
        for frequency in RF_FREQUENCIES_HZ:
            pairs = (
                coordinate
                for value in rf_reference(frequency)
                for coordinate in (value.real, value.imag)
            )
            lines.append(" ".join(f"{value:.16g}" for value in (frequency, *pairs)))
    else:
        lines = ["time_s,value"]
        for tick in range(161):
            time = tick / 10000
            lines.append(f"{time:.16g},{control_reference(engine, time):.16g}")
    return ("\n".join(lines) + "\n").encode("ascii")


def verify_trace(engine, raw):
    if engine == "ads":
        samples = read_touchstone(raw)
        columns = [
            "frequency_hz",
            *(f"{name}_{part}" for name in PORT_ORDER for part in ("re", "im")),
        ]
        rows = [
            [
                frequency,
                *(
                    component
                    for value in values
                    for component in (value.real, value.imag)
                ),
            ]
            for frequency, values in samples
        ]
        coverage = len(samples) == len(RF_FREQUENCIES_HZ) and all(
            abs(actual[0] - expected) <= 1
            for actual, expected in zip(samples, RF_FREQUENCIES_HZ)
        )
        max_error = max(
            abs(actual - expected)
            for frequency, values in samples
            for actual, expected in zip(values, rf_reference(frequency))
        )
        tolerance = TRANSMISSION_ABS_TOL
        metrics = {
            "reference_impedance_ohm": REFERENCE_OHM,
            "reciprocity_max_error": max(
                abs(values[1] - values[2]) for _, values in samples
            ),
            "covered_range_hz": [samples[0][0], samples[-1][0]],
        }
    else:
        samples = read_time_csv(raw)
        columns = [
            "time_s",
            "output_v" if engine == "simscape-electrical" else "output_fraction",
        ]
        rows = [list(row) for row in samples]
        max_interval = max(
            second[0] - first[0]
            for first, second in zip(samples, samples[1:])  # noqa: RUF007 - Python 3.9
        )
        coverage = (
            abs(samples[0][0]) <= 1e-10
            and abs(samples[-1][0] - STOP_AT_S) <= 1e-8
            and max_interval <= 0.001 + 1e-10
        )
        max_error = max(
            abs(value - control_reference(engine, time)) for time, value in samples
        )
        tolerance = TIME_ABS_TOL
        metrics = {
            "step_at_s": STEP_AT_S,
            "expected_time_constant_s": TAU_S,
            "largest_sample_interval_s": max_interval,
            "observed_final_value": samples[-1][1],
            "expected_final_value": control_reference(engine, STOP_AT_S),
        }
    return {
        "status": "passed" if coverage and max_error <= tolerance else "failed",
        "check": {
            "points": len(rows),
            "sweep_coverage": coverage,
            "max_absolute_error": max_error,
            "absolute_tolerance": tolerance,
            **metrics,
        },
        "trace": {"columns": columns, "rows": rows},
    }
