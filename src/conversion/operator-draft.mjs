import { open } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import { assessDraftReadiness, publishVerifiedDraft } from './draft-readiness.mjs';
import { createGitHubDraftAdapter, draftProposalSeal, normalizeDraftProposal } from './github-draft.mjs';

export async function readDraftProposal(path) {
  const handle = await open(path,'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 131072) throw new Error('Draft proposal must be a bounded JSON file');
    const buffer = Buffer.alloc(131073);
    const { bytesRead } = await handle.read(buffer,0,buffer.length,0);
    if (bytesRead > 131072 || bytesRead !== stat.size) throw new Error('Draft proposal changed during read');
    let proposal;
    try { proposal = JSON.parse(buffer.subarray(0,bytesRead).toString('utf8').replace(/^\uFEFF/, '')); }
    catch { throw new Error('Draft proposal is not valid JSON'); }
    return normalizeDraftProposal(proposal);
  } finally { await handle.close(); }
}

const koStates = {
  ready_for_draft: '초안 작성 가능', draft_exists: '일치하는 초안 확인', draft_conflict: '기존 PR과 충돌',
  reapproval_required: '승인 범위가 바뀌어 재승인 필요', evidence_only: '쓰기 가능한 저장소 연결 없음',
  validation_required: '필수 검사 미검증', lookup_unavailable: 'GitHub 조회 미확인',
  publication_unverified: '작성 결과 미확인. 다시 시도하기 전에 GitHub에서 확인하세요.',
};

export function draftReviewText(p, snapshot, state, lang) {
  const t = (ko,en) => lang === 'ko' ? ko : en;
  const changed = snapshot?.work?.changed_paths;
  const passed = snapshot?.work?.validation?.passed;
  return [
    t('Optbrew | 수정안 검토','Optbrew | Change review'), '',
    t('대상 저장소','Repository') + ': ' + p.repository + ' (#' + p.repository_id + ')',
    t('공개 범위','Visibility') + ': ' + ((lang === 'ko' ?
      {public:'공개',private:'비공개',internal:'조직 내부'}[snapshot?.repository?.visibility] :
      snapshot?.repository?.visibility) ?? t('미확인','Unverified')),
    t('초안 제목','Draft title') + ': Optbrew review draft: ' + p.plan_id,
    t('기준 브랜치·커밋','Base branch / commit') + ': ' + p.base_ref + ' / ' + p.base_sha,
    t('변경 브랜치·커밋','Change branch / commit') + ': ' + p.work_ref + ' / ' + p.head_sha,
    t('관련 검사','Findings') + ': ' + p.finding_ids.join(', '), '', t('허용 파일','Allowed files') + ':',
    ...p.paths.map(path => '  - ' + path), '', t('실제 변경 파일','Changed files') + ':',
    ...(changed?.length ? changed.map(path => '  - ' + path) : ['  ' + t('없음 또는 미확인','None or unverified')]),
    '', t('필수 검사','Required checks') + ':',
    ...p.checks.map(test => '  - ' + test.name + ' (App ' + test.app_id + '): ' + (passed?.includes(test.id) ? t('통과','passed') : t('미확인','unverified'))),
    '', t('진행 상태','Status') + ': ' + (t(koStates[state],null) ?? state),
    t('초안 PR만 작성합니다. 파일 수정·푸시·병합·배포는 하지 않습니다.', 'Draft PR only. No file editing, push, merge or deployment.'),
    t('작성 전후 브랜치와 초안을 확인합니다. GitHub API는 이를 한 번에 잠그지 않습니다.', 'Refs and the draft are checked before and after creation; GitHub does not lock them atomically.'),
  ].join('\n') + '\n';
}

export async function runOperatorDraft({
  proposal, openDraft = false, lang = 'ko', stdin = process.stdin, stderr = process.stderr,
  adapterFactory = createGitHubDraftAdapter,
  terminalFactory = createInterface,
}) {
  const p = normalizeDraftProposal(proposal);
  const t = (ko,en) => lang === 'ko' ? ko : en;
  if (openDraft && (!stdin.isTTY || !stderr.isTTY)) {
    stderr.write(t('초안 작성에는 대화형 터미널이 필요합니다. 아무것도 작성하지 않았습니다.', 'Draft creation requires an interactive terminal. Nothing was written.') + '\n');
    return { state: 'terminal_required' };
  }
  const adapter = adapterFactory(p);
  let snapshot;
  let status;
  try {
    snapshot = await adapter.inspect();
    status = assessDraftReadiness(snapshot);
    if (['ready_for_draft','draft_exists','draft_conflict'].includes(status.state) && snapshot?.lookup_verified !== true) status = { state: 'lookup_unavailable' };
  } catch { status = { state: 'lookup_unavailable' }; }
  stderr.write(draftReviewText(p,snapshot,status.state,lang));
  if (!openDraft || status.state !== 'ready_for_draft') return status;
  const terminal = terminalFactory({ input: stdin, output: stderr });
  try {
    const choice = (await terminal.question(t('1 초안 승인   2 수정 의견   3 보류\n선택: ','1 Approve draft   2 Request changes   3 Defer\nChoice: '))).trim();
    if (choice === '2') {
      const opinion = (await terminal.question(t('수정 의견을 입력하세요. GitHub에는 보내지 않습니다: ','Revisions, not sent to GitHub: '))).replace(/[\x00-\x1f\x7f]/g,' ').trim().slice(0,500);
      return { state: 'operator_feedback', opinion };
    }
    if (choice === '3') return { state: 'operator_deferred' };
    if (choice !== '1') return { state: 'operator_cancelled' };
    const seal = draftProposalSeal(p);
    const phrase = 'DRAFT ' + seal.slice(0,12).toUpperCase();
    if ((await terminal.question(t('다음 문구를 그대로 입력하세요: ','Type this exact phrase: ') + phrase + '\n> ')).trim() !== phrase) return { state: 'operator_cancelled' };
    const result = await publishVerifiedDraft(p.plan_id, adapter.bind(seal,snapshot.repository.visibility));
    stderr.write(t('진행 상태','Status') + ': ' + (t(koStates[result.state],null) ?? result.state) + '\n');
    return result.state === 'draft_exists'
      ? { ...result, url: 'https://github.com/' + p.repository + '/pull/' + result.number }
      : result;
  } finally { terminal.close(); }
}
