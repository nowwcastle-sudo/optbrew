# optbrew 1.3.0 Implementation Architecture

Version: `1.3.0` (release `1.3.0`, evaluation `1.3.0`, render cache `v3`, protocol `1.3.0`)

This document is the binding implementation specification for `optbrew 1.3.0` built on [CONTEXT.md](../CONTEXT.md) and ADRs `0001`–`0003`.

---

## 1. Repository & Runtime Layout

```text
optbrew/
├── CONTEXT.md                         # Canonical domain glossary
├── hooks.json                         # Antigravity native 3-event hook manifest (<50ms guard)
├── hooks/
│   └── hooks.json                     # Claude Code ("if": "Bash(*optbrew*)") + Codex (commandWindows) hooks
├── docs/
│   ├── adr/0001..0003.md              # Architecture decision records
│   └── architecture-1.0.md            # Implementation contract (refreshed for v1.3.0)
├── bin/optbrew.mjs                    # CLI binary entrypoint -> lib/cli.mjs
├── lib/
│   ├── cli.mjs                        # Unified CLI parser, in-process agent --ai guard & <= 1 KB JSON receipt
│   ├── paths.mjs                      # Host skill paths (codex, claude-code, antigravity, cursor, opencode, pi)
│   └── installer.mjs                  # Cross-platform user & project installer: install, uninstall, doctor
├── src/
│   ├── config.mjs                     # Defaults + optbrew.config.json + .sitebrew/project.json loader
│   ├── hook-guard.mjs                 # Zero-dependency <80 LOC 3-host PreToolUse/PostToolUse/Stop adapter
│   ├── ai-runner.mjs                  # Shared CLI runner orchestration + agent-session detector
│   ├── zip.mjs                        # Unified validated binary ZIP EOCD / central-directory parser
│   ├── secrets.mjs                    # Secret redaction (API keys, DB URIs, JWT, PEM, RRN)
│   ├── cas.mjs                        # .optbrew/objects/<sha256> Evidence CAS + runs manifests
│   ├── scope.mjs                      # Physically isolated production | preview | competitor scopes
│   ├── transport.mjs                  # Direct/proxy transport + DNS-pinned resolvePinned + bounded zlib + AIMD
│   ├── crawl.mjs                      # Unified crawler + ephemeral preview server + air-gapped static preview
│   ├── render.mjs                     # CDP renderer + DNS-pinned fetchPassiveAsset + 64 MB LRU cache (v3)
│   ├── cluster.mjs                    # 64-bit DOM tag-skeleton SimHash + URL route clustering
│   ├── html.mjs                       # Safe stripInert + link/meta/text + AI-readable markdown extractor
│   ├── checks/
│   │   ├── robots.mjs                 # Inlined RFC 9309 robots.txt parser (MIT attribution)
│   │   ├── crawl-index.mjs            # HTTP, redirects, robots matrix, noindex, canonical, sitemap
│   │   ├── content-meta.mjs           # Title, description, Naver OG, headings, hreflang, JSON-LD, conversion
│   │   ├── page-signals.mjs           # Snippet directives, Article dates, alt, viewport, HTTPS, lang, lastmod
│   │   ├── agentic.mjs                # 2026 Agentic Web pack (/llms.txt, ai-catalog/ard.json, RSS/Atom)
│   │   ├── render-perf.mjs            # Raw vs rendered diff, Lab CWV, CrUX/PSI field CWV, owner exports
│   │   ├── site-integrity.mjs         # Foreign-language hack & spam-post injection detection
│   │   ├── finding-gate.mjs           # Screen-view confirmation, back-office/noindex exemptions & review routing
│   │   ├── facts-sieve.mjs            # Deterministic Sieve (facts, stale dates, thin pages, siteChrome)
│   │   └── index.mjs                  # 34-check orchestrator & lens filtering
│   ├── judge.mjs                      # Micro-batch semantic queue + quote byte verifier
│   ├── judge-runner.mjs               # External CLI/API semantic batch runner (terminal sessions only)
│   ├── absence-recheck.mjs            # Full-page re-verification of "missing" semantic findings
│   ├── second-check.mjs               # Markup-guarded second check of deterministic rule findings
│   ├── recheck-queue.mjs              # 64-bit SimHash-deduped <= 20 KB agent recheck queue & verifier
│   ├── cite.mjs                       # Citation report builder & saved Naver AI Briefing parser
│   ├── cite-runner.mjs                # Citation answer runner + DNS-pinned grounding redirect resolver
│   ├── score.mjs                      # 3-Plane Readiness scorer + ship_readiness + ROI Root-Cause Cluster ranker
│   ├── source-map.mjs                 # Advisory Failure Topology + High-Entropy Token reverse indexer
│   ├── diff.mjs                       # Intersection diff + Ratchet CI gate (.optbrew/baseline.json)
│   ├── competitor.mjs                 # Isolated public-only --vs benchmark runner & comparator
│   ├── pipeline.mjs                   # Single-pass Unified Audit Pipeline coordinator
│   ├── i18n/
│   │   ├── ko.mjs                     # Korean labels, messages, remediation templates
│   │   └── en.mjs                     # English labels, messages, remediation templates
│   └── report/
│       ├── json.mjs                   # report.json writer
│       ├── md.mjs                     # report.md & fixes.md writer
│       ├── diagnostic-evidence.mjs    # 38-item explicit check & semantic coverage ledger
│       ├── visual-crops.mjs           # Validated opaque RGB PNG visual crop embedder
│       └── html.mjs                   # Hash-locked CSP vanilla JS single-file report.html writer
├── skills/optbrew/
│   ├── SKILL.md                       # <= 120-line AI-native progressive-disclosure skill
│   ├── agents/openai.yaml             # OpenAI/Codex trigger metadata ($optbrew)
│   └── references/
│       ├── ai-crawlers.md             # Search, AI-answer, training & agentic discovery matrix
│       ├── manual-audit.md            # Zero-CLI fallback quick-check protocol
│       ├── owner-telemetry.md         # Plane 3 GSC/Naver exports & aggregate performance templates
│       └── policies.md                # Scoring, schema truth & execution authority boundaries
├── scripts/
│   ├── build-release.mjs              # Deterministic skill ZIP builder (includes hooks.json & hooks/)
│   ├── build-codex-directory.mjs      # OpenAI plugin directory bundle builder
│   ├── verify-release.mjs             # 6-manifest + ZIP + npm tarball verifier
│   ├── scan-secrets.mjs               # Fast batched secret scanner (git cat-file --batch)
│   ├── check-skips.mjs                # Zero-skip test suite invariant verifier
│   ├── test.mjs                       # Unified test runner (parallel unit + serial Chrome)
│   └── validate-plugin.mjs            # Closed-schema portable plugin manifest validator
└── test/                              # Unit, calibration corpus, Chrome & Stage-3 contract suites
```

