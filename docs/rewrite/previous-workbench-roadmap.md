# Engineering automation roadmap

The [implementation plan](plan.md) defines architecture, scope, source references and phase acceptance criteria. This file tracks delivery. A checked item means completed work backed by code or recorded evidence, not an intended capability.

## Phase 0 Toolchain and fixed STM32 reference

Status: complete for toolchain and fixed-reference execution. [Validated results](../engineering/phase-0-results.md). Engineering approval and physical tests remain open. Initial estimate: 3 to 5 working days.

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

Status: complete for the local companion and fixed STM32 fixture. [Validated results](../engineering/phase-1-results.md) and [operating guide](../../services/engineering/README.md). Completed 2026-12-09 (Asia/Tehran). Initial estimate: 5 to 7 working days. Depends on Phase 0.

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

Status: complete for `stm32-sensor-control-v1`. [Validated implementation and boundaries](../engineering/phase-2-results.md). Completed 2026-12-09 (Asia/Tehran). Initial estimate: 10 to 15 working days. Depends on Phase 1.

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

Status: complete for supported software automation; [integrated acceptance passed](../engineering/phase-3-5-results.md). [Firmware and board-test results](../engineering/phase-3-results.md). Initial estimate: 7 to 10 working days. Depends on Phase 2.

- [x] Implement ADC acquisition/recovery, nominal/measured scaling and fractional timing.
- [x] Implement bounded UART commands, generic sensor register reads and leased logic outputs.
- [x] Generate peripheral assignments, cadence and application identity from the hardware contract.
- [x] Execute the same portable logic under sanitizers; verify target vectors/RAM/stack and independently reproducible ELF/BIN/HEX images.
- [x] Generate test points, proposed functional criteria, calibration and custom-board bring-up records.
- [x] Exercise the target adapter against modeled registers and simulate ADC settling and I2C bus loading without physical hardware.
- [x] Inspect hardware availability and preserve separate development/custom evidence scopes.
- [ ] Execute on identified hardware when available. No USB target/probe was visible; no board was programmed or measured.

Software acceptance is separate from pending physical validation. Nominal scaling, modeled timing and successful builds do not certify ADC accuracy, serial interoperability or electrical control/watchdog behavior.

## Phase 4 Mechanics and reviewed prototype package

Status: complete for supported software automation; [integrated acceptance passed](../engineering/phase-3-5-results.md). [Mechanical/package results](../engineering/phase-4-results.md). Initial estimate: 5 to 8 working days. Depends on Phases 2 and 3.

- [x] Generate native parametric enclosure and clean assembly from the accepted PCB revision.
- [x] Check component envelopes, header service openings, mounting coordinates and modeled interferences.
- [x] Export/reimport native/STEP/STL files and independently read back manufacturing CAM data.
- [x] Produce exact-MPN BOM, placements and assembly/build instructions.
- [x] Reconcile mandatory software requirements with numerical/native evidence and pending physical items.
- [x] Create a pending human-review record and immutable hashed prototype package.
- [x] Reject changed native files/geometry/parts and invalidate stale mechanics/review evidence.
- [x] Compute signed margins for documented adverse tolerance scenarios and report fastener and access conflicts separately from nominal CAD fit.
- [ ] Record actual engineering approval and measured enclosure/connector/fastener fit when reviewed hardware exists.

The automated review is a concrete reviewable result, with approval false. Assumed heights/service envelopes and native solid checks do not qualify material, strength, thermal behavior, mating plugs or manufacture tolerances.

## Phase 5 Evaluation and physical feedback

Status: complete for software evaluation and integrity; [integrated package acceptance passed](../engineering/phase-3-5-results.md). Physical feedback collection/evaluation remains pending hardware. [Evaluation results and limits](../engineering/phase-5-results.md). Initial estimate: 5 to 8 working days. Depends on Phase 4; physical evidence depends on hardware availability.

- [x] Add a versioned bilingual benchmark of supported, ambiguous and unsupported prompts.
- [x] Measure exact expectation matches, deterministic repeats and actual execution timing.
- [x] Record actual worker/routing attempts and package/tool evidence without invented performance targets.
- [x] Verify cancellation, deadline failure, worker crash/resume, corrupt/stale artifacts and isolated attempts.
- [x] Reject native-edit conflicts and detect output/review/manifest/archive changes after review.
- [x] Implement exact custom-board unit/revision/firmware and scoped raw-evidence validation.
- [x] Implement residual fitting on calibration units and evaluation on distinct held-out units; never apply coefficients automatically.
- [x] Exercise the same numerical fitter on separate modeled calibration and held-out populations, including shifted conditions that degrade accuracy.
- [ ] Collect measured custom-PCB data and evaluate held-out physical units when hardware/instruments are available.
- [x] Keep software acceptance independent of unfinished physical qualification and human approval.

## Phase 6 Workspace redesign

Replace the lime interface with a dark navy palette. Use cool-blue accents for actions, selection, and keyboard focus across the workbench, CAD and circuit editors, simulations, fabrication, and engineering review.

