// @optbrew-chrome
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const bin = fileURLToPath(new URL('../bin/optbrew.mjs', import.meta.url));

test('a menu drawn by script is followed through the links the rendered page shows', { timeout: 120_000 }, async t => {
  const base = await mkdtemp(join(tmpdir(), 'optbrew-menu-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const site = join(base, 'site');
  await mkdir(site);
  const page = (title, body = '') => '<!doctype html><html lang="ko"><head><title>' + title + '</title></head><body><h1>' + title + '</h1>' + body + '</body></html>';
  // The HTML has no links; the script writes the menu, as many builder sites do.
  await writeFile(join(site, 'index.html'), page('홈', '<nav id="menu"></nav><script>document.getElementById("menu").innerHTML=' +
    '\'<a href="/menu.html">메뉴</a><a href="/visit.html">오시는 길</a><a href="https://other.example/">밖</a>\';</script>'));
  await writeFile(join(site, 'menu.html'), page('메뉴'));
  await writeFile(join(site, 'visit.html'), page('오시는 길'));
  await promisify(execFile)(process.execPath, [bin, 'preview', '--dir', site, '--out', join(base, 'out')], { windowsHide: true, timeout: 100_000 });
  const report = JSON.parse(await readFile(join(base, 'out', 'report.json'), 'utf8'));
  // Only the same site's pages are added; the outside link is not followed.
  assert.deepEqual(report.pages.map(row => new URL(row.url).pathname).sort(), ['/', '/menu.html', '/visit.html']);
  assert.equal(report.comparison_observations.find(row => row.check_id === 'https-secure')?.status, 'not_applicable');
});
