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

## Compact board and schematic correction

The follow-up baseline is commit `e03b5691a09d24a619a6aaa1c97af5b3b15668b6`; the correction branch is `schematic-compact-preview`. The preceding execution record remains evidence for that baseline, not a pass for the follow-up. [compact-baseline.json](compact-baseline.json) preserves the actual accepted native files, per-part electrical identities, native pad/net identities and placement measurements. The 80 × 55 mm single-input board uses 4,400 mm², and the 90 × 65 mm dual-input board uses 5,850 mm². Nonmounting courtyard boxes occupy 10.26% and 8.48% respectively; these percentages include native courtyard line strokes and are descriptive, not manufacturing utilization targets.

The live baseline's schematic at 381% zoom visibly enlarges a blurred raster: the image remains 1,006 × 544 CSS pixels while an ancestor applies `scale(3.81)` and `will-change: transform`. Its exact native SVG is preserved independently of this renderer diagnosis. A whole-sheet A3 overview also makes text too small for normal inspection. Native source composition and browser rasterization therefore require separate checks.

The following gates are declared before new native execution:

- Generate real compact single-input and dual-input boards at the reviewed 60 × 40 mm target, retaining the supported larger legacy dimensions. Measure outline area and actual courtyard, connector and routed geometry with KiCad. A smaller display model cannot substitute for a smaller native PCB, STEP or GLB.
- Preserve exact part values, MPNs, package/symbol/footprint identities, pin names, net assignments and no-connect flags for the equivalent single/dual briefs. Compare these with the saved electrical fingerprint and independently read native pad/net fingerprint. Report any intentional electrical change explicitly; geometry changes alone must not alter connectivity or firmware pin roles.
- Retain all previously declared exact-pad, via-free power route, courtyard, mounting access, board-edge, header, reference and DRC/ERC limits under `stm32-layout-v3`. Independently verify every native footprint origin and angle against the accepted design model, accounting for the native Y-down coordinate convention. Verify every actual GLB component translation, rotation metadata, MPN and footprint against that same model and the native PCB/STEP hashes. Distinguish native courtyard bounding boxes including line stroke from geometric line-center boundaries; the latter must independently retain at least 0.25 mm separation. Record both area measurements and compare producer density with the same centerline geometry.
- Produce the reviewed A4 schematic with actual native 1.27 mm property/label/note fonts and explicit wire strokes of at least 0.1524 mm on its declared grid. Verify the delivered native symbols and connectivity, rather than accepting a replacement drawing.
- Recover each global-label hexagon from the actual native SVG and intersect its polygon interior with independently parsed native wire segments. No wire may pass through a label body. This check must detect the five through-label wires in candidate 03 and pass their corrected endpoint/perpendicular placement in candidate 05; source snapshots and visual crops preserve both observations.
- Bind `preview/schematic/layout.json` to the exact native schematic SHA-256, SVG SHA-256 and design revision. The index must be bounded, contain safe unique region IDs, finite positive rectangles within the source SVG view box, and references that actually exist in the delivered native schematic. The reviewed composition has twelve regions: nine functional groups, two MCU detail windows and the mechanical group. The API must preserve current project/run/version identity and reject altered advertised metadata or source bytes. Old runs without an index must retain truthful whole-sheet inspection; `--legacy-data DATA` verifies that behavior against an isolated copy of actual historical artifacts.
- At high zoom, the native image must render at its enlarged pixel dimensions without image/ancestor CSS scaling or `will-change: transform`. Source-defined region navigation must fit the actual indexed rectangle with readable labels and sufficient margin. Preserve exact verified SVG bytes while testing overview, default area, other areas, zoom, cursor-anchored wheel interaction, drag/pan, Fit, keyboard and expanded-dialog controls.
- Capture and directly inspect actual new schematic detail and compact board views at desktop, 768 px and 390 px. Record rendered dimensions, source-to-pixel mapping, native text size at the inspected scale, image hashes, camera/component counts, focus behavior and accessibility findings. A passing screenshot comparison alone is insufficient evidence of electrical or manufacturing correctness.
- Repeat real worker death/recovery, persistence, exact export review and five derived deliveries with newly generated outputs after the captured-source freeze. Extend the isolated HTTP tamper probe to the region index and its schematic/SVG bindings, restore exact bytes in `finally`, and verify the original historical evidence remains unchanged.

Final native, browser, integrity and historical compatibility acceptance passed after the coordinated final source freeze. Physical testing and engineering approval remain pending; this correction does not change that qualification.

## Compact correction final execution record

The final source-05 correction passed on 2026-12-14. [compact-acceptance-results.json](compact-acceptance-results.json) indexes the exact native runs, source hashes, archive identities, reports and 31 screenshots. The canonical browser report is `3a247a4b-687f-4d45-a554-de4df0dc3db7`; the editable local production build is `-PzXhcme3nxdA12hUiFdy`.

- Both actual 60 × 40 mm boards passed native ERC/DRC, simulation, reproducible firmware, CAD/mechanical checks and five exact-hash reviewed deliveries. Deliberate worker death recovered successfully. All 176 captured source files in each accepted archive match the final executable working tree.
- The single-input board area fell from 4,400 to 2,400 mm² (45.45%); the dual-input board fell from 5,850 to 2,400 mm² (58.97%). Actual final routing measures 515.300 mm / 19 vias and 578.241 mm / 22 vias respectively. The previous boards measured 646.931 mm / 22 vias and 853.180 mm / 20 vias. Via count is reported independently of the validated placement and power-route limits.
- Native footprint origins/angles and every actual GLB component position match the accepted models. Exact electrical and native pad/net fingerprints are unchanged; independently re-exported schematics verify 74/82 connected pins. Both boards retain at least 0.25 mm courtyard centerline separation and all declared via-free decoupling route limits.
- The A4 schematics use native 1.27 mm properties/labels/notes and 0.1524 mm wires, with twelve source-hash-bound inspection regions. Actual plotted label geometry verifies 57/63 polygons against 75/83 native wires with zero through-label crossings. The same independent check detects all five former crossings in candidate 03.
- Complete fresh-project and actual-native browser journeys pass, including real pixel-size SVG zoom, all twelve source areas, cursor wheel anchor, drag/Shift-wheel/keyboard pan, Fit, responsive 390/768 px inspection, nested controls and stable explicit tab selection while a real preview response is delayed. Default power and MCU details are visibly crisp; verified SVG bytes remain unchanged.
- All 34 accessibility scopes have zero application findings: nineteen use only the documented exact upstream focus-guard exclusion and fifteen are strict. Five SVG framing/contrast cases and eighteen schematic navigation records pass. The browser record names the tested Chromium environment and its limits.
- Eight isolated byte-tamper cases produce twenty HTTP 409 rejections, including schematic source, SVG and region-index drift. Exact restoration recovers the original downloads. Both actual historical runs remain inspectable with all five original preview hashes and all 711 original artifacts unchanged.

Acceptance processes used isolated data and were cleaned up. Historical runs and separately generated user projects remain intact. Protected Pages publication and its release metadata are recorded by the integration owner.
