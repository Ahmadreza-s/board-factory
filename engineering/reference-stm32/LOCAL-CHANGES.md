# Reference adaptations and review findings

The original source commit and hashes are preserved in `upstream.json`; the MIT notice remains in `hardware/LICENSE.upstream`. The vendored design has the following explicit local corrections for the selected STM32F030K6 reference.

- Mark NRST, BOOT0, PF0 and PF1 hierarchical sheet pins as having no external parent-sheet connection. Their internal reset, boot and oscillator circuits remain connected.
- Remove floating legacy BOOT1/PB2 labels and their disconnected wire. STM32F030K6 does not provide the old board's PB2/BOOT1 connection.
- Rename obsolete SWO labels to PB3, including the board silkscreen. PB3 is exposed as GPIO; the reference firmware does not claim SWO trace support.
- Change R1 pad 2 and C6 pad 1 to explicit solid GND-zone connections. This resolves the two incomplete top-layer thermal connections without reducing the minimum spoke-count rule. Assembly and solderability still require review.
- Remove four sub-0.18 mm unconnected copper stubs identified by native DRC. Native connectivity and full connected-pad readback are rerun after the change.
- Trim a leading space from two capacitor MPN fields and synchronize the existing J6/SW2 supplier fields between schematic and PCB. Supplier identifiers are inherited metadata, not verified availability or procurement approval.

For every run, the working copy additionally enforces 0.20 mm minimum copper clearance and 0.25 mm copper-to-edge clearance, records the previous and effective rules, refills zones, and writes explicit library tables against the installed KiCad 10 libraries. Check severities and violations are not suppressed.

Warnings about cached symbols/footprints differing from the installed standard libraries remain available for review. The cached design geometry is preserved instead of silently replacing footprints. Alternate labels on connected nets and remaining schematic wire-end warnings are retained in the native reports.

The package is a toolchain and engineering review fixture. Component sourcing, full electrical review, physical operation, connector openings, measured component heights and enclosure/fastener fit remain open.
