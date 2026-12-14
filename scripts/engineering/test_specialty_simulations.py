import csv
import hashlib
import io
import json
import math
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from common import discover
from specialty_simulations import (
    ENGINES,
    EVIDENCE_NAME,
    run_ads,
    run_matlab,
    run_specialty,
    tool_status,
)
from specialty_traces import (
    read_time_csv,
    read_touchstone,
    reference_trace,
    verify_trace,
)


class SpecialtySimulationsTest(unittest.TestCase):
    def test_synthetic_reference_and_provenance(self):
        with tempfile.TemporaryDirectory() as temp:
            for engine in ENGINES:
                with self.subTest(engine=engine):
                    folder = Path(temp) / engine
                    result = run_specialty("reference", engine, folder)
                    self.assertEqual(result["status"], "passed")
                    self.assertEqual(
                        result["evidence_kind"], "synthetic_analytic_fixture"
                    )
                    self.assertFalse(result["native_verified"])
                    self.assertFalse(result["engineering_approved"])
                    raw = (folder / result["source_trace"]["name"]).read_bytes()
                    self.assertEqual(
                        result["source_trace"]["sha256"],
                        hashlib.sha256(raw).hexdigest(),
                    )
                    self.assertEqual(
                        json.loads((folder / EVIDENCE_NAME).read_text()), result
                    )

    def test_import_pass_matches_shape_without_attesting_origin(self):
        with tempfile.TemporaryDirectory() as temp:
            for engine in ENGINES:
                with self.subTest(engine=engine):
                    suffix = "s2p" if engine == "ads" else "csv"
                    source = Path(temp) / f"{engine}.{suffix}"
                    source.write_bytes(reference_trace(engine))
                    result = run_specialty(
                        "import", engine, Path(temp) / engine, source
                    )
                    self.assertEqual(result["status"], "passed")
                    self.assertFalse(result["native_verified"])
                    self.assertEqual(
                        result["evidence_kind"],
                        "external_trace_import_unverified_origin",
                    )

    def test_external_code_extension_is_rejected_as_input(self):
        with tempfile.TemporaryDirectory() as temp:
            source = Path(temp) / "not-a-trace.m"
            source.write_bytes(reference_trace("simulink"))
            result = run_specialty(
                "import", "simulink", Path(temp) / "evidence", source
            )
            self.assertEqual(result["status"], "failed")
            self.assertIn("requires a .csv file", result["detail"])
            self.assertFalse(result["native_verified"])

    def test_doctor_and_unavailable_native_run(self):
        with (
            patch("specialty_simulations.matlab_executable", return_value=None),
            patch("specialty_simulations.ads_executable", return_value=None),
            patch("specialty_simulations.discover", return_value=None),
            patch("specialty_simulations.run") as run_mock,
            tempfile.TemporaryDirectory() as temp,
        ):
            for engine, capability in tool_status().items():
                with self.subTest(engine=engine):
                    self.assertEqual(capability["state"], "unavailable")
                    output = Path(temp) / engine
                    result = run_specialty("run", engine, output)
                    self.assertEqual(result["status"], "unavailable")
                    self.assertEqual(result["evidence_kind"], "native_batch_attempt")
                    self.assertFalse(result["native_verified"])
                    self.assertFalse((output / "native-engine.log").exists())
            run_mock.assert_not_called()

    def test_existing_evidence_is_never_overwritten(self):
        with tempfile.TemporaryDirectory() as temp:
            output = Path(temp) / "evidence"
            original = run_specialty("reference", "ads", output)
            with self.assertRaises(FileExistsError):
                run_specialty("reference", "simulink", output)
            self.assertEqual(json.loads((output / EVIDENCE_NAME).read_text()), original)

    def test_native_commands_use_only_fixed_reviewed_sources(self):
        with (
            tempfile.TemporaryDirectory() as temp,
            patch("specialty_simulations.run") as checked_run,
            patch(
                "specialty_simulations.matlab_executable",
                return_value=Path("/licensed/matlab"),
            ),
            patch(
                "specialty_simulations.ads_executable",
                return_value=Path("/licensed/hpeesofsim"),
            ),
            patch(
                "specialty_simulations.discover",
                return_value=Path("/licensed/ads-python"),
            ),
        ):
            output = Path(temp)
            run_matlab("simscape-electrical", output)
            run_ads(output)
            commands = [call.args[0] for call in checked_run.call_args_list]
            self.assertEqual(
                commands,
                [
                    [
                        Path("/licensed/matlab"),
                        "-batch",
                        "board_factory_simscape_reference",
                    ],
                    [
                        Path("/licensed/hpeesofsim"),
                        "-r",
                        "bf_series_rl.raw",
                        "reference.ads",
                    ],
                    [Path("/licensed/ads-python"), "bf_export_ads_dataset.py"],
                ],
            )
            for call in checked_run.call_args_list:
                self.assertEqual(call.kwargs["cwd"], output)
                self.assertGreater(call.kwargs["timeout"], 0)
            self.assertTrue((output / "board_factory_simscape_reference.m").is_file())
            self.assertTrue((output / "reference.ads").is_file())
            self.assertTrue((output / "bf_export_ads_dataset.py").is_file())

    def test_time_trace_rejects_wrong_timing_and_uncovered_gap(self):
        rows = list(
            csv.reader(io.StringIO(reference_trace("simscape-electrical").decode()))
        )
        rows[70][1] = "0.1"
        mismatch = verify_trace(
            "simscape-electrical",
            ("\n".join(",".join(row) for row in rows) + "\n").encode(),
        )
        self.assertEqual(mismatch["status"], "failed")
        self.assertTrue(mismatch["check"]["sweep_coverage"])
        self.assertFalse(
            verify_trace(
                "simscape-electrical", b"time_s,value\n0,0\n0.016,0.9994469156298522\n"
            )["check"]["sweep_coverage"]
        )
        with self.assertRaisesRegex(ValueError, "strictly increasing"):
            read_time_csv(b"time_s,value\n0,0\n0,0\n")
        with self.assertRaisesRegex(ValueError, "Nonfinite"):
            read_time_csv(b"time_s,value\n0,0\n1,NaN\n")

    def test_touchstone_order_formats_impedance_and_invalid_record(self):
        reply = read_touchstone(
            b"# GHz S DB R 50\n1 -6 0 0 90 -20 180 -6 0\n2 -6 0 0 90 -20 180 -6 0"
        )
        self.assertEqual(reply[0][0], 1_000_000_000)
        self.assertAlmostEqual(reply[0][1][1].imag, 1)
        self.assertAlmostEqual(reply[0][1][2].real, -0.1)
        ma = read_touchstone(b"# MHz S MA R 50\n1 0 0 1 0\n1 0 0 0\n2 0 0 1 0 1 0 0 0")
        self.assertEqual(ma[0][1], (0j, 1 + 0j, 1 + 0j, 0j))
        with self.assertRaisesRegex(ValueError, "50 ohm"):
            read_touchstone(b"# MHz S RI R 75\n")
        with self.assertRaisesRegex(ValueError, "Incomplete"):
            read_touchstone(b"# MHz S RI R 50\n1 0 0\n")
        with self.assertRaisesRegex(ValueError, "explicit"):
            read_touchstone(b"[Version] 2.0\n# MHz S RI R 50\n")

    def test_ads_rejects_changed_transfer_and_frequency_coverage(self):
        rows = reference_trace("ads").decode().splitlines()
        fields = rows[3].split()
        fields[3] = "0"
        rows[3] = " ".join(fields)
        result = verify_trace("ads", "\n".join(rows).encode())
        self.assertEqual(result["status"], "failed")
        self.assertTrue(result["check"]["sweep_coverage"])
        self.assertGreater(result["check"]["reciprocity_max_error"], math.sqrt(0.1))
        result = verify_trace("ads", "\n".join(rows[:-1]).encode())
        self.assertFalse(result["check"]["sweep_coverage"])

    @unittest.skipUnless(discover("ngspice"), "requires the local ngspice toolchain")
    def test_independent_ngspice_crosschecks(self):
        with tempfile.TemporaryDirectory() as temp:
            for engine in ENGINES:
                with self.subTest(engine=engine):
                    result = run_specialty("crosscheck", engine, Path(temp) / engine)
                    self.assertEqual(result["status"], "passed", result)
                    self.assertFalse(result["native_verified"])
                    self.assertEqual(
                        result["evidence_kind"], "independent_ngspice_crosscheck"
                    )
                    self.assertLess(result["check"]["max_absolute_error"], 0.001)
                    self.assertTrue(result["check"]["sweep_coverage"])


if __name__ == "__main__":
    unittest.main()
