# Phase 0 toolchain and STM32 reference results

## Result

The fixed STM32 reference completed the real KiCad, ngspice, Arm firmware and FreeCAD paths on this Apple Silicon Mac. The strict native run returned success with zero ERC and DRC errors. Engineering approval and physical board operation remain open.

Validated run: `20261208T204804Z-7c2d2d`, started 9 December 2026 at 00:18:04 Asia/Tehran. Run identifiers and raw timestamps use UTC.

## Installed toolchain

- KiCad 10.0.8, installed in the project's `.tools/apps/KiCad` directory.
- FreeCAD 26.3.0, installed in `.tools/apps/FreeCAD.app`.
- ngspice 47, Arm GNU GCC 16.2.0 and Arm GNU Binutils 2.47.
- CMake 4.5.1, Ninja 1.13.2, OpenOCD 0.12.0 and Python 3.12.16.
- libopencm3 register headers at commit `a3977e14519e4cff8d1feb96445655465797908b`.

Both CAD disk images matched the SHA-256 values recorded in `engineering/toolchain.lock.json` before installation. Project-local CAD installation avoids the administrator-only system demo directory. Executable versions and resolved paths are captured in each run's `toolchain.json`.

The project lock records validated executable versions, exact CAD image URLs/hashes and source revisions. Homebrew provisions formulae from the available tap; the doctor rejects unvalidated version changes. Updating those versions requires an intentional lock change and another compatibility run.

## Reference and source adaptations

The fixture uses STM32F030K6T6TR in LQFP32 on a four-copper-layer, 69 by 50 mm, nominally 1.6 mm board. It is adapted from Daniel Vilas's MIT-licensed STM32 reference designs, pinned at commit `f1a4f9eb2007e59d810d3d31eb38c6de61151e5c`.

The original file hashes and license are retained. The [local change record](../../engineering/reference-stm32/LOCAL-CHANGES.md) lists unused sheet-port annotations, removal of disconnected legacy BOOT1/PB2 material, PB3 naming, two repaired ground-zone connections, copper-stub cleanup and metadata alignment. Check severities were not weakened. Working copies apply 0.20 mm copper-clearance and 0.25 mm copper-edge rule floors.

The two-layer sensor/control product pilot remains Phase 2 work. The reference's four-layer stack-up is explicit in the contract, generated metadata and fabrication files.

## Native electronics and manufacturing checks

- ERC: zero errors and 15 warnings.
- DRC: zero errors and 31 warnings, with no remaining schematic parity issues.
- Independent schematic-netlist versus PCB readback: 139 connected pads and all six firmware/debug contract signals agree.
- Native exports include the four copper layers, masks, legends, paste and board outline, without courtyard or drawing layers in the manufacturing Gerber set.
- Plated and non-plated Excellon files are separate. All four non-plated mounting-hole positions and diameters agree with the native PCB readback.
- Gerber, drill and placement files use the same plot origin, source coordinate `(100, 120)` mm, with millimetre output.

The 15 schematic warnings consist of alternate net labels, remaining wire-end annotations and cached-symbol differences. The 31 PCB warnings are cached-footprint differences against the installed standard libraries. Their full native descriptions are retained. Cached geometry has not been silently replaced. These warnings remain engineering review items.

## Simulation

The exported deck uses the actual R3/C11 reset network, 10 kOhm and 100 nF, at nominal 3.3 V. ngspice returned 3.3 V DC, a 159.158 Hz cutoff and a 1.000 ms time constant. Independent nominal calculations predict 159.154943 Hz and 1.000 ms. The settled result is 3.29985 V.

This verifies the ideal nominal RC fixture. MCU pin loading, reset-threshold qualification, regulator behavior and the full board are outside that simulation. The repository's existing external ngspice verification harness also passed after tool installation.

## Firmware

GCC produced matching ELF, HEX and BIN files. The flash image is 704 bytes. The ELF identifies ARMv6S-M and Thumb-1, the reset vector is `0x08000271`, the initial stack pointer is `0x20001000`, and 4,092 bytes remain reserved between static storage and the initial stack.

The fixed firmware uses HSI at 8 MHz, samples PA0, sends raw values on USART1 PA9 at 9600 baud, configures PA10 receive and toggles the active-low PB5 LED. It preserves PA13/PA14 for SWD. ST-LINK/STM32F0 OpenOCD configuration loaded successfully without initializing or programming a physical probe.

## Mechanics

Headless FreeCAD imported the native board-only STEP and produced a native FCStd document, STEP files and STL meshes for the board, tray and lid. Solids passed validity checks. Board-to-tray overlap volume is zero. Four mounting locations come from the same PCB revision.

The tray envelope is 83 by 64 by 26.6 mm; the separate lid is 2 mm thick. Component headroom uses an explicit 15 mm assumption. Connector cut-outs, measured component heights, fastener fit and as-built enclosure dimensions are not established by this fit study. Change the reference parameters and regenerate to change the generated solids.

## Repeat the run

From the repository root:

```sh
npm run engineering:bootstrap
npm run engineering:doctor
npm run engineering:phase0 -- --strict-native
```

Each run gets its own directory and ZIP under `dist/engineering/phase-0/`. `latest.json` identifies the last attempt. The package includes native design files, manufacturing exports, numerical inputs/results, firmware sources/binaries, mechanical sources/exports, command logs, native findings and a SHA-256 file manifest.

Repository validation passed formatting, lint, TypeScript and all 74 existing tests. The eight engineering verifier tests passed, including failure injection and KiCad 10 name-only net serialization. Python source also passed Ruff lint and formatting checks.

## Phase boundary

Phase 0 completes toolchain provisioning and a reproducible fixed-reference execution path. Prompt-based synthesis, the shared engineering service, persistent jobs and workbench run controls remain in Phases 1 and 2. Physical power, ADC, UART and SWD operation, sourcing, complete electrical review and final mechanical fit remain open. No manufacturing order or hardware programming was performed.
