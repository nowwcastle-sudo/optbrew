import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';

// Every optbrew Chrome gets a fresh temp folder: <tmp>/optbrew-chrome-XXXXXX (or optbrew-pdf-) holding owner.json
// (the node process that runs it) and profile/ (Chrome's --user-data-dir). A process whose command line has exactly
// that --user-data-dir is ours; the user's own Chrome and another optbrew run's Chrome never are.
//
// Windows Chrome can hand work to other chrome.exe processes and leave them running after the first one ends, so
// ending the first PID (or its tree) misses them. They keep the profile folder locked and, holding inherited
// handles, can keep node from exiting. Ctrl+C, closing the window or killing node can also leave them behind.
export const PROFILE_PREFIXES = ['optbrew-chrome-', 'optbrew-pdf-'];
// A folder from before owner.json existed (optbrew 1.3.0 development builds) is treated as left over after this long.
const UNOWNED_AGE_MS = 6 * 60 * 60 * 1000;

// The profile path comes in through the environment, so nothing is quoted into the script. The folder name must end
// where the argument ends, so a longer path that only starts the same is not matched.
const SCRIPT = "$p = [regex]::Escape('--user-data-dir=' + $env:OPTBREW_CHROME_PROFILE) + '(?=[\\s\"]|$)'; " +
  'Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -match $p } | ' +
  'ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; $_.ProcessId }';
const ENCODED = Buffer.from(SCRIPT, 'utf16le').toString('base64');
const POWERSHELL = ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', ENCODED];

const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// POSIX: the process list from ps, matched the same way, ended with SIGKILL.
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

const pids = text => text.split(/\s+/).filter(Boolean).map(Number);

export function endProfileProcesses(profile, { platform = process.platform, spawnImpl = spawn, kill = process.kill, timeoutMs = 15_000 } = {}) {
  if (!profile) return Promise.resolve([]);
  return new Promise(resolve => {
    let out = '';
    let child;
    try {
      child = platform === 'win32'
        ? spawnImpl('powershell.exe', POWERSHELL, { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
          env: { ...process.env, OPTBREW_CHROME_PROFILE: profile } })
        : spawnImpl('ps', ['-eo', 'pid=,args='], { stdio: ['ignore', 'pipe', 'ignore'] });
    } catch { resolve([]); return; }
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.stdout.on('data', chunk => { out += chunk; });
    child.once('error', () => { clearTimeout(timer); resolve([]); });
    child.once('close', () => {
      clearTimeout(timer);
      resolve(platform === 'win32' ? pids(out) : endPosix(profile, out, kill));
    });
  });
}

// The same, blocking: for a signal handler, which has to finish before node exits.
export function endProfileProcessesSync(profile, { platform = process.platform } = {}) {
  if (!profile) return [];
  try {
    if (platform === 'win32') {
      const result = spawnSync('powershell.exe', POWERSHELL, { windowsHide: true, encoding: 'utf8', timeout: 8_000,
        stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, OPTBREW_CHROME_PROFILE: profile } });
      return pids(result.stdout ?? '');
    }
    const result = spawnSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8', timeout: 5_000, stdio: ['ignore', 'pipe', 'ignore'] });
    return endPosix(profile, result.stdout ?? '', process.kill);
  } catch { return []; }
}

export async function createChromeProfile(prefix = 'optbrew-chrome-') {
  const root = await mkdtemp(join(tmpdir(), prefix));
  await writeFile(join(root, 'owner.json'), JSON.stringify({ pid: process.pid, started_at: new Date().toISOString() }));
  return { root, profile: join(root, 'profile') };
}

const alive = pid => {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
};

// Ctrl+C, closing the console window (SIGHUP on Windows) or a kill request would end node before the finally blocks
// run. While Chrome runs, those end its processes and remove the folder first, then exit as node would have.
// Returns the release function.
const SIGNALS = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129, SIGBREAK: 149 };
export function guardProfile({ root, profile }) {
  const handlers = Object.entries(SIGNALS).map(([signal, code]) => {
    const handler = () => {
      endProfileProcessesSync(profile);
      try { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
      process.exit(code);
    };
    try { process.on(signal, handler); } catch { return null; }
    return [signal, handler];
  }).filter(Boolean);
  const onExit = () => endProfileProcessesSync(profile);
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
    let owner;
    try { owner = JSON.parse(await readFile(join(root, 'owner.json'), 'utf8')); } catch {}
    if (Number.isInteger(owner?.pid)) {
      if (owner.pid === process.pid || isAlive(owner.pid)) continue;
      await end(join(root, 'profile'));
    } else {
      // No owner file: an older layout where the folder itself was the profile, or a folder another run is creating
      // right now. Only an old one is treated as left over.
      const info = await stat(root).catch(() => null);
      if (!info?.isDirectory() || now - info.mtimeMs < UNOWNED_AGE_MS) continue;
      await end(root);
    }
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).then(() => swept.push(name), () => {});
  }
  return swept;
}

// Ends, on Windows, every process whose command line holds this exact argument (for example a temp folder only one
// run uses). The AI tools are started through cmd.exe shims, and ending the shim's tree can miss the tool's own
// process. Elsewhere the caller ends the child itself.
const ARGUMENT_SCRIPT = "$p = [regex]::Escape($env:OPTBREW_MATCH_ARGUMENT) + '(?=[\\s\"]|$)'; " +
  'Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -match $p } | ' +
  'ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; $_.ProcessId }';
const ARGUMENT_POWERSHELL = ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(ARGUMENT_SCRIPT, 'utf16le').toString('base64')];

export function endProcessesWithArgument(argument, { platform = process.platform, spawnImpl = spawn, timeoutMs = 15_000 } = {}) {
  if (platform !== 'win32' || !argument) return Promise.resolve([]);
  return new Promise(resolve => {
    let out = '';
    let child;
    try {
      child = spawnImpl('powershell.exe', ARGUMENT_POWERSHELL, { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
        env: { ...process.env, OPTBREW_MATCH_ARGUMENT: argument } });
    } catch { resolve([]); return; }
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.stdout.on('data', chunk => { out += chunk; });
    child.once('error', () => { clearTimeout(timer); resolve([]); });
    child.once('close', () => { clearTimeout(timer); resolve(out.split(/\s+/).filter(Boolean).map(Number)); });
  });
}
