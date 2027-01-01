---
name: optbrew
description: Diagnose website discovery, customer journeys, and performance, propose evidence-backed fixes, and verify approved changes.
---

# optbrew

Diagnose Google, Naver, and AI-answer readiness, customer conversion paths, and measured site performance with local evidence.

## CLI Resolution & Zero-Tool Fallback

- Run local `optbrew` CLI (Node 22.4+) or the `bin/optbrew.mjs` bundled beside this skill.
- If neither CLI exists on the host, ask for target site and visitor goal only if unknown, then execute [quick check](references/manual-audit.md) in the same turn and state in one closing sentence what the full CLI adds.

## Modes & Key Flags

| Command | Scope & Purpose | Primary Options |
| --- | --- | --- |
| `audit <site>` | Full bounded public audit (`robots.txt` obeyed by default) | `--pages`, `--lang ko\|en`, `--out`, `--config`, `--gsc`, `--naver`, `--ignore-robots`, `--json` |
| `pulse <site>` | Fast 5-page public sample | `--pages`, `--lang ko\|en`, `--out`, `--ignore-robots`, `--json` |
| `preview` | Loopback server or local build directory (`obeyRobots=false`) | `--dir`, `--static-preview`, `--allow-hardlinks`, `--sitebrew`, `--repo`, `--spa-fallback`, `--obey-robots`, `--json` |
| `ci <site>` | Threshold & ratchet gate against `.optbrew/baseline.json` | `--fail-on`, `--baseline`, `--update-baseline`, `--require-render`, `--json` |
| `compare` | Intersection delta across two equivalent `report.json` runs | `--before`, `--after`, `--cite-before`, `--cite-after`, `--out`, `--json` |
| `cite <site>` | Saved Naver AI Briefing & citation ledger (no external AI key) | `--ai none` (mandatory in agents), `--question`, `--naver-html`, `--brand`, `--baseline`, `--out` |
| `performance` | Verified operator aggregate outcome report | `--import <aggregate.json>`, `--out`, `--lang ko\|en`, `--json` |

- Filter single verification lenses with `--only technical|naver|ai|agentic|schema|cwv|links|facts|conversion`.
- Pass `--block-third-party` to isolate rendering from passive cross-origin stylesheets, fonts, and images.
- Use `--static-preview` with `preview --dir <build>` when loopback binding is unavailable (file-only, zero network/browser, synthetic status, `ship_readiness: blocked`; add `--allow-hardlinks` for hardlinked package-store builds).

## Agent Session Closed-Loop Workflow (No `--ai` Nesting)

- Agent sessions forbid `--ai auto|claude|codex|anthropic` (enforced in-process with exit `2` and via host hooks).
- Execute semantic and second-check verification directly inside the active agent turn:
  1. Run `optbrew <mode> <target> --emit-judge-queue --out <dir> --json` (compact `<= 1 KB` stdout receipt returns `entry_gate`, `coverage`, `top_fixes`, `queue_paths`, `reports`).
  2. Read `judge-queue.json`, evaluate batches of 3–5 pages (`answer_clarity`, `claim_support`, `freshness_truth`, `source_transparency`) using verbatim page quotes, and save `judgments.json`.
  3. Run `optbrew <mode> <target> --judge-file judgments.json --emit-recheck-queue --out <dir> --json` to generate SimHash-deduped `recheck-queue.json` (`<= 10` items, `<= 20 KB`).
  4. Verify `absence_items` against full page text and `second_check_items` against page markup, save `recheck.json`, and finalize with `--judge-file judgments.json --recheck-file recheck.json`.
- For Sitebrew projects, run `optbrew preview --dir <project> --json`; `.sitebrew/project.json` maps findings to `app/page.tsx`, `app/layout.tsx`, `lib/site-model.json`, and `design/*/index.html`.

## Reporting & Remediation Contract

- Lead with one plain-language sentence stating the top blocker (or that the checked scope passed), followed by at most 3 ranked fixes (`top_fixes`), unverified scope notes, deliberate `search_exclusions` confirmation, and the `report.html` path.
- Never claim hypothetical traffic, ranking, or conversion lifts from diagnostic scores.
- Require explicit operator scope approval before editing source files; verify approved edits under identical conditions and compare with `optbrew compare --before ... --after ...`.
- If repository ownership or connection is unverified, deliver evidence and `fixes.md` only without creating substitute files.

## Hard Gates

- Never fabricate metrics, quotes, citations, or `report.json` / `.optbrew/baseline.json` artifacts.
- Never bypass `robots.txt` without operator ownership confirmation (`--ignore-robots`), and never weaken SSRF, DNS-pinning, or captcha/bot-wall boundaries.
- Never read browser profiles/sessions, request credentials or secret keys, submit live forms, contact customers, or deploy/submit changes without explicit approval.
- Never invoke nested AI runners (`--ai != none`); always pass `--ai none` to `optbrew cite` and never automate Naver search fetches.

## References

- Fallback manual audit without CLI: [quick check](references/manual-audit.md)
- Search, AI-answer, training, and agentic discovery rules: [crawler tokens](references/ai-crawlers.md)
- Plane 3 local GSC/Naver exports & aggregate outcomes: [owner telemetry](references/owner-telemetry.md)
- Scoring, schema truth, and authority boundaries: [policy boundaries](references/policies.md)
