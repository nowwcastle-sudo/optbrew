import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

// Every optbrew Chrome gets a fresh temp folder: <tmp>/optbrew-chrome-XXXXXX holding owner.json
// (this node pid and the spawned Chrome pid) and profile/ (Chrome's --user-data-dir).
// Tracking chromePid directly in owner.json lets cleanup terminate the exact Chrome process tree
// without scanning system-wide process command lines via PowerShell.
export const PROFILE_PREFIXES = ['optbrew-chrome-', 'optbrew-pdf-'];
// A folder from before owner.json existed is treated as left over after this long.
const UNOWNED_AGE_MS = 6 * 60 * 60 * 1000;

const chromePids = new Map();
const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const alive = pid => {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
};

function readOwnerSync(root) {
  if (!root) return null;
  try { return JSON.parse(readFileSync(join(root, 'owner.json'), 'utf8')); } catch { return null; }
}

async function readOwner(root) {
  if (!root) return null;
  try { return JSON.parse(await readFile(join(root, 'owner.json'), 'utf8')); } catch { return null; }
}

function collectTrackedPidsSync(profile, root, pid, pids) {
  const targets = new Set();
  const add = value => {
    if (Number.isInteger(value) && value > 0 && value !== process.pid) targets.add(value);
  };
  add(pid);
  for (const item of pids ?? []) add(item);
  if (root) add(chromePids.get(root));
  if (profile) add(chromePids.get(profile));
  if (!targets.size) {
    const owner = readOwnerSync(root) ?? (profile && profile !== root ? readOwnerSync(profile) : null);
    add(owner?.chromePid);
    for (const item of owner?.chromePids ?? []) add(item);
  }
  return [...targets];
}

async function collectTrackedPids(profile, root, pid, pids) {
  const targets = new Set();
  const add = value => {
    if (Number.isInteger(value) && value > 0 && value !== process.pid) targets.add(value);
  };
  add(pid);
  for (const item of pids ?? []) add(item);
  if (root) add(chromePids.get(root));
  if (profile) add(chromePids.get(profile));
  if (!targets.size) {
    const owner = (await readOwner(root)) ?? (profile && profile !== root ? await readOwner(profile) : null);
    add(owner?.chromePid);
    for (const item of owner?.chromePids ?? []) add(item);
  }
  return [...targets];
}

// POSIX: the process list from ps, matched on --user-data-dir=<profile>, ended with SIGKILL.
function endPosix(profile, listing, kill) {
  const own = new RegExp(escapeRegExp('--user-data-dir=' + profile) + '(?=[\\s"]|$)');
  const ended = [];
  for (const line of listing.split('\n')) {
    const match = /^\s*(\d+)\s+(.*)$/.exec(line);
    if (!match || Number(match[1]) === process.pid || !own.test(match[2])) continue;
    try { kill(Number(match[1]), 'SIGKILL'); ended.push(Number(match[1])); } catch {}
  }
  return ended;
}

const WIN_PROFILE_LIST_PS = 'Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine -like \'*--user-data-dir=*\' } | ForEach-Object { "$($_.ProcessId)`t$($_.CommandLine)" }';

function matchingWindowsProfilePids(profile, listing) {
  const own = new RegExp('--user-data-dir="?' + escapeRegExp(profile) + '(?=[\\s"]|$)', 'i');
  const pids = [];
  for (const line of String(listing ?? '').split(/\r?\n/)) {
    const match = /^\s*(\d+)\s+(.*)$/.exec(line);
    if (!match) continue;
    const pid = Number(match[1]);
    if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid || !own.test(match[2])) continue;
    pids.push(pid);
  }
  return pids;
}

