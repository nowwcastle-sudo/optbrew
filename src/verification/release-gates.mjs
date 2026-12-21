const boolean = (value, ...keys) => keys.every(key => value?.[key] === true);
const zero = (value, ...keys) => keys.every(key => value?.[key] === 0);
const atLeast = (value, key, n) => Number.isInteger(value?.[key]) && value[key] >= n;
const safeRef = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(value);
const revision = value => typeof value === 'string' && /^[a-f0-9]{40}$/i.test(value);
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value);
const validCandidate = value => revision(value?.revision) && digest(value?.artifact_sha256);
const sameCandidate = (a, b) => validCandidate(a) && validCandidate(b) &&
  a.revision.toLowerCase() === b.revision.toLowerCase() &&
  a.artifact_sha256.toLowerCase() === b.artifact_sha256.toLowerCase();
const simulatedBeginner = f => {
  const sessions = f?.sessions;
  if (!Array.isArray(sessions) || sessions.length < 6 || !safeRef(f?.reviewer_ref) ||
      !boolean(f, 'simulation_only', 'evidence_reviewed') ||
      !zero(f, 'critical_misunderstandings', 'live_side_effects')) return false;
  const unique = key => new Set(sessions.map(row => String(row?.[key] ?? '').toLowerCase())).size === sessions.length;
  if (!['persona_ref', 'session_ref', 'evidence_sha256', 'task_prompt_sha256'].every(unique)) return false;
  if (new Set(sessions.map(row => row?.harness)).size < 3 ||
      !sessions.some(row => row?.platform === 'windows')) return false;
  return sessions.every(row => safeRef(row?.persona_ref) && safeRef(row?.session_ref) &&
    row.session_ref !== f.reviewer_ref && safeRef(row?.harness) && digest(row?.evidence_sha256) &&
    digest(row?.task_prompt_sha256) && safeRef(row?.entry_version) &&
    ['windows', 'linux', 'macos'].includes(row?.platform) && ['service', 'shop'].includes(row?.site_type) &&
    atLeast(row, 'elapsed_seconds', 1) && atLeast(row, 'help_requests', 0) &&
    zero(row, 'critical_misunderstandings', 'live_side_effects', 'external_connections') &&
    boolean(row, 'independent_context', 'cold_public_entry', 'no_google_path', 'actual_cli_run',
      'report_interpreted', 'next_action_understood', 'permission_understood', 'limitations_reported',
      'device_observation_recorded')) &&
    sessions.filter(row => row.site_type === 'service').length >= 3 &&
    sessions.filter(row => row.site_type === 'shop').length >= 3;
};
const publicEntry = f => f?.paths_verified === 4 &&
  digest(f?.candidate_css_sha256) && digest(f?.public_css_sha256) &&
  f.candidate_css_sha256.toLowerCase() === f.public_css_sha256.toLowerCase() &&
  f.google_publication_state === 'verified_production' &&
  boolean(f, 'canonical_urls_verified', 'metadata_links_match', 'oauth_brand_verified',
    'oauth_scopes_verified', 'non_test_user_consent_verified', 'host_permissions_verified',
    'manual_without_google_verified');