---

## 2. Unified CLI, Agent Session Guards & Compact JSON Receipt

### 2.1 Commands

```text
optbrew [pulse|audit|preview|ci] [<target>] [--sitebrew <dir|file>] [--ai auto|claude|codex|anthropic|none]
        [--emit-judge-queue|--judge-file <file>] [--emit-recheck-queue|--recheck-file <file>] [options]
optbrew preview --dir <local-build> --static-preview [--allow-hardlinks] [--only <lens>] [--out <dir>] [--json]
optbrew cite <site-url> [--question <text>]... [--ai auto|claude|codex|anthropic|none] [--naver-html <file>]... [--out <dir>]
optbrew compare --before <report.json> --after <report.json> [--cite-before <cite.json> --cite-after <cite.json>] [--out <dir>]
optbrew performance --import <aggregate.json> --out <new-dir> [--lang ko|en] [--json]
optbrew install|uninstall|doctor [--agents <csv>] [--scope user|project] [--project <dir>] [--home <dir>]
```

- **In-Process Agent `--ai` Guard (`OB-05`)**: When agent-session environment markers (`OPTBREW_AGENT_SESSION=1`, `CLAUDECODE`, `CODEX_THREAD_ID`, `CODEX_SANDBOX`, `ANTIGRAVITY_AGENT`) are present, CLI audit commands and `cite` refuse any `--ai` value other than `none` with exit code `2` and direct the agent to `--emit-judge-queue` / `--judge-file` and `--emit-recheck-queue` / `--recheck-file` (or `cite --ai none`).
- **3-Host Hook Adapter (`src/hook-guard.mjs`)**: Enforces `<50ms` `PreToolUse` blocking of `--ai != none`, `optbrew cite` without `--ai none`, and direct raw-file edits/patches to `.optbrew/baseline.json`, `.optbrew/objects/**`, `.optbrew/runs/**`, and generated report artifacts (`report.json`, `report.html`, `compare.json`, `cite.json`), plus `PostToolUse` + 1-shot circuit-broken `Stop` reminders for unconsumed emitted queues.
- **Compact `<= 1,024` UTF-8 Byte `--json` Receipt (`OB-03`)**: Audit `--json` stdout emits `{ schema_version, run_id?, status, ship_readiness, exit_code, entry_gate, coverage, top_fixes, queue_paths, reports }` guaranteed `<= 1,024` UTF-8 bytes.
- **SimHash-Deduped Recheck Queue (`src/recheck-queue.mjs`)**: `--emit-recheck-queue` writes `recheck-queue.json` (`{ version: 1, report_sha256, absence_items, second_check_items }`) deduplicated by 64-bit DOM SimHash cluster (`<= 10` items total, `<= 1,500` chars `unseen_span` per item, `<= 20 KB` total). `--recheck-file <path>` verifies verbatim quotes against full page text for `absence_items` and enforces `markupConfirmed` P0/P1 protection for `second_check_items`.

