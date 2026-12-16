# Independent reference CAD attribution and scope

These files are a new, independent engineering reference. They do not reproduce the original commercial product, a TI reference-design CAD package, or a tested factory-ready inverter.

Selected symbols, footprints and generic package STEP models originate from the KiCad community libraries distributed with the locally installed KiCad 10.0.8 application. Their exact installed source-file SHA-256 values are recorded in each project's lib/provenance.json and parts package-model records. An upstream Git revision has not been inferred from the application version.

Upstream projects:

- https://gitlab.com/kicad/libraries/kicad-symbols
- https://gitlab.com/kicad/libraries/kicad-footprints
- https://gitlab.com/kicad/libraries/kicad-packages3D

The selected library subset is redistributed under CC-BY-SA 4.0 with the KiCad electronic-design exception. The original library license and full CC legal code are retained in licenses/ and copied into each project's lib/licenses/. Flattened inherited symbols, local library names, relative model references and selected value fields are adaptations of the cited library data; the circuit architecture and connections are independent work. Native derived design files are subject to the library's electronic-design exception, rather than a claim that the upstream libraries are proprietary.

The independently drawn ISO7742, UCC27211, SCT040H65G3-7 and quad-AND symbol pin tables use manufacturer datasheet facts cited by component-evidence.json. They are not vendor-distributed CAD. The HSOF MOSFET drawing adapts the cited KiCad stock symbol with explicit physical-to-merged-CAD pad mapping. Generic package models describe nominal packages; they do not establish manufacturer land-pattern, terminal, fit, insulation, thermal or current qualification. Any generic outer-package STEP substitution is separately disclosed in package_models.model_substitution_scope.

Custom transformer, inductor, DC-block and external capacitor/LCL assemblies are actual logical circuit symbols marked off-board, with no fabricated bobbin or manufacturer physical pin map. Their intended connections appear in the editable schematic and XML netlist. Separate terminal interfaces are populated on the native PCB, and placed-part counts exclude those unselected external assemblies and mounting features. Unselected terminal and passive land patterns are candidates, not verified procurement or rating selections.

Native ERC, DRC, schematic-to-PCB parity and measured routing counts are reported without suppressing violations. Unconnected power-board paths, open protective-earth/chassis interfaces, power current density, winding construction, floating bias supplies, switching/thermal behavior, grid protection and physical validation remain explicit design gates. No render, native check, or BOM total authorizes grid connection or manufacture.

## Native power-layout candidates and local package adaptations

The four-layer MPPT candidate declares 69.6 µm copper per layer; the PSFB and grid candidates declare 139.2 µm. These editable native stack-ups and the 20 µm via-barrel plating assumption are engineering inputs, not an accepted fabrication-house process. Actual polygon cross-sections, nine-contact terminal lands, native vias and uniform-strip DC screens are recorded in each power board's power-copper-plan.json and power-conductor-screen.json. These screens do not establish temperature, AC loss, current sharing, commutation inductance, insulation or a continuous operating rating. Native routing findings remain in the final unfiltered KiCad reports. Removed redundant track stubs are recorded as actual geometry changes followed by complete native checks.

The sourced Würth 74650194 M4 terminal is represented by its installed KiCad nine-contact footprint and generic package model. Its published 85 A maximum at 20 °C depends on PCB, cable and lug construction; it does not qualify the actual hot assembly or provide an inferred high-voltage insulation rating. Source: https://www.we-online.com/components/products/datasheet/74650194.pdf .

The local C6D10170H land pattern adapts the cited KiCad TO-247-2 footprint to a 1.8 mm finished-hole target and 2.8 × 4.5 mm pads, retaining 10.9 mm pitch versus the datasheet's 10.88 mm BSC. The maximum 1.33 × 0.68 mm rectangular lead would leave negligible clearance in the stock 1.5 mm hole. This override still requires manufacturing and purchased-part fit review. The metal case is cathode; different rectifier case nets cannot share a bare conductive heatsink. Source: https://assets.wolfspeed.com/uploads/2024/02/Wolfspeed_C6D10170H_data_sheet.pdf .

The SCT040H65G3-7 adaptation follows the ST recommended land-pattern dimensions: drain 9.75 × 12.20 mm, lead pads 3.50 × 0.80 mm and overall toe-to-drain span 16.90 mm, with an enlarged courtyard. These are explicit local edits to the licensed stock KiCad footprint, not imported ST CAD. The separate Kelvin-source and power-source PCB nets join only through the actual device's intrinsic source structure. Source: https://www.st.com/resource/en/datasheet/sct040h65g3-7.pdf , page 9.

Grid C530/C531 use the WIMA MKP4O141006J00KSSD candidate's published 31.5 × 20 × 39.5 mm envelope and 27.5 mm lead pitch. Their 3D envelope is labeled as a datasheet dimension envelope; no generic MKS STEP is presented as an exact MKP model. Hot switching ripple, pulse life and purchased-part fit remain unqualified. Source: https://www.wima.de/wp-content/uploads/media/WIMA_Main_Catalogue_2026.pdf , pages 48–49.

C305/C306/C430/C431 are external unselected capacitor-bank electrical targets, with empty footprints and no claimed physical pin map. Credible 470 µF parts require larger bodies and separate ripple/lifetime review than the former generic cans. Existing real M4 rail interfaces expose the bank connections, but the necessary local HF bypass and short low-inductance bank loop are unresolved. External logical components remain separate from the placed PCB bill of materials.

Only the two controllers export Gerber and drill inspection candidates. Each CAM set is bound to the exact native PCB, schematic, verification report, source revision and successful native export command/log hashes. These files retain inspection-only status; no power-board CAM or manufacturing approval is implied.
