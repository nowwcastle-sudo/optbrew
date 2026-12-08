# 0001. Dual-Plane Zero-Server Architecture

Status: accepted

## Context

Previous `optbrew` releases (`0.4.x`) restricted auditing strictly to public remote URLs, wrapped execution in an 11-step two-pass `preflight.mjs` + `run.mjs` state machine, vendored 120 third-party module files, and shipped a 4-CLI transaction package manager. Meanwhile, users struggled to map "47 pages missing og:image" back to the single source template causing it, and could not validate fixes locally before deploying. Building a separate local web server daemon or framework-specific Abstract Syntax Tree (AST) parsers would either introduce server/port/security maintenance overhead or trap the codebase in brittle Next/Astro/Nuxt parser churn.

## Decision

Adopt a **Dual-Plane Zero-Server Architecture** centered on one `Unified Audit Pipeline` (`optbrew` CLI):
1. Combine runtime `Audit Target` inspection (`production` or explicit `preview` loopback target) with an **Advisory Source Map** (`--repo .`) using failure-topology classification (`global`, `template`, `page`, `edge_or_external`) and high-entropy token reverse indexing instead of framework AST parsers.
2. Collapse the 120 vendored module files (retaining clean MIT attribution for our inlined RFC 9309 robots parser and Naver rules), `preflight.mjs`, `changes.mjs`, and multi-command update/rollback transaction machinery into a single zero-server CLI + 3-command host installer (`install`, `uninstall`, `doctor`, including `antigravity`), reducing `SKILL.md` to a ~60–90 line progressive-disclosure wrapper.
3. Isolate `production`, `preview`, and `competitor` `Audit Target` scopes physically so `preview` loopback access is only enabled via explicit `optbrew preview` CLI invocation (with `--dir` or loopback URL, `127.0.0.0/8` or `::1` verified post-DNS resolution, `directTransport` only) and never via `Project Config` (`optbrew.config.json`) or cross-plane redirects.

## Consequences

- Zero background daemon or AST parser dependency keeps installation and maintenance lightweight across Claude Code, Codex, Antigravity, Cursor, OpenCode, and Pi.
- Source mapping intentionally reports bounded confidence (`exact`, `candidate`, `runtime_or_cms`) rather than guessing across Server-Side Rendering (SSR) hydration or headless Content Management System (CMS) boundaries; host coding agents handle deep framework refactoring from those hints.
- Breaking compatibility from `0.4.x`'s 11-step contract justifies bumping directly to `1.0.0`, while the `release/0.4.2` branch stays available for legacy `0.4.x` users.
