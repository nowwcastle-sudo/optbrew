// False alarms found on small-business sites optbrew had never seen (2026-12 validation). Each test pins one cause
// and keeps the true finding next to it, so the fix cannot hide a real problem.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sha256 } from '../src/cas.mjs';
import { runAllChecks } from '../src/checks/index.mjs';
import { hostDuplicate } from '../src/checks/crawl-index.mjs';
import { crawlSite } from '../src/crawl.mjs';
import { createScope } from '../src/scope.mjs';
import { createTransport } from '../src/transport.mjs';

const origin = 'https://shop.example';
const page = (path, html, extra = {}) => ({ url: origin + path, normalized_url: origin + path, status: 200,
  headers: { 'content-type': 'text/html' }, html, decoded_sha256: sha256(html), depth: 1, ...extra });
const config = { url: origin + '/', engines: ['google', 'naver', 'ai'], goals: ['conversion'], offline: true };
const rows = (audit, id) => audit.checks.filter(row => row.check_id === id && row.status === 'fail');
const text = 'Grounded content about the shop, its prices and opening hours. '.repeat(10);

test('an error page is one finding, not a missing description, canonical and heading on top', async () => {
  const home = page('/', '<html><head><title>Shop</title><meta name="description" content="A shop">' +
    '<link rel="canonical" href="' + origin + '/"></head><body><h1>Shop</h1><p>' + text + '</p></body></html>', { depth: 0 });
  const missing = page('/about_us/', '<html><head><title>Not found</title></head><body>No page</body></html>', { status: 404 });
  const audit = await runAllChecks({ pages: [home, missing], config });
  const about = row => row.url === missing.url;
  assert.equal(rows(audit, 'http-status-ok').filter(about).length, 1);
  for (const id of ['meta-description-valid', 'canonical-consistent', 'heading-h1-structure', 'naver-og-complete', 'title-present-unique']) {
    assert.equal(audit.checks.filter(row => row.check_id === id && about(row)).length, 0, id);
  }
  // The live page that really lacks Open Graph tags is still reported.
  assert.equal(rows(audit, 'naver-og-complete').length, 1);
});

test('template and download links are not pages; a real dead link still is', async () => {
  const links = '<a href="/gift/{{:brdCd}}">gift</a><a href="{{landingUrl}}">go</a>' +
    '<a href="javascript:file_download(\'https://shop.example/board/download/21\')">file</a>' +
    '<a href="javascript:goPage(\'/news\')">news</a><a href="/gone">gone</a>';
  const home = page('/', '<html><head><title>Shop</title></head><body><h1>Shop</h1>' + links + '<p>' + text + '</p></body></html>', { depth: 0 });
  const gone = page('/gone', 'x', { status: 404, headers: {} });
  const audit = await runAllChecks({ pages: [home, gone], config });
  const issues = rows(audit, 'internal-links-healthy').flatMap(row => row.evidence.issues);
  assert.deepEqual(issues.map(issue => issue.reason).sort(), ['broken_link', 'javascript_link']);
  assert.match(issues.find(issue => issue.reason === 'javascript_link').href, /goPage/);
});

test('www and bare host: a second copy is reported, a redirect or a shared canonical is not', () => {
  const start = { title: 'Shop', text_length: 1000, canonical: null };
  const copy = { url: 'https://www.shop.example/', status: 200, final_url: 'https://www.shop.example/', start,
    variant: { title: 'Shop', text_length: 990, canonical: null } };
  assert.equal(hostDuplicate(copy), true);
  assert.equal(hostDuplicate({ ...copy, final_url: origin + '/' }), false);
  assert.equal(hostDuplicate({ ...copy, variant: { ...copy.variant, canonical: origin + '/' } }), false);
  assert.equal(hostDuplicate({ ...copy, variant: { ...copy.variant, title: 'Parked domain' } }), false);
});

test('a child sitemap that lands on a login page is reported; a working index is not', async () => {
  const home = page('/', '<html><head><title>Shop</title></head><body><h1>Shop</h1><p>' + text + '</p></body></html>', { depth: 0 });
  const robots = { url: origin + '/robots.txt', status: 200, text: 'User-agent: *\nAllow: /\nSitemap: ' + origin + '/sitemap.xml' };
  const index = { url: origin + '/sitemap.xml', kind: 'declared', status: 200, valid: true };
  const good = await runAllChecks({ pages: [home], robots, config,
    sitemaps: [index, { url: origin + '/a.xml', kind: 'child', status: 200, valid: true }] });
  assert.equal(rows(good, 'robots-has-sitemap').length, 0);
  const bad = await runAllChecks({ pages: [home], robots, config, sitemaps: [index,
    { url: origin + '/picks/sitemap.xml', kind: 'child', status: 200, valid: false, redirect_to: origin + '/login' }] });
  assert.equal(rows(bad, 'robots-has-sitemap')[0].evidence.broken[0].redirect_to, origin + '/login');
});

