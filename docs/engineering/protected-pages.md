# Protected GitHub Pages preview

The standalone Design Studio can be published to the separate [`board-factory-preview` Pages site](https://ahmadreza-s.github.io/board-factory-preview/). GitHub serves a public sign-in shell and encrypted files. The browser derives a decryption key after sign-in; the username, password, native designs and API snapshot are absent from the public plaintext files.

This is a frozen preview of real local engineering outputs, with read-only design data and a separate browser-session consent for staged downloads. GitHub Pages does not run the Lab API, EDA applications, workers or an AI provider. Creating projects, saving briefs, generating boards and granting canonical backend export approval require the local Lab. Named browser consent can release only the exact, checked ZIPs staged for that run; it does not change the engine's review record or physical engineering approval.

## Build and encrypt a release

Keep the existing two-line credential file in a private location outside the checkout, static export and deployment repository. Its format is `Username: ` followed by the login name, then `Password: ` followed by a password of 20–256 characters. The scripts read this file directly; never put its values in arguments, environment variables, committed files or logs.

Build the frontend in preview mode with the target Pages base path:

```sh
NEXT_PUBLIC_LAB_PREVIEW=1 NEXT_PUBLIC_BASE_PATH=/board-factory-preview npm run build:pages
```

Capture the selected completed projects from the local API into a private `out/snapshot/` directory. Keep original project/run identities, approval state, preview metadata, hashes and native bytes. The capture produces a route-alias manifest outside `out/`, using the format below. Do not copy an unencrypted snapshot or `out/` into the public deployment repository.

```sh
node scripts/lab/capture-preview.mjs --api http://127.0.0.1:4173/api/lab --output out --manifest /private/path/routes.json --projects ID_1,ID_2,ID_3,ID_4
```

Use the actual project IDs selected for the release. `--api` is the API prefix: through the local frontend it includes `/api/lab`; a direct backend URL uses its own route prefix. If the local API requires its bearer token, supply it through the existing private `BOARD_FACTORY_LAB_TOKEN` environment variable. The capture performs GET requests only, verifies native content against its descriptors and writes a digest report next to the manifest. Its default mode captures inspection files only. Staged native ZIPs require the separate, exact-content authorization described below; neither capture nor staging changes canonical export approval.

Encrypt the completed static export and its captured snapshot into a **new, nonexistent directory** whose parent already exists:

```sh
node scripts/protected-pages/build.mjs out /private/path/new-encrypted-release /board-factory-preview/ /private/path/login.txt /private/path/routes.json
node scripts/protected-pages/test.mjs /private/path/new-encrypted-release /private/path/login.txt /board-factory-preview/
```

The fifth positional argument, `routes.json`, is optional for a static application without an API snapshot. Root and nested site bases are supported; the compiled frontend base path must match the encryption command. The builder rejects existing destinations, destinations inside the real source directory, symbolic links, credentials inside the source, unsafe filenames, invalid aliases and unguarded ZIP files. A failed new release is removed rather than left partially published.

Publish **only the encrypted directory's contents**, including `.nojekyll`, to the preview repository's Pages source branch. Remove files from previous releases when replacing that branch's deployment tree. The allowed public tree contains `index.html`, `404.html`, `gate-login.js`, `gate-session.js`, `gate-worker.js`, `.nojekyll` and `_sealed/*.bin`; it must not contain `_next/`, native CAD files or a plaintext `snapshot/` directory.

After Pages finishes deployment, run the same smoke test against HTTPS:

```sh
node scripts/protected-pages/test.mjs https://ahmadreza-s.github.io/board-factory-preview/ /private/path/login.txt /board-factory-preview/
```

Production build, snapshot capture, publication and remote verification are coordinated release steps. The isolated tests below do not publish or start any engineering job.

## Encrypted API route aliases

The optional private manifest has this shape:

```json
{
  "version": 1,
  "routes": [
    {
      "path": "/api/lab/projects",
      "file": "snapshot/projects.json",
      "status": 200,
      "headers": { "Content-Type": "application/json" }
    }
  ]
}
```

Paths exclude the deployment base. They start with `/api/lab/`; query keys are sorted canonically while duplicate-value order remains significant. Unknown paths and unknown queries return a JSON 404. The worker does not silently substitute another project's response or fall through to an HTML document.

Each file must exist inside the static export. Allowed captured headers are `Content-Type`, `ETag`, `X-Lab-Preview` and `Content-Disposition`. The worker computes the decrypted `Content-Length`, preserves exact file bytes and supports HEAD and a single byte range, including suffix ranges. Preview integrity checks therefore continue to validate the original native files. Redirects, arbitrary response headers, path traversal and duplicate aliases are rejected during packaging.

The manifest and every captured JSON, SVG, GLB, model or other native file are encrypted with the rest of the export. Its readable route list is not published. Authenticated non-GET/HEAD requests receive a read-only JSON 405; unauthenticated resource requests receive 401. Capturing metadata alone does not grant download consent or make an unstaged package available.

## Stage and consent to exact native ZIP downloads

The local staging helper opens the existing Lab database read-only and validates the actual successful run, immutable brief/input, attempt, source review ZIP, release manifest and member hashes. Invoke it only for explicitly authorized run/input/package triples, using a new private destination:

```sh
python3 scripts/lab/stage-preview-exports.py --data /private/path/lab-data --output /private/path/staged-exports --authorize RUN_ID:INPUT_SHA256:REVIEW_ZIP_SHA256
```

Repeat `--authorize` for additional actual runs. The resulting `exports.json` and five role ZIPs stay in private staging. Native KiCad, ngspice evidence, the Altium import handoff, FreeCAD/BOM and test/debug files retain their actual availability limits; for example, an import handoff does not become a validated native Altium design. The stager does not call the engine approval API or write an export-review row.

Pass the explicitly staged files to capture with `--exports`; a reference project without a native run can be included separately through `--document-projects`:

```sh
node scripts/lab/capture-preview.mjs --api http://127.0.0.1:4173/api/lab --output out --manifest /private/path/routes.json --projects ID_1,ID_2,ID_3,ID_4 --exports /private/path/staged-exports/exports.json --document-projects SOURCE_DOCUMENT_PROJECT_ID
```

The capture merges staged packages into the private export and extends its encrypted alias manifest with `export_candidates`. Each candidate binds `project_id`, `project_version`, `run_id`, `design_revision`, `input_hash`, `attempt_id`, and the source review ZIP's `artifact_id`, `sha256` and `bytes`. Its five `downloads` contain `id`, `label`, `status`, `detail`, `path`, `file`, `filename`, `bytes` and `sha256`. Delivery URLs use `/api/lab/runs/RUN/preview-deliverables/ROLE`; canonical `/deliverables` responses and `run.review.export` are unchanged. Source-document projects never acquire invented native artifacts.

The packager validates every ZIP's complete bytes and matching alias. It computes `candidate_sha256` over the normalized candidate, including all five role hashes, paths and descriptions. ZIP signatures are checked independently of filename: a renamed unguarded archive is also refused. Both the API alias and its underlying static snapshot filename are guarded, including encoded path variants, HEAD requests and ranges.

The frontend communicates with the unlocked worker through request-ID-bound replies sent only to the originating client. The receiver checks the responding worker and nonce; legacy MessageChannel requests remain supported for compatibility:

1. `protected-pages:export-status` with `run_id` returns the staged `candidate`, its `candidate_sha256` and a matching session `receipt`, or no receipt.
2. `protected-pages:export-challenge` with `run_id` returns that candidate, fingerprint, an opaque `challenge` and `expires_at`. The challenge expires after two minutes and belongs to the source browser document.
3. `protected-pages:export-consent` requires `challenge`, `reviewer`, literal `consent: true`, `run_id`, `input_hash`, `artifact_id`, source `sha256` and `candidate_sha256`. A reviewer name must contain 2–120 characters without control characters. The worker verifies every binding before consuming the challenge and recording a receipt.

The receipt has `scope: "preview-session"`, a review ID, named reviewer, timestamp, release identity and the exact source/candidate hashes. It always reports `engineering_approved: false` and `physical_testing: "pending"`. It is browser-local download consent, not a canonical engine audit event, hardware qualification or manufacturing sign-off.

Before consent, ZIP GET/HEAD/range requests return 403. Afterwards the worker decrypts and hashes the entire ZIP before serving any bytes, with its exact ETag, filename and `X-Preview-Export-Scope: preview-session`. A changed authenticated payload returns 409 and revokes consent; ciphertext authentication failure returns 503 and also revokes consent. Ordinary HTTP writes remain blocked with 405. A status query for an unstaged historical run returns a null candidate; requesting its challenge or consent returns 404. Missing sign-in returns 401, malformed consent/reviewer returns 422, expired/replayed/stale challenges return 409 and a different source document receives 403.

A receipt survives reloads in the same login session. A pending challenge does not transfer to a different document. Other tabs need their own consent; sign-out, worker restart/update, a new login and session expiry clear it. A new release or any changed candidate fingerprint requires fresh review. People who possess the shared encryption credentials can independently decrypt retained archives; this client-side consent is not a server authorization boundary.

## Session and cryptographic behavior

- Each release has a random 128-bit salt and release identity. PBKDF2-HMAC-SHA-256 uses 600,000 iterations to derive an AES-256-GCM key from the two credentials together. Every file has an independent random 96-bit IV and uses its normalized filename as authenticated additional data. A compression flag is authenticated inside the ciphertext; compression affects storage only.
- The service worker imports a non-extractable browser key. Keys and route maps remain in worker memory, never localStorage, sessionStorage or Cache Storage. Only ciphertext may enter the HTTP cache; decrypted responses use `Cache-Control: no-store` and a no-referrer policy.
- A random, single-use navigation ticket expires after 15 seconds and is removed from the address bar before application scripts execute. Unlocking is per tab. A new tab requires sign-in; page reloads in an unlocked tab retain the session while its worker survives. Sessions expire after four hours, and restarting or updating the worker requires sign-in again.
- Sign-out clears every protected-preview session and pending ticket in this browser's worker, then notifies the preview tabs. A hidden browser-history snapshot is revealed only after the session is rechecked. Other applications on the shared GitHub Pages origin are unaffected.
- The frontend signs out with a correlated worker request `{ "type": "protected-pages:logout" }` and waits for `{ "type": "protected-pages:logged-out" }`, then navigates to the deployment base. The injected session helper also reacts to lock broadcasts and worker replacement.

This is encrypted static distribution with a shared credential, not a server-managed account system. Anyone with the credentials can decrypt and retain the release. Offline password guessing remains possible against downloaded ciphertext, so the existing strong private password matters. Previously downloaded files or releases cannot be revoked by signing out or replacing the site. Modern HTTPS browsers need Web Crypto, service workers and gzip `DecompressionStream`; localhost is supported for testing.

The implementation follows the documented browser behavior for [PBKDF2 and AES key derivation](https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/deriveKey), [service-worker fetch responses](https://developer.mozilla.org/en-US/docs/Web/API/ServiceWorkerGlobalScope/fetch_event) and [HTTP byte ranges](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Range).

## Repeatable verification

```sh
node --test scripts/protected-pages/unit.test.mjs
node scripts/protected-pages/test.mjs
node scripts/protected-pages/test-exports.mjs /private/path/routes.json /private/path/static-export
npx eslint scripts/protected-pages
npx prettier --check scripts/protected-pages docs/engineering/protected-pages.md
```

The no-argument browser test creates disposable credentials and a private fixture, encrypts it, serves only the encrypted release and removes the temporary files afterward. It checks anonymous access, wrong username/password, deep navigation, one-time ticket replay, tab isolation, logout, browser-history restoration, worker restart, exact query aliases, preserved native hashes/headers, gzip, HEAD/ranges, ciphertext tampering, path traversal, blocked mutation and absence of key storage or decrypted caches. Unit tests separately cover real filesystem containment, symlink rejection, output reuse, authenticated filenames, manifest/header validation and explicit five-role consent binding.

`test-exports.mjs` requires actual authorized staged ZIPs, not generated substitutes. It accepts a merged route manifest and static-export directory, or the stager's `exports.json` and its private staging directory. It verifies all actual ZIP CRCs/member paths and byte hashes, creates a disposable encrypted fixture and drives the exact packaged service-worker code in an isolated VM. A controlled clock tests expiry without sleeping. It checks missing/invalid/replayed/cross-document consent, direct-path/alias/HEAD/range gating, same-tab reload scope, changed authenticated bytes, ciphertext tampering, logout/restart/new-login reset and rejection of unguarded ZIP copies. The original source files and backend are never modified. The separate project-release browser acceptance exercises the actual published UI and download flow.

The JSON browser result is written to `dist/protected-pages/acceptance.json`; native-export worker results go to `dist/protected-pages/export-acceptance.json`. Set `PROTECTED_PAGES_REPORT` or `PROTECTED_EXPORT_REPORT` for alternate paths. Reports contain no credential values, navigation tickets or decrypted native contents. Current automated browser qualification uses Chromium; Safari/VoiceOver acceptance is not claimed.

## Recovering an existing browser login

Login waits for the registered worker to activate and respond before enabling submission. Login and session scripts carry the encrypted release ID in their URLs; the worker registration also includes the release ID, so an older page does not retain a cached login handler or an obsolete worker reference after publication. Each request has a fresh random ID and accepts a reply only from its expected worker. No credential is sent over HTTP.

When initialization or sign-in fails, **Reset sign-in** unregisters only this preview's exact scope and reloads the login page. It does not change the password, reset project data, clear another application's registration or grant export consent. Authentication, per-tab unlock, logout, archive checks and canonical review gates keep their existing scope.
