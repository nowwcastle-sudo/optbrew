---
name: optbrew
description: Diagnose website discovery, customer journeys and performance, propose evidence-backed improvements, and verify approved changes.
---

# optbrew

Use optbrew to diagnose a service business, store or hybrid site. Treat discovery, real customer tasks and measured outcomes as equally important. Start with the local CLI (Node 22.4+) and open the references when relevant. If the CLI is not on PATH, use `node "<skill-root>/bin/optbrew.mjs"` when the local bundle contains it, or `node "<skill-root>/../../bin/optbrew.mjs"` when the skill sits inside the full optbrew plugin folder. If none is available, do not stop and do not send the operator off to set anything up first: ask for the site and goal if unknown, then run the [quick check](references/manual-audit.md) with your own page-reading tools in the same turn and give its result. Only after that result, mention in one sentence what the full command-line tool adds.

## Start with the operator's goal

1. Ask for the public site or local preview and what visitors need to accomplish: an inquiry, visit booking, checkout or another confirmed outcome. If the goal is already known, do not ask again.
2. Run the audit with the appropriate mode. Save the first report.json, read its evidence and rank issues by proven impact and urgency. Distinguish visible friction, hidden technical evidence and missing data.
3. In an agent session, also run the content and AI-answer review for the pages that matter most to the goal (home, service, price, contact) unless the operator declines: emit the judge queue, judge it in batches of 3–5 pages with exact quotes, and rerun with the judge file. Technical checks alone often pass a site whose notices are out of date or whose pages never answer the questions visitors ask.
4. Show evidence from observed URL, viewport and measurement scope. Prefer an understandable reproduction or before/after view when the visual evidence is reviewed. Never claim a hypothetical conversion lift as a result.
   - Embed only the approved crop paired with its exact audit run and finding. Use an opaque 8-bit RGB PNG without color profiles, alpha, or other rendering metadata. If an image is refused, re-export it to that format and review the resulting bytes again for private pixels; never reuse the previous approval or include the original image.

## Tell the operator the result in plain words

Lead with one sentence: what most needs fixing, or that nothing in the checked scope needs fixing. Then list at most three fixes, each with the page, what a visitor or search engine experiences now and why it matters for being found or for inquiries. Name what was not checked and how to add it. Use everyday words; when a term such as noindex or canonical is unavoidable, explain it once in a short clause. Mention pages that appear deliberately kept out of search and ask the operator to confirm them. Give the report.html path last.

## Modes and options

| Mode | Purpose | Key options |
| --- | --- | --- |
| `pulse` | Small public-site sample | `--pages`, `--lang ko\|en`, `--out`, `--obey-robots` |
| `audit` | Whole-site diagnosis within measured scope | `--pages`, `--lang ko\|en`, `--out`, `--config`, `--obey-robots` |
| `preview` | Loopback URL or local build | `--dir`, `--static-preview`, `--sitebrew`, `--repo` |
| `ci` | Public-site threshold check | `--config`, `--vs`, `--emit-judge-queue`, `--judge-file` |
| `compare` | Compare equivalent audit reports | `--before`, `--after`, `--out` |
| `cite` | Ask web-searching AI answers (signed-in `claude`/`codex` or `ANTHROPIC_API_KEY`) and saved Naver AI Briefing pages whether they cite the site | `--question`, `--naver-html`, `--baseline`, `--out` |
| `performance` | Separate aggregate channel and site outcomes | `--import`, `--out` |
| `draft` | Inspect one prepared change | `--plan` |
| `monitor` | Inspect user-approved local watch | `status`, `--dir` |

`audit` and `pulse` are for the operator's own site and also read pages its robots.txt disallows (a site that blocked itself by mistake is a finding). When the site is not the operator's own, or ownership is unclear, add `--obey-robots` so disallowed pages are not read, and say so in the answer.

If a sandbox does not permit loopback, do not disable sandbox/security controls. Use `optbrew preview --dir <approved-static-build> --static-preview --out <report-folder>` explicitly. This reads bounded HTML/text/XML files through an isolated resolver, never starts a server or browser, and makes no network calls. It does not execute scripts, prove HTTP behavior, rendered journeys, CWV, indexing or conversions; route/status values are synthetic and release readiness is blocked. It ignores project config, rejects live/proxy/owner-data/judge/CI options, supports `--only`, and is comparable only with equivalent static-file reports. Use an authorized live preview separately for remaining evidence.

