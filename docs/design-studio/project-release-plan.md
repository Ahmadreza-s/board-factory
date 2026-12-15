# Project release and reference library acceptance plan

Status: complete. Final local, encrypted-local and published HTTPS acceptance passed. Branch: `deliverables-project-library`.

## Intended behavior

Managers can inspect an exact generated package, acknowledge the source archive, and download five verified project outputs. The local application's canonical export approval remains separate from the protected preview's session-scoped download consent. Neither action constitutes physical testing or engineering approval.

Each supported board also exposes its actual component inventory: quantities per board, the requested number of boards, and exact purchase totals. The imported PDF project remains a source-backed reference until genuine design and verification evidence exists.

## Baseline gaps

The existing protected preview blocks every export approval and native ZIP download. Its snapshot contains inspection views rather than the staged customer packages. The current viewer reports a total part count without an independent batch inventory. The PDF reference project and its source-fact evidence require explicit integration; a document cannot establish an invented BOM or a successful native run.

## Approval and delivery gates

- The existing isolated suite remains the authority for canonical local approval: a named review binds the run input hash, source artifact ID and exact review ZIP SHA-256, with wrong hashes rejected. New acceptance does not approve, reset or otherwise change any actual local project. It inspects the local inventory, reference and locked delivery state read-only.
- The protected preview exposes a staged export candidate with exact project/run/version/revision/attempt identity, source review artifact digest, and five role ZIP identities. A source-client challenge and named consent bind the candidate and the current login session. This receipt never fabricates `LabRun.review.export` or changes canonical engineering state.
- Before consent, role aliases and direct snapshot ZIP paths reject GET, HEAD and Range delivery. Incorrect digest, candidate, input hash, replayed challenge and cross-client consent attempts fail. Ordinary project mutations remain unavailable in the static preview.
- After explicit named consent, all five actual ZIP downloads must match their declared byte counts, SHA-256 values and HTTP identities. ZIP integrity, exact file inventories and member hashes are checked independently; their delivery manifests must identify the consented source archive and preserve pending physical/vendor qualifications.
- Consent must not transfer to another client, run, archive, release or login session. Logout removes access. An unauthenticated request must not expose plaintext packages or credentials.

## Component inventory gates

The independent expected inventory comes from the actual accepted `EngineeringDesign.parts`, excluding explicit mounting-hole references and mounting-hole footprints. Repeated references count once. Purchasing groups use exact MPN, value and footprint identities, with naturally sorted references.

Acceptance checks one, three and ten boards against the actual per-board group counts and aggregate totals. `Board quantity` accepts whole integers from 1 to 10,000 without silently rounding invalid input. Search and CSV export must preserve quantities and identities. Missing or incompatible model data is unavailable/unknown; it must not become a zero or invented BOM. The source model and native files do not change when a batch quantity changes.

## PDF reference gates

The imported project must persist and appear in the project library. Its source facts must name the exact PDF, its SHA-256 and page-level evidence supplied by extraction. The independently supplied source-fact artifact is the oracle for acceptance; the UI is not its own authority.

The reference must identify unverified/missing design details honestly. Without actual native evidence it has no successful design run, manufactured board, verified schematic/PCB/firmware, engineering approval or fabricated component quantities. Any source PDF/report download is checked against its real artifact digest. Native generation and manufacturing downloads remain unavailable for this reference.

## Execution and evidence

`scripts/lab/test-project-release.mjs` will run focused Playwright acceptance against the read-only local inspection flow, an actual encrypted preview served on localhost, and the authenticated encrypted HTTPS release supplied by the integration owner. Only protected-preview session consent is exercised by this runner. It will not change canonical local approvals, build Next.js, generate native jobs, commit, deploy, order parts or program hardware. Reports, downloaded test packages and screenshots use an isolated ignored output directory. Credentials are read from a private file and never printed or included in evidence.

The final English report will record source/release identity, tested origins, project/run/archive IDs and hashes, ZIP/member checks, actual inventory counts, source PDF identity, visible errors, accessibility findings and evidence paths. Pending gates remain pending until observed; passing existing native runs cannot establish an imported reference's missing hardware evidence.

## Implementation sequence

1. Agree stable UI, staged export, worker consent, inventory and PDF reference contracts with their owners.
2. Implement the focused acceptance runner and initial pending status record.
3. Wait for the integration owner's final build, encrypted local preview, and protected release.
4. Run the exact local and protected release journeys, report concrete failures to the owning agent and repeat only affected checks after corrections.
5. Update the English report/status from actual evidence and explicitly freeze the owned acceptance files.
