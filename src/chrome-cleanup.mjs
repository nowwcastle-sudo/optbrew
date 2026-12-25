import { spawn } from 'node:child_process';

// Windows Chrome can hand work to other chrome.exe processes and leave them running after the first one ends, so
// ending the first PID (or its tree) misses them. They keep the profile folder locked. Each optbrew Chrome gets its own
// fresh temp profile, so a process whose command line names that folder is ours; the user's own Chrome never is.
const SCRIPT = [
  "$p = '--user-data-dir=' + $env:OPTBREW_CHROME_PROFILE",
  'Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -and $_.CommandLine.Contains($p) } |',
  ' ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; $_.ProcessId }',
].join('\n');

export function endProfileProcesses(profile, { platform = process.platform, spawnImpl = spawn, timeoutMs = 15_000 } = {}) {
  if (platform !== 'win32' || !profile) return Promise.resolve([]);
  return new Promise(resolve => {
    let out = '';
    let child;
    try {
      child = spawnImpl('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', '-'], {
        windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, OPTBREW_CHROME_PROFILE: profile },
      });
    } catch { resolve([]); return; }
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.stdout.on('data', chunk => { out += chunk; });
    child.stdin.on('error', () => {});
    child.once('error', () => { clearTimeout(timer); resolve([]); });
    child.once('close', () => { clearTimeout(timer); resolve(out.split(/\s+/).filter(Boolean).map(Number)); });
    child.stdin.end(SCRIPT);
  });
}
