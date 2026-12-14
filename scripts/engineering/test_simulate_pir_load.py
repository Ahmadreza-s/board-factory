import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from common import discover
from simulate_pir_load import (
    analyze,
    controller_scenario,
    fixture_scenarios,
    load_waveform,
    simulate,
)


class PirLoadSimulationTests(unittest.TestCase):
    def test_controller_replay_keeps_edges_and_normalizes_repeated_values(self):
        case = controller_scenario(
            b'{"duration_ms":100,"relay_transitions":[{"at_ms":0,"output":true},'
            b'{"at_ms":10,"output":true},{"at_ms":50,"output":false},'
            b'{"at_ms":100,"output":true}]}'
        )
        self.assertEqual(case.relay, ((0.0, True), (50.0, False)))

    def test_controller_replay_rejects_bad_time_order_or_non_boolean_output(self):
        for entries in (
            '[{"at_ms":-1,"output":true}]',
            '[{"at_ms":11,"output":true}]',
            '[{"at_ms":1,"output":"true"}]',
            '[{"at_ms":5,"output":true},{"at_ms":2,"output":false}]',
            '[{"at_ms":1,"output":true},{"at_ms":1,"output":false}]',
            '[{"at_ms":NaN,"output":true}]',
        ):
            with self.subTest(entries=entries), self.assertRaises(ValueError):
                controller_scenario(
                    f'{{"duration_ms":10,"relay_transitions":{entries}}}'.encode()
                )

    @unittest.skipUnless(
        discover("ngspice"), "ngspice is required for native execution"
    )
    def test_ngspice_verifies_power_loss_and_rejects_a_mismatched_load_waveform(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            trace = root / "trace.json"
            trace.write_text(
                json.dumps(
                    {
                        "duration_ms": 200,
                        "relay_transitions": [
                            {"at_ms": 50, "output": True},
                            {"at_ms": 150, "output": False},
                        ],
                    }
                )
            )
            output = root / "evidence"
            report = simulate(output, trace)
            self.assertEqual(report["status"], "passed")
            self.assertEqual(report["physical_testing"], "pending")
            self.assertEqual(
                report["controller_trace_sha256"],
                hashlib.sha256(trace.read_bytes()).hexdigest(),
            )
            outage = report["scenarios"]["mains_interruption"]["intervals"][2]
            self.assertTrue(outage["expected_gate"])
            self.assertFalse(outage["expected_source"])
            self.assertEqual(outage["load_voltage_rms_v"], 0)
            replay = report["scenarios"]["controller_replay"]
            self.assertEqual(
                [interval["expected_gate"] for interval in replay["intervals"]],
                [False, True, False],
            )
            self.assertAlmostEqual(
                replay["intervals"][1]["load_voltage_rms_v"], 220.0, delta=0.1
            )
            idle = load_waveform(output / "idle" / "load.tsv")
            changed = [
                point._replace(load=point.source, current=point.source / 1000)
                for point in idle
            ]
            self.assertFalse(analyze(fixture_scenarios()[0], changed)["passed"])


if __name__ == "__main__":
    unittest.main()
