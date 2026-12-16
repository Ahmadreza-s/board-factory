# isolated-psfb: native mechanical evidence

This assembly is reproduced from the actual source PCB and its source-model hashes at `neo-cad-cf623d7be160dc2bf4b3`. It contains 57 populated reference nodes, 57 generic package models and 0 explicitly declared envelopes. The 4 mounting features remain actual voids.

All board coordinates use the native PCB lower-left origin, X right, Y up, Z above board bottom in millimetres. The self-contained GLB maps `[x,z,-y]/1000` into metres with +Y up. Models use the actual PCB footprint angle and anchor, at the declared PCB top. Generic stock STEP packages and illustrative colours are not manufacturer-qualified purchased-part geometry.

`verification.json` records conservative courtyard checks, actual package heights, native pad-frame proximity, mounting bores and any declared all-copper isolation rule area. A review-needed result is retained as a finding; a generated image is not approval. Fastener head/tool access, connector cable bend radii, thermal interfaces and enclosure internals remain unspecified.

`native-board.step` is the untouched KiCad export. `board.step` and `board.stl` preserve its native outline and holes with a full-thickness mechanical PCB envelope; KiCad dielectric thickness is recorded separately. `assembly.step` and the private native `assembly.FCStd` are reopened to check retained solids. `modeled-boq.csv` lists modeled references only; it is not an approved purchasing or full-power manufacturing BOM.

The source 396×270×45 mm figures describe an exterior. Any bounding-box screen here is necessary arithmetic only and cannot establish internal fit. Full-power magnetics, heatsink, power interconnects, clearances/creepage, insulation, thermal, environmental/IP67 and physical testing remain pending. Manufacturing and grid approval are false.
