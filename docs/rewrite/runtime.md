# Standalone runtime and operation

The rewritten product consists of a Next.js browser application, a same-origin web proxy, the `lab_app` project service and a separate durable native worker. The default launch commands manage these processes together. The old Workbench API is not mounted.

## Local setup

Run commands from the repository root. On the validated Apple Silicon macOS host, install Node.js 22+, Homebrew and Python 3.12, then run:

```sh
npm ci
npm run setup
npm run engineering:bootstrap
npm run engineering:doctor
npm run lab:library
npm run dev
```

Development opens at `http://127.0.0.1:3000/`. For the compiled runtime, run `npm run build`, then `npm start`, and open `http://127.0.0.1:4173/`. The macOS command launcher uses the production stack. Close its terminal or interrupt the launch command to stop managed processes. The web server starts only after the API and a live worker heartbeat are ready. A failed child shuts down the stack; cancellation and process recovery remain visible in persisted jobs.

`npm run lab:library` downloads an exact ChilaBoard CSV and GPL license, verifies both SHA-256 digests, stores source metadata in `.tools/chilaboard/`, and updates only its catalog path/hash keys in `.env`. Existing unrelated environment values are retained. Restart the application after changing configuration. The catalog is read-only evidence for candidate discovery.

## Persistent storage and backup

`BOARD_FACTORY_LAB_DATA` defaults to the absolute repository `dist/lab` directory. Project revisions, reviewed plans and native run links are stored in its database; snapshots, queue/checkpoints, attempt products and worker heartbeat files live beneath it. The internal engine uses the same root's `engine/` directory. Historical `dist/engineering/service` jobs are not automatically imported.

Back up the entire Lab data directory while API and workers are stopped, or use an SQLite-aware consistent snapshot plus its matching run directories. Preserve relative paths and every frozen input/artifact. Merely copying a database while replacing native files does not preserve valid evidence. Do not put the data directory under `out/`: production builds deliberately replace the complete exported web tree.

Project IDs are used in `/?project=<id>`; the app ships one published page and keeps project state in the service. Browser reloads do not discard briefs or accepted jobs. Run identity includes the original brief version and input hash; later edits require a new plan and generation approval. Source drift is a conflict rather than silent continuation.

## Separate process management

```sh
npm run lab:api
npm run lab:worker
npm run start:web
```

These are alternatives to the combined launcher. The API binds to `127.0.0.1:8765` by default; `BOARD_FACTORY_LAB_PORT` changes that port. Set `BOARD_FACTORY_LAB_URL` to the same root backend address for the web proxy. Every API/worker instance must use the same `BOARD_FACTORY_LAB_DATA`. Python uses `PYTHONPATH=services/lab:services/engineering`; the provided commands set it automatically.

`BOARD_FACTORY_LAB_TOKEN`, if configured, authenticates backend requests. The web proxy keeps the bearer token on the server. `BOARD_FACTORY_LAB_ALLOWED_HOSTS` and `BOARD_FACTORY_LAB_ALLOWED_ORIGINS` apply to direct API access. Source text and prompt data cannot install skills or supply executable commands.

## Shared native host

This is a shared-operator application, not a multi-tenant identity service. A functioning deployment needs the native toolchain, persistent writable storage and the API/worker on a trusted host. Static hosting only renders the shell; it cannot execute CAD, simulation or firmware builds.

For a public reverse proxy or external web binding, configure an exact HTTPS `BOARD_FACTORY_PUBLIC_ORIGIN`, `BOARD_FACTORY_BIND`, a private `BOARD_FACTORY_LAB_TOKEN`, and `BOARD_FACTORY_LAB_LOGIN_USER` / `BOARD_FACTORY_LAB_LOGIN_PASSWORD` (at least 20 characters). The server refuses an external bind without these settings. Put the web server behind a TLS reverse proxy; keep the backend on loopback. The shared sign-in protects the complete web/API surface and never exposes the backend token. Do not reuse a vendor/provider password for this local operator account.

Native generation consent and digest-bound export approval still apply after sign-in. They authorize software actions and downloads; physical testing, engineering sign-off and licensed-native validation stay separate.

## Optional services and validation

The default local planner does not need a cloud account. To enable optional OpenAI planning, first install `services/engineering/requirements-openai.txt` into `.venv-engineering`, then configure `OPENAI_API_KEY` and `BOARD_FACTORY_ENGINEERING_OPENAI_MODEL`. Restart the service after changing its environment. Mouser observations require `BOARD_FACTORY_MOUSER_API_KEY`; there are no purchase/cart calls. The ChilaBoard installer configures `BOARD_FACTORY_CHILABOARD_CSV` and `BOARD_FACTORY_CHILABOARD_SHA256`. Missing optional services return a visible availability message and do not block the verified offline native path.

Refer to [API contracts](../../services/lab/API.md), [the implementation plan](plan.md), [phase status](roadmap.md) and [acceptance results](results.md). Current setup qualifies local software execution. Deployment to a particular remote native host, vendor accounts and physical prototypes require their actual environment and evidence.
