// Causes found on the 19th batch of unseen sites (2026-12-26). Each test pins one cause and keeps the true finding.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { sha256 } from '../src/cas.mjs';
import { runAllChecks } from '../src/checks/index.mjs';
import { scriptMovePage } from '../src/checks/same-document.mjs';
import { runAuditPipeline } from '../src/pipeline.mjs';
import { fixExample, placeNote } from '../src/report/fix-examples.mjs';
import { buildReportJson } from '../src/report/json.mjs';
import { runSecondCheck } from '../src/second-check.mjs';

const origin = 'https://shop.example';
const page = (path, html, extra = {}) => ({ url: origin + path, normalized_url: origin + path, status: 200,
  headers: { 'content-type': 'text/html' }, html, decoded_sha256: sha256(html), depth: 1, ...extra });
const config = { url: origin + '/', engines: ['google', 'naver', 'ai'], goals: ['conversion'], offline: true };
const rows = (audit, id) => audit.checks.filter(row => row.check_id === id && row.status === 'fail');
const text = 'Grounded content about the shop, its prices and opening hours. '.repeat(10);
const header = '<header><a href="/">Shop</a><nav><a href="/about">About</a></nav></header>';

test('a page whose script moves every visitor on at once is not a page; one that moves only on a click still is', async () => {
  const moved = title => '<html><head><title>' + title + '</title></head><body>' + header + '<main><p>This page moved.</p>' +
    '<a class="go" href="/about">Go</a></main><script>(function () { try { if (/preview/.test(location.search)) return;' +
    ' var a = document.querySelector(".go"); if (!a) return; location.replace(a.href); } catch (e) {} })();</script></body></html>';
  const click = '<html><head><title>Old</title></head><body><main><p>Short.</p><button id="b">Go</button></main>' +
    '<script>document.getElementById("b").addEventListener("click", function () { location.href = "/about"; });</script></body></html>';
  assert.equal(scriptMovePage({ html: '<script>location.replace(\'/\');</script>' }), true);
  assert.equal(scriptMovePage({ html: moved('Old') }), true);
  assert.equal(scriptMovePage({ html: click }), false);
  assert.equal(scriptMovePage({ html: '<html><body><main><p>Hi</p></main><script>if (isMobile) location.href = "/m";</script></body></html>' }), false);
  const pages = [page('/', '<html><head><title>Shop</title></head><body><h1>Shop</h1><p>' + text + '</p></body></html>', { depth: 0 }),
    page('/old-a.html', moved('Shop')), page('/old-b.html', moved('Shop')), page('/config', "<script>location.replace('/');</script>"),
    page('/a', '<html><head><title>Twin</title></head><body><h1>A</h1><p>' + text + 'a</p></body></html>'),
    page('/b', '<html><head><title>Twin</title></head><body><h1>B</h1><p>' + text + 'b</p></body></html>')];
  const audit = await runAllChecks({ pages, config });
  const at = path => row => row.url === origin + path;
  for (const path of ['/old-a.html', '/old-b.html', '/config']) {
    assert.equal(audit.checks.filter(row => row.status === 'fail' && at(path)(row) && row.check_id !== 'internal-links-healthy').length, 0, path);
  }
  // Two real pages with one title still clash.
  assert.deepEqual(rows(audit, 'title-present-unique').filter(row => row.reason === 'title_duplicate').map(row => row.url).sort(),
    [origin + '/a', origin + '/b']);
});

test('one page served at / and under the board folder (/gnuboard/) counts once; two posts with one title still clash', async () => {
  const doc = (title, body, extra = '') => '<html><head><title>' + title + '</title></head><body><h1>' + title + '</h1><p>' + body +
    '</p><input type="hidden" value="' + extra + '"></body></html>';
  const pages = [page('/bbs/content.php?co_id=company', doc('About', text, 1)), page('/gnuboard/bbs/content.php?co_id=company', doc('About', text, 2)),
    page('/', doc('Home', text + 'home', 3), { depth: 0 }), page('/gnuboard/', doc('Home', text + 'home', 4)),
    page('/bbs/board.php?wr_id=1', doc('Notice', text + 'one')), page('/bbs/board.php?wr_id=2', doc('Notice', text + 'two'))];
  const audit = await runAllChecks({ pages, config });
  assert.deepEqual(rows(audit, 'title-present-unique').filter(row => row.reason === 'title_duplicate').map(row => row.url).sort(),
    [origin + '/bbs/board.php?wr_id=1', origin + '/bbs/board.php?wr_id=2']);
});

