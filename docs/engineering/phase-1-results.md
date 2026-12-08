# Phase 1 implementation and validation results

Recorded on 2026-12-09, Asia/Tehran. Branch: `engineering-phase-one`. Scope: the shared engineering model and durable local execution of the reviewed STM32 reference.

## Outcome

Phase 1 is complete. Board Factory now has canonical engineering contracts, a FastAPI companion, persistent SQLite jobs and LangGraph checkpoints, independent leased workers, a reviewed executable skill, and a run panel in Fabrication. Accepted work survives browser closure and API restart. Interrupted workers cannot publish stale results; recovery starts a new isolated attempt using the same frozen inputs. Missing tools produce failed runs with actionable diagnostics and retained evidence.

The [implementation plan](plan.md) and [roadmap](roadmap.md) now mark Phases 0 and 1 complete. Phases 2–5 remain planned. Prompt-driven hardware generation begins in Phase 2. Engineering approval and physical testing remain open.

## Delivered implementation

- **Canonical model:** strict Pydantic models for requirements, physical units, evidence, multipin parts, nets, geometry, placements, mounting holes, firmware pins/memory, jobs, attempts, events, artifacts and skill outputs. Referential checks reject inconsistent pins, nets, firmware signals, geometry and evidence. JSON Schema, browser TypeScript types and skill schemas are generated from these models; Ajv validates browser payload structure.
- **Migrated fixture:** the existing STM32F030K6T6TR native reference is represented by 36 parts, all 32 MCU package pins, four copper layers, four mounting holes and six firmware signals. Duplicate physical pads with the same electrical pin number are reconciled. Unknown electrical pin types and symbol identifiers remain explicit. Native files remain authoritative for outline curves.
- **Lifecycle API:** run creation, history/status, persisted cursor-based events, cancellation, resume, checkpoint inspection, artifact listing and hash-checked attachment retrieval. Idempotency keys distinguish identical requests from conflicting inputs. The API accepts only the unchanged reviewed fixture in this phase.
- **Durable execution:** transactional queue claims, a 15-second renewable lease, ownership fencing, a three-attempt budget and isolated output directories. Both abrupt worker death and graceful shutdown preserve accepted input state. Explicit failures/cancellations can be resumed within the attempt budget. LangGraph stores per-attempt stage checkpoints in SQLite.
- **Executable skill:** `engineering-skills/stm32-reference-verify/` supplies the reviewed manifest, procedure and generated input/output schemas. Only the registered `fixed-stm32-v1` handler can execute. A changed manifest cannot grant a shell or additional executables. Frozen native source and scripts execute the actual Phase 0 tool paths.
- **Process supervision:** explicit argument arrays, per-attempt and per-stage deadlines, and a watchdog controlling the complete CAD/compiler process group. Its worker-liveness pipe also handles worker SIGKILL. Timeout, cancellation and parent loss terminate descendants. This boundary supports reviewed scripts; it is not an arbitrary-code sandbox.
- **Workbench integration:** Fabrication shows the fixed reference's run history, stages, status, attempts, events, failures, warnings and downloadable evidence. It identifies the reference as separate from the active browser project. A same-origin Node proxy connects the workbench to the loopback companion; hosted static builds explain local execution availability.

The [service operating guide](../../services/engineering/README.md) contains startup commands, API routes, recovery behavior, data locations, dependency setup and backup instructions.

## Dependency baseline

The project-local Python 3.12.16 environment now includes FastAPI 0.165.2, Pydantic 2.14.4, Uvicorn 0.56.0, LangGraph 1.2.25 and langgraph-checkpoint-sqlite 3.1.3. Exact direct and transitive Python dependencies are recorded in `services/engineering/requirements.lock.txt`. Browser schema validation uses Ajv 8.20.0; TypeScript generation uses json-schema-to-typescript 16.0.0, pinned in the npm lockfile.

The Phase 0 KiCad/ngspice/FreeCAD/Arm toolchain remains the native baseline. No commercial CAD dependency or paid inference service was introduced. No language model is required to execute this fixed fixture.

## Actual recovery and native-tool acceptance

The final acceptance command was `npm run engineering:smoke`. It started actual API and worker processes on local temporary ports, not mocked tool responses. Evidence is stored under:

```text
dist/engineering/phase-1-smoke/20261208T211333Z-79fbc7/
```

The acceptance record was written at `2026-12-08T21:14:00.943909+00:00` (2026-12-09 00:44:00 Asia/Tehran). Raw run identifiers and database timestamps use UTC.

- Run: `6d29a4e439254ca98ab1e0ed6880e840`.
- Design revision: `ref-1c8c9da6b14f80db`.
- Accepted input hash: `771bcb92f5df74c65afb7e1aa2b6abe85c4306aba080d52abbe70795c986e596`.
- Attempt 1: `3efceb5aad754f969a3f0ddf9aa75352`, abandoned after the owning worker was killed. Its partial outputs were never published.
- Attempt 2: `6f6f80f3b8914552a0c9f769fc1dcba6`, succeeded after lease recovery using the identical accepted input hash.
- Persistent checkpoints: 14 across the interrupted and successful attempts.
- Published artifacts: 132, all bound to the successful attempt.
- Archive verification: all 130 payload entries matched their recorded byte lengths and SHA-256 values; the release manifest is included separately in the ZIP.
- Review ZIP SHA-256: `e9aebdbeabe8e690af49c76407899eae1a720ee2500c390a6593f737c3bf9824`.

