"""Adversarial independent engineering-oracle checks; no CAD/simulator imports."""

from __future__ import annotations

import hashlib
import importlib.util
import math
import struct
import tempfile
import unittest
from pathlib import Path

SOURCE = Path(__file__).resolve().parents[1] / "scripts/lab/test-neo-reference.py"
SPEC = importlib.util.spec_from_file_location("neo_reference_acceptance", SOURCE)
assert SPEC and SPEC.loader
acceptance = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(acceptance)


class NumericAcceptanceTests(unittest.TestCase):
    def test_low_pv_power_is_derated_and_efficiencies_are_cascaded(self):
        row = acceptance.power_envelope(16, 18, 4, [0.98, 0.94, 0.98], 2500)
        self.assertAlmostEqual(row["conditional_ac_limit_w"], 1039.997952)
        self.assertGreater(row["required_pv_current_for_nameplate_a"], 18)
        self.assertAlmostEqual(row["assumed_efficiency"], 0.902776)
        self.assertEqual(
            acceptance.power_envelope(55, 18, 4, [0.98, 0.94, 0.98], 2500)[
                "conditional_ac_limit_w"
            ],
            2500,
        )

    def test_invalid_units_nonfinite_values_and_impossible_efficiencies_fail(self):
        for value in [True, "16", float("nan"), float("inf"), 0, -16]:
            with (
                self.subTest(value=value),
                self.assertRaises(acceptance.AcceptanceError),
            ):
                acceptance.power_envelope(value, 18, 4, [0.98], 2500)
        with self.assertRaises(acceptance.AcceptanceError):
            acceptance.power_envelope(40, 18, 4, [1.02], 2500)

    def test_boost_ripple_uses_worst_voltage_not_just_minimum_input(self):
        mid = acceptance.boost_metrics(40, 80, 18, 47e-6, 250e3)
        low = acceptance.boost_metrics(16, 80, 18, 47e-6, 250e3)
        self.assertAlmostEqual(mid["ideal_duty"], 0.5)
        self.assertAlmostEqual(mid["inductor_ripple_pp_a"], 1.702127659574468)
        self.assertGreater(mid["inductor_ripple_pp_a"], low["inductor_ripple_pp_a"])
        self.assertGreater(mid["inductor_rms_a"], 18)
        self.assertAlmostEqual(mid["inductor_peak_a"], 18.851063829787233)
        self.assertEqual(
            acceptance.boost_metrics(40, 80, 0.1, 47e-6, 250e3)["conduction_mode"],
            "CCM formula outside domain",
        )

    def test_psfb_effective_duty_reserves_reject_insufficient_gain(self):
        actual = acceptance.psfb_metrics(77.4, 420, 6.25, 5, 0.92)
        self.assertAlmostEqual(actual["required_effective_duty"], 425 / 483.75)
        self.assertGreater(actual["effective_duty_headroom"], 0.04)
        with self.assertRaises(acceptance.AcceptanceError):
            acceptance.psfb_metrics(75, 420, 6.0, 5, 0.92)
        with self.assertRaises(acceptance.AcceptanceError):
            acceptance.psfb_metrics(
                80, 420, 6.25, 5, 0.92, primary_conduction_drop_v=80
            )

    def test_flux_uses_applied_primary_full_square_and_minimum_core_area(self):
        result = acceptance.flux_metrics(88, 1, 100e3, 4, 529e-6, 0.15)
        self.assertAlmostEqual(result["analytical_peak_flux_t"], 0.10396975425330813)
        with self.assertRaises(acceptance.AcceptanceError):
            acceptance.flux_metrics(88, 1, 100e3, 2, 529e-6, 0.15)

    def test_psfb_hot_normal_link_peak_cannot_use_nominal_only_ratio(self):
        with self.assertRaises(acceptance.AcceptanceError):
            acceptance.psfb_metrics(77.4, 435.1, 6.25, 7, 0.92, 1.5)
        row = acceptance.psfb_metrics(77.4, 435.1, 6.5, 7, 0.92, 1.5)
        self.assertLess(row["required_effective_duty"], 0.9)

    def test_leakage_budget_accounts_for_reflected_peak_and_primary_drop(self):
        row = acceptance.psfb_leakage_metrics(
            75.9, 100e3, 0.8e-6, 10, 6.905245, 2.17563, 0.94
        )
        self.assertGreater(row["primary_commutation_current_budget_a"], 71)
        self.assertGreater(row["commutation_duty_loss"], 0.30)
        self.assertGreater(row["effective_duty_available_after_commutation"], 0.63)
        with self.assertRaises(acceptance.AcceptanceError):
            acceptance.psfb_leakage_metrics(
                75.9, 100e3, 4e-6, 10, 6.905245, 2.17563, 0.94
            )

    def test_single_phase_bus_uses_twice_line_energy_not_switching_ripple(self):
        row = acceptance.bus_metrics(940e-6, 420, 2500, 50)
        self.assertAlmostEqual(row["stored_nominal_energy_j"], 82.908)
        self.assertAlmostEqual(
            row["twice_line_energy_amplitude_j"], 2500 / (200 * math.pi)
        )
        self.assertAlmostEqual(
            row["exact_energy_model_max_v"] ** 2 - row["exact_energy_model_min_v"] ** 2,
            2 * 2500 / (2 * math.pi * 50 * 940e-6),
        )
        self.assertGreater(
            row["exact_energy_model_ripple_pp_v"], row["small_ripple_pp_v"]
        )
        self.assertGreater(row["exact_energy_model_ripple_pp_v"], 20)
        with self.assertRaises(acceptance.AcceptanceError):
            acceptance.bus_metrics(1e-6, 20, 2500, 50)

    def test_lcl_resonance_shift_and_filter_voltage_are_recomputed(self):
        row = acceptance.lcl_metrics(1e-3, 470e-6, 2.2e-6, 4.7, 230, 50, 2500, 405)
        weak = acceptance.lcl_metrics(
            1e-3,
            470e-6,
            2.2e-6,
            4.7,
            230,
            50,
            2500,
            405,
            grid_extra_inductance_h=500e-6,
        )
        expected = math.sqrt(1.47e-3 / (1e-3 * 470e-6 * 2.2e-6)) / (2 * math.pi)
        self.assertAlmostEqual(row["undamped_resonance_hz"], expected)
        self.assertLess(weak["undamped_resonance_hz"], row["undamped_resonance_hz"])
        self.assertGreater(row["required_bridge_peak_v"], 230 * math.sqrt(2) * 0.99)
        self.assertAlmostEqual(row["grid_current_rms_a"], 2500 / 230)
        self.assertGreater(row["series_damping_loss_w"], 0)

    def test_source_275vac_does_not_fit_the_low_bus_modulation_budget(self):
        link = acceptance.bus_metrics(940e-6, 420, 2500, 50)
        low = link["exact_energy_model_min_v"] - 5
        self.assertLess((260 * math.sqrt(2) + 15) / low, 0.95)
        self.assertGreater((275 * math.sqrt(2) + 15) / low, 0.95)

    def test_discharge_needs_energy_time_and_resistor_power(self):
        row = acceptance.discharge_metrics(940e-6, 100e3, 420, 60)
        self.assertAlmostEqual(row["initial_resistor_power_w"], 1.764)
        self.assertAlmostEqual(row["time_to_declared_voltage_s"], 94 * math.log(7))
        self.assertGreater(row["released_capacitor_energy_j"], 80)

    def test_independent_harmonic_fit_handles_noninteger_cycles(self):
        time = [index / 40000 for index in range(4000)]
        voltage = [230 * math.sqrt(2) * math.sin(2 * math.pi * 51 * t) for t in time]
        current = [
            8
            * math.sqrt(2)
            * (
                math.sin(2 * math.pi * 51 * t - 0.02)
                + 0.01 * math.sin(6 * math.pi * 51 * t)
            )
            for t in time
        ]
        row = acceptance.spectral_metrics(time, voltage, current, 51)
        self.assertAlmostEqual(row["harmonic_2_to_40_thd"], 0.01, delta=0.0001)
        self.assertAlmostEqual(
            row["current_voltage_phase_deg"], -math.degrees(0.02), delta=0.02
        )
        self.assertAlmostEqual(
            row["fundamental_reactive_var"], 230 * 8 * math.sin(0.02), delta=1
        )
        self.assertAlmostEqual(row["fundamental_current_rms_a"], 8, delta=0.001)


