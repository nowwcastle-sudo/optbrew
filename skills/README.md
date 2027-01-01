# optbrew

**optbrew** diagnoses discovery, customer journeys and measured performance for service sites and stores. It retains the Google, Naver and AI answer engine audits, maps evidence to approved changes and compares before/after snapshots.

It ships as Markdown skill instructions and reference guides that direct Claude to run the local `optbrew` CLI (Node 22.4+; available from [https://github.com/nowwcastle-sudo/optbrew](https://github.com/nowwcastle-sudo/optbrew)) with zero accounts, zero API keys, and zero bundled scripts or executables inside the plugin.

## Example prompts

1. **Public site readiness audit**
   > "Run optbrew on my site in English and tell me the top P0/P1 blockers for Google and AI answer engines."
2. **Local build preview, edit verification, and before/after diff**
   > "Audit my local build directory with optbrew preview against this repo, apply the approved metadata fixes, and compare before vs after."
3. **Sitebrew handoff & competitor benchmark**
   > "Continue from our Sitebrew project handoff, run a Korean audit with competitor benchmarking, and summarize `fixes.md`."

## What it runs, reads, writes, and sends

- **CLI usage:** Uses only Markdown skill instructions and reference guides inside this plugin that direct Claude to run the local `optbrew` CLI (Node 22.4+). The plugin defines no hooks, no MCP servers, no background tasks, no bundled scripts or executables, and no remote instruction fetching.
- **Scoped requests:** In `audit`, `pulse`, or `ci` mode, fetches only the public target origin (and an optional isolated `--vs` competitor origin) specified by the user. Requests are bounded by default to 50 pages and 5 MiB per response, blocking private, loopback, and link-local network ranges on public targets. The skill obeys `robots.txt` by default unless `--ignore-robots` is passed for a confirmed self-owned site. `preview` mode accepts only local build directories (`--dir`) or loopback URLs.
- **Optional local headless browser:** When Chrome or Edge is available locally, optbrew opens a temporary isolated browser profile (up to 10 representative pages, component updates and real-time socket APIs disabled) to measure JavaScript-rendered text and Lab Core Web Vitals, then closes it on exit without touching personal browser profiles. Without a local browser, audits still complete with render checks marked `unknown`.
- **No other AI service or key:** The assistant does the content review and citation questions itself, with its own tools. The skill never runs the CLI's AI options, starts another AI tool or reads an API key; `optbrew cite` is run only with `--ai none`, which writes Naver search addresses and reads pages the user saved.
- **Local files read & written:** When `--repo` is specified (or in `preview` inside a checkout), reads local source files to build Advisory Source Map leads while skipping sensitive environment, key, and credential files and redacting token patterns. Reads optional Sitebrew handoff metadata and Plane 3 search metrics supplied either via local `--gsc` / `--naver` export files or via summary numbers the user pastes or shares by screenshot (written locally as plain text, never uploaded). Writes audit reports (`report.html`, `report.md`, `fixes.md`, `report.json`) to `--out` (default `./optbrew-audit/`) and content-addressed cache under `.optbrew/`. Never modifies site files without explicit approval and never publishes or submits to search portals.

## Troubleshooting

- **Node 22.4+ runtime requirement:** Ensure Node 22.4 or later is available in the local environment when running `optbrew`.
- **Render checks show `unknown` (`chrome_not_found`):** Provide a local Chrome or Edge browser, or pass `--no-render` when only HTTP/HTML checks are needed.
- **`Scope rejected` on a local/private URL:** Use `preview` mode (`--dir <build>` or a loopback target) for local sites; `audit`, `pulse`, and `ci` reject private IP ranges by design.
- **Rate limits (`HTTP 429` / `timeout`):** Lower `--pages` (for example `--pages 15`) or increase `--timeout` (up to `30000` ms).

## Support, Privacy, Terms, and License

- **Website:** [https://optbrew.abrdns.com/](https://optbrew.abrdns.com/)
- **Documentation:** [https://github.com/nowwcastle-sudo/optbrew#readme](https://github.com/nowwcastle-sudo/optbrew#readme)
- **Support & Issues:** [https://github.com/nowwcastle-sudo/optbrew/issues](https://github.com/nowwcastle-sudo/optbrew/issues)
- **Privacy Policy:** [https://optbrew.abrdns.com/privacy.html](https://optbrew.abrdns.com/privacy.html)
- **Terms of Service:** [https://optbrew.abrdns.com/terms.html](https://optbrew.abrdns.com/terms.html)
- **License:** MIT Non-Commercial License (`MIT-NC`, see `optbrew/LICENSE`). See [crawler tokens](optbrew/references/ai-crawlers.md) and [policy boundaries](optbrew/references/policies.md) for audit scope rules.
