# Board Factory — AI Electronics Lab

Current work: [consistent project workflows and native-view validation](docs/design-studio/studio-consistency-report.md), and the separate [independent microinverter reference plan](docs/design-studio/neo-reference-plan.md), [engineering gates](docs/design-studio/neo-reference-status.md) and [evidence report](docs/design-studio/neo-reference-report.md). [Publication and browser verification](docs/design-studio/neo-reference-publication.md) records the exact deployed revision and live checks.

Latest delivery: [download consent, component inventory and PDF reference plan](docs/design-studio/project-release-plan.md), [phase status](docs/design-studio/project-release-status.md) and [validation report](docs/design-studio/project-release-report.md).

Current product: [Design Studio quality plan](docs/design-studio/plan.md), [stage status](docs/design-studio/status.md) and [validation report](docs/design-studio/results.md).

Current follow-up: [compact board, readable schematic and protected preview plan](docs/design-studio/compact-plan.md), [completed correction/publication status](docs/design-studio/compact-status.md) and [verified protected release](docs/design-studio/compact-publication.md).

A standalone, prompt-driven electronics design environment. The product has been rewritten around persistent engineering projects, reviewed requirements, native tool execution and a new graphical studio. The previous catalog Workbench is preserved in Git history and is no longer shipped.

Start with an English or Persian brief, resolve missing requirements, review the Requirements / Hardware / Verification plan, and authorize the exact project version. The local worker creates real KiCad, ngspice, firmware and FreeCAD evidence. Inspect the generated schematic, PCB and mechanical model before approving the exact archive for download.

The first executable design family is a two-layer **STM32F030K6T6TR sensor/control board**: regulated 5 V input, one or two analog inputs within 0–3.0 V, I2C, UART, SWD and one logic output. This controlled family is the verified starting point for further skills.

## Start locally

Validated native setup: Apple Silicon macOS, Homebrew, Node.js 22+ and Python 3.12. Install the native CAD applications and pinned service dependencies once:

```sh
npm ci
npm run setup
npm run engineering:bootstrap
npm run engineering:doctor
npm run lab:library
npm run dev
```

Open **http://127.0.0.1:3000/**. The default command starts the new web application, project API and durable worker together. The optional library command installs a checksum-pinned ChilaBoard search index and license in the ignored `.tools/` directory, then configures its path and hash in local `.env`. It does not install Altium libraries or change controlled BOM entries.

For a production build on the same native tool host:

```sh
npm run build
npm start
```

Open **http://127.0.0.1:4173/**. On macOS, **Start Board Factory.command** launches this production stack. Native jobs and immutable project history persist in `dist/lab/` by default; set `BOARD_FACTORY_LAB_DATA` in `.env` to choose another durable directory. Preserve that directory when updating the source. A frontend build does not erase project data.

## Use the new studio

Start from the project library or a blank brief. Four reviewed STM32 starting points cover sensor/control, low-bandwidth analog monitoring, dual acquisition and external I2C expansion. Each creates a real editable project; native generation follows explicit review. The main Design workspace fits the desktop viewport, while Requirements, Agent plan, Execution and Deliverables remain separate working views. Shared searchable selectors handle project/run/component/net selection, and scoped local drafts preserve unfinished edits across navigation.

1. Create a project from a reviewed starting point or write a new technical brief. A fresh store has no saved projects; templates are available without pretending they have already been generated.
2. Add up to five text, Markdown or JSON source excerpts. These are engineering evidence, never commands to execute. Resolve clarification questions and source conflicts.
3. Save the brief, create the local three-role plan, and inspect the design model, component/pin/net details and reviewed skill. Optional OpenAI planning is selected explicitly and requires the optional SDK plus server-side configuration.
4. Review the exact brief, controlled parts and proposed changes, enter a reviewer, and authorize generation. A separate worker executes the frozen skill, with persistent progress and cancellation/resume.
5. Inspect the actual KiCad schematic, top and mirrored rear PCB SVGs, detailed native board assembly and generated FreeCAD tray STL. The functional model is a draft connectivity view; its view controls do not edit or reroute native CAD. Constraint changes create a new brief version and require regenerated evidence.
6. Review reports, then approve the exact current native ZIP digest. Download the native review archive or the five focused deliveries: **Design**, **Simulation**, **Schematic**, **BOQ / BOM**, and **Test / Debug**.

