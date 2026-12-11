---
name: optbrew
description: Audit Google, Naver, and AI-answer readiness, propose evidence-backed fixes, and verify approved local changes.
---

# optbrew 1.2

Use optbrew to audit a public site or a local preview and prioritize changes.
Run the self-contained bundled CLI in `<skill-dir>/runtime/cli.mjs` (where `<skill-dir>` is
the folder containing this `SKILL.md`, using Node.js 22.4+), and open the references when they apply.

## Choose a command

```text
node <skill-dir>/runtime/cli.mjs [pulse|audit|preview|ci] [<target>] [--sitebrew <dir|file>] [options]
node <skill-dir>/runtime/cli.mjs compare --before <report.json> --after <report.json> [--out <dir>]
```

- `pulse` takes a small public-site sample. `audit` is the default and samples more pages.
- `preview` accepts a loopback URL or `--dir <build>`. `ci` applies a public-site gate.
- Put repeatable audit settings in an optional `optbrew.config.json` or pass `--config <file>`.
  Use `--pages`, `--lang ko|en`, and `--out` to control a run.
- Run `node <skill-dir>/runtime/cli.mjs --help` for full CLI syntax.

## Continue a Sitebrew delivery

After Sitebrew `v2.0.0` delivers, run `preview` for the build or `audit` for the public URL.
Optbrew discovers `.sitebrew/project.json` in `--dir`, `--repo`, or the current directory.
Pass `--sitebrew <dir|file>` to select it explicitly or `--no-repo` to disable discovery.
CLI flags and Optbrew config values take precedence.
Check report warnings when Sitebrew marks audit readiness or fact verification incomplete.

Sitebrew builds the site, Open Graph card, and basic sitemap and robots files.
Optbrew owns SEO, NEO (Naver), AEO, GEO, and LLMO audits, `llms.txt`, advanced JSON-LD,
and local fixes and rechecks guided by `fixes.md`.

## Run the Dual-Plane audit

1. Audit the **surface**. Use a public URL, a running local preview, or a static build
   served with `preview --dir <build>`. Save the initial `report.json`.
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
- `plane3_field` reflects optional local owner search exports and field data when provided.
- Use the ROI-ranked fixes and their `fix_spec` to explain each change, identify
  candidates, and state the recheck. Apply only approved local edits.
- Run `preview` again with the same local inputs. Compare equivalent snapshots with
  `compare --before <first/report.json> --after <second/report.json>`.
- Add `--vs <url>` to benchmark a public competitor in strict host isolation.
  Its pages and evidence stay outside the primary audit's scope and scores.

Open the interactive single-file `report.html` and switch between KO and EN.
The Live Preview Inspector provides Google SERP, Naver SERP, Open Graph card,
and AI Markdown views.

## Optional Plane 3 metrics

Plane 1 (technical checks plus local headless Chrome Lab CWV) and Plane 2 (Semantic Sieve
and judge queue) run with zero accounts, logins, or API keys.

When the user wants `plane3_field` search metrics or field CWV, present these three options:

1. **Screenshot or pasted summary (no download needed):** The user shares a screenshot or
   pastes the visible period, clicks, and impressions from their search analytics view.
   Transcribe only clearly legible figures verbatim into local `gsc-summary.txt` or
   `naver-summary.txt` in the audit output folder and pass `--gsc` / `--naver`.
   Never guess obscured numbers.
2. **Local export file:** The user provides an already-downloaded Search Console
   (`.zip`, `.csv`, `.txt`) or Naver Search Advisor (`.txt`, `.csv`) file path and passes
   `--gsc <path>` / `--naver <path>` for offline parsing.
3. **Real-user field CWV (standalone CLI only, optional):** The bundled Claude plugin stays
   strictly keyless; local headless Chrome already measures Lab LCP/CLS. Users who also want
   real-user CrUX/PSI field CWV can configure a Google API key locally in the standalone npm
   CLI (see the repository README). Never ask for logins, cookies, passwords, or API keys.

## Hard gates

- Never fabricate measurements, quotes, or citations.
- Never weaken security, robots, or SSRF boundaries.
- Never access external browser profiles, extract cookies/passwords, ask for login/credentials, or mutate search portal settings.
- Never publish, deploy, or submit without explicit approval.

See [crawler tokens](references/ai-crawlers.md), [local owner exports](references/owner-telemetry.md),
and [policies](references/policies.md) for interpretation and authority.
