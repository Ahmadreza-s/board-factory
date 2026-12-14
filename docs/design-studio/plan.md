# Design Studio rebuild — implementation plan

Requested 2026-12-14. Baseline: `2f5bf4acc1de26b53089bab031f24d2abec2a462`. Branch: `design-studio-overhaul`.

The user requested a deep UI/UX rebuild, reconstruction of the disorderly reference board, several useful projects, improved dropdowns and independent multi-agent review. This plan governs that work. Existing verified persistence, source identity and approval boundaries remain required behavior, while the presentation and native layout are replaced.

## Product outcome

The app opens as an engineering project library. A saved project opens in a spacious design workspace where the board is the main object, supported by a usable inspector. Requirements, agent review, execution and release have distinct purposeful surfaces. The interface uses light neutral application chrome around the dark technical canvas, consistent typography, restrained accent color and clear actions. Technical evidence remains available without overwhelming routine design tasks.

All project, planning, run, component, net and library selections use shared accessible Select/Combobox primitives. Large lists are searchable and grouped with useful secondary descriptions, reliable keyboard operation, bounded popups and readable selected values. No native platform dropdown is left as a visually unrelated control.

The reference PCB is regenerated from a new functional placement and schematic layout. Power regulation, MCU decoupling, reset/boot, analog filtering, digital expansion and logic output each have deliberate locations. The native preview must show top-side pads/components without an opaque backside flood obscuring them. Clean visual presentation must follow real KiCad files and measurable geometric checks.

The board assembly viewer shows the actual CAD-derived PCB and checksum-pinned detailed standard-package STEP models, with explicitly labeled courtyard-envelope fallback, in addition to the separate enclosure. Generic package models and conservative fit envelopes are not manufacturer-qualified geometry or proof of physical fit. Four reviewed project templates produce real supported briefs and distinct native projects; gallery cards never pretend that an unexecuted template is a completed board.

## Required behavior

- **D01 Design hierarchy:** full-width primary studio, readable canvas/inspector, useful project library and clear requirements/review/execution/release navigation.
- **D02 Shared controls:** accessible Base UI selectors throughout; search, disabled options, empty results, long labels, keyboard selection/Escape/focus return and small-screen popup bounds are verified.
- **D03 Real projects:** four reviewed STM32-family templates with different actual supported technical specifications, visible limits and persistent project creation. No invented onboard sensors or unsupported power drivers.
- **D04 Board reconstruction:** new functional schematic and actual native placement/routing. Preserve exact electrical connectivity, controlled components, routing rules and supported dimensions/pin swaps.
- **D05 Layout quality:** actual pad-local decoupling, component/courtyard/mount clearance, functional locality, readable silkscreen and routing metrics supplement native ERC/DRC/parity checks. Numerical limits and remaining model assumptions are recorded.
- **D06 Useful previews:** readable native schematic and PCB SVG, source-bound model, actual native assembly GLB and separate enclosure view. View manipulations do not modify native CAD.
- **D07 Integrity:** immutable briefs and plans, exact source/version generation consent, fenced durable execution, separate package-digest export approval, tamper rejection and historical source identity remain enforced.
- **D08 Usability:** meaningful empty/loading/error states, desktop/tablet/mobile layouts, keyboard navigation, reduced motion and zero serious accessibility regressions. Browser checks include real native files and actual custom controls.
- **D09 Honest scope:** open-source low-voltage STM32 profile remains the executable family. Physical qualification and licensed-native validation remain separate. Better appearance cannot promote assumed geometry or unmeasured hardware into a pass.

## Implementation stages

1. **Diagnosis and contracts:** record concrete old UI/layout defects, freeze new design/control/template/assembly interfaces and distribute independent ownership.
2. **Application and controls:** rebuild shell, project library, design navigation and shared selector system; preserve the full reviewed workflow.
3. **Native board and assembly:** rebuild actual schematic/PCB placement/routing, add measurable quality evidence and export native CAD-derived assembly GLB.
4. **Reviewed project library:** expose validated templates, instantiate four real persistent projects and generate their new native outputs after captured-source freeze.
5. **Independent acceptance:** run unit/contract/tool checks, actual native jobs, published-byte integrity tests and complete responsive/accessibility/browser journeys. Visually inspect the final PCB/assembly and control popups.
6. **Handoff:** update English plan/status/results, preserve prior project/run history, run the finished environment and consolidate the source on the task branch. Reference exports remain subject to review in the product.

A stage is complete only when implemented behavior has recorded evidence. In particular, a screenshot or DRC0 by itself does not complete the board-quality stage.

## Ownership

The primary agent owns the active plan, dependencies, runtime integration, final evidence and user-facing projects. The UI agent owns shell/workflow layout. The graphics agent owns viewport/inspector/GLB rendering. A controls agent owns shared Base UI primitives and library-filter migration. The native board agent owns actual schematic/PCB generation and layout metrics. A mechanical agent owns CAD-derived assembly export and native geometry validation. The API agent additionally reviews source package hashes, exact stock-footprint frames and native model transforms independently. The API agent owns reviewed templates, assembly inspection contracts and backend tests. A separate acceptance agent owns repeatable end-to-end/browser checks; final independent review does not rely on the author's own screenshots alone.

All work is integrated in one checkout with non-overlapping ownership. Captured native sources are frozen before final acceptance and freshly generated user projects. Historical archives retain their original source identity.
