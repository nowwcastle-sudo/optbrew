# Optbrew evidence and comparison implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Track tests and steps with checkboxes.

**Goal:** Add a versioned evidence contract and make comparison distinguish observed deterioration from different audit coverage.
**Architecture:** Keep the v1.2.3 CLI report and legacy report packet intact. Add a companion schema and a minimal comparison profile; don't export raw evidence or change check IDs.
**Tech Stack:** Node.js ESM, node:test.
**Spec:** Approved Optbrew product design (2026-12-19), sections 2, 4, 6.2, 7 and phase 1 in section 8. Only public product requirements are included here.

## Global constraints
Keep existing report field types and CLI exit codes. Preserve all 20 technical checks and four semantic units. Test only on synthetic fixtures in this PR. Do not modify other repositories, publish a release or deploy.

## Review focus
Empty intersections, old baselines without URL inventory or severity, unequal observed coverage, a repeated finding upgraded to P0, and differing target environments/engine sets.

## Phase 1
- [x] `test/diff-scope.test.mjs`: write failing tests for sample shifts, same-scope score decline, old baselines, severity upgrades and target/profile conflicts. Run red.
- [x] `src/diff.mjs`: preserve raw score delta and finding counts, add comparison scope and escalation fields, use only confirmed comparable findings for the regression gate.
- [x] `src/evidence.mjs`, `src/report/json.mjs`, `src/pipeline.mjs`: version the public observation shape; export only bounded structured scope metadata in reports. No raw evidence or material changes to legacy behavior. Add sanitized synthetic fixtures and pin catalog IDs.
- [ ] Run full tests and secret scan; review the scoped diff and open a draft PR. No merge, no deploy.

## Release tracking
2. Catalogue evidence coverage (20+4), problem evidence HTML, sitemap and observed indexing: offline HTML plus keyboard, narrow view and print; distinguish policy from actual indexing.
3. Verify service and shop journeys with two independent synthetic implementations per type; approval-bound, idempotent draft PR, never live submissions.
4. Read-only direct integrations plus import; cohort, completeness, provenance, deduplication and conversion semantics. Verify Search Console and a real analytics integration before release.
5. Post-deploy recheck and separately opt-in monitor: separate environments, two observations before important alerts, stop and pause.
6. Run full compatibility, evidence, accessibility and novice comprehension gates; no general release until all pass.
