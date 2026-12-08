# Engineering automation roadmap

The [implementation plan](plan.md) defines architecture, scope, source references and phase acceptance criteria. This file tracks delivery. A checked item means completed work backed by code or recorded evidence, not an intended capability.

## Phase 0 Toolchain and fixed STM32 reference

Status: complete for toolchain and fixed-reference execution. [Validated results](phase-0-results.md). Engineering approval and physical tests remain open. Initial estimate: 3 to 5 working days.

- [x] Inspect the repository and preserve the existing application scope.
- [x] Create the English implementation plan and phased backlog.
- [x] Record the exact reference MCU, interfaces, limits and upstream provenance.
- [x] Install and verify KiCad, ngspice, FreeCAD, an Arm compiler, build tools and OpenOCD.
- [x] Pin external source dependencies and document repeatable setup.
- [x] Add a project toolchain doctor command.
- [x] Run native schematic/PCB checks and manufacturing exports.
- [x] Run analog simulation with numerical acceptance criteria.
- [x] Build matching target firmware and verify binary/vector/memory properties.
- [x] Generate native mechanical source, STEP and STL without GUI interaction.
- [x] Produce a revision-specific artifact manifest, package and honest check report.
- [x] Run appropriate project regression, formatting and lint checks.
- [x] Record remaining hardware and engineering review tasks before closing Phase 0.

## Phase 1 Shared model and durable execution

Status: complete for the local companion and fixed STM32 fixture. [Validated results](phase-1-results.md) and [operating guide](../../services/engineering/README.md). Completed 2026-12-09 (Asia/Tehran). Initial estimate: 5 to 7 working days. Depends on Phase 0.

- [x] Define shared requirement, part, pin, net, geometry and firmware schemas.
- [x] Add validated TypeScript/Python contracts generated from one canonical source.
- [x] Implement FastAPI run creation, status, events, cancellation, resume and artifact retrieval.
- [x] Persist workflow checkpoints and job/attempt ownership in SQLite.
- [x] Separate worker processes from HTTP requests and handle leases and recovery.
- [x] Add the executable skill registry and reviewed-tool boundary.
- [x] Migrate the fixed STM32 fixture and show run progress in Fabrication.
- [x] Verify actual service restart and worker crash recovery, input isolation and missing-tool failures.

Recovery creates a new isolated attempt and replays the frozen fixture. Successful tool execution retains native warnings and does not imply engineering approval or physical testing. Prompt-driven hardware generation begins in Phase 2.

## Phase 2 Prompt to supported STM32 hardware

Status: complete for `stm32-sensor-control-v1`. [Validated implementation and boundaries](phase-2-results.md). Completed 2026-12-09 (Asia/Tehran). Initial estimate: 10 to 15 working days. Depends on Phase 1.

- [x] Freeze the first product pilot requirements and supported design family.
- [x] Add source-backed Persian/English intake, explicit answers and blocking ambiguity detection.
- [x] Create the controlled component library and exact MPN/package/symbol/pad mappings.
- [x] Implement minimum-system, supply budget, peripheral pin planning and transport-budget rules.
- [x] Generate new native schematics and firmware hardware contracts from the shared model.
- [x] Integrate actual ERC, nominal/tolerance analog simulation and initial firmware builds.
- [x] Implement bounded routing repair, recorded changes and dependency invalidation.
- [x] Produce new two-layer placement/routing, ground fill, native DRC/parity and independent readback.
- [x] Verify two supported bilingual prompts, unsupported requests, pin conflicts and actual native open/short failures.

The family supports one or two analog channels and reviewed RC/pin/geometry variants. It does not claim arbitrary circuit synthesis, absolute analog accuracy, complete application firmware, enclosure qualification or production approval. Phases 3–5 extend the firmware, mechanics and evaluation path; their current evidence is recorded below.

## Phase 3 Functional firmware and board tests

Status: complete for supported software automation; [integrated acceptance passed](phase-3-5-results.md). [Firmware and board-test results](phase-3-results.md). Initial estimate: 7 to 10 working days. Depends on Phase 2.

- [x] Implement ADC acquisition/recovery, nominal/measured scaling and fractional timing.
- [x] Implement bounded UART commands, generic sensor register reads and leased logic outputs.
- [x] Generate peripheral assignments, cadence and application identity from the hardware contract.
- [x] Execute the same portable logic under sanitizers; verify target vectors/RAM/stack and independently reproducible ELF/BIN/HEX images.
- [x] Generate test points, proposed functional criteria, calibration and custom-board bring-up records.
- [x] Inspect hardware availability and preserve separate development/custom evidence scopes.
- [ ] Execute on identified hardware when available. No USB target/probe was visible; no board was programmed or measured.

Software acceptance is separate from pending physical validation. Nominal scaling, modeled timing and successful builds do not certify ADC accuracy, serial interoperability or electrical control/watchdog behavior.

## Phase 4 Mechanics and reviewed prototype package

Status: complete for supported software automation; [integrated acceptance passed](phase-3-5-results.md). [Mechanical/package results](phase-4-results.md). Initial estimate: 5 to 8 working days. Depends on Phases 2 and 3.

- [x] Generate native parametric enclosure and clean assembly from the accepted PCB revision.
- [x] Check component envelopes, header service openings, mounting coordinates and modeled interferences.
- [x] Export/reimport native/STEP/STL files and independently read back manufacturing CAM data.
- [x] Produce exact-MPN BOM, placements and assembly/build instructions.
- [x] Reconcile mandatory software requirements with numerical/native evidence and pending physical items.
- [x] Create a pending human-review record and immutable hashed prototype package.
- [x] Reject changed native files/geometry/parts and invalidate stale mechanics/review evidence.
- [ ] Record actual engineering approval and measured enclosure/connector/fastener fit when reviewed hardware exists.

The automated review is a concrete reviewable result, with approval false. Assumed heights/service envelopes and native solid checks do not qualify material, strength, thermal behavior, mating plugs or manufacture tolerances.

## Phase 5 Evaluation and physical feedback

Status: complete for software evaluation and integrity; [integrated package acceptance passed](phase-3-5-results.md). Physical feedback collection/evaluation remains pending hardware. [Evaluation results and limits](phase-5-results.md). Initial estimate: 5 to 8 working days. Depends on Phase 4; physical evidence depends on hardware availability.

- [x] Add a versioned bilingual benchmark of supported, ambiguous and unsupported prompts.
- [x] Measure exact expectation matches, deterministic repeats and actual execution timing.
- [x] Record actual worker/routing attempts and package/tool evidence without invented performance targets.
- [x] Verify cancellation, deadline failure, worker crash/resume, corrupt/stale artifacts and isolated attempts.
- [x] Reject native-edit conflicts and detect output/review/manifest/archive changes after review.
- [x] Implement exact custom-board unit/revision/firmware and scoped raw-evidence validation.
- [x] Implement residual fitting on calibration units and evaluation on distinct held-out units; never apply coefficients automatically.
- [ ] Collect measured custom-PCB data and evaluate held-out physical units when hardware/instruments are available.
- [x] Keep software acceptance independent of unfinished physical qualification and human approval.
