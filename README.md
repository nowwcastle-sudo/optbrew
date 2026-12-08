# optbrew 1.0

[한국어](README.ko.md) · [Agent installation](AGENT_INSTALL.md) · [Contributing](CONTRIBUTING.md)

optbrew audits how a site is crawled, read, and rendered for Google, Naver, and AI answer engines.
It can map findings from a public or local preview surface back to candidate files in a local checkout.

## Run an audit

Use Node.js **22.4+**. Chrome or Edge enables rendering and lab performance measurements.

```sh
npx --yes --package optbrew@1.0.0 optbrew pulse https://example.com --out audit-pulse
npx --yes --package optbrew@1.0.0 optbrew audit https://example.com --repo . --out audit-full
```

Save repeated audit settings in `optbrew.config.json`. Use `report.json` for automation
and `report.md` for the summary. Open the single-file `report.html` for the **KO/EN toggle**,
fix board, and Live Preview Inspector. The inspector shows Google SERP, Naver SERP,
Open Graph card, and AI Markdown views.

## From finding to recheck

- Results cover `plane1_technical`, `plane2_semantic`, and `plane3_field`.
  The Deterministic Sieve flags fact discrepancies with zero model tokens.
- For semantic review, run with `--emit-judge-queue`. Review evidence in isolated
  3–5-page batches and rerun with `--judge-file judgments.json`.
- Use `--vs <url>` for a host-isolated competitor benchmark and `optbrew ci` for gates.
- The Advisory Source Map and `fix_spec` show candidate files and ways to verify fixes.
  Confirm the files before applying approved edits.

With the CLI installed, collect a before report. Rebuild `dist` after the
approved edits, then collect the after report and compare.

```sh
optbrew preview --dir dist --repo . --out before
optbrew preview --dir dist --repo . --out after
optbrew compare --before before/report.json --after after/report.json --out comparison
```

A running development server works with a loopback target such as
`optbrew preview http://127.0.0.1:3000`. See [the skill](skills/optbrew/SKILL.md)
for the full workflow.