The API restarted before work began and again while the independent worker recovered. The accepted job remained available throughout. Repeating the idempotent submission returned the original run. A separate run with ngspice deliberately unavailable failed at preflight, retained `toolchain.json` and logs, and named the missing tool and bootstrap command. That failed run could be resumed with its original input hash and then cancelled while queued.

The successful recovered attempt produced:

- KiCad: **0 ERC errors, 15 ERC warnings; 0 DRC errors, 31 DRC warnings**. Independent connectivity checks matched 139 connected pads and all six hardware/firmware signals. Manufacturing exports and separate PTH/NPTH drill readback passed.
- ngspice: actual nominal reset RC simulation, DC 3.3 V, cutoff 159.158 Hz, time constant 0.001 s and settled voltage 3.29985 V. Coverage checks independently enforce the fixture requirement limits; successful stage prose alone cannot pass coverage.
- Firmware: actual Cortex-M0 build for STM32F030K6T6TR, 704-byte binary, initial stack pointer `0x20001000`, reset vector `0x08000271`, and 4092 reserved stack bytes. ELF, HEX, BIN, map, source and contract evidence are retained.
- FreeCAD: valid native model and STEP/STL exports for the 69 × 50 mm board and enclosure fit study, four mounts, and zero board/tray intersection volume. The component-height assumption remains 15 mm; connector cutouts and measured fastener fit remain open.
- Requirement coverage: four executable fixture requirements passed; physical bring-up remained pending. OpenOCD configuration was checked without programming or initializing a physical probe.

## Automated verification

- `npm run test:engineering-service`: **32 tests passed**. Covers model/schema consistency, relational and strict-type rejection, reviewed-tool capabilities, numerical requirement limits, idempotency, actual store/API recreation, different-input isolation, competing workers, expired ownership fencing, cancellation races, attempt budgets, snapshot tampering, artifact integrity, API boundaries, event cursors, missing-tool failure, persisted checkpoints, deadlines, graceful worker restart, running cancellation, executor-revision mismatch, and watchdog cleanup after timeout, signal and parent loss.
- `npm run test:engineering`: **8 tests passed**, preserving the Phase 0 verification regressions.
- `npm run check`: **77 TypeScript tests passed**, including the three new browser-schema/proxy regressions, with formatting, ESLint and TypeScript checks passing.
- `npm run engineering:contracts:check`: generated schemas, fixture and TypeScript contracts match the canonical source.
- `npm run build`: production static application and bundled Node API built successfully.
- `npm run test:ui`: existing browser regression passed, including workbench editing, simulation, training, downloads, persistence and 14 responsive route checks.
- `npm run test:engineering-ui`: accepted-run creation, persisted history after reload, cancellation/resume, event inspection, accessible panel, 390/768-pixel layouts, actual successful progress and hash-verified package download passed in Chromium. The panel had no targeted WCAG A/AA violations.
- Python Ruff lint/format checks, dependency consistency and Git whitespace checks passed.

## Run and inspect

```sh
npm run engineering:setup
npm run engineering:dev
```

Open `http://127.0.0.1:3000/fabrication/` and use **Run STM32 reference**. For independent terminals, use `engineering:api` and `engineering:worker` alongside the ordinary web development command. The default persistent queue is `dist/engineering/service/`; the dedicated smoke evidence directory above is a separate test queue.

To repeat the recovery acceptance test:

```sh
npm run engineering:smoke
```

Each invocation creates a new evidence directory and preserves previous runs. To inspect successful native progress in the browser regression, set `BOARD_FACTORY_ENGINEERING_TEST_DATA` to a completed smoke directory before running `npm run test:engineering-ui`.

## Boundaries for the next phase

The 46 native warnings still require engineering disposition. Physical power, ADC, UART and SWD operation are untested; no production approval is recorded. Mechanics remain an envelope-based fit study.

Recovery replays the reviewed fixture in a new attempt. Checkpoints preserve stage state and evidence; they do not resume a native CAD export halfway through its process. Arbitrary code, remote/multiuser execution, general native-edit reconciliation and new board synthesis are outside Phase 1. Modified fixture models are rejected rather than being paired with stale native outputs. Phase 2 can now build requirements intake and supported STM32 synthesis on this tested execution boundary.

Implementation references: [LangGraph persistence](https://docs.langchain.com/oss/python/langgraph/persistence), [checkpoint API](https://reference.langchain.com/python/langgraph/checkpoints), [FastAPI background-task boundaries](https://fastapi.tiangolo.com/tutorial/background-tasks/), and [Pydantic schema generation](https://pydantic.dev/docs/validation/latest/concepts/json_schema/).