async function killTreeAsync(pid, { platform = process.platform, spawnImpl = spawn, kill = process.kill, timeoutMs = 15_000, isAlive = alive } = {}) {
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid || !isAlive(pid)) return false;
  if (platform === 'win32') {
    return new Promise(resolve => {
      let child;
      try {
        child = spawnImpl('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      } catch { resolve(false); return; }
      const timer = setTimeout(() => { try { child.kill(); } catch {} resolve(false); }, timeoutMs);
      child.once('error', () => {
        clearTimeout(timer);
        try { kill(pid, 'SIGKILL'); resolve(true); } catch { resolve(false); }
      });
      child.once('close', code => { clearTimeout(timer); resolve(code === 0 || !isAlive(pid)); });
    });
  }
  try { kill(-pid, 'SIGKILL'); return true; }
  catch (error) {
    if (error.code === 'ESRCH') {
      try { kill(pid, 'SIGKILL'); return true; } catch { return false; }
    }
    return false;
  }
}

function killTreeSync(pid, { platform = process.platform, spawnSyncImpl = spawnSync, kill = process.kill, isAlive = alive } = {}) {
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid || !isAlive(pid)) return false;
  if (platform === 'win32') {
    const result = spawnSyncImpl('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
      windowsHide: true, timeout: 8_000, stdio: 'ignore',
    });
    if (result.status === 0 || !isAlive(pid)) return true;
    try { kill(pid, 'SIGKILL'); return true; } catch { return false; }
  }
  try { kill(-pid, 'SIGKILL'); return true; }
  catch (error) {
    if (error.code === 'ESRCH') {
      try { kill(pid, 'SIGKILL'); return true; } catch { return false; }
    }
    return false;
  }
}

async function sweepWindowsAsync(profile, { spawnImpl = spawn, kill = process.kill, timeoutMs = 15_000, isAlive = alive } = {}) {
  const listing = await new Promise(resolve => {
    let out = '';
    let child;
    try {
      child = spawnImpl('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', WIN_PROFILE_LIST_PS], {
        windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
      });
    } catch { resolve(''); return; }
    const timer = setTimeout(() => { try { child.kill(); } catch {} resolve(out); }, Math.min(timeoutMs, 8_000));
    child.stdout?.on('data', chunk => { out += chunk; });
    child.once('error', () => { clearTimeout(timer); resolve(''); });
    child.once('close', () => { clearTimeout(timer); resolve(out); });
  });
  const ended = [];
  for (const pid of matchingWindowsProfilePids(profile, listing)) {
    if (await killTreeAsync(pid, { platform: 'win32', spawnImpl, kill, timeoutMs, isAlive })) ended.push(pid);
  }
  return ended;
}

function sweepWindowsSync(profile, { spawnSyncImpl = spawnSync, kill = process.kill, isAlive = alive } = {}) {
  const result = spawnSyncImpl('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', WIN_PROFILE_LIST_PS], {
    encoding: 'utf8', windowsHide: true, timeout: 5_000, stdio: ['ignore', 'pipe', 'ignore'],
  });
  const ended = [];
  for (const pid of matchingWindowsProfilePids(profile, result?.stdout ?? '')) {
    if (killTreeSync(pid, { platform: 'win32', spawnSyncImpl, kill, isAlive })) ended.push(pid);
  }
  return ended;
}

export async function endProfileProcesses(profile, {
  platform = process.platform, spawnImpl = spawn, kill = process.kill, timeoutMs = 15_000,
  pid, pids, root = profile ? dirname(profile) : undefined, isAlive = alive,
} = {}) {
  if (!profile && !pid && !pids?.length) return [];
  const targets = await collectTrackedPids(profile, root, pid, pids);
  const ended = [];
  for (const targetPid of targets) {
    if (await killTreeAsync(targetPid, { platform, spawnImpl, kill, timeoutMs, isAlive })) ended.push(targetPid);
  }
  if (root) chromePids.delete(root);
  if (!profile) return ended;
  const extra = platform === 'win32'
    ? await sweepWindowsAsync(profile, { spawnImpl, kill, timeoutMs, isAlive })
    : await new Promise(resolve => {
        let out = '';
        let child;
        try {
          child = spawnImpl('ps', ['-eo', 'pid=,args='], { stdio: ['ignore', 'pipe', 'ignore'] });
        } catch { resolve([]); return; }
        const timer = setTimeout(() => child.kill(), timeoutMs);
        child.stdout.on('data', chunk => { out += chunk; });
        child.once('error', () => { clearTimeout(timer); resolve([]); });
        child.once('close', () => { clearTimeout(timer); resolve(endPosix(profile, out, kill)); });
      });
  for (const item of extra) if (!ended.includes(item)) ended.push(item);
  return ended;
}

