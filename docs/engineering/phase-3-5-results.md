# Phases 3–5 integrated implementation and acceptance

Recorded 2026-12-09 (Asia/Tehran). All Phase 0–5 implementation is consolidated in the existing checkout `/Users/ahmadreza/Projects/board-factory`, branch `stm32-functional-firmware`. No remote push, deployment, board programming or physical measurements were performed.

## Outcome

The supported STM32F030K6 sensor/control path now goes from a source-backed Persian/English request through a newly generated schematic/two-layer PCB, actual native and analog checks, functional BF3 firmware, parametric FreeCAD enclosure, independent CAM/geometry readback and a complete revision-bound prototype ZIP. A pending engineering-review record binds the payload; external native edits and changed release files are rejected. A repeatable 32-case bilingual benchmark and held-out physical-feedback interface complete the software evaluation path.

The [implementation plan](plan.md), [roadmap](roadmap.md) and detailed [Phase 3](phase-3-results.md), [Phase 4](phase-4-results.md) and [Phase 5](phase-5-results.md) reports record the final scope. Phases 0–5 are complete for their supported software automation. Physical board execution, measured enclosure fit, collected physical feedback and human engineering approval remain open. No result claims production qualification.

## Multi-agent integration

Two agents implemented the requested additional phases in disjoint files: Phase 4 mechanics/CAM and Phase 5 evaluation/review. A separate read-only reviewer checked the firmware/evidence boundary; the primary agent fixed the findings, completed Phase 3 and integrated the shared contracts, workflow, UI and commands. All changes remain in one branch; no temporary worktrees or agent branches are required.

New pilot jobs expose eight stages; the original fixed reference retains its seven stages. The UI also retains the original labels/stage count for historical Phase 2 packages, avoiding a claim that old runs executed the new mechanics/firmware checks.

## Real prompt-to-prototype acceptance

Evidence directory: `dist/engineering/phase-3-smoke/20261208T225804Z-eb48ae/`.
The real local API and separate worker generated two independent accepted designs. Each passed all 11 executable requirements, with the physical requirement pending. Every ZIP payload length and SHA-256 was independently verified, including the pending review record. Both completed their first worker attempt and first routing attempt without relaxed rules.

### English single-channel prototype

- Run: `50b786db29c247b4a1299259eea9c880`; design revision: `p3-72ddb2251bdee28e89cf`.
- Accepted input hash: `c74f2ef00319750a323ddf89ab061df20553876fd35813012058dcb0c0dd2d3b`.
- Board: 80 × 55 × 1.6 mm, two copper layers. ERC/DRC: 0 errors, 0 warnings, 0 unconnected items and 0 schematic-parity issues in the recorded required-check scope. Default disabled editor/style checks remain disclosed.
- Firmware: 4944 bytes; 104,886 sanitized portable-C assertions plus 100,000 hostile UART bytes. Independent ELF/BIN/HEX images match. BSS 408 bytes; actual remaining stack reserve 3688 bytes; conservative compiler-frame/helper bound 1104 bytes.
- Enclosure: 94.8 × 69.8 × 25.4 mm; four mounting bores; 25 component envelopes; 6 header access openings. Every modeled interference is zero. Native saves reopen; STEP solids and closed STL readbacks pass. Heights/mating plugs/material/fasteners still need review and physical fit.
- CAM: 90 front/21 back pad centers, 139 front/68 back track segments, 25 via pads per layer, 2012 bottom-zone contour edges, 46 PTH/via and four NPTH holes, 25 BOM/placement rows matched. The bounded readback is not complete aperture rasterization or vendor DFM.
- Recorded worker-attempt elapsed time: 13.979794 seconds on this machine; this is observed local execution, not a performance guarantee.
- Review ZIP: stm32-sensor-single-prototype.zip (`stm32-sensor-single-prototype.zip`, historical generated artifact), 1,111,890 bytes; 248 indexed artifacts. SHA-256: `cad9fef276c2e57db850bc3389ac4fa93b667d28e44b18b4ffd9ec722c4577b7`.

### Persian dual-channel prototype

- Run: `424d9d456821437f8c6693859923e8c9`; design revision: `p3-f45ee55383023bd67fd3`.
- Accepted input hash: `4c6487bf9329f36d7d54a648ea51e0d0a0a33086d771d69d47a1348d784615f7`.
- Board: 90 × 65 × 1.6 mm, two copper layers. ERC/DRC: 0 errors, 0 warnings, 0 unconnected items and 0 schematic-parity issues in the recorded required-check scope. Default disabled editor/style checks remain disclosed.
- Firmware: 4980 bytes; 104,886 sanitized portable-C assertions plus 100,000 hostile UART bytes. Independent ELF/BIN/HEX images match. BSS 408 bytes; actual remaining stack reserve 3688 bytes; conservative compiler-frame/helper bound 1096 bytes.
- Enclosure: 104.8 × 79.8 × 25.4 mm; four mounting bores; 28 component envelopes; 7 header access openings. Every modeled interference is zero. Native saves reopen; STEP solids and closed STL readbacks pass. Heights/mating plugs/material/fasteners still need review and physical fit.
- CAM: 97 front/24 back pad centers, 125 front/83 back track segments, 26 via pads per layer, 1977 bottom-zone contour edges, 50 PTH/via and four NPTH holes, 28 BOM/placement rows matched. The bounded readback is not complete aperture rasterization or vendor DFM.
- Recorded worker-attempt elapsed time: 15.890236 seconds on this machine; this is observed local execution, not a performance guarantee.
- Review ZIP: stm32-sensor-dual-prototype.zip (`stm32-sensor-dual-prototype.zip`, historical generated artifact), 1,237,131 bytes; 284 indexed artifacts. SHA-256: `759ce0be34f9afac40731e0cdcf23d47928da70608df3296f1358dad2f047bb8`.

