# Releasing

Open-source builds ship as a zip on [GitHub Releases](https://github.com/Femq/habbo-hook/releases) (unpacks to `habbo-hook-extension/` for Load unpacked). The Chrome Web Store listing uses the **same** packaged zip (`dist/builds/habbo-hook-<version>.zip` from `node scripts/build.js`), uploaded privately in the CWS dashboard - not a `.crx`.

## By hand
1. Bump `version` in `manifest.json` and `extVersion` in `core/hook.js`. Add the matching version key and notes array to `patch_notes.json`, then commit and push the file so the extension can fetch current notes from `main`. The release ZIP does not bundle it, and holds only runtime files (no README, docs or scripts).
2. Build: `node scripts/build.js` → `dist/builds/habbo-hook-<version>.zip`. This is a local candidate; test it before uploading, including that the matching patch notes appear in Scripter.
3. Publish the zip on GitHub Releases, and (when shipping to CWS) upload that same zip in the Web Store dashboard:
   ```
   gh release create v<version> dist/builds/habbo-hook-<version>.zip --title "Habbo Hook <version>" --notes "What changed"
   ```

## Automatically on every tag
Pushing a `v*` tag can build the zip and create the release. Adding the workflow file needs a token with the `workflow` scope:

```
gh auth refresh -s workflow
```

Save the file below as `.github/workflows/release.yml`, commit and push. Then `git tag v<version> && git push origin v<version>` publishes the release. The workflow refuses a tag that does not match `manifest.json`.

```yaml
name: Release
on:
  push:
    tags: ['v*']
permissions:
  contents: write
jobs:
  release:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - name: Check the tag matches manifest.json
        run: |
          v=$(node -p "require('./manifest.json').version")
          [ "v$v" = "${GITHUB_REF_NAME}" ] || { echo "tag ${GITHUB_REF_NAME} does not match manifest version $v"; exit 1; }
      - run: node scripts/build.js
      - name: Create the release
        env:
          GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
        run: |
          v=${GITHUB_REF_NAME#v}
          gh release create "${GITHUB_REF_NAME}" "dist/builds/habbo-hook-${v}.zip" --title "Habbo Hook ${v}" --generate-notes
```

## Self-hosting / CRX (optional)

Keep shipping the zip. A `.crx` is only useful for enterprise policy installs or a custom update server-not for GitHub Releases or the Chrome Web Store upload. Modern Chrome largely blocks sideloading arbitrary CRX outside the Web Store.

If you still need one: pack the built `habbo-hook-extension/` folder with a persistent `.pem` so the extension ID stays stable (`chrome.exe --pack-extension=... --pack-extension-key=...`, or the `crx` npm package). Never commit the `.pem`. Self-signed CRX IDs differ from the Chrome Web Store ID.
