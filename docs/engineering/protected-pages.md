# Protected GitHub Pages preview

The standalone Design Studio can be published to the separate [`board-factory-preview` Pages site](https://ahmadreza-s.github.io/board-factory-preview/). GitHub serves a public sign-in shell and encrypted files. The browser derives a decryption key after sign-in; the username, password, native designs and API snapshot are absent from the public plaintext files.

This is a frozen, read-only preview of real local engineering outputs. GitHub Pages does not run the Lab API, EDA applications, workers or an AI provider. Creating projects, saving briefs, generating boards and granting export approval require the local Lab. An unavailable manufacturing download must remain unavailable in the published preview.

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

Use the four actual project IDs selected for the release. `--api` is the API prefix: through the local frontend it includes `/api/lab`; a direct backend URL uses its own route prefix. If the local API requires its bearer token, supply it through the existing private `BOARD_FACTORY_LAB_TOKEN` environment variable. The capture performs GET requests only, verifies native content against its descriptors and writes a digest report next to the manifest. It does not capture native ZIP downloads or change export approval.

Encrypt the completed static export and its captured snapshot into a **new, nonexistent directory** whose parent already exists:

```sh
node scripts/protected-pages/build.mjs out /private/path/new-encrypted-release /board-factory-preview/ /private/path/login.txt /private/path/routes.json
node scripts/protected-pages/test.mjs /private/path/new-encrypted-release /private/path/login.txt /board-factory-preview/
```

The fifth positional argument, `routes.json`, is optional for a static application without an API snapshot. Root and nested site bases are supported; the compiled frontend base path must match the encryption command. The builder rejects existing destinations, destinations inside the real source directory, symbolic links, credentials inside the source, unsafe filenames and invalid aliases. A failed new release is removed rather than left partially published.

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

The manifest and every captured JSON, SVG, GLB, model or other native file are encrypted with the rest of the export. Its readable route list is not published. Authenticated non-GET/HEAD requests receive a read-only JSON 405; unauthenticated resource requests receive 401. Capturing metadata does not grant an approval or make a withheld package downloadable.

## Session and cryptographic behavior

- Each release has a random 128-bit salt and release identity. PBKDF2-HMAC-SHA-256 uses 600,000 iterations to derive an AES-256-GCM key from the two credentials together. Every file has an independent random 96-bit IV and uses its normalized filename as authenticated additional data. A compression flag is authenticated inside the ciphertext; compression affects storage only.
- The service worker imports a non-extractable browser key. Keys and route maps remain in worker memory, never localStorage, sessionStorage or Cache Storage. Only ciphertext may enter the HTTP cache; decrypted responses use `Cache-Control: no-store` and a no-referrer policy.
- A random, single-use navigation ticket expires after 15 seconds and is removed from the address bar before application scripts execute. Unlocking is per tab. A new tab requires sign-in; page reloads in an unlocked tab retain the session while its worker survives. Sessions expire after four hours, and restarting or updating the worker requires sign-in again.
- Sign-out clears every protected-preview session and pending ticket in this browser's worker, then notifies the preview tabs. A hidden browser-history snapshot is revealed only after the session is rechecked. Other applications on the shared GitHub Pages origin are unaffected.
- The frontend signs out with a MessageChannel message `{ "type": "protected-pages:logout" }` and waits for `{ "type": "protected-pages:logged-out" }`, then navigates to the deployment base. The injected session helper also reacts to lock broadcasts and worker replacement.

This is encrypted static distribution with a shared credential, not a server-managed account system. Anyone with the credentials can decrypt and retain the release. Offline password guessing remains possible against downloaded ciphertext, so the existing strong private password matters. Previously downloaded files or releases cannot be revoked by signing out or replacing the site. Modern HTTPS browsers need Web Crypto, service workers and gzip `DecompressionStream`; localhost is supported for testing.

The implementation follows the documented browser behavior for [PBKDF2 and AES key derivation](https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/deriveKey), [service-worker fetch responses](https://developer.mozilla.org/en-US/docs/Web/API/ServiceWorkerGlobalScope/fetch_event) and [HTTP byte ranges](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Range).

## Repeatable verification

```sh
node --test scripts/protected-pages/unit.test.mjs
node scripts/protected-pages/test.mjs
npx eslint scripts/protected-pages
npx prettier --check scripts/protected-pages docs/engineering/protected-pages.md
```

The no-argument browser test creates disposable credentials and a private fixture, encrypts it, serves only the encrypted release and removes the temporary files afterward. It checks anonymous access, wrong username/password, deep navigation, one-time ticket replay, tab isolation, logout, browser-history restoration, worker restart, exact query aliases, preserved native hashes/headers, gzip, HEAD/ranges, ciphertext tampering, path traversal, blocked mutation and absence of key storage or decrypted caches. Unit tests separately cover real filesystem containment, symlink rejection, output reuse, authenticated filenames and manifest/header validation.

The JSON browser result is written to `dist/protected-pages/acceptance.json`. Set `PROTECTED_PAGES_REPORT` to an alternate report path for isolated and deployed runs. Reports contain no credential values, navigation tickets or decrypted native data. Current automated qualification uses Chromium; Safari/VoiceOver acceptance is not claimed.
