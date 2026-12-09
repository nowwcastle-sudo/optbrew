---
name: optbrew
description: Audit Google, Naver, and AI-answer readiness, propose evidence-backed fixes, and verify approved local changes.
---

# optbrew 1.1

Use optbrew to audit a public site or a local preview and prioritize changes.
Start with the CLI and open the references when they apply.

## Choose a command

```text
optbrew [pulse|audit|preview|ci] [<target>] [--sitebrew <dir|file>] [options]
optbrew compare --before <report.json> --after <report.json> [--out <dir>]
optbrew key <set|status|remove> [google]
optbrew install|uninstall|doctor [--agents <csv>] [--scope user|project]
```

- `pulse` takes a small public-site sample. `audit` is the default and samples more pages.
- `preview` accepts a loopback URL or `--dir <build>`. `ci` applies a public-site gate.
- Put repeatable audit settings in an optional `optbrew.config.json` or pass `--config <file>`.
  Use `--pages`, `--lang ko|en`, and `--out` to control a run.
- Run `optbrew --help` for CLI syntax and `optbrew doctor` with your installed agents
  to check the local setup.

## Continue a Sitebrew delivery

After Sitebrew `v2.0.0` delivers, run `optbrew preview` for the build or `optbrew audit`
for the public URL. Optbrew discovers `.sitebrew/project.json` in `--dir`, `--repo`,
or the current directory. Pass `--sitebrew <dir|file>` to select it explicitly or
`--no-repo` to disable discovery. CLI flags and Optbrew config values take precedence.
Check report warnings when Sitebrew marks audit readiness or fact verification incomplete.

Sitebrew builds the site, Open Graph card, and basic sitemap and robots files.
Optbrew owns SEO, NEO (Naver), AEO, GEO, and LLMO audits, `llms.txt`, advanced JSON-LD,
and local fixes and rechecks guided by `fixes.md`.

## Run the Dual-Plane audit

1. Audit the **surface**. Use a public URL, a running local preview, or a static build
   served with `optbrew preview --dir <build>`. Save the initial `report.json`.
2. Map the **source** when a checkout is available. Use `--repo <dir>` for the
   Advisory Source Map. Preview can use the current checkout by default.
   Treat candidate paths as leads. Confirm the actual file and ownership before
   editing. Edit real local files only. Avoid framework AST rewrites.
3. Read the deterministic checks and the **0-token Deterministic Sieve** first.
   Use its fact discrepancies to identify page evidence that needs a closer look.
4. For semantic judgment, rerun with `--emit-judge-queue`. Send isolated
   micro-batches of 3–5 queued pages to a judge with their supplied evidence.
   Keep batches independent, preserve page identifiers and hashes, and require
   verifiable quotes. Leave unsupported judgments unknown.
5. Rerun the same audit with `--judge-file <judgments.json>` in place of
   `--emit-judge-queue`. Preserve the mode, target, and scope so evidence matches.

## Read results and verify fixes

- `plane1_technical` covers crawlability, metadata, and rendering checks.
- `plane2_semantic` covers content and fact checks, with judgment where available.
- `plane3_field` reflects available field evidence and owner exports.
- Use the ROI-ranked fixes and their `fix_spec` to explain each change, identify
  candidates, and state the recheck. Apply only approved local edits.
- Run `optbrew preview` again with the same local inputs. Compare equivalent
  snapshots with `optbrew compare --before <first/report.json> --after <second/report.json>`.
- Add `--vs <url>` to benchmark a public competitor in strict host isolation.
  Its pages and evidence stay outside the primary audit's scope and scores.

Open the interactive single-file `report.html` and switch between KO and EN.
The Live Preview Inspector provides Google SERP, Naver SERP, Open Graph card,
and AI Markdown views.

## Collect Plane 3 owner telemetry (optional)

Google CrUX/PSI runs via API key (`optbrew key set google`), while Google Search Console
performance and Naver Search Advisor require owner portal access. Do not ask users to
export portal files manually when a browser tool is available:

1. Prefer tools that reuse the user's already-logged-in browser session first
   (`ego-browser`, `aside`, `browser-skill`/`bsk`, or an active Chrome/Firefox session bridge),
   then fall back to the harness built-in browser or manual `--gsc` / `--naver` files.
2. Open `https://search.google.com/search-console` and `https://searchadvisor.naver.com/`
   strictly read-only. If login, 2FA, or CAPTCHA is required, ask the user only to sign in,
   then read or export the 28-day period, clicks, and impressions and rerun with
   `--gsc <zip|csv|txt>` and `--naver <txt|csv>`.

## Hard gates

- Never fabricate measurements, quotes, or citations.
- Never weaken security, robots, or SSRF boundaries.
- Never extract raw browser cookies/passwords, bypass auth/CAPTCHA, or mutate Search Console / Search Advisor settings.
- Never publish, deploy, or submit without explicit approval.
- Never write API keys into files or prompts. Use `optbrew key set google`
  with hidden terminal input when a Google key is needed.

See [crawler tokens](references/ai-crawlers.md), [owner telemetry](references/owner-telemetry.md),
and [policies](references/policies.md) for interpretation and authority.
