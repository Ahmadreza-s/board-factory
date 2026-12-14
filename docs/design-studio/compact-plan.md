# Compact board, readable schematic and protected preview

Requested 2026-12-14. Baseline: `e03b5691a09d24a619a6aaa1c97af5b3b15668b6`. Working branch: `schematic-compact-preview`.

The user identified two remaining quality problems: the schematic preview is difficult to read, and the real board assembly is unnecessarily spread out. They also requested a separate branch, a committed/pushed result and replacement of the existing protected GitHub Pages preview using their existing credentials. This follow-up preserves the previous delivery evidence and original project history.

## Required result

The schematic is a real A4 KiCad drawing with deliberate functional composition, visible wires, legible annotations and room for the native title block. The viewer renders the exact source SVG at the requested pixel dimensions. Source-defined power, MCU pin-bank and peripheral detail views make inspection practical, alongside the complete sheet. Wheel zoom, pan, Fit, keyboard navigation and expanded/mobile views remain usable. Each navigation index binds the exact schematic, SVG, design revision and actual native symbol references.

The user's final theme correction requires light-neutral board, enclosure and system-model surfaces consistent with the application shell. Grid, text, selection and functional cards follow that palette; physical PCB and package materials retain their actual appearance.

The default board becomes a genuinely compact **60 × 40 mm** design. The other reviewed starting points use **65 × 45 mm**. Placement, routing, assembly geometry and enclosure interfaces are regenerated together. Existing 80–100 × 55–75 mm projects remain supported and their historical outputs are retained. The model and viewer preserve physical units and measured native footprint positions.

The Pages deployment is an explicitly read-only, interactive preview of actual generated projects. It shows the real schematic, routed PCB, assembly, enclosure and source-bound review information. Native tool execution remains in the local full stack. The published application and snapshot are encrypted using the existing shared-login approach; credentials and unencrypted build/snapshot files remain outside both repositories.

## Engineering and display criteria

- Preserve the exact controlled MCU, electrical parts, footprints, pad nets and firmware contract for comparable variants.
- Preserve native ERC/DRC/parity/connectivity requirements, pad-local supply routing, at least 0.25 mm courtyard separation, board-edge clearance and mounting/header access. These numerical layout limits are the project's engineering policy, not a declaration of IPC certification.
- Verify physical placement independently through KiCad and the binary CAD-derived GLB. Preserve open mounting holes, generic package provenance, native CAD reopen, CAM and nominal interference checks.
- Use a single flat A4 native schematic, 1.27 mm instance/label/note fonts, 0.1524 mm wires and the 1.27 mm electrical grid. Cached controlled symbol geometry remains unchanged.
- Verify every indexed source region, including internal labels, connector pins, capacitor/resistor values and the drawing-sheet boundary. Provide twelve bounded regions, including two readable MCU pin-bank views, with power as the initial detail.
- Render high zoom through actual image dimensions with no raster-magnifying transform on the native image or its ancestors. Keep cursor-centered wheel zoom, drag/keyboard pan and unobstructed pointer controls at desktop/tablet/mobile widths.
- Preserve immutable version/source consent, optimistic concurrency, artifact hashes, historical identity and separate production-export approval.

The layout decisions follow the selected device's [ST datasheet](https://www.st.com/resource/en/datasheet/stm32f030k6.pdf), related [ST hardware guidance](https://www.st.com/resource/en/application_note/an4080-getting-started-with-stm32f0x1x2x8-hardware-development-stmicroelectronics.pdf) and the actual installed [KiCad 10 schematic](https://docs.kicad.org/10.0/en/eeschema/eeschema.html) and [CLI](https://docs.kicad.org/10.0/en/cli/cli.html) behavior. Related family guidance does not substitute for the F030K6 pinout or physical testing.

## Phases and acceptance

1. **Diagnosis and contract:** preserve the previous native/SVG/GLB baseline, identify raster enlargement and oversized board defaults, and define compact geometry and source-bound region contracts.
2. **Native reconstruction and viewer:** implement compact placement/routing, A4 composition, twelve native inspection regions, crisp zoom and compatibility with earlier dimensions/runs. Independently inspect every schematic area before source freeze.
3. **Integrated qualification:** execute fresh compact native jobs after the captured-source freeze; prove worker recovery, model/native/GLB identity, unchanged electrical fingerprints, integrity rejection/restoration and complete local browser workflows. Regenerate the four actual saved projects in source-reviewed runs, preserving prior brief versions and artifacts.
4. **Protected preview qualification:** capture only reviewed, allowlisted read-only API/sample assets; build the Pages variant in an isolated checkout; encrypt the complete application and sample payload; test login, wrong credentials, per-tab state, logout/history, worker recovery, path boundaries, preview hashes and blocked mutations/downloads.
5. **Publication and handoff:** commit and push the dedicated source branch, publish a separate preview-repository branch to the existing Pages URL, verify the exact release online with the supplied login, retain the running local environment and update English status/results/evidence.

The source build and Pages build use separate output directories/checkouts. The local full stack remains editable; the published snapshot is labeled read-only. No plaintext application/native payload or credential file belongs in the deployment repository. Publication requires observed HTTPS login and actual native inspection against the uploaded release.

## Qualification boundaries

Physical bring-up, ADC accuracy/timing, EMC/ESD, purchased-part geometry, mating components, enclosure/fastener fit and manufacturing sign-off retain their separate pending evidence. Generic KiCad package models and nominal interference checks do not qualify physical parts. Shared-credential encrypted static publishing is distinct from a server with per-user accounts; native API/worker services are not hosted by GitHub Pages.
