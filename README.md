[English](README.md) · [한국어](README.ko.md) · [Product website](https://optbrew.abrdns.com/) · [Agent installation](AGENT_INSTALL.md) · [Contributing](CONTRIBUTING.md) · [Offline privacy](PRIVACY.md) · [Offline terms](TERMS.md)

# optbrew 1.4

**Find out why people cannot find your website on Google, Naver, or in AI answers — and verify every fix locally before you ship.**

optbrew is a local-first SEO, NEO (Naver), AEO, GEO, and LLMO audit engine and agent plugin for service websites, local businesses, and online stores. Give it a live URL or a local build folder; in about a minute it inspects every reachable page, pinpoints what blocks search crawlers and AI answer engines, maps findings to your source files or builder menus, and verifies before/after deltas. No sign-up, no telemetry server, and no mandatory API key.

Current version `v1.4.1` · MIT-NC license · Node.js 22.4+ · Claude Code, Codex, Antigravity, Cursor, OpenCode, and Pi

```text
Result: Needs work · 7 pages checked · Technical score 82.8/100
Look at these first:
  1. [P1] Meta descriptions — Set a concise page-specific description. (5 pages)
  2. [P1] Page titles — Set a distinct, descriptive title for each page. (5 pages)
```

## Why optbrew

- **Three planes in one run.** Measure technical crawlability & headless Chrome Lab Core Web Vitals (`plane1_technical`), catch stale notices and quote-verified content gaps (`plane2_semantic`), and merge real Search Console, Naver Search Advisor, or CrUX/PSI field numbers (`plane3_field`).
- **Zero-token Deterministic Sieve + quote-locked AI review.** Cross-page phone, address, hours, and schema contradictions are caught deterministically with zero model tokens. Optional `--ai auto` verdicts only count when their exact supporting sentence exists in the fetched HTML.
- **Closed-loop finding recheck (`<= 20 KB`) & self-improvement.** `--emit-recheck-queue` emits a compact `<= 20 KB` finding-review queue (up to 10 `absence_items` and `second_check_items` with unseen spans) that pairs with `--recheck-file` to overturn false absences or doubted rule findings without re-crawling, while `.optbrew/audit-lessons.jsonl` tracks recurring regressions across runs.
- **3-host lifecycle hooks & circuit-breaker.** Built-in `PreToolUse` / `PostToolUse` / `Stop` hooks across Claude Code, Codex (including Windows PowerShell), and Antigravity protect `.optbrew/` state and remind agents to verify modified source files before concluding a turn.
- **Codebase & builder remediation.** `audit --repo .` maps findings directly to candidate repository files (`Advisory Source Map`), while sites built on Imweb, Cafe24, Godomall, Wix, WordPress, or Shopify receive exact admin-menu paths.
- **Native Sitebrew handoff.** Automatically reads `.sitebrew/project.json` (`handoff.optbrew`) from any Sitebrew `v2.0+` delivery to seed routes, check unresolved fact placeholders, and upgrade basic metadata to full GEO/NEO readiness.

## Three-plane audit engine

| Plane | Requires | What it measures |
| --- | --- | --- |
| `plane1_technical` | Node.js 22.4+ (optional local Chrome/Edge for rendering & Lab CWV) | Robots/crawl directives, canonicals, titles, descriptions, headings, sitemaps, `llms.txt`, JSON-LD, Naver channel tags, Open Graph cards, JS-rendered DOM parity, and Lab Core Web Vitals |
| `plane2_semantic` | Zero keys for Deterministic Sieve & `--emit-judge-queue`; signed-in `claude`/`codex` or `ANTHROPIC_API_KEY` for `--ai auto` & `cite` | Cross-page fact consistency, outdated dates/announcements, unanswered visitor intents, and live AI citation share (`optbrew cite` + offline `--naver-html` AI Briefing parser) |
| `plane3_field` | Optional local GSC/Naver exports, pasted chat screenshots/numbers, or `OPTBREW_GOOGLE_API_KEY` | Real impressions, clicks, query CTR opportunities, CrUX/PSI field percentiles, and standalone `optbrew performance` HTML dashboards |

## Install and get started

Requires **Node.js 22.4 or newer**. Local Chrome or Edge enables JS rendering and Lab Core Web Vitals.

### 1. Run an instant audit via `npx`

```sh
npx --yes --package optbrew@1.4.1 optbrew audit https://example.com --ai auto --out audit
```

Leave out `--ai auto` if neither `claude`, `codex`, nor `ANTHROPIC_API_KEY` is configured on this machine; Plane 1 and the Plane 2 Deterministic Sieve run completely offline without AI accounts.

### 2. Install into your coding agent (recommended)

Register the skill **together with the bundled CLI** for Claude Code, Codex, Antigravity, Cursor, OpenCode, or Pi:

```sh
npx --yes --package optbrew@1.4.1 optbrew install --agents claude-code,codex --scope user
```

Or install directly as a plugin marketplace in Claude Code or Codex:

- **Claude Code:** `/plugin marketplace add nowwcastle-sudo/optbrew#v1.4.1` then `/plugin install optbrew@optbrew`
- **Codex:** `codex plugin marketplace add nowwcastle-sudo/optbrew --ref v1.4.1` then `codex plugin add optbrew@optbrew`

See [AGENT_INSTALL.md](AGENT_INSTALL.md) for all six agent hosts, `doctor` health checks, and `uninstall`.

## Key workflows

- **Fast sample vs. full crawl:** `optbrew pulse <url>` checks a representative sample in seconds; `optbrew audit <url> --repo .` crawls up to 50 pages and links findings to local source files.
- **Local build & before/after verification:**
  ```sh
  optbrew preview --dir dist --repo . --out before
  optbrew preview --dir dist --repo . --out after
  optbrew compare --before before/report.json --after after/report.json --out comparison
  ```
  A running dev server also works via loopback (`optbrew preview http://127.0.0.1:3000`).
- **Compact finding-review recheck for agents:** Pass `--emit-recheck-queue` to generate a `<= 20 KB` review queue of up to 10 `absence_items` and `second_check_items`, review the unseen spans, and rerun with `--recheck-file` to resolve doubted findings without an extra crawl.
- **Competitor & AI citation benchmark:** Run `--vs https://competitor.example` for a host-isolated benchmark, or `optbrew cite https://example.com` (and `--naver-html saved.html` for Naver AI Briefing) to verify whether AI search answers actually cite your pages.
- **Interactive single-file report:** Open `report.html` for instant **KO/EN switching**, the prioritized fix board, and the Live Preview Inspector (Google SERP, Naver SERP, Open Graph card, and AI Markdown views).
- **GitHub Actions deploy gate:**
  ```yaml
  - uses: nowwcastle-sudo/optbrew@v1.4.1
    with:
      url: https://example.com
      fail-on: p0   # p1, regression (with baseline), score:80
  ```

`audit`, `pulse`, and `ci` obey `robots.txt` by default (pass `--ignore-robots` on your own site to detect accidental self-blocks). `preview` skips `robots.txt` unless `--obey-robots` is set.

## Audit a Sitebrew project

After Sitebrew delivers a site (`out/` or `dist/`), run `optbrew preview` on the local build or `optbrew audit` on the deployed URL. optbrew automatically discovers `.sitebrew/project.json` (`handoff.optbrew`) in `--dir`, `--repo`, or the current working directory (or via `--sitebrew <dir|file>`), seeds all Sitebrew routes, flags any unverified Sitebrew placeholders, and owns advanced GEO/NEO structured data, `llms.txt`, and `fixes.md` verification.

## License

MIT Non-Commercial License (`MIT-NC`). Free for personal, educational, research, and non-commercial use; commercial use, paid hosting, or commercial redistribution requires prior written permission. See [LICENSE](LICENSE), [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), [PRIVACY.md](PRIVACY.md), and [TERMS.md](TERMS.md).
