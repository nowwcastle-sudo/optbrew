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
  deployment_and_watch: ['automated', { duplicate_alerts: 0, false_alerts: 0, pending_not_complete: true, pause_verified: true }],
  beginner_comprehension: ['human_consent', { service: 3, shop: 3, critical_misunderstandings: 0, consented: true }],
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
