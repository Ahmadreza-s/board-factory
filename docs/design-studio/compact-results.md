# Compact design correction — implementation and validation

Branch: `schematic-compact-preview`. Baseline: `e03b569`. [Plan](compact-plan.md) and [phase status](compact-status.md).

The correction replaces the oversized reference layout and blurred schematic preview with a compact native board, an actual A4 schematic and a source-bound vector inspection viewer. The four saved projects have been regenerated using new source-reviewed runs. Previous briefs, runs and artifacts remain intact. Protected publication is tracked separately in the final release record.

The user's final visual correction is implemented: board, enclosure and system-model canvases use a light-neutral background consistent with the application shell, with white functional cards, readable dark text, a light grid and blue selection. Physical PCB/package materials and native geometry are unchanged. Three actual light-theme renderer accessibility scopes passed with zero findings.

## Schematic quality

The actual KiCad file is a flat A4 drawing with nine functional sections, twelve inspection regions and a reserved native title block. Instance fields, notes and labels use 1.27 mm text; wires use 0.1524 mm strokes on the 1.27 mm electrical grid. Controlled library symbol geometry, component values and electrical connectivity are unchanged.

The viewer changes actual image rendering dimensions for zoom, preserving vector sharpness. It includes source-defined power and MCU pin-bank detail views, complete-sheet inspection, cursor-centered wheel zoom, pan, keyboard actions and Fit. Every region index binds the native schematic, exact SVG bytes, native view box, original revision and actual component references. Earlier runs without an index remain viewable.

Independent source review checked all twelve areas. The final native geometry gate intersects actual schematic wire segments with the actual six-sided label polygons plotted by KiCad. It reproduced five through-label wires in the previous candidate and verifies **zero intersections** in the delivered candidate: 57 polygons/75 wires for the single-input case and 63/83 for dual input. Labels sit at wire ends or perpendicular branches, with clear connector bodies, values and sheet boundaries.

## Real compact board

The reference is now **60 × 40 mm**, reduced from 80 × 55 mm: **45.45% less board area**. The other three saved projects are 65 × 45 mm. The full supported range is 60–100 × 40–75 mm, with the earlier large-layout requests retained.

Actual native placement, routing and CAD assembly were regenerated together. Independent KiCad and GLB readers verify each component position/rotation, controlled MPN/footprint/pad-net identity, open mounting holes and source hashes. Courtyard centerline separation remains at least 0.25 mm; mounting access, edge headers, pad-local supply routes and other numerical rules remain enforced. Standard short printed connector roles and rectangular pin-one markers improve dense-layout readability.

The **actual saved reference** measures **514.040 mm routing / 19 vias**, compared with its earlier **673.868 mm / 19 vias**. It uses 25 detailed generic package models and four open mounting holes. The other actual saved boards measure 575.077 mm/21 vias, 645.181 mm/21 vias and 575.687 mm/19 vias. These values belong to those exact saved files; separately executed acceptance routes have their own hashes and measurements.

## Qualification

- 45 TypeScript tests, 233 engineering-service tests, 91 Lab API tests, 50 engineering-tool tests and three protected-publishing unit tests passed. Four optional provider-SDK tests were skipped.
- Actual compact single/dual, 65 × 45 dual and legacy 80 × 55/100 × 75 native proofs passed ERC/DRC/errors/warnings/parity/connectivity and layout policy checks.
- Final immutable native acceptance exercised two compact cases, actual worker SIGKILL/recovery, all five exact-approved role deliveries and **176 current captured files per run**.
- Independent review of all four actual saved projects verified their current source snapshots, electrical identity, native layout, GLB, twelve source-bound regions and all five HTTP inspection assets. Export approvals remain pending.
- The complete final local browser journey passed on the production build, including delayed preview loading, explicit active-tab intent, exact SVG/GLB bytes, all twelve source areas, native zoom/pan/focus, desktop/tablet/mobile and historical inspection. There were **34 accessibility scopes with zero application findings**; the exact upstream focus-guard exception is recorded separately.
- Eight real HTTP tamper cases produced twenty expected rejection responses; exact byte restoration restored verified inspection/delivery. Both older native examples retained **711 byte-identical artifacts**.

See [independent acceptance](acceptance.md) and [compact acceptance evidence](compact-acceptance-results.json). Project exports retain their separate review gate; nominal CAD and software acceptance do not grant physical engineering approval.

## Protected preview

The Pages variant is an explicitly read-only snapshot of the four real projects and their actual run history. Native generation, editing, planning changes, approvals, live sourcing and native ZIP downloads are disabled. The local full stack remains editable and runs the installed open-source tools.

The publishing pipeline encrypts the application, API snapshot and native inspection assets with the existing shared-login mechanism. Credentials and plaintext staging files remain outside both repositories. The replacement [protected preview](https://ahmadreza-s.github.io/board-factory-preview/) is published from preview commit `56dffa5`, built from source commit `e4ce831`, and uses the existing login. Its observed Pages build succeeded. The complete live protected-session suite passed; authenticated browser inspection verified all **158 API/native aliases byte-for-byte**, the four current saved projects, all five light-theme views, twelve schematic regions, real SVG zoom and mobile rendering, with no page errors. See the [release report](compact-publication.md), [phase status](compact-status.md) and [publishing guide](../engineering/protected-pages.md).

Physical bring-up, analog accuracy/timing, purchased-part geometry, EMC/ESD, mating parts, enclosure/fastener fit and manufacturing sign-off remain pending. Generic standard-package STEP models are distinct from manufacturer-qualified parts.
