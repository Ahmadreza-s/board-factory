# STM32 evaluation and release integrity

`intake-v1.json` is benchmark `stm32-intake-v1` revision 1.0.0: 32 explicitly expected English/Persian requests, with eight development cases and 24 held-out prompt cases. It covers the supported family, written/Persian channel counts, explicit answers, swapped ADC pins, fractional acquisition, native geometry limits, missing requirements, contradictory source documents, unsafe peripheral combinations, supported RC choices and unsupported interfaces/power/targets. Copied source instructions remain requirement data and cannot grant tools.

This evaluates bounded deterministic intake, not general circuit design or language-model accuracy. Timing is measured with a monotonic performance counter. Every repetition must return an identical assessment digest, exact expected status/specification, and an executable design only for ready requests. The report records real per-case timing and source/fixture hashes, split counts and false acceptances; no success threshold or runtime is invented. Changes to evaluated source files during measurement abort the benchmark.

```sh
npm run engineering:evaluate -- --output dist/engineering/evaluation-local.json --repeats 3
npm run engineering:evaluate -- --output dist/engineering/evaluation-with-packages.json --acceptance dist/engineering/phase-3-smoke/RUN/acceptance.json
```

Use a new output file for every evaluation. The optional acceptance input audits the actual indexed ZIPs, recorded artifact SHA-256 values, every payload, target-image rebuild evidence and package identities. It records actual worker attempts/durations and router attempts; a failed run cannot be counted as a successful package. Routing rules remain fixed.

## Native edits and pending engineering review

After native checks/export, the executor freezes all electronics files with the accepted input hash, board revision and shared-design hash. Later stages and packaging reject changed, added, missing or linked native files. Regeneration refuses an existing native output directory, preserves operator edits and requires a new isolated attempt/reviewed input revision. It never silently overwrites an external KiCad edit.

The prototype review record is `review/review-record.json`. Its automated checklist verifies complete software requirement coverage, pending physical requirements, zero required native errors, exact firmware rebuild evidence, complete prototype outputs and the mechanical geometry/parts/native-PCB contract. It remains `pending_engineering_review`, with no reviewer or human review timestamp and engineering approval false.

The review record hashes the canonical payload file table and run/attempt/input identity. The final release manifest includes that record's bytes/hash. This binds the record and payload without a circular self-hash. Changing an output and rewriting only the manifest cannot preserve the original review. Mechanical verification is independently bound to the exact design geometry, parts, native PCB hash and derived contract hash. ZIP validation reads members without extracting them, rejects duplicate/traversing/unlisted/linked members, applies bounded uncompressed-size limits and checks every payload length/hash.

```sh
npm run engineering:package:verify -- path/to/review.zip --revision DESIGN_REVISION --input-hash ACCEPTED_INPUT_HASH --zip-sha256 RECORDED_ARTIFACT_HASH
```

Directory verification is also supported. Internal manifest consistency alone is not a signature or proof of author identity; the optional recorded ZIP artifact hash provides the external anchor. The service already pins artifact hashes in its run-scoped SQLite index and refuses changed downloads. A human with full filesystem control can create a new self-consistent bundle; that does not make it the previously indexed artifact or an approved engineering release.

## Physical feedback boundary

No physical custom-board measurements are supplied by the benchmark. Without an explicit dataset, the report preserves `physical_feedback.status=pending`, zero measured units and `coefficients_applied=false`.

`physical-v1.schema.json` describes a later measured custom-PCB dataset. Evaluation requires the exact design and firmware hash, at least two calibration units and one distinct held-out unit, complete same-unit custom-PCB bench records, and at least three input levels per logical ADC channel per unit. A physical unit cannot occur in both splits. Development-board data cannot substitute for custom-PCB evidence.

Each sample identifies a scoped `BenchEvidenceManifest`, its SHA-256, instrument and two observation IDs: `adcN.POINT.raw` (dimensionless ADC count) and `adcN.POINT.voltage` (measured volts). Their numbers, logical channel, board kind, unit serial, design revision and firmware identity must match. Referenced raw files must remain bounded and hash intact; raw JSON capture identities, when present, must also agree. Existing bench validation enforces mandatory tests, numerical limits and calibration/evidence identities.

```sh
npm run engineering:evaluate -- --output dist/engineering/evaluation-measured.json --physical-dataset path/to/dataset.json --design path/to/design.json --firmware path/to/application.bin
```

When valid measured data exist, least-squares gain/offset proposals are fitted using calibration units only. The report evaluates nominal and fitted residuals on the separate held-out units and reports actual MAE and maximum absolute error. It can show worse residuals. Coefficients are never applied to firmware, and the evaluation does not grant engineering approval. Synthetic numerical unit tests validate this math; they are not saved as measured hardware feedback.

## ADC simulation without hardware

Use the accepted `design.json` from an STM32 pilot run or a firmware-only build to evaluate modeled ADC transfer across virtual units.

```sh
npm run engineering:evaluate -- --output dist/engineering/evaluation-simulated.json --simulate-feedback --design path/to/design.json
```

The model sweeps the declared ADC voltage range on each logical channel, including swapped physical inputs. It varies reference voltage, gain, offset and a parabolic midscale residual before quantizing and clamping each sample to a 12-bit code. The report records the virtual observations, transfer assumptions, channel mapping and design identity. The simulation covers static transfer error under illustrative conditions. Manufacturing distributions, noise, settling, temperature behavior and firmware execution are outside this model.

The same numerical fitter used for physical residual evaluation learns from two virtual calibration units. Two independent comparison units have similar offsets and reference voltages. Another two use a shifted reference and offset to show how the same coefficients can increase held-out error. The report compares nominal and fitted MAE and maximum error for the calibration set and both sets of held-out units.

These results appear under `simulated_feedback`. The physical evaluator requires separately measured data with matching scoped evidence. With simulation alone, `physical_feedback` stays `pending` with zero measured units. The reported gain and offset remain unapplied.
