# Protected GitHub Pages preview

> Native/reference guide retained from the previous implementation. Product navigation and public API are defined by the [standalone rewrite plan](../rewrite/plan.md) and [new Lab API](../../services/lab/API.md); former Workbench/Fabrication paths are not application routes.

The preview uses a separate GitHub repository and a separate Pages project URL. Its public files are the sign-in page, the browser unlock code, and encrypted build artifacts. The app decrypts the build locally using one fixed username and password. Those credentials stay outside the deployment repository.

## Build a new release

1. Use a private local file containing exactly two lines. Write `Username: ` followed by the login name and `Password: ` followed by a randomly generated password of at least 20 characters.
2. Build the static app with the preview's base path. Encrypt the result into a new deployment directory.

```sh
NEXT_PUBLIC_BASE_PATH=/board-factory-preview npm run build:pages
node scripts/protected-pages/build.mjs out /path/to/new-deploy /board-factory-preview/ /path/to/login.txt
node scripts/protected-pages/test.mjs /path/to/new-deploy /path/to/login.txt
```

3. Publish the contents of the new deployment directory at the root of the preview repository's Pages source branch. Keep `out/` and the credentials outside that repository. The test also accepts the deployed HTTPS URL in place of the local directory.

The preview uses a per-release salt, PBKDF2, and AES-GCM. It requires a modern browser with Web Crypto, service workers, and gzip decompression. Unlocking is per browser tab. Opening a new tab or restarting the browser worker can require entering the credentials again. GitHub's static host does not run the local FastAPI worker or desktop EDA tools. Access control is a shared credential for the static bundle. Any previously downloaded release remains decryptable with its corresponding credentials.
