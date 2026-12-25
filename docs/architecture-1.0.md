# optbrew 1.0 Implementation Architecture

Version: `1.0.0` (release `1.0.0`, evaluation `1.0.0`, protocol `1.0.0`)

This document is the binding implementation specification for `optbrew 1.0.0` built on [CONTEXT.md](../CONTEXT.md) and ADRs `0001`–`0003`.

---

## 1. Repository & Runtime Layout

```text
optbrew/
├── CONTEXT.md                         # Canonical domain glossary
├── docs/
│   ├── adr/0001..0003.md              # Architecture decision records
│   └── architecture-1.0.md            # This implementation contract
├── bin/optbrew.mjs                    # CLI binary entrypoint -> lib/cli.mjs
├── lib/
│   ├── cli.mjs                        # Unified CLI parser & dispatcher
│   ├── paths.mjs                      # Host skill paths (codex, claude-code, antigravity, cursor, opencode, pi)
│   └── installer.mjs                  # 3-command installer: install, uninstall, doctor
├── src/
│   ├── config.mjs                     # Defaults + optbrew.config.json loader
│   ├── secrets.mjs                    # Secret redaction (API keys, DB URIs, JWT, PEM, RRN)
│   ├── keys.mjs                       # Local API key store (~/.optbrew/credentials.json)
│   ├── cas.mjs                        # .optbrew/objects/<sha256> Evidence CAS + runs manifests
│   ├── scope.mjs                      # Physically isolated production | preview | competitor scopes
│   ├── transport.mjs                  # Direct/proxy transport + dual-bounded gzip/deflate/br + AIMD
│   ├── crawl.mjs                      # Unified bounded crawler + ephemeral 127.0.0.1:0 static preview server
│   ├── render.mjs                     # Single-browser CDP renderer w/ merged Lab CWV & bounded tabs
│   ├── cluster.mjs                    # 64-bit DOM tag-skeleton SimHash + URL route clustering
│   ├── html.mjs                       # Safe stripInert + link/meta/text + AI-readable markdown extractor
│   ├── checks/
│   │   ├── robots.mjs                 # Inlined RFC 9309 robots.txt parser (MIT attribution)
│   │   ├── crawl-index.mjs            # HTTP, redirects, robots matrix, noindex, canonical, sitemap
│   │   ├── content-meta.mjs           # Title, description, Naver OG/repeat/viewport/resource, hreflang, JSON-LD, conversion
│   │   ├── render-perf.mjs            # Raw vs rendered diff, merged Lab CWV, CrUX/PSI field CWV
│   │   ├── facts-sieve.mjs            # Deterministic Sieve (provenance-split facts, stale dates, thin pages, siteChrome)
│   │   └── index.mjs                  # Check orchestrator, lens filtering & deduplication
│   ├── judge.mjs                      # --judge none|cluster|all micro-batch queue + quote byte verifier
│   ├── score.mjs                      # 3-Plane Readiness scorer + ship_readiness + ROI Root-Cause Cluster ranker
│   ├── source-map.mjs                 # Advisory Failure Topology + High-Entropy Token reverse indexer w/ repo sandbox
│   ├── diff.mjs                       # Intersection diff + Ratchet CI gate (.optbrew/baseline.json)
│   ├── competitor.mjs                 # Isolated public-only --vs benchmark runner & comparator
│   ├── pipeline.mjs                   # Unified Audit Pipeline coordinator
│   ├── i18n/
│   │   ├── ko.mjs                     # Korean labels, messages, remediation templates
│   │   └── en.mjs                     # English labels, messages, remediation templates
│   └── report/
│       ├── json.mjs                   # report.json writer
│       ├── md.mjs                     # report.md & fixes.md writer
│       └── html.mjs                   # Hash-locked CSP vanilla JS single-file report.html writer
├── skills/optbrew/
│   ├── SKILL.md                       # Lean ~60-90 line progressive-disclosure skill
│   ├── agents/openai.yaml             # OpenAI/Codex trigger metadata ($optbrew)
│   └── references/
│       ├── ai-crawlers.md             # Canonical AI search vs training bot policy
│       ├── owner-telemetry.md         # Browser-first GSC/Naver Plane 3 guide & templates
│       └── policies.md                # Scoring/claim/evidence honesty boundaries
├── scripts/
│   ├── build-release.mjs              # Standalone skill ZIP + metadata verification
│   ├── verify-release.mjs             # Release verifier (manifests, ZIP, npm tarball, openai.yaml)
│   ├── scan-secrets.mjs               # Fast batched secret scanner (git cat-file --batch)
│   ├── test.mjs                       # Unified test runner (unit + Chrome serial)
│   └── validate-plugin.py             # Official plugin schema validator
├── test/                              # Fast automated test suites
└── install.ps1                        # Pure ASCII PowerShell user-scope installer (rejects Windows -Scope project)
```

---

## 2. Unified CLI, Presets & Project Config

### 2.1 Commands

```text
optbrew [pulse|audit|preview|ci] [<target>] [options]
optbrew compare --before <report.json> --after <report.json> [--out <dir>] [--lang ko|en] [--json]
optbrew key <set|status|remove> [google]
optbrew install --agents <csv> --scope <user|project> [--project <dir>] [--home <dir>] [--strategy link|copy] [--dry-run] [--json]
optbrew uninstall --scope <user|project> [--agents <csv>] [--project <dir>] [--home <dir>] [--dry-run] [--json]
optbrew doctor --agents <csv> --scope <user|project> [--project <dir>] [--home <dir>] [--json]
```

**CLI Exit Codes:**
- `0`: Command succeeded (`ci` gate passed, or audit/compare/key/installer completed cleanly).
- `1`: Runtime failure, failed `ci` gate, or failed `doctor` check.
- `2`: Invalid CLI syntax, unknown option/preset, missing required target, invalid `Project Config`, or Windows `--scope project` refusal.

### 2.2 `Audit Mode` Presets & `<target>` Resolution

When omitting the subcommand (e.g., `optbrew https://example.com`), preset defaults to `audit`.
`<target>` resolution order:
1. Positional `<target>` URL (`https://...` or `http://...`; bare hostname gets `https://` prepended in `audit`/`pulse`/`ci`, or explicit `preview --dir <dir>` uses `http://127.0.0.1:<ephemeralPort>`).
2. If omitted in `audit`/`pulse`/`ci`, read `url` from `Project Config` (`--config` or `<repo>/optbrew.config.json`). Still missing -> exit `2`.
3. In `preview`: either `--dir <build-dir>` OR positional `http://localhost:<port>` / `http://127.0.0.1:<port>` / `http://[::1]:<port>` is REQUIRED (missing -> exit `2`).

