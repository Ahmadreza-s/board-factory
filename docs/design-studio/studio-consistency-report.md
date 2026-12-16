# Studio consistency acceptance report

Status: UI and source-study acceptance passed locally and on both actual encrypted-local and published HTTPS builds. The local application was `1b6eeb0`; published UI source was `c7939b6` and the Pages publication was `4bfc7f4` on `studio-consistency`. The newly selected independent power-electronics design remains a separate engineering task in progress.

## Observed production result

The focused [consistency runner](../../scripts/lab/test-studio-consistency.mjs) passed against the actual production application at `http://127.0.0.1:4173/`. Canonical evidence is `work/studio-consistency-local-final/acceptance.json`, checked at `2026-12-16T07:38:03.903Z`. The run made no non-GET/HEAD requests, left both actual projects unchanged, and recorded no browser JavaScript errors.

The same complete suite also passed against the actual encrypted preview at `http://127.0.0.1:4192/board-factory-preview/` (`work/studio-consistency-protected-final/acceptance.json`) and [the published HTTPS build](https://ahmadreza-s.github.io/board-factory-preview/) (`work/studio-consistency-live-final/acceptance.json`, checked at `2026-12-16T08:13:20.538Z`). Each environment passed all 50 page layouts, 30 native views, 14 sidebar checks and five actual study downloads. Both protected runs passed logout/login recovery without project writes. All five archive hashes and the source-study candidate fingerprint matched across all three environments.

The representative native project was Sensor & Control, `ffea69f761834fbcad5c8ebd23b46d88`, brief v3. The persisted NEO reference was `8778c73f3fc3443cbae4a549a31d3b21`, brief v1, with no native runs.

## Restored native preview and consistent pages

The prior actual build reproduced the user's missing circuit: a 2px viewport root and 0px canvas while the inventory occupied 1077px. That diagnostic evidence is retained in `work/studio-consistency-baseline/`.

The final build passed 50 workflow-page measurements: Design, Requirements, Agent plan, Execution and Deliverables for both projects at 390, 768, 1440, 1920 and 2560px. Five library measurements confirmed matching content gutters and use of the available width. The measured content widths were 358, 664, 1324.1875, 1786.90625 and 2416px respectively; no desktop maximum-width cap or horizontal page overflow remained.

All 30 native-view checks passed: real board GLB, front/rear PCB SVG, schematic SVG, functional model and enclosure STL across the five widths. Downloaded Blob identities matched the actual API descriptors, byte lengths and design revision. Fitted SVGs stayed wholly inside the canvas and retained real raster dimensions without transform scaling. Source-defined schematic area selection, keyboard zoom/pan/Fit and cursor wheel zoom worked at desktop and mobile sizes.

The minimum native canvas heights were 382.5px at 390px width, 478px at 768px, and 495px at 1440/1920/2560px. Every viewport preceded the inventory without overlap. Fourteen sidebar checks proved the complete rail and its actual controls stayed inside the viewport, including before/after scrolling at 1440 × 600. Desktop GLB and mobile PCB screenshots were visually inspected.

## Reference workflow and independent arithmetic

The NEO project uses the same five workflow pages. Functional architecture and interface analysis remained source studies. Native schematic, PCB and Board 3D views explicitly reported missing source CAD and did not invent geometry, a component BOM or terminal assignments.

The source-analysis execution reproduced all 785 rows and the entire reviewed study SHA-256, `2387fc1c56364dce1deb09a86278fce82a3bb25e533c66e6ef87d5b7b7e78a44`. An independent calculator recomputed 830 numeric comparisons across all five source variants without importing the producing calculator. It checked nominal P/V current, four-tracker PV arithmetic, simultaneous real/apparent/current limits, reactive magnitude, conditional losses and thermal budgets, and the separate unresolved 96.5% versus 97.3% efficiency comparison.

The source ratings, analyst assumptions and conditional results remain distinct. The 785 rows are arithmetic screening rather than SPICE, control-loop, magnetics, thermal-CAD or physical verification. The UI's 25-row pagination, model/method filters and next/previous controls worked; all results were included in the actual Simulation ZIP.

## Five actual study packages

Before named consent, all five study downloads were disabled. A one-character name or missing acknowledgement kept consent disabled. A named review bound the project version, exact PDF/text/analysis/study identities, all five model names and candidate SHA-256 `5541aaf0500fedb2cd5e24f21962938efff3bf2c08699fafee00ccb8eed38a43`.

The actual browser downloaded all five ZIPs. Independent Python checks verified ZIP CRC, safe paths, exact file inventories, all 18 payload member hashes and five manifests:

- Design: 58,274 bytes, five payload files; SHA-256 `0671c4b09dc02f08fe45e14feaa8e88f5f3bd5cde0148c69ca49fd24ece65927`.
- Simulation: 775,017 bytes, three payload files; SHA-256 `1f7e1a859692db46968e04fdbf3a6041cc077bdb6c769deb5ffefbc25ccdd698`.
- Schematic: 7,748 bytes, three payload files; SHA-256 `1bf69dce3db57881baf0e472cad793ce8c63cfdf5ba5010356d480dcc92babf9`.
- BOQ / BOM: 9,014 bytes, three payload files; SHA-256 `9b648b84905f845863e0298888bf6e1f10e438cfe65006f9def4767b5e568fa9`.
- Test / Debug: 20,017 bytes, four payload files; SHA-256 `74dce64a5caa574d59b6e1e5c844f1ce7fea83960fff07e789b115f1e4feeadf`.

Each manifest identifies the same source study and preserves `analysis_only: true`, unavailable native design/BOM, unspecified pinout, no physical validation, and false engineering/manufacturing approval. The Simulation JSON exactly matched the independently checked study; all 785 CSV rows matched its IDs, inputs, units and results. Internal physical component quantities stayed unknown in the quantity register, and interface pin arrays stayed empty.

Two independent negative cases used isolated browser GET-response fixtures, with no project mutation: changed brief version and changed source excerpt. Each refused the attempted download, showed a visible error and revoked the earlier consent. A fresh named review separated the cases. Leaving/reloading Deliverables required another review.

## Accessibility and evidence

Twenty-two strict WCAG 2 A/AA and 2.1 A/AA audits per environment passed with zero findings and no exclusions, for 66 audits across the three final environments. These covered all ten native/reference workflow pages at desktop/mobile, plus completed numerical execution and reviewed downloads.

Final screenshots and saved test archives are beside the canonical JSON: `native-1440-assembly.png`, `native-390-pcb.png`, `native-1440-schematic.png`, `sidebar-1440x600.png`, `reference-functional-1440.png`, `reference-functional-390.png`, `reference-execution-1440.png` and `reference-deliverables-1440.png`. Two earlier harness iterations remain separately preserved: the runner first needed explicit selection of All five models and then a new review after the first stale case correctly revoked consent. Neither required a production code change.

Independent owners also retained layout qualification in `dist/lab/studio-consistency-layout/live-css/qualification.json` and 18 read-only reference visual/WCAG checks in `work/studio-consistency-reference-review/review.json`. Those supplement the actual complete production run.

## Remaining engineering scope

This report accepts the UI correction, existing native STM32 inspection and qualified source-study outputs. It does not complete the user's subsequent request for actual new power-electronics design, native PCB/circuit/device simulation, an internal component BOM or physical test/debug results. The user selected a new independent design; its implementation and native evidence are tracked separately in [neo-reference-status.md](neo-reference-status.md). No source-study download or numerical check grants engineering approval, hardware qualification or manufacturing readiness.

## Reproduction

Run against an already-built application using an isolated output directory:

```sh
node scripts/lab/test-studio-consistency.mjs --origin http://127.0.0.1:4173/ --mode local --output /absolute/path/work/studio-consistency-local-final
```

For the encrypted preview, use `--mode protected --credentials /private/path/login.txt` with the supplied protected origin. The runner never builds the app, generates native jobs, commits, deploys or changes canonical project data. Credentials are redacted from evidence.
