import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, open, rename, link, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { advanceMonitor } from './postdeploy.mjs';
import { reportObservations } from './report-observer.mjs';
import { runAuditPipeline } from '../pipeline.mjs';

const MAX = 8 * 1024 * 1024;
const digest = text => createHash('sha256').update(text).digest('hex');
const encode = value => JSON.stringify(value) + '\n';
const now = () => new Date().toISOString();
const readText=async path=>{
 const previous=await lstat(path);
 if(!previous.isFile()||previous.isSymbolicLink()||previous.size>MAX)throw new Error('Invalid monitor file');
 const handle=await open(path,'r');
 try{
  const stat=await handle.stat();
  if(!stat.isFile()||stat.size>MAX||stat.dev!==previous.dev||stat.ino!==previous.ino)throw new Error('Monitor file changed before read');
  const buffer=Buffer.alloc(MAX+1);let offset=0;
  while(offset<buffer.length){const {bytesRead}=await handle.read(buffer,offset,buffer.length-offset,offset);if(!bytesRead)break;offset+=bytesRead;}
  if(offset>MAX)throw new Error('Monitor file exceeds capacity');
  return new TextDecoder('utf-8',{fatal:true}).decode(buffer.subarray(0,offset));
 }finally{await handle.close();}
};
const read=async path=>JSON.parse(await readText(path));
async function acquireGuard(path,action){
 const guard=await open(path,'wx');
 try{await guard.writeFile(encode({pid:process.pid,started_at:now(),action}));await guard.sync();return guard;}
 catch(error){await guard.close().catch(()=>{});await unlink(path).catch(()=>{});throw error;}
}
async function releaseGuard(path,guard){const owned=await guard.stat();try{await guard.close();}finally{const current=await lstat(path);if(current.isFile()&&current.dev===owned.dev&&current.ino===owned.ino)await unlink(path);else throw new Error('Monitor lock ownership changed');}}

async function plainDir(path) {
  const stat = await lstat(path);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Invalid monitor directory');
}
async function prepare(path, text) {
  const tmp = path + '.' + randomUUID() + '.tmp';
  const file = await open(tmp, 'wx');
  try {await file.writeFile(text,'utf8');await file.sync();await file.close();}
  catch(error){await file.close().catch(()=>{});await unlink(tmp).catch(()=>{});throw error;}
  return tmp;
}
async function replace(path, value) {
  const text = encode(value);
  if (Buffer.byteLength(text) > MAX) throw new Error('Monitor state capacity reached');
  const tmp = await prepare(path, text);
  try{await rename(tmp,path);}catch(error){await unlink(tmp).catch(()=>{});throw error;}
}
function validSite(value) {
  try { const url=new URL(value); return typeof value==='string' && ['http:','https:'].includes(url.protocol) &&
    !url.username && !url.password && !url.hash && url.href===value; } catch { return false; }
}
function validate(settings) {
  const allowed = ['opted_in','target','environment','runner_id','destination','checks','site_url'];
  return settings && Object.keys(settings).every(key => allowed.includes(key)) &&
    settings.destination === 'local-inbox' && Array.isArray(settings.checks) && settings.checks.every(check=>typeof check==='string'&&check.length>0) && (!Object.hasOwn(settings,'site_url') || validSite(settings.site_url)) && new Set(settings.checks ?? []).size === (settings.checks ?? []).length &&
    advanceMonitor({ settings }).health === 'unverified_input';
}

function approvedBaseline(settings,baseline){
 if(!baseline||baseline.target?.url!==settings.site_url||baseline.target?.class!==settings.environment||
    typeof baseline.run_id!=='string'||!baseline.run_id||baseline.run_id.length>128||
    !Array.isArray(baseline.normalized_urls)||baseline.normalized_urls.length<1||baseline.normalized_urls.length>100||
    !baseline.normalized_urls.every(validSite)||!baseline.comparison_profile||
    !Number.isInteger(baseline.comparison_profile.rendered_pages)||baseline.comparison_profile.rendered_pages<0||
    baseline.comparison_profile.rendered_pages>baseline.normalized_urls.length||!Array.isArray(baseline.comparison_findings)||
    !Array.isArray(baseline.comparison_measured)||!Number.isFinite(Date.parse(baseline.created_at)))return false;
 const keys=[...new Set(baseline.comparison_measured.filter(key=>typeof key==='string'&&settings.checks.includes(key.slice(key.lastIndexOf('|')+1))))];
 return keys.length>0&&keys.length<=100&&settings.checks.every(check=>keys.some(key=>key.endsWith('|'+check)));
}

