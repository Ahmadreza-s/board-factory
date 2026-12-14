# Design Studio rebuild — implementation and validation report

Date: 2026-12-14. Baseline: `2f5bf4acc1de26b53089bab031f24d2abec2a462`. Branch: `design-studio-overhaul`.

The user requested a deeper interface/workflow rewrite, a rebuilt reference board, several useful projects, better dropdowns and independent quality review. This report concerns that rebuild, separately from the earlier standalone-product baseline. All six stages of this rebuild are complete, including integrated browser, native and independent review. The [stage status](status.md) and [machine-readable validation](validation.json) record the delivered scope and evidence.

## Product and workflow

The application has a new light-neutral project shell around a large dark technical workspace. Design opens as the primary project view. Requirements, agent review, execution and release use separate purposeful surfaces. At 1440 × 1040, the populated Design screen fits the viewport without document scrolling; the inspector and evidence regions have their own useful scrolling/disclosure behavior. The architecture model uses six compact functional groups with actual part drilldown instead of the old scattered markers or a long, uneven catalog grid.

Project, run, planning, component, net and library selectors use one shared Base UI implementation. Search includes real part detail/MPN information, choices can be grouped, and selected values, disabled/loading/error states and popup bounds are styled consistently. Native-dialog portals and the expanded design viewport are supported. At tablet widths, the inspector discloses below the canvas and toolbar controls wrap, preserving usable board space and unobstructed Fit/zoom hit targets.

Viewport tabs and the expanded workspace also use Base UI primitives. Nested dropdown Escape closes the child and returns focus to its trigger; parent Escape and Collapse return to Expand. Base UI child popups use body portals and its nested focus tree; native HTML dialogs retain an internal portal because their outside content becomes inert. Primitive default focus restoration also respects movement to a neighboring field, without a custom focus trap or timed workaround. Specialized CAD orbit, pan and zoom behavior remains separate from generic dialog/tab behavior.

Raw local editor data are preserved by project and base revision, including incomplete numerical text. Same-version drafts restore explicitly; older-version drafts require review before recovery and never overwrite a newer server revision silently. Save retains optimistic concurrency. A canonical-equivalent raw edit normalizes on explicit Save without a server PATCH or unnecessary revision, and does not trap the user behind a disabled Save button.

## Rebuilt native board

The electrical connectivity, controlled component choices and firmware contract remain the supported STM32 family. The physical layout and schematic are rebuilt around power, MCU, analog, communications, reset/boot, debug and logic-output functions. Short front-copper supply paths and local ground-plane access are measured from the actual routed KiCad board. Both VDDA capacitors are local to pin 5.

The schematic is a wired A3 design with nine functional sections. The old explicit zero-width wire strokes are replaced with visible 0.1524 mm strokes. References, connector functions and individual pin roles are printed. The top SVG shows actual top copper and silkscreen without the obscuring backside flood; a separate mirrored rear SVG exposes the real second layer. The printed revision is bounded while full identity remains in metadata.

Independent visual review caught width-driven SVG clipping and dark silkscreen against a dark inspection surface. The final viewer contains the complete native image within both canvas axes and uses a light inspection page for the exact SVG bytes. Fit, portrait/landscape framing and legibility are checked alongside hash identity; native files are not repainted or rewritten in the browser.

The comparable reference originally had 791.569 mm total trace and 25 vias. The **actual project now saved in the running application** has **673.868 mm and 19 vias**: approximately 14.9% less trace and 24% fewer vias. C6's exact VDDA-pad distance improved from 11.032 mm to 2.870 mm. Native producer and independent reader both enforce pad-locality, short via-free supply paths, courtyards, mounting/header access, silkscreen and routing policies in addition to ERC/DRC/parity.

Prototype and acceptance routes have their own measured lengths/counts because routing products can differ between executions. The [native-layout report](../rewrite/native-layout-report.md) retains the qualified prototype measurements; the saved application project's values above are deliberately reported separately. Every archive is bound to its own actual source/geometry/hash, rather than claiming one universal routing result.

## Actual board assembly

The new Board 3D view uses the native PCB solid plus nine checksum-pinned standard-package STEP models from the official KiCad 10.0.8 distribution. Each real component has a selectable reference node and generic body/contact materials. All four prepared projects use detailed package geometry with **zero envelope fallbacks**; their four mounting holes remain open in the exported mesh.

Independent review checked source bytes, license notices, native valid solids, millimetre units and 45 stock-footprint rotation/alignment cases. It caught fused-solid header/contact assumptions before freeze; those defects were corrected and actual GLB/CAD checks passed. The viewer verifies SHA, source PCB/STEP, revision, self-contained buffers, geometry bounds and camera fitting. Generic package models remain distinct from manufacturer-qualified geometry, and conservative fit envelopes remain in the engineering checks.

## Four prepared projects

