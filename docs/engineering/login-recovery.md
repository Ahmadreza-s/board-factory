# Protected preview login recovery

Verified 2026-12-16 (Asia/Tehran). Status: complete and published.

The existing in-app browser reproduced a sign-in request that waited until timeout. Fresh Chromium and WebKit profiles accepted the same credentials. The old login enabled submission once it held a service-worker reference, without verifying that the worker would answer. Login and session helper URLs also remained unversioned across deployments.

Login now waits for worker activation and a successful handshake. Requests use a random correlation ID and accept a reply only from the expected worker; replies go only to the originating client. Login, worker and session assets include the release identity in their URLs. A scoped Reset sign-in action is available after initialization or login errors. It reloads this preview registration without changing credentials or project data. Legacy MessageChannel callers remain supported.

The live existing user tab was refreshed, authenticated with the existing credentials and visibly loaded all five saved projects. It was left open inside the studio. The corrected release is preview commit `3a8842c80408cdea8db33ff90b686161085dbbd4`. Implementation changes are `78707fc`, `ca04cf4` and `03a056b`.

Validation: 72 TypeScript tests, four protected policy/build unit suites, full local protected download/inventory/reference acceptance, fresh Chromium HTTPS security/session tests and WebKit HTTPS authentication with five loaded projects all passed. Exact evidence identities are recorded in [login-recovery.json](login-recovery.json). Encryption, per-tab unlock, credential handling and exact-package download consent retain their existing scope.
