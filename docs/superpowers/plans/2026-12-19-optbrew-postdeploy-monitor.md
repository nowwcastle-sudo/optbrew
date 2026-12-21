# Optbrew post-deployment verification and optional monitoring implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Verify through isolated test evidence first.

**Goal:** Report exact deployment verification separately from optional opt-in monitoring and flag only reproducible, materially important regressions.
**Architecture:** Use an explicit staged verification state machine tied to one approved target revision. Monitor transition logic has no network or notification side effects, so the user can separately approve one runner and one destination.
**Tech Stack:** Node ESM, node:test, typed event/receipt records.
**Spec:** Approved 2026-12-19 Optbrew design sections 3.3, 3.4, 6.2 and PR5 in section 8.

## Tasks
1. Tests and state machine: local/preview validation never proves production; exact commit and expected target required; production deployment observation and later independent external match are separate; delayed systems remain pending without resubmission.
2. Test optional watch decisions: paused, disabled, disconnected runner and incomplete sample do not generate alerts; distinct comparable checks at two times required; deduplicate active alert and recovery; regression after recovery starts a new cycle.
3. Enforce destination and check scope constraints in provider-neutral integration. Do not turn on a runner, make new requests, alter a production site or send a message without a separate Optbrew operator approval.
4. Report exact statuses and safe resumption. Simulate queue delay, missing coverage, permission failures, repeats and recovery without touching the production site.

## Draft status
- Rollout status requires evidence for the exact target and revision on each distinct surface; production verification and a later independent observation are separate.
- Monitoring is an opted-in decision engine. Two distinct comparable observations of the same material finding are required. Different scopes or approved destinations do not share candidates. Missing, duplicate, paused and offline runs cannot produce alerts. Confirmed recovery is separate.
- The storage interface commits the state and a bounded outbox event together. This draft does not provision a runner, send a notification or schedule monitoring on any website.
