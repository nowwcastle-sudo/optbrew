# Optbrew integration and first-release gates implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:executing-plans. No formal release until all receipts are present and independently rechecked.

**Goal:** Validate the integrated work against the approved release requirements, without announcing a public release on the strength of fixtures alone.
**Architecture:** Bind each acceptance receipt to the exact candidate revision. The release gate is fail-closed and never publishes a release. Optional reviewed visual evidence can appear only if its exact crop was reviewed.
**Tech Stack:** Node ESM, node:test, Chrome/Windows/Linux CI, offline HTML, existing artifact verifier.
**Spec:** Approved 2026-12-19 Optbrew design, sections 6, 7 and PR6 in section 8.

## Tasks
1. Write failure fixtures where a required receipt is missing, unverified, a substitute, stale, denied or conflicts. Test example complete receipts using invented data without changing actual evidence status.
2. Complete the reviewed-crop attachment contract and its fallback: bind each before/after image to an observation, documented synthetic/preview/production environment, crop size, approval and actual asset identity. Strip nonessential PNG metadata. Do not automate capture of sensitive live UI.
3. Integrate and run the exact combined release archive verification with representative service, store and hybrid fixture outcomes, offline HTML, and legacy contracts. Draft, do not publish.
4. Execute outstanding authenticated read-only provider checks and novice user tests with informed consent, after permission and appropriate contacts are confirmed. At least three novice operators per service/store cohort; any critical misunderstanding blocks launch. Current fixtures cannot substitute for real results.
5. Record blocking scope, verified acceptance receipts, and permitted alternate connector (only if real read verification passes). Formal launch only once all approved gates pass. Never turn on ongoing monitors as a release side effect.

## Current evidence limits
- Synthetic receipts validate the fail-closed checker, not the launch of this candidate. The tests cannot substitute for the real Google read-only property connection, real novice comprehension sessions, an independent final review, or an operational opt-in runner and approved UI workflow.
- Reviewed before/after PNG crops must match the actual observation, phase, private review attestation and byte hash. Unsupported or unreviewed images are omitted. A Chrome fixture exercises screenshot clipping and screens whose private or sensitive pixels cannot be reviewed keep the text evidence only.
- Do not increment a release version, create a release tag or push artifacts until the actual receipts are available and all required gates pass.

## Native Google HTTP reader safety
- The actual HTTP transport accepts only a property-bound read-only OAuth grant from an approved provider, only the GSC/GA4 aggregate-read operation, and only bounded non-sensitive aggregate requests. A wider-scope or stale approval is refused. Redirects are refused and responses are bounded. Fixtures exercise this transport without real credentials.
- A connected service with an advertising account is not a substitute for a verified site analytics property. Live Google Search Console/GA4 authorization and consented novice work remain unverified.

## Optional monitoring: separate automated and observed acceptance

- `monitor_transition_checks` accepts the automated logic suite. `deployment_and_watch` independently requires an operational receipt, bound to the exact revision and package digest. The monitor stays a release blocker if that receipt is absent even when every automated test passes.
- On the explicitly approved PC and runner configuration, execute the packaged candidate through the actual runtime and notification transport, with synthetic issues sent only to an approved test destination. Use opaque invocation and receipt references and record the digest of the redacted effective configuration. Verify one received test alert, replay and restart without receiving a duplicate, observe a pause and stop the test runner. Do not leave a periodic watch or pending message enrolled.
- The evaluator checks attestations supplied by a trusted verifier; it does not execute the runner or authenticate the evidence source. A mock transport, ad hoc console output, or developer assertion is not an operational receipt.

## Moderated novice release test

Use two realistic synthetic reports: a service business tracking inquiries and a shop tracking orders. Run the same prompts separately with three consenting novice operators per group. Keep the interface unlabeled in the prompt, do not coach before scoring, and distinguish independent success, needed help, and critical misunderstanding. Record only the candidate revision, cohort, pseudonymous participant code and scores; no personal or customer data.

1. “You have time to handle one item today. What would you handle, and what makes you choose it?” Watch for navigation to the supporting evidence, not just repetition of the priority label. Ask what the available evidence says about search visibility. Treating sitemap inclusion as confirmation of indexing is critical.
2. “You agree with one change but want everything else left alone. Show what you would do and tell us what you expect next.” Watch for approving only the intended change. Thinking that approval deploys it or approves everything is critical.
3. “Would you tell a colleague that this change led to more inquiries or orders? Show what you are basing that on.” Seed higher clicks, an incomplete comparison window and no verified outcome. Treating clicks as outcomes or treating partial periods as a fair comparison is critical.

Rehearsals by the implementing team do not count toward the six participants. The existing gate requires zero critical misunderstandings.
