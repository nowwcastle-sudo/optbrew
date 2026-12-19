const validSha = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const identifier = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,89}$/.test(value);
const safeRef = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_/-]{0,79}$/.test(value) &&
  !value.includes('//') && !value.endsWith('/');
const protectedNames = /^(?:node_modules|vendor|secrets?|credentials?|private|infra|infrastructure|deploy|deployment)(?:\.|$)/i;
const safePath = value => typeof value === 'string' && value.length <= 240 && value.split('/').every(segment =>
  /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,119}$/.test(segment) && !segment.endsWith('.') && !protectedNames.test(segment));
const unique = (rows, validate, { allowEmpty = false, fold = false } = {}) => Array.isArray(rows) &&
  (allowEmpty || rows.length > 0) && rows.length <= 100 && rows.every(validate) &&
  new Set(fold ? rows.map(row => row.toLowerCase()) : rows).size === rows.length;

function approved(plan) {
  return plan && identifier(plan.plan_id) && identifier(plan.repository_id) && safeRef(plan.base_ref) &&
    validSha(plan.base_sha) && safeRef(plan.work_ref) && plan.work_ref.startsWith('optbrew-approved/') &&
    plan.work_ref.toLowerCase() !== plan.base_ref.toLowerCase() &&
    unique(plan.paths, safePath, { fold: true }) &&
    unique(plan.finding_ids, identifier) && unique(plan.checks, identifier);
}

/**
 * Pure readiness check; never pushes, mutates or interprets a form as approval.
 * Repository identity, approval receipt, changed paths, exact-head validation and draft lookup
 * must be supplied by their trusted adapters, not by web content or a user-supplied audit report.
 */
export function assessDraftReadiness({ repository, approval, work, existing } = {}) {
  if (repository?.connected !== true || repository.can_write_draft !== true) return { state: 'evidence_only' };
  if (!approved(approval)) return { state: 'approval_required' };
  if (repository.id !== approval.repository_id || repository.base_ref !== approval.base_ref ||
      repository.base_sha !== approval.base_sha) return { state: 'reapproval_required' };
  if (!work) return { state: 'work_required' };
  if (work.repository_id !== approval.repository_id || work.base_sha !== approval.base_sha ||
      work.ref !== approval.work_ref || !validSha(work.head_sha) ||
      !unique(work.changed_paths, safePath, { allowEmpty: true, fold: true }) ||
      work.changed_paths.some(path => !approval.paths.includes(path))) return { state: 'reapproval_required' };
  if (!work.changed_paths.length || work.head_sha === approval.base_sha) return { state: 'no_changes' };
  if (work.validation?.head_sha !== work.head_sha || !unique(work.validation.passed, identifier) ||
      approval.checks.some(check => !work.validation.passed.includes(check))) return { state: 'validation_required' };

  if (existing != null) {
    if (Number.isInteger(existing.number) && existing.number > 0 && existing.is_draft === true &&
        existing.repository_id === approval.repository_id && existing.plan_id === approval.plan_id &&
        existing.base_ref === approval.base_ref && existing.work_ref === approval.work_ref &&
        existing.head_sha === work.head_sha) return { state: 'draft_exists', number: existing.number };
    return { state: 'draft_conflict' };
  }
  return { state: 'ready_for_draft', plan_id: approval.plan_id, head_sha: work.head_sha };
}

const seal = snapshot => {
  const { approval, work } = snapshot;
  return JSON.stringify([approval.plan_id, approval.repository_id, approval.base_ref, approval.base_sha,
    approval.work_ref, [...approval.paths].sort(), [...approval.finding_ids].sort(), [...approval.checks].sort(),
    work.head_sha, [...work.changed_paths].sort()]);
};

/**
 * Invoked only after an explicit operator decision via a trusted integration.
 * The adapter must condition the write on the immutable requested base/head, check
 * for an existing draft under the same identities, and never merge or deploy.
 * A lost response is verified by rereading; it is not a reason to attempt a second write.
 */
export async function publishVerifiedDraft(planId, adapter) {
  if (!identifier(planId) || typeof adapter?.readTrustedSnapshot !== 'function' ||
      typeof adapter.createDraftAtExpectedHead !== 'function') return { state: 'adapter_unavailable' };

  async function read() {
    try { return await adapter.readTrustedSnapshot(planId) ?? null; }
    catch { return null; }
  }
  function assess(snapshot) {
    if (!snapshot) return { state: 'lookup_unavailable' };
    if (snapshot.approval && snapshot.approval.plan_id !== planId) return { state: 'reapproval_required' };
    const status = assessDraftReadiness(snapshot);
    if (['ready_for_draft', 'draft_exists', 'draft_conflict'].includes(status.state) &&
        snapshot.lookup_verified !== true) return { state: 'lookup_unavailable' };
    return status;
  }

  const first = await read();
  const before = assess(first);
  if (before.state !== 'ready_for_draft') return before;
  const expected = seal(first);
  const second = await read();
  const rechecked = assess(second);
  if (rechecked.state !== 'ready_for_draft') return rechecked;
  if (expected !== seal(second)) return { state: 'reapproval_required' };
  const { approval, work } = second;
  const write = Object.freeze({
    plan_id: planId, repository_id: approval.repository_id, base_ref: approval.base_ref,
    base_sha: approval.base_sha, work_ref: approval.work_ref, head_sha: work.head_sha,
    approved_paths: Object.freeze(approval.paths.slice()), changed_paths: Object.freeze(work.changed_paths.slice()),
    draft: true,
  });
  try { await adapter.createDraftAtExpectedHead(write); } catch { /* the remote may still have accepted it */ }
  const after = await read();
  const verified = assess(after);
  return verified.state === 'draft_exists' && seal(after) === expected ? verified : { state: 'publication_unverified' };
}