Preset parameter matrix:
- **`pulse`**: `maxPages: 5` (clamped `1..20`), `render: true` (`maxRenderTabs: 2`, `maxRenderPages: 3`), `judge: 'none'`, `concurrency: 4`.
- **`audit`**: `maxPages: 50` (`1..200`), `render: true` (`maxRenderTabs: 4`, `maxRenderPages: 10`), `judge: 'none'` (unless `--judge` passed), `concurrency: 4` (Adaptive Increase/Multiplicative Decrease, AIMD ceiling `6`).
- **`preview`**: `targetClass: 'preview'`, `maxPages: 50` (`1..200`), `render: true` (`maxRenderTabs: 4`, `maxRenderPages: 10`), `judge: 'none'`, `concurrency: 6`, auto-enables `--repo <cwd>` if `--repo` omitted and `<cwd>` is not root without repo markers (explicit `--no-repo` disables).
- **`ci`**: `maxPages: 50` (`1..200`), `render: true` (gracefully degrades to `render: false` if Chrome unavailable unless `--require-render`), `judge: 'none'`, ignores untrusted shared CAS judgment entries, enforces `--fail-on <blockers|p0|p1|score:N|regression>` (default `regression` when `.optbrew/baseline.json` or `--baseline` exists, else `p0`; `blockers` is an alias of `p0`; `score:N` fails when `plane1_technical.score === null || plane1_technical.score < N`).

### 2.3 Common Flags & `Hard Gate` Policy

- `--config <path>`: Explicit `optbrew.config.json` path (default: `<repo>/optbrew.config.json` when `--repo` set, else `<cwd>/optbrew.config.json` if present).
- `--repo <dir>`: Enable `Advisory Source Map` over local repository.
- `--pages <1..200>`: Override crawl page cap.
- `--only <csv>`: Subset of lenses `technical,naver,ai,schema,cwv,links,facts,conversion` (filters applicable checks cleanly).
- `--judge <none|cluster|all>`: Semantic judging mode. Without `--judge-file`, `--judge cluster|all` writes `<out>/judge-queue.json` (and prints its path via `--emit-judge-queue` / JSON receipt) and leaves `plane2_semantic` as `unknown` without calling external LLMs.
- `--emit-judge-queue`: Explicitly write `<out>/judge-queue.json` and exit `0` after collection/sieve without generating final HTML report.
- `--judge-file <path>`: Read structured agent judgment JSON to populate `plane2_semantic` and verify quotes.
- `--diff <prev-report.json>`: Compute delta against a previous `report.json`.
- `--baseline <baseline.json>`: Ratchet CI baseline path (default `.optbrew/baseline.json` in `ci` mode if present).
- `--update-baseline`: Explicitly write/refresh `.optbrew/baseline.json` after an explicit local command (forbidden when CI gate fails).
- `--vs <competitor-url>`: Run isolated public `Competitor Benchmark` (`maxPages <= 15`, `concurrency: 2`).
- `--gsc <zip|csv|txt>` / `--naver <txt|csv>`: Optional Search Console (`.zip`, plain CSV, or period/clicks/impressions summary) or Naver Search Advisor (`YYYY.MM.DD ~ YYYY.MM.DD` / `YYYY-MM-DD ~ YYYY-MM-DD`) UTF-8 export for `plane3_field`.
- `--lang <ko|en>`: Report default language (`ko` / `en`; if omitted, auto-detect from `.kr` TLD or `<html lang="ko">` or >= 20% Hangul ratio in visible text -> `ko`, else `en`).
- `--fresh`: Bypass CAS reads (still writes updated objects).
- `--out <dir>`: Output directory (default `<cwd>/optbrew-audit/<host>-<YYYYMMDD>` with `-2`, `-3` suffix only if `--out` omitted and folder exists; if explicit `--out` given, overwrite reports cleanly while keeping CAS intact).
- `--no-render`: Skip Chrome rendering (`plane1` stays valid; `render-content-loss` marked `unknown`).
- `--timeout <ms>`: Per-request timeout override (capped at `30000` ms, default `15000` ms).
- `--proxy <url>` / `OPTBREW_TRUST_PROXY_EGRESS=1`: Proxy egress requires `Hard Gate`: interactive CLI prompts once when an untrusted proxy is detected; `ci` / `--non-interactive` fails closed with exit `1` unless `OPTBREW_TRUST_PROXY_EGRESS=1` is set in env. `Hard Gate` NEVER triggers during routine read-only audits (`pulse`/`audit`/`preview`).
- `--include-snippets`: Include secret-filtered code line snippets in `source_map` output (`false` by default).
- `--json`: Emit compact machine-readable JSON receipt on stdout.

### 2.4 `optbrew.config.json` Schema (`src/config.mjs`)

Allowed top-level keys ONLY (unknown keys -> exit `2`):
- `url` (string, `https://` or `http://` public URL — NEVER `localhost`/`127.0.0.1`/`::1`)
- `lang` (`"ko" | "en"`)
- `engines` (`Array<"google" | "naver" | "ai">`, default `auto` -> `["google", "ai"]` + `"naver"` when Korean detected)
- `goals` (`Array<"search" | "naver" | "ai_citation" | "facts" | "conversion">`)
- `confirmed_facts` (`{ name?: string, phone?: string, address?: string, founded?: string, domain?: string }`)
- `questions` (`string[]`, max 20 target user search questions)
- `exclude_paths` (`string[]`, URL pathname prefix patterns, e.g. `"/admin"`)
- `max_pages` (integer `1..200`)

CLI flags override `optbrew.config.json` on all shared fields. `optbrew.config.json` NEVER stores API keys, proxy URLs/credentials, `local_targets`, or loopback flags.

---

## 3. Core Engine & Security Contracts

### 3.1 Scope Isolation, DNS Pinning & Preview Server (`src/scope.mjs`, `src/crawl.mjs`)

