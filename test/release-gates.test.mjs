import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateReleaseGates } from '../src/verification/release-gates.mjs';

const candidate = { revision: '1'.repeat(40), artifact_sha256: '2'.repeat(64) };
const rows = {
  compatibility: ['automated', { check_ids: 24, linux: true, windows: true, cli_parity: true }],
  diagnostics: ['automated', { check_ids_with_evidence: 24, unknown_as_pass: 0 }],
  journeys: ['automated', { service_implementations: 2, shop_implementations: 2, hybrid: true, live_side_effects: 0 }],
  scopes_and_draft: ['independent_review', { unauthorized_actions: 0, duplicate_drafts: 0, adapter_verified: true }],
  measurement: ['automated', { duplicate_counts: 0, scope_mixups: 0, import_verified: true }],
  direct_providers: ['live_readonly', { search_console_verified: true, analytics: 'ga4', analytics_verified: true, read_only: true }],
  index_evidence: ['automated', { sitemap_index_conflations: 0, missing_proofs: 0 }],
  interface: ['independent_review', { narrow: true, keyboard: true, zoom: true, print: true, approved_visual_crops: true, external_requests: 0 }],
  monitor_transition_checks: ['automated', { duplicate_alerts: 0, false_alerts: 0, pending_not_complete: true, pause_verified: true }],
  deployment_and_watch: ['operational_runner', {
    runner_config_sha256: '3'.repeat(64), invocation_ref: 'test-run', delivery_ref: 'test-delivery',
    deliveries_received: 1, duplicates_after_restart: 0, sandbox_delivery: true,
    restart_observed: true, pause_observed: true, runner_stopped: true,
  }],
  beginner_comprehension: ['agent_simulation', {
    simulation_only: true, evidence_reviewed: true, critical_misunderstandings: 0, live_side_effects: 0,
    sessions: Array.from({ length: 6 }, (_, i) => ({
      persona_ref: 'persona-' + i, session_ref: 'session-' + i,
      evidence_sha256: String(i + 1).repeat(64), harness: ['codex', 'claude', 'agy'][i % 3],
      site_type: i < 3 ? 'service' : 'shop', independent_context: true,
      actual_cli_run: true, report_interpreted: true, next_action_understood: true,
      permission_understood: true, limitations_reported: true,
    })),
  }],
  package_privacy: ['independent_review', { secrets: 0, privacy_issues: 0, distributables_verified: true }],
};
const receipts = Object.entries(rows).map(([gate, [kind, facts]]) => ({
  ...candidate, gate, kind, facts, outcome: 'pass', ref: gate + '-evidence',
}));
const check = value => evaluateReleaseGates({ candidate, receipts: value });

test('verified example covers every release gate, but none is optional', () => {
  assert.equal(check(receipts).ready, true);
  const missing = check(receipts.filter(receipt => receipt.gate !== 'interface'));
  assert.equal(missing.ready, false);
  assert.equal(missing.gates.find(row => row.gate === 'interface').status, 'pending');
});

test('synthetic replacements and prior-build receipts cannot open first release', () => {
  const fake = receipts.map(row => row.gate === 'direct_providers' ? { ...row, kind: 'automated' } :
    row.gate === 'compatibility' ? { ...row, revision: 'f'.repeat(40) } : row);
  const outcome = check(fake);
  assert.equal(outcome.ready, false);
  assert.equal(outcome.gates.find(row => row.gate === 'direct_providers').status, 'blocked');
  assert.equal(outcome.gates.find(row => row.gate === 'compatibility').status, 'blocked');
});

test('user-critical confusion and a contradictory duplicate block publication', () => {
  const confusion = receipts.map(row => row.gate === 'beginner_comprehension' ?
    { ...row, facts: { ...row.facts, critical_misunderstandings: 1 } } : row);
  assert.equal(check(confusion).ready, false);
  assert.equal(check([...receipts, { ...receipts[0], outcome: 'failed' }]).ready, false);
});

test('automated monitor checks cannot substitute for the real runner or its delivery receipt', () => {
  const actual = check(receipts.filter(row => row.gate !== 'deployment_and_watch'));
  assert.equal(actual.ready, false);
  assert.equal(actual.gates.find(row => row.gate === 'monitor_transition_checks').status, 'verified');
  assert.equal(actual.gates.find(row => row.gate === 'deployment_and_watch').status, 'pending');
  const legacy = { ...receipts.find(row => row.gate === 'monitor_transition_checks'), gate: 'deployment_and_watch' };
  assert.equal(check([legacy]).gates.find(row => row.gate === 'deployment_and_watch').reason, 'wrong_evidence_kind');
});

test('operational monitor evidence is specific to the candidate, delivery and observed restart', () => {
  const watch = receipts.find(row => row.gate === 'deployment_and_watch');
  const gate = row => check([row]).gates.find(item => item.gate === 'deployment_and_watch');
  assert.equal(gate({ ...watch, artifact_sha256: 'f'.repeat(64) }).reason, 'candidate_mismatch');
  for (const facts of [{ delivery_ref: null }, { runner_config_sha256: 'missing' },
    { deliveries_received: 0 }, { duplicates_after_restart: 1 }, { restart_observed: false },
    { pause_observed: false }, { runner_stopped: false }, { sandbox_delivery: false }]) {
    assert.equal(gate({ ...watch, facts: { ...watch.facts, ...facts } }).status, 'blocked');
  }
});

test('independent simulated user evidence is distinct from human consent or generic automated tests', () => {
  const receipt = receipts.find(row => row.gate === 'beginner_comprehension');
  const gate = row => check([row]).gates.find(item => item.gate === 'beginner_comprehension');
  assert.equal(gate(receipt).evidence_kind, 'agent_simulation');
  for (const kind of ['human_consent', 'automated']) assert.equal(gate({ ...receipt, kind }).reason, 'wrong_evidence_kind');
  const replace = (i, fields) => receipt.facts.sessions.map((row, j) => i === j ? { ...row, ...fields } : row);
  const deny = facts => assert.equal(gate({ ...receipt, facts: { ...receipt.facts, ...facts } }).status, 'blocked');
  for (const key of ['simulation_only', 'evidence_reviewed']) deny({ [key]: false });
  deny({ live_side_effects: 1 });
  deny({ sessions: receipt.facts.sessions.slice(1) });
  deny({ sessions: replace(0, { site_type: 'shop' }) });
  deny({ sessions: replace(0, { session_ref: receipt.facts.sessions[1].session_ref }) });
  deny({ sessions: replace(0, { persona_ref: receipt.facts.sessions[1].persona_ref }) });
  deny({ sessions: replace(0, { evidence_sha256: receipt.facts.sessions[1].evidence_sha256 }) });
  deny({ sessions: receipt.facts.sessions.map(row => ({ ...row, harness: 'codex' })) });
  for (const key of ['independent_context', 'actual_cli_run', 'report_interpreted', 'next_action_understood',
    'permission_understood', 'limitations_reported']) deny({ sessions: replace(0, { [key]: false }) });
});
