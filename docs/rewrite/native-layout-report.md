# Native schematic and PCB layout rebuild

Recorded 2026-12-14. Reviewed synthesis skill `stm32-sensor-control` **1.2.0**, family profile **1.1.0**, layout policy **stm32-layout-v2**. The supported electrical family and 80–100 × 55–75 mm limits are unchanged.

## Delivered behavior

The native PCB is placed around the selected LQFP32 pads. The power-entry/regulator/input/output capacitors form a compact upper-left cluster. Every MCU supply capacitor has an explicit short front-copper connection, with local ground-plane access. C5 **10 nF** and C6 **1 µF** both decouple **VDDA pin 5**; C6 is not treated as an arbitrary distant bulk capacitor. Reset, boot, I2C pulls, LED and control resistors follow their actual pin sides. The analog network follows PA0/PA1 even when the caller swaps channel roles. Edge headers retain their exact pin assignments, rectangular pin-1 pads, printed connector functions and individual pin/net labels. Four original mounting holes and screw access remain reserved.

The schematic is a new, wired A3 drawing with nine functional sections: power, reset/boot, MCU, analog input, serial buses, local decoupling, LED, SWD and logic output. It retains the exact controlled symbols, MPNs and connectivity. Native wires have an explicit **0.1524 mm** stroke: the previous zero-width source produced electrically connected but invisible `stroke:none` SVG wire paths. Series resistors and their values are horizontal and electrical anchors share the 1.27 mm grid. The printed title-block revision is bounded to eleven characters, while comment 2 retains the full design revision.

Native SVGs are exported separately:

- `preview/schematic/sensor-control.svg`: actual KiCad functional schematic.
- `preview/pcb/sensor-control.svg`: **top view**, F.Cu/F.Silkscreen/Edge.Cuts. Backside floods and duplicated internal F.Fab references are excluded from this layer view.
- `preview/pcb/sensor-control-back.svg`: **mirrored rear view**, B.Cu/B.Mask/B.Fab/B.Silkscreen/Edge.Cuts. X is reversed relative to the front view. The native backside ground flood remains visible in this separate view.

An isolated, versioned KiCad plot theme gives the printed top labels dark contrast on a light inspection page. It changes plotting colors, without rewriting SVG geometry or changing the source board. User KiCad preferences are not modified. The full native board and manufacturing layers remain in the delivery package.

## Measurable acceptance policy

`verification/native-layout-readback.json` is measured by KiCad 10.0.8 from the final routed board. `verification/layout-quality.json` binds that board and schematic by SHA-256 and contains the policy ID, complete measurements, limits and failures. A failure blocks manufacturing/export generation. The native-design stage publishes the report location and routing summary.

- Non-mount component courtyards do not overlap and remain at least **0.25 mm** apart. Distances use courtyard centerlines; rendered courtyard strokes extend 0.025 mm on each side.
- Component courtyards remain at least **1 mm** inside the board and outside a **3 mm** mounting-screw access radius. Measured prototypes provide 2.23 mm and 7.23 mm respectively.
- Exact supply-pad locality: C3→U1.1, C4→U1.17 and C5→U1.5 each ≤**2.6 mm**; C6→U1.5 ≤**3 mm**. Each has an actual continuous **F.Cu-only path ≤4 mm**, independent of vias or planes.
- Input/output regulator capacitors remain ≤2.6 mm from their respective U2 pads; both reset pull and capacitor ≤9 mm from NRST; boot pull ≤3.2 mm; I2C pulls ≤5 mm; control resistors ≤5.5 mm; LED ≤6.5 mm.
- Each analog shunt capacitor remains ≤4.5 mm from its assigned ADC pad and ≤6 mm from its series resistor output. These are explicit layout limits, not an absolute-accuracy or EMC qualification.
- Header pin-1 origins are within 4.5 mm of an edge. Native printed pin/net labels and rectangular pin-1 markers are required.
- All exposed native reference and pin-role text is at least **0.8 mm** with **0.12 mm** strokes, with no text-bounds collisions with other text or exposed pads.
- Native routing metrics include total and per-net copper lengths, segment/via counts and non-45-degree segment counts. The B.Cu GND plane is required. The existing **0.2 mm** clearance/track minima, **0.15 mm** connection limit, routing repair bound and all ERC/DRC/parity rules remain enforced. Local GND vias were increased to **0.7/0.3 mm** diameter/drill to eliminate a measured annular connection warning, rather than weakening that rule.

## Before and after

