# Phase 2 implementation and validation results

Recorded on 2026-12-09, Asia/Tehran. Branch: `stm32-prompt-design`. Scope: prompt-to-board synthesis for the reviewed low-voltage STM32 sensor/control family.

## Outcome and phase status

Phase 2 is complete within `stm32-sensor-control-v1`. A supported Persian or English brief now produces a new shared engineering model, native KiCad schematic, routed two-layer PCB, actual native and analog reports, an initial matching firmware build and a revision-bound review archive. Missing critical requirements, recognized unsupported requests and conflicting pins are blocked before acceptance. The service and browser expose clarification, explicit answers, requirement provenance, design decisions, execution progress, native previews and downloads.

The [implementation plan](plan.md) and [roadmap](roadmap.md) now mark Phases 0–2 complete. Phases 3–5 remain planned. Complete application firmware, enclosure qualification, engineering approval and physical testing remain open. The original four-layer reference remains available as a separate regression fixture.

## Frozen product family

The reviewed profile uses STM32F030K6T6TR in LQFP32, a regulated 5 V input and an MCP1700T-3302E/TT 3.3 V rail. It provides one or two single-ended analog inputs within 0–3.0 V, passive RC input conditioning, 100 kHz I2C, 9600/115200-baud UART, SWD, a status LED and one logic output. Supported outlines are 80–100 × 55–75 mm with four 2.7 mm mounting holes and two copper layers.

Power, source resistance, external sensor current, bus capacitance and logic-load assumptions are explicit. Analog cutoff acceptance is nominal; component/source tolerance envelopes are reported separately. Anti-alias filtering and absolute analog accuracy are not qualified by this profile. Unsupported interfaces, packages, voltages, geometries and pin combinations cannot be converted into a claimed successful design.

