# Standalone Electronics Lab — Deep Rewrite Plan

Recorded 2026-12-14 (Asia/Tehran). Baseline: `79edbaa49f14a939380adf0da2eab25f9326efc2`. Implementation branch: `electronics-lab-rewrite`.

This is the active product plan. It supersedes the earlier instruction to extend the existing Workbench. That decision produced a mixed product and does not satisfy the user's corrected requirement. The replacement is one independent prompt-to-electronics design environment.

## Product contract

A user creates an engineering project, describes a board in Persian or English, resolves missing requirements, inspects a source-backed plan, approves exact generation actions, watches real native execution, reviews the resulting design/evidence, and releases five revision-bound engineering outputs. The central graphical environment shows the actual project model, native schematic/PCB previews and generated mechanical geometry.

The product opens on its own project dashboard. It does not open an inverter, catalog, circuit toy, tracker, remote control or legacy Workbench. New project data are persisted in a separate Lab data directory. Previous browser storage and old engineering histories are never silently imported.

The application, project domain, public API, graphical UI, state management, runtime proxy, launch commands and product acceptance tests are rewritten. Existing KiCad/ngspice/Arm/FreeCAD adapters, controlled component assets and numerical validators are retained only as a private verified execution library. The new API calls those primitives directly; it does not mount or HTTP-proxy the old product API. Third-party EDA engines are dependencies, not an excuse to keep the previous application.

## Requirements and acceptance

- **R01 Standalone product:** only the new Lab routes, assets and API are reachable. Legacy source components, browser catalog/state logic, unrelated sample downloads and old public routes are removed from the shipping product. The old baseline remains recoverable in Git.
- **R02 Project identity:** persistent projects contain title, source brief, strict answers and identified source documents. Every accepted edit creates an immutable version. Reload and service restart retain the actual project and history.
- **R03 Requirements:** bounded bilingual intake preserves source spans and exact values, asks for missing technical data, and blocks recognized unsupported interfaces, targets, voltages and pin conflicts. It never silently substitutes a different board family.
- **R04 Engineering roles:** Requirements, Hardware and Verification produce a project/version-bound plan. Offline reviewed rules work without credentials. Optional OpenAI mode is explicit and cannot forge evidence, change hardware, grant tools or approve execution.
- **R05 Versioned skills:** the native workflow uses the reviewed skill registry and frozen source/dependency bundle. Untrusted prompts/documents/library candidates cannot install code or expand allowed executable arguments.
- **R06 Generation consent:** the exact brief/version/input hash and CAD actions must be reviewed before a job is accepted. A changed brief invalidates the pending plan. A new version does not relabel the outputs of an older run.
- **R07 Real execution:** a separate durable worker performs native schematic/PCB generation, ERC/DRC/parity/connectivity, routing, actual ngspice, exact-target firmware and FreeCAD/CAM. HTTP requests do not own long-running work. Cancellation, deadlines and fenced recovery preserve isolated attempts.
- **R08 Graphical design:** show a truthful draft architecture/placement model with component/net inspection, and the current run's actual native schematic/PCB SVG and mechanical STL. Provide fit/zoom/pan and clear loading/error/empty states. Draft/model/inspection/export/physical statuses are visually distinct. No static illustration is presented as a generated design.
- **R09 Controlled changes:** electrical or geometric constraints are edited through a new project version and regenerated evidence. A view-only manipulation must not be represented as a rerouted or revalidated native layout. Native edits after verification remain conflicts.
- **R10 Source-backed parts:** show exact MPN/package/pin/net evidence from the controlled library. ChilaBoard and supplier results are explicitly candidates/observations until reviewed; labels, STEP coverage or IPC claims do not prove compatibility. No candidate is automatically promoted into the controlled BOM.
- **R11 Firmware:** generate matching STM32 pin/clock/cadence assignments, tested ADC/scaling/serial/I2C/control logic, independent reproducible images and memory/vector/stack evidence. Hardware execution remains separate from host/register/emulation evidence.
- **R12 Mechanics:** generate native FreeCAD and STEP/STL from the accepted board, mounting holes and explicit component envelopes. Preserve tolerance, mating-plug, fastener, material and physical-fit uncertainties.
- **R13 Five outputs:** Design/KiCad; Simulate/ngspice plus vendor model source; Schematic/Altium import handoff; BOQ-BOM/FreeCAD and quantities; Test-Debug/verification and bring-up. Each role contains its source revision/package digest and validation scope.
- **R14 Export consent:** release is bound to the exact current attempt/archive hash. Before approval, reports and bounded inspection previews remain readable, while manufacturing/role archives remain locked. Approval to export is not engineering or physical qualification.
- **R15 Vendor honesty:** an `.m` builder is not a natively verified `.slx`; an import handoff is not a qualified `.SchDoc`. Altium, MATLAB/Simulink/Simscape, ADS and LTspice retain explicit required/unavailable/imported/native-verified states.
- **R16 Hardware boundary:** the first executable family remains the accepted regulated-5 V STM32F030K6 sensor/control board, one or two 0–3 V inputs, I2C/UART/SWD and one logic output. The Reel's 220 V PIR controller is a separate hardware project. The existing hardware-free PIR carrier/emulation is labeled low-voltage/model evidence and cannot qualify a mains PCB.
- **R17 Runtime:** fresh development and production commands launch the new web/API/worker stack with one consistent Lab data directory. The web proxy routes only `/api/lab`. A host-ready server can use explicit token/origin/host configuration; secrets stay server-side. Static hosting cannot pretend to run native EDA jobs.
- **R18 Quality:** test the actual new project journey, source/version invalidation, exact consent, worker/native outputs, five exports, tamper rejection, responsive views and accessibility. Tests also assert that the old Workbench routes/content are absent. No completion is inferred from a checkbox or mocked native success.

