import unittest

from altium_handoff import compare_connectivity, parse_protel
from virtual_altium import canonical_groups, encode_protel, move_one_pin


class VirtualAltiumTests(unittest.TestCase):
    def test_round_trip_and_moved_pin_preserve_distinct_controls(self):
        parts = {"J1", "U1", "R1"}
        signals = {
            (("J1", "2"), ("U1", "2")): "PIR",
            (("J1", "1"), ("R1", "1"), ("U1", "1")): "GND",
        }
        desired = (parts, signals, 0)
        groups = canonical_groups(signals)
        self.assertEqual(
            groups, canonical_groups(dict(reversed(list(signals.items()))))
        )
        matching = encode_protel(parts, groups)
        altered, mutation = move_one_pin(groups)
        self.assertEqual(
            compare_connectivity(desired, parse_protel(matching))["status"], "passed"
        )
        negative = compare_connectivity(
            desired, parse_protel(encode_protel(parts, altered))
        )
        self.assertEqual(negative["status"], "different")
        self.assertEqual(
            mutation, {"reference": "J1", "pin": "1", "from": "GND", "to": "PIR"}
        )
        self.assertEqual(
            {group["name"] for group in negative["missing_net_groups"]}, {"GND", "PIR"}
        )
        self.assertEqual(
            {group["name"] for group in negative["unexpected_net_groups"]},
            {"GND", "PIR"},
        )

    def test_two_pin_donor_becomes_a_legal_single_pin_group(self):
        parts = {"R1", "R2"}
        groups = [("A", (("R1", "1"), ("R2", "1"))), ("B", (("R1", "2"), ("R2", "2")))]
        altered, _ = move_one_pin(groups)
        _, observed, omitted = parse_protel(encode_protel(parts, altered))
        self.assertEqual(omitted, 1)
        self.assertEqual(list(observed.values()), ["B"])

    def test_refuses_protel_multiline_net_name_and_missing_mutation_target(self):
        with self.assertRaisesRegex(ValueError, "requires escaping"):
            encode_protel({"J1"}, [("PIR\n1", (("J1", "1"),))])
        with self.assertRaisesRegex(ValueError, "two connected nets"):
            move_one_pin([("SIG", (("J1", "1"), ("R1", "1")))])
