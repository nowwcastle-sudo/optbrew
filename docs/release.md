# optbrew 1.3.0 release checklist

1. Review the intended source revision, version metadata, and changelog.
   Use Node.js 22.4+ and Python 3.11 with `requirements-dev.txt` installed.
2. Run the full suite on Linux and Windows with Chrome available. Check both
   test phases, scan for secrets, and validate the two portable manifests.

   ```sh
   npm test -- --test-reporter=spec > optbrew-test.log 2>&1
   node scripts/check-skips.mjs optbrew-test.log
   npm run scan-secrets
   python scripts/validate-plugin.py --schema docs/validation/plugin.schema.json --manifest plugin.json
   python scripts/validate-plugin.py --schema docs/validation/plugin.schema.json --manifest .codex-plugin/plugin.json
   ```

3. Build and verify both local release artifacts from a fresh, clean checkout of the exact candidate SHA with `core.autocrlf=false` (or equivalent canonical Git blob bytes). Ordinary Windows development checkouts may convert LF to CRLF; successful builds from those checkouts are not interchangeable with the release artifacts. Verify archive identity against the canonical checkout and use the same exact artifact for operational evidence. The PR CI still deliberately tests Windows with `core.autocrlf=true` for compatibility.

   ```sh
   npm run build-release -- --out dist
   npm pack --ignore-scripts --pack-destination dist
   npm run verify-release -- --dist dist
   ```

   Record the archive SHA-256 hashes and `status: "valid"`. The verifier checks
   archive membership and checkout bytes. Also confirm CLI startup by running
   `node bin/optbrew.mjs --version` from the unpacked ZIP and npm package.
4. Exercise fresh managed installs from both artifacts and link/copy strategies in isolated homes. Check `doctor` registration and `runtime_ok`, launch the bundled CLI and run a no-Google test audit, confirm discovery in a fresh host session, and remove the test installation
   with `uninstall`. Record which hosts were exercised.
5. Confirm CI for the exact release commit and obtain explicit publication
   approval. After publication, verify npm version and artifact identity,
   the GitHub Release ZIP, and the files served from the approved tag.

## Runtime reference

[The renderer](../src/render.mjs) defines Chrome discovery and the DevTools
connection. CI sets `OPTBREW_CHROME` to the runner's browser. Record deployed
version and host discovery separately from archive checks.

## OpenAI plugin directory (ChatGPT and Codex)

Run `node scripts/build-codex-directory.mjs --out dist` from the release commit and upload `dist/optbrew-<version>-codex-directory.zip` in https://platform.openai.com/plugins (Create plugin > Skills only). Listing text is in `docs/codex-directory/`; the icon is `.claude-plugin/icon.png`. Every new version needs a new upload and review.
