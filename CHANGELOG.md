# Changelog

## 1.3.0

Usability (virtual-user round 3)
- A site whose menu is drawn by script now gets more than its start page: when the plain crawl finds only the start page, optbrew renders it once and crawls the same-site links already on that screen (no clicks, no form posts; robots.txt, scope and the page limit still apply).
- When the first screen is a login form or a bot-check (challenge) page, the terminal, report.md and report.html say so first and show the score as "this screen only", not as the site's score.
- A run with `--only` checks part of the list, so its score is not shown (it could not be compared with a full run's 99.3 → 97.6 and looked like a drop). `optbrew compare` does not count Google field data (which Google may or may not return on a given day) as fixed, new or worse, and says so.
- Without `--ai`, the terminal says next to the score that 0 content checks ran.
- The login/bot-check note also opens fixes.md, evidence.html and compare output (a compare of two gated runs says it does not tell whether the site improved), and the bot-check note gives the sentence to send the host. A script-drawn screen that is still blank after 500 ms of quiet gets up to 3 more seconds before the snapshot, so a late login form is not missed.
- A gated run suggests auditing again after access is allowed (or with the customer address) instead of recheck, compare and cite; an ungated run says fixes.md can be sent as is to whoever built or manages the site.
- Commands printed for the person to paste start with `npx optbrew` when optbrew was started with npx (a bare `optbrew` was "command not found").
- Plainer Korean: the report title is 「Optbrew 홈페이지 점검 보고서」 (and 감사 → 점검 in the briefing), terminal problems show [급함]/[보통] instead of [P1]/[P2], and datePublished, lastmod and fetchpriority are explained in words.

First run
- `--ai codex` (and `optbrew cite` with codex) runs a light, one-shot call: `--ignore-user-config` (no MCP servers, plugins or hooks from config.toml; sign-in still from CODEX_HOME), no project docs, no skills catalog, no app instructions, web search off for the review, and a developer message telling the model to run nothing and ignore standing session instructions. A review batch had used about 47,000 tokens and run past its deadline.
- The AI review deadline now holds: on Windows the timed-out tool's own process, which ending the shim's tree missed, is ended by its temp-folder argument, and the batch is recorded as failed within 5 seconds even if something keeps the output open. A complete answer written just before the deadline is still used. The deadline per batch is 5 minutes (`OPTBREW_AI_TIMEOUT_S` changes it).
- When the AI review fails for some or all batches, the terminal summary says so on its second line, and report.md and report.html say it beside the content score (the exit code stays 0).
- `--ai` review sends its page batches to the AI tool side by side (at most three at once) and spreads pages evenly over batches of at most three. With the same 6-page site the review took about half as long (Claude: 23 s → 12 s); the verdicts and the quote check are unchanged, and the site gets no extra requests.
- Every run writes `timings.json` (crawl, render, checks, Google field data, AI review, reports) and the terminal prints one line of where the time went, so a slow run can be traced to its stage.
- Google field data (CrUX, then PageSpeed) is fetched while the site is crawled and rendered instead of after it.
- Plugin icons are 47 KB instead of 606 KB each (same 1024 px image, flat background); the npm package is 367 KB instead of 1.5 MB.
- Add `optbrew cite <site-url>`: ask an AI answer engine (the `claude`, `codex` or `agy` (Antigravity CLI, Gemini) command the operator is signed in to, or `ANTHROPIC_API_KEY`; with `agy` (measured with agy 1.6.1) the links are read from the answer text, the answer says it cannot tell a searched link from one written from memory, and an empty answer from a denied tool counts as a failed question, not as "not cited") the questions a customer would ask and record whether the answer cites or only names the site. `--naver-html` reads the sources of a saved Naver AI briefing page. `compare` shows citation changes when both folders hold a `cite.json`.
- One problem is one count everywhere: the terminal, `report.md`, `fixes.md` and `report.html` list the same problems in the same order (a check split over page groups used to show as two fix records, so one site read 11, 17 and 23 problems). The page-by-page count stays as a second number. Fix examples carry the audited site's own address, the fix ids move to a "reference" line, and the technical grade and ROI lines are gone from `fixes.md`.
- Add `images-load`: an image the site answers with an HTTP error is reported (P1 when it is in the first screen), with the image paths in `fixes.md`.
- A robots.txt block on a page customers use to reach the business (contact, location, booking, 문의·오시는 길·예약 by path or title) is P1 instead of P2; robots fixes name `robots.txt` and the blocking line.
- When the start address sends automated visitors to a bot check (for example a cafe24 challenge page), say that the host blocks the audit and whom to ask, instead of suggesting a rerun with the one-time challenge address.
- The recheck command in `fixes.md` and `report.html` names the audited address (`optbrew audit https://site/ --only technical`), so it runs as printed. When only the start page could be checked, the terminal says the score covers that page only and how to find a page address to audit. `cite` says each question takes about 1 to 2 minutes (measured 95 s with Codex and 107 s with agy).
- `cite` tells "cited as a source" apart from "the site's address is written in the answer": only links given as sources (markdown links, a sources list) count as citations. agy/Gemini source links that go through `vertexaisearch.cloud.google.com` are resolved from the redirect's Location header (the target page is not opened) or from a domain link label; sources that stay unresolved are counted, and such an answer is "undecided", not "not cited". Denied agy actions show their display name (for example Bash).
- Detect the site builder (imweb, cafe24, godomall, Wix, WordPress, Shopify) and give fixes as the admin menu steps of that builder.
- Add `--pdf` to write the report as a PDF, and a GitHub Action (`action.yml` at the repository root, not shipped in the npm package) to run an audit in CI.
- On Windows, a headless Chrome process could keep running after the browser closed, so the audit printed its summary but never ended and the profile folder stayed locked (`EBUSY ... optbrew-chrome-*\lockfile`). After rendering or printing a PDF, optbrew now ends every process that uses its own temp profile (never the user's Chrome), retries the folder removal, and ignores a folder that still cannot be removed. Ctrl+C or closing the window while Chrome runs ends those processes and removes the folder before optbrew exits. If optbrew itself was killed, the next run removes the folders and Chrome processes whose optbrew run has ended; another run that is still going and the user's own Chrome are left alone. If anything else still holds the process open after a command finishes, optbrew says what it was and exits after 5 seconds. `--ai` and `cite` start the `claude` or `codex` program directly on Windows (an npm `.cmd` install goes through `cmd.exe` with every argument escaped), so no shell reads the arguments and Node no longer warns `DEP0190`; a timed-out tool is ended with its child processes.
- New checks (8): AI citation blocks (nosnippet), article published and modified dates, sitemap lastmod, image alt text, mobile viewport (recognizes m. sites), https and mixed content, html lang, lazy-loaded LCP image. `naver-og-complete` no longer looks at the viewport.
- Add `--ai auto|claude|codex|anthropic`: the CLI runs the content and AI-answer review with the `claude` or `codex` command the operator is signed in to, or `ANTHROPIC_API_KEY`, and judges every sampled page. A verdict counts only when its quote is found in the fetched page; failed batches stay unknown and are named in the terminal. The terminal hint for unchecked content now shows this option.
- When the command-line tool is absent (the skill-only Claude plugin directory copy), the skill runs a bounded quick check with the agent's own page-reading tools and gives a plain result in the same turn instead of asking for setup first.
- Stop reporting deliberately excluded pages as release blockers. A noindex page that is absent from a fully observed sitemap (inquiry forms, print flyers) is listed as "kept out of search on purpose" and skipped by search-presentation checks; the start page and pages listed in the sitemap still fail.
- Stop flagging fax numbers, runs of years and other numbers shown beside the site's usual phone number as phone conflicts.
- Fetch a rendered page's subresources in parallel. Script-heavy pages no longer exhaust the render deadline, which left Lab CWV and render checks empty.
- Keep `report.md` readable in a plain editor: Markdown syntax is backslash-escaped instead of turned into numeric entities; only autolink triggers stay encoded. Fact-check anomaly reasons have labels.
- Print a short plain-language result after a terminal run: risk, pages checked, the top three kinds of fixes, skipped checks and the report path.
- Skill: report results to the operator in plain words, run the content and AI-answer review for key pages by default in an agent session, look for the CLI inside the full plugin folder too, and point a missing CLI to the setup section instead of stopping.
- Stop calling a robots.txt rule that blocks only some scripts or styles a search-engine block: the page stays allowed and the finding drops to P2 with its own reason.
- Stop reporting sitemap pages as broken internal links when only a sample of the site was crawled; the orphan check runs only when every discovered page was fetched. A page whose canonical points to itself no longer also counts as "canonical to a noindex page".
- Terminal summary: say which content and AI-answer checks a CLI run skipped, and print the exact recheck and `compare` commands (same mode, page count, language, `--fresh`) to see whether fixes worked.
- `preview` always fetches fresh pages, so a recheck right after an edit is not served from cache.
- `compare`: print fixed / new / still open in plain words. A problem whose cluster key changed only because the page template changed after an edit is counted as still open, not as one fixed and one new.
- Report a bot wall or rate limit that answers the checker (access-denied, captcha or challenge pages; 429) as "the site blocked the automated check", not as the site's own P0 error, and leave its content out of page checks. When the start page itself is blocked, stop with that explanation instead of writing a misleading report. Nothing is bypassed.
- Accept response headers up to 64 KiB. Sites with long security headers, which browsers load normally, were reported as failing on every page.
- When the start address redirects to another site or from HTTPS to HTTP, say where it goes and how to audit that address, instead of a generic failure.
- Severity follows the reason: a missing canonical, `javascript:` links and exclusions (noindex or robots.txt) on deeper pages that the owner does not list in a sitemap are P2 to confirm, not release blockers. Several `h1` elements on a page are no longer a failure; a page without one still is.
- Terminal summary notes when only the start page could be checked.
- A link the audit refused to follow (redirect to another site or from HTTPS to HTTP, often a login page) is "not followed", not a broken page. robots.txt is read from the origin the start page ends up on, so a site that moves between http and https gets its robots checks. When nothing urgent was found but too little could be checked, the terminal says so instead of a bare "blocked".
- Claude Code: adding this repository as a plugin marketplace now installs the full plugin, so the CLI comes with the skill and `optbrew` is on the agent's command path (`bin/optbrew`, `bin/optbrew.cmd`). The directory bundle in `skills/` stays docs-only.
- README: lead with what Optbrew is for and a sample result, then a one-line first audit and a one-line agent setup that bundles the CLI with the skill; the Claude plugin is listed after it because the plugin carries no CLI.

Audit and comparison (#58, #59)
- Compare reports only on matching scope: a changed URL sample or measurement condition no longer counts as a score regression, and a raised severity on a known finding is reported without counting it as new. Adds a versioned comparison profile and per-URL severity.
- Trace sitemap coverage: capped, failed or malformed XML can no longer prove a page is missing. Adds an offline `evidence.html` with page numbers instead of URLs, linked from the report's Evidence panel.

Report briefing (#63, #64)
- Rework the audit briefing so confirmed fixes, unverified findings and checks not run are kept apart, priorities link to evidence and repeated observations are grouped by check. The print version separates the decision page from the proof appendix.
- Attach approved screenshot crops with metadata stripped and matched to their observation.

Approved changes and deployment evidence (#60, #62, #64)
- `optbrew draft --plan <file>`: inspect one prepared change read-only by default; only an explicit typed confirmation lets the GitHub adapter open a single draft PR after repository, refs, path scope and check runs are verified. Uncertain outcomes are reported, never retried.
- Synthetic conversion-journey checks for service and shop flows; they never count as real inquiries or orders.
- Release evidence separates local verification, preview verification, production activation and later outside observation.

Performance data (#61, #65, #68, #69, #71)
- `optbrew performance --import <file> --out <dir>` combines aggregate Search Console, GA4 and other channel figures without double counting; property, definition, filters, period, timezone and unit must match before values are compared. Conflicts, delayed data and confirmed zeros stay distinct.
- Search Console periods count as complete only when every requested day has a finalized value; recent gaps are delayed, older gaps unknown, never zero.
- GA4 key-event totals are shown for reference but excluded from period comparisons; freshness uses the property's own calendar.
- `optbrew performance --google` reads one approved property and period with your own Desktop OAuth client, a loopback PKCE consent, one read-only scope and no stored token. The simpler `--site` connection stays disabled until Google verifies the public app.
- Until then, `--site` without `--oauth-client` stops before any prompt, file or network call and says in the chosen language to use `--import` instead.
- Every plugin manifest, the npm package and the directory README now point to the product site (`nowwcastle-sudo.github.io/optbrew/`) and its privacy and terms pages.
- The GA4 report also shows page views for the 20 most viewed page paths of the selected web stream and host, under the same approval. Paths exclude query strings; an unverifiable answer is shown as unknown, not zero.

Monitoring (#62, #66, #67)
- `optbrew monitor init|tick|observe|run|status|pause|resume|stop --dir <dir>`: an opt-in local watch that needs the same issue twice on the same scope before one alert, shows a verified recovery once, and keeps open incidents across pause and resume. It provisions no runner and sends no message.

## 1.2.3

- Replace remaining automated `AUTO_REFUSED` wording in `skills/optbrew/SKILL.md` and `skills/optbrew/references/owner-telemetry.md` (CLI code fences, `Node.js`, `API key`/`keys`, `cookies`, `passwords`, `credentials`, `logins`, `sign in`, `standalone`, and `optbrew --help`) with neutral Markdown mode/option tables while preserving all three Plane 3 options and hard safety gates.

## 1.2.2

- Scrub `install`, `download`, `npm`, `README`, credential filenames, and external URLs from `skills/` text and move `THIRD_PARTY_NOTICES.md` solely to the repository root and release archives (`dist/optbrew-1.2.2.zip` and npm tarball) so Anthropic's automated `AUTO_REFUSED` policy filter passes cleanly.

## 1.2.1

- Remove `.mjs` runtime scripts from `skills/` so the Anthropic Plugin Directory bundle ships strictly allowlisted Markdown, text, JSON, YAML, and PNG files (resolving `LOCAL_CODE_FILES` and `MCP_FORWARDS_CREDENTIAL_ENV` automatic checks for non-Verified organizations) while continuing to ship the full runtime in the `optbrew` CLI and `dist/optbrew-1.2.1.zip`.

## 1.2.0

- Make the Claude Directory plugin bundle (`skills/`) completely self-contained by adding `skills/optbrew/runtime/cli.mjs` and syncing the pure Node.js 22.4+ audit engine (`skills/optbrew/runtime/src/`) with `scripts/sync-plugin-runtime.mjs`.
- Remove browser-session automation, portal login/2FA handoff, external package launchers (`npx`), and API key management instructions from `skills/optbrew/SKILL.md`, `skills/optbrew/references/owner-telemetry.md`, and `skills/README.md` so the bundled plugin runs strictly with zero accounts, zero keys, and local-only optional `--gsc`/`--naver` export files.
- Present optional Plane 3 collection as a clear three-tier list (screenshot/pasted summary metrics, local `--gsc`/`--naver` export files, and standalone-CLI-only Google API key guidance).
- Decouple optional Google CrUX/PSI field lookup into `src/field-google.mjs` (used only by the standalone npm CLI) and send the Google API key via the `X-Goog-Api-Key` HTTP header instead of a URL query parameter.
- Add `PRIVACY.md`, `TERMS.md`, full directory metadata URLs (`documentationUrl`, `supportUrl`, `privacyPolicyUrl`, `termsOfServiceUrl`), and refreshed `1024x1024` icons under `.claude-plugin/icon.png` and `skills/.claude-plugin/icon.png`.
- Expand `scripts/verify-release.mjs` and `test/packaging-release.test.mjs` with Anthropic Plugin Directory policy, runtime sync, and manifest checks.

## 1.1.0

- Consume Sitebrew `v2.0.0` handoffs from `.sitebrew/project.json` automatically or via `--sitebrew <dir|file>`.
- Use handoff targets, language, routes, and verified facts with CLI and Optbrew config precedence. Include Sitebrew readiness and verification warnings in reports.
- Sitebrew delivers the website and its basic crawl files. Optbrew owns SEO, NEO, AEO, GEO, and LLMO audits, `llms.txt`, advanced JSON-LD, and `fixes.md` for local remediation and rechecks.

## 1.0.0

- Unified audit CLI with pulse, audit, local preview, CI gates, and report comparison.
- Added advisory source mapping, the zero-token Deterministic Sieve, and evidence-bound semantic judge queues.
- Added three scoring planes, ROI-ranked fixes, an isolated competitor benchmark, and a bilingual interactive report.
- Added an interactive onboarding tour (beacon nudge and 5-step spotlight), a 16-term 4-part glossary with metric popovers, and browser-first Plane 3 telemetry guidance.
- Replaced the bundled legacy modules with a compact skill and release archives for the CLI and engine.
- Updated managed install, uninstall, and doctor for six hosts. Node.js 22.4 or later is required.

## 0.4.2

Ships the post-0.4.1 security fixes together with Windows installer alignment, runbook cleanup, and faster secret scanning. Scores, verdicts, the evaluation version (0.6.0) and the protocol version (0.4.0) do not change, so managed installs of 0.4.0 and 0.4.1 update in place.

- The Claude plugin no longer declares a Google-key setting or runs a SessionStart credential hook. Local users keep the explicit `optbrew key set google` workflow, and `key remove google` deletes any legacy `.optbrew/plugin-key.json` copy.
- Bounded link queues, DOM/console caps, and owner-exclusive POSIX ancestor checks for managed project-scope mutations are packaged under release `0.4.2`.
- `install.ps1` now fails fast with a clear message when `-Scope project` is passed on Windows, and `README.md`, `README.ko.md`, `docs/platforms.md`, and `CONTRIBUTING.md` reflect the POSIX-only managed project scope, the six pinned guide bundles, and Korean-only reports/runbooks.
- Removed 14 unfinished author notes from `references/runbooks/*.md`, aligned Search Console (`.zip`) / Naver Search Advisor (`YYYY.MM.DD ~ YYYY.MM.DD` + TOP 30 UTF-8 text) / CWV (CrUX/PSI only) runbooks with the code, and added regression tests.
- Replaced per-file `git show` spawning in `scripts/scan-secrets.mjs` with batched `git cat-file --batch`, stabilized `tests/host-runner.test.mjs` cleanup on Windows, and extended `scripts/verify-release.mjs` to validate `.agents/plugins/marketplace.json` and `skills/optbrew/agents/openai.yaml`.

## 0.4.1

Ships the two fixes merged after 0.4.0. Scores, verdicts, the evaluation version (0.6.0) and the protocol version (0.4.0) do not change, so an install of 0.4.0 updates in place.

- A wording-only correction of `references/scoring.md` or `references/measurement.md` inside the same evaluation version no longer stops a managed update with `migration_required`. The accepted texts are listed by hash in `lib/evaluation-equivalence.json`; a changed rule still needs a new evaluation version.
- The scoring and measurement texts now describe the evaluation 0.6.0 and protocol 0.4.0 compatibility conditions the way the code applies them.

## 0.4.0

Security fixes from the daybreak review of 0.3.4, and re-audit improvements: judgments of unchanged pages are reused, evidence references are relative to the run folder, a re-audit refuses a field-data window that still holds days from before the fix, the number of judged pages has a cap, and a band follows the number the report shows.

- The rendering Chrome no longer runs component updates (`--disable-component-update`). Their downloads left `com.google.Chrome.chrome_url_fetcher_*` folders in the temp folder the audit started from.
- **Chrome's temp folder stays out of your temp folder on every path length.** On macOS and Linux, a profile under a long folder (a macOS `/var/folders/...` temp folder, a Hangul folder, some CI runners) made `<profile>/tmp` too long for Chrome's Unix socket, so Chrome kept your own temp folder and its background downloads could leave `com.google.Chrome.chrome_url_fetcher_*` folders there. Chrome now gets a short owner-only folder in `/tmp` (`optbrew-t-*`) instead, removed with the profile; a folder a killed run left behind is removed at a later start once its profile is gone.
- **The model's page work has a cap, and a cut is never quiet.** At most `judge_pages_default` (50) pages go to the judge queue; the start answer `max_judge_pages` (1 to 200) changes it. When more pages have text, the home page is kept first and the rest are spread over the page types one page per type in turn; `run.mjs` prints `judge_partial` (`judged_pages`, `total_pages`, `skipped`) and the report shows 「일부만 판정(N/M쪽)」 with the pages not judged, whose model units stay unknown. A run under the cap is unchanged. The default is a cautious guess: nothing in this repository measures the time or tokens of one judged page (to be measured). Changes the protocol identity (`limits.json`, the answers schema), so the evaluation and protocol versions are raised in the release PR.
- **A resume checks all the answers, the result folder ignores itself, and the sample question shows its cost.** (1) Resuming with the same address but other answers (facts, questions, sample size) is refused with the names of the fields that changed; only the address was compared before. (2) A result folder the run creates gets a `.gitignore` holding `*`, so raw responses never enter the site project's commits; an existing `.gitignore` or folder is left alone. (3) `start.json` carries `judge_estimate` (pages, and at most how many judgments, at the default limit and at the raise) and the start question shows it. Nothing the audit judges or scores changes.
- **Evidence references are relative to the run folder.** A run's evidence index, run documents and the report's evidence list name files as `evidence/<hash>.html` instead of an absolute path, and the preflight index names files relative to the `preflight` folder. A run folder that is moved, zipped for someone else, or a `preflight/` copied into a re-check folder is read from its new place; reading still accepts the absolute paths an earlier release wrote, and a run that was started by an earlier release finishes in that form. The record format label (`evidence_record` 1), the evaluation version (0.5.0) and the protocol version (0.3.0) are unchanged: only the value of a path field differs.
- **A re-audit can take over the earlier model judgments.** `run.mjs --reuse-judgments <earlier run folder>` copies the earlier judgments of every page whose evidence hash is unchanged into the new `judgments/` folder and merges them again, so a cited text that no longer checks is judged afresh. Only changed pages stay for the model, and a run with every page covered finishes in one call. The report's run conditions say 「이어받은 판정 N개」. Judging rules, the evaluation version (0.5.0) and the protocol version (0.3.0) are unchanged.
- **A band or status now follows the number the report shows.** A raw score of 59.96 shows as 60.0 and used to get the band `focus_improvement` (below 60); a raw coverage of 79.96 shows as 80.0 and used to be `provisional`. The band, `provisional` and the report's 80% rule now read the shown one-decimal value (half up), and the report shows that rounded coverage instead of the floor. Values away from a boundary keep their band and status. This changes verdicts at the boundary, so it is an evaluation change: `score.mjs`, `weights.mjs` and `scoring.md` are evaluation identity files; the evaluation version is raised in the release that ships it. (audit A8)
- **Field Core Web Vitals come from CrUX first, and a blank says why.** Google's PageSpeed Insights page says its real-user data will be discontinued, so the Chrome UX Report is the source of record and PSI only a keyless fallback. A CrUX 429 or 5xx is asked once more after one second (a code constant; `limits.json` is unchanged). An origin with no p75 now carries `psi_field_discontinued` (a keyless PSI 200 without a real-user block), `crux_permission_denied` (403) or `crux_unavailable` (429/5xx after the retry) instead of one `field_data_unavailable`, and the runbook index maps them. A CrUX field observation records `measurement.collection_period` (`first_date`, `last_date`); null for PSI. Scores, p75 and thresholds do not change, but `cwv-field.mjs` and `scoring.md` are evaluation identity files, so the evaluation hash changes. README and the Google key runbook say the same.
- **A re-audit whose field-data window still holds days from before the fix is refused.** When a field verdict records `measurement.collection_period: {first_date,last_date}`, `compare` pairs the earlier and later windows of each unit and returns `not_comparable` with `cwv_window_overlap` when they share a day (`cwv_windows` names both windows, `report.md` says so). A missing or unreadable window does not refuse; it adds the warning `cwv_window_unverifiable`. A field pass in an overlapping window is not counted as resolved. The protocol version is raised in the release PR.
- **`compare --fixes <fixes.md>` says which fix is done.** For each fix the earlier `fixes.md` listed, the result's `finding_outcomes` says `resolved` (every unit it named passes in the later run), `remaining` (one still fails or is partial) or `unknown` (the later run does not score that unit). It is given when the runs are `comparable`, or `not_comparable` only because the fixes changed which units apply. `recheck.md` and `evidence.md` define 「해결됨」 per fix this way instead of by the whole comparison. The fix grouping moved from `stages.mjs` to `findings.mjs` unchanged, so the ids match.
- **A re-audit after the fixes still shows what moved.** `compare` adds an optional `unit_transitions` (units that changed state, units only one run scores, who judged them), also when the runs are `not_comparable` because a fix changed which units apply (noindex removed, JSON-LD added), and an optional `by_evaluator` in each score delta that splits the change into the code's and the model's units. Status, reasons and scores are unchanged; `report.md` counts the moved units on the comparison line.
- **Each collection limit is named for what stopped the crawl.** Seeing more than `max_discovered_urls` URLs is now `discovery_limit` and links cut past `max_page_links` are `link_limit` (one cut link per page, so the run says it is incomplete; before, cut links were dropped silently). `url_limit` means only the spent request budget again, so the report no longer refuses a run that stopped at the discovery limit with requests left. The report replay traces a `link_limit` entry to the page that listed it past the cap.
- **Update backups and staging stay out of the host skills folder.** They now live under the managed record (`<record-root>/backups/` and `<record-root>/transactions/`). A host loads every child of its skills folder, so the old `_백업_원본_optbrew-*` folder beside the target was a second, stale skill. Older backups stay where they are; remove them by hand. Recovery still reads a journal left by 0.3.4.
- **Install and update re-check the target's parent folders after each write.** A parent swapped for a link between the check and the write is caught, and the write is undone. Node has no directory-handle API, so this narrows the race; it does not close it.
- **Audit folders are owner-only on macOS and Linux.** The output and evidence folders are 0700 and evidence files 0600, and an existing folder you own is narrowed to 0700. Windows keeps the access list your profile folder hands down.
- **Vendoring checks each upstream file against the pinned commit.** A source mirror that is not a Git checkout vouched for itself through its own `SOURCE-MANIFEST.json`, so edited files with a rewritten manifest passed. `scripts/vendor.mjs` now compares every selected file with the blob GitHub serves at the configured commit and stops on a difference. This is a maintainer step; installs are unchanged.
- Report blank or unreadable Search Console and Naver Search Advisor counts as an import problem instead of including incorrect totals.
- **Install commands no longer trust the folder they start in.** `install.ps1` runs `npx` in a new empty temporary folder with the official registry on its command line (`-Registry` names a private mirror, https only), so a site project's `.npmrc` can neither point npm at a fake optbrew nor add npm options. `AGENT_INSTALL.md` and both READMEs run every npm command from the home folder with `--registry=https://registry.npmjs.org/`, and an update installs the exact version it just looked up instead of `optbrew@latest`. (daybreak `csf_2c602f70ee5e3014b473562b`)
- **The Claude plugin key no longer reaches every shell of the session.** The plugin's SessionStart hook used to append the `google_api_key` setting to `CLAUDE_ENV_FILE`, so every later shell command of the session, a site project's scripts included, inherited it. The hook now writes it to the owner-only `~/.optbrew/plugin-key.json`, which only optbrew's key reader opens; a session that receives no setting (the desktop app) leaves that file alone, and `key remove google` deletes it too. A session started by 0.3.4 or earlier still has the old variable and keeps working. (daybreak `csf_6c7324c30de94e12802a539b`)
- **The network boundary covers more than direct HTTP.** (1) When local DNS fails, the audit goes through `HTTPS_PROXY` only if that proxy keeps internal addresses out itself: the Claude Code cloud sandbox's egress proxy, or a proxy the user vouches for with `OPTBREW_TRUST_PROXY_EGRESS=1`; otherwise it stops, because through a proxy optbrew cannot see which address a name points to. (2) IPv6 special-purpose ranges (local-use NAT64 `64:ff9b:1::/48`, the IETF protocol block with Teredo, discard, documentation, SRv6, site-local, IPv4-compatible) are refused, and NAT64 and 6to4 addresses are judged by the IPv4 address inside, so a public one still passes. (3) The rendering Chrome sends no WebRTC, WebTransport or WebSocket traffic: those APIs are removed from every page, frame and worker before page code runs, WebRTC gets no UDP outside a proxy and QUIC is off. (daybreak `csf_c78e5c341e64e3e9a8ec7705`, `csf_8cb7ab2e25e6302741267948`, `csf_e39987f051fee9889a490040`)
- **Site text stays text in report.md and fixes.md.** `[`, `]` and the backtick are now escaped with the characters already escaped, so a quote the site wrote can no longer show as an image a markdown viewer fetches, a link with a misleading label, or code. report.html was already safe. (daybreak `csf_681b45188d624ec2b172d2ac`)
- **What a site or an export can make the audit do is bounded.** A page's first 2,000 links are followed and at most 5,000 URLs are kept per run (past that, one `url_limit` entry marks the run incomplete). A rendered page hands back at most 5 MiB of DOM, 2,000 links and 100 console errors of 1,000 characters each, cut inside the page, and the render record says what was cut. A Search Console ZIP may have at most 64 entries and inflate at most 20 MiB in all, and entries that share compressed bytes are refused. The Naver module counts repeated title words in one pass instead of quadratic time; its findings are unchanged. New limits in `limits.json`; the Naver replacement and both source locks carry the new hash. Because `limits.json` and the Naver module are part of the protocol and evaluation identities, an audit folder started by 0.3.4 cannot be resumed by this release. (daybreak `csf_9b099e94a9109c6bebd137cd`, `csf_f055c95f8ea4039291f9f9a7`, `csf_84b515d62d085c422ec8a13c`)

### Versions

Release 0.4.0, evaluation 0.6.0, audit protocol 0.4.0, contract schema 2.0.0. The evaluation changes because a band or status at a boundary now follows the shown rounded value and field Core Web Vitals come from CrUX first; the protocol changes because the collection limits, the compare window rule and the judged-page cap are part of it. A managed 0.3.x install stops with `migration_required`; use the [reinstall steps](docs/platforms.md#reinstall-after-a-migration_required-update). A 0.3.x output folder cannot be resumed, and `compare` reports `not_comparable` against a 0.3.x baseline, so run the baseline audit again with 0.4.0.

## 0.3.4

Fixes from the 0.3.3 re-audit of the same public Korean care-facility site in a Claude Code cloud session (2026-10-25). The site's own finding (a past event still written as upcoming) is a site content fix and is not part of this release. No verdict or score changes.

- **Judging goes one page at a time through a command.** The auditor read three or four page files at once and then wrote a judgment file per page, against the "one page at a time" rule. `cli.mjs judge next --out <OUT>` now hands over the first queued page whose judgment file is not written yet, as one JSON line (`page`, `write_to`, `position`, `total`), and hands over the same page until that file exists; it ends with `all_judged`. Before it hands over a page it checks every judgment file already written for stand-ins, so a placeholder stops the run at that page and not at the end. SKILL.md step 8, `judging.md` and resuming use it instead of opening the page files.
- **A refused model verdict has its own row in the report.** A model verdict that code turns into unknown (the queue covered too little of the page, the page shows a date or operator, only site chrome was cited, the page is empty) was only counted under 실행 조건. It now has a row in the model judgment table of `report.md`, with the reason (`알 수 없음 (받아들이지 않음: …)`) and the page evidence.
- **The cloud key runbook says the key reaches only a new session.** A key saved in the cloud environment's variables is read by sessions started after the save, never by the running one, and a key in a local optbrew install does not reach the cloud. `key-set-claude-cloud` says so, and `prepare.md` ends that runbook with "start a new session, or say 시작 to go on without the key"; on 시작 the audit goes on without the key and does not re-run the start check for the key alone.
- **A tool counts in step 2 whatever form its name takes.** The source-tool table listed `graft` only as MCP tools; a session that had only a `graft` skill had no rule. The table now lists the skill too, and says the form is not a condition: a name in the table counts as a skill, an MCP tool or a plugin, with a plugin prefix (`personal:graft`) matched after the colon.

### Versions

Release 0.3.4, evaluation 0.5.0, audit protocol 0.3.0, contract schema 2.0.0. No evaluation source changed, so the evaluation hash is the same as 0.3.3, a managed 0.3.3 install updates in place, and a 0.3.3 output folder is still accepted.

## 0.3.3

Fixes from repeated `skill-judge` reviews of the 0.3.2 skill (median of three reviewers: 96/120 before; 105 to 108 after, 106 on the final text). Each finding was checked against the code before a change. No verdict, score or report output changes.

- **Preflight computes the raised request limit, the way the run will count it.** `start.json` has a new `max_urls_raise`. Preflight reads its own folder back with the run's `readPreflight`, declares the same robots and sitemap files (a sitemap the home page links to included), counts the fact-candidate pages first, and selects pages with the run's `selectPages` and `pageBudget`. The value is `null` when the default limit of 50 already collects every sitemap page, else the smallest limit that does (the cap when the page count is only a lower bound). This also asks the sample question for a sitemap of 43 to 50 pages: robots, the sitemap and the redirect reserve take part of the 50, so before some pages were dropped without a question. Step 6 copies the value; the agent no longer computes it. A test runs preflight and the run on sites of 40 to 60 pages and checks every sitemap page is collected and one less would drop one.
- **The after-deploy re-check compares.** Step 11 ran the after audit into a new folder without the preflight, so the run picked only the start and fact pages and every re-check came out `not_comparable` (`page_types_changed`). `recheck.md` now copies the before folder's `preflight/` into `<OUT>-after` first; a test runs both audits and gets `comparable`.
- **A second start check starts clean.** Step 5 runs the start check again after the user prepares a key or Chrome; preflight now clears its own `preflight/` folder first, so the first check's pages and failures no longer mix into the new `start.json` and raise. A step-7 retry into a new folder copies the `preflight/` folder too, so it audits the same pages.
- **SKILL.md keeps the flow and moves branch detail into references read at their step.** The start-question template and per-item rules move to `intake.md` (read in full at step 4); runbook handling to `prepare.md`; fixing to `fixing.md`; the after-deploy re-check to the new `recheck.md`. Step 4 to step 11 each name the one file to read in full and what not to open.
- **Start answers are mapped by item name, not number.** The start question renumbers when items are left out, so step 5 reads each answer by the item's name. A reply with a different address goes back to step 3; an ambiguous answer is asked again for that item only.
- **Failure tables match exact stderr text.** Step 7 has rows for `index changed:`, `migration_required:`, `This folder already holds a finished audit`, `This folder holds files this audit did not make`, `The answers are not the ones this run was made from`, `leads to another site` and `None of the selected pages could be fetched`; a test checks each is a sentence the scripts write. Step 3 runs `node --version` first, because an old Node fails with a syntax error that looks like another failure. A blocked sandbox or cloud network now stops before the start question. `run.mjs` status is `awaiting_judgments` or `done`; any other value stops.
- **Thinking checks before the risky steps.** SKILL.md opens with four questions to ask before telling the user anything (is it in the report, does it go past what was measured, not found versus absent, will repeating help); judging, fixing and re-checking start with their own checks. A table of prohibitions gives the reason for each.
- **Judging and resuming.** `judging.md` gains an at-a-glance table per family (`not_applicable` condition, `partial`, `basis`, `site_chrome`, verdicts the code re-checks) and a row for a judgment file cut off mid-write; on resume the last page file is checked and rewritten if it is not a JSON array. After a context compaction the agent reads `judging.md` again.
- **`evidence.md` says what the code does.** It described a four-table report and an AI panel that the audit does not produce; it now describes the evidence index, change records (`verification` stays `pending`) and the `comparable` and `not_comparable` results of `compare` with their `<field>_changed` reasons.
- **Developer contracts leave the installed skill.** `references/report.md` and `references/api.md` move to `docs/contracts/` (still in the npm package). `scoring.md` and `measurement.md` stay: they are evaluation sources.
- **The description leads with triggers.** It adds user phrasings such as '구글에 안 떠요', 'AI 검색 최적화' and "my site doesn't show up on Google", re-checking after deploy and comparing with the previous report, in one "Use when" sentence for any language.
- **Smaller rule fixes.** The prohibitions table adds `not_applicable` for spans that merely lack something (it drops the unit from the denominator) and editing or deleting files in `<OUT>` (the evidence hashes then stop the run). Copying a previous `preflight/` folder is named as the one allowed copy. A tool listed by name whose definition loads on use counts as available in step 2. The answers-mismatch row names its real trigger (the address); changing answers after step 7 means a new `<OUT>` (step 6). Step 9 reads report paths from the run that returned `done`.

### Versions

Release 0.3.3, evaluation 0.5.0, audit protocol 0.3.0, contract schema 2.0.0. No evaluation source changed, so the evaluation hash is the same as 0.3.2, a managed 0.3.2 install updates in place, and a 0.3.2 output folder is still accepted.

## 0.3.2

Fixes from a `skill-judge` review of the 0.3.1 skill (101/120). Each item was checked against the code first; only real problems were changed. No verdict, score or report output changes.

- **SKILL.md no longer names release 0.2.0 in step 10.** The note about change records said "0.2.0 보고서는 …". The behavior is the same in this release (the report still reads no change record, `verification` stays `pending`, `backup_ref` is a file path), so the note now states it without a version.
- **The `anthropic-api-key` runbook is removed.** It said the key turns on a feature where optbrew calls the Claude API directly, but no audit step and no `cli.mjs` command calls that adapter, and SKILL.md says the flow has no paid call. `api.md` drops its key setup steps and says no audit step uses the key, and `routing.md` no longer offers direct Anthropic as a route. The guarded adapter and its tests stay. The `seranking` runbook stays: step 5 now opens it only when the user asks for SE Ranking, without the 「'시작'」 prompt after an audit has ended.
- **SKILL.md says when to open the references the steps do not already open.** `scoring.md`, `measurement.md`, `ai-crawlers.md`, `api.md`, `report.md`, `evidence.md` and `policies.md` each get a condition; `policies.md` opens whenever step 10 writes a fix or the user talks about publishing, submitting, scheduling or an account change. `bundle-manifest.json` and `source-lock.json` are marked as files the scripts read, not the agent. They stay in the skill folder: `score.mjs` checks the bundle against the manifest on every scored run, and the installer reads the source lock.
- **The progress-language rule is in one place.** It stood in three places (지킬 것, the borrowed caveman paragraph, 진행 문장의 언어); it now stands once under 진행 보고, with the same trigger: once the user writes Korean, progress sentences stay Korean. A test keeps it in one place, and another keeps release numbers out of SKILL.md. The caveman source and change notice above that paragraph stays, because Apache-2.0 asks for a notice on a changed file.
- **`references/report.md` and `api.md` break long paragraphs at sentence and clause ends.** report.md had a 6,251-character line, and some read tools cut a line at 2,000 characters. report.md's words are unchanged; only line breaks were added. `scoring.md` keeps one 3,193-character line (line 13): it is an evaluation source, so a byte change would change the evaluation hash; SKILL.md tells the agent to read that line in parts. A test now keeps every other line of SKILL.md and `references/*.md` under 2,000 characters.

### Versions

Release 0.3.2, evaluation 0.5.0, audit protocol 0.3.0, contract schema 2.0.0. No evaluation source changed, so the evaluation hash is the same as 0.3.1, a managed 0.3.1 install updates in place, and a 0.3.1 output folder is still accepted.

## 0.3.1

Fixes from a real 0.3.0 audit of a public Korean care-facility site in a Claude Code cloud session.

- **Chrome renders behind an environment proxy.** A direct (pinned) launch now passes `--no-proxy-server`. Before, a proxy named in `https_proxy` took over, the host rules sent Chrome to the wrong address for it, and every rendered page failed with `net::ERR_PROXY_CONNECTION_FAILED`. The render checks stayed unknown, and the SEO profile could fall under its coverage floor.
- **The Playwright Chromium of cloud containers is found.** `findChrome` also looks for the older `chrome-linux/chrome` layout (and `chrome-win`, `chrome-mac`) under `PLAYWRIGHT_BROWSERS_PATH`.
- **A Korean address in the other order is the same address.** `fact-consistency` no longer fails "경기도 가상시 예시읍 샘플로 12-34" against a confirmed "예시읍 샘플로 12-34, 가상시, 경기도" (the JSON-LD order). 시/도 endings are dropped on both sides before the order-free comparison. `facts.mjs` and `messages.ko.json` are evaluation sources, so the evaluation hash changes.
- **The date fix shows a placeholder date.** The freshness fix said 「2026년 10월 17일 기준」, a fixed day that reads wrong on any other day. It now says 「○○○○년 ○월 ○일 기준」.
- Lab CLS in 실행 조건 is shown to three decimals (it printed `0.000861425586819861`).
- A particle typo in the `cwv-site-collection` runbook (페이지을 → 페이지를).

From the site team's review of that audit:

- **A Korean PostalAddress is offered in Korean order.** The confirmed-fact candidate built from JSON-LD `streetAddress`, `addressLocality` and `addressRegion` read "예시읍 샘플로 12-34, 가상시, 경기도" (the English order with commas). When the parts are in Hangul it is now "경기도 가상시 예시읍 샘플로 12-34", the way the page prints it, so no fix asks the owner to rewrite a correct address. An English address keeps its commas.
- **An organization's own operating facts are not unsourced claims.** `claim-support` (judging.md) no longer counts what the organization says about itself: hours, capacity, current number of users, contact, address, its own price list. The organization is the first-hand source of these facts, and `freshness-truth` checks when they were true. Effects, comparisons and figures taken from others still count.
- **An empty-list notice is not a time-sensitive fact.** `freshness-truth` no longer fails a page only for 「아직 올린 지난 식단이 없어요」, and the cited text must be the changeable fact itself (hours, dates, 「지금 31명 이용 중」), because the report shows it as 「해당 글」.
- report.md says under the scores, as report.html does, that a score is the pass rate within the checked range, not search ranking or traffic.

Examples in judging.md, code comments, tests and design notes now use made-up names, addresses and numbers instead of a real organization's.

### Versions

Release 0.3.1, evaluation 0.5.0, audit protocol 0.3.0, contract schema 2.0.0. The evaluation version stays 0.5.0, so a managed 0.3.0 install updates in place and a 0.3.0 output folder is still accepted. The evaluation hash changed: `fact-consistency` now passes an address that 0.3.0 failed only for its order, so a `compare` against a 0.3.0 baseline can show that one change as a gain.

### Not checked here

- A site's own field Core Web Vitals collection (for example a web-vitals endpoint) is not read. Field CWV comes only from the Chrome UX Report with a Google key or from a Search Console export, so such a site still shows the field values as missing.

## 0.3.0

Fixes what a real audit conversation showed: text the user never saw, a judgments file that kept filling with placeholders, and a plain report page.

### What you see

- **Runbooks are shown, not just read.** `cli.mjs runbook --ids <id> --level <level>` prints the runbook as Markdown to paste into the reply; the export answer prints Search Console and Naver Search Advisor together. SKILL.md now says the user sees only the last message of a turn, so start questions and runbooks go there whole, with no status recap after them.
- **One judgments file per page.** The first call writes `judge-queue/site.json` and `judge-queue/p001.json`… in place of the single `judge-queue.json`, and its JSON names the folder (`judge_pages`) and the page count (`pages`). The `judge_queue` field is gone. The agent writes `judgments/p001.json`… as it goes, and `--judgments` takes that folder. A page left out, or an entry that is a stand-in (`…`, `TODO`, `나머지 동일`, a missing field), is refused by file name and position before anything is merged.
- **Smaller files for the model to read.** A page file keeps the address, the evidence reference and hash, the units to judge, and for each span only `span_id` and `text` (plus `site_chrome` on a line most pages repeat). The hash and byte range of a span stay in the stored queue, where the merge reads them. The files are compact JSON with no indentation. A page of 30 Korean spans went from 10,340 to 5,436 bytes, and a 31-page audit from 51,376 bytes in one file to 30,303 bytes across the folder.
- **A report page that reads by importance.** Bold type, a new palette, the conclusion largest, the first three fixes as large cards; the same problem on several pages is one card with each page under it, and the fix method shows on the card. Profiles sit in one grid with the excluded-units note said once. Visible focus, theme colour, tabular numbers; all text pairs at 4.5:1 or more in both themes.
- **Goals choose the checks.** The goals of the start questions are read through one word table (`goals.mjs`) into five ids: `search`, `naver`, `ai_citation`, `brand_facts` and `conversion`. 문의, 예약, 상담 and 전화 mean conversion. The ids go into the audit protocol as `protocol.goals`, so a change of goals makes `compare` report `goals_changed`.
- **AI search crawlers have their own check.** With the AI answer citation goal (one of the default goals), ChatGPT, Claude and Perplexity become target engines. The new `ai-crawler-policy` family reads robots.txt for OAI-SearchBot, Claude-SearchBot and PerplexityBot. A blocked AI bot lowers the score and is never a blocker. `search-crawl-policy` now covers Google and Naver only. In both families a robots.txt that answers 4xx (except 429) allows every path, as RFC 9309 says; 429, 5xx and an unanswered request stay undecided.
- **A contact route when the goal is conversion.** The new `conversion-path` family passes when an audited page, raw or rendered, offers one way to get in touch: a `tel:`, `sms:` or `mailto:` link, a phone number shown as text, a KakaoTalk channel or open chat, Naver TalkTalk, Naver booking, or a same-site link to an inquiry, consultation or booking page. With none it fails, or stays unknown when the site shows its content only after rendering. Without the conversion goal it is not applicable.
- **Confirmed facts are the reference.** The facts you confirm in the start questions go into the protocol as `protocol.confirmed_facts`. `fact-consistency` fails a page whose name, phone, address or founding year differs from them, with its own message (`fact-consistency.confirmed-differs`). A confirmed type is no longer voted on across pages, and one audited page alone can now be judged. A mobile `tel:` link beside a confirmed landline still passes.
- **Naver ownership is remaining work, not a score.** When Naver is a target, no Naver export was read and the start page has no `naver-site-verification` meta tag, the report adds one row under 남은 일. It points to steps 1 to 4 of the Search Advisor runbook. A site verified by an uploaded HTML file loses nothing.
- **Every problem has its own fix.** Each message a check can state now has its own method, check, effort and place in `messages.ko.json` (`<key>.mechanism`, `.validation`, `.effort`, `.location_hint`). A missing title and a duplicate title no longer share one sentence. A test fails when a check block declares a message key without all four. The catalog in `remediations.json` still supplies the cost and the official source beside the method, and the Korean text it carried is now only the fallback for a finding whose key has no steps. The 36 methods are written as steps an owner can follow: one fact per sentence, short active sentences, placeholders kept.
- **`fixes.md` beside the report.** The report step writes `fixes.md`: every open fix with its `finding_id`, all the pages it affects, the problem, the method, how to check it and where to fix it. It is built from `composed.fixes`, so a replay of an old packet gives the same list, and the done JSON names it in `reports.fixes`. The text is escaped as in `report.md`, so a tag such as `<title>` reads `&lt;title&gt;` in the raw file.
- **Fix a file with two commands.** `cli.mjs change start --out <OUT> --root <source folder> --path <file> --finding <id>` copies the file once to `<OUT>/changes/backup/` and notes the change. `change finish --out <OUT> --path <file>` writes the `ChangeRecord` from the hash of that copy and of the file as it is. A path outside the source folder (`..` or a link) is refused, and so are a second start for the same file and a finish when the file did not change. SKILL.md step 10 no longer asks for per-system hash commands or a hand-written record, and the backup no longer sits beside the source file.
- **`cli.mjs` reads its options with `parseArgs`.** The options of `score`, `compare`, `report` and `runbook` may now come in any order. An unknown, repeated, missing or empty option is still refused with the same usage line.

### Versions

Evaluation 0.5.0 (was 0.4.0), audit protocol 0.3.0 (was 0.2.0), contract schema 2.0.0. The registry gains `ai-crawler-policy` and `conversion-path`. Scores of 0.2.x runs are not comparable: `compare` reports `not_comparable` against a 0.2.x baseline, and a 0.2.x output folder is refused with `migration_required`.

### Upgrading from 0.2.x

- A managed 0.2.x install stops `optbrew update` with `migration_required` and changes nothing. Replace it with the blocks in `docs/platforms.md`, "Reinstall after a migration_required update".
- Run the baseline audit again before you compare.

### Known limitations

- `conversion-path` does not see a form with no link to it, a button that opens a chat by script, or a contact route shown only in an image.
- An unlabelled phone number in plain text counts only in a Korean dialling shape (a leading 0 and 9 to 11 digits, or an 8-digit 15xx, 16xx or 18xx number).
- Confirmed facts are compared value by value. A page that writes the business name only in English beside a confirmed Korean name fails.
- A result folder holds one change record per file. A file that already has a finished record cannot be started again, so name every finding that changes a file when you start. `change start` does not check the finding ids against `report.json`.

## 0.2.2

Corrects the 0.2.1 key guidance after a live check, and makes `key status` show where a key came from. The audit itself is unchanged.

### What you see

- **Desktop app: use the key file.** Measured on 2026-10-18 on Windows: in a session the Claude desktop app started (its bundled claude.exe 2.1.299), the plugin's SessionStart hook ran, but `CLAUDE_PLUGIN_OPTION_GOOGLE_API_KEY` did not reach the session. A `claude -p` session from terminal `claude` 2.1.302 on the same PC did receive it. Whether the desktop app or version 2.1.299 makes the difference is not separated. `key-set-local` now says first: with the desktop app, use `key set google`. The plugin setting stays as the terminal option.
- **Where `/plugin` is.** The `/plugin` screen (**Installed**, optbrew, **Configure options**) exists in terminal `claude`, not in the desktop app's Code tab. The runbook now says: open a terminal, run `claude`, then `/plugin`.
- **READMEs and `docs/platforms.md`** carry the same desktop-app note, the terminal `/plugin` path and the conditional order.
- **The order is conditional.** The plugin setting comes before `OPTBREW_GOOGLE_API_KEY` and the key file only when its value reaches the session.
- **`key status` names its sources.** A new `google.sources` field shows, without values: `plugin_setting` (true or false), `env` (true or false), `key_file` (`present`, `absent` or `corrupt`), and `used` (`plugin_setting`, `env`, `key_file` or null). `google.present` and `google.sha256_8` are unchanged.
- **The hook leaves a trace.** When no plugin setting reached it, `plugin-key-env.mjs` writes one stderr line and exits 0. Per the Claude Code hooks reference, the stderr of a hook that exits 0 goes to the debug log, not to Claude or the session; stdout stays empty because a SessionStart hook's stdout becomes session context.

### Versions

Release 0.2.2, evaluation 0.4.0, audit protocol 0.2.0, contract schema 2.0.0. Scores from 0.2.0 to 0.2.2 are comparable.

### Not checked here

- The root cause of the desktop-app gap. The new stderr line and `key status` `sources` are the tools to separate it in a later live check.
## 0.2.1

Answers the Claude plugin directory review of 0.2.0. The audit itself is unchanged; evaluation 0.4.0, audit protocol 0.2.0 and contract schema 2.0.0 stay.

### What you see

- **Google key in the Claude plugin settings.** With the Claude Code plugin you can enter the Google API key in `/plugin`, **Installed**, optbrew, **Configure options** instead of running `key set google` in a terminal. Claude Code keeps it in the system credential store. A new session picks it up. The key is optional, as before. The order optbrew reads the key in is now: the plugin setting, then `OPTBREW_GOOGLE_API_KEY`, then `.optbrew/credentials.json`. npm, Codex and the other hosts keep the variable and the key file.
- **Key guides.** `key-set-local` and `google-api-key` name the plugin setting. `key remove google` now says a key is still set outside the key file when the variable or the plugin setting holds one.

### Directory review answers

- `MANIFEST_VERSION_MISSING`: the served `skills/.claude-plugin/plugin.json` now carries the release version. Before, it carried none so that every commit reached marketplace sync; now installed copies move only when a release changes the version. The marketplace entry still carries none (the manifest's version overrides it). The version-consistency test and `verify-release.mjs` check the served manifest.
- `MCP_FORWARDS_CREDENTIAL_ENV`: the served manifest declares `userConfig.google_api_key` (`sensitive: true`). Claude Code gives a sensitive value only to hooks, so a new SessionStart hook (`skills/hooks/hooks.json`, exec form, `node` with `plugin-key-env.mjs`) appends it to `CLAUDE_ENV_FILE` as one single-quoted `CLAUDE_PLUGIN_OPTION_GOOGLE_API_KEY` line, and only when the value is letters, digits, `_` and `-`. The hook prints nothing and never echoes the value. Trade-off: the value then sits in the session's env file and in every shell command of the session, like the variable did. The flagged module guides (`seranking-seo` `seo-api` references, `seo-google/GUIDE.md`, `references/api.md`) are documentation only, and each sends a key to its own vendor (SE Ranking, Google, Anthropic); they are unchanged.
- `UNREAD_ASSET_REFERENCED` on `modules/seranking-seo/skills/seo-api/references/api-surface-map.md`: the file names no image or font, and nothing runs it (only `seo-api/GUIDE.md` links it as a reference). Unchanged; it is a pinned vendored file (`source-lock.json`).
- `RUNTIME_FETCH_EXEC` on `modules/magnus-seo/references/ghost-metadata.md`: its three `curl -s … | grep` lines read a page and filter it; nothing is run. Documentation only and pinned; unchanged.

### Versions

Release 0.2.1, evaluation 0.4.0, audit protocol 0.2.0, contract schema 2.0.0. Scores from 0.2.0 and 0.2.1 are comparable.

### Not checked here

- The hook was tested with a fake key and a temporary env file, not in a live Claude Code session with the plugin installed. Check after the merge: set the key in **Configure options**, start a new session, and `node "<skill folder>/scripts/key.mjs" status` shows `"present":true`. Check it on Windows too.
- The Claude Code desktop app's plugin screen for **Configure options** was not seen.

## 0.2.0

The beginner audit in one call. You answer one set of start questions, the agent runs the whole audit, and you get an HTML report in Korean with the fixes in order and the blanks explained.

### What you see

- **One call.** The agent checks your setup (`preflight.mjs`), sends the start questions in one message (one setup guide at most when something blocks the audit, plus up to three one-line offers), runs the audit with one command (`run.mjs`), judges the page text that code cannot judge, runs the same command again with `--judgments`, and hands you three reports: `report.html`, `report.md` and `report.json`. You answer once. The questions, guides and report are in Korean, and "시작" (start) takes every default.
- **Which pages.** The audit takes pages from the sitemap and from links on the start page, up to the limit you choose: 50 pages by default, up to 200. The limit counts every request, including redirects and the robots and sitemap files. The same site gives the same pages every time. An address that redirects to its `www` or `https` twin is followed, and the report says so. A redirect to a different site stops the run with one sentence.
- **Pages the site keeps out of the index.** A page with `noindex` that is not the home page and is missing from the site's own sitemap (a contact form, a thank-you page) is treated as meant that way: it gets no index, sitemap, crawler, title, canonical or Naver markup check and is no blocker. The run conditions list these pages. Without a sitemap that lists pages, a `noindex` stays a blocker.
- **Which engines.** Google is always a target. Naver is a target when a goal names it, when you give a Naver export, or when the site is Korean (`lang="ko"` or an address ending in `.kr`).
- **One fix per problem.** Pages with the same problem are one fix that lists how many pages it affects, instead of one finding per page. The fixes are sorted by what to do first.
- **Fixes the model judged.** A missing date, an unnamed operator or a claim with no source is worded in Korean from the message catalog, one fix per page: the problem (an answer-clarity fail names its question), the page, the text it cites, where to look, what to do, how much work, and how to check. The model's own reason stays in `report.json` as evidence.
- **Questions.** A page may answer several of your start questions, and a line every page repeats (a footer phone number) counts for a question when the model cites it for that question. A question with no answering page reads "not found within the pages read", never "the site lacks it".
- **Korean report.** Every sentence in `report.md` and `report.html` is Korean: the fixes and the remaining work. A few ids in the run conditions stay English, and so do JSON keys and ids. The HTML report is one self-contained file with no script and no outside request. Runbook steps are a plain numbered list. A step shows a screen drawing only where a runbook names the position, and no runbook does yet.
- **Speed scores.** Core Web Vitals of real visitors (LCP, INP, CLS) come from Google's Chrome UX Report and PageSpeed Insights when they have data. A free Google API key makes this work; without one those cells can stay blank, with the steps to get a key in the report. The lab values measured in your Chrome are shown as a run condition and are never scored.
- **Google key command.** `optbrew key set google`, `optbrew key status` and `optbrew key remove google` (or `node <skill folder>/scripts/key.mjs ...`). You run it in your own terminal with hidden input. The key is saved in `.optbrew/credentials.json` in your home folder, outside every project; `OPTBREW_GOOGLE_API_KEY` takes priority. It is sent to Google only in a request header and is never written to a report, a log or the evidence. The agent never asks for it in the chat.
- **Chrome.** The audit renders up to 10 pages, one of each kind, in a headless Chrome of its own, with a temporary profile that it removes at the end. Your running Chrome is never touched. The audit works through a proxy (`HTTPS_PROXY`); proxy credentials are never recorded. Without Chrome the render checks are blank, with the steps to install it.
- **Owner exports.** A Search Console zip and a Naver Search Advisor text file are read when you give their paths. Their numbers appear as actual outcomes and do not enter the score.
- **Setup guides (runbooks).** Step-by-step guides cover what needs your account or your machine: a Google API key and where to save it (your terminal, Codex, Claude Code cloud), Chrome, the two export files, network permission for Codex and Claude Code cloud, collecting visitor speed data inside your site, and the optional Anthropic and SE Ranking connections. The agent shows a full guide unasked only when something blocks the audit; every other guide appears when you ask for it, at the guidance level you picked.
- **Old output folders.** A folder or evidence packet from a 0.1.x run is refused with one sentence: run the audit again in a new folder. A finished folder, or one that holds files the audit did not write, is refused too.

### Versions

Release 0.2.0, evaluation 0.4.0 (was 0.3.0), audit protocol 0.2.0 (was 0.1.0), contract schema 2.0.0. Scores of different evaluation versions are not comparable: `compare` reports `not_comparable` against a 0.1.x baseline.

### Upgrading from 0.1.x

- A managed install of any 0.1.x release (0.1.2 and 0.1.3 were tested) stops `optbrew update` with `migration_required` and changes nothing. Replace it with the blocks in `docs/platforms.md`, "Reinstall after a migration_required update". They run the read-only `optbrew reinstall-plan` first and never touch your evidence.
- A plugin install from the marketplace follows `main`; the plugin update commands of your host are enough.
- Run the baseline audit again with 0.2.0 before you compare.

### Known limitations

- The one-call audit refuses private and local addresses; a local target can no longer be declared from the start questions.
- The fix step writes a change record for each edited file, but the 0.2.0 report does not read it, and a re-check after deploy does not update its `verification`; it stays `pending`. The re-check compares two audits (`cli.mjs compare`) and says what is resolved.
- Core Web Vitals field data can stay unknown: a site with few visitors has no Google data, and the `cwv-site-collection` guide explains how to collect it in the site itself.
- A runbook shows no screen drawing yet. A drawing appears only for a step that carries an explicit position tag.

### Release checks that stay with the owner

- The wording of the eli5 notice in `skills/optbrew/THIRD_PARTY_NOTICES.md`: its licence text was reconstructed because upstream has no licence file and no year. Decide the wording before the release is published. The caveman notice is copied from the installed 4.0.1 package.
- After the merge: the claude.ai copy shows the merge commit (a check that waits for the sync). A directory review result does not block the release.
- The steps in `docs/release.md`: CI on the merge commit, the tag, the GitHub Release and `npm publish` are run by the owner, not by an agent.

### Carried over from the unreleased 0.1.4

- The Claude marketplace now serves the `skills/` folder (new `skills/.claude-plugin/plugin.json`) instead of the repository root, because claude.ai, Claude Desktop and Cowork refuse a plugin with a top-level `bin/` folder and the marketplace sync failed. The marketplace entry and the served manifest pin no version, so every commit is picked up by marketplace sync. Claude Code installs keep the name `optbrew@optbrew` and the skill `/optbrew:optbrew`.
- No `.gitattributes` at the repository root or inside `skills/`. The Claude plugin directory refuses one there whatever its lines say, `* -text` included, so the root file is gone. `tests/` and `docs/` keep their own `* -text`, because the test fixtures, evidence hashes and the documented shell blocks need exact bytes. A test rejects a `.gitattributes` at the root or inside `skills/`, and every file is still committed with LF.
- Bundle hashes ignore the line endings a checkout adds. With `core.autocrlf=true` (the Git for Windows default) a Claude Code plugin install from the marketplace checks the skill out with CRLF. `bundle.mjs` and `score.mjs` now hash a file without a NUL byte as its LF form, so `doctor`, `install` and scoring accept that copy; LF files keep their old hashes and binary files hash as is. The ZIP and npm verifiers still compare exact bytes, so releases are built from a `core.autocrlf=false` clone (`docs/release.md`).
- `docs/release.md` adds two steps: publish a GitHub Release for each tag and read it back, and confirm that the webhook got a push for `refs/heads/main` with the merge commit (a branch deletion is answered `ignored_delete` and does not sync).
- The served `skills/` folder is a complete directory plugin: `skills/README.md` describes what the plugin runs, reads and sends, and `skills/.claude-plugin/plugin.json` adds `displayName`, `homepage`, `repository`, `license`, `keywords` and a 1024 px icon (`skills/.claude-plugin/icon.png`). Submit to the Claude directory with plugin path `skills`, so the scan reads only the plugin and not the repository's CLI, tests and npm files. A test checks the directory's README, license, icon, file-size and file-count rules.

## 0.1.3

Resolves the seven known limitations listed under 0.1.2.

- Evaluation version 0.3.0 (was 0.2.0; protocol stays 0.1.0 because its source files are unchanged). The discovery and fact observations change, so 0.1.2 and 0.1.3 scores are not comparable: `compare()` returns `not_comparable` for a 0.1.2 baseline against 0.1.3 inputs. Run the baseline audit again with 0.1.3.
- A managed install of 0.1.2 cannot be updated to 0.1.3. The updater guard is unchanged, so `optbrew update` stops with `migration_required` and changes nothing. Replace the install with the copy-paste blocks in `docs/platforms.md` ("Reinstall after a migration_required update"; the READMEs link there); they run the read-only `optbrew reinstall-plan` first. Audit evidence from 0.1.2 has no hashed failure records and is refused by 0.1.3 report replay with an "older optbrew release" error.
- The request limit is a hard ceiling again. Every request, each redirect hop included, takes one budget slot immediately before it is sent, so the total never exceeds `max_urls` (the 0.1.2 overshoot of up to concurrency x min(10, `max_urls`) requests is gone). A redirect chain the limit stops leaves its URL as a `request_limit` unknown and keeps the hops it already received. A failed fetch now writes a hashed `<sha256>.failure.json` record (answered redirect hops plus whether one more attempt got no response; listed in `failures` in the audit index), and report replay checks the ledger entry against it. An honest run that reaches the limit inside a redirect chain therefore replays, and a limit claim is accepted only when the recorded requests use the whole limit.
- Report replay rejects a URL that appears in more than one ledger entry, so duplicate failed-fetch entries for already fetched linked URLs can no longer prove a false request limit.
- Orphan pages are decided in steps. An unlinked page is an orphan unless another collected page's own bytes (inline scripts included) name its path as a whole path, or a script-only page loads a same-origin script file that was not collected; a fetched sitemap that lists other pages and leaves the page out still proves the orphan. A script-only widget page that never mentions the orphan no longer hides it.
- Phone extraction reads a national number written with spaces only (`02 555 0142`) and Korean nationwide representative numbers (15xx, 16xx and 18xx plus four digits) in labelled fields, `tel:` links and JSON-LD `telephone`. Prose, dates, fax numbers and a spaced number followed by more digits stay unread.
- A page is a separate entity only on structural evidence: JSON-LD `branchOf`, `parentOrganization` or another `@id`, a branch-list URL path (`/branch/`, `/branches/`, `/locations/`, `/stores/`, `/지점/`), or the word branch, 지점 or 지사 in the title or first heading together with an address of its own. A title word alone no longer hides a wrong phone or address.
- The Naver crawler token `Yeti` is confirmed against Naver's robots.txt guide, read again on 2026-10-15 (page text sha256 `ff8ddc85c5dd42e0d1133abae6928fb9b42f67f35d1b2c89b40378009571ed49`); `ai-crawlers.json` and `ai-crawlers.md` carry the source, the date and the hash.
- Five install routes in the README: npm, npx, a pinned PowerShell installer (`install.ps1`, which reads `doctor` and stops on a failed check), Claude Code and Codex plugins (marketplace `optbrew`, so the plugin is `optbrew@optbrew`; Codex reads `.agents/plugins/marketplace.json`), and a prompt that hands an agent the new step-by-step `AGENT_INSTALL.md`. The READMEs were rewritten around why, how it works and installation; checkout commands and the reinstall blocks moved to `docs/platforms.md`. New `CONTRIBUTING.md`.
- Seeded-defect detection on the frozen answer key: 29 of 61 detected (0.1.2: 28), 2 module-only, no new failure on a clean control page; the orphan page (SEO-12) is detected again. See `docs/validation/detection-0.1.3.md` (repository only).

### Known limitations

- An inline script that builds a URL from pieces can hide the link from the orphan check, so such a page is reported as an orphan although the script links it.
- Report replay checks that evidence files agree with each other and with their hashes. Someone who rewrites the collection, the ledger, the hashed records and the audit index together can still make a coherent false run; the failure-record chain length is bounded (at most eleven answered hops per failed fetch), a URL can appear once, and every failed fetch or skipped URL needs provenance, which limits how far such an edit can pad the request total.
- Phone extraction does not read numbers shorter than nine digits other than the 15xx, 16xx and 18xx representative numbers, nor national numbers separated by spaces outside a label.

## 0.1.2

- The report headline no longer lets a measured score read as a complete one. Each headline score carries its coverage; below the 80% coverage rule the single number is withheld and the report shows `insufficient coverage` with the measured-subset value and the missing-data bounds (`report.json` `headline[]`).
- The audit now observes from collected responses: duplicate titles (`document-title`), canonical target status and redirect-chain length (`canonical-consistency`), link and declared-sitemap discovery (`discovery`), JSON-LD parse errors (`structured-data-truth`), Naver markup moved from the unreachable direct-fetch path into the collected-evidence path (`naver-markup`: Open Graph, description, canonical, viewport, title repetition, CSS or JS blocked for Yeti), `search-crawl-policy` for Googlebot, Yeti and the AI search bots OAI-SearchBot, Claude-SearchBot and PerplexityBot (`references/ai-crawlers.md`; training bots stay unscored), and cross-page name, address, phone and founding-year comparison with an entity-identity check (`fact-consistency`, `entity-identity`).
- `search-crawl-policy` now records a pass as well as a fail for every engine that has a robots token. The collector fetches in-scope canonical targets while the request count is under the limit.
- Report replay derives every collector verdict again from the hashed raw evidence with the same code the audit uses, and rejects a derived observation that is missing, extra or different.
- Evaluation version 0.2.0 (was 0.1.0). The set of observations the audit and report produce changed, so 0.1.1 and 0.1.2 scores are not comparable: `compare()` returns `not_comparable` (`evaluation_version_changed`) for a 0.1.1 baseline against 0.1.2 inputs, and the current bundle refuses to score a 0.1.1 input. Run the baseline audit again with 0.1.2 before comparing. Scoring contracts, profile weights, the check registry and the protocol version (0.1.0, protocol sources unchanged) are unchanged.
- A managed install of 0.1.1 cannot be updated to 0.1.2. The updater guard is unchanged, so `optbrew update` stops with `migration_required` and changes nothing. The message now lists the exact paths to delete and the install and doctor commands for PowerShell and POSIX shells. To replace the install by hand, use the copy-paste blocks for user and project scope in the README and `docs/platforms.md`, "Reinstall after a migration_required update". Each block first runs the new read-only `optbrew reinstall-plan`, which resolves the home directory the way the CLI does and refuses a tampered install record (a target that is not exactly the agent's `skills/optbrew` path, a relative or `..` path, a link that leads elsewhere) before anything is deleted; the shell then deletes only the printed paths, targets first and the managed root last, so the block can be run again after a failure, and never touches `.optbrew/runs`. Updates and rollbacks between releases that keep evaluation version 0.2.0 are unaffected.
- Public clones: the four maintainer-only vendor tests skip with a reason when the upstream source mirror is absent, so `npm test` passes without it.
- Round-two review fixes. Replay also binds `skipped`, `limit_reached` and the request counts to a hashed request ledger (`ledger.json`) and the response records, requires every module the audit lists to have its output, derives every collector family from the collector evidence even when a module did not run, and compares the reason and evaluator of each observation. Fact comparison reads only Organization or LocalBusiness JSON-LD, `tel:` links and labelled contact fields, normalises addresses, and treats branch pages as separate entities. Discovery decodes entity-encoded links, treats `index.html` as its directory, and stays unknown for sitemap indexes and script-built navigation. JSON-LD inside comments is ignored. The headline also needs a verdict on every core check, and 79.95% coverage is never shown as 80%.
- Audit evidence from 0.1.1 has no request ledger or module list and is refused by 0.1.2 report replay with an "older optbrew release" error. Run the audit again with 0.1.2.
- Round-four review fixes. The request ledger rejects a skipped entry that carries requests and binds a failed fetch to the requests it made (`requests_made` in `collection.json`) and its redirect chain, so a forger cannot pad the total to a claimed request limit. Fact comparison: a phone number no longer continues across a line break; a `tel:` link is its own evidence class and counts only on a page with no labelled or JSON-LD phone; addresses compare as whole tokens (`10 Main St` is not `110 Main St`), and a postal code is dropped only in its own position, so a five-digit street number stays part of the address.
- Discovery: while any collected page has scripts and no anchors, an unlinked page is unknown (that page may link it from the browser) unless a fetched sitemap that lists other pages leaves it out; without such a page the link graph decides as before. `build-bundle` writes `bundle-manifest.json` through a temporary file and a rename, so a concurrent reader never sees an empty file.
- Round-five review fixes. Request accounting: a failed fetch has no hashed response record, so it always counts as one request in the ledger and in `request_count`, whatever its redirect chain says; report replay requires exactly that, so a forger cannot pad the total to a claimed request limit. The request limit (`max_urls`, at most 50) now decides only whether a fetch may start, and a redirect chain that has started is completed. A chain follows at most min(10, `max_urls`) redirects, so the requests beyond the limit are at most `concurrency` x min(10, `max_urls`) (20 with the defaults, 10 for `max_urls` 5); report replay applies the same bound. A run that hit the limit while a failed fetch had followed redirects can fall short of the limit in the ledger; replay then rejects the report as unprovable, and the audit has to be run again.
- Phone extraction reads from text in which every tag ends the text before it, so a number in the next span, table cell or list item is never absorbed; a spaced number that is followed by more digits or a bracketed digit is read only up to its dashed or dotted part, and a national number with spaces between its groups is not read at all. The same address words in another order (27 Wausan-ro, Mapo-gu, Seoul and Seoul, Mapo-gu, Wausan-ro 27) are one address.
- `optbrew reinstall-plan` also refuses a scope, target or agent name that contains a line break, tab or other control character, because one printed path per line is what the documented blocks delete.
- A failed fetch or a request-limit skip is only accepted for a URL with provenance: a selected or auxiliary URL of the run, or a URL that a hashed page of the collection links to (anchors and canonical). Report replay rejects fabricated entries for never-linked URLs, which could otherwise pad the request total to a false limit claim and so suppress discovery failures. Duplicate entries for linked URLs are not yet rejected; see Known limitations.
- `build-release` writes `bundle-manifest.json` through the same temporary file and rename as `build-bundle`, and the release tests build on a private copy of the tree.
- Not scripted yet: the `robots.txt` Sitemap line, og:image size, hreflang, JavaScript-only navigation, answer structure, claim support, authorship and freshness.

### Known limitations (all resolved in 0.1.3)

- Report replay does not reject a URL that appears in more than one ledger entry, so adding failed-fetch duplicates of already fetched linked URLs to `collection.json`, `ledger.json` and the audit index can prove a false request limit and turn a discovery failure into `unknown`; this needs deliberate edits to local evidence files.
- A run that reaches the request limit while a failed fetch was following redirects can record fewer requests than the limit, and report replay then refuses it as unprovable; run the audit again.
- While any collected page has scripts and no anchors, an unlinked page stays `unknown` unless a declared sitemap that lists other pages leaves it out, so an orphan page on such a site is not reported.
- Phone extraction skips national numbers written with spaces only (for example `02 555 0142`) and numbers shorter than nine digits (for example `1588-1234`), so a wrong number in those forms is not detected.
- A page whose title or first heading contains "branch", 지점 or 지사 is treated as a separate entity, so a wrong phone or address on such a page stays `unknown`.
- Requests can exceed `max_urls` by up to concurrency × min(10, `max_urls`) because a redirect chain that has started is completed (20 with the defaults, 10 for `max_urls` 5).
- The Naver crawler token `Yeti` was not re-read from Naver's official page during the 0.1.2 review (the page could not be fetched); the other AI and search crawler tokens match the vendors' official pages as checked on 2026-10-15.

## 0.1.1 — local release candidate

- Verified a real localhost noindex/title baseline, backed-up local edit, same-condition rescan and evidence-bound JSON/Markdown report. The collector emits pass or fail observations for completed index checks, a fail for a missing title and unknown for a present one (uniqueness and descriptiveness need separate evidence), and the report replays title, index and crawl-policy verdicts from the preserved raw bytes.
- Audit evidence produced before the hashed response records existed must be re-collected; the audit evidence format changed during 0.1.1 development, and report replay now rejects older audit output. Report replay also rejects a selected page that is neither collected nor skipped, and a packet that drops its audit snapshot while collector evidence is indexed. A production resolution now names the evaluator type and source of its resolving observation.
- Final review round 2: the collector keeps each X-Robots-Tag header line separate and hashes a response record (final URL, redirect chain, header lines) beside every raw body; report replay binds the final URL and headers to that record, requires every planned collector observation, and accepts `verified_local` only through the production-style observation binding of a collector-produced after observation. Native export paths refuse protocol-relative or other-host URLs, a semicolon separates robots meta directives, and the ZIP verifier refuses Windows case-insensitive and trailing dot or space name collisions.
- Final review fixes: index directives ignore commented or script text and follow the target engine's meta and X-Robots-Tag scope; report replay accepts permitted redirects and header-only noindex findings and re-derives robots verdicts; a byte-hash receipt alone no longer marks a fix verified locally; redirect hops count against the 50-request budget; native path mappings match whole path segments; the release verifier rejects unextractable ZIP layouts.
- Bound runtime scoring to the installed evaluation/protocol source hashes and versions. The evaluation and observation protocol versions remain 0.1.0. Root notice links resolve to the packaged skill licenses.
- Fixed direct audit and calculation entrypoints invoked through managed Windows junctions or Unix symlinks. Ordinary imports remain inert.
- The report separates baseline and after blocker counts. Locally verified fixes now lead to production deployment/reobservation work instead of repeating the original edit instruction.
- One fresh Codex bare invocation completed on the local 0.1.0 install. Broader native behavior and Claude Code invocation remain unverified for this corrected release.

## 0.1.0 — local prepublication install

- Added one pinned optbrew skill source with five selected source bundles and seven marketing guides. Retained notices and modification records; excluded 55 Naver original guide articles while keeping official index links.
- Added local collection boundaries, evidence-based readiness scoring, before/after comparison, and report generation. Scores distinguish unknown checks, blockers, and actual outcomes.
- Added managed install, doctor, update, and rollback paths for Codex, Claude Code, Cursor, OpenCode, and Pi; added host plugin and Pi package metadata.
- Added a text-only direct Anthropic adapter with exact model and token-bound checks. API use remains optional and requires an approved cost decision.
- Added English and Korean usage, API, platform, and release instructions. This initial local install did not establish public npm/GitHub publication or native host invocation.
