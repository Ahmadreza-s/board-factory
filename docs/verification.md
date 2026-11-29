# Engineering verification

The default switching model produced **225.223 V RMS** across the load. An independent run of its exported deck in **ngspice 47** produced **225.218 V RMS**, a difference of **0.0023%**. The TypeScript solver resolves ideal PWM switching edges and advances the filter state analytically between edges. ngspice evaluates the separately defined triangle-wave comparator and integrates its transient response.

## Numerical results

- **Power stage.** The fixture uses a 400 V DC link, modulation index 0.8, 16 kHz carrier, 50 Hz fundamental, 2.2 mH series inductance, 0.2 Ω series resistance, 4.7 µF shunt capacitance and a 36 Ω resistive load. The comparison covers 80–120 ms after starting from zero. Inductor current was 6.375936 A RMS in TypeScript and 6.375910 A RMS in ngspice. Tightening the SPICE maximum integration step from 0.977 µs to 0.244 µs reduced the default output-voltage difference from 0.15% to 0.0023%. The test allows 0.1% RMS error to accommodate numerical differences between ngspice builds.
- **Circuit lab.** Its default 1 kΩ / 100 nF low-pass network produced 3.300 V DC in both solvers. All 101 AC points from 10 Hz to 1 MHz were checked. The largest absolute difference in magnitude was 5.0 × 10⁻⁸ V. The largest phase difference was 0.000282° after converting ngspice’s printed radians to degrees. These figures include rounding in ngspice’s batch output.
- **ACQ4 inputs.** A 3.3 V step gave 2.08600–2.08605 V at one RC time constant across the stock and edited decks. The nominal analytical result is 2.085998 V. The edited fixture uses 1 kΩ / 10 nF, 2.2 kΩ / 47 nF, 4.7 kΩ / 100 nF and 1 kΩ / 47 nF on the four inputs. Sensor impedance, component tolerances and ADC sample loading require a separate error budget.

## Manual schematic editor and PCB

Eight additional circuit fixtures were simulated from their exported SPICE files and compared with the JavaScript numerical solver. The switched 3.3 V LED gave 1.807549 V at its anode with closed contacts and 3.299998 V with open contacts. Replacing it with the silicon diode gave 0.658807 V. The bipolar stage collector was at 0.124990 V. The source-tied 2N7002 MOSFET switch model produced 0.040679 V at its drain with a 2.721053 V gate. Additional MOSFET fixtures placed the output at 2.160939 V in saturation and 3.300000 V in cutoff. The RLC low-pass output was 3.3 V at DC. Each sweep covered 101 points from 10 Hz through 1 MHz. The largest node voltage difference was 19.5 µV in the open-contact fixture, whose off resistance is 1 GΩ. The semiconductor decks use simplified room-temperature models. Device charge, tolerance spreads, light output and thermal behavior require separate characterization.

Gerbonara and GEOS independently reconstructed copper islands and drill connectivity on three exported designs. The switched LED board had 10 component pads, 16 plated holes and a 0.790 mm minimum copper gap. The compact MOSFET board had 13 pads, 8 plated holes and a 0.300 mm gap with a required 0.200 mm clearance. The NPN board had 11 pads, 15 plated holes and a 0.375 mm gap. All three had four distinct connected nets and four mounting holes. The script also parsed native KiCad PCB, schematic and land patterns, compared every component pad and drill to the manufacturing films, and checked top legend against mask openings. Resistor or capacitor values outside the sourced catalog retain an explicit procurement task in the exported BOM.

## Fabrication and firmware

Two ACQ4 export packages were checked. The stock board had 0.650 mm minimum clearance between different copper nets, 15 plated holes, four non-plated mounting holes and 49 IPC-D-356A records. An edit rotating U1 by 90° and moving R3 to (18.5, 16) mm produced a new route with 0.275 mm clearance, 20 plated holes, four mounting holes and 54 electrical-test records. Both passed the design's 0.25 mm copper clearance requirement.

Gerbonara parsed the emitted Gerber, Excellon and IPC files. A separate GEOS geometry calculation compared the plotted copper with the net-assigned artwork, checked edge and hole clearances, and checked the top legend against actual mask openings. Every drill was compared by position and diameter, and every component test record by pin, net and coordinates. KiUtils parsed the PCB, schematic and 13 land patterns. The schematic contained 13 electronic components, 38 connected-pin labels and six explicitly unconnected pins. The board also includes four mounting footprints.

