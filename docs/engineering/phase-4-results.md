# Phase 4 mechanics and prototype package results

Recorded on 2026-12-09, Asia/Tehran. Consolidation branch: `stm32-functional-firmware`.

## Outcome and boundaries

Phase 4 implements revision-bound enclosure generation and a coherent prototype assembly package for the reviewed top-side STM32 pilot. The accepted board outline, mounting pattern, populated parts and controlled footprint courtyards drive the enclosure contract. The workflow adds a separate mechanics stage after firmware. The original fixed-reference mechanics remain independent.

The software checks establish modeled geometry and consistent exported data. They do not establish physical fit, calibrated component heights, mating-connector compatibility, fastener strength, thermal behavior, manufacturing yield or engineering approval. Actual component Z dimensions, mating plugs, cable bends, printer shrinkage and material choices remain explicit review items. Phase 5 retains the pending human review and immutable package checks; it does not invent an approval signature.

## Native mechanical implementation

The adapter exports the actual accepted KiCad PCB to STEP, then uses headless FreeCAD 26.3.0 with native Part primitives and boolean operations. It writes:

- `mechanical/source-contract.json`: exact design revision, source PCB SHA-256, geometry/part dependency hashes, enclosure parameters, component envelopes, connector access and limitations.
- `mechanical/parametric-source.FCStd`: native editable box/cylinder/cut/fuse feature history and dimensional expressions. Regenerate from the accepted contract after any parameter change; native edits invalidate prior package evidence.
- `mechanical/enclosure.FCStd`: a clean board/tray/lid assembly with revision and contract provenance embedded in each object.
- Separate tray, lid and board STEP/STL files, an assembled STEP and a component-envelope STEP. The tray and lid exports have local Z=0 for prototype printing; the assembly STEP uses their assembled positions.
- `mechanical/verification.json`: measured CAD extents, mounting bore checks, modeled interference volumes, native save/reopen results, STEP/STL reimports and precise assumptions.

The enclosure uses 2.4 mm walls/floor/lid, 5 mm board edge clearance, 6 mm PCB standoffs, the shared model's 10 mm top component envelope, 3 mm lid clearance and four separate lid bosses. PCB mounting coordinates come directly from the accepted model. Every populated component's XY envelope comes from its controlled KiCad courtyard. Every J header receives a vertical lid opening extending 1.5 mm beyond its courtyard per side. These openings are a service-access provision, not a qualified mating-plug model.

The adapter checks that component courtyards stay within the board and outside the mounting screw access envelopes. FreeCAD then checks board/tray, components/tray, components/lid, tray/lid and header-access/lid intersections. Each must remain below 0.001 mm³. STEP reimports must retain valid solids, dimensions within 0.001 mm and relative volume agreement within 0.01%; closed STL volume may differ by at most 1% under the recorded tessellation settings. Assembly and component-envelope STEP solid counts must agree with their source objects. Both native documents are saved and reopened before success.

KiCad's board-only STEP represents the dielectric body: the installed exporter produced **1.51 mm** for this declared **1.6 mm** board. The adapter retains that original `native-board.step`, verifies its XY outline and mounting holes, and expands only Z to the declared full board thickness for the mechanical clearance envelope. This method and the observed source thickness are recorded explicitly. It does not relabel the dielectric as a complete populated-board model.

## Independent manufacturing readback

The bounded CAM adapter reads the native PCB and the actual manufacturing outputs independently. It verifies:

- Exact component pad identities and flash centers on each copper layer.
- Every linear routed conductor segment and width, each via pad, and every filled-zone contour edge.
- The four rectangular board-profile edges and the correct copper layer identities.
- All plated component/via drill positions and diameters, plus all nonplated mounting holes. KiCad's 0.001 mm decimal drill quantization uses a one-to-one bounded comparison, avoiding binary floating-point half-way rounding differences.
- Exact populated BOM references, values, footprints, MPNs and quantities.
- Exact placement references, values, package names, XY coordinates, orientation and side. Mechanical mounting-hole features are excluded from BOM and placement rows as in native KiCad exports.

