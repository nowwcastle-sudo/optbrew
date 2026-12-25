// @optbrew-chrome
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const bin = fileURLToPath(new URL('../bin/optbrew.mjs', import.meta.url));
const profiles = async () => (await readdir(tmpdir())).filter(name => name.startsWith('optbrew-chrome-'));

// Command lines of running processes that use an optbrew Chrome profile.
async function profileProcesses() {
  const list = process.platform === 'win32'
    ? await promisify(execFile)('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
      "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*optbrew-chrome-*' -and $_.Name -ne 'powershell.exe' } | ForEach-Object { $_.CommandLine }"],
    { windowsHide: true })
    : await promisify(execFile)('ps', ['-eo', 'args=']);
  return list.stdout.split(/\r?\n/).filter(line => line.includes('--user-data-dir=') && line.includes('optbrew-chrome-'));
}

test('a rendered preview ends on its own and leaves no Chrome process or profile folder behind', { timeout: 120_000 }, async t => {
  const base = await mkdtemp(join(tmpdir(), 'optbrew-exit-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const site = join(base, 'site');
  await mkdir(site);
  await writeFile(join(site, 'index.html'),
    '<!doctype html><html lang="en"><head><title>Exit fixture</title></head><body><h1>Exit fixture</h1><p>One page.</p></body></html>');
  const before = new Set(await profiles());
  const started = Date.now();
  const child = spawn(process.execPath, [bin, 'preview', '--dir', site, '--out', join(base, 'out')], { windowsHide: true });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', chunk => { stdout += chunk; });
  child.stderr.on('data', chunk => { stderr += chunk; });
  const limit = setTimeout(() => child.kill(), 90_000);
  const [code] = await new Promise(resolve => child.once('close', (...args) => resolve(args)));
  clearTimeout(limit);
  assert.ok(Date.now() - started < 90_000, 'optbrew did not end within 90 s');
  assert.equal(code, 0, stderr);
  assert.match(stdout, /report\.html/);
  assert.match(await readFile(join(base, 'out', 'report.json'), 'utf8'), /"pages_rendered":\s*1/);
  assert.doesNotMatch(stderr, /kept the process open/);
  assert.deepEqual(await profileProcesses(), []);
  assert.deepEqual((await profiles()).filter(name => !before.has(name)), []);
});
