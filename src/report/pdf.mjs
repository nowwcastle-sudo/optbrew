import { spawn } from 'node:child_process';
import { rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createChromeProfile, endProfileProcesses, guardProfile, sweepLeftoverProfiles } from '../chrome-cleanup.mjs';
import { findChromePath } from '../render.mjs';

// Prints the finished report.html to report.pdf with the local Chrome. The page is a local file and Chrome gets no
// network, so printing reads nothing but the report itself.
export async function writeReportPdf(outDir, { env = process.env, timeoutMs = 60_000 } = {}) {
  const executable = findChromePath(env);
  if (!executable) return { path: null, reason: 'chrome_not_found' };
  const target = join(outDir, 'report.pdf');
  await sweepLeftoverProfiles();
  const { root, profile } = await createChromeProfile('optbrew-pdf-');
  const release = guardProfile({ root, profile });
  try {
    const child = spawn(executable, [
      '--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions', '--disable-sync',
      '--disable-background-networking', '--no-default-browser-check',
      '--proxy-server=http://127.0.0.1:9', '--host-resolver-rules=MAP * ~NOTFOUND',
      '--user-data-dir=' + profile, '--no-pdf-header-footer', '--run-all-compositor-stages-before-draw',
      '--virtual-time-budget=5000', '--print-to-pdf=' + target, pathToFileURL(join(outDir, 'report.html')).href,
    ], { stdio: 'ignore', detached: process.platform !== 'win32', windowsHide: true });
    const exited = new Promise(resolve => { child.once('exit', resolve); child.once('error', () => resolve(-1)); });
    const timer = setTimeout(() => {
      try { process.platform === 'win32' ? child.kill() : process.kill(-child.pid, 'SIGKILL'); } catch {}
    }, timeoutMs);
    const code = await exited;
    clearTimeout(timer);
    const size = await stat(target).then(info => info.size, () => 0);
    return size > 0 ? { path: target, reason: null } : { path: null, reason: code === 0 ? 'pdf_empty' : 'pdf_failed' };
  } finally {
    await endProfileProcesses(profile);
    release();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
  }
}
