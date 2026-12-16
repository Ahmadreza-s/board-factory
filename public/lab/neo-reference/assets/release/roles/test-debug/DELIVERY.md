# Test / Debug

Actual firmware sources/build evidence and recorded digital checks with explicit unresolved hardware, safety and grid qualification gates.

Release revision: neo-reference-69b5e21e7fcdfb4d

Immutable input graph SHA-256: 69b5e21e7fcdfb4dd91de46daa7587144f97d6ee80ef87cf4950a9f8da647779

Original public datasheet PDF SHA-256: 5696ad8437a15cc1371237033d75aa95bab271f761e0c069165c9ac55fee48eb

Independent reference only. No canonical engine run/export approval, manufacturer internal-CAD claim, engineering sign-off, manufacturing readiness, physical test or grid-connection qualification is recorded.

The release/source-manifest.json anchor and release/DESIGN-BASIS.md saved-basis copy are included separately and identified in the delivery inventory. Native ZIP-container sources such as FreeCAD FCStd stay private; available exchange geometry and reproduction sources are explicit. Where the Design inventory explicitly includes controller Gerber/drill inspection candidates, their source-bound proof requires zero native findings and successful real exports. Those candidates do not record factory approval; CAM for unrouted or unqualified power boards stays private.

C software-in-loop replay requires the exact source checkout and the compiler/toolchain recorded in each report; this ZIP is not a self-contained C replay environment. Firmware C sources/build evidence belong to Test / Debug. Source branch: https://github.com/Ahmadreza-s/board-factory/tree/studio-consistency . The final source commit is recorded in the accompanying English release report, outside this immutable source graph.

Runner `scripts/lab/neo-reference-sil.py` · recorded SHA-256 `7fdbe306748ad94d83c6c51bc02c08b0f08247ff20d14b2de3cfc200f06e0de4` · report `control-sil/report.json`. From the exact source checkout, reproduce with `.venv-engineering/bin/python scripts/lab/neo-reference-sil.py`; verify existing canonical outputs with `.venv-engineering/bin/python scripts/lab/neo-reference-sil.py --check`. These are reproduction instructions, not a claim that the release assembler executed the C suite.

Runner `scripts/lab/neo-reference-grid-sil.py` · recorded SHA-256 `3293288dbc8130d9d7746f3bf76741cdee5958c9e3ba194e0634ead619b7f443` · report `grid-sil/report.json`. From the exact source checkout, reproduce with `.venv-engineering/bin/python scripts/lab/neo-reference-grid-sil.py`; verify existing canonical outputs with `.venv-engineering/bin/python scripts/lab/neo-reference-grid-sil.py --check`. These are reproduction instructions, not a claim that the release assembler executed the C suite.

Runner `scripts/lab/neo-reference-lv-sil.py` · recorded SHA-256 `e2e91544b62a56986a3db6531c64beb6ba26810f1936174d0112bff5def08e5f` · report `lv-sil/report.json`. From the exact source checkout, reproduce with `.venv-engineering/bin/python scripts/lab/neo-reference-lv-sil.py`; verify existing canonical outputs with `.venv-engineering/bin/python scripts/lab/neo-reference-lv-sil.py --check`. These are reproduction instructions, not a claim that the release assembler executed the C suite.
