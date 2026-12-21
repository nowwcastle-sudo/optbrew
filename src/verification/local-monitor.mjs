import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readFile, rename, link, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { advanceMonitor } from './postdeploy.mjs';
import { reportObservations } from './report-observer.mjs';
import { runAuditPipeline } from '../pipeline.mjs';

const MAX = 8 * 1024 * 1024;
const digest = text => createHash('sha256').update(text).digest('hex');
const encode = value => JSON.stringify(value) + '\n';
const now = () => new Date().toISOString();
const read = async path => {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.size > MAX) throw new Error('Invalid monitor file');
  return JSON.parse(await readFile(path, 'utf8'));
};
async function plainDir(path) {
  const stat = await lstat(path);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Invalid monitor directory');
}
async function prepare(path, text) {
  const tmp = path + '.' + randomUUID() + '.tmp';
  const file = await open(tmp, 'wx');
  try { await file.writeFile(text, 'utf8'); await file.sync(); }
  finally { await file.close(); }
  return tmp;
}
async function replace(path, value) {
  const text = encode(value);
  if (Buffer.byteLength(text) > MAX) throw new Error('Monitor state capacity reached');
  const tmp = await prepare(path, text);
  await rename(tmp, path);
}
function validSite(value) {
  try { const url=new URL(value); return typeof value==='string' && ['http:','https:'].includes(url.protocol) &&
    !url.username && !url.password && !url.hash && url.href===value; } catch { return false; }
}
function validate(settings) {
  const allowed = ['opted_in','target','environment','runner_id','destination','checks','site_url'];
  return settings && Object.keys(settings).every(key => allowed.includes(key)) &&
    settings.destination === 'local-inbox' && (!Object.hasOwn(settings,'site_url') || validSite(settings.site_url)) && new Set(settings.checks ?? []).size === (settings.checks ?? []).length &&
    advanceMonitor({ settings }).health === 'unverified_input';
}
function view(row, health = row.health) {
  return { mode: row.mode, health, target: row.settings.target, runner_id: row.settings.runner_id,
    destination: row.settings.destination, last_observed_at: row.last_observed_at ?? null,
    last_delivery_at: row.last_delivery_at ?? null, pending: row.outbox.length, discarded: row.discarded,
    scheduling: 'external_invocation_only' };
}
// Local inbox is the only delivery endpoint. Commit the outbox before attempting it.
// An immutable file per message id is a receiver-side idempotency receipt.
async function deliver(dir, row) {
  if (row.mode !== 'active' || !row.outbox.length) return;
  const inbox = join(dir,'inbox');
  await plainDir(inbox);
  for (const event of row.outbox) {
    const text = encode(event);
    const dest = join(inbox,digest(event.id) + '.json');
    const tmp = await prepare(dest,text);
    try {
      try { await link(tmp,dest); }
      catch (error) {
        if (error.code !== 'EEXIST') throw error;
        const existing = await lstat(dest);
        if (!existing.isFile() || existing.size > MAX || await readFile(dest,'utf8') !== text) {
          throw new Error('Monitor inbox receipt conflict');
        }
      }
    } finally { await unlink(tmp); }
    row.last_delivery_at = now();
  }
  row.outbox = [];
  await replace(join(dir,'state.json'),row);
}

async function runBoundAudit({dir,baselineFile}) {
  await plainDir(dir);
  const lock=join(dir,'audit.lock');
  let guard;
  try {guard=await open(lock,'wx');}
  catch(error){if(error.code==='EEXIST')throw new Error('Monitor audit busy or interrupted');throw error;}
  try {
    const pre=await runLocalMonitor({action:'prepare_run',dir,baselineFile});
    if (pre.mode!=='active') return pre;
    const before=await read(baselineFile);
    // Check the same recorded content immediately before a network read.
    if (digest(encode(before))!==pre.baseline_digest) throw new Error('Unapproved monitor baseline');
    const pages=before.normalized_urls?.length;
    if (!Number.isInteger(pages)||pages<1||pages>100) throw new Error('Monitor requires bounded baseline pages');
    const baselineProfile=before.comparison_profile;
    const receipt=await runAuditPipeline({target:pre.settings.site_url,mode:pre.settings.environment==='preview'?'preview':'audit',
      pages,noRender:baselineProfile.rendered_pages===0,noRepo:true,fresh:true,
      ...(baselineProfile.lens && {only:baselineProfile.lens}),cwd:dir,
      out:join(dir,'observation-'+randomUUID())});
    if (!receipt.reports?.json) throw new Error('Monitor audit produced no report');
    return await runLocalMonitor({action:'observe',dir,baselineFile,reportFile:receipt.reports.json,expectedResume:pre.resume_at});
  } finally {await guard.close();await unlink(lock);}
}