The reviewed template library creates editable briefs without automatic execution. The actual local application separately contains four successful native projects, generated through exact reviewed API plans:

- **Sensor & Control:** 80 × 55 mm, one 0–3 V input, nominal 160 Hz filter, 10 Hz reporting and 9600 baud. This upgrades the original project to brief version 2 while preserving its version 1 run/history.
- **Low-bandwidth Monitor:** 85 × 60 mm, one 0–1.8 V input, nominal 160 Hz filter, 10 Hz reporting and a 5 mA external sensor budget.
- **Dual Acquisition:** 90 × 65 mm, two 0–3 V inputs, nominal 1600 Hz filters, 37 Hz reporting and 115200 baud.
- **I2C Expansion Interface:** 100 × 75 mm, a 100 kHz external-module interface, one analog input, nominal 3400 Hz filter and 50 Hz reporting.

These remain external-sensor interfaces in the reviewed low-voltage STM32 family. No onboard sensor IC, sensor-specific driver, actuator power stage or absolute accuracy is invented. All five inspection assets are available for every prepared project. Native manufacturing/role export approval is pending user review in the running application.

## Verification

- **216** native engine service tests passed; **4** optional provider-SDK tests skipped.
- **54** Lab API tests passed, including reviewed templates, strict creation/version/idempotency behavior and front/rear/GLB inspection boundaries.
- **50** native-tool/support tests passed.
- **36** TypeScript tests passed, including draft safety, source identity, functional grouping, numerical geometry and preview integrity.
- Production build, TypeScript, ESLint, formatting, Ruff, controlled-library hashes and generated contracts passed. The unit/service suites total **356 passed**, with four optional provider-SDK skips.
- The final combined browser journey passed against the final production build: reviewed project creation, clarification, planning, exact generation review, cancellation/resume, history/reload persistence, draft recovery, native inspection and hash-verified role downloads.
- All **26** final browser accessibility scopes had zero actual UI findings: 12 strict scans and 14 open-popup/dialog scans excluding only the exact documented vendor focus guards. Five real native SVG geometry/contrast cases passed, including pointer Fit at tablet/mobile widths.
- Two current-source native acceptance projects passed actual tool execution, worker SIGKILL/recovery, API restart persistence, independent board/layout/schematic readback, binary/CAD/STEP package geometry, five inspection hashes and five exact-approved role ZIPs.
- Actual HTTP tampering of the native PCB, front SVG, rear SVG, GLB and ZIP was rejected; the ZIP blocked all five derived role endpoints. Exact byte restoration restored verified downloads, and original evidence remained unchanged.
- Both acceptance archives match **176 currently captured source files**, with zero mismatches.
- Shared control browser tests passed keyboard selection/search, Home/End, Tab/ShiftTab, Escape, focus return, disabled/empty/clear states, native and Base UI dialogs, neighboring focus preservation and 390/768 popup bounds. Ten repeated project-switch cycles exercised changing option objects.
- Read-only actual-viewport acceptance passed native-file loading, tab arrows/Home/End, nested search and PCB-side selection, child/parent Escape, Collapse and focus restoration. Changed component selection was exercised with both pointer and Enter in the real 3D view.
- Nine native responsive cases exercised actual pointer Fit and top/rear/schematic inspection at 1440, 768 and 390 px. All artwork stayed contained, controls remained unobstructed and document width matched the viewport.
- Parent visual review inspected ten final production screenshots against the four saved projects, including actual assembly, top/rear PCB, schematic, system model, component search, expanded inspection and mobile. Changed-reference keyboard focus remained stable for 30 subsequent animation frames in the actual running stack. No project writes, browser errors or horizontal overflow occurred; the 1440 × 1040 Design page height remained exactly 1040.
- A final comparison of all three native acceptance snapshots and four saved-project snapshots checked 176 captured files per run, with zero current-source mismatches.

Accessibility scans retain all application controls/content. Only Base UI's documented internal focus guards are excluded on open-popup scans, with exact counts recorded; closed scans have no exclusions. Direct focus behavior is tested independently. This does not claim unperformed Safari/VoiceOver acceptance. See [sources and review boundaries](sources.md).

## Remaining external qualification

Physical bring-up, electrical accuracy/timing, EMC/ESD, power transients, mating-plug/material/fastener fit and production engineering sign-off require their actual evidence. Generic STEP models and nominal native fit do not qualify purchased parts. Licensed-native Altium/MATLAB/ADS, live provider accounts and a specified remote native host remain separate. All outputs retain `engineering_approved:false` and pending physical tests. The four prepared user projects retain pending export review; isolated acceptance export approvals do not authorize their production use.

The local full stack runs at `http://127.0.0.1:4173/`. The project store was backed up before the original reference was revised; historical native outputs were preserved. The handoff contains the active English plan/status, native quality report, compact machine-readable evidence and inspected UI/native screenshots.