Three physically separate scope constructors (`createScope('production' | 'preview' | 'competitor', options)`):
- **Denied Non-Public CIDRs (checked on EVERY resolved IPv4 & IPv6 before socket connect and at EVERY redirect hop):**
  - IPv4: `0.0.0.0/8`, `10.0.0.0/8`, `100.64.0.0/10` (Carrier-Grade NAT, CGNAT), `127.0.0.0/8`, `169.254.0.0/16` (link-local / cloud metadata), `172.16.0.0/12`, `192.0.0.0/24`, `192.0.2.0/24`, `192.168.0.0/16`, `198.18.0.0/15`, `198.51.100.0/24`, `203.0.113.0/24`, `224.0.0.0/4`, `240.0.0.0/4`.
  - IPv6: `::/128`, `::1/128`, `::ffff:0:0/96` (extract embedded IPv4 and run IPv4 check!), `64:ff9b::/96` & `64:ff9b:1::/48` (NAT64 — extract embedded IPv4 and reject local-use `1::/48`), `2002::/16` (6to4 — extract embedded IPv4 and run IPv4 check), `fc00::/7` (Unique Local Address, ULA), `fe80::/10` (link-local), `ff00::/8` (multicast), `100::/64`, `2001::/32` (Teredo), `2001:2::/48`, `2001:db8::/32`.
- **DNS Rebinding / TOCTOU Elimination (`src/transport.mjs`):**
  - Direct connections MUST pass a custom `lookup` function into `http.request` / `https.request` returning the exact vetted `{ address, family }` selected post-resolution (`rejectUnauthorized: true`, explicit `servername` for HTTPS SNI when hostname is not an IP literal).
- **Host / Origin Matching:**
  - `production`: allows initial host and its bare/`www.` twin over `http`/`https` (follows `http -> https` upgrade cleanly).
  - `preview`: ONLY created when CLI preset is `preview`. Refuses `proxyTransport`. `url.hostname` MUST be `'localhost'`, `'127.0.0.1'`, `'::1'`, or `'[::1]'`. EVERY resolved IP post-DNS MUST strictly satisfy loopback (`127.0.0.0/8` or `::1`); non-loopback resolution aborts immediately with `scope_rejected`. Redirects leaving loopback abort immediately with `cross_plane_redirect`.
  - `competitor`: Strictly same origin (`+ www.` twin only), hard-capped `maxPages: 15`, `concurrency: 2`, checks `robots.txt` (`*`) BEFORE fetching any child URL (`robots` disallowed URLs are skipped, never forced).
- **Ephemeral Static Preview Server (`preview --dir <dir>`):**
  - Binds Node `http.createServer` to `127.0.0.1:0`. Resolves `realpathSync(rootDir)` and checks `realpathSync(resolvedFile)` starts with `rootDir + path.sep` (blocks `..` & external symlinks -> `403`).
  - Route resolution order for `/foo`: `<dir>/foo` (if regular file) -> `<dir>/foo.html` -> `<dir>/foo/index.html` -> (if HTML `Accept` & `<dir>/200.html` or `<dir>/index.html` SPA fallback disabled unless `--spa-fallback`, else `404`). Sets strict MIME types (`text/html; charset=utf-8`, `text/plain`, `application/xml`, `text/css`, `application/javascript`, `application/json`, `image/*`). Closed unconditionally in `finally`.
- **URL Normalization (`src/crawl.mjs`):**
  - Strip URL fragments (`#...`), strip common tracking params (`utm_*`, `fbclid`, `gclid`), preserve meaningful query params sorted alphabetically, keep pathname `/` as-is (preserve trailing slashes as served, deduplicate only exact normalized URLs after redirect finalization). Seed discovery order: `startUrl` -> `robots.txt` (`Sitemaps:`) -> `/sitemap.xml` (up to 5 child sitemap XMLs) -> BFS anchors depth `<= 3`.

### 3.2 Bounded Transport, Decompression & Evidence CAS (`src/transport.mjs`, `src/cas.mjs`)

- **Request Headers:** `User-Agent: optbrew/1.0.0 (bounded public audit)`, `Accept: text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8`, `Accept-Encoding: gzip, deflate, br`.
- **Dual-Bounded Decompression (`maxBytes = 5 * 1024 * 1024`):**
  - Wire byte counter aborts (`req.destroy()`) with `'response byte limit exceeded'` if `Content-Length > maxBytes` or received wire bytes `> maxBytes`.
  - For `content-encoding` tokens (lowercased, filtered `'identity'`, applied in reverse order): transform through Node `zlib` (`createGunzip`/`createInflate`/`createBrotliDecompress` with `{ maxOutputLength: maxBytes }`) wrapped in an explicit decoded byte counter. Exceeding `maxBytes` during decompression throws `'response byte limit exceeded'`; corrupt streams throw `'response decompression failed'`. Unsupported tokens (e.g. `zstd`) skip decoding (`decoded_encoding: false`) and store raw bytes with capability `'raw_response'`.
- **AIMD Concurrency Controller (`src/transport.mjs`):**
  - Initial `c`: `4` (`production`), `6` (`preview`), `2` (`competitor`), `ceiling = 6` (`2` for `competitor`).
  - **Multiplicative Decrease:** on HTTP `429` or `503`, immediately set `c = Math.max(1, Math.floor(c / 2))`, honor numeric `Retry-After` (capped at `retryAfterCapMs = 5000`), and retry that request once.
  - **Additive Increase:** after `8` consecutive `2xx`/`3xx` responses at current window without throttling, `c = Math.min(ceiling, c + 1)`.
  - Default `timeoutMs = 15000`, `maxRedirects = 10`.
