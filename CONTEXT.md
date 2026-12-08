# optbrew

Search, Naver, and AI-answer readiness audit and source remediation tool for coding agents and site operators.

## Language

**Audit Target**:
The website or local build being evaluated in a single run, strictly classified as either `production` (public internet host), `preview` (local build or loopback server), or `competitor` (external benchmark site).
_Avoid_: Site, scan target, local mode

**Dual-Plane Audit**:
Evaluating the served observation plane (HTTP bytes, headers, rendered DOM, Core Web Vitals) alongside the advisory source repository plane (`--repo`) so multi-page symptoms collapse onto their owning source file candidates.
_Avoid_: Full-stack audit, AST scan

**Unified Audit Pipeline**:
The single execution engine that runs collection, optional headless rendering, clustering, deterministic checks, optional micro-batch judging, advisory source mapping, scoring, and reporting behind ergonomic `Audit Mode` CLI presets (`pulse`, `audit`, `preview`, `ci`).
_Avoid_: Multi-step preflight workflow, separate scan modes

**Page Cluster**:
A group of audited pages sharing a DOM tag-skeleton signature or URL route pattern (`template_id`).
_Avoid_: Page bucket, template group

**Root-Cause Cluster**:
A ranked set of identical check failures (`template_id + check_id`) grouped by `Page Cluster` so multi-page defects trace back to one template, layout, or configuration cause.
_Avoid_: Issue list, flat finding dump

**Audit Mode**:
An ergonomic preset (`pulse`, `audit`, `preview`, `ci`) selecting default page caps, concurrency, transport boundary, and pass/fail exit behavior on top of the Unified Audit Pipeline.
_Avoid_: Separate audit engine, scan type, CLI preset

**Project Config**:
The optional `optbrew.config.json` file stored in a repository root holding user-confirmed brand facts (`confirmed_facts`), target search questions, locale, and excluded paths for consistent re-audits and CI gates.
_Avoid_: Answers packet, intake form

**Hard Gate**:
An interactive approval pause reserved strictly for untrusted proxy egress, local file modification, paid third-party calls, or publishing actions; routine read-only auditing runs without an intake prompt wall and non-interactive `ci` mode fails closed rather than prompting.
_Avoid_: Intake questionnaire, upfront confirmation

**Evidence CAS**:
The `.optbrew/objects/<sha256>` Content-Addressed Storage (CAS) object store holding raw wire and decoded HTTP bytes, rendered DOM snapshots, and composite-key verified judgments for lossless incremental reuse across `pulse` and `audit`.
_Avoid_: Frozen run folder, replay ledger

**3-Plane Readiness**:
Orthogonal scoring that separates Plane 1 (Technical & Structural Readiness, 100% deterministic), Plane 2 (Semantic & AI-Answerability Readiness, optional LLM evaluation), and Plane 3 (Real-World Field Telemetry from Chrome User Experience Report / PageSpeed Insights / Search Console / Naver exports) so missing external keys or telemetry never hide technical readiness.
_Avoid_: Single provisional score, blended score

**Deterministic Sieve**:
A zero-token pre-filter run across 100% of collected pages before any LLM judging to surface `confirmed_facts` vs inferred contradictions, stale dates, thin content, and site chrome noise without guessing.
_Avoid_: Full-page LLM crawl, blind sampling

**Advisory Source Map**:
Failure-topology and high-entropy token reverse indexing over `--repo` that attaches candidate `relative/path:line` remediation hints and confidence (`exact`, `candidate`, `runtime_or_cms`) to fixes without affecting scores or CAS identity.
_Avoid_: Framework parser, AST transformer

**Fix Spec**:
A structured remediation contract attached to every `Root-Cause Cluster` naming the target layer (`global`, `template`, `page`, `edge_or_external`), source candidates, safe prompt parameters, and a reproducible verification command.
_Avoid_: Markdown checklist, generic advice

**Live Preview Inspector**:
Client-side visualizers built into `report.html` showing how each audited page appears in Google SERP, Naver SERP, KakaoTalk/Open Graph cards, and an AI Search Bot's extracted plain-text view.
_Avoid_: Mock screenshot, external preview widget, Live Preview payload

**Competitor Benchmark**:
A bounded, strictly isolated read-only comparison (`--vs <url>`) against one public competitor origin under conservative rate limits (`concurrency: 2`, `robots.txt` respected, hard cap 15 pages) rendered side-by-side in reports.
_Avoid_: Competitive scraping, SEO spy
