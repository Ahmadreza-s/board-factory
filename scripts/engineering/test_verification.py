"""Failure-injection checks for accepting engineering evidence."""

import copy
import re
import struct
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from common import REFERENCE, discover, read_json
from kicad_data import board_info, parse_sexpr
from verification import (
    reset_parameters,
    validate_fixed_contract,
    verify_firmware,
    verify_simulation,
)


class EngineeringEvidenceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.contract = read_json(REFERENCE / "reference.json")
        cls.board = board_info(
            REFERENCE / "hardware" / (cls.contract["hardware_basename"] + ".kicad_pcb")
        )

    def test_reference_outline_and_mounting_transform(self):
        self.assertEqual(
            self.board["copper_layers"], ["F.Cu", "In1.Cu", "In2.Cu", "B.Cu"]
        )
        self.assertEqual((self.board["width_mm"], self.board["height_mm"]), (69, 50))
        holes = {
            (round(h["x_mm"]), round(h["y_mm"])) for h in self.board["mounting_holes"]
        }
        self.assertEqual(holes, {(4, 4), (4, 46), (65, 4), (65, 46)})

    def test_kicad_10_name_only_nets_preserve_connected_pads(self):
        source = (
            REFERENCE / "hardware" / (self.contract["hardware_basename"] + ".kicad_pcb")
        )
        modern = re.sub(r'\(net \d+ ("[^\"]*")\)', r"(net \1)", source.read_text())
        with tempfile.TemporaryDirectory() as folder:
            pcb = Path(folder) / "modern.kicad_pcb"
            pcb.write_text(modern)
            result = board_info(pcb)
        mcu = next(part for part in result["parts"] if part["reference"] == "U1")
        self.assertEqual(
            next(pad["net"] for pad in mcu["pads"] if pad["pin"] == "6"), "/PA0"
        )
        self.assertEqual(
            sum(bool(pad["net"]) for part in result["parts"] for pad in part["pads"]),
            sum(
                bool(pad["net"]) for part in self.board["parts"] for pad in part["pads"]
            ),
        )

    def test_reset_fixture_rejects_rewired_component(self):
        resistance, capacitance = reset_parameters(self.board, self.contract)
        self.assertEqual(resistance, 10000)
        self.assertAlmostEqual(capacitance, 1e-7, places=15)
        edited = copy.deepcopy(self.board)
        resistor = next(part for part in edited["parts"] if part["reference"] == "R3")
        resistor["pads"][0]["net"] = "+5V"
        with self.assertRaisesRegex(ValueError, "Reset resistor"):
            reset_parameters(edited, self.contract)

    def test_numeric_evidence_requires_metrics_and_thresholds(self):
        log = "v(reset) = 3.3\nf_3db = 159.154943\nt63 = 0.001\nsettled = 3.29985\n"
        self.assertEqual(verify_simulation(log, 10000, 1e-7, 3.3)["status"], "passed")
        with self.assertRaisesRegex(ValueError, "Missing ngspice result"):
            verify_simulation(log.replace("t63 = 0.001\n", ""), 10000, 1e-7, 3.3)
        with self.assertRaisesRegex(ValueError, "numeric acceptance failed"):
            verify_simulation(log.replace("159.154943", "500"), 10000, 1e-7, 3.3)

    def test_binary_rejects_bad_device_vectors(self):
        with tempfile.TemporaryDirectory() as folder:
            binary = Path(folder) / "application.bin"
            symbols = "080000c0 T Reset_Handler\n20001000 A _stack\n20000008 B _ebss\n20000000 B last_adc_sample\n"
            image = bytearray(256)
            struct.pack_into("<II", image, 0, 0x20001000, 0x080000C1)
            binary.write_bytes(image)
            self.assertEqual(
                verify_firmware(binary, self.contract, symbols)["status"], "passed"
            )
            for stack, reset in [
                (0x20002000, 0x080000C1),
                (0x20001000, 0x080000C0),
                (0x20001000, 0x090000C1),
            ]:
                struct.pack_into("<II", image, 0, stack, reset)
                binary.write_bytes(image)
                with self.assertRaises(ValueError):
                    verify_firmware(binary, self.contract, symbols)

    def test_missing_explicit_tool_override_cannot_fall_back(self):
        with patch.dict(
            "os.environ", {"BOARD_FACTORY_KICAD_CLI": "/nonexistent/explicit/kicad-cli"}
        ):
            self.assertIsNone(discover("kicad-cli"))

    def test_clock_or_channel_change_requires_new_firmware_fixture(self):
        for field in ["clock", "adc"]:
            changed = copy.deepcopy(self.contract)
            if field == "clock":
                changed["firmware"]["clock_hz"] = 48000000
            else:
                changed["signals"]["adc"]["channel"] = 4
            with self.assertRaises(ValueError):
                validate_fixed_contract(changed)

    def test_incomplete_design_cannot_be_parsed_as_complete(self):
        for text in ["(kicad_pcb (version 1)", "(first) (second)", ")"]:
            with self.assertRaises(ValueError):
                parse_sexpr(text)


if __name__ == "__main__":
    unittest.main()
