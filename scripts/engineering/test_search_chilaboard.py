import unittest

from search_chilaboard import load_catalog, search


HEADER = "NAME,TYPE,DESCRIPTION,PATH,HEIGHT,.PACKAGE,.MANF_P#,.MANF\n"


class ChilaBoardCatalogTests(unittest.TestCase):
    def test_windows_csv_keeps_candidates_and_reports_malformed_rows(self):
        payload = (
            HEADER
            + "LM1117,PCBLIB,Footprint,AltiumPCBLIB/POWER.PcbLib,,SOT-223,,\n"
            + 'VREG_1117,SCHLIB,Regulator µA,AltiumSCHLIB/POWER.SchLib,,SOT-223,"LM1117, AMS1117",Vendor\n'
            + "BROKEN,SCHLIB,Invalid,../bad.SchLib,,,,\n"
        ).encode("cp1252")
        records, encoding, rejected = load_catalog(payload)
        self.assertEqual(encoding, "cp1252")
        self.assertEqual(rejected, [4])
        [part] = search(records, "ams1117", "symbol")
        self.assertEqual((part["name"], part["match"]), ("VREG_1117", "exact"))
        self.assertEqual(search(records, "ams1117", "footprint"), [])
        self.assertEqual(len(search(records, "sot-223", None)), 2)

    def test_requires_catalog_columns_and_nonblank_query(self):
        with self.assertRaisesRegex(ValueError, "expected ChilaBoard columns"):
            load_catalog(b"name,price\nPart,1\n")
        with self.assertRaisesRegex(ValueError, "part number"):
            search([], "   ", None)


if __name__ == "__main__":
    unittest.main()
