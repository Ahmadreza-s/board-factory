# Independent inverter acceptance report

Status: partial engineering reference. The final combined acceptance exited 0 with all eight independent checks passed. It retains 23 freshly executed native commands. No completed production inverter, engineering approval, manufacturing readiness or physical grid qualification is claimed.

The phase exits are in [neo-reference-plan.md](neo-reference-plan.md); the machine-readable result is [acceptance.json](../../engineering/projects/neo-reference/acceptance.json). The independent oracle imports no circuit generator, simulator metric implementation or target controller.

Canonical acceptance SHA-256: `a25792b8eb8bbcfb02cd1ab1ae27b40f01ded80bfd6541bbf095d1cde3ac4b6e`. Oracle SHA-256: `bb177fd6082b66d55d86516cf30fc06eccb85703a66fa33594d89ae32828c5fa`.

## Exact design and analytical bounds

The reviewed specification is `3ea3be18aa9fc76bd9e02d3ed78452136bfa47e0a26b1d0f3375f1aa1e56a836`. The architecture uses four synchronous boosts, an 80V intermediate bus, one isolated 4:40-turn PSFB, a 420V link and a 40kHz unipolar bridge with an LCL filter. The NEO PDF supplies reference requirements, not internal manufacturer CAD or firmware.

Independent calculations reproduce a conditional 1039.997952W AC budget at four 16V/18A inputs under the assumed 0.902776 cascaded efficiency. The corresponding minimum voltage for 2.5kW at the same channel-current limit is 38.461614V. This efficiency is a design assumption, not a measured physical result. The conservative firmware availability factor is 0.900.

The hot normal-link PSFB command screen is 0.883812574, including a separately calculated 0.300302853 leakage-duty allowance; total period utilization with timing reserves is 0.943812574. The full-primary-square flux screen is 0.103970T using the minimum core area. Exact twice-line link-energy and complex LCL bounds were recomputed independently. The candidate grid window is 180–260Vac; 260–275Vac remains unmet.

## Actual ngspice evidence

All 38 scenarios and 276 producer criteria passed. The independent stream audit verified 8,102,747 complete adaptive samples, 93,301 actual public CSV points and 47,321 fresh fine-edge points, including compressed and uncompressed SHA-256 identities. The frozen generator is `6199dc6a6c7590532f30c252a67a977135a3d769b51c4c6bc194ec9321f9bf4c`; [simulation/evidence.json](../../engineering/projects/neo-reference/simulation/evidence.json) hashes to `0b4c4ec3301c9724f017a7d090d6644831ab1f8e56a87342b40482026667defd`.

Selected PSFB cases produced these independently measured bounds:

- Rectifier reverse peak: 1354.585V, below the 1400V modeled target for the 1700V candidate.
- Primary current: 53.549Arms and 75.301A peak. The same-case current/voltage commutation screen reached 0.305825 against a 0.32 budget.
- Snubber loss: 46.043W maximum average, 446.081W peak resistor power and 236.989µJ maximum half-cycle pulse energy over the complete transient traces.

Average resistor loss uses the final 2ms; peak and pulse requirements include the complete recorded transient. Finished resistor/capacitor banks, magnetics, physical device stresses and thermal performance remain unqualified. The separate LV averaged plant assumes 35W snubber loss and is not an all-corner loss bound.

Bridge power/RMS use actual full-cycle adaptive traces. Timing uses fresh 25ns, four-carrier-period replays from exact measured coarse L/C/controller/Coss states and absolute grid/reference/PWM phase. Minimum fine-window command gap was 179.660ns. Maximum functional wideband residual was 3.1985%, with minimum modeled PF 0.998929 in the selected unity-PF bridge cases. These are command/model measurements, not physical driver timing, standardized THD or grid-code evidence.

The fresh 250ns/50ns full-cycle pair used identical device-deck bytes. Independent differences were 0.04273% output power, 0.19436% input power, 0.04002% RMS current, 0.00002716 absolute PF, 0.02631° phase, 0.0021295 absolute functional residual and 0.07150A peak current. [resolution-convergence.json](../../engineering/projects/neo-reference/simulation/resolution-convergence.json) retains the exact raw/tool/source identities. This establishes the declared functional screening bounds rather than tight wideband-distortion convergence.

Five unselected legacy rectifier/RC characterizations preserve failed old voltage targets. Injected fault cases pass by observing the specified fault outcome. Neither category qualifies a healthy operating design. Final coverage includes steady rectifier-capacitance sensitivities at ×0.5/×2 and a selected high-voltage/hot/low-RC load step at ×1; older combined ×2/load-step diagnostics are not relabeled as current-source coverage.

## Actual C and target firmware

