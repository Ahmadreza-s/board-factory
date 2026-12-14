> Historical pre-rewrite document. Current product: [standalone plan](../plan.md) and [runtime](../runtime.md). Commands and UI names below describe the archived implementation.

# Local engineering service

Phases 1 and 2 add a local companion to the existing Next.js workbench. FastAPI accepts validated engineering models, SQLite owns the queue, a separate Python worker executes reviewed skills, and LangGraph writes persistent per-attempt checkpoints. One skill executes the original fixed reference; another synthesizes new boards in the reviewed STM32 sensor/control family.

## Setup and start

The validated host is Apple Silicon macOS with Python 3.12 and the Phase 0 toolchain. The process supervisor uses POSIX process groups; Windows execution is not supported by this phase.

```sh
npm ci
npm run engineering:setup
npm run engineering:bootstrap-routing
npm run engineering:doctor
npm run engineering:dev
```

Open `http://127.0.0.1:3000/fabrication/`. **Design an STM32 sensor board** checks a Persian/English brief, exposes blocking questions and unsupported requests, and creates a new design run after requirements review. **Engineering execution** offers history, progress, cancellation/resume, events, native SVG previews and checked downloads, plus the original reference command. These runs are separate from the active browser project. The Node server proxies `/api/engineering/` to the companion.

`engineering:dev` starts the web server, companion API on `127.0.0.1:8765`, and an independent worker process. To operate them separately, use `npm run dev`, `npm run engineering:api`, and `npm run engineering:worker` in separate terminals. `npm run engineering:worker -- --once` claims at most one available job. Restarting only the API does not stop accepted work. A graceful worker shutdown requeues its interrupted attempt; an abrupt death is recovered after lease expiry, subject to the three-attempt budget.

`BOARD_FACTORY_ENGINEERING_URL` configures the Node proxy's loopback backend. `BOARD_FACTORY_ENGINEERING_DATA` selects an absolute persistent data directory for both Python processes. The default is `dist/engineering/service/`; it is ignored by Git. Changing that directory selects a different queue. Environment variables must be present in each process; the launcher does not implicitly load `.env`.

## Contracts and migrated fixture

`board_engineering/models.py` is the canonical Pydantic contract. It represents requirements with units and acceptance methods, evidence, multipin parts, nets, geometry, placements, mounting holes, firmware pins and memory, lifecycle records and skill outputs. Python validators additionally enforce referential integrity and pin/net/firmware consistency.

```sh
npm run engineering:contracts
npm run engineering:contracts:check
```

These commands generate/check JSON Schema, the migrated native fixture, skill input/output schemas, and browser TypeScript types. The browser uses the same JSON Schema through Ajv for structural validation. Relational engineering checks remain authoritative in Python; TypeScript interfaces alone are not validation.

The fixture has 36 placed parts, all 32 MCU package pins, four copper layers, four mounting holes and six firmware signals. Repeated native pads sharing one pin number are imported as a single electrical terminal. Unknown symbol IDs and electrical pin types are explicit. The native source remains the authority for curved board outlines. Geometry uses millimetres, a lower-left origin, X right and Y up; the KiCad transform is recorded.

The reference skill still accepts only its exact fixture. The Phase 2 `stm32-sensor-control` skill accepts models synthesized from the supported prompt family and rechecks the brief/model relationship at acceptance and in the frozen worker. A modified client draft receives HTTP 422. It cannot be paired with stale native files.

## Supported prompt synthesis

`engineering/pilot-profile.json` freezes the family: STM32F030K6T6TR/LQFP32, regulated 5 V input and 3.3 V MCP1700 rail, 1–2 single-ended analog channels within 0–3.0 V, reviewed RC combinations, 100 kHz I2C, UART, SWD, status LED and one logic output. Board dimensions range from 80–100 by 55–75 mm. Exact MPNs, symbol/pad mappings and source references are in the hash-locked `engineering/library/v1/` collection. The collection retains its KiCad library attribution and license.

The bilingual intake deliberately uses a bounded parser and controlled templates, without an inference service. It requires the power input, analog range and nominal cutoff. Other defaults are identified as profile assumptions. Numeric/source conflicts require explicit answers. Unknown packages, recognized unsupported interfaces, invalid pin functions and conflicts cannot create a ready design. Review the normalized requirements; this is not unrestricted natural-language circuit interpretation.

Examples:

