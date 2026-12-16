# Independent NEO reference: publication and verification

Status: published and verified. Engineering remains partial; publication does not complete the outstanding design or physical qualification phases.

## Deployed version

- Studio: https://ahmadreza-s.github.io/board-factory-preview/
- Source branch: `studio-consistency`.
- Native reference implementation: [98089bcc](https://github.com/Ahmadreza-s/board-factory/commit/98089bcc19186125bf4d35b19d59758e64a977fa).
- Final application/download implementation: [dad187b2](https://github.com/Ahmadreza-s/board-factory/commit/dad187b2aeb099c0855ce353fd8879863184d8ed).
- Final Pages publication: [5b629601](https://github.com/Ahmadreza-s/board-factory-preview/commit/5b629601cf470a0fb5357c36976acb3d44ab7f93), built at `2026-12-16T11:48:23Z`.
- Protected release: `07108ccac35bbb6451e3d7657dc6ce04`. The previous credentials remain valid; their values are absent from source and publication files.

Project `2c56493990a24c86a719a256ac86dd45`, version 1, has kind `reference_design`. It is separate from the manufacturer source study and the four existing STM32 projects. Six projects and thirteen native run histories are retained. The independent design uses its reproducible reference pipeline; no pilot-worker run or engineering approval was invented.

The immutable engineering release remains `neo-reference-69b5e21e7fcdfb4d`. Its 866,002-byte manifest SHA-256 is `588a378c24b16d9f7bb682f5bc6fe6b30d5bd354ccbd5f1b15717b549ba5da84`. The saved design-basis text SHA-256 is `b7814096ecde198cf4b0462db7ee87e8a22fef88e9157000b2e1e20c82cf8b0e`. Application throughput changes did not alter native files, models, traces, archive identities or qualification gates.

## Delivered functionality

All projects retain the same five workflow tabs and deliverable roles. The new reference contains five native board types and eight PCB instances, actual schematics, front/rear PCB copper views and PCB-bound 3D geometry. Inventory separates 331 placed parts, 24 external logical assemblies with unknown physical quantities, and mounting features. Evidence and metrics have searchable pages, each simulation scope has a selectable recorded waveform, and closed evidence rows do not download their bodies.

Download and evidence inspection use at most four concurrent requests. Progress shows checked file/byte counts. Failure aborts peers, leaving the view cancels pending work, and fresh project/release checks precede completion or saving. Named consent is tied to exact package identities and expires on leaving or reloading.

The five deterministic archives retain their original bytes and the 96 MiB limit:

- Design: 32,733,634 bytes; 383 members.
- Simulation: 100,644,788 bytes; 298 members.
- Schematic: 10,521,359 bytes; 224 members.
- BOQ / BOM: 77,946,152 bytes; 118 members.
- Test / Debug: 91,468,105 bytes; 311 members.

All 93 dense ngspice solver traces remain separately indexed under the same consent; their complete identity index is included in Simulation. No source data was silently discarded to fit the archive. Prebuilt reference ZIPs and native FreeCAD containers are excluded from the Pages asset tree; source-only files remain available in the checkout.

## Verification results and scope

- Final `npm run check`: formatting, lint, TypeScript and all 128 TypeScript tests passed. Pool tests cover the four-request bound, out-of-order completion with unchanged ZIP hashes, peer cancellation on error and caller cancellation.
- Backend: 101 tests passed; generated contracts are current. Packaging/independent acceptance/procurement: 51 tests and 35 subtests passed. Switching-model tests: 15 passed. Mechanics: 14 passed.
- All ten `engineering:neo:check` stages exited zero. The stronger canonical native-rerun acceptance file remained byte-for-byte unchanged.
- Existing-project regression passed 50 layouts, 30 native views, 14 sidebar checks, 22 automated accessibility audits and all five source-study downloads.
- Full native-view checks passed 20 layouts, 40 actual schematic/PCB/3D views and ten automated WCAG audits against the unchanged native assets. Both copper sides, native schematic focus, Fit, zoom and pan were exercised.
- Final protected-candidate transfer checks passed all five actual ZIP downloads, with independent Python checks of every member name, payload SHA-256 and CRC. Inspection matched 525 evidence files and 121,996,076 bytes against their identities. Search, pagination, waveform selection and a second solver trace were exercised.
- On the final actual HTTPS publication, the focused Design ZIP download, independent member checks, trace selection, named consent, reload revocation, approval/ZIP/trace cancellation and stale-project/source rejection passed. There were no page errors or canonical project writes. The other four complete archives were checked on the actual local protected candidate; they were not redundantly downloaded in full over HTTPS after the throughput patch.
- Final unchanged HTTPS authentication tests passed correct/incorrect credentials, anonymous blocking, per-tab unlock, one-time tickets, exact API/query aliases, rejected mutations, logout/history, worker restart and traversal checks. No credential network leakage or page errors occurred.
- An earlier real old-session upgrade also passed: a genuinely unlocked older worker was retained for 137 heartbeats, then normal reload gracefully locked and the same credentials opened the new reference.

Live bulk inspection initially exceeded 60-second and 300-second transfer budgets on this connection. The sequential implementation was replaced with the tested bounded pool. Validation distinguishes complete protected-candidate archive checks from the focused final HTTPS smoke; it does not claim that every large archive was downloaded again over the public connection.

Automated browser checks use Chromium 159.0.8154.58 and viewport sizes from 390 to 2560 pixels. Physical mobile devices, Safari and screen-reader testing were not performed.

## Protected publication integrity

All five actual HTTPS gate files match the final protected candidate. Optional parent ciphertext reuse preserved 1,140 unchanged static packets, avoiding another full 190 MB upload for the application patch. The parent login proof, packet authentication, filename AAD, bounded decompression and exact current plaintext were checked before reuse. Changed bytes receive fresh IVs, and a fresh release regenerates session/ticket/consent bindings. Wrong credentials/base, tampering and symlinks fail closed. Default fresh-key builds remain available.

Ten protected-builder tests passed, including an independent security review and rerun. Keys and credentials are not persisted by the builder. Source and mirrored evidence preserve checksum-pinned bytes and original line endings. All temporary transport branches were removed; the permanent publication remains on `studio-consistency`.

## Engineering phase status

The [acceptance report](neo-reference-report.md) and [phase status](neo-reference-status.md) remain authoritative. All eight independent checks passed, including 38 ngspice scenarios, 24 grid SIL cases, nine LV SIL cases and 23 fresh native commands.

Overall engineering is **partial**: N0 passed, N1–N6 remain partial and N7 remains pending. Custom capacitor banks, magnetics, auxiliary supplies/sensing, protective-earth construction, physical calibration/timing, thermal/insulation/EMI/grid tests and full enclosure integration remain unfinished. WiFi is not implemented. The candidate AC range is 180–260 V; the source product's 260–275 V corner remains unmet. Physical, manufacturing and grid-connection approvals remain false, and firmware physical outputs remain disabled by default.

## Retained evidence

Reports are retained outside the source/publication trees in the private chat workspace:

- `work/neo-existing-projects-final/acceptance.json`
- `work/neo-reference-local-release-final/acceptance.json`
- `work/neo-reference-protected-release-final/acceptance.json`
- `work/neo-throughput-private-final/acceptance.json`
- `work/neo-throughput-live-smoke/acceptance.json`
- `work/neo-throughput-auth-live-01/run-summary.json`
- `work/neo-protected-session-upgrade-03/upgrade.json`
- `work/neo-throughput-live-gates.json`

Reduced diagnostics and timed-out earlier attempts are retained separately and are not represented as full passing runs.