- [x] Define shared tokens for surfaces, text, borders, hover, selection, and focus. Apply them to the favicon, navigation, workspace chrome, forms, dialogs, and primary actions.
- [x] Carry the palette through 2D and 3D viewing, plots, and supporting panels. Preserve distinct engineering states, layer colors, and chart series.
- [x] Verify the production build and the desktop and mobile workflows, including visual contrast, keyboard focus, and CAD inspection. Chromium passed 14 responsive route checks and axe-core reported zero findings across all seven pages.

## Phase 7 ONYXUN architecture integrations

- [x] Add separate Requirements, Hardware, and Verification planning roles with a deterministic local path and an optional OpenAI Python SDK provider.
- [x] Require exact input review for native generation and exact package review for export on the companion API.
- [x] Add opt-in live exact-MPN Mouser sourcing and preserve the offline BOM evidence workflow.
- [x] Add specialty tool discovery, fixed Simulink/Simscape/ADS reference adapters, and checked analytical and ngspice evidence.
- [x] Add opt-in source-document conversion and retrieval, a local Streamlit benchmark viewer, and local MLflow experiment tracking.
- [ ] Record licensed simulator runs, vendor account acceptance, layout-dependent EM results, and physical qualification.

See the [integration guide](../engineering/onyxun-integrations.md).

## Phase 8 Customer engineering delivery

Expose five role-based packages for KiCad design, MATLAB/Simulink simulation, Altium schematic handoff, FreeCAD and BOM/BOQ, and Test & Debug. Record verified sample and native run delivery separately. [Implementation and release plan](../engineering/customer-delivery-plan.md)

## Reel-inspired work

Build an operator-reviewed design workflow with traceable component selection and a verified handoff from Board Factory to Altium Designer. Start with the existing low-voltage KiCad/ngspice flow. Use the two-layer 220 V PIR mirror controller described in the first Reel as a requirements reference for a separately reviewed hardware project.

### Source review