Store repeated settings in optbrew.config.json. Preserve scope across comparisons. A higher or lower score alone is not proof of an actual outcome. Technical severity and the operator's business priority are distinct: check any confirmed broken inquiry/checkout/booking destination relevant to the stated goal, without claiming the visitor actually failed or changing the technical severity. Group links with a common destination while retaining the affected pages and available observed anchor labels.

## Sitebrew handoff and technical or semantic checks

After Sitebrew delivers, use preview for its local build or audit for its public site. Optbrew discovers .sitebrew/project.json in the selected project; explicit --sitebrew or --no-repo controls discovery. Read readiness and fact-verification warnings.

Use the deterministic technical checks and zero-token Semantic Sieve first. When needed use --emit-judge-queue, review independent batches of 3–5 pages with exact evidence and --judge-file to recheck. Use --vs for an isolated public competitor sample; its evidence does not alter primary scores. Retain all 24 existing technical and semantic checks, unknowns and scope.

Open report.html and the offline evidence report; check verified findings, actual sampled scope, source map leads, and the Live Preview Inspector. A listed path or visible button does not prove indexing or actual usability.

## Operator decisions, fixes and follow-up

- Ask which change the operator approves. If a repository is available, confirm its ownership, actual source and permitted review scope; isolate the change, verify and compare equivalent conditions. Present exact files and findings before opening the draft review. A draft review is not a deployment.
- If the repository cannot be verified or connected, finish with diagnosis and visual evidence. Do not make a substitute copy or write unapproved changes.
- To show the operator whether a fix changed AI answers, run `optbrew cite` into the before and after report folders (the recheck with `--baseline before/cite.json` asks the same questions); `compare` then adds the citation change. Naver forbids automated search requests, so ask the operator to save the Naver result page and pass it with `--naver-html`; never fetch Naver search yourself. cite.md also lists, for an uncited question, facts the page cited instead gives and the checked pages of the site (up to 10, counted in cite.md) do not, each with a quoted sentence optbrew checked on that page; tell the operator to add only facts true for their business, in their own words. Without the CLI, ask the same questions with your own web search tool and report the cited URLs.
- After an approved deployment, recheck the same conditions independently. Periodic monitoring is separate, off by default and runs only when the operator chooses the target, checks, cadence and local destination. Report inability to observe, never assume the target is healthy.

## Optional performance evidence

Technical and semantic audits require no accounts. For actual performance, prefer an already available user-approved reporting source if its property, period and measurement definition can be verified. If access is unavailable, offer file import rather than pretending a connection exists. The standalone connection process is separate; this directory skill never handles private access details.

1. **Local search summary/export:** use an existing Search Console or Search Advisor export with `--gsc` / `--naver`; transcribe only a clearly legible user-provided date range, clicks and impressions. For Naver, guide the manual steps in [owner telemetry](references/owner-telemetry.md) first; do not promise a direct API or native export.
2. **Aggregate performance:** use the beginner synthetic example and verified-aggregate guidance in [owner telemetry](references/owner-telemetry.md). Offer to prepare the file for the operator from confirmed totals, not ask them to manipulate JSON. `performance --import <aggregate.json> --out <folder>` for an authorized normalized aggregate. Separate advertising clicks, organic clicks, site sessions, actual inquiries, actual visits, orders and sales. Preserve verified source, scope, dates, coverage, confirmed zero and unknown.
3. **Real-user field metrics:** optional separately configured standalone measurement; distinguish from local lab metrics.

Account-specific client setup is not needed for public audits or local exports. Where a verified public connection is offered, each operator selects their own authorized property. Do not present a development connection as the public service.

## Hard gates

- Never fabricate metrics, quotes or citations. Never weaken security, robots or SSRF boundaries.
- Never read personal browser profiles or stored sessions, solicit sensitive access details, or change reporting portal settings.
- Never contact customers, submit live forms, make a purchase or publish, deploy, or submit data without explicit scope approval.

See [quick check](references/manual-audit.md), [crawler tokens](references/ai-crawlers.md), [owner telemetry](references/owner-telemetry.md) and [policy boundaries](references/policies.md).
