# Studio consistency acceptance plan

Status: UI and source-study acceptance complete across local, encrypted-local and published HTTPS builds. Branch: `studio-consistency`.

## Intended outcome

Native engineering projects and source-backed reference projects use the same five workflow pages: Design, Requirements, Agent plan, Execution and Deliverables. Their page frame, content gutters and available width remain consistent at narrow and wide sizes. The desktop sidebar stays fully inside the viewport, including a 600px-high window. Real native circuit views remain visible above the component inventory.

The NEO reference gains a deeper, reproducible numerical study and five useful downloadable study packages. Its source-derived calculations and analysis remain distinct from missing native CAD, internal component quantities, firmware, licensed-tool execution and physical engineering evidence.

This acceptance scope does not complete the subsequent request for an actual new power-electronics design. The user has selected a new independent design; that work is in progress under its own native implementation and engineering evidence gates. Source-study packages cannot substitute for those outputs.

## Baseline observation

A read-only check of the previous actual production build reproduced the reported circuit disappearance. At 1440 × 1040, `.dv-root` was 2px high and `.dv-canvas` was 0px high while the component inventory was 1077px high. Native data still loaded. Evidence and screenshots are in `work/studio-consistency-baseline/`.

## Layout and navigation gates

The focused runner will measure actual production DOM rectangles at widths 390, 768, 1440, 1920 and 2560. It will visit all five workflow pages on both an existing native project and the imported NEO reference. The common `ProjectFrame` exposes `project-frame`, `project-workflow` and `project-content` hooks. Content left/right edges must match the available frame padding and common navigation; no unexplained desktop maximum-width cap or horizontal page overflow is accepted.

The native design viewport and actual drawing area must have useful positive dimensions. The canvas must be at least 240px high and precede the inventory without overlap. The current real GLB/SVG bytes and source revision must still match the actual API descriptors. Board 3D, PCB top/rear, schematic, functional model and enclosure tray must remain accessible. Schematic area selection, wheel/keyboard zoom, pan, Fit and nested selector focus remain functional.

The desktop sidebar's top, bottom and actual controls must remain inside the viewport both before and after scrolling a long page, including 1440 × 600. Mobile navigation may adapt, but controls cannot become inaccessible or extend the page horizontally. Full-width behavior is evaluated against measured available space rather than a hard-coded sidebar width.

## Source study and output gates

The reference's exact imported document ID and source hashes remain bound to the independently reviewed analysis. All source-study views must say when native schematic, PCB or 3D geometry is unavailable. Functional blocks and source enclosure dimensions cannot become invented package geometry, manufacturer-qualified CAD, internal BOM counts or successful native runs.

The numerical study must disclose its equations, units, assumptions and source discrepancy. Independent calculations will recompute its output current, power/voltage/current envelopes and other published study values from the source ratings. Missing topology, component ratings, temperature behavior and source ambiguities must remain explicit. Re-running a numerical study cannot imply a licensed simulation or physical test.

Five actual reference study ZIPs require a named review bound to the exact project version, source PDF/text hashes and package content. Before review, downloads remain disabled. After review, the actual browser downloads must pass SHA-256, ZIP CRC, safe-path and exact member-inventory/hash checks. Every package must identify its source and analysis scope, and must not contain fabricated native design/BOM/firmware evidence. A changed source/version invalidates the earlier review. Negative source/version cases will use an isolated browser response fixture; actual local project data will not be changed.

## Evidence and limits

`scripts/lab/test-studio-consistency.mjs` runs against the integration owner's already-running final production build, encrypted localhost preview and published HTTPS release. It owns only its browser context and isolated output directory. It does not build Next.js, generate native jobs, alter actual projects, approve canonical manufacturing exports, commit or deploy. Credentials remain in the private login file and are excluded from evidence.

Final English status/report and a compact JSON record will identify actual source/release hashes, origins, measured frame/canvas/sidebar bounds, scientific recomputations, ZIP/member checks, accessibility findings and screenshots. Earlier failed iterations stay separate. Physical testing, native vendor tools and engineering approval retain their actual pending/unavailable states.
