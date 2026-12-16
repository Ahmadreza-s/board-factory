# Independent inverter engineering status

Overall: partial engineering reference. Final combined acceptance exited 0, with all eight independent checks passed. This is not a completed production inverter, engineering approval or manufacturing readiness.

- N0 Requirements/architecture: reviewed. The frozen specification is `3ea3be18...`; candidate grid range is 180–260Vac, with the source's upper range unmet.
- N1 Independent calculations: 18 adversarial tests and the final numerical oracle pass. Finished magnetics, banks, ratings and thermal/insulation qualification remain partial. Of 331 placed instances, the register distinguishes 97 carrying native MPNs, 233 with proposals shown separately and one unselected interface item; 24 external physical quantities remain null.
- N2 Native schematic/semantics: five canonical boards independently exported and checked. None has DRC errors, DRC warnings, unrouted connections or parity findings. Only two PE/CHASSIS isolated-label ERC warnings remain. Finished external assemblies and power/protection qualification are partial.
- N3 Executed simulation: all 38 cases/276 producer criteria and the independent full adaptive audit pass. This covers 8,102,747 raw samples and fresh fine timing/convergence evidence. Full integrated startup, physical parasitics and hardware/grid qualification remain open.
- N4 Target firmware/control: independent 24-case grid and nine-case LV model audits pass, including signed reactive setpoints. Both real ARM images, six loaded IRQ bindings, six safe host/register/runtime executables and two readelf runs pass. Actual ISR timing, calibrated AFE, flashing and HIL remain unverified; physical outputs stay disabled.
- N5 PCB/3D: native routing and actual source-bound geometry pass their stated digital checks. There are 331 placed components across eight physical board instances; all five actual GLBs passed 256 anchor and 20 unique-design open-bore checks. Generic header/TO-247 geometry findings and finished custom power/mechanical/current/thermal/insulation approval remain open.
- N6 Digital reference package: the assembler may consume frozen acceptance `a25792b8...`; the digital reference remains partial engineering. Package or download availability does not qualify unfinished inverter work.
- N7 Physical/safety/grid qualification: pending. No powered prototype, safety/isolation/thermal qualification, calibrated HIL, anti-islanding or grid certification was performed.

WiFi is not implemented. UART peer/debug links do not provide it. Nonunity PF has analytical and actual-C averaged-model evidence; switched nonunity-PF and physical grid qualification remain separate. No enclosure, IP67 rating, original manufacturer circuit or certification is inherited from the source PDF.
