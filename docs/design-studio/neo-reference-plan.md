# Independent NEO-inspired inverter: acceptance and phase plan

Status: engineering implementation in progress. This is an independent design, not a recovered Growatt circuit or an exact replacement for a commercial product. The PDF supplies product-level reference context only. Existing source-study ZIPs are not native inverter implementation evidence.

## Design boundary

The initial selected architecture has four independently controlled synchronous PV boost stages feeding an 80V low-voltage bus, one isolated phase-shifted full bridge feeding a 420V DC link, and a 40kHz unipolar full bridge with an LCL output filter. The upper AC target is 2.5kW at 230V; available PV voltage/current and actual losses constrain the achievable power. The PV study window is 16–55V with a 60V maximum and an 18A per-input claim, rather than a promise of 2.5kW at every voltage.

The transformer ratio, winding candidates and command/effective-duty budgets are bound to `specification.json`. The independent headroom screen includes the low LV corner, primary bridge/copper drop, normal HV-link peak, hot rectifier drop, output-filter reserve, leakage-current commutation, deadtime and control reserve. It must distinguish commanded phase shift from usable secondary effective duty, rather than subtracting the same loss twice or ignoring it. Core flux uses the actual applied primary volt-seconds. Finished winding construction, leakage, losses, current density and insulation remain separate evidence gates.

Independent review also found that 275Vac exceeds the declared modulation reserve at the low DC-link corner. The new candidate therefore explicitly uses 180–260Vac; the commercial source's 180–275V range is retained as a reference claim rather than a completed requirement. The upper-voltage gap stays visible. Source nominal ratings and a successful 230V simulation cannot erase this limitation.

## Acceptance phases

### N0 — Requirements, topology and evidence contract

Freeze the machine-readable specification, units, board split, operating/fault windows, stage efficiency assumptions, voltage/current ratings and source provenance. Assign custom magnetics, enclosure, thermal, isolation, protection and grid-connection gaps explicitly. Exit requires a feasible declared power envelope and no claim of exact Growatt implementation or physical approval.

### N1 — Independent calculations and component constraints

Recompute every operating corner without importing the producing calculator. Check PV power/current derating, boost duty/ripple/peak and RMS currents, PSFB gain and usable duty at the worst LV bus, transformer volt-seconds/flux and assumed core bounds, rectifier/choke stress, 100/120Hz DC-link energy/ripple, precharge/discharge energy and LCL resonance/reactive demand/current. Compare selected part ratings and declared margins to the actual operating envelope. Unknown winding/core/thermal parameters remain open gates.

### N2 — Actual schematic and electrical semantics

Require editable KiCad schematics and a netlist exported by the installed native KiCad tool. Verify component identities, real package pin assignments, expected switch/inductor/diode/capacitor paths, gate-driver supplies and references, sensing/protection connections, connector polarity, PE/chassis handling and the declared isolation domains. Run native ERC and retain its actual output. A block diagram, passive-pin placeholder or self-reported successful JSON cannot satisfy this phase.

### N3 — Executed simulation and fault scenarios

Run real ngspice decks and independently inspect actual trace files. Bind logs, tool versions, decks/models and traces by SHA-256. Verify the declared corner/load/startup tests, switched gate timing and nonoverlap where modeled, current/ripple/power balance, bus behavior and LCL response. State whether models are ideal, averaged, behavioral or device-specific. An ideal averaged converter does not establish transistor switching loss, transformer leakage, control stability, EMC or grid compliance.

Retain the complete adaptive solver bytes with compressed and uncompressed hashes. Check every published CSV preview point against actual solver samples. Power/RMS calculations use timestamp-weighted measurements; gate timing uses ordered native threshold crossings. If separate time resolutions are necessary, demonstrate convergence of the power waveform and execute a fresh fine-step edge run from an actual saved coarse state with the same absolute phase and stimuli. A coarse interpolation cannot substitute for measured fine-step deadtime. Preserve rejected legacy component characterizations and actual native failures.

### N4 — Target controller and protection implementation

Require both actual STM32G474 target images with startup/vector/data/BSS/linker evidence and cross-compiler logs. Separate portable host algorithm tests from implemented GPIO/HRTIM/complementary deadtime/ADC synchronization/fault hardware paths. A target that safely holds outputs off is a useful build baseline and remains partial for inverter operation. HIL, programming, board timing and energized tests retain their actual pending state.

### N5 — Native PCB and 3D implementation

Inspect actual KiCad readback, connectivity, route/via counts, unrouted nets, outline, copper/clearance/isolation constraints and source-bound 3D geometry. A placed but unrouted PCB remains a draft. Run native DRC and parity checks against the same exact files. Controller-board completion cannot complete missing power-stage routing. Generic package models, custom transformer/inductor envelopes and assumed heatsinks are labeled honestly; STEP/GLB appearance cannot prove isolation or thermal performance.

### N6 — Independent digital package

Publish immutable source/specification/model/tool/trace/firmware/CAD identities and an explicit result for every gate. All required digital implementation phases must pass before the report can say the digital reference is complete. Each role package must include the actual corresponding native evidence and its unresolved limitations. Engineering approval, manufacturing readiness and physical qualification remain false/pending until independently supported.

### N7 — Physical and safety qualification

Actual construction, magnetics characterization, thermal tests, protection timing, isolation/withstand, conducted/radiated behavior and applicable grid/safety qualification require separate equipment, procedures and review. This phase cannot be satisfied by software, a datasheet claim or a downloadable archive. No grid connection, hardware energizing or physical programming is authorized by this acceptance runner.

## Executable and independent criteria

[scripts/lab/test-neo-reference.py](../../scripts/lab/test-neo-reference.py) will evaluate the exact project files and produce [acceptance.json](../../engineering/projects/neo-reference/acceptance.json). Missing evidence produces pending/partial status; contradictory evidence fails. The runner never upgrades unexecuted, unrouted, idealized or host-only work into a completed production inverter. Negative tests intentionally change numerical bounds, graph connections, source hashes and approval claims to prove rejection.

Run the independent oracle tests with `.venv-engineering/bin/python -m pytest -q tests/test_neo_reference_acceptance.py`. Run actual independent KiCad exports/ERC/DRC and safe host/readelf verification with `.venv-engineering/bin/python scripts/lab/test-neo-reference.py --rerun-native --work <isolated-evidence-directory>`. The normal exit code distinguishes a successfully evaluated partial reference from a contradiction; `--strict` returns a nonzero result while required digital implementation gates remain open.

The scope uses the established relations for [CCM boost sizing](https://www.ti.com/lit/an/slva372d/slva372d.pdf), the need to account for [PSFB effective-duty loss](https://www.ti.com/document-viewer/lit/html/slup414), and the LCL resonance model in [TI's inverter design guide](https://www.ti.com/lit/ug/tidue53j/tidue53j.pdf). These documents support analytical checks, not a copied circuit or certification. STM32G4 target/peripheral behavior is checked against [ST's RM0440 reference manual](https://www.st.com/resource/en/reference_manual/dm00355726-stm32g4-series-advanced-arm-based-32-bit-mcus-stmicroelectronics.pdf).

## Evidence handling

The acceptance owner edits only its runner/tests/English records and acceptance JSON. Native execution uses isolated working outputs and preserves existing source-study/native histories. No Next.js build, Git mutation, deployment, part order, grid connection or hardware programming is performed here. The final English report records measured results, exact hashes, failures and remaining gates rather than estimated completion percentages.