## Phase 0 — Reset and freeze the new product

Deliver a written requirement contract, a replacement roadmap and explicit removal inventory. Create one task branch from the complete previous baseline. Inventory installed native tools and qualify the private engine boundary. Remove source hashing dependence on Finder/OS/cache metadata while retaining detection of genuine native changes.

Exit: the primary documentation no longer instructs the team to extend the Workbench; new API/UI/test ownership is explicit; source integrity tests pass with and without OS metadata.

## Phase 1 — Fresh project domain and API

Implement canonical project/version/plan/run schemas and persistent project revisions. Bind accepted jobs to the originating project version in the native queue transaction. Build a new FastAPI app directly on verified engine primitives, with no old application routes/history. Add exact-version conflict/idempotency behavior and a worker using the same Lab store.

Exit: create/edit/reload/restart, stale-plan rejection, scoped run lookup and cancellation/resume tests pass; foreign historical jobs are not exposed as Lab projects.

## Phase 2 — Prompt, sources, roles and native design

Connect bilingual intake and source documents to the new project. Produce a three-role plan and reviewed generation contract. Execute the controlled native skill against frozen inputs and expose real stage/evidence state. Integrate ChilaBoard candidates and exact-MPN supplier observations through explicit optional setup, without unreviewed BOM changes.

Exit: two supported prompts produce new revision-bound native designs; ambiguity/conflict/unsupported requests cannot queue a run; agent output cannot authorize execution.

## Phase 3 — Functional firmware and verification

Carry the verified portable/register firmware, ADC/serial/I2C/control, reproducible target builds and memory/vector checks into the new project evidence. Preserve hardware-free PIR replay as a separately labeled reference. Display actual errors, logs and open physical tests.

Exit: the new project run archives tested target sources/images and numerical evidence; incomplete/failed physical testing remains pending.

## Phase 4 — Mechanics and five engineering deliveries

Generate native mechanics, CAM readback and build instructions for the exact accepted design. Implement the five role packages through the new public API and exact artifact-hash approval. Keep generic import/model source and vendor-native results distinct. Inspect native products through separate bounded preview endpoints.

Exit: all five role ZIPs are generated and hash-checked for a real successful run; unapproved, stale or modified products are rejected. Assumed CAD fit does not become a measured enclosure pass.

## Phase 5 — Independent end-to-end acceptance

Launch actual new API/worker/web processes in isolated stores. Execute the full project/version/approval/native/preview/export journey. Verify recovery, errors, unsupported requests, native edits and artifact tampering, repeated deterministic intake and unchanged controlled library assets.

Exit: real-tool acceptance, backend/unit checks, production build, full new-browser journey and source-removal assertions pass. A status file records test evidence and every remaining external qualification.

## Phase 6 — New graphical environment

Build the standalone navy/cool-blue design system and project navigation from scratch. Use a central model/native graphical viewport, requirements and electrical inspectors, role cards, persistent run history and five output states. Support mobile stacked views, keyboard focus, reduced motion and WebGL failure states. Do not reuse the old CAD scene/components.

Exit: real model/native previews are inspectable, project changes remain traceable, no legacy workspaces/routes/assets ship, desktop/mobile browser checks and axe checks pass.

## Phase 7 — Optional engineering integrations

Make configured AI, library, knowledge, supplier and specialty adapters discoverable with honest availability. Provide version/source information and setup instructions. Video claims become candidate requirements backed by observed footage and authoritative source checks. The [video review](video-review.md) records timestamped observations, upstream catalog provenance and the licensed Altium boundary. Optional integrations cannot prevent offline native-core use.

Exit: deterministic local planning/candidate paths are tested; absent optional tools/keys report unavailable; live licensed/account acceptance remains separately pending until that environment is available.

## Phase 8 — Runtime, documentation and handoff

Replace root scripts, environment example, README and launch entrypoints. Start the new full stack by default, retain a separate web-only command for testing and a standalone static preview mode. Clean previous generated output before build so old routes cannot survive as stale files. Consolidate code and English reports on one branch; preserve prior product in Git history.

Exit: a fresh supported setup launches the new product, local project data survive restart, every documented command matches the implementation, source and generated contracts are current, and the final artifact/status report distinguishes software delivery from physical/vendor/deployment qualification.

## Parallel ownership and integration

The primary agent owns requirements, active plan/roadmap, legacy removal, runtime/proxy, dependency cleanup and final integration. Separate agents own the fresh API/domain, fresh UI, native-engine hardening, new acceptance harness and new graphical viewport. Interfaces are published before consumers implement them. Agents share one checkout and avoid overlapping files. Native acceptance runs begin only after captured source modules are frozen.

## Release rule

A phase is complete only when its exit criteria have recorded evidence. Licensing, provider accounts, actual hardware, production sign-off and deployment to an unspecified native host cannot be invented. Their adapters and explicit states can be completed and tested in software; their external qualification remains open. The final report states those limits directly.
