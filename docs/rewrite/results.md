# Standalone Electronics Lab rewrite — validation report

Date: 2026-12-14. Branch: `electronics-lab-rewrite`. Starting source: `79edbaa49f14a939380adf0da2eab25f9326efc2`.

This report records the new product's evidence separately from the historical Workbench phases. All software acceptance criteria passed. The [phase roadmap](roadmap.md) and compact [machine-readable validation record](validation.json) record the final scope and evidence.

## Delivered product

The shipping UI, project domain, public API, web proxy and default launchers have been rewritten. There is one published application route with persistent project selection. The old inverter/catalog/tracker/remote workspaces, their browser CAD scenes and sample downloads are removed from the shipped source and export. The previously tested native execution modules remain an internal library behind the fresh product; the old FastAPI app is not mounted.

The new studio contains a persistent project dashboard, English/Persian briefs, source excerpts, clarification and immutable revisions, three-role engineering review, exact generation consent, durable native execution, checked graphical inspection and five focused engineering deliveries. Exact package approval is separate from generation approval.

The central graphical environment has a model placement/connectivity view, exact component/pin/net inspection, real KiCad schematic and PCB SVG, and an actual generated FreeCAD enclosure-tray STL viewer. It supports zoom, pan, fit/reset, keyboard tabs, inspector disclosure, fullscreen and mobile layouts. The STL camera accounts for both horizontal and vertical field of view. A changed constraint creates a new brief version; moving the view does not edit native CAD. Historical run previews retain their original revision and do not inherit a newer draft's identity.

## Native acceptance

The current-source two-project acceptance is recorded under `work/rewrite-acceptance-native-02/` in the task workspace. It starts actual API and worker processes in an isolated store, accepts English single-input and Persian dual-input specifications, restarts the API and kills an active worker with SIGKILL. A replacement worker recovers the original frozen project into an isolated attempt.

Both supported designs passed the native pipeline:

- KiCad ERC/DRC: zero reported errors, warnings, unconnected pads and model parity conflicts within the automated check scope. The reports enumerate editor checks outside that scope.
- ngspice: nominal and bounded tolerance/source cases, ADC sample/hold and I2C evidence were generated and checked.
- Firmware: tested portable application and register adapter, exact STM32F030K6 target build, memory/vector checks and three matching ELF/BIN/HEX images from independent build directories.
- FreeCAD: valid native solids and STEP/STL readback with zero critical modeled interference conflicts under the declared envelopes/tolerances.
- CAM: independent bounded Gerber/drill/BOM/placement readback agreed with the accepted design.
- Archive provenance: all payload hashes, exact project/brief version, input identity and archived Requirements/Hardware/Verification plan were verified.
- Five role ZIPs: every member hash/size and approved archive identity was verified. Design, BOQ/BOM and Test/Debug are available; Simulate and Schematic remain partial for their licensed-native portions.

The single-input firmware image is 4,944 bytes; the dual-input image is 4,972 bytes. Each case passed 104,886 portable assertions plus its distinct register-adapter checks. These are host/model results, not measurements on an assembled PCB.

Negative acceptance rejects missing or non-Boolean consent, stale brief versions/plans, unsupported requirements, foreign historical runs, unapproved native downloads and wrong export hashes. Source-conflict clarification, queue cancellation/resume and unchanged-plan persistence are exercised. A separate HTTP tamper probe used a copy of the actual native evidence: a changed native PCB and changed preview returned 409; a changed review ZIP blocked the archive and all five role endpoints. Restoring exact original bytes restored successful downloads and their original SHA/ETag. The original native evidence remained unchanged. This probe is repeatable with the smoke runner's `--integrity-data` flag.

## Automated checks

- Fresh Lab backend: **33 passed**.
- Private native engine service: **188 passed, 4 skipped**. The skipped optional SDK tests need the additional provider SDK environment; live account acceptance is not inferred.
- Native-tool/support scripts: **50 passed**.
- TypeScript policy, prompt revision, web boundary and viewport geometry: **22 passed**.
- Canonical JSON Schema / TypeScript generation, controlled library checksum validation, ESLint, Ruff, Python formatting and TypeScript checks passed in the integrated source. The final production build and complete new-browser journey passed.
- `npm ci --dry-run --ignore-scripts` validated the dependency lock. Existing ESLint plugin peer-range warnings remain upstream; the configured lint suite passes.

The supported native applications and build tools were discovered on the current host. Both real native acceptance cases execute them rather than substituting mocked success.

## Browser and graphical acceptance

The final browser report records successful fresh project creation, source clarification, immutable revision changes, reviewed planning, generation consent, cancellation/resume, reload persistence, unsupported requests and service-offline handling. Removed routes/APIs return 404. Automated accessibility checks reported zero findings at desktop, 390 px and 768 px, including the capability modal.

Actual native browser inspection verified both SVG Blob hashes, fully framed STL geometry, exact hash-based export approval, real downloaded ZIP bytes, mobile inspector disclosure and a historical-revision warning after a changed brief. Final screenshots were visually inspected. The test does not substitute a static board illustration for generated evidence.

Both accepted archives were compared to all 159 currently captured source files: zero mismatches.

## Runtime and video-derived features

The combined production launcher was tested through API/worker readiness, persisted-project restart, actual pinned catalog search and legacy route rejection. A second launch verified shared operator sign-in, server-only backend credentials, exact-origin mutations and foreign-origin rejection through a simulated HTTPS reverse-proxy origin. Public reverse-proxy configuration requires login even when the listener remains loopback. Startup waits for the API and a live worker before exposing the web shell.

Both supplied videos were reviewed visually with timestamped evidence. The new product incorporates reviewed sources, controlled parts, separate consent gates, native previews and real manufacturing packages. A pinned ChilaBoard CSV/license installer and source-backed candidate panel are implemented. The installed snapshot has 10,965 valid records and rejects 14 malformed lines; one STM32F030K6 candidate and 24 STM32F103 matches were reproduced. No promotional registration was submitted and no candidate entered the controlled BOM automatically.

The capability panel also exposes explicit setup/scope states for local knowledge, optional semantic retrieval, ADS, LTspice and ChilaBoard. Optional OpenAI and Mouser states are server-configured; local deterministic planning remains usable without an account. See [video evidence and upstream sources](video-review.md) and [runtime instructions](runtime.md).

## Qualification still requiring its own evidence

Software delivery does not establish physical board operation, actual ADC accuracy, electrical timing, EMC/ESD, regulator transients, material/fastener/mating-plug fit or production sign-off. Both native archives preserve pending physical records with no invented measurements and `engineering_approved:false`.

MATLAB/Simulink/Simscape, Altium and ADS native execution need their actual licensed environments. The generated model builder and import handoff retain that status; LTspice trace import does not prove its source application ran. The 220 V PIR board from the reel requires a separate mains hardware design and qualification. The executable baseline is the reviewed low-voltage STM32 family.

No live provider account or production native host has been qualified, and no existing public deployment or release was replaced. The repository, local runtime, English plan/status and acceptance artifacts form the delivered software handoff.

## Ready local environment

The standard full stack is running at `http://127.0.0.1:4173/`. A fresh default Lab store contains one clearly labeled **STM32 reference · Software validation** project with an actual successful native run and all three inspection previews. This is a new user-facing project, not an imported acceptance database. Its manufacturing export approval remains pending for review in the application; no physical or engineering qualification was granted.
