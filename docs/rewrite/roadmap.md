# Standalone rewrite delivery status

> This records the completed standalone-product baseline. The user subsequently requested a deeper UI/board quality rebuild; current work is tracked in [Design Studio status](../design-studio/status.md).

Updated 2026-12-14. The [active plan](plan.md) supersedes the historical Workbench-extension approach. Branch: `electronics-lab-rewrite`. All software phases below are implemented and verified; [results](results.md) and [validation.json](validation.json) retain the evidence.

- [x] **Phase 0 — Product reset:** standalone requirement contract, explicit multi-agent ownership, removal of legacy routes/browser source/sample assets, qualified private-engine boundary and OS-metadata-independent source integrity checks.
- [x] **Phase 1 — Project domain/API:** persistent projects and immutable versions, reviewed plans, atomic native queue binding, scoped history, idempotency/conflicts, authentication and a separate durable worker.
- [x] **Phase 2 — Prompt to native design:** Persian/English briefs, reviewed source excerpts, clarification/conflict handling, three-role plans, strict generation consent and two real supported native designs.
- [x] **Phase 3 — Firmware/verification:** generated exact-target firmware, portable/register-adapter tests, reproducible images, memory/vector evidence and explicitly pending physical bench records in each new-product archive.
- [x] **Phase 4 — Mechanics/five deliveries:** actual FreeCAD geometry, bounded independent CAM readback, source-bound inspection previews and five exact-package-approved engineering role archives. Licensed-native portions retain partial status.
- [x] **Phase 5 — Independent acceptance:** actual worker crash recovery, API restart persistence, all member/preview hashes, real HTTP tamper rejection/restoration, source-match proof and production/browser checks.
- [x] **Phase 6 — New graphical environment:** independently built model/native studio, exact component/pin/net inspector, actual schematic/PCB SVG and STL, responsive camera fit, keyboard/mobile controls and zero browser accessibility findings at desktop/390/768.
- [x] **Phase 7 — Optional integration surfaces:** source-backed ChilaBoard search/installer, explicit AI/supplier configuration and knowledge/semantic/ADS/LTspice setup/scope states, with no invented native qualification. Both supplied videos are reviewed and mapped to implemented behavior.
- [x] **Phase 8 — Runtime/docs/handoff:** fresh default full-stack commands, startup readiness, shared-host access boundary, clean builds, pinned dependency setup, English plan/reports and one consolidated branch. A fresh local STM32 reference project is generated for review.

The software checks include **293 passed unit tests**, four explicitly skipped optional provider-SDK checks, two full native acceptance projects, the fresh/native browser journey, HTTP tamper probes and combined-runtime restart/authentication tests. A third real reference run prepares the user-facing local environment. Each archive matches its frozen source identity.

## External qualification remains open

These states are deliberate boundaries rather than software phase completion claims:

- [ ] Assembled-board bring-up, electrical timing/accuracy, EMC/ESD, regulator transients and production engineering sign-off.
- [ ] Measured enclosure/material/fastener/mating-plug fit.
- [ ] Mains 220 V PIR design and its independent hardware qualification.
- [ ] Licensed native Altium, MATLAB/Simulink/Simscape and ADS acceptance; independently sourced LTspice execution evidence.
- [ ] Live provider/supplier account acceptance and deployment to a specified persistent native host.

The default product uses the accepted low-voltage STM32 family and open-source execution path. Static hosting alone cannot execute native engineering jobs. Historical phase reports are preserved as background; this file is the current delivery status.