class SourceAndSemanticAcceptanceTests(unittest.TestCase):
    def test_isolator_oracle_rejects_reversed_real_direction_mapping(self):
        mapping = {
            "1": "3V3_LV_LINK",
            "2": "LV_GND_LINK",
            "3": "LV_UART_TX",
            "4": "LV_PERMIT_TX",
            "5": "LV_UART_RX",
            "6": "LV_PERMIT_RX",
            "7": "3V3_LV_LINK",
            "8": "LV_GND_LINK",
            "9": "HV_GND",
            "10": "3V3_HV",
            "11": "HV_PERMIT_TX",
            "12": "HV_UART_TX",
            "13": "HV_PERMIT_RX",
            "14": "HV_UART_RX",
            "15": "HV_GND",
            "16": "3V3_HV",
        }
        pins = {("U203", pad): net for pad, net in mapping.items()}
        row = acceptance.inspect_critical_topology("hv-control", pins)
        self.assertEqual(row["required_pin_connections_checked"], 16)
        with self.assertRaises(acceptance.AcceptanceError):
            acceptance.inspect_critical_topology(
                "hv-control", {**pins, ("U203", "5"): "LV_UART_TX"}
            )

    def test_actual_target_elf_rejects_host_code_or_unloaded_reset_address(self):
        image = struct.pack("<II", 0x20010000, 0x08000009) + b"\x00" * 8
        elf = bytearray(100)
        elf[:7] = b"\x7fELF\x01\x01\x01"
        struct.pack_into("<HH", elf, 16, 2, 40)
        struct.pack_into("<II", elf, 24, 0x08000009, 52)
        struct.pack_into("<HH", elf, 42, 32, 1)
        struct.pack_into(
            "<IIIIIIII", elf, 52, 1, 84, 0x08000000, 0x08000000, 16, 16, 5, 4
        )
        elf[84:] = image
        with tempfile.TemporaryDirectory() as directory:
            path, binary = (
                Path(directory) / "target.elf",
                Path(directory) / "target.bin",
            )
            path.write_bytes(elf)
            binary.write_bytes(image)
            self.assertEqual(
                acceptance.inspect_arm_elf(path, binary)["entry"], "0x8000009"
            )
            host = bytearray(elf)
            struct.pack_into("<H", host, 18, 62)
            path.write_bytes(host)
            with self.assertRaises(acceptance.AcceptanceError):
                acceptance.inspect_arm_elf(path, binary)
            struct.pack_into("<I", elf, 24, 0x08070001)
            struct.pack_into("<I", elf, 88, 0x08070001)
            path.write_bytes(elf)
            binary.write_bytes(elf[84:])
            with self.assertRaises(acceptance.AcceptanceError):
                acceptance.inspect_arm_elf(path, binary)

    def test_native_pin_graph_rejects_gate_swap_and_isolation_short(self):
        pins = {
            ("Q1", "1"): "GATE_A",
            ("U1", "OUT"): "GATE_A",
            ("Q1", "2"): "SW_A",
            ("J1", "1"): "LV_GND",
            ("J2", "1"): "HV_DC_N",
            ("J3", "1"): "PE",
        }
        rules = [
            {
                "id": "physical-gate",
                "net": "GATE_A",
                "nodes": [["Q1", "1"], ["U1", "OUT"]],
            }
        ]
        domains = [[[["J1", "1"]], [["J2", "1"]], [["J3", "1"]]]]
        result = acceptance.check_net_semantics(pins, rules, domains)
        self.assertEqual(result["required_pin_connections_checked"], 2)
        self.assertEqual(result["isolation_cutsets_checked"], 1)
        with self.assertRaises(acceptance.AcceptanceError):
            acceptance.check_net_semantics(
                {**pins, ("Q1", "1"): "SW_A"}, rules, domains
            )
        with self.assertRaises(acceptance.AcceptanceError):
            acceptance.check_net_semantics(
                {**pins, ("J2", "1"): "LV_GND"}, rules, domains
            )

    def test_native_xml_rejects_duplicate_pin_membership(self):
        xml = '<export><components><comp ref="Q1"><value>MOSFET</value></comp></components><nets><net name="A"><node ref="Q1" pin="1"/></net><net name="B"><node ref="Q1" pin="1"/></net></nets></export>'
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "native.xml"
            path.write_text(xml)
            with self.assertRaises(acceptance.AcceptanceError):
                acceptance.read_netlist(path)

    def test_actual_evidence_hash_and_path_are_required(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            file = root / "native.log"
            file.write_bytes(b"real native output\n")
            identity = {
                "path": "native.log",
                "bytes": 19,
                "sha256": hashlib.sha256(file.read_bytes()).hexdigest(),
            }
            self.assertEqual(acceptance.verify_file(root, identity), file.resolve())
            file.write_bytes(b"changed native output\n")
            with self.assertRaises(acceptance.AcceptanceError):
                acceptance.verify_file(root, identity)
            with self.assertRaises(acceptance.AcceptanceError):
                acceptance.verify_file(root, {**identity, "path": "../escape"})

    def test_nested_approval_claims_are_rejected(self):
        acceptance.forbid_unearned_approval(
            {"firmware": {"engineering_approved": False}}
        )
        for field in [
            "engineering_approved",
            "manufacturing_ready",
            "grid_connection_qualified",
            "thermal_qualified",
            "insulation_qualified",
            "production_inverter_complete",
            "exact_growatt_implementation",
        ]:
            with (
                self.subTest(field=field),
                self.assertRaises(acceptance.AcceptanceError),
            ):
                acceptance.forbid_unearned_approval({"evidence": [{field: True}]})


if __name__ == "__main__":
    unittest.main()