test('a missing page the site links to is fixed at the link; a server error stays with the host', () => {
  const report = checks => buildReportJson({ target: { url: origin + '/', class: 'production', engines: ['google'] }, pages: [], checks,
    scores: { planes: {}, clusters: [] }, clusters: [{ id: 'a', check_id: 'http-status-ok', severity: 'P0', roi_score: 1, affected_urls: [origin + '/x'] }] }).clusters[0];
  const row = status => ({ check_id: 'http-status-ok', status: 'fail', reason: 'http_error', evidence: { status }, url: origin + '/x', normalized_url: origin + '/x' });
  const missing = report([row(404)]);
  assert.equal(missing.fix_place, 'link');
  assert.match(placeNote('http-status-ok', missing, 'ko'), /링크/);
  assert.match(placeNote('http-status-ok', report([row(404), row(502)]), 'ko'), /호스팅·서버 설정에서/);
});

test('a noindex in a googlebot tag is named as written, and the AI second check cannot take it off the fix list', async () => {
  const html = '<html><head><title>Area</title><meta name="robots" content="index, follow"><meta name="googlebot" content="noindex, follow"></head>' +
    '<body><h1>Area</h1><p>' + text + '</p></body></html>';
  const pages = [page('/', '<html><head><title>Shop</title></head><body><h1>Shop</h1><p>' + text + '</p></body></html>', { depth: 0 }),
    page('/area', html, { from_sitemap: true })];
  const audit = await runAllChecks({ pages, config, sitemapUrls: new Set([origin + '/area']) });
  const noindex = rows(audit, 'index-meta-noindex');
  assert.equal(noindex.length, 1);
  assert.deepEqual([noindex[0].evidence.meta_name, noindex[0].evidence.meta_content], ['googlebot', 'noindex, follow']);
  assert.equal(fixExample('index-meta-noindex', 'ko', { noindexTag: { name: 'googlebot', content: 'noindex, follow' } }),
    '<meta name="googlebot" content="noindex, follow"> 줄을 지웁니다');
  const urgent = { ...noindex[0], severity: 'P0' };
  const minor = { check_id: 'heading-h1-structure', status: 'fail', reason: 'h1_count', severity: 'P2', url: origin + '/', normalized_url: origin + '/' };
  const ask = async () => JSON.stringify({ entries: [0, 1].map(id => ({ id, fits_page: 'no', fix_safe: 'no', why: 'doubt' })) });
  const out = await runSecondCheck({ checks: [urgent, minor], anomalies: [], pages, runner: 'claude', ask, site: origin + '/' });
  // The urgent noindex stays; the AI's doubt still moves an ordinary finding to the check-by-eye list.
  assert.deepEqual(out.checks.filter(row => row.status === 'fail').map(row => row.check_id), ['index-meta-noindex']);
  assert.deepEqual(out.anomalies.map(row => row.check_id), ['heading-h1-structure']);
});

