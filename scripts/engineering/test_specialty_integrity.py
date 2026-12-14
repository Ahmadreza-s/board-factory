import hashlib
import tempfile
import unittest
from pathlib import Path

from common import discover
from specialty_integrity import (
    PROFILES,
    parse_trace,
    power_check,
    signal_check,
    verify_integrity,
)


class SpecialtyIntegrityTest(unittest.TestCase):
    def test_trace_parser_rejects_bad_columns_rows_and_sampling(self):
        for data in (
            b"time v(other)\n0 0\n1 1\n",
            b"time v(node)\n0 0\n1 1 4\n",
            b"time v(node)\n0 0\n1 NaN\n",
            b"time v(node)\n0 1\n0 2\n",
        ):
            with self.subTest(data=data), self.assertRaises(ValueError):
                parse_trace(data, ("time", "v(node)"))

    @unittest.skipUnless(discover("ngspice"), "requires the local ngspice toolchain")
    def test_ngspice_si_reports_delay_and_detects_a_missing_reflection(self):
        with tempfile.TemporaryDirectory() as temp:
            output = Path(temp) / "si"
            report = verify_integrity("si", output)
            self.assertEqual(report["status"], "passed", report)
            self.assertFalse(report["ads_verified"])
            self.assertFalse(report["layout_em_verified"])
            self.assertAlmostEqual(
                report["result"]["measured_reflection_coefficient"], 1 / 3
            )
            raw = (output / "trace.dat").read_bytes()
            trace = parse_trace(raw, PROFILES["si"][1])
            changed = [
                (time, match_near, match_far, 0.5 if time >= 5.5e-9 else near, far)
                for time, match_near, match_far, near, far in trace
            ]
            self.assertFalse(signal_check(changed)["passed"])
            self.assertEqual(
                report["artifacts"][-1]["sha256"], hashlib.sha256(raw).hexdigest()
            )

    @unittest.skipUnless(discover("ngspice"), "requires the local ngspice toolchain")
    def test_ngspice_pdn_checks_full_complex_response_and_grid(self):
        with tempfile.TemporaryDirectory() as temp:
            output = Path(temp) / "pi"
            report = verify_integrity("pi", output)
            self.assertEqual(report["status"], "passed", report)
            self.assertEqual(report["points"], 101)
            self.assertFalse(report["engineering_approved"])
            trace = parse_trace((output / "trace.dat").read_bytes(), PROFILES["pi"][1])
            self.assertFalse(power_check(trace[:-1])["passed"])
            changed = [
                (frequency, real, -imaginary) for frequency, real, imaginary in trace
            ]
            self.assertFalse(power_check(changed)["passed"])


if __name__ == "__main__":
    unittest.main()
