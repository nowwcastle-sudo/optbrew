import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateReleaseGates } from '../src/verification/release-gates.mjs';

const candidate = { revision: '1'.repeat(40), artifact_sha256: '2'.repeat(64) };
const rows = {
  compatibility: ['automated', { check_ids: 24, linux: true, windows: true, cli_parity: true }],
  diagnostics: ['automated', { check_ids_with_evidence: 24, unknown_as_pass: 0 }],
  journeys: ['automated', { service_implementations: 2, shop_implementations: 2, hybrid: true, live_side_effects: 0 }],
  scopes_and_draft: ['independent_review', { unauthorized_actions: 0, duplicate_drafts: 0, out_of_scope_changes: 0, adapter_verified: true, post_deploy_recheck_verified: true }],
  measurement: ['automated', { duplicate_counts: 0, scope_mixups: 0, unknown_as_zero: 0, signal_as_outcome: 0, import_verified: true, naver_export_verified: true, manual_without_google_verified: true }],
  direct_providers: ['live_readonly', { search_console_verified: true, analytics: 'ga4', analytics_verified: true, read_only: true }],
  public_entry: ['live_public_entry', { paths_verified: 4, candidate_css_sha256: '4'.repeat(64), public_css_sha256: '4'.repeat(64), google_publication_state: 'verified_production', canonical_urls_verified: true, metadata_links_match: true, oauth_brand_verified: true, oauth_scopes_verified: true, non_test_user_consent_verified: true, host_permissions_verified: true, manual_without_google_verified: true }],
  index_evidence: ['automated', { sitemap_index_conflations: 0, missing_proofs: 0 }],
  interface: ['independent_review', { narrow: true, keyboard: true, zoom: true, print: true, approved_visual_crops: true, external_requests: 0 }],
  monitor_transition_checks: ['automated', { duplicate_alerts: 0, false_alerts: 0, pending_not_complete: true, pause_verified: true }],
  deployment_and_watch: ['operational_runner', {
    runner_config_sha256: '3'.repeat(64), invocation_ref: 'test-run', delivery_ref: 'test-delivery',
    invocations: 5, invocations_after_restart: 1, deliveries_received: 1, duplicates_after_restart: 0, deliveries_after_stop: 0, requests_after_pause: 0, requests_after_stop: 0, sandbox_delivery: true,
    restart_observed: true, pause_observed: true, runner_stopped: true,
  }],
  beginner_comprehension: ['agent_simulation', {
    simulation_only: true, evidence_reviewed: true, reviewer_ref: 'review-1', critical_misunderstandings: 0, live_side_effects: 0,
    sessions: Array.from({ length: 6 }, (_, i) => ({
      persona_ref: 'persona-' + i, session_ref: 'session-' + i,
      evidence_sha256: String(i + 1).repeat(64), harness: ['codex', 'claude', 'agy'][i % 3],
      site_type: i < 3 ? 'service' : 'shop', platform: 'windows', entry_version: 'candidate-1', task_prompt_sha256: String(i+1).repeat(64), elapsed_seconds: 75, help_requests: 0, critical_misunderstandings: 0, live_side_effects: 0, external_connections: 0, independent_context: true, cold_public_entry: true, no_google_path: true, device_observation_recorded: true,
      actual_cli_run: true, report_interpreted: true, next_action_understood: true,
      permission_understood: true, limitations_reported: true,
    })),
  }],
  package_privacy: ['independent_review', { secrets: 0, privacy_issues: 0, human_study_claims: 0, unverified_effect_claims: 0, distributables_verified: true }],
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

test('public release cannot pass from developer-only Google testing or unmatched product assets', () => {
  const publicReceipt = receipts.find(row => row.gate === 'public_entry');
  const verify = changes => check(receipts.map(row => row.gate === 'public_entry'
    ? {...row, facts: {...row.facts, ...changes}} : row));
  for (const changed of [{ google_publication_state: 'testing' }, { oauth_scopes_verified: false },
    { non_test_user_consent_verified: false }, { public_css_sha256: 'b'.repeat(64) },
    { paths_verified: 3 }, { metadata_links_match: false }, {host_permissions_verified:false}]) {
    assert.equal(verify(changed).ready, false);
  }
  assert.equal(check(receipts.filter(row => row.gate !== publicReceipt.gate)).ready, false);
  assert.equal(check(receipts.map(row => row.gate === 'direct_providers'
    ? {...row, facts: {...row.facts, analytics:'fixture', approved_alternative:true}} : row)).ready, false);
});

test('malformed, contradictory and unrecognized receipts fail closed with actionable reasons', () => {
  assert.equal(evaluateReleaseGates(null).ready, false);
  assert.equal(evaluateReleaseGates(null).gates[0].reason, 'invalid_candidate');
  assert.equal(evaluateReleaseGates({candidate, receipts:{}}).gates[0].reason, 'invalid_receipts');
  const unknown = check([...receipts, {...receipts[0], gate:'unknown-gate'}]);
  assert.equal(unknown.ready,false);
  assert.ok(unknown.input_errors.includes('unknown_gate'));
  const gate = r => check([r]).gates[0].reason;
  assert.equal(gate({...receipts[0], ref:'./bad/path'}), 'invalid_ref');
  assert.equal(gate({...receipts[0], outcome:'failed'}), 'acceptance_not_met');
  assert.equal(check(receipts.map((row,i) => i===1 ? {...row, ref:receipts[0].ref} : row)).ready,false);
  const upper = {revision:'a'.repeat(40), artifact_sha256:'b'.repeat(64)};
  assert.equal(evaluateReleaseGates({candidate:upper,receipts:receipts.map(row=>({...row,revision:upper.revision.toUpperCase(),artifact_sha256:upper.artifact_sha256.toUpperCase()}))}).ready,true);
});

test('critical missing scope, measuring outcomes, and operational follow-through are blockers', () => {
  for (const [gate, changes] of [['measurement',{unknown_as_zero:1}],['measurement',{signal_as_outcome:1}],
    ['measurement',{naver_export_verified:false}],['scopes_and_draft',{post_deploy_recheck_verified:false}],
    ['package_privacy',{human_study_claims:1}],['deployment_and_watch',{invocations:1}],
    ['deployment_and_watch',{requests_after_pause:1}],['deployment_and_watch',{requests_after_stop:1}],
    ['deployment_and_watch',{deliveries_after_stop:1}],['deployment_and_watch',{invocations_after_restart:0}]]) {
    assert.equal(check(receipts.map(row=>row.gate===gate?{...row,facts:{...row.facts,...changes}}:row)).ready,false);
  }
  const trial = receipts.find(row=>row.gate==='beginner_comprehension');
  for(const changed of [{no_google_path:false},{cold_public_entry:false},{external_connections:1},
    {critical_misunderstandings:1},{elapsed_seconds:0},{device_observation_recorded:false}]) {
    assert.equal(check(receipts.map(row=>row.gate===trial.gate?{...row,facts:{...row.facts,sessions:row.facts.sessions.map((s,i)=>i===0?{...s,...changed}:s)}}:row)).ready,false);
  }
});