test('a site on a shared address is not told to edit the robots.txt it cannot reach', async () => {
  const start = 'https://snow.wixsite.com/center';
  const home = { ...page('', '<html><head><title>Center</title></head><body><h1>Center</h1><p>' + text + '</p></body></html>'),
    url: start, normalized_url: start, depth: 0 };
  const robots = { url: 'https://snow.wixsite.com/robots.txt', status: 200, text: 'User-agent: *\nAllow: /' };
  const shared = await runAllChecks({ pages: [home], robots, config: { ...config, url: start } });
  assert.equal(rows(shared, 'robots-has-sitemap').length, 0);
  const own = await runAllChecks({ pages: [page('/', home.html, { depth: 0 })], robots: { ...robots, url: origin + '/robots.txt' }, config });
  assert.equal(rows(own, 'robots-has-sitemap')[0].reason, 'sitemap_directive_missing');
});

test('JSON-LD: a longer form of the same name matches, another business does not', async () => {
  const ld = name => '<script type="application/ld+json">{"@type":"Organization","name":"' + name + '"}</script>';
  const html = name => '<html><head><title>Shop</title>' + ld(name) + '</head><body><h1>Shop</h1>' +
    '<p>상호: 블루타이어</p><p>' + text + '</p></body></html>';
  const same = await runAllChecks({ pages: [page('/', html('(주)블루타이어'), { depth: 0 })], config });
  assert.equal(rows(same, 'jsonld-valid-truth').length, 0);
  const other = await runAllChecks({ pages: [page('/', html('그린모터스'), { depth: 0 })], config });
  assert.equal(rows(other, 'jsonld-valid-truth').length, 1);
});

test('--obey-robots keeps the crawl out of disallowed pages; the default own-site audit reads them', async () => {
  const startUrl = 'https://shop.example/';
  const crawl = async obeyRobots => {
    const seen = [];
    const transport = { ...createTransport(), async request(url) {
      seen.push(url.host + url.pathname);
      if (url.pathname === '/robots.txt') return { status: 200, headers: {}, body: Buffer.from('User-agent: *\nDisallow: /private') };
      if (url.pathname === '/sitemap.xml') return { status: 404, headers: {}, body: Buffer.alloc(0) };
      return { status: 200, headers: { 'content-type': 'text/html' }, body: Buffer.from('<title>Shop</title><a href="/private">p</a>') };
    } };
    await crawlSite({ startUrl, scope: createScope('production', { startUrl }), transport, obeyRobots, fresh: true,
      resolve: async () => ['8.8.4.4'] });
    return seen;
  };
  assert.ok(!(await crawl(true)).includes('shop.example/private'));
  assert.ok((await crawl(false)).includes('shop.example/private'));
});

test('a sitemap page is not called an orphan when the menus are built from client-side link templates', async () => {
  const home = links => page('/', '<html><head><title>Shop</title></head><body><h1>Shop</h1>' + links + '<p>' + text + '</p></body></html>',
    { depth: 0 });
  const listed = page('/guarantee', '<html><head><title>Guarantee</title></head><body><h1>Guarantee</h1><p>' + text + '</p></body></html>',
    { from_sitemap: true });
  const audit = async links => {
    const pages = [home(links), listed];
    return runAllChecks({ pages, config, discoveredCount: pages.length });
  };
  const templated = await audit('<a href="{{landingUrl}}">menu</a>');
  assert.equal(rows(templated, 'internal-links-healthy').length, 0);
  const plain = await audit('<a href="/about">about</a>');
  assert.equal(rows(plain, 'internal-links-healthy').find(row => row.url.endsWith('/guarantee'))?.reason, 'orphan_sitemap_page');
});

test('JSON-LD address: a page listing other places does not contradict it, one different address does', async () => {
  const ld = '<script type="application/ld+json">{"@type":"LocalBusiness","name":"Shop","address":"강원도 철원군 동송읍 창동로 2409-1"}</script>';
  const html = body => '<html><head><title>Shop</title>' + ld + '</head><body><h1>Shop</h1>' + body + '<p>' + text + '</p></body></html>';
  const partners = await runAllChecks({ pages: [page('/', html('<p>주소: 강원도 철원군 동송읍 학마을길 4</p>' +
    '<p>주소: 강원 철원군 동송읍 한탄강길 189</p>'), { depth: 0 })], config });
  assert.equal(rows(partners, 'jsonld-valid-truth').length, 0);
  const moved = await runAllChecks({ pages: [page('/', html('<p>주소: 강원 철원군 동송읍 한탄강길 189</p>'), { depth: 0 })], config });
  assert.equal(rows(moved, 'jsonld-valid-truth').length, 1);
});
