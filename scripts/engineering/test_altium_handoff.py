import unittest

from altium_handoff import compare_connectivity, parse_kicad_xml, parse_protel


KICAD = b"""<export>
<components><comp ref="J1"/><comp ref="R1"/><comp ref="U1"/></components>
<nets><net name="SIG"><node ref="U1" pin="2"/><node ref="R1" pin="1"/></net>
<net name="3V3"><node ref="J1" pin="2"/><node ref="R1" pin="2"/></net>
<net name="unconnected-(U1-Pad4)"><node ref="U1" pin="4"/></net>
</nets></export>"""
PROTEL = """[
U1
QFP
MCU
]
[
J1
Header
Power
]
[
R1
0603
2k
]
(
3V3
r1-2
J1-2
)
(
SIG_RENAMED
R1-1
U1-2
)
"""


class AltiumConnectivityTests(unittest.TestCase):
    def test_compares_electrical_groups_and_reports_names(self):
        result = compare_connectivity(
            parse_kicad_xml(KICAD),
            parse_protel(PROTEL.replace("\n", "\r\n").encode("utf-16")),
        )
        self.assertEqual(result["status"], "passed")
        self.assertEqual(result["omitted_single_pin_nets"], {"kicad": 1, "protel": 0})
        self.assertEqual(
            result["renamed_net_groups"],
            [
                {
                    "kicad": "SIG",
                    "protel": "SIG_RENAMED",
                    "pins": (("R1", "1"), ("U1", "2")),
                }
            ],
        )

    def test_fails_when_a_pin_moves_through_import(self):
        result = compare_connectivity(
            parse_kicad_xml(KICAD),
            parse_protel(PROTEL.replace("U1-2", "U1-4").encode()),
        )
        self.assertEqual(result["status"], "different")
        self.assertEqual(
            result["missing_net_groups"][0]["pins"], (("R1", "1"), ("U1", "2"))
        )
        self.assertEqual(
            result["unexpected_net_groups"][0]["pins"], (("R1", "1"), ("U1", "4"))
        )

    def test_rejects_duplicate_pins_and_truncated_blocks(self):
        with self.assertRaisesRegex(ValueError, "Duplicate pin assignment"):
            parse_protel(PROTEL.replace("U1-2", "J1-2").encode())
        with self.assertRaisesRegex(ValueError, "Unterminated"):
            parse_protel(PROTEL.rstrip()[:-1].encode())
