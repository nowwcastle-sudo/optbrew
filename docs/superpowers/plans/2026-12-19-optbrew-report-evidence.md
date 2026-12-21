# Optbrew report evidence implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Apply each test and mark the checkboxes as work is verified.

**Goal:** Turn each diagnostic into explained, source-backed evidence without requiring expertise or confusing declarations with observed outcomes.
**Architecture:** Versioned observation envelopes feed one offline report; connect them to existing collectors without changing legacy score semantics. Keep sitemap membership and independent owner-side index observation separate.
**Tech Stack:** Node.js ESM, node:test, offline HTML, controlled Chrome accessibility checks.
**Spec:** Approved 2026-12-19 Optbrew design sections 2, 3, 4, 6 and 7; PR1 comparison contract.

## Constraints
No writes or active transactions on live sites. Test from synthetic fixtures and only use positively scoped read-only tools. Existing check IDs, scores, links and report fields remain compatible. Do not serialize DOM, HTML snippets from live pages, private URL query strings, or credentials into the new evidence. No real performance/traffic claim.

## Tasks
1. **Differentiate sitemap and engine evidence.** Add `src/checks/discovery-observations.mjs` with a deterministic evaluator for observed membership, complete vs incomplete traversal, operational exclusions and independently timestamped engine observations. In `src/crawl.mjs` capture coverage from bounded traversal without changing legacy sitemap fields. Red tests in `test/discovery-observations.test.mjs`; add synthetic crawler integration tests for nested, failed, unsupported, excluded and capped entries; Google/Naver adapter reads are phase 4, phase 2 engine records use trusted sanitized imports only.
2. **Map all existing evidence.** Add a registry keyed by the 20+4 existing IDs and separately register sitemap coverage plus per-engine observation. Map source and measured value, scope, status/confidence, next step and verification; unknown or intentionally excluded items never turn into passes. Fixture-table test requires 24/24 coverage and independent new IDs, with HTML and JSON outputs consistent.
3. **Evidence report.** Build a new optional panel before altering any default report navigation. Deterministic priority order and clearly separated unverified/intentional results; tightly cropped screenshot and accessible fallback for visual problems, request/response comparison for technical ones. Output standalone HTML with no active external asset, no state-changing actions, no raw provider text, privacy-preserving labels. Use Chrome at 320/390/desktop, zoom/keyboard/print, zero external requests and filter tests.
4. **Gate.** Run legacy and new fixtures, exact PR checks plus focused review; record evidence and open draft PR2. No general release.

## Phase 2 implementation (draft)
- The crawler preserves the old sitemap summary for compatibility. Its internal coverage result records observed documents, validated URL membership, collection timestamps and gaps. Root/child caps remain five. Unavailable, out-of-scope or unverified XML leaves absence undetermined. Membership found in an independently validated file remains observable when a different file is unavailable.
- A configured expected route must also be observed as a public HTML page with no contrary canonical or known noindex signal before an absence can be called an issue. A discovered page without a confirmed inclusion policy is not automatically designated missing. The HTML panel cannot infer actual Google or Naver indexing from either XML membership or declared directives.
- The additive diagnostic evidence record separates observed, unverified and unmeasured results across existing checks and semantic units. New observations are indexed by page order so shareable evidence can avoid URL paths, query strings, untrusted free text, DOM and secrets.
- Open evidence.html (also linked from the full report) for the offline report. It uses local inline styles, native keyboard controls and no scripts, web fonts or network resources. Page numbers correspond to the matching private report. Screenshots and verified owner data adapters are not part of this draft increment.
