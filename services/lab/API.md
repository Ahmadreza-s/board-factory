# Standalone lab API

ASGI: `lab_app.api:create_app` (factory). Worker: `python -m lab_app.worker [--once]`.
Set `PYTHONPATH=services/lab:services/engineering`. `BOARD_FACTORY_LAB_DATA` defaults to `dist/lab`; native queue/checkpoints/snapshots live under its `engine/` directory. Existing workbench history is never automatically imported.

All direct paths below are mounted by the same-origin web BFF at `/api/lab`. The canonical Pydantic contract is in `lab_app/models.py`; `python scripts/lab/export_contracts.py` regenerates `engineering/contracts/lab.schema.json` and `src/lab/contracts.generated.ts`. Add `--check` to verify the generated files without changing them.

- `GET /health`: `{status:"ready", app:"ONYXUN Electronics Lab", version:"2.0.0"}`.
- `GET /capabilities`: provider/worker/tool/profile state, with explicit pending vendor/physical qualification. Its canonical `integrations: IntegrationCapability[]` lists `knowledge`, `semantic-retrieval`, `ads`, `ltspice`, and `chilaboard`; each item has `id`, `label`, `state`, `scope`, `setup`, and `native_verified:false`. States distinguish available exact/lexical CLI retrieval, per-invocation semantic setup, ADS license verification, pending LTspice external traces and optional catalog configuration. Discovery never executes optional tools or claims their native verification. A catalog is `configured_unverified` only when its server-configured file exists within the size bound; the catalog payload is not read until an actual search. It never exposes tokens or configured filesystem paths.
- `GET /skills`: the reviewed `stm32-sensor-control` manifest as a one-item `SkillManifest[]`, with its version, description, bounded tool permissions and engineering pre/postconditions. Manifest verification is mandatory; altered/unavailable capabilities return `503`. The historical fixed reference skill is not a public product capability.
- `GET /projects`: `ProjectSummary[]` with id/title/version/created_at/updated_at/state/latest_run_id.
- `POST /projects`: `{title, request:{prompt,answers:{},documents:[]}}` -> `Project`.
- `GET /projects/{id}`: summary plus `request`, `assessment|null`, `plan|null`, `runs:LabRun[]`.
- `PATCH /projects/{id}`: `{version:<expected>, title, request:<complete PromptRequest>}` -> a new immutable brief version, clearing cached assessment/plan. Existing runs retain their exact version.
- `GET /projects/{id}/revisions`: immutable brief snapshots in descending version order.
- `POST /projects/{id}/assess {}`: existing strict `PromptAssessment`.
- `POST /projects/{id}/plan {mode:"local"|"openai",timeout_seconds?:900}`: `LabPlan {id,project_id,version,input_hash|null,design_revision|null,actions,timeout_seconds,assessment,agent_plan,created_at}`. Missing/unsupported requirements produce a blocked advisory plan; cannot execute it. Local mode works without external providers; explicitly selecting an unconfigured provider returns `503`.
- `POST /projects/{id}/runs`: `{version,input_hash,reviewer,brief:true,parts:true,changes:true,timeout_seconds?:900}` plus optional `Idempotency-Key` -> `LabRun`. The server reassesses the frozen brief and checks the current plan/input hash. All project links and native acceptance are committed in one queue transaction.
- `GET /runs/{id}`: `LabRun`, the engine run contract plus `project_id` and `project_version`.
- `GET /runs/{id}/brief` and `/plan`: the original immutable `ProjectRevision` and `LabPlan` accepted for that run, including after the project is revised.
- `GET /runs/{id}/events?after=0`: `RunEvent[]`.
- `POST /runs/{id}/cancel {}` or `/resume {}` -> `LabRun`. Resume keeps the original immutable source/version and produces a new isolated attempt.
- `POST /runs/{id}/export-review`: `{reviewer,input_hash,artifact_id,sha256}` -> `LabRun`. Approval must identify the current successful native ZIP. This is export authorization, not engineering/physical certification.
- `GET /runs/{id}/deliverables`: `{run_id,design_revision,package_sha256,engineering_approved:false,physical_testing:"pending",roles:[{id,label,status,detail,download_path,filename}]}`. Role IDs: `design`, `simulate`, `schematic`, `boq-bom`, `test-debug`. Native MATLAB/Altium status is `partial` until actual licensed evidence exists.
- `GET /runs/{id}/deliverables/{role}`: a verified role ZIP from the exact export-approved native package, with a quoted SHA-256 `ETag`.
- `GET /runs/{id}/artifacts/{artifact_id}`: indexed, hash-checked artifact; reports/previews readable before export, native deliverables remain locked until exact approval.
- `GET /runs/{id}/previews`: `LabPreviews {run_id,project_id,project_version,design_revision,previews:[{kind,title,available,download_path,sha256,bytes,media_type,inspection_only:true}]}`. Kinds are `schematic`, `pcb`, and `mechanical`. Unavailable previews have no download path. Mechanical inspection shows the actual native enclosure tray, not an assembled board rendering.
- `GET /runs/{id}/previews/{kind}`: allowlisted current-attempt KiCad SVG or FreeCAD tray STL, bounded to 12 MiB and checked against its indexed hash and byte count. The response includes a quoted SHA-256 `ETag`, `X-Lab-Preview: inspection-only`, and its native media type. Inspection is available before package approval and never unlocks arbitrary native artifacts or manufacturing exports.
- `POST /runs/{id}/supplier-bom?boards=1`: optional exact-MPN, read-only supplier observations.
- `GET /library/candidates?q=...&kind=symbol|footprint&limit=20`: read-only candidate search in a server-configured, reviewed local ChilaBoard CSV. Returns `status:"candidates_only"`, source filename/SHA-256/encoding and line-backed results; `controlled_library_changed` is always `false`. Configure `BOARD_FACTORY_CHILABOARD_CSV` and optionally require its exact `BOARD_FACTORY_CHILABOARD_SHA256`. The catalog is limited to 20 MiB. Missing catalogs return `503`; candidates never enter the controlled design library automatically.

Every run path rejects engine jobs not linked to a lab project. There is no bare `/runs`, `/intake`, fixture, catalog, inverter or legacy workbench API. Native planning and execution use the reviewed library, never commands from prompt/source text.

`BOARD_FACTORY_LAB_TOKEN` enables constant-time bearer authentication for the backend; the BFF forwards it server-side. It is never a browser credential. `BOARD_FACTORY_LAB_ALLOWED_HOSTS` and `BOARD_FACTORY_LAB_ALLOWED_ORIGINS` configure host/origin boundaries. Non-loopback allowed hosts require a token. Request bodies are bounded to 2 MiB.

`POST /projects` returns `201` on creation and `200` for an identical `Idempotency-Key` retry. Run acceptance returns `202` for a new run and `200` for its identical retry. Keys are bounded ASCII identifiers; reusing a key for different input or a different reviewer returns `409`. Brief edits require the current integer `version`; stale edits, stale plans, changed engineering sources and mismatched approvals return `409`. Unchanged saves retain the current version and plan. Generation consent fields require the actual JSON Boolean `true`; numbers, strings and false values return `422`.

Source documents are bounded text/Markdown/JSON extracts inside `PromptRequest.documents`. They are evidence rather than executable instructions. There is no claimed native PDF parser, licensed MATLAB/Simulink output, native Altium generation or completed physical testing in the default open-source path.
