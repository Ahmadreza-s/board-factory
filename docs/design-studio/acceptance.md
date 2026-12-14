# Design studio acceptance

This document defines the evidence required for the design studio overhaul. A completed software job, a visually attractive screenshot, and a measured hardware qualification are separate outcomes. New acceptance results must identify their exact source revision and native artifact hashes.

## Baseline and evidence ownership

The starting commit is `2f5bf4acc1de26b53089bab031f24d2abec2a462` on the parent history of `design-studio-overhaul` (`v1.2.0-3-g2f5bf4a` at review time). Previous projects, archives and acceptance stores remain unchanged. Tests create isolated application data, own their API/web/worker processes, and never depend on a previously running server.

The baseline native 80 × 55 mm board was independently read with KiCad `pcbnew` 10.0.8 from the previously accepted archive. Its PCB SHA-256 is `81934395a75dd8fa9fe9d9d3c9d66bdd9abe6af105eb91bd5da3b2d675c73a25`. Measurements from native pad coordinates, rather than design-model centers, are:

- Closest 3V3 pad distance from C3, C4, C5 and C6 to an MCU power pad: 5.898, 4.057, 5.806 and 8.473 mm respectively.
- Total routed track length: 791.569 mm; 207 track segments and 25 vias.
- Nonorthogonal/non-45-degree segments: zero; one B.Cu GND zone.
- All 25 nonmounting references are visible at 1.0 mm text height and have courtyards.
- The baseline A2 schematics contain 73/81 wire segments for the single/dual cases, but every explicit native wire width is zero. Neither has functional section headings. The replacement must provide readable native wire strokes and actual functional composition.

The archived readback also records every footprint, pad, courtyard, routed segment and via. Improved boards must be measured by the same independent reader. Producer-authored quality summaries must agree with the actual delivered native PCB. A lower via count alone does not establish better routing, and DRC zero alone does not establish a useful placement.

## Native board quality

The final accepted board must satisfy native ERC, DRC and unconnected-net checks; controlled library identity; connector/pin/firmware consistency; manufacturing readback; simulation; reproducible firmware; and enclosure clearance checks.

The native layout owner declared policy `stm32-layout-v2` before execution. Independent acceptance checks these reviewed package-specific targets:

- No nonmounting courtyard overlap; at least 0.25 mm courtyard separation, 1.0 mm board-edge separation and 3.0 mm mounting-center to component-courtyard clearance.
- Exact supply-pad distances C3→U1.1, C4→U1.17 and C5→U1.5 at most 2.6 mm; companion C6→U1.5 at most 3.0 mm.
- C1→U2.3 and C2→U2.2 at most 2.6 mm; ADC filter capacitors to their assigned MCU ADC pad at most 4.5 mm.
- BOOT0 pull resistor at most 3.2 mm; reset RC at most 9.0 mm; I²C pullups at most 5.0 mm; control resistors at most 5.5 mm from their assigned target pads.
- Edge header anchors at most 4.5 mm from their intended edge, with preserved pin-one and function labels.
- C3/C4/C5/C6 decoupling connections use top copper with no via, with a target route length of at most 4.0 mm.
- Native reference text at least 0.8 mm high with stroke at least 0.12 mm; zero silkscreen-over-pad findings and a real GND plane.

Measurements record the native coordinate convention and geometric tolerance for courtyard stroke width. Routed length and via count are compared with the baseline and reported separately; a reduction cannot override topology or DRC requirements. Quality summaries must bind their native PCB and schematic hashes. Limits cannot be relaxed after a failing result merely to obtain a pass.

Native PCB and schematic SVGs must be generated from these same delivered files. Browser evidence must show a readable actual board and schematic, with sufficient framing and contrast to inspect real pads, traces, references and functional groups. A replacement illustration cannot satisfy native board quality.

Top copper and mirrored rear copper inspection use separate native SVG artifacts: `preview/pcb/sensor-control.svg` and `preview/pcb/sensor-control-back.svg`. The PCB side selector must load the exact independent bytes for each side, verify their hashes, default to top, and label the rear view as mirrored. A full back-plane fill must not obscure the top-side traces.

## Projects and templates

`GET /project-templates` returns four reviewed, supported brief templates: `sensor-control`, `slow-analog`, `dual-acquisition` and `i2c-expansion`. A template is data, never an already executed project. Creating one through the UI or `POST /project-templates/{id}/projects` must produce a durable version-one draft with an actual project ID, no run and no approvals.

Acceptance creates all four templates in isolated data, checks their distinct supported requirements, verifies idempotent retry and conflicting reuse behavior, and reloads them after restarting the API. Template creation cannot generate native files or grant execution. Unknown templates and unsupported or conflicting requirements remain visible errors or clarification states.

The dashboard must distinguish available templates from persisted projects, support project search, and open the exact selected project after reload. There must be no fabricated recent projects. The final four user-facing projects are created and generated separately from acceptance stores after the global source freeze.

## Studio and controls

The default project surface is the primary design studio. Requirements, agent planning, execution and deliverables are separate destinations. The main design viewport must receive useful screen space at desktop and mobile widths; a long form cannot reduce the design to a small decorative panel.

All custom selection controls are tested through accessible roles and keyboard input. Checks cover searchable filtering, selection with arrows and Enter, dismissal with Escape and outside interaction, focus restoration, disabled options, empty results, collision handling, and operation inside native or expanded dialogs. Tests must select actual components, nets, planning modes and historical runs rather than inspecting an isolated demonstration component.

