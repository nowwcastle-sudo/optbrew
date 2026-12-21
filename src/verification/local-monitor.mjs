import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readFile, rename, link, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { advanceMonitor } from './postdeploy.mjs';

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
function validate(settings) {
  const allowed = ['opted_in','target','environment','runner_id','destination','checks'];
  return settings && Object.keys(settings).every(key => allowed.includes(key)) &&
    settings.destination === 'local-inbox' && new Set(settings.checks ?? []).size === (settings.checks ?? []).length &&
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

/** A single invocation by an already-approved local scheduler. No network or background enrollment. */
export async function runLocalMonitor({ action, dir, settingsFile, sampleFile }) {
  const statePath = join(dir,'state.json');
  if (action === 'init') {
    const settings = await read(settingsFile);
    if (!validate(settings)) throw new Error('Only an explicitly opted-in local inbox monitor is supported');
    await mkdir(dir); // existing state cannot be replaced
    await mkdir(join(dir,'inbox'));
    const row = { version:1, settings, settings_digest:digest(encode(settings)), mode:'active', health:'ready',
      resume_at:now(), state:null, outbox:[], discarded:0 };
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
    if (action !== 'tick') throw new Error('Unknown monitor action');
    if (row.mode !== 'active') return view(row,row.mode);
    const sample = await read(sampleFile);
    const observed = Date.parse(sample?.observed_at);
    if (!Number.isFinite(observed) || observed > Date.now() + 5000) return view(row,'unverified_input');
    if (observed < Date.parse(row.resume_at)) return view(row,'stale');
    await deliver(dir,row);
    const result = advanceMonitor({settings:row.settings,state:row.state,sample});
    row.health = result.health;
    row.state = result.state;
    if (!['duplicate','unverified_input','state_limit'].includes(result.health)) {
      row.last_observed_at = observed > Date.parse(row.last_observed_at ?? '') || !row.last_observed_at
        ? sample.observed_at : row.last_observed_at;
    }
    if (result.notification) {
      const event = { ...result.notification, id:[row.settings.runner_id,row.settings.target,sample.id,
        result.notification.check_id,result.notification.finding_key,result.notification.type].join('|') };
      row.outbox.push(event);
    }
    await replace(statePath,row);
    await deliver(dir,row);
    return view(row);
  } finally {
    await guard.close();
    await unlink(lock);
  }
}
