# Optbrew conversion journeys and approved draft workflow implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Work through the test gates.

**Goal:** Verify both service and shop journeys and, after the owner's tailored approval, prepare only a validated draft PR on a connected repository.
**Architecture:** Keep read-only website evidence separate from test journeys driven by synthetic sites. The draft planner is an explicit state machine with owner approval, immutable base and allowlisted write scope; GitHub draft publication is a final bounded adapter.
**Tech Stack:** Node ESM, node:test, local synthetic fixtures and the existing report envelope.
**Spec:** Approved 2026-12-19 Optbrew design, sections 3.1–3.3, 5, 6.3 and PR3 in section 8.

## Constraints
No real inquiry sends, payments, orders, auth mutation, merged PR or deployment. No auto-fix without prior operator opinion and approval. No unauthenticated repo edits, no workflow/settings/credential files, and no edits on the base branch. No fallback copy, code patch or mock replacement site when no repository is connectable. Synthetic browser journeys must use two independently built fixtures per service/store type; neither live site activity nor metrics inferred from those tests are allowed.

## Tasks
1. Write synthetic red/green tests for the approved change-plan binding and its refusal cases: changed base, changed repository, wrong branch, changed approved paths, missing validation, existing draft, unavailable repository. Implement a deterministic decision function with structured stage results. Do not use an arbitrary config assertion as proof of approval.
2. Implement and verify local fixture journeys for service type (keyboard, inquiry intent, valid route/prefill, local confirmation only) and store type (product/cart/checkout steps with synthetic confirmation only). Add observations under a new check ID and retain the legacy presence-check meaning.
3. Implement the explicit user review/approval step as a separate interface. Validate backend binding and safe target scope on every transition. Recheck current base and existing draft before mutation. Reuse matching drafts; concurrent or unrelated drafts never get overwritten.
4. Run combined staged tests for both site types and a hybrid. Verify locally on generated repositories only; external adapter may create draft PR with scope approval, never merge or deploy.

## Implementation status of this draft
- The pure readiness check binds exact approved repository identity, base/head, branch, file scope and verification. The orchestration interface rechecks that binding and an independently verified draft lookup immediately before the write adapter, then rereads to verify the result. It does not retry uncertain external writes.
- The synthetic Chrome integration opens two service and two shop fixtures at 320 and 390 CSS pixels, verifies service intent and empty personal fields, keyboard actions, product/cart/checkout and a local synthetic confirmation. No POST, live transaction, external request or draft write occurs in this test.
- Remaining: UI/consent integration, concrete repository adapter with atomic scope preconditions, full failure-path fixture report integration, and semantic/visual report work that remains open in Phase 2.
