"""Freeze only reviewed KiCad symbols/footprints used by the STM32 pilot."""

import copy
import hashlib
import json
from pathlib import Path

from common import ROOT, require
from pilot_sexpr import Atom, child, children, dumps, loads


def main():
    share = Path(require("kicad-cli")).parent.parent / "SharedSupport"
    destination = ROOT / "engineering/library/v1"
    destination.mkdir(parents=True, exist_ok=True)
    symbols = [
        ("MCU_ST_STM32F0", "STM32F030K6Tx"),
        ("Regulator_Linear", "MCP1700x-330xxTT"),
        ("Device", "R"),
        ("Device", "C"),
        ("Device", "LED"),
        *(("Connector_Generic", f"Conn_01x{count:02d}") for count in [2, 3, 4, 5]),
        ("Mechanical", "MountingHole"),
        ("power", "PWR_FLAG"),
    ]
    records, cache = [], []
    for library, name in symbols:
        source = share / "symbols" / (library + ".kicad_sym")
        all_symbols = {
            item[1]: item for item in children(loads(source.read_text()), "symbol")
        }

        def flatten(symbol_name, all_symbols=all_symbols):
            symbol = copy.deepcopy(all_symbols[symbol_name])
            extends = child(symbol, "extends")
            if extends:
                parent = flatten(extends[1])
                parent_name = parent[1]
                inherited = [
                    item
                    for item in parent[2:]
                    if not (isinstance(item, list) and item[0] == "property")
                ]
                for item in inherited:
                    if isinstance(item, list) and item[0] == "symbol":
                        item[1] = item[1].replace(
                            parent_name + "_", symbol_name + "_", 1
                        )
                symbol = [
                    Atom("symbol"),
                    symbol_name,
                    *inherited,
                    *[item for item in symbol[2:] if item[0] not in ("extends",)],
                ]
            return symbol

        symbol = flatten(name)
        cache.append(symbol)
        records.append(
            {
                "kind": "symbol",
                "name": f"{library}:{name}",
                "source_sha256": hashlib.sha256(source.read_bytes()).hexdigest(),
            }
        )
    (destination / "BoardFactory.kicad_sym").write_text(
        dumps(
            [
                Atom("kicad_symbol_lib"),
                [Atom("version"), 20241209],
                [Atom("generator"), Atom("kicad_symbol_editor")],
                *cache,
            ]
        )
        + "\n"
    )
    footprints = [
        "Package_QFP:LQFP-32_7x7mm_P0.8mm",
        "Package_TO_SOT_SMD:SOT-23",
        "Resistor_SMD:R_0805_2012Metric",
        "Capacitor_SMD:C_0805_2012Metric",
        "LED_SMD:LED_0805_2012Metric",
        "MountingHole:MountingHole_2.7mm_M2.5",
        *(
            f"Connector_PinHeader_2.54mm:PinHeader_1x{count:02d}_P2.54mm_Vertical"
            for count in [2, 3, 4, 5]
        ),
    ]
    folder = destination / "BoardFactory.pretty"
    folder.mkdir(exist_ok=True)
    for name in footprints:
        library, item = name.split(":")
        source = share / "footprints" / (library + ".pretty") / (item + ".kicad_mod")
        # 3D models are not redistributed. The native footprint geometry is unchanged.
        text = source.read_text()
        model = loads(text)
        model = [
            node
            for node in model
            if not (isinstance(node, list) and node and node[0] == "model")
        ]
        (folder / (item + ".kicad_mod")).write_text(dumps(model) + "\n")
        records.append(
            {
                "kind": "footprint",
                "name": name,
                "source_sha256": hashlib.sha256(source.read_bytes()).hexdigest(),
            }
        )
    (destination / "provenance.json").write_text(
        json.dumps(
            {
                "kicad_version": "10.0.8",
                "library_version": "1.0.0",
                "source": "Official KiCad 10.0.8 application libraries",
                "transformations": [
                    "Derived symbols flattened without changing pins",
                    "External 3D model references omitted",
                ],
                "assets": records,
            },
            indent=2,
        )
        + "\n"
    )
    print(f"Frozen {len(symbols)} symbols and {len(footprints)} footprints")


if __name__ == "__main__":
    main()