The controlled library records exact MPNs, symbol pin names/types, footprint pads, nominal values, tolerances, source references and asset hashes. Local symbols/footprints are frozen from the pinned KiCad library and retain attribution/license information. MCU supply, boot/debug and alternate-function mappings follow [ST DS9773 Rev 5](https://www.st.com/resource/en/datasheet/stm32f030k6.pdf); the regulator selection follows [Microchip DS20001826F](https://www.microchip.com/content/dam/mchp/documents/APID/ProductDocuments/DataSheets/MCP1700-Data-Sheet-20001826F.pdf). Passive and connector references are recorded per part.

## Delivered path

1. **Requirements intake:** `/intake` extracts supported numeric fields and pin bindings, preserving exact source spans. It supports Persian/Arabic digits, common written channel counts, explicit numeric answers and identified source-text documents. Conflicting source values remain questions. Documents cannot replace the reviewed device library or grant execution capabilities.
2. **Model synthesis:** reviewed defaults become visible assumptions. Exact part selection, RC choices, GPIO roles and alternate functions produce a new model with a content-derived revision. The API independently regenerates the expected model; edited client drafts or missing prompt provenance receive HTTP 422.
3. **Engineering rules:** enforce the exact MCU/package mapping, all supply/ground pins, VDD/VDDA decoupling, NRST/BOOT0, reserved SWD, valid peripheral functions, explicit unused pins, rail limits, current budget and initial serial-transport budget. Dependency hashes identify outputs invalidated by requirement, part, pin or geometry changes.
4. **Native generation:** the reviewed KiCad Python adapter authors a new schematic and PCB from the shared model. It uses local libraries, explicit coordinate transforms, source-connected component metadata and a two-layer outline. It does not modify or relabel the old four-layer reference.
5. **Bounded routing repair:** native checks first record the unrouted baseline. Freerouting then receives the actual KiCad DSN and project rules. Up to three attempts use fixed 32/64/128-pass policies, each starting from the same baseline. Candidates, findings, changes and invalidated/rerun checks are retained. Clearances and explicit user requirements are never lowered to obtain success. Exhaustion fails the run.
6. **Independent checks and outputs:** native ERC, DRC, schematic parity, model/schematic/PCB connectivity, MPN/package identity, mounting geometry and PTH/NPTH drill readback must agree. Manufacturing data and native SVG previews come from the accepted routed board, including its bottom ground fill.
7. **Actual simulation:** each analog channel runs a nominal ngspice deck plus eight resistor/capacitor/source-resistance corners. A separate I2C pull-up model checks the 30–70% rise time at the declared bus-capacitance limit. Independent calculations verify the measurements. Missing or nonfinite measurements and out-of-limit evidence cannot pass coverage.
8. **Initial firmware:** generate pin/AF/channel/clock/cadence macros and a hardware contract, then build ELF/HEX/BIN/map with the pinned Arm toolchain. Check Cortex-M0 attributes, vectors, flash and stack limits. The scaffold emits raw ADC samples, holds control low and configures idle I2C pins. Full sensor transactions, calibrated scaling and application control remain Phase 3 work.

Every accepted run retains Phase 1 ownership, checkpoint, cancellation, retry and artifact-integrity behavior. Repair within a hardware stage is distinct from recovery into a new worker attempt. Successful evidence never sets engineering approval true.

## Tool additions

Freerouting **2.6.0** was installed as its native macOS arm64 CLI. The official archive SHA-256 is `3ddca95100520dcb8390e88c6b35ea0609a33e58c4c1892cc78f37f7a645ff5e`, pinned in `engineering/routing.lock.json`. The bootstrap verifies the archive before extraction. No Java installation is required by this native executable. Routing runs disable usage analytics and use a project-scoped data directory.

Native authoring uses the existing **KiCad 10.0.8** bundle's Python **3.9** bindings in batch mode. The service remains Python **3.12.16** with the pinned FastAPI/Pydantic/LangGraph dependencies. The reviewed adapter needs revalidation when changing KiCad versions. CLI help and native behavior were checked against the installed versions and the [KiCad CLI reference](https://docs.kicad.org/10.0/en/cli/cli.html) and [Freerouting CLI documentation](https://github.com/freerouting/freerouting/blob/v2.6.0/docs/command_line_arguments.md).

## Actual prompt-to-package acceptance

The final `npm run engineering:smoke:pilot` used actual local HTTP and independent worker processes. Evidence is under:

```text
dist/engineering/phase-2-smoke/20261208T221942Z-8471a6/
```

The acceptance record was written at `2026-12-08T22:20:03.390915+00:00` (2026-12-09 01:50:03 Asia/Tehran). Raw database/run timestamps use UTC.

**English single-channel design**

- Run: `2857b4fd5096490ab5eb89089ff400e5`.
- Design revision: `p2-7159f70e805df70a26e4`.
- Accepted input hash: `03e2ebfd3c7beb243805e4825625304f6048f256e1734c8efd792fafd647e55f`.
- New 80 × 55 mm, two-layer PCB; 29 placed parts; 74 connected pads, 16 explicit unused MCU pins and nine firmware signals independently matched.
- **ERC: 0 errors, 0 warnings. DRC: 0 errors, 0 warnings, 0 unconnected items and 0 schematic parity issues.**
- Requested nominal cutoff: 160 Hz; measured: **159.139 Hz** with the declared static input model.
- Initial target binary: **904 bytes**, within 32 KiB flash and 4 KiB RAM.
- Published artifacts: 184. Review ZIP SHA-256: `adfe9b11f54d89b6f0b626e84f13aa6b559b48b79b2a725e520742ab67d319f0`.

**Persian dual-channel design**

- Run: `4b317a9dfe8a4d99b25ec537e97b5f76`.
- Design revision: `p2-2aa26ceb475f28651cd4`.
- Accepted input hash: `a8e0cbbe003a33a7a70464c79fa32fa2b5ce18005dbd163f19f2efe021b93395`.
- New 90 × 65 mm, two-layer PCB; 32 placed parts; 82 connected pads, 15 explicit unused MCU pins and ten firmware signals independently matched. The brief selected 115200 baud and `control=PB1`.
- **ERC: 0 errors, 0 warnings. DRC: 0 errors, 0 warnings, 0 unconnected items and 0 schematic parity issues.**
- Requested nominal cutoff: 1600 Hz; both channels measured **1591.41 Hz**.
- Initial target binary: **932 bytes**.
- Published artifacts: 220. Review ZIP SHA-256: `ef6c4b6f8cd2939b938b4cd543a51518f15443faedaeb65c7db043c486be397a`.

Both designs completed the first bounded routing attempt without relaxed rules. Their I2C worst pull-up-tolerance model measured **402.2121 ns**, below the declared 1 µs limit. All ZIP payload lengths and SHA-256 records were independently checked. Each report contains six passed executable requirements and one pending physical-test requirement. The model boundaries explicitly exclude complete MCU/ADC switching, regulator dynamics, firmware execution, EMC and physical accuracy simulation.

Native reports also retain KiCad's default disabled editor/style checks. Required native checks are not disabled, and explicitly excluded findings are rejected. Zero reported errors applies to the recorded check scope and does not mean physical qualification.

## Negative and regression evidence

- An unspecified ADC input range returned blocking minimum/maximum questions, rather than a guessed range.
- Unsupported USB and a reserved SWD/UART pin conflict returned no executable design. Additional automated cases cover unsupported MCUs/interfaces, voltage ranges, channel counts, dimensions, baud rates, source conflicts and incompatible RC targets.
- Removing copper from an unpublished copy of the successful board produced **52 native unconnected errors**.
- Deliberately bridging the 5 V and ground header terminals produced **two native errors**: crossing tracks and a solder-mask bridge. These fixtures were never published as successful jobs.
- A controlled failed-router test exhausted exactly three attempts, retained repair history and produced no manufacturing output.
- Changed library bytes, modified drafts, disabled required checks, excluded findings, nonfinite solver output and numerical evidence outside requirements are rejected.
- The original fixed-reference recovery smoke was rerun: HTTP restart, owning-worker SIGKILL, lease recovery, all four original native tool paths, missing-tool failure and resume/cancel remained operational.

## Automated checks

- `npm run test:engineering-service`: **67 tests passed**, including Phase 1 lifecycle tests and new Phase 2 intake, provenance, source conflict, pin planning, operating envelope, transport budget, library integrity, revision isolation, invalidation, repair exhaustion and evidence rejection tests.
- `npm run test:engineering`: **8 tests passed**, including the fixed reference's firmware/native verification regressions.
- `npm run check`: **77 TypeScript tests passed**, with formatting, ESLint and type checks passing.
- `npm run engineering:contracts:check` and `engineering:library:check`: generated language contracts and controlled asset hashes match their sources.
- `npm run engineering:smoke:pilot`: two actual prompt-generated native boards, real analog/build evidence, package hashes and intentional native failures passed.
- `npm run engineering:smoke`: original durable/reference execution regression passed.
- `npm run build`: production application and bundled Node API built successfully.
- `npm run test:engineering-ui`: clarification and explicit answers, unsupported-request rejection, reserved-pin conflict, draft download, accepted synthesis, native PCB preview, actual successful progress, checked package download, cancellation/resume, history, events, desktop/mobile layout and panel accessibility passed.
- `npm run test:ui`: existing workbench browser regression and responsive routes passed.
- Python Ruff lint/format checks, dependency consistency and Git whitespace checks passed.

The unit-test total is **152** (77 TypeScript + 67 service + 8 engineering), with actual-tool and browser acceptance recorded separately.

## Run and inspect

For this prepared checkout:

```sh
npm run engineering:dev
```

Open `http://127.0.0.1:3000/fabrication/`. Check **Board requirements**, resolve questions, review the supported specification and choose **Generate STM32 design**. The execution panel shows the new run; successful runs provide schematic/PCB previews and the native review package. Open `electronics/sensor-control.kicad_pro` from that package in KiCad.

For another Phase 0/1 installation, run `npm run engineering:bootstrap-routing` once. The full bootstrap also installs the pinned router. Repeat validation with `npm run engineering:smoke:pilot`. The [operating guide](../../services/engineering/README.md) includes complete setup, API contracts, prompt examples, data locations and recovery behavior.

The supported family, nominal model envelopes and retained physical-test boundary are part of the deliverable. This phase delivers a checked hardware-design path and initial firmware scaffold; it does not mark the remaining application, enclosure, prototype assembly or qualification phases complete.
