# 0002. Lightweight Evidence CAS and 3-Plane Readiness Scoring

Status: accepted

## Context

In `0.4.x`, an audit froze its output directory with folder-wide SHA-256 verification (`INDEX_CHANGED`), forcing full re-crawls whenever options changed, while `SKILL.md` mandated sequential 1-page-per-turn LLM judging (up to 50 turns). Worse, blending technical checks, LLM content judgments, and Google Chrome User Experience Report (`CrUX`) field telemetry into a single score behind an 80% coverage threshold caused small `Audit Target` domains, local previews, and zero-LLM Continuous Integration (CI) runs to display `—` instead of actionable readiness scores. Simply replacing LLM judging with cluster extrapolation (`--judge cluster`) without safeguards would also miss single-page factual errors or break quote provenance.

## Decision

Split storage, judging, and scoring along orthogonal planes:
1. **Evidence CAS (`.optbrew/objects/<sha256>`):** Store immutable fetched wire and decoded HTTP payloads (recording both `wire_sha256` and `decoded_sha256`), rendered Document Object Model (DOM) snapshots, and structured LLM judgment objects keyed by composite identity (`sha256(decoded_sha256 | family_id | eval_version | model_id | prompt_hash | site_chrome_hash | slice_hash)`). Run manifests (`.optbrew/runs/<run_id>.json`) reference CAS objects so `pulse` -> `audit` upgrades reuse prior work with zero re-fetch, while `ci` disables untrusted shared judgment caches by default.
2. **Deterministic Sieve + Micro-Batch Judge:** Run zero-token checks and the `Deterministic Sieve` across 100% of collected pages first to flag stale dates, `confirmed_facts` vs inferred contradictions, thin pages, and repeated boilerplate (`siteChrome`). Only `Page Cluster` exemplars and flagged anomaly spans enter isolated 3–5 page LLM micro-batches (`<= 24KB`, per-page nonce delimiters, strict UTF-8 quote byte verification). Evaluated statuses are NEVER extrapolated silently to unjudged sibling pages.
3. **3-Plane Readiness:** Report Plane 1 (Technical & Structural, 100% deterministic), Plane 2 (Semantic & AI-Answerability), and Plane 3 (Real-World Field Telemetry) independently alongside a top-level `ship_readiness` indicator and Ratchet CI baseline comparison (`.optbrew/baseline.json`, monotonic blocker/score floor).

## Consequences

- `pulse`, `preview`, and `ci` produce immediate, ~100% covered Plane 1 scores in seconds with zero API keys or LLM tokens.
- Auto-inferred facts (`provenance: 'inferred'`) check only internal cross-page consistency and never poison `confirmed` truth (`Project Config` `confirmed_facts`), avoiding circular validation.
- Composite cache keys and re-verification eliminate silent stale-cache hits at the cost of bounded local object disk usage in `.optbrew/objects/`.
