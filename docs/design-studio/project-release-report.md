# Project release acceptance report

Status: complete. Final local, encrypted-local and published HTTPS acceptance passed. The tested implementation is `f57b3d7` on `deliverables-project-library`.

## Observed results

The focused runner, [test-project-release.mjs](../../scripts/lab/test-project-release.mjs), passed against the final production application at `http://127.0.0.1:4173/`, its actual encrypted snapshot at `http://127.0.0.1:4191/board-factory-preview/`, and [the published HTTPS release](https://ahmadreza-s.github.io/board-factory-preview/). Each used a fresh browser context. The local run made no HTTP writes and did not approve any existing project. Protected consent used only the current authenticated preview session.

Canonical evidence:

- `work/project-release-browser-local-final/acceptance.json`: passed; three strict WCAG A/AA audits, zero findings.
- `work/project-release-browser-protected-final/acceptance.json`: passed; four strict WCAG A/AA audits, zero findings.
- `work/project-release-browser-live-final/acceptance.json`: passed the complete live HTTPS suite at `2026-12-15T22:28:04.465Z`; four strict WCAG A/AA audits, zero findings.
- `work/project-release-stage-review.json`: the integration owner's independent verification of all 20 staged role ZIPs.
- `dist/protected-pages/export-acceptance.json`: the controls owner's actual four-run, 20-ZIP worker qualification, including 579 member hashes and refused/tampered requests.

The initial reference-page contrast failure was corrected in the actual production stylesheet. All three final suites passed against rebuilt bytes without stylesheet overrides. Earlier diagnostic runs remain preserved separately. Pages served publication commit `50f77fc53683051b894fbf04d962ca869d4ce479`, published at `2026-12-15T22:26:55Z`; both protected runs reported encrypted release `6785b9008dc109cddca2a12fb6617802`. The compact tracked record is [project-release-acceptance.json](project-release-acceptance.json). Exact build IDs, independently checked live gate hashes and the integration owner's 406 current automated passes are recorded in [project-release-publication.json](project-release-publication.json).

## Manager download flow

The representative current Sensor & Control project is `ffea69f761834fbcad5c8ebd23b46d88`, brief v3, run `b5d2a1a4548842e995e49a0f801b60e5`, design revision `p3-ad7a4d95c2d38e3a11bf`. Its exact source review ZIP is 1,940,319 bytes with SHA-256 `b275b90ee75e8981ea14500396687896b0af1cbf273a5b437fa5a0cff169fb31`. Candidate fingerprint: `87ed356c6f8399756fcb60a54c869698460104dd0619616b668c9a9b2cdaf337`. Encrypted-local release: `6785b9008dc109cddca2a12fb6617802`.

All 30 pre-consent checks returned 403: five role aliases and five direct encrypted-snapshot paths, each tested with GET, HEAD and Range. Blank reviewer or missing acknowledgement kept approval disabled. A wrong source digest returned 409. A named reviewer then acknowledged the exact archive through the UI and downloaded all five packages.

The five actual browser downloads matched their declared byte counts, SHA-256 values, HTTP ETags and lengths. Independent Python ZIP checks verified CRCs, safe paths, exact inventories and every one of their 133 listed members:

- KiCad design: 108,899 bytes, 36 members; SHA-256 `cf3597ef0827bfd93c8e2dc8f5dbe9f291a22f08a2f831890d4f0e23658d0ee7`.
- Simulation: 233,610 bytes, 40 members; SHA-256 `e9043f40bc9f533203c639d15b8f4c73adf7b1a5fd12d161fe9e297a2369f27a`.
- Altium handoff: 79,852 bytes, 24 members; SHA-256 `25bd2d6a06e7f44ce4a6ce1b4a50d19a714ffdf236fd40bfb448931c66b5bdc6`.
- FreeCAD & BOM: 364,973 bytes, 17 members; SHA-256 `760445a480438fda2eba26f9b6b1c53d84747d9b606f9844aac360d147605d1b`.
- Test & debug: 18,486 bytes, 16 members; SHA-256 `23f7394e8a68a8d023cc194d9ec7ba6d04b22e5ac1097e3960b9c0d72f740e7f`.

Every package identifies the same source hash with `authorization: browser_consent_required`; it does not claim canonical export approval. The receipt survived a same-tab reload, remained limited to one run, and cleared on logout/new login. Another run stayed locked. A project mutation returned 405. The canonical run record was unchanged as parsed JSON, including its null export review.

Simulation and Altium handoff remain explicitly partial: native MATLAB/Simulink execution and native Altium validation require their licensed environments. All packages retain `engineering_approved: false` and `physical_testing: pending`.

## Actual per-board quantities

Independent expectations were derived from the accepted part references, MPNs, values and footprints, excluding four explicitly modeled mounting holes per board:

- Sensor & Control, Low-bandwidth Monitor and I2C Expansion Interface: 25 components per board; 75 for three boards and 250 for ten.
- Dual Acquisition: 28 components per board; 84 for three boards and 280 for ten.

All three final environments verified every displayed group multiplier for one, three and ten boards. Inputs `0`, `1.5` and `10001` were rejected without rounding and disabled CSV export. Each actual three-board CSV matched independent group/reference counts and the design revision. Changing quantities did not change the accepted design model. Missing native data is not represented as a zero or invented BOM.

## Imported PDF reference

The persisted reference project is `8778c73f3fc3443cbae4a549a31d3b21`, sourced from `NEO 1600~2500M-X2-WiFi 2026.5 Update.pdf`. The independently checked original has two pages, 814,320 bytes and SHA-256 `5696ad8437a15cc1371237033d75aa95bab271f761e0c069165c9ac55fee48eb`. Its imported text SHA-256 is `afed448d56a6363ec5397a8d1b0f246a2c88349ee9ce39149445db55c0560a42`.

All 39 page-cited source claims and five model variants matched [the independent analysis](../../engineering/projects/neo-x2-wifi.analysis.json). The UI's Analysis JSON preserved the exact facts, variants, functional blocks, interfaces, status and source identity. The reference stayed unsupported for native generation, with zero native runs, unknown internal component quantities and no invented pinout. Source claims and functional block counts do not establish an internal BOM or engineering approval. Full analysis and limitations are in [the source report](../projects/neo-x2-wifi-analysis.md).

Desktop and 390px mobile source views passed strict WCAG 2 A/AA and 2.1 A/AA audits without exclusions or horizontal page overflow. Final screenshots are beside each canonical result: `component-inventory.png`, `pdf-source-findings.png`, `pdf-source-390.png`, and protected `approved-preview-deliveries.png`.

## Reproduction

Run the focused suite from the repository root against an already-running final application. It does not build the app, generate native jobs or change canonical approvals:

```sh
node scripts/lab/test-project-release.mjs --origin http://127.0.0.1:4173/ --mode local --project ffea69f761834fbcad5c8ebd23b46d88 --output work/project-release-browser-local-final
node scripts/lab/test-project-release.mjs --origin http://127.0.0.1:4191/board-factory-preview/ --mode protected --project ffea69f761834fbcad5c8ebd23b46d88 --credentials /private/path/login.txt --output work/project-release-browser-protected-final
```

For live reproduction, replace the protected origin with `https://ahmadreza-s.github.io/board-factory-preview/` and use a new isolated output directory. Optionally supply `--reference-pdf /path/to/original.pdf` to repeat the original byte/hash check; all three canonical runs supplied the independently checked original. The private credentials file is never copied to evidence.