Independent inspection passed all 24 dense grid-control cases and nine multistage LV-control cases. Grid analysis recomputed power/RMS, harmonic fitting, requested phase, signed reactive power and capacitor charge using actual applied inverter voltage. The four requested ±1500var cases stayed within 1.603% reactive error and 0.734° phase-tracking error. Their observed PF was 0.79234–0.80764 at a requested magnitude of 0.8; this is bounded modeled tracking, not exact or switched PF qualification.

The LV plant reproduced 892.13963W delivery under a 900W curtailment limit, PV/current tracking, bus regulation and fault-request latches. Maximum steady capacitor-charge residual was 1.316µC per 2ms using the actual 100µs public samples. Its analytic MPP references are separate from the actual C P&O software-in-loop experiment. Plants assume specified filters/delays, synthetic PV sources and precharged/stiff boundaries; full-system cold startup and physical operation remain unverified.

The final canonical ARM build, `7d072937bd5e2e9fb3b49709296a6e56c8b3c568cffd68beb5fc363544788e7d`, passed independent ELF/BIN memory/vector/load-byte inspection, including six DMA1 Channel1/USART2/USART3 vector-to-loaded-Thumb-handler bindings. Six safe host/register/runtime binaries and two readelf commands were freshly executed; their outputs match the frozen report. Factory calibration, flashing, physical output enable, actual ISR timing, HIL and physical closed-loop qualification remain false.

## Native CAD, quantities and geometry

Canonical CAD revision `neo-cad-cf623d7be160dc2bf4b3` is bound by manifest `40d45fd2907040581c718094ae34bebf05bdd4ee7713e3e043b1f447fdf0cb15`. Fifteen fresh independent KiCad netlist/ERC/DRC commands confirmed no board has DRC errors, DRC warnings, unrouted connections or schematic-parity findings. Four boards have zero ERC errors/warnings. The grid schematic retains two isolated-label warnings for the passive PE/CHASSIS interface; an undefined bond is not invented.

Actual populated counts are LV control 72, HV control 50, each of four MPPT boards 25, PSFB 57 and grid bridge 52: 331 placed components across eight physical board instances. Twenty-four logical external assemblies retain null finished physical quantities. The procurement register classifies those 331 instances as 97 carrying native MPNs, 233 with proposed candidates shown separately and one unselected PE/chassis item. These are instance counts, not counts of distinct MPNs. A candidate is not a qualified purchased part or a completed BOM.

The mechanical index `6f008cc2c0186759dc40cc61744adfa7d915fbba0fe578205d22eb5c65c127de` passed independent inspection of all five actual GLBs: 256 component anchors, 20 open bores across unique designs, actual triangles, bounds, normals, source models and PCB/revision identities. Lossless float32 vertex/normal deduplication retains native geometry under the declared 0.05mm linear/0.5rad angular tessellation settings. Quantity expansion implies 32 mounting features across the eight board instances; the direct bore test covers the 20 unique-design bores.

The grid retains four generic header-model courtyard overhang findings; the PSFB retains four generic TO-247 model/stock-lead findings, including untrimmed leads down to −14.23mm. These were preserved rather than hidden by trimming or scaling. Board/package inspection does not qualify a finished inverter enclosure. External power banks remain unallocated in the bench-layout study. Controller CAM files are native inspection outputs, not high-power manufacturing approval.

## Completion limits

Native PCB connectivity, schematic semantics, actual 3D geometry and manufacturing inspection files are separate evidence. The final report uses the canonical five-board revision; superseded prototype airwire counts and native timeouts are not current conclusions.

WiFi is not implemented. Independent UART links do not inherit it from the source product. The full source voltage range, switched nonunity-PF behavior, finished high-power assemblies, complete enclosure/thermal/insulation review, IP67, anti-islanding and physical grid qualification remain open. No original manufacturer capability or certification is inherited.

Complete adaptive originals are retained privately under ignored `dist/lab/neo-reference-raw/` with exact hashes and reproduction commands. Public audit vectors are actual sampled/interpolated solver data, not replacement expected curves; narrow-pulse measurements use complete adaptive originals. A clean checkout must regenerate those originals before repeating strict private-trace verification.

## Validation and reproduction

Eighteen adversarial oracle tests pass, including 13 subtests. The final combined run used `.venv-engineering/bin/python scripts/lab/test-neo-reference.py --rerun-native --work <isolated-evidence-directory>`. Its zero exit means the partial reference was evaluated successfully; it does not mean all engineering phases are complete. `--strict` retains a nonzero result while required digital completion gates are open. Canonical native command/log hashes are preserved in acceptance; the pipeline's later inspection mode writes a separate ignored report.
