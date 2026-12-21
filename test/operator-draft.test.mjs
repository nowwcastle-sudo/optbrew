import assert from 'node:assert/strict';
import test from 'node:test';
import { createGitHubDraftAdapter, draftProposalSeal, normalizeDraftProposal } from '../src/conversion/github-draft.mjs';
import { runOperatorDraft } from '../src/conversion/operator-draft.mjs';

const base = '1'.repeat(40);
const head = '2'.repeat(40);
const proposal = {
  version: 1, plan_id: 'audit-2026', repository: 'synthetic/site', repository_id: '42',
  base_ref: 'main', base_sha: base, work_ref: 'optbrew-approved/audit-2026', head_sha: head,
  paths: ['src/page.mjs'], finding_ids: ['conversion-journey-verified'],
  checks: [{ id: 'test', name: 'test (windows-latest)', app_id: 777 }],
};
const phrase = () => 'DRAFT ' + draftProposalSeal(proposal).slice(0,12).toUpperCase();

function fixture({ mutateBefore = false, mutateAfter = false, wrongCheck = false, successTwice = false,
  path = 'src/page.mjs', unverifiedLookup = false, dropResponse = false, wrongRepo = false, mismatchedReceipt = false, visibilityDrift = false } = {}) {
  const calls = [], writes = [], output = [];
  let pull, refs = 0, lastHead = head, repoReads = 0;
  async function transport(request) {
    const url = request.endpoint.replace(/^repos\/synthetic\/site/,'');
    assert.notEqual(request.endpoint, url, 'adapter must use selected repository');
    calls.push([request.method,url]);
    if (request.method === 'POST') {
      assert.equal(url,'/pulls');
      writes.push(request.fields);
      assert.equal(request.fields.draft,true);
      assert.equal(request.fields.base,proposal.base_ref);
      assert.equal(request.fields.head,proposal.work_ref);
      pull = { number: 17, state: 'open', draft: true, body: request.fields.body,
        base: { ref: proposal.base_ref, sha: base, repo: { id: 42 } },
        head: { ref: proposal.work_ref, sha: head, repo: { id: 42 } },
      };
      if (mutateAfter) lastHead = '9'.repeat(40);
      if (dropResponse) throw new Error('uncertain write response');
      return mismatchedReceipt ? {...pull, head:{...pull.head,sha:'e'.repeat(40)}} : pull;
    }
    assert.equal(request.method,'GET');
    if (!url) return { id: wrongRepo ? 43 : 42, full_name: proposal.repository, archived: false, disabled: false, permissions: { push: true },
      visibility: visibilityDrift && ++repoReads > 1 ? 'public' : 'private' };
    if (url === '/git/ref/heads/main') return { object: { sha: base } };
    if (url === '/git/ref/heads/' + proposal.work_ref) return { object: { sha: mutateBefore && ++refs >= 5 ? '9'.repeat(40) : lastHead } };
    if (url.startsWith('/compare/')) return { status:'ahead', base_commit:{sha:base}, merge_base_commit:{sha:base},
      files:[{filename:path,status:'modified'}] };
    if (url.includes('/check-runs?')) {
      const check = { name:proposal.checks[0].name, app:{id:wrongCheck ? 99 : 777}, head_sha:head,
        status:'completed',conclusion:'success' };
      return { total_count: successTwice ? 2 : 1, check_runs: successTwice ? [check,check] : [check] };
    }
    if (url.startsWith('/pulls?')) return unverifiedLookup ? {} : pull ? [pull] : [];
    throw new Error('unexpected endpoint ' + url);
  }
  const adapterFactory = input => createGitHubDraftAdapter(input,{ transport });
  const invoke = (answers = [], openDraft = true, tty = true) => runOperatorDraft({
    proposal, openDraft, adapterFactory, stdin:{isTTY:tty}, stderr:{isTTY:tty,write(text){output.push(text);}},
    terminalFactory:()=>({async question() { return answers.shift() ?? ''; }, close(){} }),
  });
  return { transport, invoke, writes, calls, output };
}

test('review mode gives exact evidence and cannot post; a non-terminal refuses before connecting',async()=>{
  const f = fixture();
  assert.equal((await f.invoke([],false)).state,'ready_for_draft');
  assert.match(f.output.join(''), /synthetic\/site/);
  assert.match(f.output.join(''), /src\/page\.mjs/);
  assert.match(f.output.join(''), /비공개/);
  assert.equal(f.writes.length,0);
  const before = f.calls.length;
  assert.equal((await f.invoke([],true,false)).state,'terminal_required');
  assert.equal(f.calls.length,before);
});

test('operator revision, defer and wrong approval phrase cannot post',async()=>{
  const f = fixture();
  assert.deepEqual(await f.invoke(['2','Do not change this']),{state:'operator_feedback',opinion:'Do not change this'});
  assert.equal((await f.invoke(['3'])).state,'operator_deferred');
  assert.equal((await f.invoke(['1','yes'])).state,'operator_cancelled');
  assert.equal(f.writes.length,0);
});

test('exact operator approval requests only one draft and then reuses matching PR',async()=>{
  const f = fixture();
  assert.deepEqual(await f.invoke(['1',phrase()]),{state:'draft_exists',number:17,url:'https://github.com/synthetic/site/pull/17'});
  assert.equal((await f.invoke()).state,'draft_exists');
  assert.equal(f.writes.length,1);
});

test('wrong repository, path, CI app, duplicate check or unverified lookup never posts',async()=>{
  for (const option of [{wrongRepo:true},{path:'src/extra.mjs'},{wrongCheck:true},{successTwice:true},{unverifiedLookup:true},{mutateBefore:true},{visibilityDrift:true}]) {
    const f = fixture(option);
    assert.notEqual((await f.invoke(['1',phrase()])).state,'draft_exists');
    assert.equal(f.writes.length,0,JSON.stringify(option));
  }
  assert.throws(()=>normalizeDraftProposal({...proposal,paths:['.github/workflows/test.yml']}),/Invalid/);
  assert.throws(()=>normalizeDraftProposal({...proposal,repository:'https://elsewhere.test/user/repo'}),/Invalid/);
});

test('postflight drift is unverified and lost response is verified by read without another write',async()=>{
  const drift = fixture({ mutateAfter: true });
  assert.equal((await drift.invoke(['1',phrase()])).state,'publication_unverified');
  assert.equal(drift.writes.length,1);
  const uncertain = fixture({ dropResponse: true });
  assert.equal((await uncertain.invoke(['1',phrase()])).state,'draft_exists');
  assert.equal(uncertain.writes.length,1);
});


test('mismatched create response is not silently repaired by later ref observations',async()=>{
  const f = fixture({ mismatchedReceipt: true });
  assert.equal((await f.invoke(['1',phrase()])).state,'publication_unverified');
  assert.equal(f.writes.length,1);
});
