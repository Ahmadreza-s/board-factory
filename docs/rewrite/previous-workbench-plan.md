# Board Factory Engineering Automation Plan

## Purpose and delivery scope

Implementation status: Phases 0–5 are complete for the supported software automation within the reviewed product family. [Integrated acceptance](../engineering/phase-3-5-results.md) records the final evidence; physical data collection/qualification and human engineering approval remain open. [Phase 0 results](../engineering/phase-0-results.md) describe the toolchain baseline; [Phase 1 results](../engineering/phase-1-results.md) record durable local execution; [Phase 2 results](../engineering/phase-2-results.md) record prompt intake, new two-layer STM32 boards, actual native/simulation/firmware outputs and negative tests. [Phase 3 results](../engineering/phase-3-results.md), [Phase 4 results](../engineering/phase-4-results.md) and [Phase 5 results](../engineering/phase-5-results.md) describe their software and evidence boundaries. Engineering approval, measured mechanical fit and physical testing remain open.

Extend Board Factory into a prompt-driven electronics engineering workbench. A request becomes testable requirements, a versioned design, executable engineering tasks, native CAD and firmware artifacts, and evidence explaining which checks passed and which requirements remain open.

The first supported product family is a low-voltage STM32 sensor and control board. The baseline uses open-source tools. [Phase 7](roadmap.md#phase-7-onyxun-architecture-integrations) tracks optional MATLAB, Simulink, Simscape, and ADS integrations and their independent verification.

The existing Next.js interface, editors, Three.js viewers, project exports and evidence workflows remain the product foundation. Add the engineering execution service alongside them. The language model proposes selections and changes; deterministic rules and actual engineering tools determine results.

Phase 0 proves the toolchain on a fixed reference design. Phase 1 adds durable execution. Phase 2 now synthesizes supported sensor/control boards from Persian/English requirements using reviewed components and deterministic engineering rules. General-purpose arbitrary circuit synthesis remains outside this plan's MVP scope. The original reference remains an engineering fixture.

## Existing implementation

The initial source baseline is commit `da0ddc0fada02301d8f6d46f79f9b83aab17ab7a`.

- `src/lib/catalog/ai-handler.ts` integrates OpenAI and Ollama for evidence-backed catalog extraction. Its schema returns specifications, functional blocks and unknowns. It does not execute design tools.
- `src/lib/labs/circuit-lab.ts` implements a TypeScript DC and AC solver with a limited device vocabulary and a 24-part input limit. It is not a general multipin MCU design representation.
- `scripts/verification/verify.ts` already executes ngspice and compares independent numerical results. Extend this evidence rather than treating browser predictions as external solver runs.
- `src/lib/cad/circuit-pcb.ts` and `src/lib/engineering/engineering.ts` generate native KiCad designs and manufacturing files for supported circuits. Preserve these fixtures while comparing them with native KiCad checks and exports.
- Existing firmware targets ATtiny1614 and AVR. STM32 startup, memory configuration, pin planning, peripheral initialization and cross compilation need a separate target.
- `src/lib/mechanics.ts` produces meshes, STL and parametric OpenSCAD source. Mounting parameters are reusable, while a FreeCAD execution adapter is new work.
- `src/lib/learning/skills.ts` describes analysis procedures. An executable registry, input and output contracts, allowed tools and result validators still need to be added.
- Project state largely uses browser storage and file export. Long-running jobs need persistent server-side execution state and immutable artifact records.
- The local residual-learning model uses measured-versus-predicted differences. It is distinct from training a language model to design circuits.

## First product family

The proposed product pilot is a two-layer STM32 board with regulated low-voltage power, analog sensor inputs, a sensor bus, serial telemetry, SWD and a status output. The exact MCU, package, input ranges, accuracy, sample rate, connector map, environmental limits and dimensions must be recorded before synthesizing that product.

Phase 0 can use a smaller fixed STM32 reference fixture to validate file compatibility, simulation, firmware compilation and mechanical export. Its supported interfaces and sources are recorded separately. Do not silently turn the fixture's parameters into user product requirements.

The selected Phase 0 fixture is a source-pinned STM32F030K6T6TR development board with four copper layers and a 69 by 50 mm outline. Keeping its actual stack-up avoids silently changing an existing routed design. The generated two-layer sensor/control pilot is a separate Phase 2 design family.

Phase 2 freezes that product pilot as `stm32-sensor-control-v1`: STM32F030K6T6TR/LQFP32, regulated 5 V input and MCP1700 3.3 V supply, one or two single-ended 0–3.0 V analog inputs, reviewed passive RC conditioning, 100 kHz I2C, 9600/115200-baud UART, SWD, status LED and one logic control output. Supported outlines are 80–100 by 55–75 mm, with four mounting holes. Profile defaults, source/load assumptions and limitations are explicit in `engineering/pilot-profile.json` and the intake preview. This is a new two-layer design family, distinct from the fixed four-layer reference.

Start with reviewed circuit blocks and a controlled part library. Extend the supported design families as new fixtures pass. General automatic placement and routing is a separate engineering problem, not an assumed property of an LLM or KiCad CLI.

## Engineering tools

### KiCad

Use a pinned stable KiCad 10 toolchain after compatibility checks. Run schematic ERC, board DRC, schematic-to-board parity checks and native manufacturing exports. Generate schematics from valid reviewed templates and libraries; CLI availability does not imply a general schematic authoring or automatic routing API.

KiCad 9 and 10 IPC requires a running GUI instance and is limited to the PCB editor. Keep the primary batch path independent of GUI IPC. Later, an IPC adapter can support interactive editing without replacing the headless check and export path.

Sources: [KiCad 10 CLI](https://docs.kicad.org/10.0/en/cli/cli.html), [IPC capabilities](https://dev-docs.kicad.org/en/apis-and-binding/ipc-api/for-addon-developers/).

### ngspice

Run each batch job in a separate process. Retain the deck, model identifiers, operating conditions, numerical output and logs. DC, AC and transient checks cover only circuits with appropriate models. Temperature and tolerance sweeps must describe model validity. A missing model or convergence failure is an uncovered or failed check, never a successful simulation.

Do not claim to simulate the complete MCU or firmware through an analog circuit fixture. Use a documented behavioral boundary for the MCU input load and test firmware separately.

Source: [ngspice documentation](https://ngspice.sourceforge.io/docs.html).

### FreeCAD

Use the headless executable and Python APIs that do not depend on FreeCADGui. Produce a native FCStd model, STEP solids and STL prototypes. Derive board outline, mounting holes, component height and connector keep-outs from the same hardware revision.

Check solid validity, component interference, wall thickness and mounting fit. Creating a 3D model does not establish thermal performance or ingress qualification.

Source: [FreeCAD console execution](https://github.com/FreeCAD/FreeCAD-documentation/blob/main/wiki/Start_up_and_Configuration.md#running-freecad-without-gui-headless).

### STM32 firmware

Use an Arm GNU cross compiler, a reproducible build configuration and a supported open-source firmware library such as libopencm3. OpenOCD provides programming and debug support for supported MCU/probe combinations.

Generate pin assignments, polarity, ADC scaling, clocks and peripheral settings from a hardware contract. Build ELF, HEX, BIN and a memory map for the exact target. Record compiler and library versions. Physical programming and telemetry tests are separate from successful compilation.

CubeMX script mode can become an optional adapter if requested. It is not required by the open-source baseline.

Sources: [libopencm3 STM32F4](https://libopencm3.org/docs/latest/stm32f4/html/modules.html), [OpenOCD programming](https://openocd.org/doc/html/Flash-Programming.html), [CubeMX script interface](https://dev.st.com/stm32cube-docs/stm32cubemx/6.18.0/en/docs/markup/CubeMX_CLI.html).

### System and RF simulation

The optional [specialty simulation runner](../engineering/specialty-simulation.md) defines fixed control, electrical and RF references and validates external traces. Native vendor execution requires the corresponding installation and license. Independent ngspice checks cover mathematical models of those references plus SI transmission-line and PI impedance fixtures. Layout-dependent 3D EM remains a separate qualification step.

Sources: [python-control](https://python-control.readthedocs.io/en/stable/intro.html), [MATLAB Engine](https://www.mathworks.com/help/matlab/matlab_external/get-started-with-matlab-engine-for-python.html), [Simulink execution](https://www.mathworks.com/help/simulink/ug/using-the-sim-command.html), [ADS Python automation](https://www.keysight.com/my/en/lib/resources/software-releases/advanced-design-system-ads-2025-update-20.html).

## Target architecture

```mermaid
flowchart TD
  Request[Prompt and source documents] --> UI[Existing Board Factory interface]
  UI --> API[Engineering API]
  API --> Workflow[Persistent workflow]
  Knowledge[Reviewed skills and part library] --> Workflow
  Workflow <--> Design[Versioned engineering model]
  Workflow --> Jobs[Persistent tool jobs]
  Jobs --> KiCad
  Jobs --> ngspice
  Jobs --> FreeCAD
  Jobs --> Firmware[Compiler and firmware checks]
  KiCad --> Evidence[Artifacts and test evidence]
  ngspice --> Evidence
  FreeCAD --> Evidence
  Firmware --> Evidence
  Evidence --> Verify[Requirements and rules verification]
  Verify -->|Failed check| Repair[Bounded repair proposal]
  Repair --> Design
  Verify -->|Checks passed| Review[Engineering review]
  Review --> Package[Versioned prototype package]
```

### Interface and service

Retain Next.js. Add FastAPI and Pydantic for the Python engineering boundary. The existing Node server can proxy same-origin requests. Static GitHub Pages remains useful for browser features, but it cannot execute local EDA programs; real execution requires the local companion service or a configured backend.

The UI shows requirements, assumptions, run progress, actionable failures, changes between revisions, previews and downloadable outputs. Implementation library names need not appear in the ordinary product workflow.

### Workflow and jobs

Use LangGraph with persistent checkpoints for explicit state transitions, resumability and engineering review boundaries. Requirements, Hardware, Firmware and Verification can initially be workflow nodes rather than independently autonomous agents.

A checkpoint is not a process supervisor or a job queue. Execute long-running tools in a separate worker with job ownership, lease expiry, heartbeat, timeout, cancellation and recorded attempts. Closing a browser tab or an HTTP connection must not destroy an accepted job.

Use SQLite and local immutable artifact directories for a single-user local service. Move to PostgreSQL and an appropriate shared queue when multiple workers or users justify it. Use persistent checkpointers rather than in-memory examples.

Sources: [LangGraph persistence](https://docs.langchain.com/oss/python/langgraph/persistence), [FastAPI background task boundaries](https://fastapi.tiangolo.com/tutorial/background-tasks/).

### Model provider

Keep providers interchangeable. Reuse the existing Ollama path for local inference. Select a model using a benchmark of Persian requirements, structured output, part selection and tool use, together with the actual available memory and GPU. Choose model terms compatible with the user's open-source requirement. A paid inference API is not a prerequisite.

### Execution boundary

Run approved executables with explicit argument arrays and project-scoped paths. Set time and resource limits and capture exit status and logs. Source documents and imported skills are untrusted data and cannot grant shell execution permission. Begin with reviewed scripts and templates; arbitrary generated code requires a real sandbox before execution.

## Shared engineering model

Define one schema that can represent multipin components and the dependencies between hardware, firmware and mechanics. Generate language bindings or types from that contract instead of independently maintaining incompatible Python and TypeScript definitions.

The model contains:

1. Requirements with stable IDs, physical units, limits, operating conditions, evidence and acceptance criteria.
2. Functional blocks, interfaces and power budgets.
3. Parts with exact manufacturer part number, package, symbol, footprint, pin definitions, source revision and library version.
4. Nets, electrical pin types, supply domains and explicit no-connects.
5. MCU alternate functions, ADC channels, clock configuration, boot/debug constraints and memory limits.
6. PCB outline, stack-up, placement, routing rules, holes and keep-outs with explicit coordinate and unit transforms.
7. A firmware hardware contract covering pins, polarity, scaling, timing and protocols.
8. Simulation models, their operating envelope, tolerances and executable tests.
9. Decisions, unknowns, evidence and dependency hashes for each artifact.

Traceability follows `requirement -> block -> component/pin -> net -> test -> artifact`. Distinguish observed source facts, design assumptions, calculated values and measurements.

Symbol pin numbers, footprint pads and MCU peripheral channels need verified mappings. Apply minimum-system rules from the exact selected device documentation, not a generic family guess. For STM32F4, AN4488 is a useful source for covered devices, alongside the exact datasheet and reference manual.

Initially, generated designs come from this shared model. Native KiCad edits are imported as a new revision and reconciled; ambiguous changes become conflicts. Regeneration must not silently overwrite manual edits. General bidirectional editing is a separate feature.

Source: [ST AN4488](https://www.st.com.cn/resource/en/application_note/an4488-getting-started-with-stm32f4xxxx-mcu-hardware-development-stmicroelectronics.pdf).

## Executable skill packages

Each skill combines an engineering procedure with a machine-readable contract, permitted tools, reviewed templates, validators and regression fixtures.

```text
engineering-skills/stm32-minimum-system/
  SKILL.md
  skill.yaml
  input.schema.json
  output.schema.json
  references/
  templates/
  validators/
  fixtures/
```

Conceptual manifest:

```yaml
id: stm32-minimum-system
version: 0.1.0
inputs: [requirements, selected_mcu, approved_part_library]
outputs: [circuit_patch, pinmap, design_decisions, verification_tasks]
allowed_tools: [part_lookup, rule_check, kicad_compile, kicad_erc]
preconditions: [exact_package_selected, source_documents_available]
postconditions: [supply_pins_accounted_for, debug_and_boot_defined, pinmap_consistent]
max_repair_attempts: 3
```

Bind preconditions and postconditions to actual validators. An agent's assertion cannot mark a check as passed. Imported templates, models and skill instructions enter the executable registry only after review.

Initial skill families:

- Requirements intake and ambiguity resolution.
- Datasheet provenance and exact-table extraction.
- Component and package selection from the controlled library.
- Power budgeting and supply-domain checks.
- STM32 minimum system and pin planning.
- Sensor interfaces and analog input conditioning.
- SPICE deck generation and numerical verification.
- Schematic generation and ERC.
- Supported PCB placement/routing and DRC.
- Firmware generation and hardware-contract checks.
- Enclosure fit and mounting consistency.
- Release evidence reconciliation and package creation.

Migrate useful catalog, first-article and evidence procedures already in the repository. Keep engineering skills separate from UI design guidance.

## Knowledge and framework choices

Use LangGraph for controlled persistent workflows. The local knowledge add-on converts supported documents with Docling or MarkItDown and records source digests and page or line provenance. Verify critical pin tables against their original document.

The primary interface remains Next.js. The optional Streamlit viewer presents benchmark evidence. FAISS and SentenceTransformers provide optional local document retrieval. Retrieve verified component identities through the controlled library.

Prioritize exact MPN, package and pin-table lookup before embedding similarity. Use local MLflow tracking for aggregate benchmark outcomes and timing. Physical feedback and verification follow their own evidence criteria.

Sources: [Docling](https://docling-project.github.io/docling/), [Microsoft MarkItDown](https://github.com/microsoft/markitdown).

## Request lifecycle

1. Accept a prompt and source documents in Persian or English.
2. Extract structured requirements, explicit assumptions and genuinely blocking questions.
3. Select compatible skills and a bounded execution plan.
4. Resolve parts, packages, pin mappings and source evidence.
5. Produce schematic input, analog test fixtures and a firmware contract from the shared model.
6. Run ERC, ngspice and an initial target firmware build.
7. Convert failures into structured findings and propose bounded changes. Rerun affected checks; stop with retained evidence when the repair budget is exhausted.
8. Complete the supported PCB layout and run zone refill, DRC and schematic parity checks.
9. Generate final firmware and mechanics from the frozen hardware revision.
10. Build requirement coverage, file hashes and open-item reports, then record engineering review.
11. Attach physical build measurements to the same revision and improve rules or measured residual models through evaluated changes.

## Verification and release policy

Before a reviewed prototype package:

- Every mandatory requirement has an acceptance method; uncovered requirements remain open.
- MPNs, symbol pins, packages, footprint pads and BOM entries agree.
- Blocking ERC and DRC errors are resolved; warnings and exclusions have explicit disposition.
- Board and schematic parity, connectivity and independent manufacturing readback agree.
- Simulation metrics meet the stated limits within each model's validity envelope.
- Firmware builds for the exact MCU and agrees with the hardware pin and clock contract.
- Mechanical outputs match the same board revision and declared component envelope.
- All files come from one revision and have a complete manifest.

Use distinct product states: draft, engineering checks passed, reviewed prototype package, and physically tested revision. ERC, DRC and a successful build do not establish physical functionality or product qualification.

Record `design_revision`, `run_id`, input hashes, skill/model/tool versions, part-library versions and generator identity. Invalidate affected results and approvals when their inputs change. Changing an MCU pin must invalidate related connectivity, firmware and package evidence.

Write each attempt into a separate directory and commit successful outputs after validation. Use idempotency keys and durable recorded attempts so retries do not silently repeat side effects. Design for possible re-execution rather than claiming exactly-once execution.

## Manufacturing package

Deliver requirements and traceability records; native KiCad project, schematic, board and local libraries; Gerber and drill files; BOM, positions and assembly documentation; SPICE decks, models, conditions, raw results and metrics; firmware sources, build instructions, ELF/HEX/BIN/map and hardware contract; native mechanical source, STEP and STL; check reports, open items and a release manifest with hashes.

Include third-party models and libraries only with source and distribution information. Record missing 3D assets instead of implying a complete component model. A partial package may be downloaded for review but keeps its partial status.

## Delivery phases

Execution checklists and current status live in [the roadmap](roadmap.md). Estimates are initial working-day ranges for one experienced full-time software developer with regular electronics/embedded engineering support. PCB fabrication, procurement and physical debug lead time are separate. Re-estimate after Phase 0.

### Phase 0 Toolchain and fixed STM32 reference — 3 to 5 working days

Freeze a reference brief and component target. Install and locate the open-source tools. Pin compatible versions and source dependencies. Execute KiCad checks and exports on a fixed native reference, a real analog ngspice deck, a matching target firmware build and a headless FreeCAD export. Preserve logs, limitations, source provenance and hashes.

Exit: a reproducible project command creates real outputs for the four tool paths, identifies any native design findings, validates the firmware target and records physical tests as pending.

### Phase 1 Shared model and durable execution — 5 to 7 working days

Define engineering schemas and language contracts. Add FastAPI, persistent checkpoints, job storage, separate workers, an executable skill registry and run lifecycle APIs. Migrate one current fixture and expose execution status in the UI.

Exit: accepted jobs survive UI closure and service restart; attempts cannot mix results from different inputs, and unavailable tools produce actionable failures.

Implemented: the [local companion](../../services/engineering/README.md) provides generated JSON Schema/TypeScript contracts, strict Pydantic validation, a migrated native fixture, FastAPI lifecycle APIs, SQLite queue/attempt/event/artifact storage, LangGraph SQLite checkpoints, leased workers, process supervision, a reviewed executable skill and the Fabrication run panel. Interrupted native work replays in a fresh attempt from frozen inputs; retained checkpoints describe completed stages rather than resuming a native CAD process halfway through an export. Phase 1 does not accept edited or synthesized hardware.

### Phase 2 Prompt to supported STM32 hardware — 10 to 15 working days

Implement requirements intake, provenance, limited part selection, minimum-system rules, pin planning, native schematic generation, analog checks, an initial firmware build and bounded repair. Add two-layer layout for the supported pilot and native DRC/parity checks.

Exit: a supported prompt produces a native STM32 project and actual test reports. Unsupported requests and pin conflicts cannot be reported as successful designs.

Implemented: `/intake` extracts supported requirements with exact source spans, questions and unsupported-request findings. The reviewed `stm32-sensor-control` skill synthesizes the shared model, generates native schematics and boards from frozen KiCad assets, routes with checksum-pinned open-source Freerouting, and checks native ERC/DRC/parity plus independent model/schematic/PCB/drill readback. It executes nominal and component/source-tolerance ngspice cases and a matching initial firmware build. A bounded rerouting policy preserves its findings, changes and invalidated evidence without lowering rules. Fabrication provides requirements review, clarification, run creation and downloads. [Phase 2 validation](../engineering/phase-2-results.md) records two real prompt-generated boards and intentional open/short failures.

The intake is a bounded bilingual parser and reviewed template planner, with no paid inference dependency. It preserves untrusted text as evidence and exposes normalized requirements before generation. Electrical choices outside the reviewed library, ambiguous analog ranges and conflicting pins are blocked; routing repair does not rewrite user requirements. Firmware at this phase is a bring-up scaffold, while the complete sensor/control application remains Phase 3.

### Phase 3 Functional firmware and board test plan — 7 to 10 working days

BF3 implements ADC acquisition/recovery, nominal and measured two-point scaling, UART telemetry/commands, bounded I2C register reads and an explicitly commanded logic output with a 1000 ms renewable lease. Host tests execute the same portable C source under memory/undefined-behavior sanitizers. Two clean exact-target builds must match ELF/BIN/HEX images, vector/memory/stack checks and hardware assignments. Revision-bound test points, proposed functional criteria and separate development/custom records preserve unfinished physical tests. Where an identified development board exists, exercise telemetry independently of the future custom PCB.

Exit: matching target sources and binaries pass defined software checks; unfinished physical tests remain explicitly open.

### Phase 4 Mechanics and prototype package — 5 to 8 working days

Generate a native parametric FreeCAD enclosure and clean assembly from the accepted PCB revision, mounting holes, component courtyards/declared heights and connector service openings. Export/reimport tray, lid, board and assembly STEP/STL, inspect solid/mesh geometry and modeled interferences, and retain unknown mating-plug/fastener/material limits. Compare native manufacturing data with independent Gerber/drill/BOM/placement readback. Assemble instructions, requirement coverage and an immutable package with automated checks and a pending human engineering review record.

Exit: a coherent ZIP with revision-matched files, hashes, evidence, zero modeled critical conflicts and open engineering items. Pending human review is explicit; software generation never grants production approval.

### Phase 5 Evaluation and physical feedback — 5 to 8 working days

Evaluate a versioned bilingual benchmark of supported, ambiguous and unsupported prompts with exact expectations, repeated deterministic digests and measured execution times. Exercise cancellation, timeout, crash/resume, native-edit conflicts, stale artifacts and changes after review. Independently validate the ZIP inventory, manifest and pending-review payload digest. Measure actual successful tool runtimes and routing/worker attempts. Accept physical feedback only for complete revision/firmware/unit-scoped custom-board records with intact raw evidence; separate calibration units from held-out units before evaluating residuals. No fitted coefficient is applied automatically. Physical dataset collection/evaluation remain pending when hardware is unavailable.

Exit: critical failures cannot create false success; successful outputs are reproducible and physical evidence is tied to the correct revision.

Initial software estimate: 35 to 53 working days, approximately 7 to 11 weeks under these assumptions. This is not a commitment to a general-purpose automatic electronics designer or a hardware fabrication schedule.

## Acceptance scenarios

1. An ambiguous ADC input range produces an unresolved requirement rather than an invented specification.
2. An invalid package or pinout prevents an approved design.
3. Conflicting peripheral assignments are detected before layout.
4. An intentional open or short fails native checks or independent readback.
5. A missing SPICE model, convergence failure or out-of-range metric fails simulation validation.
6. A firmware target or pin-map mismatch fails verification.
7. A connector or mounting-hole change invalidates obsolete mechanics.
8. Worker interruption cannot mark partial outputs as complete or mix attempts.
9. Native edits cannot be silently erased during regeneration.
10. Changes after review are detected through the manifest and invalidate approval.
11. Instructions embedded in source documents cannot authorize code execution.
12. Unsupported or physically untested designs preserve their precise status and open items.

## Repository boundaries

Keep interface work in `src/components` and existing browser utilities in `src/lib`. Add shared contracts, an engineering service, versioned engineering skills, a controlled part library and regression fixtures as their phases begin. Keep external source checkouts and tool caches out of Git; pin their revisions and preserve their notices.

Phase 0 adds a reproducible local command and fixed reference under the repository without changing the existing interactive circuit data model. Preserve existing project behavior and run the relevant repository checks. Do not discard current Gerber generation until native exports and independent readback establish a migration path.
