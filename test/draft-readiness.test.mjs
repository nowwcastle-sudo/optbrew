import test from 'node:test';
import assert from 'node:assert/strict';
import { assessDraftReadiness } from '../src/conversion/draft-readiness.mjs';

const base = '1'.repeat(40);
const head = '2'.repeat(40);
const approval = {
  plan_id: 'approved-plan-001', repository_id: '42', base_ref: 'main', base_sha: base,
  work_ref: 'optbrew-approved/001', paths: ['src/contact.mjs', 'test/contact.test.mjs'],
  finding_ids: ['conversion-journey-verified'], checks: ['fixture-service-keyboard', 'fixture-service-intent'],
};
const repository = { id: '42', connected: true, can_write_draft: true, base_ref: 'main', base_sha: base };
const work = { repository_id: '42', base_sha: base, head_sha: head, ref: approval.work_ref,
  changed_paths: approval.paths.slice(),
  validation: { head_sha: head, passed: approval.checks.slice() } };
const assess = overrides => assessDraftReadiness({ repository, approval, work, ...overrides });

test('without a connected writable repository, produce evidence only, not an alternate patch', () => {
  assert.deepEqual(assess({ repository: { ...repository, connected: false } }), { state: 'evidence_only' });
  assert.deepEqual(assess({ repository: { ...repository, can_write_draft: false } }), { state: 'evidence_only' });
});

test('a connected repository still needs recorded operator approval and exact scope', () => {
  assert.equal(assess({ approval: null }).state, 'approval_required');
  assert.equal(assess({ repository: { ...repository, id: '43' } }).state, 'reapproval_required');
  assert.equal(assess({ repository: { ...repository, base_sha: '3'.repeat(40) } }).state, 'reapproval_required');
  assert.equal(assess({ work: { ...work, ref: 'main' } }).state, 'reapproval_required');
  assert.equal(assess({ work: { ...work, changed_paths: [...work.changed_paths, 'README.md'] } }).state, 'reapproval_required');
  assert.equal(assess({ approval: { ...approval, paths: ['src/../.github/workflows/test.yml'] } }).state, 'approval_required');
});

test('validation must belong to the exact proposed commit and meet approved checks', () => {
  assert.equal(assess({ work: { ...work, validation: { ...work.validation, head_sha: base } } }).state, 'validation_required');
  assert.equal(assess({ work: { ...work, validation: { ...work.validation, passed: [] } } }).state, 'validation_required');
  assert.equal(assess({ work: { ...work, changed_paths: [] } }).state, 'no_changes');
  assert.deepEqual(assess(), { state: 'ready_for_draft', plan_id: approval.plan_id, head_sha: head });
});

test('a matching existing draft is reused and an unrelated or non-draft PR is never overwritten', () => {
  const existing = { number: 7, is_draft: true, plan_id: approval.plan_id, head_sha: head,
    repository_id: '42', base_ref: 'main', work_ref: approval.work_ref };
  assert.deepEqual(assess({ existing }), { state: 'draft_exists', number: 7 });
  assert.equal(assess({ existing: { ...existing, plan_id: 'someone-elses-plan' } }).state, 'draft_conflict');
  assert.equal(assess({ existing: { ...existing, is_draft: false } }).state, 'draft_conflict');
});

test('publish step rechecks exact base and draft lookup, then verifies the one draft it requested', async () => {
  const { publishVerifiedDraft } = await import('../src/conversion/draft-readiness.mjs');
  const snapshots = [
    { repository, approval, work, lookup_verified: true },
    { repository, approval, work, lookup_verified: true },
    { repository, approval, work, lookup_verified: true, existing: {
      number: 8, is_draft: true, repository_id: '42', plan_id: approval.plan_id,
      base_ref: 'main', work_ref: approval.work_ref, head_sha: head,
    }},
  ];
  const attempts = [];
  const receipt = await publishVerifiedDraft(approval.plan_id, {
    readTrustedSnapshot: async () => snapshots.shift(),
    createDraftAtExpectedHead: async request => attempts.push(request),
  });
  assert.deepEqual(receipt, { state: 'draft_exists', number: 8 });
  assert.deepEqual(attempts.map(request => [request.repository_id, request.base_sha, request.head_sha, request.draft]),
    [['42', base, head, true]]);
});

test('changed base or unavailable lookup stops before calling the write adapter', async () => {
  const { publishVerifiedDraft } = await import('../src/conversion/draft-readiness.mjs');
  let reads = 0;
  const createDraftAtExpectedHead = async () => assert.fail('must not call the write adapter');
  const changed = await publishVerifiedDraft(approval.plan_id, {
    readTrustedSnapshot: async () => ({ repository: ++reads === 1 ? repository : { ...repository, base_sha: '3'.repeat(40) },
      approval, work, lookup_verified: true }),
    createDraftAtExpectedHead,
  });
  assert.equal(changed.state, 'reapproval_required');
  const incomplete = await publishVerifiedDraft(approval.plan_id, {
    readTrustedSnapshot: async () => ({ repository, approval, work }),
    createDraftAtExpectedHead,
  });
  assert.equal(incomplete.state, 'lookup_unavailable');
});

test('an uncertain publication is never retried and is not reported as success', async () => {
  const { publishVerifiedDraft } = await import('../src/conversion/draft-readiness.mjs');
  let attempts = 0;
  const result = await publishVerifiedDraft(approval.plan_id, {
    readTrustedSnapshot: async () => ({ repository, approval, work, lookup_verified: true }),
    createDraftAtExpectedHead: async () => { attempts++; throw new Error('connection lost'); },
  });
  assert.equal(attempts, 1);
  assert.deepEqual(result, { state: 'publication_unverified' });
});
