# 0003. Hash-Locked CSP Interactive Report and Competitor Isolation

Status: accepted

## Context

Developers want an app-like single-file `report.html` offering severity/cluster filtering, Korean/English language switching, real search/social/AI previews, safe prompt copying, and side-by-side `Competitor Benchmark` views (`--vs <url>`). However, `0.4.x`'s `report-html.mjs` protected users with Content Security Policy `default-src 'none'; style-src 'unsafe-inline'` because audited pages contain untrusted third-party HTML, titles, quotes, and URLs. Opening `script-src 'unsafe-inline'` or interpolating untrusted target-page strings into `innerHTML` or shell/agent prompts would re-introduce stored DOM Cross-Site Scripting (XSS) and indirect prompt injection. Allowing `--vs` in the same crawl scope would likewise allow cross-domain contamination or aggressive scraping.

## Decision

1. **Zero-Build Hash-Locked CSP Viewer:** Bundle a static, dependency-free vanilla JS viewer whose exact SHA-256 digest (normalized to LF newlines, UTF-8 without BOM) is embedded in `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-<HASH>'; img-src data:; form-action 'none'; base-uri 'none'">`. Embed report payloads strictly inside `<script id="optbrew-data" type="application/json">` with `<`, `>`, `&`, `\u2028`, `\u2029` escaped (`\u003c`, `\u003e`, `\u0026`, etc.). Render DOM strictly via `document.createElement` and `.textContent` (zero `innerHTML`, zero `eval`), whitelist `http:`/`https:` link schemes, include `<noscript>` static HTML tables, and exclude raw untrusted target-page text from 1-click "Copy Agent Fix Prompt" payloads (`Fix Spec` IDs, `relative/path:line`, and `verify_cmd` only).
2. **Competitor Isolation (`--vs <url>`):** Execute `Competitor Benchmark` audits in a dedicated `competitor` `Audit Target` scope with conservative public-only crawling (`concurrency: 2`, strict `robots.txt` compliance, hard cap max 15 pages), separate label `competitor_readonly`, no `--repo` access, and no `preview` allowance.

## Consequences

- `report.html` works completely offline from `file://` or CI artifacts with interactive filters, instant `KO`/`EN` toggle, 4 `Live Preview Inspector` views, `--diff` comparison, and `--vs` benchmark tabs while retaining zero network egress and zero `unsafe-inline` JS surface.
- Adding new client-side UI features requires keeping the single vanilla JS viewer self-contained and strict about `textContent` construction and CSP hash calculation during HTML emission.
