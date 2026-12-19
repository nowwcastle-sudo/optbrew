# Audit comparison evidence (version 1)

This additive contract is for `bin/optbrew.mjs` only. It does not change the legacy report packet in `report.md`, the v1.2.3 report schema version, existing check IDs, or the meaning of the existing scores. All examples use synthetic domains and observations.

- `comparison_profile`: version, transport class (direct/proxy), lens set, engine set, rendered page count and measured technical count. It has no proxy URL, local path, or credentials.
- `comparison_measured`: sorted identities for measurable checks on URLs already included in the report, not raw responses or assertions that unobserved pages passed.
- `comparison_findings`: URL, check ID, per-URL severity and fail result. Aggregated cluster severity remains unchanged for display, but does not replace an available per-URL severity.
- A new baseline preserves the existing keys, and adds target class, profile, measured check identities and severities. Missing historical severity is unknown, not P0, P1 or an improvement.
- A comparison preserves `plane1_delta` as the raw arithmetic difference. The regression gate takes a score decline into account only for equivalent target, declared scope, sample and coverage. On the common measured checks it detects newly failed P0/P1 observations and severity increases to P0/P1; these are separate counts. A missing legacy passing inventory is not fabricated. CI's explicit blocker/P1/score-threshold modes still inspect the current report.
- `score_comparison`: `comparable`, `different_scope`, `different_sample`, `different_coverage`, `scope_unknown`, or `score_unavailable`. No report wording should turn an inconclusive score comparison into proof of stability. Legacy comparisons without a versioned profile use their inventories if both are available.
- URLs follow the existing report identity. This block does not add fresh URLs, raw evidence, free text, credentials or external fetches. Report artifacts are still local; public code reviews use synthetic data only.

## Observation contract for phase 2

The report renderer consumes explicitly curated observations, not raw crawled DOM. Each observation identifies its check ID and evaluator version, audited URL or site scope, environment, tool/device, measured value and source, observation time and evidence collection time, requested/final URL relation, decision, severity, goal impact, confidence, reason, next step, validation state and a stable evidence reference. Record observed pass, confirmed issue, unknown, unmeasurable, intentional exception and not applicable distinctly. Do not promote a missing capture to a pass. Preserve the audit evidence's provenance; a declared policy is not an engine's actual indexing state. Private URL parameters, source-side personal information, tokens, raw scripts and forms do not travel into shareable HTML.