- **Claude and Altium, `855250281.mp4`.** Around 00:21 the clip shows Claude next to a PCB open in Altium. At 00:28 it presents LCSC sourcing, at 00:35–00:38 it shows a footprint and attributes its geometry to a datasheet, and at 00:39 it shows an LTspice waveform. At 00:42–00:48 it describes a separate prototype variant using locally available through-hole parts. Around 00:50 it shows Gerber and drill folders and mentions a BOM. The accompanying caption describes operator approval at each step. The clip ends with a request for the word “Altium” and the caption refers to a bio link. The exact guide and connector used in this demo remain unverified. [Instagram reference Dg5Xpb5tdwK](https://www.instagram.com/reel/Dg5Xpb5tdwK/)
- **ChilaBoard, `271937858.mp4`.** At 00:27 the clip promotes STEP bodies and IPC-7351 footprints. At 00:36 it identifies the upstream repository. At 00:54–01:11 it shows the separate Megasanat `.IntLib` form and installation instructions. The upstream project publishes individual schematic and PCB libraries and a searchable CSV under GPL-3.0. Treat the promoted count, IPC conformance, and STEP coverage as publisher claims until the exact asset is checked. [Instagram reference Dg1_SUlsra7](https://www.instagram.com/reel/Dg1_SUlsra7/) · [ChilaBoard upstream](https://github.com/chilaboard/Altium-Library) · [Megasanat download page](https://megasanat.com/altium-library-download/)

### Reel phase 0 — Establish the supported workflow

**Completed.** The footage and official documentation are reviewed. Altium’s published Early Access MCP supports schematic queries, ERC, and symbol tools. Schematic edits are experimental. PCB layout, 3D data, and ActiveBOM are outside the current tool surface. Use the official guide as the documented setup path while the creator’s guide remains unverified. [Official quick start](https://www.altium.com/documentation/altium-developer-center/quick-starts/ad-mcp) · [Altium capability reference](https://www.altium.com/documentation/altium-developer-center/altium-designer/mcp)

### Reel phase 1 — Add searchable, traceable part candidates

**Implemented locally.** `npm run engineering:chilaboard` searches a supplied upstream CSV by part number, description, or package. It distinguishes symbols from footprints, ranks exact identifiers first, and reports the CSV’s SHA-256 and source lines. Results are marked `candidates_only`. The catalog remains an external input. [Pinned ChilaBoard CSV](https://raw.githubusercontent.com/chilaboard/Altium-Library/65b624018f1fd758b7262c2406234e95cf27aa40/DB_Chilaboard_Altium-Library.csv) · [Upstream license](https://github.com/chilaboard/Altium-Library/blob/65b624018f1fd758b7262c2406234e95cf27aa40/LICENSE)

```sh
npm run engineering:chilaboard -- /path/to/DB_Chilaboard_Altium-Library.csv \
  STM32F103RCT6 --kind symbol \
  --sha256 fead177e85a0802edd2610e16b1d38207f609522b8cf69e8e2ae6c29c7043c93
```

**Verified result.** The pinned catalog yielded 10,965 searchable records. The command reported 14 malformed source lines and found the exact `STM32F103RCT6_QFP64` symbol and `PIR_3` footprint. The STM32 part number independently resolves to LCSC `C8323`, and ST identifies the selected package as LQFP64. [LCSC part record](https://www.lcsc.com/product-detail/C8323.html) · [ST package information](https://www.st.com/resource/en/datasheet/stm32f103rc.pdf#page=129)

### Reel phase 2 — Verify a Windows Altium handoff

**Pending a Windows workstation with Altium Designer 26.5 or later, MCP Early Access entitlement, and the MCP workspace license where applicable.** Use a copy of the existing low-voltage Board Factory sample for the first session. [System requirements](https://www.altium.com/documentation/altium-designer/installation-management/system-requirements) · [Early Access and licensing](https://www.altium.com/documentation/altium-developer-center/quick-starts/ad-mcp)

**Prepared and tested locally.** `npm run engineering:altium:handoff` generates a verified handoff from the existing review ZIP and compares its schematic connectivity with an Altium Protel V1 text export. Native KiCad re-export and an equivalent modeled Protel fixture matched 29 component references and 17 connected pin groups. Moving a pin made the comparator fail. [Operator instructions](../engineering/altium-handoff.md)

1. Install Claude Desktop on the same Windows PC as Altium Designer. In Altium’s extension manager, install the official MCP Server and restart Altium.
2. Open **Preferences → Data Management → MCP Server**, enable the server, install the Claude client connection, and fully restart Claude Desktop. Keep experimental schematic editing disabled for the first pass.
3. Use Altium’s KiCad Importer to import the sample’s schematic, PCB, and libraries into a scratch project. Check the import log and layer mapping, export the compiled schematic netlist as Protel V1, and run the connectivity comparator against the handoff.
4. Open the scratch project in Altium. Approve a read-only request to list its nets and compare the result with the KiCad netlist. Then compare ERC findings and rule coverage. [Connection steps](https://www.altium.com/documentation/altium-developer-center/quick-starts/ad-mcp) · [KiCad Import Wizard](https://www.altium.com/documentation/altium-designer/design-tools-interfacing/kicad-import)

**Exit criterion.** Record the Windows session, licensed feature set, exact project revision, import discrepancies, and matching schematic evidence.

### Reel phase 3 — Add review gates and source-backed part proposals

**Implemented locally for the Board Factory pilot.** Fabrication presents the brief, controlled parts, and planned KiCad actions before it queues a reviewed run. The server verifies the approved input fingerprint, and reports and previews remain open while the package and native downloads await separate export approval for the exact ZIP hash. The existing direct-run endpoint and historical packages retain their original behavior.

`npm run engineering:parts:propose` combines local ChilaBoard data with supplied datasheet pages and dated supplier observations. Its report aggregates demand, preserves prototype and production alternates, and flags incomplete evidence. The verified example flags ChilaBoard's generic `QFP-64` label for `STM32F103RCT6` against ST's `LQFP64` package and leaves the numeric stock count unknown. Review still checks pin numbers, pad geometry, polarity, and STEP geometry before promoting a library candidate. [LCSC BOM tools](https://www.lcsc.com/bom) · [Altium MCP permissions](https://docs.developer.altium.com/ad-mcp-docs/security/)

**Exit criterion.** A pending or stale generation approval cannot queue a reviewed run. After generation a wrong package hash cannot release downloads. Review-gated CAD edits inside a live Altium session are pending the Windows pilot.

### Reel phase 4 — Extend simulation, CAD review, and manufacturing export

`npm run engineering:spice:compare` compares ngspice and LTspice single-trace text exports over a declared window and numerical tolerance. It can independently verify the source ZIP and CAM evidence before reading an archived ngspice trace. Native ngspice and the analytical fixture validate the local comparison path. A real LTspice export is the acceptance input for cross-simulator parity. Use native KiCad or supported Altium desktop workflows to inspect PCB placement, 3D clearance, and DRC. Verify Gerber, drill, and BOM against the accepted revision and preserve the existing review-package manifest.

For any future 220 V hardware pilot, obtain a complete electrical brief and independent mains design review before treating exports as suitable for fabrication. Record actual prototype measurements separately from simulation results. [LTspice from Analog Devices](https://www.analog.com/en/resources/design-tools-and-calculators/ltspice-simulator.html)

**Exit criterion.** A reviewed low-voltage sample produces a reproducible package with verified native outputs and simulation evidence. The mains prototype remains a separate hardware qualification item.

### Hardware-free PIR implementation

- [x] Generate the reviewed two-layer low-voltage carrier and verify the schematic, layout, CAM and mechanical outputs.
- [x] Build standalone STM32 PIR firmware and compare the C and workbench timing for motion, retriggering, power loss, short pulses, stuck input and maximum on-time.
- [x] Replay the filtered, sampled PIR input into the actual linked Cortex-M0 firmware under instruction-level emulation and verify its GPIO trace against a native ngspice load model and analytical results.
- [x] Exercise the native KiCad and modeled Protel handoff and the read-only local MCP server using the verified PIR carrier archive.
- [ ] Record native Altium and Claude Desktop session evidence, an independent native LTspice trace, and physical hardware qualification when those environments are available.

See the [hardware-free run and evidence guide](../engineering/pir-virtual.md).
