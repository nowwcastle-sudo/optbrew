import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { endProfileProcesses } from '../src/chrome-cleanup.mjs';

const bin = fileURLToPath(new URL('../bin/optbrew.mjs', import.meta.url));
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('the CLI ends after its work even when a leftover handle would hold it open', { timeout: 30_000 }, async () => {
  const started = Date.now();
  const { stdout, stderr } = await promisify(execFile)(process.execPath,
    ['--import', 'data:text/javascript,setInterval(() => {}, 1000)', bin, '--version']);
  assert.match(stdout, /^\d+\.\d+\.\d+/);
  assert.match(stderr, /kept the process open/);
  assert.ok(Date.now() - started < 20_000);
});

test('ends only the processes that use our Chrome profile, on Windows; elsewhere the process group already did', { timeout: 60_000 }, async t => {
  const base = await mkdtemp(join(tmpdir(), 'optbrew-exit-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const ours = join(base, 'optbrew-chrome-ours');
  // The user's own Chrome: a profile path that only starts like ours.
  const theirs = ours + '-user';
  const start = profile => spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', '--', '--user-data-dir=' + profile],
    { stdio: 'ignore', windowsHide: true });
  const a = start(ours);
  const b = start(theirs);
  t.after(() => { a.kill(); b.kill(); });
  await new Promise(resolve => setTimeout(resolve, 500));
  const ended = await endProfileProcesses(ours);
  await new Promise(resolve => setTimeout(resolve, 500));
  if (process.platform === 'win32') {
    assert.deepEqual(ended, [a.pid]);
    assert.ok(!alive(a.pid));
  } else {
    assert.deepEqual(ended, []);
    assert.ok(alive(a.pid));
  }
  assert.ok(alive(b.pid));
});