All five stock Intel HEX files matched fresh builds from their own exported C source and Makefile using **AVR-GCC 14.2.0** and **avr-libc 2.2.1** with ATtiny1614 support. Each image contains 750 flash data bytes. A source build with a 3292 mV ADC reference and a 500 ms interframe delay also compiled. Custom firmware settings require a matching rebuild.

These checks cover two specific board placements and the stated simulation fixtures. A manufactured prototype, thermal and EMC testing, insulation testing, independent design review and grid qualification remain outside the evidence. The ACQ4 package implements the low-voltage acquisition subsystem. The power-stage numerical fixture represents an ideal independent design with a resistive load.

## Reproduce

From the project root, install the project's locked Node dependencies with `npm ci`. Install ngspice 47 and run the exported-deck checks.

```sh
node --import tsx scripts/verification/verify.ts
```

For the independent CAM checks, use a Python 3.12 virtual environment with the packages below. For the firmware comparison, put GNU Make, AVR-GCC 14.2.0, AVR binutils and the ATtiny1614 avr-libc 2.2.1 runtime on the tool path. A different compiler can generate a working image with different bytes.

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install gerbonara==1.6.3 kiutils==1.4.8 shapely==2.2.0
node --import tsx scripts/verification/verify.ts --cad --avr
```

Each optional flag may be used individually. The harness accepts executable paths in `NGSPICE`, `PYTHON`, `AVR_GCC` and `AVR_OBJCOPY`. Add `--keep` to retain the generated decks, logs and exported PCB files in the printed temporary directory. The project's built-in numerical and board-regression tests run with `npm test`.

## Studio browser verification

The production build passed 64 automated regression tests and the TypeScript check. The browser interaction suite exercised WebGL picking, pin inspection, placement and undo, manual copper edits, a saved thermal assumption, CSV export, project switching and firmware settings. Every primary route fit within the tested 390 px and 768 px viewport widths. An automated axe scan of the seven top-level views reported zero WCAG 2 and 2.1 A/AA violations within the tested rule set.

The motion suite sampled the rendered assembly during all six directed transitions between Assembled, Exploded and Housing. It checked intermediate poses, a reversal while the lid was moving, eased rotation controls, continuous orbit and the reduced-motion preference. Timeline timings follow wall-clock time and the available frame rate depends on the browser and graphics hardware. A local HTTP worker check compared the bytes and cache validators for all 88 deployed static assets with the production build.

The feedback workflow used a generated 32-reading CSV fixture to exercise import, fitting, eight held-out rows, a suggested capacitor change from 16 nF to 18 nF, model export and project persistence after reload. These readings verify application behavior. Physical model accuracy requires measurements from real boards.

## Public GitHub Pages deployment

The November 29, 2026 production check opened all seven workspaces directly under `/board-factory/`. Chromium loaded the WebGL assembly, switched to Exploded, returned through browser history, imported the supplied two-page PDF using its PDF.js worker, and generated a new fabrication ZIP. The check also fetched the original PDF, a board-analysis skill, the NEO and remote sample bundles, the SVG logo and the assembly video from the public host. Run `npm run test:pages` to repeat the check against the [live site](https://ahmadreza-s.github.io/board-factory/).

The Board Factory identity update passes 68 automated tests and the desktop/mobile interaction checks. The camera regression covers fixed world scale during drag, inertia and named views, independent wheel and pinch zoom, resize and fit reset. Chromium also verified migration of an earlier saved workspace, measurement records and training stamps, restoration of an earlier project export, preservation of storage backups, and the new navigation logo and favicon. Both sample engineering archives were regenerated with the current document and KiCad identifiers.

## Board Factory 1.2.0 circuit study

The whole-board study passes 74 automated tests in total, including ACQ4 agreement for all 13 parts and 44 pins, six isolated no-connects, edited filter values and positions, signal-board footprint mappings, all four catalog examples, remote header numbering and emitter polarity, and explicit unavailable/concept boundaries. The NEO functional map covers every modeled reference without claiming a manufacturer electrical netlist.

The production Chromium study suite checks named-net membership, section focus, full SVG export while focused, JSON export, independent pan and zoom, synchronization after a resistor edit, remote inter-board wiring, an incompatible supply profile, generic-project board choices and the corresponding 3D assembly. It also checks 390 px and 768 px layouts and reports no WCAG A/AA violations in its tested views. The seven-workspace accessibility suite reports no violations. Existing studio, motion and feedback browser suites remain passing. Run `npm run check`, build with `npm run build`, then run `npm run test:schematics`, `npm run test:ui`, `npm run test:accessibility`, `npm run test:motion` and `npm run test:training` sequentially to repeat these checks.
