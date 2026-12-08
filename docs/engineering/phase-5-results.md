# Phase 5 evaluation and physical-feedback results

Recorded on 2026-12-09, Asia/Tehran. Shared implementation branch: `stm32-functional-firmware`. Scope: measured bilingual intake evaluation, native-edit preservation, revision-bound prototype review/package integrity and the interface for future held-out physical feedback.

## Outcome

Phase 5 software is implemented and its targeted tests pass. The versioned benchmark evaluates explicit expected outcomes rather than a claimed general-purpose model success rate. Native products are frozen after validation; later stages and review detect edits or obsolete inputs. The prototype review record remains pending human engineering review and is bound to the exact file table, board revision and accepted input. Generated packages retain pending physical requirements and engineering approval false.

No connected custom-board measurements or development-board execution are asserted. Physical feedback reports zero measured custom-PCB/held-out units and `status=pending`. The completed software can validate and evaluate later measured data without confusing development boards, calibration units and held-out custom units.

## Measured intake benchmark

Benchmark `stm32-intake-v1`, revision 1.0.0, is checked in under `engineering/evaluation/intake-v1.json`. Its SHA-256 for this run is `b1e1ef4d1fce07c63f6afb55f19b8a98776882375e3c647a00c43236f2196645`. Evaluation was recorded at `2026-12-08T22:56:03.814586+00:00` (UTC; user-facing date above uses Asia/Tehran).

- **32/32 cases passed** their exact expected status/specification; **0 false acceptances**.
- 8 development cases and 24 held-out prompt cases all passed. “Held-out” here describes prompts, not physical hardware units.
- Three repetitions per case produced **96 actual assessments**, each with identical repeated assessment digests.
- Measured intake time: median **0.146979 ms**, p95 **5.263250 ms**, minimum **0.050958 ms**, maximum **7.661750 ms**. These are local observations, not runtime promises.

The corpus covers English/Persian requests and digits, written channel counts, explicit answers, swapped ADC pins, fractional sampling, size limits, RC choices, missing requirements, contradictory documents, reserved/debug and peripheral conflicts, unsupported MCU/interfaces/power/accuracy and impossible UART budgets. A copied document asking for shell execution/approval remains source data and does not expand executable capabilities.

The report records fixture/source hashes, exact expected/actual status, normalized spec assertions, request/assessment digests, fact counts, blocking fields, resulting revision and actual per-case timings. Evaluation aborts if its implementation files change while it measures. This is bounded deterministic intake evaluation; no LLM training, arbitrary circuit synthesis or general language-model accuracy is claimed.

## Native edits and immutable review boundary

The executor refuses to regenerate into an existing native output directory. Once native checks and exports pass, a baseline binds every electronics file, exact design bytes/revision and accepted input hash. Later stages and packaging reject changed, added, missing or linked native products. An external edit is retained and reported as a conflict requiring a reviewed revision/new isolated attempt.

`review/review-record.json` records automated checks with `status=pending_engineering_review`, no reviewer or review timestamp, engineering approval false and physical testing pending. It requires complete requirement coverage, pending physical requirements, zero required native errors, reproducible target images, complete prototype outputs and exact mechanical geometry/parts/native-PCB identity. It does not invent a human approval.

The review hashes the canonical payload file table and run/attempt/input identity. The final release manifest includes the review record's bytes/hash. This avoids circular hashing while ensuring that changing an artifact and rewriting just the manifest invalidates the original review. Mechanical verification and source contracts are checked against the exact shared geometry, parts, revision and native PCB hash.

The offline directory/ZIP validator verifies manifest identities and every payload length/SHA-256. ZIP validation never extracts members and rejects path traversal, duplicate/unlisted/linked members and excessive uncompressed payload sizes. It can compare the ZIP against the artifact hash recorded outside that archive. Internal consistency is not a cryptographic signature or proof of author identity; the service's run-scoped artifact index supplies the external hash anchor for downloads.

