# optbrew 1.3

[Product website](https://optbrew.abrdns.com/) · [한국어](README.ko.md) · [Agent installation](AGENT_INSTALL.md) · [Contributing](CONTRIBUTING.md) · [Privacy](https://optbrew.abrdns.com/privacy.html) · [Terms](https://optbrew.abrdns.com/terms.html) · [Offline privacy](PRIVACY.md) · [Offline terms](TERMS.md)

**Find out why people cannot find your website on Google, Naver or in AI answers, and what to fix first.**

Optbrew is a free, open-source website check for small business and service sites. Give it a web address; in about a minute it checks every page it can reach, and tells you in plain words what blocks search engines and AI assistants, which pages to fix first, and how to confirm a fix worked. It runs on your own computer. No sign-up, no Google login and no paid account.

What you see in the terminal after a check (the start of a run without the AI check):

```text
Result: Needs work · 7 pages checked · Technical score 82.8/100
Look at these first:
  1. [P1] Meta descriptions — Set a concise page-specific description. (5 pages)
  2. [P1] Page titles — Set a distinct, descriptive title for each page. (5 pages)
```

Inside Claude Code, Codex or another agent, `$optbrew` also reads your key pages for out-of-date notices and unanswered visitor questions, explains each fix, and can apply the fixes you approve in your own site's source and check again.

## Get started

Use Node.js **22.4+**. Chrome or Edge enables rendering and lab performance measurements.

1. Check a site with the AI content check on (recommended). It needs one of: the `claude` or `codex` command signed in on this computer, or the `ANTHROPIC_API_KEY` environment variable.

   ```sh
   npx --yes --package optbrew@1.3.0 optbrew audit https://example.com --ai auto --out audit
   ```

   `--ai auto` also reads for outdated notices and dates, unanswered visitor questions and content AI answers can use. The text of the pages read is sent to that AI service and counts against your account's usage. AI verdicts can differ between runs and can be wrong, so check the sentence quoted with each one. With none of the three, leave out `--ai auto`; the content check then does not run.

2. Use it in your agent. This one line registers the skill **with the CLI inside it** for Claude Code and Codex, so `$optbrew` works in a new session:

   ```sh
   npx --yes --package optbrew@1.3.0 optbrew install --agents claude-code,codex --scope user
   ```

   Other hosts, `doctor` checks and uninstalling are in the [agent installation guide](AGENT_INSTALL.md).

In Claude Code you can instead add this repository as a plugin: `/plugin marketplace add nowwcastle-sudo/optbrew`, then `/plugin install optbrew@optbrew`. It installs the skill and the CLI together and puts `optbrew` on the agent's command path. A copy taken from the Claude plugin directory carries only the skill, by that directory's rules; with it, run step 2 as well.

In Codex you can also add this repository as a plugin marketplace: `codex plugin marketplace add nowwcastle-sudo/optbrew`, then `codex plugin add optbrew@optbrew`. It installs the skill and the CLI together.

`pulse` checks a small sample of pages in a few seconds; `audit --repo .` also maps findings to files in your checkout.

`audit` and `pulse` are for checking **your own site**: they also read pages your robots.txt disallows, because a site that blocked itself by mistake is one of the problems they look for. To look at someone else's site, add `--obey-robots`; pages that site's robots.txt disallows are then not read.

Save repeated audit settings in `optbrew.config.json`. Use `report.json` for automation
and `report.md` for the summary. Open the single-file `report.html` for the **KO/EN toggle**,
fix board, and Live Preview Inspector. The inspector shows Google SERP, Naver SERP,
Open Graph card, and AI Markdown views.

## Audit a Sitebrew project

After Sitebrew `v2.0.0` delivers a project, run `optbrew preview` for its local build
or `optbrew audit`, `optbrew pulse`, or `optbrew ci` for its public URL. Optbrew
automatically reads `handoff.optbrew` from `.sitebrew/project.json` in `--dir`,
`--repo`, or the current directory. From elsewhere, pass `--sitebrew <dir|file>`.
Use `--no-repo` to disable automatic discovery.

Explicit targets, directories, and language flags take precedence, as do values
in `optbrew.config.json` or `--config`. Sitebrew routes seed the crawl within the
audit origin. Reports show any incomplete readiness or fact verification from Sitebrew.

Sitebrew builds the website, Open Graph card, and basic sitemap and robots files.
Optbrew owns SEO, NEO (Naver), AEO, GEO, and LLMO audits, `llms.txt`, advanced
JSON-LD, and the `fixes.md` plan for local remediation and rechecks.

## From finding to recheck

- Results cover `plane1_technical`, `plane2_semantic`, and `plane3_field`.
  The Deterministic Sieve flags fact discrepancies with zero model tokens.
- For semantic review from the CLI alone, add `--ai auto`. It uses the `claude` or
  `codex` command you are already signed in to, or `ANTHROPIC_API_KEY`, to judge each
  page in 3–5-page batches. A verdict counts only when its quote is found in the
  fetched page. `--ai claude|codex|anthropic` picks one; `OPTBREW_AI_MODEL` sets the model.
- In an agent, or to review by hand, run with `--emit-judge-queue`, review the
  batches and rerun with `--judge-file judgments.json`.
- Without the CLI (for example the skill-only copy from the Claude plugin directory),
  the skill runs a quick check with the agent's own page-reading tools: no score,
  rendering or speed, but a plain result in the same turn.
- Use `--vs <url>` for a host-isolated competitor benchmark and `optbrew ci` for gates.
- Sites built with imweb, Cafe24, Godomall, Wix, WordPress or Shopify are recognised, and fixes
  name the admin-screen menu of that builder.
- `--pdf` also prints `report.pdf` with the installed Chrome or Edge.
- `optbrew cite <url>` asks a web-searching AI the questions a customer would ask and checks
  whether the answers cite this site. It uses the `claude`, `codex` or `agy` (Antigravity, Gemini)
  command you are signed in to, or `ANTHROPIC_API_KEY`; pick one with `--ai`. Give questions with `--question`, or leave them out and the AI writes
  three from the site. Naver forbids automated searches: save the Naver result page in your browser
  (Ctrl+S) and pass it with `--naver-html` to read the AI Briefing's sources. After a fix, rerun with
  `--baseline before/cite.json` for the same questions; when both report folders hold a cite.json,
  `optbrew compare` adds the citation change. For a question the site was not cited for, optbrew opens
  one page the AI cited instead and your site (its own name, robots.txt obeyed) and lists, in cite.md,
  facts that page gives and the pages of your site it checked (up to 10) do not, each with a sentence
  quoted from that page and checked to be there.
- To check on every deploy in GitHub, add this step to a workflow. The job fails on blockers (P0)
  and the report is uploaded as an artifact.

  ```yaml
  - uses: nowwcastle-sudo/optbrew@main
    with:
      url: https://example.com
      fail-on: p0   # p1, regression (with baseline), score:80
  ```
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

## Optional Plane 3 metrics

Plane 1 (technical checks + local headless Chrome Lab CWV) and Plane 2 (Semantic Sieve
+ judge queue) run with no accounts or keys. To include `plane3_field`, choose any of:

1. **Screenshot or pasted summary (no file download):** Share a screenshot or paste your
   search analytics period, clicks, and impressions in chat so the skill writes local
   `gsc-summary.txt` / `naver-summary.txt` and passes `--gsc` / `--naver`.
2. **Local export files:** Pass downloaded Search Console (`.zip`, `.csv`, `.txt`) or
   Naver Search Advisor (`.txt`, `.csv`) files directly via `--gsc <path>` and `--naver <path>`.
3. **Real-user field CWV (standalone CLI only):** In the standalone npm CLI, run
   `optbrew key set google` to store a Google API key locally in `~/.optbrew/credentials.json`
   and query CrUX/PSI over the `X-Goog-Api-Key` header (intentionally omitted from the zero-key
   Claude Directory plugin).


### Opt-in local monitor (development candidate)
A local inbox runner can consume trusted observations or run a new report-bound audit when invoked by an operator-selected, separately approved scheduler. It never enrolls a scheduler itself and delivers only to the local inbox. See [local monitor setup](https://github.com/nowwcastle-sudo/optbrew/blob/main/docs/optbrew-local-monitor.md) and `optbrew --help`.

### Google website property and stream selection (test client only)

The experimental local operator flow accepts a website URL, asks for read-only authorization, lists only the verified properties matching the URL, and separately asks the operator to choose a property and approve its exact reporting period. Domain and URL-prefix totals are distinct scopes. A different trailing slash is not an exact match, and broader property totals require explicit selection and approval. The read-only consent link must be opened on the same computer within five minutes; discard expired links and rerun the command. GA4 selection (`--provider ga4`) uses read-only Admin metadata, restricts reports to an operator-selected matching website host and web stream, and excludes reference key-event totals from period comparisons. GA4 reporting requires the selected host and stream; unverified property-wide advanced binding is not supported. No token is saved. Until the dedicated public OAuth app is verified and its distribution path is available, this developer test command requires its locally supplied Desktop client configuration; this is not the intended public-user setup.

```bash
optbrew performance --site https://example.com/ --oauth-client <private-test-client.json> --start 2026-12-01 --end 2026-12-07 --out ./performance-report
```
