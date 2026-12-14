import unittest
from datetime import date

from propose_sourced_parts import build_proposal
from search_chilaboard import load_catalog


AS_OF = date(2026, 12, 14)
CHIP = {"manufacturer": "ST", "mpn": "CHIP-1", "package": "LQFP64(1.0x1.0)"}
ALTERNATE = {"manufacturer": "ST", "mpn": "CHIP-1TR", "package": CHIP["package"]}
CATALOG, _, _ = load_catalog(
    b"NAME,TYPE,DESCRIPTION,PATH,HEIGHT,.PACKAGE,.MANF_P#,.MANF\n"
    b"CHIP-1,SCHLIB,MCU,AltiumSCHLIB/mcu.SchLib,,LQFP-64 (1.0x1.0),CHIP-1,ST\n"
    b"CHIP-1TR,SCHLIB,MCU,AltiumSCHLIB/mcu.SchLib,,LQFP-64 (1.0x1.0),CHIP-1TR,ST\n"
)


def offer(part=CHIP, available=3, observed="2026-12-14", sku="C001"):
    return {
        "part": part,
        "datasheet": {"url": "https://example.test/vendor.pdf", "pages": [7, 3]},
        "supplier": {
            "name": "Supplier",
            "sku": sku,
            "url": "https://example.test/parts/" + sku,
            "observed_on": observed,
            "available_quantity": available,
            "order_packaging": "Tray",
        },
    }


def request(observations, lines=None):
    if lines is None:
        lines = [{"reference": "U1", "part": CHIP, "quantity": 2}]
    return {
        "design_revision": "test-revision",
        "lines": lines,
        "observations": observations,
    }


class SourcedPartTests(unittest.TestCase):
    def test_exact_package_and_sources_ready_for_review_only(self):
        proposal = build_proposal(request([offer()]), CATALOG, AS_OF)
        self.assertEqual(proposal["status"], "pending_human_review")
        candidate = proposal["lines"][0]["primary"]
        self.assertEqual(candidate["status"], "ready_for_review")
        self.assertEqual(candidate["issues"], [])
        self.assertEqual(len(candidate["catalog_candidates"]), 1)
        source = candidate["supplier_observations"][0]
        self.assertEqual(source["datasheet"]["pages"], [3, 7])
        self.assertEqual(source["quantity_coverage"], "covers_at_observation")

    def test_aggregate_demand_and_newest_supplier_observation(self):
        lines = [
            {"reference": "U1", "part": CHIP, "quantity": 2},
            {"reference": "U2", "part": CHIP, "quantity": 2},
        ]
        observations = [offer(available=8, observed="2026-12-13"), offer(available=3)]
        proposal = build_proposal(request(observations, lines), CATALOG, AS_OF)
        candidate = proposal["lines"][0]["primary"]
        self.assertEqual(candidate["required_quantity"], 4)
        self.assertEqual(candidate["status"], "unresolved")
        self.assertEqual(
            [
                row["is_latest_observation"]
                for row in candidate["supplier_observations"]
            ],
            [False, True],
        )
        self.assertIn(
            "required_quantity_not_supported_by_observations", candidate["issues"]
        )

    def test_similar_mpn_and_conflicting_size_stay_separate(self):
        wrong_size = {**CHIP, "package": "LQFP64(10x10)"}
        line = {
            "reference": "U1",
            "part": CHIP,
            "quantity": 2,
            "alternates": [
                {
                    "part": ALTERNATE,
                    "variant": "production",
                    "rationale": "Reel packing",
                }
            ],
        }
        observations = [offer(wrong_size), offer(ALTERNATE, available=None, sku="C002")]
        proposal = build_proposal(request(observations, [line]), CATALOG, AS_OF)
        result = proposal["lines"][0]
        self.assertEqual(result["primary"]["supplier_observations"], [])
        self.assertIn("supplier_physical_package_conflict", result["primary"]["issues"])
        alternate = result["alternates"][0]
        self.assertEqual(alternate["variant"], "production")
        self.assertEqual(
            alternate["supplier_observations"][0]["quantity_coverage"], "unknown"
        )

    def test_rejects_missing_pages_and_future_observations(self):
        source = offer()
        source["datasheet"]["pages"] = []
        with self.assertRaisesRegex(ValueError, "page numbers"):
            build_proposal(request([source]), CATALOG, AS_OF)
        with self.assertRaisesRegex(ValueError, "later than"):
            build_proposal(request([offer(observed="2026-12-15")]), CATALOG, AS_OF)


if __name__ == "__main__":
    unittest.main()
