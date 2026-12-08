# Contributing to optbrew

Use Node.js 22.4+ and Python 3.11. Install the development prerequisites
from the repository root.

```sh
npm ci --ignore-scripts
python -m pip install -r requirements-dev.txt
```

The CLI entry point is `bin/optbrew.mjs`. The audit engine lives in `src/`,
the installer in `lib/`, and the skill in `skills/optbrew/`. Put regression
tests under `test/`. Tests run in parallel first, followed by files marked
`// @optbrew-chrome` in a serial phase.

```sh
npm test -- --test-reporter=spec
npm run scan-secrets
python scripts/validate-plugin.py --schema docs/validation/plugin.schema.json --manifest plugin.json
python scripts/validate-plugin.py --schema docs/validation/plugin.schema.json --manifest .codex-plugin/plugin.json
```

Use Chrome or Edge for the full suite. Set `OPTBREW_CHROME` to its executable
if automatic discovery cannot find it. Use bounded local fixtures.

See [the release checklist](docs/release.md) for archive checks. Keep secrets,
local reports, and private fixtures out of Git and release artifacts.
