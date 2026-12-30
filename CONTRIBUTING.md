# Contributing to optbrew

Use Node.js 22.4+. Install any development prerequisites from the repository root.

```sh
npm ci --ignore-scripts
```

The CLI entry point is `bin/optbrew.mjs`. The audit engine lives in `src/`,
the installer in `lib/`, and the skill in `skills/optbrew/`. Put regression
tests under `test/`. Tests run in parallel first, followed by files marked
`// @optbrew-chrome` in a serial phase.

```sh
npm test -- --test-reporter=spec
npm run scan-secrets
node scripts/validate-plugin.mjs
```

Use Chrome or Edge for the full suite. Set `OPTBREW_CHROME` to its executable
if automatic discovery cannot find it. Use bounded local fixtures.

See [the release checklist](docs/release.md) for archive checks. Keep secrets,
local reports, and private fixtures out of Git and release artifacts.