## Physical feedback implementation and current boundary

The strict versioned dataset schema is `engineering/evaluation/physical-v1.schema.json`. A real evaluation requires the exact design/firmware, complete same-unit custom-PCB bench records, at least two calibration units, a distinct held-out unit and three independent input levels per logical ADC channel per unit. A unit cannot occur in both splits. Development-board records and obsolete revisions/images are rejected.

Each ADC sample points to a scoped `BenchEvidenceManifest` with exact board kind/unit/revision/firmware identity, instrument and immutable raw/voltage observations. Observation IDs bind the logical ADC channel/point, their values and units must match the dataset, and referenced raw-file hashes remain intact. Raw JSON capture identity, when present, must also agree. Existing bench validation enforces mandatory measured tests/calibration and evidence identities.

With actual validated measurements, gain/offset proposals are fitted using calibration units only. Nominal and fitted residual MAE and maximum error are measured on the distinct held-out units; worse results remain visible. Coefficients are never applied to firmware and do not grant approval. Pure numerical unit tests use explicitly synthetic points and are not published as measured hardware feedback.

For this delivery, **no physical dataset was supplied**. No calibration coefficient or residual improvement is reported as a real-board result. Physical qualification, temperature/accuracy, mechanical fit, EMC, manufacturing and human engineering approval remain open.

## Automated verification

The targeted command executed the new evaluation tests plus the existing durable lifecycle/worker suite:

```sh
PYTHONPATH=services/engineering .venv-engineering/bin/python -m pytest -q services/engineering/tests/test_evaluation.py services/engineering/tests/test_lifecycle.py services/engineering/tests/test_worker.py
```

**49 tests passed in 11.96 s**: 30 Phase 5 cases and 19 existing lifecycle/worker regressions. Coverage includes native-edit preservation; post-review byte/manifest/status tampering; ZIP traversal/duplicate/unlisted/payload failures; stale revision/image rejection; missing/unsplit/development-board physical data; held-out residual math; actual SQLite deadline-failure/resume/cancel publication rules; existing worker fencing, artifact tamper checks, restart/cancellation and real watchdog subprocess/descendant cleanup.

The deadline test uses a controlled monotonic start value and the real execution/store failure/publication path. Watchdog timeout, parent-death and signal tests execute actual subprocesses. Synthetic integrity fixtures verify hashes/state transitions; they are not substituted for native CAD, electrical or physical test evidence. Ruff checks/formatting pass for the new modules/scripts/tests.

The standalone intake run saved `work/phase5-intake-final.json` in the chat workspace. It intentionally had no completed package acceptance input (`packages.status=not_provided`). The final integrated acceptance/evaluation artifact should be generated against the current full pipeline after all agents' source changes are frozen; it records actual worker/router attempts and verifies the final real-tool archives.

## Reproduction

```sh
npm run engineering:evaluate -- --output dist/engineering/evaluation-intake.json --repeats 3
npm run engineering:evaluate -- --output dist/engineering/evaluation-packages.json --acceptance dist/engineering/phase-3-smoke/RUN/acceptance.json
npm run engineering:package:verify -- path/to/review.zip --revision DESIGN_REVISION --input-hash ACCEPTED_INPUT_HASH --zip-sha256 RECORDED_ARTIFACT_HASH
```

Use a new evidence output file per run. See `engineering/evaluation/README.md` for physical dataset inputs and scope. No publishing or target programming is part of these commands.

## Final integrated acceptance

The [Phases 3–5 acceptance report](phase-3-5-results.md) records the final real two-prompt worker run, exact revision/package hashes and all regression results. Both prototypes passed native, simulation, functional firmware, FreeCAD/CAM and pending-review archive checks. Each has 11 executable requirements passed and one physical requirement pending. The final evaluation passed all 32 benchmark cases/96 assessments and independently audited both ZIPs. Full service regression: 142 tests passed; TypeScript: 77; reference checks: eight. Physical measurements and human approval remain open.
