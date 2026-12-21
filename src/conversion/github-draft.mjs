import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { assessDraftReadiness } from './draft-readiness.mjs';

const execute = promisify(execFile);
const sha = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const code = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,89}$/.test(value);
const label = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9 _().:/-]{0,119}$/.test(value);
const list = (value, predicate) => Array.isArray(value) && value.length > 0 && value.length <= 100 &&
  value.every(predicate) && new Set(value).size === value.length;
const ref = value => typeof value === 'string' && value.length <= 80 && value.split('/').every(code);
const repoSlug = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/.test(value);
const knownVisibility = value => ['public', 'private', 'internal'].includes(value);
const repoId = value => typeof value === 'string' && /^[1-9][0-9]{0,19}$/.test(value);
const pathName = value => typeof value === 'string' && value.length <= 240 && value.split('/').every(segment =>
  /^[A-Za-z0-9][A-Za-z0-9_.-]{0,119}$/.test(segment) &&
  !segment.endsWith('.') && !/^(?:node_modules|vendor|secrets?|credentials?|private|infra|infrastructure|deploy|deployment)(?:\.|$)/i.test(segment));

/** This is unauthenticated proposal data, never an approval receipt. */
export function normalizeDraftProposal(input) {
  if (!input || input.version !== 1 || typeof input !== 'object' ||
      Object.keys(input).some(key => !['version','plan_id','repository','repository_id','base_ref','base_sha','work_ref','head_sha','paths','finding_ids','checks'].includes(key)) ||
      !code(input.plan_id) || !repoSlug(input.repository) || !repoId(input.repository_id) ||
      !ref(input.base_ref) || !ref(input.work_ref) || !input.work_ref.startsWith('optbrew-approved/') ||
      input.base_ref.toLowerCase() === input.work_ref.toLowerCase() ||
      !sha(input.base_sha) || !sha(input.head_sha) || input.base_sha === input.head_sha ||
      !list(input.paths, pathName) || new Set(input.paths.map(x => x.toLowerCase())).size !== input.paths.length ||
      !list(input.finding_ids, code) || !Array.isArray(input.checks) || !input.checks.length || input.checks.length > 32 ||
      input.checks.some(item => !item || Object.keys(item).some(key => !['id','name','app_id'].includes(key)) ||
        !code(item.id) || !label(item.name) || !Number.isSafeInteger(item.app_id) || item.app_id < 1) ||
      !list(input.checks.map(item => item.id), code) ||
      new Set(input.checks.map(item => item.app_id + ':' + item.name)).size !== input.checks.length) {
    throw new TypeError('Invalid draft proposal');
  }
  const checks = input.checks.map(({ id, name, app_id }) => Object.freeze({ id, name, app_id }));
  return Object.freeze({
    version: 1, plan_id: input.plan_id, repository: input.repository.toLowerCase(),
    repository_id: input.repository_id, base_ref: input.base_ref, base_sha: input.base_sha,
    work_ref: input.work_ref, head_sha: input.head_sha,
    paths: Object.freeze([...input.paths].sort()), finding_ids: Object.freeze([...input.finding_ids].sort()),
    checks: Object.freeze(checks.sort((a,b) => a.id.localeCompare(b.id,'en'))),
  });
}

export function draftProposalSeal(proposal) {
  return createHash('sha256').update(JSON.stringify(normalizeDraftProposal(proposal))).digest('hex');
}

const encode = value => encodeURIComponent(value);
const refSegment = value => value.split('/').map(encode).join('/');

async function github(command) {
  const { method, endpoint, fields } = command;
  const args = ['api','--hostname','github.com','--method',method,'--header','Accept: application/vnd.github+json',endpoint];
  for (const [key, value] of Object.entries(fields ?? {})) {
    args.push(typeof value === 'boolean' ? '--field' : '--raw-field', key + '=' + value);
  }
  try {
    const { stdout } = await execute('gh', args, {
      windowsHide: true, timeout: 15_000, maxBuffer: 3 * 1024 * 1024,
      env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' },
    });
    return JSON.parse(stdout);
  } catch { throw new Error('GitHub draft request could not be verified'); }
}

