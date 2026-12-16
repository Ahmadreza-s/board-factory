# Independent NEO reference: publication and browser verification

Status: final local verification passed; protected publication and live verification are pending.

## Exact design and application scope

The independent reference is saved as project `2c56493990a24c86a719a256ac86dd45`, version 1, with kind `reference_design`. It is separate from the unchanged manufacturer source study and the four low-voltage STM32 projects. No pilot-worker run, physical test or engine export approval was invented for this design.

The immutable release is `neo-reference-69b5e21e7fcdfb4d`. Its 866,002-byte manifest has SHA-256 `588a378c24b16d9f7bb682f5bc6fe6b30d5bd354ccbd5f1b15717b549ba5da84`; the saved design-basis text has SHA-256 `b7814096ecde198cf4b0462db7ee87e8a22fef88e9157000b2e1e20c82cf8b0e`. There are 929 indexed public files, eight explicitly private containers/diagnostics and 93 separately downloadable solver traces. Raw FreeCAD containers and prebuilt ZIPs are excluded from the Pages asset tree.

Five source-bound role archives are constructed in the browser after named consent:

- Design: 32,733,634 bytes, 383 members.
- Simulation: 100,644,788 bytes, 298 members.
- Schematic: 10,521,359 bytes, 224 members.
- BOQ / BOM: 77,946,152 bytes, 118 members.
- Test / Debug: 91,468,105 bytes, 311 members.

Every archive retains the fixed 96 MiB bound. Dense ngspice TSV traces remain individually indexed assets under the same explicit consent; the Simulation archive includes their complete identity index. No recorded source data was silently discarded to fit the archive.

The application exposes the same five workflow tabs and deliverable roles as the existing projects. Actual native schematics, both PCB copper sides and PCB-bound 3D geometry are available for all five board types. Quantities distinguish 331 placed parts across eight PCB instances, 24 external logical assemblies of unknown physical quantity, and mounting features. Evidence files and metrics have searchable pages, and each simulation scope has a selectable recorded waveform. Closed evidence rows do not download their bodies; closing a row cancels an outstanding inspection.

## Completed local verification

- `npm run check`: formatting, lint, TypeScript and all 124 TypeScript tests passed.
- Backend suite: 101 tests passed; generated contracts are current.
- Final Python packaging, independent acceptance and procurement suites: 51 tests and 35 subtests passed. The switching-model suite passed 15 tests, and mechanics passed 14 tests.
- `npm run engineering:neo:check`: all ten stages exited zero. The stronger canonical native-rerun acceptance file remained byte-for-byte unchanged.
- Existing-project regression: 50 layouts, 30 native views, 14 sidebar checks, 22 accessibility audits and all five source-study downloads passed after the frontend/backend update.
- New-reference browser acceptance: 20 layouts at 390/768/1440/2560 pixels, 40 actual native views and ten WCAG audits passed with no findings, page errors or API writes.
- Browser evidence inspection matched 525 indexed files and 121,996,076 bytes against exact hashes. Search, pagination, lazy inspection and selecting a second waveform were exercised with real release data.
- All five real browser ZIP downloads matched their recorded outer hashes and lengths. An independent Python ZIP reader checked every member name, payload SHA-256 and CRC. A second actual solver trace was selected and verified.
- Leaving Deliverables canceled approval, ZIP and trace requests. Reloading revoked consent. Changed project versions or design bases during transfer prevented saving stale data.
- The local production server serves the single explicitly indexed public `.clang-format` profile required by Test / Debug. Other hidden configuration paths remain denied.
- All 1,875 staged reference/project asset files matched their raw Git object bytes; pinned data retain original line endings. No staged file contained the private login password.

Local evidence is retained outside the source and publication trees in the chat workspace under `work/neo-reference-local-release-final/acceptance.json`, `work/neo-existing-projects-final/acceptance.json` and the final check logs. Reduced diagnostic runs were not counted as full release acceptance.

## Engineering phase status

The [independent acceptance report](neo-reference-report.md) and [phase status](neo-reference-status.md) remain authoritative. All eight independent checks passed, including 38 ngspice cases, 24 grid SIL cases, nine LV SIL cases and 23 fresh native commands. Passing these checks verifies the stated digital evidence; it does not close unfinished engineering gates.

Overall engineering remains **partial**: N0 passed, N1–N6 remain partial and N7 remains pending. Custom capacitor banks, magnetics, auxiliary supplies/sensing, protective-earth construction, physical calibration, timing, thermal/insulation/EMI/grid tests and full enclosure integration are unfinished. WiFi is not implemented. The candidate AC range is 180–260 V; the source product's 260–275 V corner remains unmet. Physical, manufacturing and grid-connection approval remain false.

## Publication provenance

Source branch: `studio-consistency`. Final source commit, protected publication commit and actual HTTPS acceptance will be recorded after deployment. The existing private credentials are reused without copying them into source, logs or plaintext publication files.