function view(row, health = row.health) {
  return { mode: row.mode, health, target: row.settings.target, runner_id: row.settings.runner_id,
    destination: row.settings.destination, health_counts:row.health_counts??{}, environment:row.settings.environment, resume_at:row.resume_at, last_observed_at: row.last_observed_at ?? null,
    last_delivery_at: row.last_delivery_at ?? null, pending: row.outbox.length, discarded: row.discarded,
    scheduling: 'external_invocation_only' };
}
// Local inbox is the only delivery endpoint. Commit the outbox before attempting it.
// An immutable file per message id is a receiver-side idempotency receipt.
async function deliver(dir, row) {
  if (row.mode !== 'active' || !row.outbox.length) return;
  const inbox = join(dir,'inbox');
  await plainDir(inbox);
  while(row.outbox.length){
    const event=row.outbox[0];
    const text = encode(event);
    const dest = join(inbox,digest(event.id) + '.json');
    const tmp = await prepare(dest,text);
    try {
      try { await link(tmp,dest); }
      catch (error) {
        if (error.code !== 'EEXIST') throw error;
        const existing = await lstat(dest);
        if (!existing.isFile() || existing.size > MAX || await readText(dest) !== text) {
          throw new Error('Monitor inbox receipt conflict');
        }
      }
    } finally { await unlink(tmp); }
    row.last_delivery_at = now();
    row.outbox.shift();
    await replace(join(dir,'state.json'),row);
  }
}

async function runBoundAudit({dir,baselineFile}) {
  await plainDir(dir);
  const lock=join(dir,'audit.lock');
  let guard;
  try {guard=await acquireGuard(lock,'audit');}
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
    return await runLocalMonitor({action:'observe',dir,baselineFile,reportFile:receipt.reports.json,expectedEpoch:pre.resume_epoch});
  } finally {await releaseGuard(lock,guard);}
}

/** A single invocation by an already-approved local scheduler. No background enrollment. */
export async function runLocalMonitor({ action, dir, settingsFile, sampleFile, baselineFile, reportFile, expectedEpoch }) {
  if (action==='run') return runBoundAudit({dir,baselineFile});
  const statePath = join(dir,'state.json');
  if (action === 'init') {
    const settings = await read(settingsFile);
    if (!validate(settings)) throw new Error('Only an explicitly opted-in local inbox monitor is supported');
    if (Boolean(settings.site_url)!==Boolean(baselineFile)) throw new Error('Bound site requires a selected baseline report');
    const baseline=baselineFile ? await read(baselineFile) : null;
    if(baseline&&!approvedBaseline(settings,baseline))throw new Error('Unusable baseline report or incomplete selected baseline scope');
    await mkdir(dir); // existing state cannot be replaced
    await mkdir(join(dir,'inbox'));
    const row = { version:1, settings, settings_digest:digest(encode(settings)), mode:'active', health:'ready',
      resume_at:now(), resume_epoch:randomUUID(), state:null, outbox:[], discarded:0, baseline_digest:baseline?digest(encode(baseline)):null };
    await replace(statePath,row);
    return view(row);
  }
  await plainDir(dir);
  // An interrupted writer deliberately leaves the lock in place; do not steal a live or uncertain lock.
  const lock = join(dir,'runner.lock');
  let guard;
  try { guard = await acquireGuard(lock,action); }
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
      return {mode:row.mode,settings:row.settings,baseline_digest:row.baseline_digest,resume_at:row.resume_at,resume_epoch:row.resume_epoch??row.resume_at};
    }
    if (action === 'pause' || action === 'stop') {
      if (row.mode !== 'stopped') {
        const r = advanceMonitor({ settings:{ ...row.settings, paused:true }, state:row.state });
        row.mode = action === 'stop' ? 'stopped' : 'paused';
        row.health = row.mode;
        row.state = r.state;
        for(const pending of row.outbox){
          const receipt=join(dir,'inbox',digest(pending.id)+'.json');
          let delivered=false;try{delivered=await readText(receipt)===encode(pending);}catch{}
          if(delivered)row.last_delivery_at=row.last_delivery_at??now();else row.discarded++;
        }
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
        row.resume_epoch = randomUUID();
        await replace(statePath,row);
      }
      return view(row);
    }
    if (!['tick','observe'].includes(action)) throw new Error('Unknown monitor action');
    if (row.mode !== 'active') return view(row,row.mode);
    if (expectedEpoch && (row.resume_epoch??row.resume_at)!==expectedEpoch) return view(row,'stale');
    await deliver(dir,row);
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
        row.outbox.push({...result.notification,id:digest(JSON.stringify([row.settings.runner_id,row.settings.target,sample.id,result.notification.check_id,result.notification.finding_key,result.notification.type]))});
      }
    }
    row.health_counts=Object.fromEntries([...new Set(health)].map(h=>[h,health.filter(value=>value===h).length]));
    row.health=health.includes('alert')?'alert':new Set(health).size>1?'mixed':health[0]||'unverified_input';
    await replace(statePath,row);
    await deliver(dir,row);
    return {...view(row),...(action==='observe' && {observations:health})};

  } finally {
    await releaseGuard(lock,guard);
  }
}