The original user board is the immutable run `c91dea2d293c4c99bd77964a114e63d9`, attempt `812bbe9b348445c988979c205fc4efb3`, design `p3-72ddb2251bdee28e89cf`. It and the new 80×55 single-channel proof have identical complete netlists, firmware contracts and electrical part records (excluding library provenance hashes). This comparison isolates the native layout change.

Exact capacitor supply-pad center to designated MCU supply-pad distances changed as follows:

- C3→VDD1: **5.898 → 2.520 mm**; actual top-copper path **6.426 → 2.646 mm**.
- C4→VDD17: **4.057 → 2.175 mm**; path **4.372 → 2.175 mm**.
- C5→VDDA5: **5.806 → 2.275 mm**; path **6.508 → 2.275 mm**.
- C6→VDDA5: **11.032 → 2.870 mm**; path **14.101 → 3.732 mm**. The older 8.47 mm observation was distance to the closest MCU supply pin, not specifically VDDA5.

For the same 80×55 mm circuit, native routing changed from **207 to 162 segments**, **791.569 to 656.929 mm** total trace length and **25 to 21 vias**. All straight routed segments remain multiples of 45°. The new schematic has nine functional sections and 73 visible wire segments; the dual-channel drawing has 80.

Root acceptance independently read the new board with KiCad and confirmed these pad/route distances, courtyard/edge/access criteria and functional schematic composition. Its courtyard bounding-box result includes stroke width and therefore reads 0.20 mm where this centerline policy reads 0.25 mm; this is the declared geometric distinction, not a rule relaxation.

## Real-tool proofs and regression checks

All three direct native proofs below generated a new board, routed it in one bounded attempt, passed ERC/DRC with **zero errors and zero warnings**, had zero parity/connectivity failures, passed independent netlist/MPN and drill readback, generated native CAM files and passed the layout policy:

- **80×55 mm, one input, default pins:** `dist/layout-overhaul-single-07`, design `p3-a62a16a3f5b842b2ead8`; PCB SHA-256 `24798a196848976de324dd7d4339394209f91b302a822767a2e8363e572a2ad7`. Routing: 656.929 mm, 21 vias.
- **90×65 mm, two inputs, ADC roles swapped, control=PB1, 115200 baud:** `dist/layout-overhaul-dual-01`, design `p3-e63b2ee6dd3057de76ed`; PCB SHA-256 `45674d3fbcddeb277701e301d77832025e6ba74099859d7d3e40243482b407b7`. Routing: 865.496 mm, 20 vias.
- **100×75 mm, two inputs, default pins, 115200 baud:** `dist/layout-overhaul-max-01`, design `p3-37fb7396eb35db43952c`; PCB SHA-256 `a4f992ddf238620e0ca2b63e2dd138c43a3b3eff7a1f139bc88ad54da8c8313f`. Routing: 969.138 mm, 19 vias. This proof includes the final bounded title block.

The local `dist/` proofs are ignored generated evidence, not source fixtures. The product acceptance suite regenerates source-frozen, project/version-bound examples through the application and worker; its result report remains the authority for that complete journey.

Validation completed after implementation:

- **216 Python service tests passed**, four optional OpenAI SDK tests skipped.
- **50 engineering tool tests passed**.
- **16 focused layout tests passed**, including independent footprint-derived checks across 80×55, 85×60, 90×65 and 100×75 mm, supported ADC/control pin swaps, disconnected/back-layer route rejection, native KiCad authoring/parity and tampered-pad rejection.
- Ruff checks/formatting, controlled library hash validation and `git diff --check` passed. The retained KiCad helper scripts preserve bundled Python 3.9 compatibility.

## Sources and remaining engineering scope

The selected-device pin/package authority is [ST DS9773 Rev 5](https://www.st.com/resource/en/datasheet/stm32f030k6.pdf). [ST AN4080 sections 5.2–5.4 and Figure 10](https://www.st.com/resource/en/application_note/an4080-getting-started-with-stm32f0x1x2x8-hardware-development-stmicroelectronics.pdf) provide related STM32F0 family guidance on local supply/ground loops and decoupling; they are not substituted for the F030K6 pinout. The numerical placement thresholds above are this project's explicit engineering policy, not claimed ST dimensional requirements. Native plotting follows the installed [KiCad 10 command-line interface](https://docs.kicad.org/10.0/en/cli/cli.html).

Software routing and visual review do not qualify physical ADC accuracy, rail transients, thermal performance, EMC/ESD, soldering yield, connector mating, board bring-up or enclosure fit. Those require measured prototypes and their separate existing acceptance records. The exact MCU, footprints, MPNs, netlist, firmware behavior and bounded low-voltage family were retained; no unreviewed component or board family was introduced by this layout rebuild.
