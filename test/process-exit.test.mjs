import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { endProfileProcesses, recordChromePid, sweepLeftoverProfiles } from '../src/chrome-cleanup.mjs';

const bin = fileURLToPath(new URL('../bin/optbrew.mjs', import.meta.url));
// A process that ended but was not yet reaped by its new parent (a zombie on Linux) counts as ended.
const zombie = pid => { try { return / Z /.test(readFileSync('/proc/' + pid + '/stat', 'utf8').replace(/^.*\)/, ')')); } catch { return false; } };
const alive = pid => { try { process.kill(pid, 0); return !zombie(pid); } catch { return false; } };

test('the CLI ends after its work even when a leftover handle would hold it open', { timeout: 30_000 }, async () => {
  const started = Date.now();
  const { stdout, stderr } = await promisify(execFile)(process.execPath,
    ['--import', 'data:text/javascript,setInterval(() => {}, 1000)', bin, '--version']);
  assert.match(stdout, /^\d+\.\d+\.\d+/);
  assert.match(stderr, /kept the process open/);
  assert.ok(Date.now() - started < 20_000);
});

const exitOf = child => child.exitCode !== null || child.signalCode !== null
  ? Promise.resolve(true) : new Promise(resolve => { child.once('exit', () => resolve(true)); setTimeout(() => resolve(false), 5_000); });
const settle = ms => new Promise(resolve => setTimeout(resolve, ms));

test('ends only the processes tracked for our Chrome profile', { timeout: 60_000 }, async t => {
  const base = await mkdtemp(join(tmpdir(), 'optbrew-exit-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const oursRoot = join(base, 'optbrew-chrome-ours');
  const ours = join(oursRoot, 'profile');
  await mkdir(ours, { recursive: true });
  // The user's own Chrome, or another run's: a profile path that only starts like ours.
  const theirs = ours + '-user';
  const start = profile => spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', '--', '--user-data-dir=' + profile],
    { stdio: 'ignore', windowsHide: true });
  const a = start(ours);
  const b = start(theirs);
  t.after(() => { a.kill(); b.kill(); });
  recordChromePid(oursRoot, a.pid);
  await settle(300);
  assert.deepEqual(await endProfileProcesses(ours), [a.pid]);
  assert.equal(await exitOf(a), true);
  await settle(300);
  assert.equal(b.exitCode, null);
  assert.ok(alive(b.pid));
});

test('a folder left by a killed run is cleaned on the next run; a running owner and a fresh folder are left alone', { timeout: 60_000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'optbrew-sweep-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const dead = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' });
  await exitOf(dead);
  const folder = async (name, owner, ageMs = 0) => {
    await mkdir(join(dir, name, 'profile'), { recursive: true });
    if (owner) await writeFile(join(dir, name, 'owner.json'), JSON.stringify({ pid: owner, chromePid: 999999 }));
    if (ageMs) await utimes(join(dir, name), new Date(Date.now() - ageMs), new Date(Date.now() - ageMs));
  };
  await folder('optbrew-chrome-killed', dead.pid);
  await folder('optbrew-chrome-running', process.ppid);
  await folder('optbrew-pdf-old', null, 7 * 3600_000);
  await folder('optbrew-chrome-fresh', null);
  await folder('other-folder', dead.pid);
  const ended = [];
  const swept = await sweepLeftoverProfiles({ dir, end: async profile => { ended.push(profile); return []; } });
  assert.deepEqual(swept.sort(), ['optbrew-chrome-killed', 'optbrew-pdf-old']);
  assert.deepEqual(ended.sort(), [join(dir, 'optbrew-chrome-killed', 'profile'), join(dir, 'optbrew-pdf-old')].sort());
  assert.deepEqual((await readdir(dir)).sort(), ['optbrew-chrome-fresh', 'optbrew-chrome-running', 'other-folder']);
});

test('interrupting or killing optbrew while Chrome runs leaves no Chrome process or profile behind', { timeout: 60_000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'optbrew-signal-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cleanup = new URL('../src/chrome-cleanup.mjs', import.meta.url).href;
  // A stand-in for optbrew: makes an owned profile, guards it, starts a stand-in Chrome on it, then waits.
  const owner = spawn(process.execPath, ['--input-type=module', '-e', `
    import { spawn } from 'node:child_process';
    import { createChromeProfile, guardProfile, recordChromePid } from ${JSON.stringify(cleanup)};
    process.env.TMPDIR = process.env.TEMP = process.env.TMP = ${JSON.stringify(dir)};
    const folder = await createChromeProfile('optbrew-chrome-');
    const { profile } = folder;
    guardProfile(folder);
    const chrome = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', '--', '--user-data-dir=' + profile],
      { stdio: 'ignore', windowsHide: true, detached: process.platform !== 'win32' });
    recordChromePid(folder.root, chrome.pid);
    chrome.unref();
    console.log(chrome.pid);
    setInterval(() => {}, 1000);
  `], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
  const chromePid = Number(await new Promise(resolve => owner.stdout.once('data', chunk => resolve(String(chunk).trim()))));
  t.after(() => { try { process.kill(chromePid, 'SIGKILL'); } catch {} owner.kill('SIGKILL'); });
  assert.ok(alive(chromePid));
  // On Linux and macOS this is Ctrl+C, which the guard handles. Windows cannot send it to another process, so there
  // this ends node outright, as Task Manager would, and the next run's sweep has to clean up.
  owner.kill('SIGINT');
  await exitOf(owner);
  await sweepLeftoverProfiles({ dir });
  await settle(500);
  assert.equal(alive(chromePid), false, 'the stand-in Chrome is still running');
  assert.deepEqual(await readdir(dir), []);
});
