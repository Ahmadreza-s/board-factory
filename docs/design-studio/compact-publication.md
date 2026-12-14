# Compact light design studio — release report

Release date: 2026-12-14. All five phases of the [correction and publication plan](compact-plan.md) are complete. See [implementation results](compact-results.md), [phase status](compact-status.md) and [release evidence](compact-publication.json).

The updated [protected design studio](https://ahmadreza-s.github.io/board-factory-preview/) is live with the existing shared username and password. Its actual application, recorded project data and native previews are encrypted. Credentials, unencrypted staging files and native delivery ZIPs are absent from the deployment repository.

## Published identity

- Source branch: [`schematic-compact-preview`](https://github.com/Ahmadreza-s/board-factory/tree/schematic-compact-preview); implementation commit: [`e4ce831d23f8c0f122f621eadf62f2082ae9afee`](https://github.com/Ahmadreza-s/board-factory/commit/e4ce831d23f8c0f122f621eadf62f2082ae9afee).
- Preview repository branch: [`schematic-compact-preview`](https://github.com/Ahmadreza-s/board-factory-preview/tree/schematic-compact-preview); release commit: [`56dffa523681cbe230b0e78ce6677edc4cb63aad`](https://github.com/Ahmadreza-s/board-factory-preview/commit/56dffa523681cbe230b0e78ce6677edc4cb63aad).
- GitHub Pages source: the preview branch at `/`, with a successful build of that exact release commit observed at `2026-12-14T20:10:15Z`.
- The Pages application was built in an isolated checkout of the committed source. The editable local production application remains running at `http://127.0.0.1:4173/`.

The deployment branch contains only the encrypted release, its public login/session helpers, `.nojekyll` and a binary declaration for encrypted files. Existing repository history and the previous `main` branch remain available.

## Delivered design corrections

The actual reference PCB is 60 × 40 mm, with three additional 65 × 45 mm saved projects. Its native routed geometry and component placement agree with the inspected assembly. The actual reference route measures 514.040 mm with 19 vias; board area decreased by 45.45% from 80 × 55 mm. Earlier briefs, native runs and artifacts remain in project history.

The schematic is an actual A4 KiCad sheet with nine functional sections, twelve source-bound inspection regions, clear native annotations and zero wire-through-label intersections. Zoom changes the vector image's rendering dimensions; wheel navigation, pan, Fit and region selection remain interactive.

Board, enclosure and system canvases now use the application's light-neutral palette. Functional cards, grid lines, text, selections and scene lighting are coordinated. The physical green board and actual component materials retain their appearance. Screenshots of the deployed application were inspected after successful authentication.

## Completed verification

- **422 automated tests passed**, with four optional provider-SDK tests skipped. Final local production and isolated Pages production builds succeeded.
- Immutable native single/dual acceptance, actual worker crash recovery, electrical/firmware parity, CAD-derived geometry, export-review gates, tamper rejection/restoration and legacy preservation passed. Detailed results remain in [the acceptance evidence](compact-acceptance-results.json).
- After committing, each of the four actual saved runs was compared with the implementation commit: all **176 captured source files per run** match the committed bytes and recorded SHA-256 values. Original archival Git metadata was retained.
- The encrypted snapshot contains four projects, thirteen recorded run histories and **158 exact read-only API/native aliases**. Authenticated HTTPS inspection compared every alias's bytes, length and response status with the frozen capture; all matched. Each response retained `no-store`.
- The live public login/session files match the intended encrypted release by SHA-256. The complete live login/session suite passed: anonymous access blocking, wrong-login rejection, credentials absent from requests, per-tab unlock, single-use ticket removal/replay prevention, logout across preview tabs, browser-history session rechecks, worker-restart locking, exact query aliases, blocked writes and path-boundary checks.
- All four current project revisions appeared online. All five inspection views rendered on a light canvas; the actual board and enclosure WebGL scenes loaded. The twelve schematic regions, vector zoom and 390 px mobile rendering passed. There were **zero page errors**. The separate full local browser qualification recorded 34 accessibility scopes with zero application findings; three final light-theme renderer audits also reported zero findings.

## Operational scope

GitHub Pages is an explicitly labeled, read-only preview of recorded designs. Native generation, design edits, planning changes, approvals, live sourcing and native ZIP downloads run through the local application. Static publishing does not host the local engineering API or worker. Shared-credential encryption is not a server-managed per-user account system.

Physical bring-up, analog accuracy/timing, purchased-part geometry, EMC/ESD, mating parts, enclosure/fastener fit and manufacturing sign-off retain their separate pending evidence. Project export review remains pending. Generic package models and software/CAD acceptance do not grant physical engineering approval.

The [publishing guide](../engineering/protected-pages.md) documents capture, isolated build, encryption and repeatable HTTPS verification.