- **Evidence CAS Layout (`.optbrew/objects/<sha256>.json` & `.bin`, `src/cas.mjs`):**
  - Base dir defaults to `<cwd>/.optbrew` (or `--cache-dir` / `$HOME/.optbrew` fallback; `.gitignore` with `*` written inside `.optbrew/` if created by `optbrew`).
  - **Blob storage:** Raw decoded body bytes stored at `.optbrew/objects/blobs/<decoded_sha256>.bin` (and wire bytes hashed only as `wire_sha256` hex metadata so binary/HTML blobs aren't duplicated).
  - **Page Fetch Record:** `.optbrew/objects/fetch/<cache_key>.json` (`cache_key = sha256(normalized_url + "|" + mode_class)`) containing `{ normalized_url, final_url, status, headers, redirect_chain, wire_encoding, wire_sha256, decoded_sha256, fetched_at, ttl_sec: 900 }`. Reused within `ttl_sec` unless `--fresh` is set.
  - **DOM Render Record:** `.optbrew/objects/render/<decoded_sha256>.json` `{ decoded_sha256, rendered_text, rendered_links, lcp_ms, cls, console_errors, rendered_at }`.
  - **Judgment Record:** `.optbrew/objects/judge/<composite_key>.json` where `composite_key = sha256([decoded_sha256, family_id, eval_version, model_id, prompt_hash, site_chrome_hash, slice_hash].map(escPipe).join('|'))`. (`eval_version = "1.0.0"`, `prompt_hash` = SHA-256 of judgment rubric prompt, `site_chrome_hash` = SHA-256 of sorted repeated boilerplate lines, `slice_hash` = SHA-256 of confirmed_facts + questions JSON slice).
  - **Run Manifest:** `.optbrew/runs/<run_id>.json` references `{ run_id, target_url, mode, created_at, fetch_keys[], render_hashes[], judgment_keys[] }` so `pulse` -> `audit` reuses every cached `fetch`/`render`/`judgment` hit with zero network work.
- **API Key Store (`src/keys.mjs`):**
  - Storage file: `~/.optbrew/credentials.json` (`0o600` POSIX permissions), `{ "google": { "api_key": "...", "updated_at": "..." } }`.
  - Resolution order: `process.env.OPTBREW_GOOGLE_API_KEY` -> `process.env.GOOGLE_API_KEY` -> `~/.optbrew/credentials.json`.
  - `optbrew key set google` reads from hidden TTY prompt (no echo) or piped stdin; prints ONLY sha256 8-char prefix (`status`/`set`), NEVER echoes the key.

### 3.3 Single-Browser Merged Renderer (`src/render.mjs`)

- **Browser Discovery Order:** `OPTBREW_CHROME_PATH` -> `OPTBREW_CHROME` -> standard Windows Chrome/Edge paths (`C:\Program Files\Google\Chrome\Application\chrome.exe`, `C:\Program Files (x86)\...\chrome.exe`, `msedge.exe`), macOS (`/Applications/Google Chrome.app/...`, Microsoft Edge), Linux (`which google-chrome chromium msedge`).
- **Missing Chrome Fallback:** NEVER crashes audit; marks `render: { available: false, reason: 'chrome_not_found' }`, emits `render-content-loss` as `unknown`, preserves full deterministic `plane1_technical` score on raw HTML checks.
- **Zero-Dependency CDP Protocol:** Spawns Chrome/Edge with `--headless=new --no-first-run --disable-component-update --disable-background-networking --disable-quic --webrtc-ip-handling-policy=disable_non_proxied_udp --remote-debugging-port=0 --user-data-dir=<tempProfile>`. Reads `DevToolsActivePort` / stderr `ws://127.0.0.1:<port>/devtools/browser/...` and connects via Node 22+ built-in global `WebSocket`.
- **Single-Pass Merged Measurement (`renderOne`):** Injects `Page.addScriptToEvaluateOnNewDocument` stubbing `RTCPeerConnection`/`WebSocket`/`WebTransport` + installing `PerformanceObserver` buffering `largest-contentful-paint` and `layout-shift` (`hadRecentInput === false`). Navigates up to `maxRenderPages` (`10` for `audit`, `3` for `pulse`) choosing 1 exemplar per `Page Cluster` first, waits for `load` + DOM stability (`500ms` quiet or `5000ms` max wait per tab), and reads `{ rendered_text, rendered_links, lcp_ms, cls, console_errors }` in a single session. Kills browser process tree unconditionally in `finally` and deletes `<tempProfile>`.

### 3.4 Clustering, HTML Extraction, & Complete Check Catalog (`src/cluster.mjs`, `src/html.mjs`, `src/checks/*`)

- **URL Route Pattern + DOM SimHash (`src/cluster.mjs`):**
  - URL pattern normalizer replaces numeric segments, UUIDs, dates, and slug tails with `:id`/`:slug` (keeping 1st segment + depth).
  - DOM tag-skeleton extractor takes live tag hierarchy tokens (`header`, `main`, `article`, `nav`, `aside`, `section`, `form`, class/id structural hints capped at first 200 opening tags) and computes a **64-bit SimHash**. Two pages merge into the same `Page Cluster` (`template_id = c<hash8>`) if exact URL pattern matches OR SimHash Hamming distance `<= 6`.
- **HTML & AI Extractor (`src/html.mjs`):**
  - `stripInert(html)` drops `<!--...-->` comments and `<script>`, `<style>`, `<textarea>`, `<template>`, `<noscript>` elements.
  - AI-Bot Extractor removes `<nav>`, `<footer>`, `<aside>`, `[role="navigation"]`, `[aria-hidden="true"]`, converts headings (`h1`–`h6`), paragraphs, lists, tables, and code blocks into clean plain Markdown for `Live Preview Inspector` and Sieve input.
- **Complete Check Registry (`src/checks/`):**

| `check_id` | Plane | `--only` Lens | Severity | `applicable` Condition | `fail` Condition |
|---|---|---|---|---|---|
| `http-status-ok` | `plane1` | `technical` | `P0` | Always (`pages.length > 0`) | Any selected/discovered target returns `status >= 400` or `fetch_failed` |
| `redirect-chain-clean` | `plane1` | `technical` | `P1` | Pages with redirects | Redirect hops `> 1` or loop (`redirect limit exceeded`) |
| `robots-allow-google` | `plane1` | `technical` | `P0` | Target HTML pages | `robots.txt` blocks `Googlebot` on an indexed target page (`5xx` counts as block) |
| `robots-allow-naver` | `plane1` | `naver` | `P0` | `engines` includes `naver` | `robots.txt` blocks `Yeti` (Naver Search crawler) on target page or blocks same-origin CSS/JS |
| `robots-allow-ai-search` | `plane1` | `ai` | `P1` | `engines` includes `ai` | `robots.txt` blocks `OAI-SearchBot`, `PerplexityBot`, or `Claude-SearchBot` (training bots `GPTBot`/`ClaudeBot` are `info` only!) |
| `robots-has-sitemap` | `plane1` | `technical` | `P2` | `robots.txt` fetched `200` | No valid `Sitemap:` directive or sitemap returns `>= 400` / invalid XML |
| `index-meta-noindex` | `plane1` | `technical,ai,naver` | `P0` | HTML target pages | `meta[name=robots|googlebot|yeti|oai-searchbot|perplexitybot|claude-searchbot]` or `X-Robots-Tag` contains `noindex` / `none` (AI `nosourceinfo` is `info` only) |
| `canonical-consistent` | `plane1` | `technical,naver` | `P1` | HTML target pages | Missing `rel=canonical`, relative URL, cross-origin canonical, or HTTP `4xx`/`5xx`/noindex target |
| `title-present-unique` | `plane1` | `technical,naver` | `P1` | HTML target pages | Missing/empty `<title>`, duplicate `<title>` across `>=2` distinct pages, or word repeated `>=3` times (Naver spam risk) |
| `meta-description-valid` | `plane1` | `technical,naver` | `P1` | HTML target pages | Missing/empty `meta[name=description]` or equals `<title>` |
| `naver-og-complete` | `plane1` | `naver` | `P2` | `engines` includes `naver` | Missing any of `og:title`, `og:description`, `og:image`, `og:url`, `og:type` (missing `meta[name=viewport]` only when `mobile-viewport` is disabled) |
| `heading-h1-structure` | `plane1` | `technical` | `P2` | HTML target pages | Zero or `>1` visible `<h1>`, or skipped heading hierarchy jumps (`h1 -> h4`) |
| `hreflang-valid` | `plane1` | `technical` | `P2` | Pages with `rel=alternate[hreflang]` | Invalid BCP-47 tag, self-reference missing, or broken `href` |
| `jsonld-valid-truth` | `plane1` | `schema,ai` | `P1` | Pages with JSON-LD or schema lens | JSON parse error, or claimed `@type`/`name`/`telephone`/`address`/`price` contradicts visible text (`truth` mismatch) |
| `internal-links-healthy` | `plane1` | `links` | `P1` | HTML target pages | Broken internal links (`>=400`), `javascript:` hrefs, or orphan sitemap pages with `0` incoming internal links |
| `conversion-routes-present` | `plane1` | `conversion` | `P1` | `goals` includes `conversion` | Key landing/home/contact pages have `0` routes (`tel:`, `sms:`, `mailto:`, shown phone, Kakao/Naver booking/talk, `calendly.com`/`cal.com`/`wa.me`, inquiry link, or non-search `<form>` with >=1 user input) |
| `facts-consistency` | `plane1` | `facts` | `P1` | Pages with extracted facts or `confirmed_facts` | Page `name`/`phone`/`address`/`founded` differs from `confirmed_facts` (`confirmed_conflict`, using Korean brand/joint-name substring compatibility); majority discrepancies (`inferred_conflict`) emit advisory `status: 'unknown'` anomalies without deducting `plane1` |
| `ai-snippet-allowed` | `plane1` | `ai,technical` | `P1` | Indexable HTML pages | `nosnippet` or `max-snippet:0` in meta robots/googlebot/yeti or `X-Robots-Tag` (`max-snippet` 1–49 → `P2`) |
| `content-dates-present` | `plane1` | `ai,schema` | `P2` | Pages with an Article-type JSON-LD node | `datePublished`/`dateModified` missing, not ISO 8601, >36 h in the future, or modified before published |
| `sitemap-lastmod` | `plane1` | `technical,naver` | `P2` | Valid URL sitemaps with `>=5` URLs | `<50%` of URLs carry `lastmod`, or every dated URL has the same `lastmod` |
| `images-alt-present` | `plane1` | `technical,ai` | `P2` | Indexable HTML pages | Visible `<img>` with no `alt` attribute (`alt=""`, hidden and `<=2px` images pass) |
| `mobile-viewport` | `plane1` | `technical` | `P1` | HTML target pages | No viewport (separate `m.` site not declared with `rel=alternate media` → `P2`), not `width=device-width`, or zoom blocked (`P2`) |
| `https-secure` | `plane1` | `technical` | `P1` | HTML target pages | Final URL is `http:`, or `http://` subresources (img/script/iframe/media/stylesheet) on an `https:` page |
| `html-lang-declared` | `plane1` | `technical,naver` | `P2` | Indexable HTML pages | `<html lang>` missing, not BCP 47, or `>=200` letters plainly Korean/non-Korean against the tag |
| `render-content-loss` | `plane1` | `technical,ai` | `P1` | Chrome `render.available === true` | Significant body content missing in raw HTML (`rawChars < 200 && renderedChars >= 600` -> CSR dependency) OR both visible text (`renderedChars`) and rendered DOM text (`rendered_dom_chars`, avoiding SSR accordion false positives) collapse (`< rawChars * 0.5`) |
| `lcp-image-eager` | `plane1` | `technical` | `P2` | Chrome render named an `<img>` as LCP | The LCP image has `loading="lazy"` |
| `images-load` | `plane1` | `technical` | `P2` | Chrome rendered the page | The site answered an image request with HTTP `>=400` (`P1` when the image is in the first 768 px). Requests optbrew refused (outside the audit scope) do not count |
| `field-cwv-vitals` | `plane3` | `cwv` | `P1` | CrUX or PSI field telemetry present | Any p75 metric in `Poor` tier: `LCP > 4000ms`, `INP > 500ms`, or `CLS > 0.25` (`Needs Improvement`: `>2500 / >200 / >0.1` -> `P2`) |
| `owner-export-signal` | `plane3` | `cwv` | `P2` | `--gsc` or `--naver` provided | Validated telemetry metrics (`ctr`, `clicks`, `impressions`, date window) recorded; invalid export format triggers `unknown` reason |

- **Deterministic Sieve (`src/checks/facts-sieve.mjs`):**
  - Computes `siteChrome`: text lines appearing verbatim on `>= 60%` of pages (min 3 pages) -> filtered out before LLM judging and `slice` hashes.
  - Flags thin pages (`visibleText.length < 150` chars Korean or `< 40` English words) so empty/stub pages skip LLM judging cleanly.
  - Flags stale dates (`year <= currentYear - 2` in copyright/post metadata -> `stale_date_candidate` anomaly).
  - Builds LLM queue priority: 1 exemplar per `Page Cluster` + ALL anomaly pages (`inferred_conflict`, `stale_date_candidate`, CSR diff anomalies).

### 3.5 Micro-Batch Judge & 3-Plane Math (`src/judge.mjs`, `src/score.mjs`)

- **Semantic Units (`plane2_semantic`, AEO/GEO = Answer Engine / Generative Engine Optimization):**
  - `answer_clarity`, `claim_support`, `freshness_truth`, `source_transparency`.
- **Micro-Batch Queue (`<out>/judge-queue.json`):**
  ```json
  {
    "schema_version": "1.0.0",
    "eval_version": "1.0.0",
    "batches": [
      {
        "batch_id": "b01",
        "nonce": "f9a1c3",
        "pages": [
          {
            "url": "https://example.com/pricing",
            "cluster_id": "c1a2b3c4",
            "evidence_sha256": "<decoded_sha256>",
            "composite_key": "<sha256>",
            "units": ["answer_clarity", "claim_support"],
            "text_utf8": "<OB_PAGE_f9a1c3>...</OB_PAGE_f9a1c3>"
          }
        ]
      }
    ]
  }
  ```
  Each batch contains at most `5` pages and `<= 24576` UTF-8 bytes of `text_utf8`.
- **`--judge-file <path>` Verdict Format & Integrity:**
  - Expected entries: `{ url, unit_id, evidence_sha256, verdict: "pass"|"fail"|"partial"|"unknown", quote: "...", reason: "..." }`.
  - Verification: checks `evidence_sha256` matches page's `decoded_sha256` AND `quote` (whitespace-normalized) exists verbatim inside that page's stripped visible text (unless `verdict === 'unknown'`). Failed verification downgrades that unit to `unknown` (`quote_mismatch`) and triggers retry on single unit if caller re-runs. Never extrapolates exemplars to unjudged cluster siblings (`skipped_by_cluster`).
- **3-Plane Scoring Math (`src/score.mjs`):**
  - Severity weights: `P0 = 5`, `P1 = 2`, `P2 = 1`, `info = 0`.
  - For each plane `P` (`plane1_technical`, `plane2_semantic`, `plane3_field`):
    - `applicable`: total check-unit evaluations where `applicable === true`.
    - `total`: `passed + failed + partial + unknown` (`=== applicable`).
    - `evaluated`: `passed + failed + partial`.
    - If `applicable === 0`: `{ score: null, coverage: 0, passed: 0, failed: 0, partial: 0, unknown: 0, applicable: 0 }`.
    - Else: `coverage = Math.round((evaluated / applicable) * 1000) / 10`.
    - If `evaluated === 0`: `score = null`.
    - Else: severity-weighted ratio over `evaluated` units (`pass = 1.0`, `partial = 0.5`, `fail = 0.0`):
      `score = Math.round((sum(weight * credit) / sum(weight)) * 1000) / 10`.
  - **`ship_readiness` Decision Tree:**
    1. If `plane1_technical.coverage < 80 || p0FailCount > 0` -> `'blocked'`
    2. Else if `plane1_technical.score >= 80 && p1FailCount === 0` -> `'ready'`
    3. Else -> `'needs_work'` (i.e. `0` `P0` failures and `coverage >= 80`, with `plane1 < 80` or fixable `P1`/`P2` issues).
  - **ROI `Root-Cause Cluster` Ranking:** Group failures by `(template_id, check_id)`. Compute `roi_score = severity_weight * affected_urls.length`. Sort descending by `roi_score`.

### 3.6 Advisory Source Map (`src/source-map.mjs`)

- **Security Sandbox:** Computes `realRepoRoot = realpathSync(repoDir)`. Any candidate path whose `realpathSync` does not start with `realRepoRoot + path.sep` is skipped. Hard-skips directories `.git`, `node_modules`, `.next`, `dist`, `build`, `out`, `coverage`, `.optbrew`, `tests`, `test`, `__tests__` and files matching `/^\.env|\.(?:pem|key|p12|pfx)$|secret|credential/i`. Max file read size `512 KiB`.
- **High-Entropy Token Matching & Classification:**
  - Extract defect tokens of length `>= 8` (e.g. non-generic `<title>`, `<meta name="description">`, literal `canonical` domain/path, literal `noindex`, `@type` JSON-LD block string, broken href path, repeated phone/address string). Skip generic stopwords (`home`, `index`, `default`, `true`).
  - Layer classification by failure topology:
    - `>= 80%` pages fail same check -> prefer `global` config/layout files (`layout.*`, `_document.*`, `_app.*`, `app.html`, `index.html`, `next.config.*`, `astro.config.*`, `nuxt.config.*`, `svelte.config.*`).
    - Failure confined to one `Page Cluster` -> prefer shared `template`/route components matching URL pattern tokens (`pages/**`, `app/**`, `routes/**`, `components/**`, `templates/**`).
    - Single URL failure -> prefer exact route/content file (`content/**`, `*.mdx`, `*.md`, `*.html`) matching slug.
    - HTTP header defects (`X-Robots-Tag`, redirect chain) -> scan edge configs (`next.config.*`, `vercel.json`, `netlify.toml`, `_headers`, `_redirects`, `middleware.*`, `nginx*.conf`) first; if absent -> `layer: 'edge_or_external'`, `confidence: 'runtime_or_cms'`.
  - **Confidence rules:** Exact literal defect match on single matching route/global file -> `'exact'`; `1`–`3` multi-file heuristic matches -> `'candidate'` (max 3 candidates sorted by topology weight + literal match count); zero matches -> `'runtime_or_cms'`.
  - Relative POSIX paths ONLY (`src/app/layout.tsx:14`). Never emit raw source lines unless `--include-snippets` (passed through `secrets.mjs` scrubber).
  - When `--repo` is active and `optbrew.config.json` does not exist, emit `suggested_config` inside `report.json` (`inferred` facts + generated starter questions) without auto-writing it.

### 3.7 Ratchet Diff (`src/diff.mjs`) & Competitor Isolation (`src/competitor.mjs`)

- **`diff.mjs` & `.optbrew/baseline.json`:**
  - `baseline.json` stores `{ schema_version: "1.0.0", target_url, created_at, plane1_score, p0_count, p1_count, cluster_keys: string[], finding_keys: string[] }` (where `finding_key = "${normalized_url}|${check_id}"`, or `compare` accepts any saved `report.json`).
  - Intersection diff matches `normalized_url` sets present in BOTH `before` and `after` (`common_urls`), reporting `plane1_delta`, `resolved_clusters[]`, `new_clusters[]`, `persisting_clusters[]`, and `regression: boolean` (`true` if `new_p0_count > 0` OR `new_p1_count > 0` OR a same-finding increase to P0/P1 OR a decrease greater than 0.5 on the same measured scope and sample. See [comparison evidence](contracts/audit-comparison-evidence.md) for additive fields).
  - `optbrew compare --before a.json --after b.json [--out dir]` writes `<dir>/compare.json` and `<dir>/compare.md` (and prints JSON summary if `--json`).
- **`competitor.mjs` (`--vs <url>`):**
  - Runs strictly public `production` crawler capped at `maxPages: 15`, `concurrency: 2`, obeying `robots.txt`, using `plane1_technical` checks (+ up to `3` render exemplars if Chrome available). NEVER invokes `--repo` or `preview` or `judge`.
  - If competitor blocks access (`403`, network timeout, or `robots.txt` blocks root `/`), NEVER fails the primary audit: records `competitor: { url, status: 'blocked'|'error', reason, planes: null }` cleanly in `report.json` and `report.html`.

### 3.8 Report Schemas, CSP Hash & Live Preview Simulators (`src/report/*`)

**`report.json` Top-Level Schema:**
```json
{
  "schema_version": "1.0.0",
  "run_id": "<uuid>",
  "created_at": "<iso8601>",
  "mode": "pulse|audit|preview|ci",
  "target": { "url": "...", "class": "production|preview|competitor", "lang": "ko|en", "engines": ["google","naver","ai"] },
  "render": { "available": true, "pages_rendered": 3, "lab_cwv": { "lcp_ms": 1240, "cls": 0.02 } },
  "planes": {
    "plane1_technical": { "score": 92.5, "coverage": 100, "passed": 37, "failed": 3, "partial": 0, "unknown": 0, "applicable": 40 },
    "plane2_semantic": { "score": null, "coverage": 0, "passed": 0, "failed": 0, "partial": 0, "unknown": 12, "applicable": 12 },
    "plane3_field": { "score": null, "coverage": 0, "passed": 0, "failed": 0, "partial": 0, "unknown": 2, "applicable": 2 }
  },
  "ship_readiness": "needs_work",
  "page_clusters": [ { "cluster_id": "c1a2b3c4", "pattern": "/blog/:slug", "exemplar_url": "...", "count": 12 } ],
  "clusters": [
    {
      "id": "fix-1", "check_id": "naver-og-complete", "cluster_id": "c1a2b3c4", "severity": "P2",
      "roi_score": 12, "affected_urls": ["..."], "summary_ko": "...", "summary_en": "...",
      "fix_spec": {
        "layer": "template",
        "candidate_files": [{ "path": "src/app/blog/[slug]/page.tsx", "line": 18, "confidence": "candidate" }],
        "verify_cmd": "optbrew preview http://localhost:3000 --only naver"
      }
    }
  ],
  "pages": [
    {
      "url": "...", "status": 200, "cluster_id": "c1a2b3c4",
      "previews": {
        "google_serp": { "title": "...", "display_url": "...", "description": "..." },
        "naver_serp": { "title": "...", "display_url": "...", "description": "...", "og_image": "..." },
        "og_card": { "title": "...", "description": "...", "image": "...", "url": "..." },
        "ai_markdown": "# Title\n..."
      }
    }
  ],
  "sieve_anomalies": [],
  "semantic_judgments": [],
  "semantic_summary": null,
  "field_telemetry": null,
  "suggested_config": null,
  "competitor": null,
  "diff": null
}
```
`--json` stdout receipt emits concise summary `{ schema_version, run_id, status, ship_readiness, planes, reports: { json, md, fixes, html }, judge_queue, exit_code }`.

**`report.html` Hash-Locked CSP & Preview Truncation Rules (`src/report/html.mjs`):**
- Viewer script bytes MUST use LF newlines (`\n`) and zero BOM; compute `sha256` base64 of the exact viewer script string and emit `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-<BASE64>'; img-src data:; form-action 'none'; base-uri 'none'">`.
- JSON Data Island (`<script id="optbrew-data" type="application/json">`) escapes `<` -> `\u003c`, `>` -> `\u003e`, `&` -> `\u0026`, `\u2028` -> `\u2028` escaped, `\u2029` -> `\u2029` escaped (`JSON.parse` is never executed as JS, so needs no CSP hash).
- Zero `innerHTML` / `outerHTML` / `insertAdjacentHTML` / `eval` anywhere in viewer JS. Validate `http:`/`https:` scheme before setting `<a href>`.
- Live Preview truncation limits:
  - Google SERP: title `60` chars, description `155` chars (with `...` truncation indicator).
  - Naver SERP: title `38` chars, description `110` chars.
  - Kakao/OG Card: title `45` chars, description `80` chars.
  - AI Markdown View: first `4000` chars of extracted Markdown + raw-vs-rendered loss warning badge.
- Safe 1-Click Agent Fix Prompt copies ONLY `Fix optbrew finding ${fix.id} (${fix.check_id}) at ${candidate_files.map(c => c.path + ':' + c.line).join(', ')}. Verify with: ${fix.verify_cmd}` where `verify_cmd` is restricted strictly to `optbrew preview --dir <safe-rel> --only <lens>`, `optbrew preview http://localhost|127.0.0.1|[::1]:<port> --only <lens>`, or `optbrew audit --only <lens>` — zero untrusted target-page text.
- When `semantic_judgments` or `field_telemetry` are populated, `report.html` exposes a dedicated `Evidence` (`판정 근거`) tab (and Markdown sections) rendering verified quotes and search telemetry metrics via `.textContent`. When `suggested_config` is emitted, it renders in an expandable config panel inside `Clusters` and `report.md`.

### 3.9 Slim Installer & Antigravity Target (`lib/paths.mjs`, `lib/installer.mjs`, `install.ps1`)

- `supportedAgents` in `lib/paths.mjs`:
  - `codex`: `[user: '.agents/skills/optbrew', project: '.agents/skills/optbrew']`
  - `claude-code`: `[user: '.claude/skills/optbrew', project: '.claude/skills/optbrew']`
  - `antigravity`: `[user: '.gemini/config/skills/optbrew', project: '.agent/skills/optbrew']` (distinct from `codex` so `--agents codex,antigravity` has zero collision!)
  - `cursor`: `[user: '.cursor/skills/optbrew', project: '.cursor/skills/optbrew']`
  - `opencode`: `[user: '.config/opencode/skills/optbrew', project: '.opencode/skills/optbrew']`
  - `pi`: `[user: '.pi/agent/skills/optbrew', project: '.pi/skills/optbrew']`
- Windows `--scope project` policy: `install`, `uninstall`, and `doctor` ALL fail fast on `win32` with exit `2` when `--scope project` is passed (consistent with Node Windows ACL limitations; use `--scope user` or host native project install). Same guard in `install.ps1` (`-Scope`, `-Agents`, `-Registry`, `-Package` ASCII-only, no BOM).
- `.optbrew/installs/<scope>/install-record.json` stores `{ schema_version: "1.0.0", release_version: "1.0.0", scope, scope_root, targets: [{ agent, path, strategy }] }`.
- `uninstall` removes ONLY recorded target paths (checking link/directory ownership safely) + `.optbrew/installs/<scope>`, NEVER touching `.optbrew/runs`, `.optbrew/objects`, or `.optbrew/credentials.json`.
- `doctor` checks Node `>=22.4.0`, installed target link/directory presence (`SKILL.md` readable), Chrome availability (optional advisory), and returns `{ ok, node_version, targets: [...], chrome: {...} }`.

---

## 4. Verification Matrix for `1.0.0`

| Test Suite | Covered Contracts |
|---|---|
| `test/core-transport-scope-cas.test.mjs` | Isolated scopes (`production`/`preview`/`competitor`), DNS pinning & rebinding/private CIDR rejection, `cross_plane_redirect`, `config.json` loopback rejection, `gzip`/`deflate`/`br` + Zip-Bomb `maxOutputLength`, AIMD 429 throttle + increase, CAS hit reuse & `--fresh`, ephemeral static server routing/traversal block, 64-bit DOM SimHash clustering |
| `test/checks-score-sourcemap-diff.test.mjs` | RFC 9309 bots (`Googlebot`/`Yeti`/`OAI-SearchBot`/`PerplexityBot`/`Claude-SearchBot`), Naver checks, `<form>` + conversion routes, Deterministic Sieve (`confirmed` vs `inferred`), micro-batch nonce & quote verification, 3-Plane `0/0` edge case + `ship_readiness` + ROI ranking, Advisory Source Map sandbox & topology, Ratchet CI `.optbrew/baseline.json`, Competitor `--vs` isolation & blocked fallback |
| `test/report-cli-installer.test.mjs` | SHA-256 Hash-Locked CSP (no `'unsafe-inline'` script, no `innerHTML`), `</script>` Data Island XSS escape, `<noscript>` fallback, 4 Live Preview Inspector views + truncation, KO/EN toggle, safe fix prompt copy, unified CLI exit codes `0`/`1`/`2`, `install`/`uninstall`/`doctor` + `antigravity` non-collision, Windows project-scope fast fail |
| `test/packaging-release.test.mjs` | `1.0.0` manifest consistency (`package.json`, `plugin.json`, `.claude-plugin/*`, `skills/.claude-plugin/plugin.json`, `.codex-plugin/plugin.json`, `.agents/plugins/marketplace.json`, `openai.yaml`), `validate-plugin.py` against all plugin manifests, `install.ps1` ASCII/BOM + Windows guard, `build-release.mjs` + `verify-release.mjs` (`"status": "valid"`), `scan-secrets.mjs --tracked-and-staged` (`findings=0`) |
| `test/chrome-render.test.mjs` | Real headless Chrome single-browser render + merged `PerformanceObserver` Lab LCP/CLS + graceful missing-Chrome fallback + 0 leftover Chrome processes |

---

## 5. Packaging & Release Contract (`1.0.0`)

- `package.json`: `"version": "1.0.0"`, `"files"` MUST include `["bin/", "lib/", "src/", "skills/optbrew/", "skills/.claude-plugin/", "skills/README.md", "plugin.json", ".codex-plugin/", ".claude-plugin/", "README.md", "README.ko.md", "AGENT_INSTALL.md", "CHANGELOG.md", "LICENSE", "THIRD_PARTY_NOTICES.md"]`.
- `package.json` `"scripts"`: `"test": "node scripts/test.mjs"`, `"build-release": "node scripts/build-release.mjs"`, `"verify-release": "node scripts/verify-release.mjs"`, `"scan-secrets": "node scripts/scan-secrets.mjs --tracked-and-staged"`.
- Legacy files REMOVED in `1.0.0`: `skills/optbrew/modules/`, `source-lock.json`, `skills/optbrew/source-lock.json`, `scripts/vendor.mjs`, `scripts/vendor.config.json`, `scripts/patches/`, `skills/optbrew/licenses/`, `skills/optbrew/bundle-manifest.json`, legacy `skills/optbrew/scripts/`, legacy `skills/optbrew/references/runbooks/`, legacy `lib/{update,reinstall,records,transaction,evaluation-equivalence*}.*`, and legacy `tests/`.
- `THIRD_PARTY_NOTICES.md` (and `skills/optbrew/THIRD_PARTY_NOTICES.md` kept identical) retains explicit MIT copyright/attribution for the adapted RFC 9309 parser & Naver Search Advisor rules.
- `scripts/build-release.mjs` packages `skills/optbrew/` into `dist/optbrew-<version>.zip` (`optbrew/SKILL.md` + `agents/openai.yaml` + `references/` + `LICENSE` + `THIRD_PARTY_NOTICES.md`, plus thin CLI instructions pointing to `npx optbrew@1.0.0` or bundled runtime — wait: standalone skill ZIP or `npm pack` includes `src/`, `bin/`, `lib/`).
  - **CRITICAL CLARIFICATION:** To keep the standalone skill ZIP runnable offline/when extracted without `npm`, `skills/optbrew/` either stays strictly self-contained OR `scripts/build-release.mjs` copies `bin/`, `lib/`, `src/`, `package.json`, `LICENSE`, `THIRD_PARTY_NOTICES.md` into `optbrew/` inside `optbrew-<version>.zip`? **YES — better & cleaner:** Keep `skills/optbrew/` lightweight in git (`SKILL.md`, `agents/openai.yaml`, `references/{ai-crawlers,policies}.md`, `LICENSE`, `THIRD_PARTY_NOTICES.md`) so Claude/Codex plugin discovery stays tiny, AND `scripts/build-release.mjs` packages `skills/optbrew/*` + `src/`, `bin/optbrew.mjs`, `lib/`, `package.json` into `dist/optbrew-<version>.zip` AND `verify-release.mjs` verifies exact membership & SHA-256 of both `dist/optbrew-<version>.zip` and `dist/optbrew-<version>.tgz` against repo files + checks all 5 manifests + `openai.yaml` + `skills/.claude-plugin/plugin.json` (`validate-plugin.py` compatible)!