Each run keeps its original brief and role plan after later project edits. Source changes, stale plans, mismatched approval hashes and modified outputs are rejected. Manufacturing downloads require separate export approval; inspection previews do not authorize manufacture.

## Independent microinverter reference

The original Growatt PDF project is a source study. Its source claims, calculations and analysis packages do not reveal the manufacturer's internal schematic or BOM. The **NEO Independent Reference** is a separate design basis with its own editable CAD candidates, executed switching models, firmware build/test evidence, component inventory and explicit qualification gates. Both projects use the same five workflow views. The new reference does not run through or masquerade as a supported STM32F030 sensor-board job.

On the prepared native host, reproduce or verify the independent reference with:

```sh
npm run engineering:neo
npm run engineering:neo:check
npm run engineering:neo:strict
```

The first command executes the actual CAD, ngspice, firmware and mechanics stages, independently evaluates their evidence and assembles the indexed review deliveries. The second checks recorded source/tool/output identities and validation evidence. The strict command exits with status 2 while required digital engineering gates remain open; successful evidence generation alone is not whole-inverter completion. Detailed stage commands and their actual limitations are recorded in the English plan and report.

The studio shows actual available circuit/PCB/model artifacts and per-board component counts. Five reference ZIPs are constructed in the browser from checked individual files only after named consent to the exact saved project version and manifest digest. Changed sources, stale versions and mismatched file/ZIP hashes refuse download. This review consent does not grant engineering approval or manufacturing readiness. Physical construction, thermal/isolation/EMC testing and grid qualification require actual hardware evidence.

## Optional integrations

The default native workflow works without a cloud key or commercial EDA license. `.env.example` lists supported configuration. An optional OpenAI role planner and exact-MPN Mouser observations stay advisory. ChilaBoard search shows catalog hash, source line, package and library path; candidates require an independent datasheet/pin/footprint review before future controlled-library promotion.

The Simulate package includes ngspice evidence and a MATLAB/Simulink model builder. The Schematic package includes an Altium import handoff and validation instructions. A builder or import bundle is not a natively verified `.slx`, `.SchDoc` or `.PcbDoc`. Licensed application validation, actual board bring-up, enclosure fit and production engineering sign-off remain explicitly pending. The 220 V PIR example in the supplied video is a separate hardware qualification project.

See the [video review and implementation mapping](docs/rewrite/video-review.md), [runtime guide](docs/rewrite/runtime.md), [new product plan](docs/rewrite/plan.md), [phase status](docs/rewrite/roadmap.md) and [validation report](docs/rewrite/results.md).

## Checks and API

```sh
npm run check
npm run test:lab
npm run test:engineering-service
npm run test:engineering
npm run lab:contracts:check
npm run engineering:library:check
npm run build
npm run lab:smoke -- --output /absolute/path/to/acceptance
npm run test:ui
npm run test:controls
```

With the full stack running and a successfully generated native project available, `npm run test:viewport` runs read-only keyboard, expanded-dialog and nested-selector checks against real previews. Set `BOARD_FACTORY_VIEWPORT_ORIGIN` to use another local stack and `BOARD_FACTORY_VIEWPORT_OUTPUT` to choose its evidence directory.

For an additional real-output tamper probe against an existing acceptance store, run:

```sh
npm run lab:smoke -- --integrity-data /absolute/path/to/acceptance/data --output /absolute/path/to/new-integrity-report
```

The probe uses a separate copy and checks native PCB, graphical preview, archive and all five role-download integrity gates.

The native smoke executes two supported briefs and checks actual CAD/simulation/firmware/mechanical outputs, worker recovery, project provenance, preview hashes and five gated role archives. Browser acceptance exercises the new product only. Refer to each acceptance script's `--help` or documented environment options before running it against a populated store; test data are isolated by default.

The browser talks only to **`/api/lab`**. Backend contracts and route behavior are documented in [services/lab/API.md](services/lab/API.md). `npm run lab:api` and `npm run lab:worker` are available for separate process management; `npm run start:web` runs only the compiled web/BFF for an existing backend. Reviewed native engine modules are an internal library, described in [services/engineering/README.md](services/engineering/README.md).

The password-protected static preview contains captured project records and encrypted native/reference evidence. It supports inspection and explicitly reviewed downloads; native execution and persistent project changes use the full local stack.