/** Compatible with publishVerifiedDraft; creating a GitHub draft is NOT atomic against ref movement. */
export function createGitHubDraftAdapter(input, { transport = github } = {}) {
  const p = normalizeDraftProposal(input);
  const marker = '<!-- optbrew-plan:' + p.plan_id + ':' + draftProposalSeal(p) + ' -->';
  const root = 'repos/' + p.repository;
  const call = (method, endpoint, fields) => transport({ method, endpoint: root + endpoint, fields });
  const [owner] = p.repository.split('/');
  const approved = Object.freeze({
    plan_id: p.plan_id, repository_id: p.repository_id, base_ref: p.base_ref, base_sha: p.base_sha,
    work_ref: p.work_ref, paths: p.paths, finding_ids: p.finding_ids,
    checks: Object.freeze(p.checks.map(item => item.id)),
  });
  const compare = '/compare/' + p.base_sha + '...' + p.head_sha + '?page=1&per_page=1';
  const pullList = '/pulls?state=all&head=' + encode(owner + ':' + p.work_ref) + '&per_page=2';
  const refSha = async branch => (await call('GET', '/git/ref/heads/' + refSegment(branch)))?.object?.sha;

  function matchExisting(pull) {
    const number = pull?.number;
    if (!Number.isSafeInteger(number) || number < 1 || pull.state !== 'open' || pull.draft !== true ||
        String(pull.base?.repo?.id) !== p.repository_id || String(pull.head?.repo?.id) !== p.repository_id ||
        pull.base?.ref !== p.base_ref || pull.base?.sha !== p.base_sha ||
        pull.head?.ref !== p.work_ref || pull.head?.sha !== p.head_sha ||
        !(typeof pull.body === 'string' && pull.body.split(/\r?\n/).includes(marker))) return { is_draft: false };
    return { number, is_draft: true, repository_id: p.repository_id, plan_id: p.plan_id, base_ref: p.base_ref,
      work_ref: p.work_ref, head_sha: p.head_sha };
  }

  async function inspect(approval, expectedVisibility) {
    const meta = await call('GET','');
    const repository = { id: String(meta?.id), connected: meta?.full_name?.toLowerCase() === p.repository,
      can_write_draft: meta?.permissions?.push === true && meta.archived === false && meta.disabled === false,
      base_ref: p.base_ref, visibility: knownVisibility(meta?.visibility) ? meta.visibility : null };
    if (!repository.connected || !repository.can_write_draft || repository.id !== p.repository_id) return { repository, approval };
    if (!repository.visibility || (expectedVisibility && repository.visibility !== expectedVisibility)) {
      return { repository, approval, work: { ref: null } };
    }
    const [base, head] = await Promise.all([refSha(p.base_ref), refSha(p.work_ref)]);
    repository.base_sha = base;
    // Ref moves are determinate scope changes, not missing approvals.
    if (base !== p.base_sha || head !== p.head_sha) return { repository, approval, work: { ref: null } };
    const [patch, checks, pulls] = await Promise.all([
      call('GET', compare),
      call('GET','/commits/' + p.head_sha + '/check-runs?filter=latest&per_page=100'),
      call('GET', pullList),
    ]);
    const files = patch?.files;
    // GitHub only exposes up to 300 compare files. Our 100-file ceiling cannot accept a truncated inventory.
    const paths = Array.isArray(files) && files.length <= 100 && patch.status === 'ahead' &&
      patch.base_commit?.sha === base && patch.merge_base_commit?.sha === base &&
      files.every(item => item && ['added','modified','removed'].includes(item.status) && !item.previous_filename && pathName(item.filename))
      ? files.map(item => item.filename) : null;
    const runs = checks?.check_runs;
    const passed = Array.isArray(runs) && checks.total_count === runs.length
      ? p.checks.filter(wanted => {
        const matching = runs.filter(run => run?.name === wanted.name && run.app?.id === wanted.app_id);
        return matching.length === 1 && matching[0].head_sha === head && matching[0].status === 'completed' && matching[0].conclusion === 'success';
      }).map(item => item.id) : [];
    const work = { repository_id: p.repository_id, base_sha: base, head_sha: head, ref: p.work_ref,
      changed_paths: paths, validation: { head_sha: head, passed } };
    const existing = !Array.isArray(pulls) ? null : pulls.length === 1 ? matchExisting(pulls[0]) :
      pulls.length > 1 ? { is_draft: false } : null;
    // Re-read both refs after the independent observations.
    if (await refSha(p.base_ref) !== base || await refSha(p.work_ref) !== head) return { repository, approval, work: { ref: null } };
    return { repository, approval, work, existing, lookup_verified: Array.isArray(pulls) };
  }

  const equalPaths = (a,b) => Array.isArray(a) && Array.isArray(b) && JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
  // This exact plan must have been selected in the interactive operator flow; no persisted receipt is loaded.
  function bind(operatorSeal, expectedVisibility) {
    if (operatorSeal !== draftProposalSeal(p) || !knownVisibility(expectedVisibility)) throw new Error('Operator approval no longer matches the proposed scope');
    let mismatchedWriteReceipt = false;
    return {
      readTrustedSnapshot: planId => planId === p.plan_id && !mismatchedWriteReceipt ? inspect(approved, expectedVisibility) : null,
      async createDraftAtExpectedHead(request) {
        if (request?.draft !== true || request.plan_id !== p.plan_id || request.repository_id !== p.repository_id ||
            request.base_ref !== p.base_ref || request.base_sha !== p.base_sha ||
            request.work_ref !== p.work_ref || request.head_sha !== p.head_sha || !equalPaths(request.approved_paths, p.paths)) {
          throw new Error('Draft write refused: scope mismatch');
        }
        const last = await inspect(approved, expectedVisibility);
        if (last.lookup_verified !== true || assessDraftReadiness(last).state !== 'ready_for_draft' ||
            !equalPaths(last.work.changed_paths, request.changed_paths)) throw new Error('Draft write refused: scope or state changed');
        // GitHub POST accepts ref names, not an If-Match commit precondition. Never call merge or cleanup.
        const pull = await call('POST','/pulls',{
          base: p.base_ref, head: p.work_ref, draft: true,
          title: 'Optbrew review draft: ' + p.plan_id,
          body: marker + '\n\nReview only. Generated after explicit operator approval. No deployment or merge requested.',
        });
        if (matchExisting(pull).is_draft !== true) {
          mismatchedWriteReceipt = true;
          throw new Error('Created draft needs manual inspection');
        }
      },
    };
  }
  return { inspect: () => inspect(approved), bind };
}