The component inspector must identify the exact accepted part, package, pins, nets and source revision. Selecting a part or net must update the actual inspector or connectivity view. A draft functional model is explicitly labeled as such. A native view for an older brief must show its historical version and must not overlay incompatible current-part data.

## Real native graphics

Assembly inspection uses the generated `mechanical/board-assembly.glb`, served as the revision-bound `assembly` preview with `model/gltf-binary`. The file must be self-contained, match its indexed size/SHA-256/ETag, and contain actual CAD-derived board/component geometry. Tests inspect the GLB structure, mesh counts, finite dimensions and source provenance in addition to rendering the file.

The board assembly, enclosure tray, native PCB and native schematic must remain distinct views. Missing assembly data is an unavailable state. An enclosure tray is not an assembled PCB. Component visibility controls operate on actual CAD assembly nodes. Copper-layer controls are permitted only when backed by real native layer geometry or exported layer artifacts.

Browser acceptance checks top/isometric/fit camera actions, framing at narrow and wide aspects, zoom/reset behavior, native source/version labels, actual mesh visibility and digest-bound SVG pixels. Preview inspection does not unlock manufacturing export.

## End-to-end and integrity checks

Two final native acceptance cases exercise English and Persian prompts, different board/channel/filter configurations, and actual worker crash recovery. They retain the immutable brief and three-role plan, explicit generation review, exact package export review, canonical review archive, five derived delivery archives, and all member hashes.

The complete browser journey covers clarification, editing, planning, review, queued execution, cancellation/resume, reload persistence, stale-plan invalidation, unsupported requests, visible service errors and hash-verified downloads. Responsive checks use 390 px and 768 px widths alongside desktop, with no horizontal overflow. WCAG A/AA and 2.1 A/AA scans require zero findings on the exercised dashboard, dialogs, project states and actual native views. Screenshots accompany semantic assertions and receive direct visual review.

Open Base UI popup/dialog scans have one exact upstream exception for the pinned Base UI 1.9 keyboard sentinels: `[data-base-ui-focus-guard]`. Each scan records the guard count and exact exclusion. All real UI nodes remain audited, no accessibility rule is disabled globally, and closed-page scans have no exclusion. Direct Tab/Shift+Tab/Escape, disabled-option and focus-return checks remain required. Nested selector dismissal must leave the expanded studio open, and closing the studio must return focus to its trigger. This browser evidence covers the tested Chromium environment; it is not a Safari or VoiceOver certification.

`scripts/lab/smoke.py --integrity-data DATA --output NEW_DIRECTORY` tests published-output tampering over HTTP using a separate copy of actual successful native data. Native PCB changes must reject artifact delivery; SVG and GLB changes must reject preview inspection; review ZIP changes must reject the archive and all derived roles. Each case restores exact bytes in `finally`, confirms the original evidence is unchanged, and verifies successful downloads and original hashes after restoration.

## Completion record

Final results must include the source commit/description, current source-file hash comparison, installed tool versions, exact native run/project IDs, review package hashes, measured before/after board quality, API/UI/integrity report locations and reviewed screenshots. No production build or final native execution starts until the corresponding owners declare a coordinated freeze. Changes to captured engineering sources require new current-source native evidence.

Physical measurements, electrical safety qualification and engineering sign-off remain pending until real evidence exists. Licensed ADS, Altium, MATLAB/Simulink or externally supplied LTspice provenance cannot be inferred from successful open-source software checks.

## Final execution record

Final software acceptance passed on 2026-12-14. The compact, hash-bound record is [acceptance-results.json](acceptance-results.json); the preserved before measurements are [baseline-board-metrics.json](baseline-board-metrics.json).

- Both actual English/Persian native cases passed, including deliberate worker death and recovery. Every one of the 176 captured source files in each accepted archive matches the final engineering working tree.
- Independent native readback measured single-channel routing at 646.931 mm / 22 vias, compared with 791.569 mm / 25 vias before. Dual-channel routing measured 853.180 mm / 20 vias, compared with 973.704 mm / 26 vias. All declared placement, exact-pad locality and via-free decoupling route limits passed.
- Native schematics now contain nine functional sections on A3 and explicit 0.1524 mm wire strokes: 73 visible wires for the single case and 80 for the dual case. The previous A2 source had no functional headings and zero-width wire strokes.
- Actual GLB checks verified 25/28 pinned generic package models, matching native PCB/STEP hashes, finite binary geometry and four genuinely open board holes per case. Generic package geometry remains distinct from manufacturer-qualified models.
- Five isolated tamper cases produced ten HTTP 409 rejections, including every derived delivery role when the review archive changed. Exact restoration recovered the original hashes and successful downloads; original native evidence stayed unchanged.
- Canonical browser report `623bd06c-20ec-486e-a5ca-e7d1c6dab590` passed the complete fresh/template/draft/revision and actual native journeys. Its 26 accessibility scopes have zero application findings: 14 narrowly exclude the documented upstream sentinels and 12 closed scopes have no exclusion.
- Five actual SVG framing/contrast cases passed: desktop front, schematic and mirrored rear, plus 390 px and 768 px front views. Actual pointer Fit/side controls, GLB camera/component toggles, expanded-dialog different-part selection, nested Escape and focus return passed.

Fifteen final screenshots and complete native, integrity and browser report locations are indexed in the compact record. The standard live application was left running; acceptance processes and their isolated stores do not replace the separately generated user projects.
