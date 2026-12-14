# Altium handoff and schematic connectivity check

The handoff starts from a verified Board Factory prototype review ZIP. Use a copy of the low-voltage STM32F030K6 pilot as the first import. The output preserves the KiCad project and local libraries alongside the original Gerber, drill, BOM, and schematic references. Its manifest records the accepted revision and input hash, the source ZIP hash, and the SHA-256 of every included payload. Two preparations from the same source produce byte-identical handoffs on the same toolchain.

## Prepare the handoff

```sh
npm run engineering:altium:handoff -- prepare \
  --review path/to/review.zip \
  --zip-sha256 RECORDED_REVIEW_ZIP_SHA256 \
  --output path/to/altium-handoff.zip
```

Use the ZIP hash from the Board Factory run or review artifact record. Save the handoff hash printed by the command.

## Import on Windows

Extract the handoff to a scratch directory. Keep the two KiCad library tables and local library files under `electronics/` alongside the schematic and PCB. Use Altium Designer's KiCad Importer to import the design as a scratch project. Check the import log, layer mapping, and reference designators, then open the imported schematic and use **Design > Netlist For Project > Protel** to export a Version 1 text netlist. [KiCad Importer](https://www.altium.com/documentation/altium-designer/design-tools-interfacing/kicad-import) · [Netlist export formats](https://www.altium.com/documentation/altium-designer/design-tools-interfacing)

```sh
npm run engineering:altium:handoff -- compare \
  --handoff path/to/altium-handoff.zip \
  --handoff-sha256 RECORDED_HANDOFF_SHA256 \
  --altium-netlist path/to/altium-export.net
```

The comparison checks the component references and electrically connected pin groups. It records renamed nets with identical connectivity separately and reports single-pin groups separately because the Protel Version 1 export can omit them. Exit code 0 indicates matching connectivity, 1 indicates differences, and 2 indicates an invalid input. Check net names, ERC, PCB layout, clearance, and CAM separately in the applicable native tools. [Protel format reference](https://www.altium.com/documentation/altium-designer/scripting/script-example-analysis)

## Current evidence

The existing 29-component pilot was freshly opened and exported by native KiCad. A Protel-format fixture derived from that export matched all 17 connected groups. Moving one pin produced a failed comparison with one missing group and one unexpected group. The fixture establishes local parser and diff behavior. The Windows Altium import and live MCP session remain pending.
