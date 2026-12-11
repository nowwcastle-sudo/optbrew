# optbrew

**optbrew** audits how a website is crawled, read, and rendered for **Google (SEO)**, **Naver (NEO)**, and **AI answer engines (AEO, GEO, LLMO)**, maps findings back to candidate local source files, and compares before/after snapshots after you approve edits.

It ships as Markdown skill instructions and reference guides that direct Claude to run the local `optbrew` CLI (Node.js 22.4+, available from [https://github.com/nowwcastle-sudo/optbrew](https://github.com/nowwcastle-sudo/optbrew)) with zero accounts, zero API keys, and zero bundled scripts or executables inside the plugin.

## Install

```text
/plugin install optbrew --marketplace nowwcastle-sudo/optbrew
```

## Example prompts

1. **Public site readiness audit**
   > "Run optbrew on https://example.com in English and tell me the top P0/P1 blockers for Google and AI answer engines."
2. **Local build preview, edit verification, and before/after diff**
   > "Audit my local `./dist` build with optbrew preview against this repo, apply the approved metadata fixes, and compare before vs after."
3. **Sitebrew handoff & competitor benchmark**
   > "Continue from our `.sitebrew/project.json` handoff, run a Korean audit with `--vs https://competitor.example`, and summarize `fixes.md`."

## What it runs, reads, writes, and sends

- **CLI execution:** Ships only Markdown and reference files inside this plugin and directs Claude to run the user's installed `optbrew` CLI (Node.js 22.4+). The plugin defines no hooks, no MCP servers, no background tasks, no bundled scripts or executables, and no remote instruction fetching.
- **Scoped network requests:** In `audit`, `pulse`, or `ci` mode, fetches only the public target origin (and an optional `--vs` competitor origin, kept isolated from primary scores) specified by the user. Requests are bounded by default to 50 pages and 5 MiB per response, with SSRF guards blocking private/loopback/link-local IP ranges on public targets. `preview` mode accepts only local build directories (`--dir`) or loopback (`127.0.0.1`) URLs.
- **Optional local headless Chrome:** When Chrome or Edge is already installed on your machine, optbrew launches a temporary isolated browser profile (up to 10 representative pages, component updates and WebRTC/WebSocket/WebTransport disabled) to measure JavaScript-rendered content and Lab Core Web Vitals, then closes it on exit. Your personal browser profile is never opened. Without Chrome, audits still complete with render checks marked `unknown`.
- **Local files read & written:** When `--repo` is specified (or in `preview` inside a checkout), reads local source files to build Advisory Source Map leads while skipping sensitive paths (`.env`, `.pem`, `.key`, `*secret*`, `*credential*`) and redacting token patterns. Reads optional `.sitebrew/project.json` handoffs and Plane 3 search metrics—either from user-supplied local `--gsc`/`--naver` export files or from summary numbers the user pastes or shares via screenshot (written locally as plain text, never uploaded). Writes audit reports (`report.html`, `report.md`, `fixes.md`, `report.json`) to `--out` (default `./optbrew-audit/`) and content-addressed cache under `.optbrew/`. Never modifies site files without your explicit approval and never deploys or submits to search portals.

## Troubleshooting

- **`Node.js 22.4+ required`:** Check `node --version` and upgrade to Node.js 22.4 or later.
- **Render checks show `unknown` (`chrome_not_found`):** Install Google Chrome or Microsoft Edge locally, or pass `--no-render` if you only want HTTP/HTML checks.
- **`Scope rejected` on a local/private URL:** Use `preview http://127.0.0.1:<port>` or `preview --dir <build>` for local sites; `audit`, `pulse`, and `ci` reject private IP ranges by design.
- **Rate limits (`HTTP 429` / `timeout`):** Lower `--pages` (e.g. `--pages 15`) or increase `--timeout` (max `30000` ms).

## Support, Privacy, Terms, and License

- **Documentation:** [https://github.com/nowwcastle-sudo/optbrew#readme](https://github.com/nowwcastle-sudo/optbrew#readme)
- **Support & Issues:** [https://github.com/nowwcastle-sudo/optbrew/issues](https://github.com/nowwcastle-sudo/optbrew/issues)
- **Privacy Policy:** [https://github.com/nowwcastle-sudo/optbrew/blob/main/PRIVACY.md](https://github.com/nowwcastle-sudo/optbrew/blob/main/PRIVACY.md)
- **Terms of Service:** [https://github.com/nowwcastle-sudo/optbrew/blob/main/TERMS.md](https://github.com/nowwcastle-sudo/optbrew/blob/main/TERMS.md)
- **License:** MIT (`optbrew/LICENSE`). Third-party attributions are in `optbrew/THIRD_PARTY_NOTICES.md`. See [crawler tokens](optbrew/references/ai-crawlers.md) and [policy boundaries](optbrew/references/policies.md) for audit scope rules.