```text
Design an STM32F030K6 sensor and control board with a regulated 5 V supply,
1 analog input from 0 to 3.0 V, a nominal filter cutoff of 160 Hz,
I2C at 100 kHz, UART at 9600 baud, SWD and one logic control output.
Board size 80 x 55 mm.
```

```text
یک برد STM32F030K6 با تغذیه ۵ ولت، ۲ ورودی آنالوگ از ۰ تا ۳٫۰ ولت،
فیلتر با فرکانس قطع ۱۶۰۰ هرتز، I2C با فرکانس ۱۰۰ کیلوهرتز،
سریال ۱۱۵۲۰۰ baud و SWD. ابعاد ۹۰ x ۶۵ میلی‌متر. control=PB1
```

Supported nominal cutoffs from the reviewed R/C combinations are approximately 159.155, 338.628, 1591.549, 3386.275 and 15915.494 Hz (some combinations coincide). Intake reports exact available choices when a requested target cannot meet its nominal tolerance. Component/source tolerance sweeps are reported separately. This profile does not qualify anti-alias filtering or absolute analog accuracy.

Each pilot also runs a sample-and-hold transient in ngspice for both input directions at every modeled RC/source corner. It uses the ADC switch and hold-capacitance bounds from [ST DS9773 Rev 5](https://www.st.com/resource/en/datasheet/stm32f030k6.pdf#page=67), a settled input filter, the opposite rail on the hold capacitor, and a 239.5-cycle aperture at 14 MHz. The verifier compares ngspice with an independent two-capacitor solution and reports whether the worst error exceeds half an LSB. This advisory exposes sensitivity to the accepted RC selection. The I2C model also sweeps 50, 100, 200 and 400 pF and flags loads outside the supported 100 pF envelope. See `simulation/verification.json` and the archived decks and logs.

`POST /intake` accepts `PromptRequest`: `prompt`, optional strict numeric `answers`, optional `pin_assignments` within answers, and up to five uniquely identified source-text documents. It returns `ready`, `needs_clarification` or `unsupported`, source spans, questions, decisions, normalized specification and an optional shared design. `GET /pilot-profile` returns the reviewed envelope and an example. Text documents are requirement evidence and cannot replace device pin tables, install a skill or select executable arguments.

When ready, use that `RunCreate` with `skill_id: "stm32-sensor-control"`, the returned `design`, and the same `prompt_request` to request a review plan. The API independently regenerates and validates the expected model. Worker stages cover validation, tool preflight, synthesis, engineering rules, native design and routing, analog simulation, firmware, and mechanics with CAM readback. Every output is bound to the accepted input hash and design revision.

Native authoring uses the pinned KiCad 10.0.8 bundled Python adapter. The SHA-256-verified Freerouting 2.6.0 native CLI needs no Java installation. The unrouted board is checked first, then at most three routing attempts use 32/64/128 passes. Each starts from the same unrouted baseline, keeps its candidate and findings, and reruns native checks without reducing clearances. Netlist/model readback, manufacturing exports and numerical/build checks use the accepted candidate. Exhaustion fails the run. Dependency hashes record which outputs a geometry, pin, requirement or component change invalidates.

BF3 firmware now implements calibrated/nominal ADC scaling, an interrupt-driven 1 ms clock with fractional scheduling, bounded UART commands, single-master I2C register reads and an explicitly commanded logic output with a renewable 1000 ms lease. Startup/reset/faults default control low. A transport-budget rule and bounded TX queue prevent silent throughput loss; oversubscription is a fault. The generic I2C transport does not decode an arbitrary sensor. Calibration is RAM-only and its default 3.3 V reference is nominal. See the [complete protocol and firmware boundaries](../../../engineering/pilot-firmware/README.md).

The firmware stage executes the same portable C source under AddressSanitizer/UBSan using the installed Clang `cc`, cross-builds the exact target in two clean directories, requires byte-identical ELF/BIN/HEX images, independently reads HEX back to BIN, and verifies CPU/vectors/RAM/compiler stack bounds. The build remains on the pinned Arm GCC/libopencm3 toolchain. Generated `bench/` includes the revision-bound connector/test-point map, operator bring-up instructions and separate empty development-board/custom-PCB records. It never programs a target or supplies physical measurements.

`npm run engineering:firmware -- --output <new-empty-directory>` runs just the firmware/bench path; `--dual --swap-adc --rate 37` exercises reversed physical ADC assignment, PB1 control and fractional timing. `npm run engineering:bench:validate -- --design <design.json> --firmware <application.bin> --record <record.json>` checks a measured record against its exact model/image, mandatory tests and unmodified numerical criteria. Non-pending entries need instruments and local evidence files with matching hashes. A completed development-board record cannot stand in for custom-PCB assembly evidence. These records are external operator evidence; generation/report physical status stays pending. Phase 4 now generates native FreeCAD enclosure/source/assembly and tray/lid/board STEP/STL with independent reimport, clearance and CAM checks; actual mechanical fit remains pending. Phase 5 freezes native products, rejects external-edit conflicts and binds a pending engineering-review record to the final payload manifest.

## Lifecycle API

The companion exposes OpenAPI at `http://127.0.0.1:8765/docs`. Routes below are relative to that origin; the workbench uses the `/api/engineering` prefix.

- `GET /health`, `/contracts`, `/skills` and `/fixtures/stm32f030k6-reference` describe capabilities and the current fixture.
- `GET /pilot-profile` and `POST /intake` expose the supported family and source-backed requirements assessment.
- `POST /agent-plans?mode=local` provides advisory requirements, hardware, and verification reports. Select `mode=openai` explicitly to rank normalized facts using the configured provider.
- `GET /specialty-simulators` detects Simulink, Simscape Electrical, and ADS executables. Native evidence comes from the specialty reference runner.
- `POST /reviews/plan` validates both the reference and the pilot request and returns its input hash, design revision, and proposed actions. `POST /reviews/runs` records generation approval before queueing work. `Idempotency-Key` returns an existing run for identical inputs and reviewer (200). A new accepted run returns 202.
- `POST /runs` returns 409 for valid unreviewed requests. Use the reviewed generation endpoint.
- `GET /runs` lists recent runs; `GET /runs/{id}` returns status, attempts, results and artifact records.
- `GET /runs/{id}/events?after=SEQUENCE&limit=200` provides a persisted cursor-based event log.
- `POST /runs/{id}/cancel` cancels queued work immediately or requests bounded cancellation of running work. A cancellation racing publication wins.
- `POST /runs/{id}/resume` queues a fresh isolated attempt with the original inputs. Only failed/cancelled runs with remaining attempts can resume. Success cannot be resumed or changed in place.
- `GET /runs/{id}/checkpoints` shows checkpoint identity, completed stages and input binding for each attempt.
- `GET /runs/{id}/artifacts` lists evidence; `GET /runs/{id}/artifacts/{artifact_id}` verifies bytes and SHA-256 before sending an attachment. Paths are not supplied by clients.
- `POST /runs/{id}/export-review` records export approval against the current successful attempt, input hash, exact review ZIP, and its SHA-256. A changed package fails the integrity check.
- `POST /runs/{id}/supplier-bom?boards=1` requests transient Mouser observations for a successful reviewed STM32 pilot. Only manufacturer part numbers reach the supplier. Results stay outside the run record and release package.

Both execution buttons in Fabrication use the reviewed path. Readable reports and native SVG previews are available while native files, firmware, and manufacturing downloads await export approval. A historical run created without a generation record keeps its evidence and requires a new reviewed run for export. Operator names are local workflow annotations. Physical testing and engineering approval have their own acceptance records.

Example using the installed environment:

```python
import httpx

api = httpx.Client(base_url="http://127.0.0.1:8765")
design = api.get("/fixtures/stm32f030k6-reference").raise_for_status().json()
draft = {"skill_id": "stm32-reference-verify", "design": design, "timeout_seconds": 900}
plan = api.post("/reviews/plan", json=draft).raise_for_status().json()
run = (
    api.post(
        "/reviews/runs",
        headers={"Idempotency-Key": "my-reference-check"},
        json={
            "run": draft,
            "input_hash": plan["input_hash"],
            "reviewer": input("Operator name after reviewing the plan: "),
            "brief": True,
            "parts": True,
            "changes": True,
        },
    )
    .raise_for_status()
    .json()
)
print(api.get("/runs/" + run["id"]).json())
```

## Ownership, recovery and evidence

`jobs.sqlite3` persists accepted jobs, attempts, lease ownership, events and artifact records. `checkpoints.sqlite3` persists LangGraph state. Local SQLite uses WAL and transactional claims. Default leases last 15 seconds and the executing worker renews ownership at least once per second while a stage runs. Another worker cannot claim a live attempt. Expired ownership is fenced: stale heartbeats, progress writes and publication fail.

Inputs under `runs/{run_id}/inputs/` include the canonical request, reviewed skill manifest, native reference, scripts, service source and dependency locks, with hashes. Every stage rechecks the snapshot. A different live executor revision fails with a request to restore that revision or create a new run. Every attempt has its own output directory and checkpoint identity. Results cannot be borrowed from an abandoned attempt.

Recovery deliberately replays the reviewed fixture in a new attempt from its frozen inputs. Checkpoints retain completed-stage evidence and audit state; they are not a guarantee of resuming a native CAD process halfway through an export. There is no exactly-once execution claim. Graceful shutdown or expired leases quarantine partial outputs and preserve the original accepted job. Failed and cancelled attempts retain their logs; abandoned files remain on disk without becoming published artifacts.

The default per-attempt deadline is 900 seconds, with a maximum of 3600. Each stage also has a 360-second ceiling and the individual Phase 0 subprocess limits. A watchdog owns the payload process group and uses a worker-liveness pipe. Timeout, cancellation, SIGTERM or worker SIGKILL stops CAD/compiler descendants. Core dumps are disabled and individual files are capped at 512 MiB. This reviewed-script boundary is not a sandbox for arbitrary generated Python or C.

Successful outputs include source/native files, native checks, actual SPICE results, target firmware, FreeCAD models, requirement coverage, logs, the accepted input bundle and a revision/attempt/hash manifest. `review.zip` is a downloadable review package. A hash failure blocks retrieval of altered artifacts. The service never marks engineering approval true; physical bring-up remains pending and native warnings remain visible.

Keep the data directory when restarting or upgrading. To back it up, stop the API and workers, then copy the entire directory including both SQLite databases and any WAL files. A multiuser deployment, shared filesystem workers, authentication and arbitrary-code isolation need a separate deployment design; this phase binds to loopback.

## Verification

```sh
npm run test:engineering-service
npm run test:engineering
npm run engineering:contracts:check
npm run engineering:smoke
npm run engineering:smoke:pilot
npm run check
npm run build
npm run test:engineering-ui
```

The real-tool smoke command creates a new directory under `dist/engineering/phase-1-smoke/`. It restarts actual HTTP service processes, kills an owning worker, waits for recovery, runs all four engineering tool paths, verifies every ZIP manifest entry, and checks missing-tool failure and resume/cancel behavior. It never contacts or programs a physical board.

To additionally exercise successful progress and an actual package download in Chromium, point `BOARD_FACTORY_ENGINEERING_TEST_DATA` at a completed smoke directory before running `test:engineering-ui`. Browser tests add their own queued/cancelled runs to that test queue. `BOARD_FACTORY_SCREENSHOTS` saves optional screenshots. Tests start their own loopback API and web server on temporary ports.

The pilot smoke command creates `dist/engineering/phase-3-smoke/{id}/`. It exercises actual HTTP intake and two independent prompt-generated boards, verifies every ZIP payload hash, host-test and target/rebuild evidence, distinct empty physical records and 11 executable requirement passes, and checks that deliberate opens and a power short fail native KiCad checks. It also runs an analog-only 3386 Hz design to verify that an ADC settling warning is reported for a supported filter choice. The browser test additionally exercises clarification, unsupported USB, a reserved SWD conflict, draft download, native preview and synthesis-run acceptance. Native reports retain KiCad's default disabled editor/style checks, and explicitly excluded findings or disabled required checks are rejected.

## Evaluation and prototype package integrity

`npm run engineering:evaluate -- --output <new-file> --acceptance <pilot-acceptance.json>` runs 32 versioned bilingual cases and optionally audits actual prototype ZIPs, payload hashes, successful worker durations and routing attempts. `npm run engineering:package:verify -- <review.zip> --revision <revision> --input-hash <hash> --zip-sha256 <indexed-sha>` verifies the package independently. See the [evaluation guide](../../../engineering/evaluation/README.md) for exact schema, native edit guards, pending human-review semantics and measured physical-feedback requirements. No supplied physical dataset means zero measured units and pending feedback; residual coefficients are never applied automatically.

The [integrated report](../../engineering/phase-3-5-results.md) records actual final software/native/browser evidence and open physical items.