The KiCad board-only STEP dielectric body measured 1.51 mm. The mechanical adapter retains that source and expands only its Z envelope to the shared full PCB thickness of 1.6 mm; XY/holes and the conversion method are checked and recorded. Component envelopes are controlled courtyards with declared height assumptions, not manufacturer 3D models.

Intentional unpublished native fixtures failed as expected: removing copper produced 52 unconnected errors; bridging power/ground produced two native errors. Native baseline guards preserve conflicting edits and require a new accepted revision. Review/manifest/archive tests reject changed files, missing or duplicate entries, unsafe paths and stale geometry/parts/source-PCB contracts. The recorded artifact hash is the external archive anchor; internal manifest consistency is not an author signature.

## Evaluation and regression

The final versioned intake benchmark passed **32/32 cases**, **96 actual assessments**, **zero false acceptances**, with deterministic repeated assessment digests. The split is eight development and 24 held-out prompt cases. Measured intake median: 0.157292 ms; p95: 6.445458 ms. These measurements evaluate bounded deterministic intake, not general circuit design or language-model accuracy. The package audit passed both real prototype ZIPs and recorded actual attempt/routing metrics.

- `npm run test:engineering-service`: **142 passed** (including 18 new mechanics and 30 new evaluation tests).
- `npm run test:engineering`: **8 passed**.
- `npm run check`: **77 TypeScript tests passed**, with formatting, ESLint and type checks passing.
- `npm run build`: static workbench and local API bundle built successfully.
- Ruff check/format, generated contract verification and controlled-library hash verification passed.
- `engineering:smoke:pilot`: two actual native/analog/firmware/mechanical/package paths passed.
- `engineering:smoke`: actual HTTP restart, owning-worker SIGKILL, fenced recovery into a new attempt, original four tool paths, missing-tool failure and resume/cancel passed. Evidence: `dist/engineering/phase-1-smoke/20261208T225804Z-ac7b25/`. The historical fixed-reference warnings remain disclosed rather than being presented as zero-warning pilot evidence.
- `test:engineering-ui`: clarification, unsupported USB, reserved-pin conflict, draft, acceptance, eight-stage success, cancel/resume/history/events, real hash-checked download, native PCB preview, accessibility checks and 390/768 px layouts passed.
- `test:ui`: existing workbench/WebGL/editing/download/persistence and 14 responsive route checks passed.
- An additional real firmware-only build checked reversed physical ADC channels, PB1 control, 115200 baud and 37 Hz fractional cadence. Portable tests cover all 100 supported rates.

The engineering service's API schemas and TypeScript contracts remain generated from canonical Python models. The skill registry includes only reviewed tools/capabilities and freezes source dependencies. Read-only register/reference research used the manufacturer references linked in the firmware guide; source text cannot grant execution privileges.

## Physical and review status

The hardware availability inspection found no visible USB target/probe. Existing serial devices were system/Bluetooth ports. No flash/erase command was run. Development-board and custom-PCB records remain separate and empty; the evaluation records **zero measured custom-PCB units and zero held-out physical units**, with coefficients unapplied.

The generated bring-up fixture is ready for an identified exact-target board and instruments. Its proposed numerical limits need engineering review, and observations must bind kind/unit/revision/firmware, instruments, calibration and hashed scoped raw evidence. A valid development-board record cannot be relabeled as a custom-PCB record. The automated prototype review stays `pending_engineering_review`, engineering approval false, physical testing pending.

## Reproduction

```sh
npm run engineering:dev
npm run engineering:smoke:pilot
npm run engineering:evaluate -- --output dist/engineering/evaluation-new.json --acceptance dist/engineering/phase-3-smoke/RUN/acceptance.json
npm run engineering:package:verify -- path/to/review.zip --revision DESIGN_REVISION --input-hash ACCEPTED_INPUT_HASH --zip-sha256 RECORDED_ARTIFACT_HASH
```

Use a new evidence directory/file for each run. See the [service guide](../../services/engineering/README.md), [firmware guide](../../engineering/pilot-firmware/README.md) and [evaluation guide](../../engineering/evaluation/README.md) for setup, operator commands, concrete measurement formats and exact boundaries. Existing Phase 0–2 evidence remains historical and is not rewritten as though those runs had the later capabilities.