The adapter rejects unsupported units/formats, arcs requiring another reviewed parser, missing/truncated Gerbers, clear-polarity pads/conductors/zones, slotted drills and missing/extra geometry. Its scope is the actual KiCad metric absolute X2 subset used by this family. It is not a full aperture rasterizer or a replacement for fabricator DFM, stack-up/copper weight/finish/tolerance review. The report is `manufacturing/cam-readback.json`.

## Assembly and build package

`ASSEMBLY.md` binds the exact BOM, native files, positions, board manufacturing parameters, component orientation checks, enclosure assumptions, proposed prototype fasteners and physical bring-up sequence to the revision. `BUILD.md` describes the matching repository/toolchain, frozen input bundle, source regeneration, target firmware and review boundaries. The existing immutable package includes these documents and all new native/export/evidence files under its release manifest.

No connected target is erased or programmed by enclosure generation or packaging. Prototype CAD and instructions remain review artifacts until the operator supplies actual evidence and the engineering review process is completed.

## Recorded verification

The Phase 4 unit suite passed **18 tests**. Tests use controlled tracked assets or fresh synthetic manufacturing fixtures; they do not depend on ignored historical smoke directories. Negative cases cover out-of-board and screw-conflicting components, bottom-side or missing height assumptions, unsupported mounting bores, changed pad/track/width/via/ground-zone/profile/drill/BOM/placement data, wrong polarity and truncation.

An actual standalone FreeCAD/CAM run on the historical dual-channel 90 × 65 mm pilot produced:

- Enclosure outer dimensions **104.8 × 79.8 × 25.4 mm**.
- Four checked mounting bores, 28 populated component envelopes and seven header access openings.
- **0 mm³** in every recorded board/component/tray/lid/access interference category.
- Valid tray/lid/board STEP reimports and closed STL meshes; native model save/reopen passed.
- 97 front and 24 back component-pad flashes, 125 front and 83 back routed track segments, 26 via pads per layer and 1977 bottom ground-zone contour edges independently matched.
- 50 plated drills/vias, four nonplated holes and 28 exact BOM/placement rows independently matched.

Standalone evidence is under the chat's `work/phase4-native-01/`; the integrated current-revision workflow is verified separately by the final acceptance run. This standalone run reuses an explicitly identified earlier board revision and does not masquerade as a newly fabricated unit.

A second actual run using the final adapter on the historical single-channel 80 × 55 mm pilot also passed. It produced a **94.8 × 69.8 × 25.4 mm** enclosure, checked 25 populated envelopes and six header openings, reopened both native documents, reimported exactly three assembly solids and 25 envelope solids, and retained zero modeled conflicts. Independent CAM matched 139 front/68 back track segments, 25 via pads per layer, 2010 ground-zone contour edges, 46 plated drills/vias, four nonplated holes and 25 BOM/placement rows. Evidence is under `work/phase4-native-single-final/`.

## Sources

The adapter's actual Part and STEP behavior was checked against the installed FreeCAD executable and the upstream [Part TopoShape](https://github.com/FreeCAD/FreeCAD-documentation/blob/main/wiki/Part_TopoShape.md) and [Part geometry checking](https://github.com/FreeCAD/FreeCAD-documentation/blob/main/wiki/Part_CheckGeometry.md) documentation. KiCad STEP arguments were checked against the installed KiCad 10.0.8 CLI help. Component XY envelopes retain the controlled library's provenance; their Z and mating-clearance values remain declared engineering assumptions.

## Final integrated acceptance

The [Phases 3–5 acceptance report](phase-3-5-results.md) records the final real two-prompt worker run, exact revision/package hashes and all regression results. Both prototypes passed native, simulation, functional firmware, FreeCAD/CAM and pending-review archive checks. Each has 11 executable requirements passed and one physical requirement pending. The final evaluation passed all 32 benchmark cases/96 assessments and independently audited both ZIPs. Full service regression: 142 tests passed; TypeScript: 77; reference checks: eight. Physical measurements and human approval remain open.