test('a site audited from its http address shows the https copy in examples and the recheck command when both answer', () => {
  const pages = [{ url: 'http://shop.example/', status: 200 }, { url: 'https://shop.example/', status: 200 }];
  const checks = [{ check_id: 'robots-has-sitemap', status: 'fail', reason: 'sitemap_missing', url: 'http://shop.example/', normalized_url: 'http://shop.example/' }];
  const fix = buildReportJson({ target: { url: 'http://shop.example/', class: 'production', engines: ['google'] }, pages, checks,
    scores: { planes: {}, clusters: [] }, clusters: [{ id: 'a', check_id: 'robots-has-sitemap', severity: 'P2', roi_score: 1, affected_urls: ['http://shop.example/'] }] }).clusters[0];
  assert.equal(fix.example_url, 'https://shop.example/');
  assert.match(fix.fix_spec.verify_cmd, /https:\/\/shop\.example\//);
  // An http-only site keeps its address.
  const only = buildReportJson({ target: { url: 'http://shop.example/', class: 'production', engines: ['google'] }, pages: [pages[0]], checks,
    scores: { planes: {}, clusters: [] }, clusters: [{ id: 'a', check_id: 'robots-has-sitemap', severity: 'P2', roi_score: 1, affected_urls: ['http://shop.example/'] }] }).clusters[0];
  assert.equal(only.example_url, 'http://shop.example/');
});

test('a moving page that sends visitors to a missing page keeps its broken-link finding', async () => {
  const moving = '<html><head><title>Old</title></head><body><main><a class="go" href="/gone">Go</a></main>' +
    '<script>(function () { var a = document.querySelector(".go"); location.replace(a.href); })();</script></body></html>';
  const pages = [page('/', '<html><head><title>Shop</title></head><body><h1>Shop</h1><p>' + text + '</p><a href="/old.html">Old</a></body></html>', { depth: 0 }),
    page('/old.html', moving), page('/gone', '<html><body>Not found</body></html>', { status: 404 })];
  const audit = await runAllChecks({ pages, config });
  assert.deepEqual(rows(audit, 'internal-links-healthy').map(row => row.url), [origin + '/old.html']);
});

test('pipeline --ai runs second-check, moves doubted findings to sieve_anomalies, and keeps markup-confirmed P0s', async t => {
  const home = '<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>비자 비자 비자 안내</title>' +
    '<meta name="description" content="비자 안내 페이지입니다."></head>' +
    '<body><h1>비자 안내</h1><p>' + text + '</p><a href="/area">안내</a></body></html>';
  const area = '<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>지역 안내</title>' +
    '<meta name="robots" content="noindex, follow"><meta name="description" content="지역 안내입니다."></head>' +
    '<body><h1>지역 안내</h1><p>' + text + '</p></body></html>';
  let port;
  const server = createServer((req, res) => {
    if (req.url === '/robots.txt') return res.end('User-agent: *\nAllow: /\nSitemap: http://127.0.0.1:' + port + '/sitemap.xml');
    if (req.url === '/sitemap.xml') {
      res.setHeader('content-type', 'application/xml; charset=utf-8');
      return res.end('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
        '<url><loc>http://127.0.0.1:' + port + '/</loc></url><url><loc>http://127.0.0.1:' + port + '/area</loc></url></urlset>');
    }
    if (req.url === '/') {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      return res.end(home);
    }
    if (req.url === '/area') {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      return res.end(area);
    }
    res.statusCode = 404;
    return res.end('missing');
  });
  server.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  port = server.address().port;
  const url = 'http://127.0.0.1:' + port + '/';
  const root = await mkdtemp(join(tmpdir(), 'optbrew-second-check-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const judgeAsk = async () => JSON.stringify({ entries: [] });
  let seenPrompt = '';
  const secondCheckAsk = async prompt => {
    seenPrompt = prompt;
    const lines = prompt.split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line));
    const entries = lines.map(item => item.check_id === 'title-present-unique'
      ? { id: item.id, fits_page: 'no', fix_safe: 'no', why: '비자 코드 앞 글자입니다' }
      : { id: item.id, fits_page: 'yes', fix_safe: 'yes', why: 'confirmed' });
    return JSON.stringify({ entries });
  };
  const receipt = await runAuditPipeline({
    mode: 'preview', target: url, cwd: root, noRepo: true, noRender: true, offline: true,
    ai: 'claude', env: { PATH: '' }, judgeAsk, secondCheckAsk,
  });
  assert.ok(seenPrompt.includes('title-present-unique'));
  assert.ok(!seenPrompt.includes('"check_id":"index-meta-noindex"'));
  assert.equal(receipt.second_check?.runner, 'claude');
  assert.ok(receipt.second_check?.moved >= 1);
  assert.ok(receipt.second_check?.kept_by_markup >= 1);
  const report = JSON.parse(await readFile(receipt.reports.json, 'utf8'));
  assert.deepEqual(report.second_check, receipt.second_check);
  assert.ok(report.clusters.some(c => c.check_id === 'index-meta-noindex'));
  assert.ok(!report.clusters.some(c => c.check_id === 'title-present-unique'));
  const doubted = report.sieve_anomalies.find(row => row.check_id === 'title-present-unique' && row.review_note === 'ai_doubt');
  assert.ok(doubted);
  assert.equal(doubted.review, true);
  assert.equal(doubted.review_why, '비자 코드 앞 글자입니다');
});
