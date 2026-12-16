"""Independent execution/integrity regression tests for the real ngspice pipeline."""

import contextlib
import gzip
import hashlib
import importlib.util
import io
import json
import math
import re
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LOADER = importlib.util.spec_from_file_location(
    "neo_reference_simulation", ROOT / "scripts/lab/neo-reference-simulate.py"
)
SIM = importlib.util.module_from_spec(LOADER)
LOADER.loader.exec_module(SIM)


class NativeReferenceSimulationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not shutil.which("ngspice"):
            raise RuntimeError(
                "ngspice must actually be installed to qualify these tests"
            )
        cls.temp = tempfile.TemporaryDirectory(prefix="neo-native-test-")
        cls.root = Path(cls.temp.name)
        cls.output = cls.root / "actual"
        with contextlib.redirect_stdout(io.StringIO()):
            cls.report = SIM.simulate(
                cls.output,
                selected=[
                    "mppt-30v",
                    "mppt-disabled-gate-fault",
                    "mppt-16v-cold-inhibit",
                    "lcl-passive-ac",
                    "bridge-220v-50hz",
                ],
                raw_output=cls.root / "private",
            )

    @classmethod
    def tearDownClass(cls):
        cls.temp.cleanup()

    def copied(self, name):
        target = self.root / name
        shutil.copytree(self.output, target)
        return target, json.loads((target / "evidence.json").read_text())

    def test_real_native_switching_and_fault_stimuli_change_actual_power(self):
        cases = {case["id"]: case for case in self.report["cases"]}
        normal = cases["mppt-30v"]["metrics"]
        self.assertGreater(normal["output_power_w"], 500)
        self.assertLess(normal["output_power_w"], 550)
        self.assertGreater(normal["channels"][0]["capture_fraction"], 0.98)
        self.assertAlmostEqual(normal["channels"][0]["pv_mean_v"], 30, delta=0.25)
        for name in ["mppt-disabled-gate-fault", "mppt-16v-cold-inhibit"]:
            self.assertLess(abs(cases[name]["metrics"]["output_power_w"]), 0.5)
            self.assertGreater(cases[name]["metrics"]["channels"][0]["pv_mean_v"], 17)
        self.assertEqual(self.report["scope"]["engineering_approved"], False)
        self.assertFalse(self.report["scope"]["integrated_inverter_validated"])
        for case in cases.values():
            private = Path(case["private_adaptive_trace"]["path"])
            if not private.is_absolute():
                private = ROOT / private
            data = gzip.decompress(private.read_bytes())
            self.assertEqual(hashlib.sha256(data).hexdigest(), case["raw_trace_sha256"])
            self.assertFalse(case["private_adaptive_trace"]["published"])

    def test_actual_selected_body_diode_matches_the_sourced_forward_point(self):
        # ST DS14383 Rev2 p4 Table7: typical VSD2.8V at20A, VGS0, TC25C.
        # This checks ngspice itself, not the fitted equation in Python.
        bridge = next(
            case for case in self.report["cases"] if case["stage"] == "bridge"
        )
        deck = (self.output / bridge["files"]["deck"]).read_text()
        model = re.search(r"(?m)^\.model DHV .+$", deck).group(0)
        temperature = re.search(r"(?m)^\.temp .+$", deck).group(0)
        for current, expected in [(10, 2.36438), (20, 2.8)]:
            with self.subTest(current_a=current):
                folder = self.root / f"body-point-{current}a"
                folder.mkdir()
                point = (
                    f"Actual selected quasistatic body-diode operating point\n"
                    f"Ibody 0 anode {current}\nDpoint anode 0 DHV\n"
                    + model
                    + "\n"
                    + temperature
                    + "\n"
                    + SIM.control_block("op", 0, 0, 0, [("body_v", "v(anode)")])
                )
                (folder / "circuit.cir").write_text(point)
                native = subprocess.run(
                    [shutil.which("ngspice"), "-b", "circuit.cir"],
                    cwd=folder,
                    capture_output=True,
                    text=True,
                    timeout=10,
                    check=False,
                )
                self.assertEqual(native.returncode, 0, native.stdout + native.stderr)
                actual = float(
                    (folder / "native.tsv").read_text().splitlines()[1].split()[-1]
                )
                self.assertAlmostEqual(actual, expected, delta=0.005)
        self.assertIn(
            "not a vendor",
            self.report["models"]["grid"]["body_diode"]["analyst_fit"].lower(),
        )

    def test_partial_runs_never_claim_complete_native_qualification(self):
        with self.assertRaisesRegex(ValueError, "coverage is incomplete"):
            SIM.verify(self.output)
        checked = SIM.verify(self.output, allow_partial=True)
        self.assertEqual(checked["status"], "partial")
        self.assertEqual(checked["summary"]["cases_executed"], 5)
        self.assertGreater(checked["summary"]["required_cases"], 20)

    def test_missing_tool_records_failed_execution_instead_of_reusing_old_results(self):
        target = self.root / "missing-tool"
        with self.assertRaisesRegex(ValueError, "Installed ngspice is required"):
            SIM.simulate(
                target,
                executable=str(self.root / "absent-ngspice"),
                selected=["mppt-30v"],
            )
        failed = json.loads((target / "evidence.json").read_text())
        self.assertEqual(failed["status"], "failed")
        self.assertEqual(failed["summary"]["cases_executed"], 0)
        with self.assertRaisesRegex(ValueError, "failed or incomplete"):
            SIM.verify(target)

    def test_zero_exit_and_version_string_cannot_substitute_for_actual_simulation(self):
        fake = self.root / "fake-ngspice"
        fake.write_text(
            "#!/usr/bin/env python3\nimport sys\nprint('ngspice fake version' if '--version' in sys.argv else 'ngspice done with no waveform')\n"
        )
        fake.chmod(0o700)
        output = self.root / "zero-no-waveform"
        with (
            contextlib.redirect_stdout(io.StringIO()),
            self.assertRaisesRegex(ValueError, "criteria failed"),
        ):
            SIM.simulate(
                output,
                executable=str(fake),
                selected=["mppt-30v"],
                raw_output=self.root / "fake-private",
            )
        report = json.loads((output / "evidence.json").read_text())
        self.assertEqual(report["status"], "failed")
        self.assertEqual(report["cases"][0]["checks"][0]["id"], "native-execution")
        self.assertFalse(report["cases"][0]["checks"][0]["passed"])

    def test_zero_exit_with_ngspice_error_text_is_also_failure(self):
        fake = self.root / "aborted-ngspice"
        fake.write_text(
            "#!/usr/bin/env python3\nimport sys\nprint('ngspice fake version' if '--version' in sys.argv else 'Error: transient simulation aborted')\n"
        )
        fake.chmod(0o700)
        output = self.root / "zero-aborted"
        with (
            contextlib.redirect_stdout(io.StringIO()),
            self.assertRaisesRegex(ValueError, "criteria failed"),
        ):
            SIM.simulate(
                output,
                executable=str(fake),
                selected=["mppt-30v"],
                raw_output=self.root / "fake-private",
            )
        report = json.loads((output / "evidence.json").read_text())
        self.assertIn(
            "Native ngspice failed", report["cases"][0]["checks"][0]["actual"]
        )

    def test_changed_spec_or_artifact_invalidates_freshness(self):
        changed_spec = self.root / "changed-spec.json"
        source = json.loads(SIM.SPEC.read_text())
        source["ratings"]["maximum_output_power_w"] += 1
        changed_spec.write_text(json.dumps(source))
        with self.assertRaisesRegex(ValueError, "specification changed"):
            SIM.verify(self.output, changed_spec, allow_partial=True)
        target, report = self.copied("changed-public-waveform")
        path = target / report["cases"][0]["files"]["waveform"]
        path.write_text(path.read_text() + "changed\n")
        with self.assertRaisesRegex(ValueError, "artifact changed"):
            SIM.verify(target, allow_partial=True)

    def test_rehashed_false_metrics_still_disagree_with_native_trace(self):
        target, report = self.copied("false-metrics")
        case = report["cases"][0]
        case["metrics"]["output_power_w"] = 9999
        metrics_path = target / case["files"]["metrics"]
        metrics_path.write_text(json.dumps(case, indent=2) + "\n")
        for item in report["files"]:
            if item["path"] == case["files"]["metrics"]:
                item["bytes"] = metrics_path.stat().st_size
                item["sha256"] = hashlib.sha256(metrics_path.read_bytes()).hexdigest()
        (target / "evidence.json").write_text(json.dumps(report))
        with self.assertRaisesRegex(ValueError, "metrics/checks disagree"):
            SIM.verify(target, allow_partial=True)

    def test_rehashed_deck_changes_cannot_impersonate_current_executable_model(self):
        target, report = self.copied("false-deck")
        path = report["cases"][0]["files"]["deck"]
        deck = target / path
        deck.write_text(deck.read_text().replace("47u", "94u"))
        if deck.read_bytes() == (self.output / path).read_bytes():
            deck.write_text(deck.read_text() + "* Changed external deck\n")
        for item in report["files"]:
            if item["path"] == path:
                item["bytes"] = deck.stat().st_size
                item["sha256"] = hashlib.sha256(deck.read_bytes()).hexdigest()
        (target / "evidence.json").write_text(json.dumps(report))
        with self.assertRaisesRegex(ValueError, "deck differs"):
            SIM.verify(target, allow_partial=True)

    def test_private_full_trace_is_required_for_exact_native_metrics_audit(self):
        target, report = self.copied("missing-private-trace")
        report["cases"][0]["private_adaptive_trace"]["path"] = str(
            self.root / "missing-native.tsv.gz"
        )
        (target / "evidence.json").write_text(json.dumps(report))
        with self.assertRaisesRegex(ValueError, "Private native trace missing"):
            SIM.verify(target, allow_partial=True)

    def test_sampled_public_vectors_and_dense_edges_are_actual_simulator_derivatives(
        self,
    ):
        case = self.report["cases"][0]
        config = {
            **case["measurement"],
            "maximum_step_s": case["measurement"]["published_sampling"]["step_s"],
        }
        audit = SIM.read_trace(self.output / case["files"]["raw_waveform"], config)
        self.assertAlmostEqual(
            SIM.mean(audit, lambda i: audit["pv1_v"][i]),
            case["metrics"]["channels"][0]["pv_mean_v"],
            delta=0.01,
        )
        delta = [b - a for a, b in zip(audit["time"], audit["time"][1:])]
        self.assertLess(max(delta) - min(delta), 1e-14)
        with gzip.open(self.output / case["files"]["edge_waveform"], "rt") as stream:
            header = stream.readline().split()
            rows = [list(map(float, line.split())) for line in stream]
        high, low = header.index("gate1_hi"), header.index("gate1_lo")
        self.assertGreater(len(rows), 100)
        self.assertFalse(any(row[high] > 2.5 and row[low] > 2.5 for row in rows))

    def test_actual_lcl_ac_response_has_expected_resonance_and_switching_attenuation(
        self,
    ):
        case = next(case for case in self.report["cases"] if case["stage"] == "lcl_ac")
        actual = case["metrics"]
        expected = math.sqrt((0.001 + 0.00047) / (0.001 * 0.00047 * 2.2e-6)) / math.tau
        self.assertAlmostEqual(
            actual["undamped_analytical_resonance_hz"], expected, places=6
        )
        self.assertGreater(actual["damped_local_peak_hz"], 4200)
        self.assertLess(actual["damped_local_peak_hz"], 6600)
        self.assertLess(actual["switching_to_1khz_attenuation_db"], -35)

    def test_fine_native_replay_preserves_actual_state_and_absolute_grid_phase(self):
        case = next(case for case in self.report["cases"] if case["stage"] == "bridge")
        replay = case["edge_replay"]
        coarse = SIM.checked_private_trace(
            case["private_adaptive_trace"], case["measurement"]
        )
        expected = SIM.edge_checkpoint(
            json.loads(SIM.SPEC.read_text()), coarse, case["raw_trace_sha256"]
        )
        self.assertEqual(replay["checkpoint"], expected)
        for leg in ["leg_a_v", "leg_b_v"]:
            self.assertIn(leg, replay["checkpoint"]["state"])
            self.assertEqual(
                replay["checkpoint"]["state"][leg],
                coarse[leg][replay["checkpoint"]["source_sample_index"]],
            )
        fine = SIM.checked_private_trace(
            replay["private_adaptive_trace"], replay["measurement"]
        )
        self.assertEqual(replay["measurement"]["maximum_step_s"], 25e-9)
        self.assertEqual(case["measurement"]["maximum_step_s"], 250e-9)
        for i, local in enumerate(fine["time"]):
            absolute = local + expected["absolute_start_s"]
            self.assertAlmostEqual(
                fine["grid_v"][i],
                math.sqrt(2) * 220 * math.sin(math.tau * 50 * absolute),
                delta=1e-6,
            )
            self.assertFalse(fine["gate_a_hi"][i] > 2.5 and fine["gate_a_lo"][i] > 2.5)
            self.assertFalse(fine["gate_b_hi"][i] > 2.5 and fine["gate_b_lo"][i] > 2.5)
        self.assertGreater(case["metrics"]["minimum_gate_deadtime_s"], 160e-9)

    def test_rehashed_fine_checkpoint_cannot_substitute_an_invented_capacitor_state(
        self,
    ):
        target, report = self.copied("false-fine-state")
        case = next(case for case in report["cases"] if case["stage"] == "bridge")
        case["edge_replay"]["checkpoint"]["state"]["cap_v"] += 1
        path = target / case["files"]["metrics"]
        path.write_text(json.dumps(case, indent=2) + "\n")
        for item in report["files"]:
            if item["path"] == case["files"]["metrics"]:
                item["bytes"] = path.stat().st_size
                item["sha256"] = hashlib.sha256(path.read_bytes()).hexdigest()
        (target / "evidence.json").write_text(json.dumps(report))
        with self.assertRaisesRegex(ValueError, "exact recorded coarse native state"):
            SIM.verify(target, allow_partial=True)

    def test_rehashed_fine_deck_phase_change_cannot_match_the_captured_model(self):
        target, report = self.copied("false-fine-phase")
        case = next(case for case in report["cases"] if case["stage"] == "bridge")
        path = target / case["files"]["fine_deck"]
        path.write_text(path.read_text().replace("Bgrid grd b V=", "Bgrid grd b V=1+"))
        for item in report["files"]:
            if item["path"] == case["files"]["fine_deck"]:
                item["bytes"] = path.stat().st_size
                item["sha256"] = hashlib.sha256(path.read_bytes()).hexdigest()
        (target / "evidence.json").write_text(json.dumps(report))
        with self.assertRaisesRegex(ValueError, "absolute stimulus phase differ"):
            SIM.verify(target, allow_partial=True)


if __name__ == "__main__":
    unittest.main()