---

## 3. Core Engine, Passive Subresource Rendering & 34-Check Catalog

- **Air-Gapped Chrome + DNS-Pinned Passive Subresources (`src/render.mjs`, `RENDER_CACHE_VERSION = 3`)**:
  - Chrome stays 100% network-air-gapped (`--proxy-server` blackhole + `--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`), and `staticPreview: true` remains 100% network-free (`--allow-hardlinks` opt-in for pnpm/Nix stores while keeping `nlink === 1n` default protection).
  - In `production` and `competitor` scopes (unless `--block-third-party` is passed), cross-origin `GET` requests for `Stylesheet` (`<= 2 MB`), `Font` (`<= 4 MB`), and `Image` (`<= 8 MB`) are fetched in Node via `resolvePinned` + `isBlockedIp` on every hop (`<= 3` redirects, rejecting `https: -> http:` downgrades, `localhost`/`*.local`/`*.internal`/single-label hosts, and all private IPv4/IPv6/CGNAT/ULA/NAT64/mapped CIDRs), stripping `Cookie`/`Authorization`/`Set-Cookie`, enforcing strict MIME match + `X-Content-Type-Options: nosniff`, per-page budget (`<= 40` assets, `<= 25 MB`, `4s` timeout), and a per-audit `<= 64 MB` in-memory LRU cache (`<0.5ms` cross-tab reuse). Cross-origin failures never enter `brokenImages` or `console_errors` (zero internal port-scan oracle).
  - Fast Chrome cleanup (`src/chrome-cleanup.mjs`) terminates tracked `owner.json` PIDs via `taskkill /T /F` and skips `powershell.exe Get-CimInstance` whenever profile removal or tracked PID termination already succeeded.
- **34-Check Deterministic Catalog (`src/checks/index.mjs`)**:
  - Retains all 31 core technical, Naver, schema, link, fact, render, field, and site-integrity checks plus 3 deterministic 2026 Agentic Web checks (`src/checks/agentic.mjs`):
    - `llms-txt-valid` (`P2`, `ai,agentic`): `404` -> `not_applicable`; `200` rejects HTML soft-404s and verifies `>= 50`B, `# H1`, and Markdown links.
    - `ard-catalog-valid` (`P2`, `ai,agentic`): `404` -> `not_applicable`; `200` validates `/.well-known/ai-catalog.json` or `ard.json` JSON metadata & resource descriptors.
    - `rss-feed-discoverable` (`P2`, `naver,agentic`): absent -> `not_applicable`; declared RSS/Atom `<link rel="alternate">` validates HTTP(S) `href`.
- **Cross-Platform Installer (`lib/installer.mjs`)**: Supports both `--scope user` and `--scope project` across Windows, macOS, and Linux, retaining `rejectLinkedAncestors` symlink/junction containment checks on all platforms while applying POSIX `geteuid`/mode checks when available.
