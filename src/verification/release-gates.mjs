const boolean = (value, ...keys) => keys.every(key => value?.[key] === true);
const zero = (value, ...keys) => keys.every(key => value?.[key] === 0);
const atLeast = (value, key, n) => Number.isInteger(value?.[key]) && value[key] >= n;
const safeRef = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(value);
const revision = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const simulatedBeginner = f => {
  const sessions = f?.sessions;
  if (!Array.isArray(sessions) || sessions.length < 6 ||
      !boolean(f, 'simulation_only', 'evidence_reviewed') ||
      !zero(f, 'critical_misunderstandings', 'live_side_effects')) return false;
  const unique = key => new Set(sessions.map(row => row?.[key])).size === sessions.length;
  if (!unique('persona_ref') || !unique('session_ref') || !unique('evidence_sha256')) return false;
  if (new Set(sessions.map(row => row?.harness)).size < 3) return false;
  return sessions.every(row => safeRef(row?.persona_ref) && safeRef(row?.session_ref) &&
    safeRef(row?.harness) && digest(row?.evidence_sha256) &&
    ['service', 'shop'].includes(row?.site_type) &&
    boolean(row, 'independent_context', 'actual_cli_run', 'report_interpreted',
      'next_action_understood', 'permission_understood', 'limitations_reported')) &&
    sessions.filter(row => row.site_type === 'service').length >= 3 &&
    sessions.filter(row => row.site_type === 'shop').length >= 3;
};
const rules = new Map([
  ['compatibility', ['automated', f => f?.check_ids === 24 && boolean(f, 'linux', 'windows', 'cli_parity')]],
  ['diagnostics', ['automated', f => f?.check_ids_with_evidence === 24 && zero(f, 'unknown_as_pass')]],
  ['journeys', ['automated', f => atLeast(f, 'service_implementations', 2) && atLeast(f, 'shop_implementations', 2) &&
    boolean(f, 'hybrid') && zero(f, 'live_side_effects')]],
  ['scopes_and_draft', ['independent_review', f => zero(f, 'unauthorized_actions', 'duplicate_drafts') && boolean(f, 'adapter_verified')]],
  ['measurement', ['automated', f => zero(f, 'duplicate_counts', 'scope_mixups') && boolean(f, 'import_verified')]],
  ['direct_providers', ['live_readonly', f => boolean(f, 'search_console_verified', 'analytics_verified', 'read_only') &&
    (f?.analytics === 'ga4' || (safeRef(f?.analytics) && boolean(f, 'approved_alternative')))]],
  ['index_evidence', ['automated', f => zero(f, 'sitemap_index_conflations', 'missing_proofs')]],
  ['interface', ['independent_review', f => boolean(f, 'narrow', 'keyboard', 'zoom', 'print', 'approved_visual_crops') && zero(f, 'external_requests')]],
  ['monitor_transition_checks', ['automated', f => zero(f, 'duplicate_alerts', 'false_alerts') && boolean(f, 'pending_not_complete', 'pause_verified')]],
  // Required on top of the automated checks. These are attestations from a trusted verifier,
  // not claims scraped from an audit report or proof that this function exercised the runner.
  ['deployment_and_watch', ['operational_runner', f => digest(f?.runner_config_sha256) &&
    safeRef(f?.invocation_ref) && safeRef(f?.delivery_ref) && f.invocation_ref !== f.delivery_ref &&
    f.deliveries_received === 1 && zero(f, 'duplicates_after_restart') &&
    boolean(f, 'sandbox_delivery', 'restart_observed', 'pause_observed', 'runner_stopped')]],
  // The release owner explicitly chose independent persona sessions, not human research.
  ['beginner_comprehension', ['agent_simulation', simulatedBeginner]],
  ['package_privacy', ['independent_review', f => zero(f, 'secrets', 'privacy_issues') && boolean(f, 'distributables_verified')]],
]);

/** Trusted verification receipts only. This check never releases an artifact or deploys it. */
export function evaluateReleaseGates({ candidate, receipts = [] } = {}) {
  const validCandidate = revision(candidate?.revision) && digest(candidate?.artifact_sha256);
  const input = Array.isArray(receipts) ? receipts : [];
  const gates = [...rules].map(([gate, [kind, pass]]) => {
    const matches = input.filter(row => row?.gate === gate);
    if (!matches.length) return { gate, status: 'pending', reason: 'missing_receipt' };
    if (matches.length !== 1) return { gate, status: 'blocked', reason: 'duplicate_receipt' };
    const row = matches[0];
    if (!validCandidate || row.revision !== candidate.revision || row.artifact_sha256 !== candidate.artifact_sha256) {
      return { gate, status: 'blocked', reason: 'candidate_mismatch' };
    }
    if (row.kind !== kind || !safeRef(row.ref)) return { gate, status: 'blocked', reason: 'wrong_evidence_kind' };
    if (row.outcome !== 'pass' || !pass(row.facts)) return { gate, status: 'blocked', reason: 'acceptance_not_met' };
    return { gate, status: 'verified', ref: row.ref, evidence_kind: row.kind };
  });
  return { ready: validCandidate && gates.every(row => row.status === 'verified'), gates };
}