const rules = new Map([
  ['compatibility', ['automated', f => f?.check_ids === 24 && boolean(f, 'linux', 'windows', 'cli_parity')]],
  ['diagnostics', ['automated', f => f?.check_ids_with_evidence === 24 && zero(f, 'unknown_as_pass')]],
  ['journeys', ['automated', f => atLeast(f, 'service_implementations', 2) && atLeast(f, 'shop_implementations', 2) &&
    boolean(f, 'hybrid') && zero(f, 'live_side_effects')]],
  ['scopes_and_draft', ['independent_review', f => zero(f, 'unauthorized_actions', 'duplicate_drafts', 'out_of_scope_changes') &&
    boolean(f, 'adapter_verified', 'post_deploy_recheck_verified')]],
  ['measurement', ['automated', f => zero(f, 'duplicate_counts', 'scope_mixups', 'unknown_as_zero', 'signal_as_outcome') &&
    boolean(f, 'import_verified', 'naver_export_verified', 'manual_without_google_verified')]],
  ['direct_providers', ['live_readonly', f => f?.analytics === 'ga4' &&
    boolean(f, 'search_console_verified', 'analytics_verified', 'read_only')]],
  ['public_entry', ['live_public_entry', publicEntry]],
  ['index_evidence', ['automated', f => zero(f, 'sitemap_index_conflations', 'missing_proofs')]],
  ['interface', ['independent_review', f => boolean(f, 'narrow', 'keyboard', 'zoom', 'print', 'approved_visual_crops') && zero(f, 'external_requests')]],
  ['monitor_transition_checks', ['automated', f => zero(f, 'duplicate_alerts', 'false_alerts') && boolean(f, 'pending_not_complete', 'pause_verified')]],
  // Trusted attestations of actual local runner evidence; not facts inferred from an audit.
  ['deployment_and_watch', ['operational_runner', f => digest(f?.runner_config_sha256) &&
    safeRef(f?.invocation_ref) && safeRef(f?.delivery_ref) && f.invocation_ref !== f.delivery_ref &&
    atLeast(f, 'invocations', 5) && atLeast(f, 'invocations_after_restart', 1) &&
    f.deliveries_received === 1 && zero(f, 'duplicates_after_restart', 'deliveries_after_stop',
      'requests_after_pause', 'requests_after_stop') &&
    boolean(f, 'sandbox_delivery', 'restart_observed', 'pause_observed', 'runner_stopped')]],
  // The release owner explicitly chose independent persona sessions, not human research.
  ['beginner_comprehension', ['agent_simulation', simulatedBeginner]],
  ['package_privacy', ['independent_review', f => zero(f, 'secrets', 'privacy_issues', 'human_study_claims',
    'unverified_effect_claims') && boolean(f, 'distributables_verified')]],
]);

/** Trusted verification receipts only. This check never releases an artifact or deploys it. */
export function evaluateReleaseGates(options = {}) {
  const { candidate, receipts = [] } = options ?? {};
  const isCandidate = validCandidate(candidate);
  const validInput = Array.isArray(receipts);
  const input = validInput ? receipts : [];
  const input_errors = [];
  if (!isCandidate) input_errors.push('invalid_candidate');
  if (!validInput) input_errors.push('invalid_receipts');
  if (input.some(row => !rules.has(row?.gate))) input_errors.push('unknown_gate');
  const refs = new Map();
  for (const row of input) if (safeRef(row?.ref)) refs.set(row.ref, (refs.get(row.ref) ?? 0) + 1);
  const gates = [...rules].map(([gate, [kind, pass]]) => {
    const blocked = reason => ({ gate, status: 'blocked', reason, required_kind: kind });
    if (!isCandidate) return blocked('invalid_candidate');
    if (!validInput) return blocked('invalid_receipts');
    const matches = input.filter(row => row?.gate === gate);
    if (!matches.length) return { gate, status: 'pending', reason: 'missing_receipt', required_kind: kind };
    if (matches.length !== 1) return blocked('duplicate_receipt');
    const row = matches[0];
    if (!sameCandidate(row, candidate)) return blocked('candidate_mismatch');
    if (row.kind !== kind) return blocked('wrong_evidence_kind');
    if (!safeRef(row.ref)) return blocked('invalid_ref');
    if (refs.get(row.ref) !== 1) return blocked('duplicate_ref');
    if (row.outcome !== 'pass' || !pass(row.facts)) return blocked('acceptance_not_met');
    return { gate, status: 'verified', ref: row.ref, evidence_kind: row.kind };
  });
  return { ready: input_errors.length === 0 && gates.every(row => row.status === 'verified'), gates, input_errors };
}
