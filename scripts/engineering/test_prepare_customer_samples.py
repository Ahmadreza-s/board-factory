import io
import json
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

from prepare_customer_samples import (
    assembly_quantities,
    digest,
    matlab_builder,
    stage,
    verify_source,
    write_package,
)


class CustomerSampleTests(unittest.TestCase):
    def test_output_archives_are_reproducible_and_hash_bound(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            payload = {"reports/example.json": b'{"status":"passed"}\n'}
            first = write_package(
                directory / "one.zip", "p3-test", "a" * 64, "Test", payload
            )
            second = write_package(
                directory / "two.zip", "p3-test", "a" * 64, "Test", payload
            )
            self.assertEqual(first["sha256"], second["sha256"])
            with ZipFile(directory / "one.zip") as archive:
                verify_source(archive)
                self.assertEqual(
                    json.loads(archive.read("reports/example.json")),
                    {"status": "passed"},
                )
                self.assertIn(
                    "physical testing remain pending",
                    archive.read("README.md").decode(),
                )

    def test_wrong_source_hash_creates_no_output(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            source = directory / "bad.zip"
            source.write_bytes(b"not the authorized virtual package")
            output = directory / "output"
            with self.assertRaisesRegex(ValueError, "expected SHA-256"):
                stage(source, "a" * 64, output)
            self.assertFalse(output.exists())

    def test_path_escape_is_rejected_before_staging(self):
        raw = io.BytesIO()
        with ZipFile(raw, "w") as data:
            data.writestr("../outside", b"file")
            data.writestr("SHA256SUMS", f"{digest(b'file')}  ../outside\n")
        with (
            ZipFile(raw) as data,
            self.assertRaisesRegex(ValueError, "Invalid virtual evidence member"),
        ):
            verify_source(data)

    def test_same_rc_values_and_stimulus_are_used_in_the_matlab_builder(self):
        deck = b"Test\nVPIR sensor 0 PWL(0 0 1m 0 1.001m 2.8 40m 0)\n.end\n"
        rc = {
            "series_input_resistance_ohm": 10000,
            "effective_input_capacitance_f": 1.0001e-7,
            "filter_time_constant_s": 0.0010001,
        }
        generated = matlab_builder(deck, rc)
        self.assertIn(b"[0.0010001 1]", generated)
        self.assertIn(b"0.001001, 2.8", generated)
        self.assertIn(b"save_system(model, modelPath)", generated)
        with self.assertRaisesRegex(ValueError, "low-voltage"):
            matlab_builder(deck.replace(b"2.8", b"220"), rc)

    def test_boq_quantifies_geometry_without_assuming_fasteners(self):
        quantities = assembly_quantities(
            {"board": {"mounting_holes": [{"reference": "H1"}, {"reference": "H2"}]}},
            {"assembly_step_solids": 3},
        )
        self.assertIn(b"Enclosure tray,1,modeled piece,", quantities)
        self.assertIn(b"Carrier mounting positions,2,feature count,", quantities)
        self.assertNotIn(b"screw", quantities)


if __name__ == "__main__":
    unittest.main()
