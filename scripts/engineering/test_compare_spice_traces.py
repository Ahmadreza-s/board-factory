import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from compare_spice_traces import compare, main, read_trace


class SpiceTraceTests(unittest.TestCase):
    def test_reads_native_and_utf16_export_with_headers(self):
        baseline = read_trace(b" 0 0\n   0.1 2e-2 \n", "ngspice", "time")
        exported = "Time\tV(out)\r\n0\t0\r\n0.1\t2e-2\r\n".encode("utf-16")
        candidate = read_trace(exported, "LTspice", "time")
        self.assertEqual(candidate, baseline)
        self.assertEqual(
            compare(baseline, candidate, None, None, 0, 0)["status"], "pass"
        )

    def test_rejects_non_numeric_repeated_nan_and_multi_vector_exports(self):
        for data in (
            b"0 0\nStep Information: R=1k\n0.1 1\n",
            b"0 0\n0 0.1\n",
            b"0 0\n0.1 nan\n",
            b"0 0 1\n0.1 1 4\n",
        ):
            with self.subTest(data=data), self.assertRaises(ValueError):
                read_trace(data, "export", "time")

    def test_compares_both_grids_and_disallows_partial_coverage(self):
        baseline = ([0.0, 1.0], [0.0, 0.0])
        candidate = ([0.0, 0.25, 1.0], [0.0, 0.1, 0.0])
        result = compare(baseline, candidate, None, None, 0.05, 0)
        self.assertEqual(result["status"], "fail")
        self.assertEqual(result["first_tolerance_violation"]["axis_value"], 0.25)
        with self.assertRaisesRegex(ValueError, "entire comparison window"):
            compare(baseline, ([0.1, 1.0], [0.0, 0.0]), None, None, 0.05, 0)

    def test_relative_tolerance_checks_reference_zero_crossings(self):
        baseline = ([0.0, 1.0], [-1.0, 1.0])
        candidate = ([0.0, 1.0], [-0.95, 1.05])
        result = compare(baseline, candidate, None, None, 0.01, 0.1)
        self.assertEqual(result["samples_outside_tolerance"], 1)
        self.assertEqual(result["first_tolerance_violation"]["axis_value"], 0.5)

    def test_cli_writes_failed_report_and_preserves_input_kind(self):
        with TemporaryDirectory() as directory:
            baseline, candidate, report = (
                Path(directory) / name
                for name in ("ng.tsv", "fixture.txt", "report.json")
            )
            baseline.write_text("0 0\n1 1\n")
            candidate.write_text("time\tv(out)\n0\t0\n1\t0.5\n")
            status = main(
                [
                    "--ngspice",
                    str(baseline),
                    "--analytical-fixture",
                    str(candidate),
                    "--quantity",
                    "V(out) [V]",
                    "--absolute-tolerance",
                    "0.01",
                    "--output",
                    str(report),
                ]
            )
            evidence = json.loads(report.read_bytes())
            self.assertEqual(status, 1)
            self.assertEqual(evidence["comparison_kind"], "analytical_fixture")
            self.assertEqual(evidence["status"], "fail")
            self.assertEqual(len(evidence["candidate"]["sha256"]), 64)


if __name__ == "__main__":
    unittest.main()