/** A single invocation by an already-approved local scheduler. No background enrollment. */
export async function runLocalMonitor({ action, dir, settingsFile, sampleFile, baselineFile, reportFile, expectedResume }) {
  if (action==='run') return runBoundAudit({dir,baselineFile});
  const statePath = join(dir,'state.json');
  if (action === 'init') {
    const settings = await read(settingsFile);
    if (!validate(settings)) throw new Error('Only an explicitly opted-in local inbox monitor is supported');
    if (Boolean(settings.site_url)!==Boolean(baselineFile)) throw new Error('Bound site requires a selected baseline report');
    const baseline=baselineFile ? await read(baselineFile) : null;
    if (baseline && (baseline.target?.url!==settings.site_url || baseline.target?.class!==settings.environment ||
        !baseline.comparison_profile || !Array.isArray(baseline.comparison_findings) ||
        !Array.isArray(baseline.comparison_measured) ||
        !baseline.comparison_measured.some(key=>typeof key==='string' && settings.checks.includes(key.slice(key.lastIndexOf('|')+1))) ||
        !Number.isFinite(Date.parse(baseline.created_at)))) throw new Error('Unusable baseline report');
    await mkdir(dir); // existing state cannot be replaced
    await mkdir(join(dir,'inbox'));
    const row = { version:1, settings, settings_digest:digest(encode(settings)), mode:'active', health:'ready',
      resume_at:now(), state:null, outbox:[], discarded:0, baseline_digest:baseline?digest(encode(baseline)):null };
    await replace(statePath,row);
    return view(row);
  }
  await plainDir(dir);
  // An interrupted writer deliberately leaves the lock in place; do not steal a live or uncertain lock.
  const lock = join(dir,'runner.lock');
  let guard;
  try { guard = await open(lock,'wx'); }
  catch (error) { if (error.code === 'EEXIST') throw new Error('Monitor busy or interrupted; inspect the local lock'); throw error; }
  try {
    const row = await read(statePath);
    if (row.version !== 1 || !validate(row.settings) || row.settings_digest !== digest(encode(row.settings)) ||
        !['active','paused','stopped'].includes(row.mode) || !Array.isArray(row.outbox)) throw new Error('Monitor state is invalid');
    if (action === 'status') return view(row);
    if (action === 'prepare_run') {
      if (row.mode!=='active') return view(row,row.mode);
      if (!row.baseline_digest || digest(encode(await read(baselineFile)))!==row.baseline_digest) {
        throw new Error('Unapproved monitor baseline');
      }
      return {mode:row.mode,settings:row.settings,baseline_digest:row.baseline_digest,resume_at:row.resume_at};
    }
    if (action === 'pause' || action === 'stop') {
      if (row.mode !== 'stopped') {
        const r = advanceMonitor({ settings:{ ...row.settings, paused:true }, state:row.state });
        row.mode = action === 'stop' ? 'stopped' : 'paused';
        row.health = row.mode;
        row.state = r.state;
        row.discarded += row.outbox.length;
        row.outbox = [];
        await replace(statePath,row);
      }
      return view(row);
    }
    if (action === 'resume') {
      if (row.mode === 'stopped') throw new Error('Stopped monitor requires a newly approved setup');
      if (row.mode === 'paused') {
        row.mode = 'active';
        row.health = 'ready';
        row.resume_at = now();
        await replace(statePath,row);
      }
      return view(row);
    }
    if (!['tick','observe'].includes(action)) throw new Error('Unknown monitor action');
    if (row.mode !== 'active') return view(row,row.mode);
    if (expectedResume && row.resume_at!==expectedResume) return view(row,'stale');
    let samples;
    if (row.baseline_digest) {
      if (action !== 'observe') throw new Error('Report-bound runner requires actual reports');
      const before=await read(baselineFile);
      if (digest(encode(before)) !== row.baseline_digest) throw new Error('Unapproved monitor baseline');
      const after=await read(reportFile);
      samples=reportObservations({settings:row.settings,before,after});
    } else {
      if (action !== 'tick') throw new Error('Runner is not bound to a baseline');
      samples=[await read(sampleFile)];
    }
    await deliver(dir,row);
    const health=[];
    for (const sample of samples) {
      const observed = Date.parse(sample?.observed_at);
      if (!Number.isFinite(observed) || observed > Date.now()+5000) {health.push('unverified_input');continue;}
      if (observed < Date.parse(row.resume_at)) {health.push('stale');continue;}
      const result=advanceMonitor({settings:row.settings,state:row.state,sample});
      health.push(result.health);
      row.state=result.state;
      if (!['duplicate','unverified_input','state_limit'].includes(result.health)) {
        if (!row.last_observed_at || observed>Date.parse(row.last_observed_at)) row.last_observed_at=sample.observed_at;
      }
      if (result.notification) {
        row.outbox.push({...result.notification,id:[row.settings.runner_id,row.settings.target,sample.id,
          result.notification.check_id,result.notification.finding_key,result.notification.type].join('|')});
      }
    }
    row.health=health.includes('alert')?'alert':health.join(',')||'unverified_input';
    await replace(statePath,row);
    await deliver(dir,row);
    return {...view(row),...(action==='observe' && {observations:health})};

  } finally {
    await guard.close();
    await unlink(lock);
  }
}