// The same, blocking: for a signal handler, which has to finish before node exits.
export function endProfileProcessesSync(profile, {
  platform = process.platform, spawnSyncImpl = spawnSync, kill = process.kill,
  pid, pids, root = profile ? dirname(profile) : undefined, isAlive = alive,
} = {}) {
  if (!profile && !pid && !pids?.length) return [];
  const ended = [];
  try {
    for (const targetPid of collectTrackedPidsSync(profile, root, pid, pids)) {
      if (killTreeSync(targetPid, { platform, spawnSyncImpl, kill, isAlive })) ended.push(targetPid);
    }
    if (root) chromePids.delete(root);
    if (!profile) return ended;
    const extra = platform === 'win32'
      ? sweepWindowsSync(profile, { spawnSyncImpl, kill, isAlive })
      : endPosix(profile, spawnSyncImpl('ps', ['-eo', 'pid=,args='], { encoding: 'utf8', timeout: 5_000, stdio: ['ignore', 'pipe', 'ignore'] }).stdout ?? '', kill);
    for (const item of extra) {
      if (!ended.includes(item)) ended.push(item);
    }
  } catch {}
  return ended;
}

export async function createChromeProfile(prefix = 'optbrew-chrome-') {
  const root = await mkdtemp(join(tmpdir(), prefix));
  await writeFile(join(root, 'owner.json'), JSON.stringify({ pid: process.pid, started_at: new Date().toISOString() }));
  return { root, profile: join(root, 'profile') };
}

export function recordChromePid(root, chromePid) {
  if (!root || !Number.isInteger(chromePid) || chromePid <= 0) return;
  chromePids.set(root, chromePid);
  const ownerPath = join(root, 'owner.json');
  const existing = readOwnerSync(root) ?? { pid: process.pid, started_at: new Date().toISOString() };
  try {
    writeFileSync(ownerPath, JSON.stringify({ ...existing, pid: existing.pid ?? process.pid, chromePid }));
  } catch {}
}

// Ctrl+C, closing the console window (SIGHUP on Windows) or a kill request would end node before the finally blocks
// run. While Chrome runs, those end its processes and remove the folder first, then exit as node would have.
// Returns the release function.
const SIGNALS = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129, SIGBREAK: 149 };
export function guardProfile({ root, profile }) {
  const handlers = Object.entries(SIGNALS).map(([signal, code]) => {
    const handler = () => {
      endProfileProcessesSync(profile, { root });
      try { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
      process.exit(code);
    };
    try { process.on(signal, handler); } catch { return null; }
    return [signal, handler];
  }).filter(Boolean);
  const onExit = () => endProfileProcessesSync(profile, { root });
  process.on('exit', onExit);
  return () => {
    for (const [signal, handler] of handlers) process.off(signal, handler);
    process.off('exit', onExit);
  };
}

// Before a new Chrome starts: folders whose owner process has ended (node was killed) are ended and removed.
// A folder whose owner is still running belongs to another optbrew run and is left alone.
export async function sweepLeftoverProfiles({ dir = tmpdir(), now = Date.now(), end = endProfileProcesses, isAlive = alive } = {}) {
  let names;
  try { names = await readdir(dir); } catch { return []; }
  const swept = [];
  for (const name of names.filter(entry => PROFILE_PREFIXES.some(prefix => entry.startsWith(prefix)))) {
    const root = join(dir, name);
    const owner = await readOwner(root);
    if (Number.isInteger(owner?.pid)) {
      if (owner.pid === process.pid || isAlive(owner.pid)) continue;
      await end(join(root, 'profile'), { pid: owner.chromePid, root });
    } else {
      // No owner file: an older layout where the folder itself was the profile, or a folder another run is creating
      // right now. Only an old one is treated as left over.
      const info = await stat(root).catch(() => null);
      if (!info?.isDirectory() || now - info.mtimeMs < UNOWNED_AGE_MS) continue;
      await end(root, { root });
    }
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).then(() => swept.push(name), () => {});
  }
  return swept;
}
