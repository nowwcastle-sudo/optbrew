# Policy, Scoring & Authority Boundaries

## Evidence & Claim Guardrails (`NEVER Default -> Counter-Structure`)

| Domain Surface | Forbidden Default (`❌`) | Required Counter-Structure (`✅`) |
| --- | --- | --- |
| Search & legal policies | Quote remembered engine thresholds or statutory numbers without provenance. | Cite official vendor/legal primary documentation with verification date; mark unread policy `unknown`. |
| `site:` & IndexNow | Treat `site:` query counts as full index proof or IndexNow pings as guaranteed indexing. | Report `site:` as a non-exhaustive sample and IndexNow as a change-discovery hint only. |
| Naver `nosourceinfo` | Interpret `nosourceinfo` as full search de-indexing or general AI citation blocking. | Scope strictly to Naver AI auto-generated source-description suppression (`info` only). |
| `/llms.txt` & ARD catalogs | Deduct technical points when `/llms.txt` or `/.well-known/ai-catalog.json` returns `404`, or promise AI citations for adding them. | Return `not_applicable` on `404`; validate structure/JSON only when published (`200`). |
| RSL & AI training bots | Score `GPTBot` / `ClaudeBot` / `Google-Extended` blocks as errors. | Keep licensing and training-bot allow/disallow unscored (`0` score delta). |
| Schema / JSON-LD | Add JSON-LD claims absent from visible page text or promise guaranteed rich snippets/citations. | Require 1:1 parity between JSON-LD fields (`@type`, `name`, `telephone`, `address`, `price`, dates) and visible customer text. |
| Programmatic / FAQ pages | Propose mass generation of near-duplicate question pages. | Check current official scaled-content abuse rules and define explicit uniqueness & stop criteria. |

## Execution Authority Boundaries

- **Included within audit scope**: Read-only bounded crawling, local preview rendering, evidence generation (`report.html`, `report.json`, `fixes.md`), and local diff verification of operator-approved repository edits.
- **Requires separate explicit operator approval**: Source file modification, deployment/publishing, production CMS edits, Search Console / Search Advisor / IndexNow submissions, scheduled jobs, or account configuration changes.
- **Remote-only targets (no verified local repo)**: Conclude with evidence-backed patch instructions and verification commands without creating substitute copies.
