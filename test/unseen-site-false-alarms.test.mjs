// False alarms found on small-business sites optbrew had never seen (2026-12 validation). Each test pins one cause
// and keeps the true finding next to it, so the fix cannot hide a real problem.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawnAsServed } from './helpers/drawn.mjs';
import { sha256 } from '../src/cas.mjs';
import { runAllChecks } from '../src/checks/index.mjs';
import { hostDuplicate } from '../src/checks/crawl-index.mjs';
import { crawlSite, normalizeUrl } from '../src/crawl.mjs';
import { extractAiMarkdown } from '../src/html.mjs';
import { buildJudgeQueue } from '../src/judge.mjs';
import { fixExample } from '../src/report/fix-examples.mjs';
import { buildReportJson, reasonSummary } from '../src/report/json.mjs';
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

test('obeyRobots keeps the crawl out of disallowed pages; --ignore-robots (obeyRobots=false) reads them', async () => {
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
    return runAllChecks({ pages, config, discoveredCount: pages.length, rendered: drawnAsServed(pages) });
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

// 9th batch (2026-12-25): causes A to L. Each keeps a true finding of the same check beside the fixed false alarm.
const doc = (head, body) => '<html><head>' + head + '</head><body>' + body + '</body></html>';

test('a bookmark button naming the home page is no hidden page; a script link to another page still is', async () => {
  const links = '<a href="javascript:addFavorites(\'Shop\',\'https://shop.example\')">bookmark</a>' +
    '<a href="javascript:goPage(\'/news\')">news</a>';
  const audit = await runAllChecks({ pages: [page('/', doc('<title>Shop</title>', '<h1>Shop</h1>' + links + '<p>' + text + '</p>'), { depth: 0 })], config });
  const hrefs = rows(audit, 'internal-links-healthy').flatMap(row => row.evidence.issues).map(issue => issue.href);
  assert.deepEqual(hrefs, ["javascript:goPage('/news')"]);
});

test('sort, filter and alias copies of one page share its title; two pages with one title still do not', async () => {
  const canon = target => '<link rel="canonical" href="' + origin + target + '">';
  const pages = [
    page('/products', doc('<title>Coffee beans</title>' + canon('/products'), '<h1>Beans</h1><p>' + text + '</p>'), { depth: 0 }),
    page('/products?sortodr=price&page_rows=40', doc('<title>Coffee beans</title>' + canon('/products'), '<h1>Beans</h1>')),
    page('/products?roast=dark', doc('<title>Coffee beans</title>' + canon('/products'), '<h1>Beans</h1>')),
    page('/about', doc('<title>About us</title>' + canon('/about.html'), '<h1>About</h1>')),
    page('/about.html', doc('<title>About us</title>' + canon('/about.html'), '<h1>About</h1>')),
    page('/gift-a', doc('<title>Gift set</title>', '<h1>A</h1>')),
    page('/gift-b', doc('<title>Gift set</title>', '<h1>B</h1>')),
  ];
  const audit = await runAllChecks({ pages, config });
  const duplicated = rows(audit, 'title-present-unique').filter(row => row.reason === 'title_duplicate').map(row => row.url);
  assert.deepEqual(duplicated.sort(), [origin + '/gift-a', origin + '/gift-b']);
});

test('an alias page needs no hreflang self-reference; the canonical page itself still does', async () => {
  const alt = '<link rel="alternate" hreflang="ko" href="' + origin + '/ko/about"><link rel="alternate" hreflang="en" href="' + origin + '/en/about">';
  const pages = [
    page('/', doc('<title>Home</title>', '<h1>Home</h1><p>' + text + '</p>'), { depth: 0 }),
    page('/about', doc('<title>About</title><link rel="canonical" href="' + origin + '/en/about">' + alt, '<h1>About</h1>')),
    page('/en/team', doc('<title>Team</title>' + alt, '<h1>Team</h1>')),
  ];
  const audit = await runAllChecks({ pages, config });
  assert.deepEqual(rows(audit, 'hreflang-valid').map(row => row.url), [origin + '/en/team']);
});

test('a noindex page gets no snippet advice and a login page kept out of search is right; a hidden listed page is not', async () => {
  const pages = [
    page('/', doc('<title>Home</title><meta name="description" content="Home of the shop">', '<h1>Home</h1><p>' + text + '</p>'), { depth: 0 }),
    page('/order-status', doc('<title>Order</title><meta name="robots" content="noindex">', '<h1>Order</h1>')),
    page('/admin.php', doc('<title>Admin</title><meta name="robots" content="noindex">', '<form><input name="id"><input type="password" name="pw"></form>'), { depth: 0 }),
    page('/menu', doc('<title>Menu</title><meta name="robots" content="noindex">', '<h1>Menu</h1>'), { depth: 0 }),
  ];
  const audit = await runAllChecks({ pages, config });
  const on = (id, path) => rows(audit, id).some(row => row.url === origin + path);
  for (const id of ['meta-description-valid', 'naver-og-complete']) assert.ok(!on(id, '/order-status') && !on(id, '/admin.php'), id);
  assert.ok(!rows(audit, 'canonical-consistent').some(row => row.reason === 'canonical_missing' && row.url === origin + '/order-status'));
  assert.ok(!on('index-meta-noindex', '/admin.php'));
  assert.ok(on('index-meta-noindex', '/menu'));
});

test('an http page pointing its canonical to the https copy is consistent; one pointing to another site is not', async () => {
  const http = 'http://shop.example/intro';
  const make = target => ({ ...page('', doc('<title>Intro</title><link rel="canonical" href="' + target + '">', '<h1>Intro</h1>')),
    url: http, normalized_url: http });
  const home = page('/', doc('<title>Home</title><link rel="canonical" href="' + origin + '/">', '<h1>Home</h1><p>' + text + '</p>'), { depth: 0 });
  const upgrade = await runAllChecks({ pages: [home, make(origin + '/intro')], config });
  assert.ok(!rows(upgrade, 'canonical-consistent').some(row => row.reason === 'canonical_cross_origin'));
  const other = await runAllChecks({ pages: [home, make('https://other.example/intro')], config });
  assert.ok(rows(other, 'canonical-consistent').some(row => row.reason === 'canonical_cross_origin'));
});

test('one address written with %ec and %EC is one page', () => {
  assert.equal(normalizeUrl('https://shop.example/%ec%a7%81%ec%9b%90'), normalizeUrl('https://shop.example/%EC%A7%81%EC%9B%90'));
  assert.notEqual(normalizeUrl('https://shop.example/%EC%A7%81'), normalizeUrl('https://shop.example/%EC%A7%82'));
});

test('a sitemap with comments and hreflang extensions is read in full, so a page left out of it is a deliberate noindex', async () => {
  const startUrl = origin + '/';
  const sitemap = '<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">' +
    '<!-- KR home --><url><loc>' + startUrl + '</loc><xhtml:link rel="alternate" hreflang="en" href="' + origin + '/en"/>' +
    '<lastmod>2026-12-01</lastmod></url></urlset>';
  const transport = { ...createTransport(), async request(url) {
    if (url.pathname === '/robots.txt') return { status: 200, headers: {}, body: Buffer.from('User-agent: *\nAllow: /\nSitemap: ' + origin + '/sitemap.xml') };
    if (url.pathname === '/sitemap.xml') return { status: 200, headers: { 'content-type': 'application/xml' }, body: Buffer.from(sitemap) };
    return { status: 200, headers: { 'content-type': 'text/html' }, body: Buffer.from('<title>Shop</title><h1>Shop</h1>') };
  } };
  const crawl = await crawlSite({ startUrl, scope: createScope('production', { startUrl }), transport, fresh: true,
    resolve: async () => ['8.8.4.4'] });
  assert.equal(crawl.sitemapCoverage.complete, true);
  const broken = '<?xml version="1.0"?><urlset><url><loc>' + startUrl + '</loc><bogus>x</bogus></url></urlset>';
  const strict = await crawlSite({ startUrl, scope: createScope('production', { startUrl }), fresh: true, resolve: async () => ['8.8.4.4'],
    transport: { ...transport, async request(url) {
      return url.pathname === '/sitemap.xml' ? { status: 200, headers: {}, body: Buffer.from(broken) } : transport.request(url);
    } } });
  assert.notEqual(strict.sitemapCoverage.complete, true);
});

test('a dropped connection is asked again and an unanswered page is unknown; a 404 is still a broken page', async () => {
  const startUrl = origin + '/';
  let drops = 0;
  const transport = { ...createTransport(), sleep: async () => {}, async request(url) {
    if (url.pathname === '/robots.txt' && drops++ === 0) throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
    if (url.pathname === '/robots.txt') return { status: 200, headers: {}, body: Buffer.from('User-agent: *\nAllow: /') };
    if (url.pathname === '/sitemap.xml') return { status: 404, headers: {}, body: Buffer.alloc(0) };
    return { status: 200, headers: { 'content-type': 'text/html' }, body: Buffer.from('<title>Shop</title><h1>Shop</h1><p>' + text + '</p>') };
  } };
  const crawl = await crawlSite({ startUrl, scope: createScope('production', { startUrl }), transport, fresh: true,
    resolve: async () => ['8.8.4.4'] });
  assert.equal(crawl.pages.length, 1);
  const home = page('/', doc('<title>Home</title>', '<h1>Home</h1><a href="/late">late</a><a href="/gone">gone</a><p>' + text + '</p>'), { depth: 0 });
  const late = { url: origin + '/late', normalized_url: origin + '/late', status: null, fetch_failed: true, error: 'ETIMEDOUT' };
  const gone = page('/gone', 'x', { status: 404, headers: {} });
  const audit = await runAllChecks({ pages: [home, late, gone], config });
  assert.equal(audit.checks.find(row => row.check_id === 'http-status-ok' && row.url === late.url).status, 'unknown');
  const hrefs = rows(audit, 'internal-links-healthy').flatMap(row => row.evidence.issues).map(issue => issue.href);
  assert.deepEqual(hrefs, [origin + '/gone']);
});

test('JSON-LD street address printed in the page header matches, even beside another labelled address', async () => {
  const ld = street => '<script type="application/ld+json">{"@type":"LocalBusiness","name":"센터","address":' +
    '{"@type":"PostalAddress","streetAddress":"' + street + '","addressLocality":"부산진구"}}</script>';
  const html = street => doc('<title>센터</title>' + ld(street), '<header><span>부산광역시 부산진구 새싹로 251 (초읍동)</span></header>' +
    '<main><h1>자활기업</h1><p>주소: 부산광역시 부산진구 가야대로673번길</p><p>' + text + '</p></main>');
  const shown = await runAllChecks({ pages: [page('/', html('새싹로 251 (초읍동)'), { depth: 0 })], config });
  assert.equal(rows(shown, 'jsonld-valid-truth').length, 0);
  const wrong = await runAllChecks({ pages: [page('/', html('중앙대로 1'), { depth: 0 })], config });
  assert.equal(rows(wrong, 'jsonld-valid-truth').length, 1);
});

test('the AI reads a product page as drawn only from a page with the same shell, and never a switched-off note', async () => {
  const shell = id => page('/view.php?index_no=' + id, doc('<title>Flower ' + id + '</title>', '<main><h1>Flower ' + id + '</h1></main>'));
  const [a, b] = [shell(1), shell(2)];
  const drawnA = doc('', '<main><h1>Flower 1</h1><p>인사이동호접란 100,000원 ' + text + '</p></main>');
  const queue = await buildJudgeQueue({ pages: [a, b], judgeMode: 'all',
    rendered: { rendered: [{ url: a.url, rendered_html: drawnA, rendered_text: '인사이동호접란 100,000원' }] } });
  const textOf = url => queue.batches.flatMap(batch => batch.pages).find(item => item.url === url).text_utf8;
  assert.match(textOf(a.url), /인사이동호접란/);
  assert.doesNotMatch(textOf(b.url), /인사이동호접란/);
  assert.equal(extractAiMarkdown('<main><p>국내배송 <span class="delivery displaynone">(해외배송 가능상품)</span></p></main>').includes('해외배송'), false);
  assert.match(extractAiMarkdown('<main><p>국내배송 <span class="delivery">(해외배송 가능상품)</span></p></main>'), /해외배송/);
});

test('a 200 "One moment, please" bot-check screen is not the page; a page that only carries the check script is', async () => {
  const wait = '<html><head><title>One moment, please...</title><script>setTimeout(function(){window.location.reload()},5000)</script>' +
    '<script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js"></script></head><body>One moment</body></html>';
  const normal = doc('<title>Blog post</title><script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js"></script>', '<p>' + text + '</p>');
  const pages = [page('/', doc('<title>Home</title><meta name="description" content="Home">', '<h1>Home</h1><p>' + text + '</p>'), { depth: 0 }),
    page('/a', wait), page('/b', wait), page('/c', normal)];
  const audit = await runAllChecks({ pages, config });
  const on = path => audit.checks.filter(row => row.status === 'fail' && row.url === origin + path).map(row => row.check_id);
  assert.deepEqual(on('/a'), []);
  assert.equal(audit.checks.find(row => row.check_id === 'http-status-ok' && row.url === origin + '/a').status, 'unknown');
  assert.ok(on('/c').includes('meta-description-valid'));
});

test('a share button carrying a post that an ordinary link reaches hides nothing; a script-only page is still hidden', async () => {
  const list = '<a href="/post/21">Post 21</a>' +
    '<a href="javascript:kakaotalkMeSend(\'https://shop.example/post/21\')">Send</a>' +
    '<a href="javascript:goPage(\'/news\')">news</a>';
  const home = page('/', '<html><head><title>Shop</title></head><body><h1>Shop</h1>' + list + '<p>' + text + '</p></body></html>', { depth: 0 });
  const post = page('/post/21', doc('<title>Post 21</title>', '<h1>Post 21</h1><p>' + text + '</p>'));
  const audit = await runAllChecks({ pages: [home, post], config });
  const issues = rows(audit, 'internal-links-healthy').flatMap(row => row.evidence?.issues ?? []);
  assert.deepEqual(issues.map(issue => issue.href), ["javascript:goPage('/news')"]);
});

test('a bot-check screen in place of robots.txt keeps an --obey-robots crawl out; a real robots.txt lets it in', async () => {
  const startUrl = 'https://shop.example/';
  const wait = '<html><head><title>One moment, please...</title><script>setTimeout(function(){window.location.reload()},5000)</script>' +
    '<script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js"></script></head><body>One moment</body></html>';
  const crawl = async (...robotsBodies) => {
    const seen = [];
    let asked = 0;
    const transport = { ...createTransport(), sleep: async () => {}, async request(url) {
      seen.push(url.pathname);
      if (url.pathname === '/robots.txt') return { status: 200, headers: {}, body: Buffer.from(robotsBodies[Math.min(asked++, robotsBodies.length - 1)]) };
      if (url.pathname === '/sitemap.xml') return { status: 404, headers: {}, body: Buffer.alloc(0) };
      return { status: 200, headers: { 'content-type': 'text/html' }, body: Buffer.from('<title>Shop</title><a href="/a">a</a>') };
    } };
    const result = await crawlSite({ startUrl, scope: createScope('production', { startUrl }), transport, obeyRobots: true,
      fresh: true, resolve: async () => ['8.8.4.4'] });
    return { seen, robots: result.robots };
  };
  const blocked = await crawl(wait);
  assert.deepEqual(blocked.seen, ['/robots.txt', '/robots.txt']);
  assert.equal(blocked.robots.challenge, true);
  assert.ok((await crawl('User-agent: *\nAllow: /')).seen.includes('/a'));
  // The screen passed on the second ask: the real rules are read and the crawl goes on.
  const passed = await crawl(wait, 'User-agent: *\nAllow: /');
  assert.ok(passed.seen.includes('/a'));
  assert.notEqual(passed.robots.challenge, true);
});

test('every page sending its canonical to the home is reported, and its duplicate titles stay; a copy of the home is not', async () => {
  const canon = '<link rel="canonical" href="https://shop.example">';
  const html = (title, extra = '') => '<html><head><title>' + title + '</title>' + extra + '</head><body><h1>' + title + '</h1><p>' + text + '</p></body></html>';
  const pages = [page('/', html('Center', canon), { depth: 0 }),
    page('/day/guide/', html('Center » Guide', canon).replace('<p>', '<p>Day care runs weekday mornings with lunch, a nap room, two teachers per group and pickup by six. ')),
    page('/gym/guide/', html('Center » Guide', canon).replace('<p>', '<p>Gym members book courts online, bring indoor shoes, and pay monthly or per visit at the desk. ')),
    page('/index.html', html('Center', canon))];
  const audit = await runAllChecks({ pages, config });
  const failed = id => audit.checks.filter(row => row.check_id === id && row.status === 'fail');
  assert.deepEqual(failed('canonical-consistent').map(row => [row.url.replace(origin, ''), row.reason]),
    [['/day/guide/', 'canonical_to_home'], ['/gym/guide/', 'canonical_to_home']]);
  assert.deepEqual(failed('title-present-unique').map(row => row.url.replace(origin, '')).sort(), ['/day/guide/', '/gym/guide/']);
});

test('a Cloudflare email-protection link is no page and is not followed; a dead page link still is', async () => {
  const links = '<a href="/cdn-cgi/l/email-protection#a1b2c3">mail</a><a href="/gone">gone</a>';
  const home = page('/', doc('<title>Shop</title>', '<h1>Shop</h1>' + links + '<p>' + text + '</p>'), { depth: 0 });
  const audit = await runAllChecks({ pages: [home, page('/gone', 'x', { status: 404, headers: {} })], config });
  assert.deepEqual(rows(audit, 'internal-links-healthy').flatMap(row => row.evidence.issues).map(issue => issue.href), [origin + '/gone']);
  const seen = [];
  const transport = { ...createTransport(), sleep: async () => {}, async request(url) {
    seen.push(url.pathname);
    if (url.pathname === '/robots.txt' || url.pathname === '/sitemap.xml') return { status: 404, headers: {}, body: Buffer.alloc(0) };
    return { status: 200, headers: { 'content-type': 'text/html' }, body: Buffer.from(doc('<title>Shop</title>', links)) };
  } };
  const startUrl = origin + '/';
  await crawlSite({ startUrl, scope: createScope('production', { startUrl }), transport, fresh: true, resolve: async () => ['8.8.4.4'] });
  assert.ok(!seen.some(path => path.includes('email-protection')));
  assert.ok(seen.includes('/gone'));
});

test('a bare-host page whose canonical names its www spelling is consistent; another host still is not', async () => {
  const bare = 'https://shop.example/';
  const make = target => ({ ...page('/', doc('<title>Home</title><link rel="canonical" href="' + target + '">', '<h1>Home</h1><p>' + text + '</p>'),
    { depth: 0 }), url: bare, normalized_url: bare });
  const www = await runAllChecks({ pages: [make('https://www.shop.example/')], config });
  assert.equal(rows(www, 'canonical-consistent').length, 0);
  const other = await runAllChecks({ pages: [make('https://shop2.example/')], config });
  assert.equal(rows(other, 'canonical-consistent')[0]?.reason, 'canonical_cross_origin');
});

test('a sitemap-only page asks for a link, not a broken-link fix, and is not urgent; a dead link stays urgent', async () => {
  const home = links => page('/', doc('<title>Shop</title>', '<h1>Shop</h1>' + links + '<p>' + text + '</p>'), { depth: 0 });
  const listed = page('/event', doc('<title>Event</title>', '<h1>Event</h1><p>' + text + '</p>'), { from_sitemap: true });
  const run = async (links, extra = []) => {
    const pages = [home(links), listed, ...extra];
    return runAllChecks({ pages, config, discoveredCount: pages.length, rendered: drawnAsServed(pages) });
  };
  const orphan = await run('<a href="/about">about</a>');
  const row = rows(orphan, 'internal-links-healthy').find(item => item.url.endsWith('/event'));
  assert.equal(row.reason, 'orphan_sitemap_page');
  assert.equal(row.severity, 'P2');
  assert.match(reasonSummary(orphan.checks, 'internal-links-healthy', 'ko'), /링크하지 않는 페이지/);
  const dead = await run('<a href="/event">event</a><a href="/gone">gone</a>', [page('/gone', 'x', { status: 404, headers: {} })]);
  assert.equal(rows(dead, 'internal-links-healthy')[0].severity, 'P1');
  assert.equal(reasonSummary(dead.checks, 'internal-links-healthy', 'ko'), null);
});

test('the www and bare spellings of one page share its title; two different pages with one title still clash', async () => {
  const doc = (title, self) => '<html><head><title>' + title + '</title><link rel="canonical" href="' + self + '"></head>' +
    '<body><h1>Stay</h1><p>' + text + '</p></body></html>';
  const twin = (host, path, title) => ({ ...page(path, doc(title, 'https://' + host + path)),
    url: 'https://' + host + path, normalized_url: 'https://' + host + path });
  const pages = [twin('shop.example', '/', 'Shop'), twin('www.shop.example', '/', 'Shop'),
    twin('shop.example', '/stay', 'Stay | Shop'), twin('www.shop.example', '/stay', 'Stay | Shop'),
    twin('shop.example', '/board/1', 'Board | Shop'), twin('shop.example', '/board/2', 'Board | Shop')];
  const audit = await runAllChecks({ pages, config });
  const clashes = rows(audit, 'title-present-unique').filter(row => row.reason === 'title_duplicate').map(row => row.url);
  assert.deepEqual(clashes.sort(), ['https://shop.example/board/1', 'https://shop.example/board/2']);
});

test('class sizes in a title (1:1·2:1) are figures, not a repeated keyword; a word said three times still is', async () => {
  const doc = title => '<html><head><title>' + title + '</title></head><body><h1>Pilates</h1><p>' + text + '</p></body></html>';
  const audit = await runAllChecks({ pages: [page('/', doc('알움필라테스 | 화성 1:1·2:1 클래식 필라테스'), { depth: 0 }),
    page('/b', doc('필라테스 필라테스 필라테스 | 화성'))], config });
  const repeated = rows(audit, 'title-present-unique').filter(row => row.reason === 'title_word_repeated').map(row => row.url);
  assert.deepEqual(repeated, [origin + '/b']);
});

test('a sitemap page linked under the other host spelling (www) is not an orphan; an unlinked page still is', async () => {
  const bare = 'https://shop.example', www = 'https://www.shop.example';
  const at = (base, path, html, extra = {}) => ({ ...page(path, html, extra), url: base + path, normalized_url: base + path });
  const doc = (title, links = '') => '<html><head><title>' + title + '</title></head><body><h1>' + title + '</h1>' + links +
    '<p>' + text + '</p></body></html>';
  const pages = [at(www, '/', doc('Shop', '<a href="https://www.shop.example/">home</a><a href="/stay">stay</a>'), { depth: 0 }),
    at(bare, '/', doc('Shop home'), { from_sitemap: true }), at(www, '/stay', doc('Stay', '<a href="https://www.shop.example/">home</a>')),
    at(bare, '/event', doc('Event'), { from_sitemap: true })];
  const audit = await runAllChecks({ pages, config: { ...config, url: www + '/' }, discoveredCount: pages.length, rendered: drawnAsServed(pages) });
  const orphans = rows(audit, 'internal-links-healthy').filter(row => row.reason === 'orphan_sitemap_page').map(row => row.url);
  assert.deepEqual(orphans, [bare + '/event']);
});

test('an empty image slot a script fills (src="") needs no alt; a real picture without alt still does', async () => {
  const doc = '<html><head><title>Shop</title></head><body><h1>Shop</h1><canvas></canvas><img id="sendImage" src="">' +
    '<img src="/room.jpg"><p>' + text + '</p></body></html>';
  const audit = await runAllChecks({ pages: [page('/', doc, { depth: 0 })], config });
  assert.deepEqual(rows(audit, 'images-alt-present')[0]?.evidence?.images, ['/room.jpg']);
});

test('the board software\'s administrator login and its manual are not customer pages; a member login still is', async () => {
  const head = (title, extra = '') => '<html><head><title>' + title + '</title>' + extra + '</head>';
  const ready = '<meta name="description" content="A shop"><meta name="viewport" content="width=device-width">';
  const pages = [page('/', head('Shop', ready) + '<body><h1>Shop</h1><a href="/php/admin.php">admin</a>' +
      '<a href="/member/login">login</a><p>' + text + '</p></body></html>', { depth: 0 }),
    page('/php/admin.php', head('TECHNOTE GLOBAL ADMINISTRATOR') + '<body><span style="display:none">' +
      '<a href="manual_html/index.html">manual</a></span><form name="rootloginform"><input type="password"></form></body></html>'),
    page('/php/manual_html/index.html', head('테크노트 PHP 사용자 매뉴얼') + '<body><p>' + text + '</p></body></html>', { depth: 2 }),
    page('/member/login', head('로그인 | Shop') + '<body><h1>로그인</h1><form name="loginform"><input type="password"></form>' +
      '<p>' + text + '</p></body></html>')];
  const audit = await runAllChecks({ pages, config });
  for (const id of ['mobile-viewport', 'meta-description-valid']) {
    assert.deepEqual(rows(audit, id).map(row => row.url), [origin + '/member/login'], id);
  }
});

test('the /zh-cn/ and /zh-tw/ versions of one page may share a title; two different pages with one title still clash', async () => {
  const doc = title => '<html><head><title>' + title + '</title></head><body><h1>Class</h1><p>' + text + '</p></body></html>';
  const pages = [page('/zh-cn/classes/brownie', doc('布朗尼 · 延南店')), page('/zh-tw/classes/brownie', doc('布朗尼 · 延南店')),
    page('/board/1', doc('Board | Shop').replace('Class', 'Post 1')), page('/board/2', doc('Board | Shop').replace('Class', 'Post 2'))];
  const audit = await runAllChecks({ pages, config });
  const clashes = rows(audit, 'title-present-unique').filter(row => row.reason === 'title_duplicate').map(row => row.url);
  assert.deepEqual(clashes.sort(), [origin + '/board/1', origin + '/board/2']);
});

test('the http and https copies of one page share its title; another page with that title still clashes', async () => {
  const doc = title => '<html><head><title>' + title + '</title></head><body><h1>Plan</h1><p>' + text + '</p></body></html>';
  const pages = [{ ...page('/plan/', doc('Center » Plan')), url: 'http://shop.example/plan/', normalized_url: 'http://shop.example/plan/' },
    page('/plan/', doc('Center » Plan')), page('/', doc('Center'), { depth: 0 })];
  let audit = await runAllChecks({ pages, config });
  assert.equal(rows(audit, 'title-present-unique').filter(row => row.reason === 'title_duplicate').length, 0);
  audit = await runAllChecks({ pages: [...pages, page('/gym/', doc('Center » Plan').replace('<h1>Plan', '<h1>Gym'))], config });
  assert.equal(rows(audit, 'title-present-unique').filter(row => row.reason === 'title_duplicate').length, 3);
});

test('a fix example names the page in the scheme it was read with: an http-only site is not sent to https', () => {
  assert.equal(fixExample('canonical-consistent', 'ko', { page: 'http://www.soochang.com/' }),
    '<link rel="canonical" href="http://www.soochang.com/">');
  assert.equal(fixExample('canonical-consistent', 'ko', { page: 'https://shop.example/stay' }),
    '<link rel="canonical" href="https://shop.example/stay">');
});

test('the fix example uses the address the page answered at: an http link to an https site gets https, an http-only site keeps http', () => {
  const report = buildReportJson({ target: { url: 'https://clinic.example/', class: 'production', engines: ['google'] },
    pages: [{ url: 'https://clinic.example/', normalized_url: 'http://clinic.example/', status: 200 },
      { url: 'http://old.example/', normalized_url: 'http://old.example/', status: 200 }],
    scores: { planes: {}, clusters: [] },
    clusters: [{ id: 'a', check_id: 'canonical-consistent', severity: 'P2', roi_score: 1, affected_urls: ['http://clinic.example/'] },
      { id: 'b', check_id: 'canonical-consistent', severity: 'P2', roi_score: 1, affected_urls: ['http://old.example/'] }] });
  assert.deepEqual(report.clusters.map(cluster => cluster.example_url), ['https://clinic.example/', 'http://old.example/']);
});

test('a page missing only og:type is told to add og:type; a page with no Open Graph still gets every tag', () => {
  const only = [{ check_id: 'naver-og-complete', status: 'fail', evidence: { missing: ['og:type'] } }];
  assert.match(reasonSummary(only, 'naver-og-complete', 'ko'), /og:type/);
  assert.doesNotMatch(reasonSummary(only, 'naver-og-complete', 'ko'), /og:image/);
  assert.equal(fixExample('naver-og-complete', 'ko', { page: origin + '/', missing: ['og:type'] }), '<meta property="og:type" content="website">');
  const none = [{ check_id: 'naver-og-complete', status: 'fail', evidence: { missing: ['og:title', 'og:description', 'og:image', 'og:url', 'og:type'] } }];
  assert.equal(reasonSummary(none, 'naver-og-complete', 'ko'), null);
  for (const tag of ['og:title', 'og:description', 'og:url', 'og:image']) {
    assert.ok(fixExample('naver-og-complete', 'ko', { page: origin + '/' }).includes(tag), tag);
  }
});

test('gnuboard sort and search links to one board page share its title; two different posts with one title still clash', async () => {
  const head = title => '<html><head><title>' + title + '</title></head><body><h1>' + title + '</h1><p>' + text + '</p></body></html>';
  const notice = '/bbs/board.php?bo_table=notice';
  const pages = [page('/', head('Clinic'), { depth: 0 }), page(notice, head('Notices')),
    page(notice + '&page=1&sca=&sfl=&sod=asc&sop=and&sst=wr_hit&stx=', head('Notices')),
    page('/bbs/board.php?bo_table=gallery&wr_id=1', head('Gallery').replace('<p>', '<p>Post 1. ')),
    page('/bbs/board.php?bo_table=gallery&wr_id=2', head('Gallery').replace('<p>', '<p>Post 2. '))];
  const audit = await runAllChecks({ pages, config });
  const flagged = rows(audit, 'title-present-unique').map(row => row.url);
  assert.ok(!flagged.some(url => url.includes('notice')), flagged.join());
  assert.ok(flagged.some(url => url.includes('gallery')), flagged.join());
});

// 14th unseen batch: the causes of its three wrong findings and three findings that would have led the owner astray.
test('one document at / and /index.html, or at a ?category= link the server ignores, is one page; two pages with one title still clash', async () => {
  const doc = (title, body) => '<html><head><title>' + title + '</title></head><body><h1>' + body + '</h1><p>' + text + '</p></body></html>';
  const home = doc('Labor Office', 'Home');
  const consult = doc('Labor Office', 'Consult');
  const pages = [page('/', home, { depth: 0 }), page('/index.html', home), page('/consult.html', consult),
    page('/consult.html?category=harassment', consult)];
  const audit = await runAllChecks({ pages, config });
  // Home and consult share a title and are different pages: each is still reported, the copies count once.
  assert.deepEqual(rows(audit, 'title-present-unique').map(row => row.url).sort(),
    [origin + '/', origin + '/consult.html', origin + '/consult.html?category=harassment', origin + '/index.html']);
  const alone = await runAllChecks({ pages: [page('/', home, { depth: 0 }), page('/index.html', home)], config });
  assert.equal(rows(alone, 'title-present-unique').length, 0);
  // A script shell is one document at every address too, but a crawler that runs no script sees one title on two boards.
  const shell = '<html><head><title>Board list</title><script src="/app.js"></script></head><body><h1>{{boardName}}</h1></body></html>';
  const boards = await runAllChecks({ pages: [page('/', home, { depth: 0 }), page('/list.html?boardId=notice', shell),
    page('/list.html?boardId=marketing', shell)], config });
  assert.equal(rows(boards, 'title-present-unique').filter(row => row.reason === 'title_duplicate').length, 2);
});

test('an /admin page whose script draws the login is the back office; a script page at another address keeps its findings', async () => {
  const shell = '<html><head><title>Yoga | Classes</title><script src="/app.js"></script></head><body><main><p>Loading the admin screen…</p></main></body></html>';
  const home = page('/', '<html><head><title>Yoga | Classes</title><meta name="description" content="Yoga">' +
    '<meta name="viewport" content="width=device-width"></head><body><h1>Yoga</h1><p>' + text + '</p></body></html>', { depth: 0 });
  const pages = [home, page('/admin', shell), page('/app', shell)];
  const audit = await runAllChecks({ pages, config, rendered: drawnAsServed(pages) });
  const flagged = rows(audit, 'heading-h1-structure').map(row => row.url);
  assert.ok(!flagged.includes(origin + '/admin'), flagged.join());
  assert.ok(flagged.includes(origin + '/app'), flagged.join());
});

test('a canonical example keeps the query that names a board page and drops sort words; a plain page is unchanged', () => {
  assert.equal(fixExample('canonical-consistent', 'ko', { page: 'http://shop.example/bbs/board.php?bo_table=gallery&sst=wr_hit&sod=desc' }),
    '<link rel="canonical" href="http://shop.example/bbs/board.php?bo_table=gallery">');
  assert.equal(fixExample('naver-og-complete', 'ko', { page: 'http://shop.example/bbs/board.php?bo_table=qna', missing: ['og:url'] }),
    '<meta property="og:url" content="http://shop.example/bbs/board.php?bo_table=qna">');
  assert.equal(fixExample('canonical-consistent', 'ko', { page: 'https://shop.example/stay' }), '<link rel="canonical" href="https://shop.example/stay">');
});

test('removed posts only the sitemap lists are a sitemap fix, not a hosting one; a linked dead page is still urgent', async () => {
  const home = page('/', '<html><head><title>Shop</title></head><body><h1>Shop</h1><a href="/gone">gone</a><p>' + text + '</p></body></html>', { depth: 0 });
  const removed = page('/?kboard_content_redirect=195', '<html><body>Gone</body></html>', { status: 410, from_sitemap: true });
  const gone = page('/gone', '<html><body>No page</body></html>', { status: 404 });
  // The crawl names every address a sitemap lists, also from a sitemap it could not verify in full.
  const sitemapCoverage = { sources: [], urls: [], named: [removed.url], complete: false };
  const audit = await runAllChecks({ pages: [home, removed, gone], sitemapCoverage, config });
  const failed = rows(audit, 'http-status-ok');
  assert.deepEqual(failed.map(row => [row.url, row.reason, row.severity]).sort(),
    [[origin + '/?kboard_content_redirect=195', 'removed_page_in_sitemap', 'P2'], [origin + '/gone', 'http_error', 'P0']]);
  const only = failed.filter(row => row.url === removed.url);
  assert.match(reasonSummary(only, 'http-status-ok', 'ko'), /사이트맵/);
  assert.equal(reasonSummary(failed, 'http-status-ok', 'ko'), null);
});

test('pages that lack different Open Graph tags are each told their own; pages lacking the same tags keep one list', () => {
  const og = (url, missing) => ({ check_id: 'naver-og-complete', status: 'fail', url, evidence: { missing } });
  const mixed = [og(origin + '/', ['og:url']), og(origin + '/post', ['og:url', 'og:image'])];
  assert.match(reasonSummary(mixed, 'naver-og-complete', 'ko'), /페이지마다/);
  const report = buildReportJson({ target: { url: origin + '/', class: 'production', engines: ['naver'] }, pages: [], checks: mixed,
    scores: { planes: {}, clusters: [] },
    clusters: [{ id: 'a', check_id: 'naver-og-complete', severity: 'P2', roi_score: 1, affected_urls: [origin + '/', origin + '/post'] }] });
  assert.deepEqual(report.clusters[0].missing_tags, ['og:url']);
  assert.deepEqual(report.clusters[0].missing_by_url, { [origin + '/']: ['og:url'], [origin + '/post']: ['og:url', 'og:image'] });
  const same = [og(origin + '/', ['og:url']), og(origin + '/post', ['og:url'])];
  assert.match(reasonSummary(same, 'naver-og-complete', 'ko'), /og:url이\(가\) 빠졌습니다/);
});

test('a site with no sitemap is told to make one before naming it in robots.txt; a site whose /sitemap.xml answers gets the robots line', async () => {
  const home = page('/', '<html><head><title>Shop</title></head><body><h1>Shop</h1><p>' + text + '</p></body></html>', { depth: 0 });
  const robots = { url: origin + '/robots.txt', status: 200, text: 'User-agent: *\nAllow: /\n' };
  const audit = async sitemaps => rows(await runAllChecks({ pages: [home], robots, sitemaps, config }), 'robots-has-sitemap')[0];
  const none = await audit([{ url: origin + '/sitemap.xml', kind: 'fallback', status: 200, valid: false }]);
  assert.equal(none.evidence.sitemap_found, false);
  assert.match(fixExample('robots-has-sitemap', 'ko', { page: origin + '/', noSitemap: true }), /^sitemap\.xml 파일을 만들어/);
  const found = await audit([{ url: origin + '/sitemap.xml', kind: 'fallback', status: 200, valid: true }]);
  assert.equal(found.evidence.sitemap_found, undefined);
  assert.equal(fixExample('robots-has-sitemap', 'ko', { page: origin + '/' }), 'robots.txt 끝에 Sitemap: https://shop.example/sitemap.xml');
});

test('the <html lang> example names the language the page is written in: an English page marked ko gets en, a Korean page gets ko', async () => {
  const english = page('/en/class', '<html lang="ko"><head><title>Class</title></head><body><h1>Class</h1><p>' + text + '</p></body></html>');
  const korean = page('/', '<html><head><title>가게</title></head><body><h1>가게</h1><p>' + '우리 가게는 매일 아침 신선한 빵을 굽습니다. '.repeat(12) + '</p></body></html>', { depth: 0 });
  const audit = await runAllChecks({ pages: [korean, english], config });
  const failed = rows(audit, 'html-lang-declared');
  const report = cluster => buildReportJson({ target: { url: origin + '/', class: 'production', engines: ['google'] }, pages: [], checks: failed,
    scores: { planes: {}, clusters: [] }, clusters: [{ id: 'a', check_id: 'html-lang-declared', severity: 'P2', roi_score: 1, affected_urls: [cluster] }] }).clusters[0];
  assert.equal(fixExample('html-lang-declared', 'ko', { language: report(english.url).example_language }).slice(0, 16), '<html lang="en">');
  assert.equal(fixExample('html-lang-declared', 'ko', { language: report(korean.url).example_language }).slice(0, 16), '<html lang="ko">');
});

test('a script-built page is judged on the drawn page: its H1 and menu links count, an undrawn page goes to the check-by-eye list', async () => {
  const shell = '<html><head><title>Clean | Home</title><script src="/app.js"></script></head><body><div id="root"></div></body></html>';
  const pages = [page('/', shell, { depth: 0 }), page('/price', shell, { from_sitemap: true }), page('/faq', shell, { from_sitemap: true })];
  const drawn = path => ({ url: origin + path, rendered_html: '<html><body><h1>' + path + '</h1><nav><a href="/price">price</a><a href="/faq">faq</a></nav></body></html>',
    rendered_links: [origin + '/price', origin + '/faq'] });
  const audit = await runAllChecks({ pages, config, discoveredCount: pages.length,
    rendered: { available: true, rendered: [drawn('/'), drawn('/price')] } });
  assert.deepEqual(rows(audit, 'heading-h1-structure').map(row => row.url), []);
  assert.deepEqual(rows(audit, 'internal-links-healthy').map(row => row.url), []);
  // /faq was not drawn, and the drawn pages showed headings their HTML lacks: no verdict from the HTML alone.
  assert.deepEqual(audit.anomalies.filter(row => row.review_note === 'screen_unconfirmed').map(row => [row.check_id, row.url]),
    [['heading-h1-structure', origin + '/faq']]);
  // Precedent: on a site whose drawn pages match their HTML, an undrawn page without an H1 stays on the fix list.
  const plain = [page('/', '<html><head><title>Shop</title></head><body><h1>Shop</h1><p>' + text + '</p></body></html>', { depth: 0 }),
    page('/about', '<html><head><title>About</title></head><body><h2>About</h2><p>' + text + '</p></body></html>')];
  const kept = await runAllChecks({ pages: plain, config, rendered: drawnAsServed(plain.slice(0, 1)) });
  assert.deepEqual(rows(kept, 'heading-h1-structure').map(row => row.url), [origin + '/about']);
});

test('an article node that names another page asks no dates of this page; this page\'s own article still does', async () => {
  const { articleDateIssues } = await import('../src/checks/page-signals.mjs');
  const ld = node => '<script type="application/ld+json">' + JSON.stringify({ '@context': 'https://schema.org', ...node }) + '</script>';
  const cited = ld({ '@type': 'NewsArticle', headline: 'Visa rules', url: 'https://news.example/article/1', datePublished: '2025-01-02' });
  const list = ld({ '@type': 'ItemList', itemListElement: [{ '@type': 'Article', url: origin + '/guide/1', headline: 'One' }] });
  assert.equal(articleDateIssues(cited + list, Date.now(), origin + '/guide').articles, 0);
  const own = ld({ '@type': 'Article', url: origin + '/guide/1', datePublished: '2025-01-02' });
  assert.deepEqual(articleDateIssues(own, Date.now(), origin + '/guide/1').issues.map(issue => issue.reason), ['date_modified_missing']);
});

test('a code letter in a title is not a repeated keyword; a word said three times still is', async () => {
  const titled = title => page('/', doc('<title>' + title + '</title>', '<h1>Visa</h1><p>' + text + '</p>'), { depth: 0 });
  const audit = await runAllChecks({ pages: [titled('D-2·D-4·D-10 비자 연장 | 행정사')], config });
  assert.deepEqual(rows(audit, 'title-present-unique'), []);
  const stuffed = await runAllChecks({ pages: [titled('필라테스 강남 필라테스 수업 필라테스')], config });
  assert.equal(rows(stuffed, 'title-present-unique')[0]?.reason, 'title_word_repeated');
});

test('a site whose pages share one HTML gets no one-address canonical to paste; each page is told to carry its own', () => {
  const shell = '<html><head><title>Clean</title><script src="/app.js"></script></head><body><div id="root"></div></body></html>';
  const pages = ['/', '/price', '/faq'].map(path => ({ ...page(path, shell), decoded_sha256: sha256(shell) }));
  const checks = pages.map(item => ({ check_id: 'canonical-consistent', status: 'fail', reason: 'canonical_missing', url: item.url, normalized_url: item.url }));
  const report = buildReportJson({ target: { url: origin + '/', class: 'production' }, pages, checks,
    scores: { clusters: [{ id: 'c1', check_id: 'canonical-consistent', affected_urls: pages.map(item => item.url) }] } });
  const cluster = report.clusters.find(item => item.check_id === 'canonical-consistent');
  assert.equal(cluster.shared_shell, true);
  assert.doesNotMatch(fixExample('canonical-consistent', 'ko', { page: cluster.example_url, sharedShell: true }), /<link/);
});

// 16th batch causes.
test('robots.txt that blocks only a page\'s stylesheets names that line, not a made-up line for the page; a page block names its own line', () => {
  const resources = (rules, html) => ({ ...page('/bbs/board.php?bo_table=a', html), robots: rules });
  const html = '<html><head><title>Board</title><link rel="stylesheet" href="/skin/board/basic/style.css"></head><body><h1>Board</h1><p>' + text + '</p></body></html>';
  return runAllChecks({ pages: [resources(null, html)], config, robots: { status: 200, url: origin + '/robots.txt', text: 'User-agent: *\nDisallow: /skin/\n' } }).then(audit => {
    const row = rows(audit, 'robots-allow-naver')[0];
    assert.equal(row?.reason, 'robots_resources_blocked');
    assert.deepEqual(row.evidence.blocked_rules, ['/skin/']);
    const report = buildReportJson({ target: { url: origin + '/', class: 'production' }, pages: [resources(null, html)], checks: audit.checks,
      scores: { clusters: [{ id: 'c1', check_id: 'robots-allow-naver', affected_urls: [row.url] }] } });
    const cluster = report.clusters[0];
    const example = fixExample('robots-allow-naver', 'ko', { page: cluster.example_url, robotsRules: cluster.robots_rules, robotsResourcesOnly: cluster.robots_resources_only });
    assert.match(example, /Disallow: \/skin\//);
    assert.doesNotMatch(example, /Disallow: \/bbs/);
    assert.match(fixExample('robots-allow-google', 'ko', { page: origin + '/admin', robotsRules: ['/admin'] }), /이 페이지를 막는 줄\(Disallow: \/admin\)/);
  });
});

test('a removed post that answers 200 with only an alert is no page to give a heading; the link to it is the finding', async () => {
  const notice = '<html><head><title>오류안내 페이지 | Shop</title></head><body><script>alert("글이 존재하지 않습니다.\\n\\n글이 삭제되었거나 이동된 경우입니다.");' +
    'document.location.replace("' + origin + '/bbs/board.php?bo_table=news");</script><noscript><h1>다음 항목에 오류가 있습니다.</h1><p>글이 존재하지 않습니다.</p></noscript></body></html>';
  const login = '<html><head><title>Shop</title></head><body><script>alert("회원만 접근하실 수 있습니다.");document.location.replace("/login");</script></body></html>';
  const home = page('/', '<html><head><title>Shop</title></head><body><h1>Shop</h1><p>' + text + '</p><a href="/post/2">창업 바로가기</a><a href="/write">글쓰기</a></body></html>', { depth: 0 });
  const audit = await runAllChecks({ pages: [home, page('/post/2', notice), page('/write', login)], config });
  assert.deepEqual(rows(audit, 'heading-h1-structure').map(row => row.url), []);
  const links = rows(audit, 'internal-links-healthy');
  assert.deepEqual(links.map(row => row.url), [origin + '/']);
  assert.deepEqual(links[0].evidence.issues.map(issue => [issue.reason, issue.href]), [['removed_post_link', origin + '/post/2']]);
});

test('a canonical example names a page whose own tag points home, not the home page that opens at www and bare', () => {
  const pages = [page('/', '<p>home</p>'), page('/board?id=1', '<p>one</p>')];
  const checks = [{ check_id: 'canonical-consistent', status: 'fail', reason: 'host_duplicate', url: origin + '/', normalized_url: origin + '/', evidence: { duplicate_url: 'https://www.shop.example/' } },
    { check_id: 'canonical-consistent', status: 'fail', reason: 'canonical_to_home', url: origin + '/board?id=1', normalized_url: origin + '/board?id=1' }];
  const report = buildReportJson({ target: { url: origin + '/', class: 'production' }, pages, checks,
    scores: { clusters: [{ id: 'c1', check_id: 'canonical-consistent', affected_urls: [origin + '/', origin + '/board?id=1'] }] } });
  assert.equal(report.clusters[0].example_url, origin + '/board?id=1');
  assert.match(report.clusters[0].summary_ko, /1개의 canonical이 홈 주소를 가리킵니다/);
});

test('a booking form reached with a date filled in is one form, not pages sharing a title; two boards with one title still are', async () => {
  const form = '<html><head><title>예약 | Shop</title></head><body><h1>예약</h1><form action="/write_update"><input name="name"><input name="tel" type="tel"><select name="room"></select></form></body></html>';
  const days = ['2026-12-27', '2026-12-28', '2026-12-29'].map(day => page('/write?board=reservation&select=' + day, form));
  const audit = await runAllChecks({ pages: [page('/', '<html><head><title>Shop</title></head><body><h1>Shop</h1><p>' + text + '</p></body></html>', { depth: 0 }), ...days], config });
  assert.deepEqual(rows(audit, 'title-present-unique'), []);
  const board = title => '<html><head><title>' + title + '</title></head><body><h1>Board</h1><p>' + text + '</p></body></html>';
  const boards = await runAllChecks({ pages: [page('/board?t=54', board('소개 | Shop')), page('/board?t=60', board('소개 | Shop').replace('Board', 'Other'))], config });
  assert.equal(rows(boards, 'title-present-unique').length, 2);
});

test('an article missing only dateModified is one to check by eye; one missing datePublished stays a finding', async () => {
  const ld = node => '<script type="application/ld+json">' + JSON.stringify({ '@context': 'https://schema.org', '@type': 'Article', ...node }) + '</script>';
  const article = (path, node) => page(path, '<html><head><title>' + path + '</title>' + ld({ url: origin + path, ...node }) + '</head><body><h1>Post</h1><p>' + text + '</p></body></html>');
  const audit = await runAllChecks({ pages: [article('/a', { datePublished: '2025-01-02' }), article('/b', { dateModified: '2025-01-02' })], config });
  assert.deepEqual(rows(audit, 'content-dates-present').map(row => row.url), [origin + '/b']);
  assert.deepEqual(audit.anomalies.filter(row => row.check_id === 'content-dates-present').map(row => row.url), [origin + '/a']);
});

test('contact paths count what the drawn page shows; an undrawn script page is not counted as having no way in', async () => {
  const { contactPathsOf } = await import('../src/contact.mjs');
  const { contactLines } = await import('../src/report/terminal.mjs');
  const shell = '<html><head><title>Garage</title><script src="/app.js"></script></head><body><div id="root"></div></body></html>';
  const pages = [page('/', shell), page('/about', shell)];
  const drawn = contactPathsOf(pages, [], { rendered: [{ url: origin + '/', rendered_html: '<body><a href="tel:0507-1368-8195">전화</a></body>' }] });
  assert.equal(drawn.counts.phone, 1);
  assert.deepEqual(drawn.start_page, ['phone']);
  const line = contactLines(contactPathsOf(pages, [], null), 'ko')[0];
  assert.doesNotMatch(line, /연락할 길을 찾지 못했습니다/);
  // Precedent: plain HTML pages with no way in still say so.
  const plain = contactPathsOf([page('/', '<html><body><h1>Shop</h1><p>' + text + '</p></body></html>')]);
  assert.match(contactLines(plain, 'ko')[0], /연락할 길을 찾지 못했습니다/);
});

// AV (18th batch, curblhouse): a page that never closes <head> still shows its body text. Before the fix every page of
// such a site read as empty, which raised a false render-content-loss finding and skipped the AI check.
test('an unclosed head does not hide the body', async () => {
  const { visibleText } = await import('../src/html.mjs');
  const open = '<html><head><title>T</title><meta charset="utf-8"><body><h1>커튼 시공 사례</h1><p>오창 아파트 거실</p></body></html>';
  const closed = '<html><head><title>T</title></head><body><h1>커튼 시공 사례</h1><p>오창 아파트 거실</p></body></html>';
  assert.match(visibleText(open), /커튼 시공 사례.*오창 아파트 거실/s);
  assert.equal(visibleText(open).trim(), visibleText(closed).trim());
  // Head content itself (title, style) stays out of the body text.
  assert.doesNotMatch(visibleText('<head><style>.x{}</style><body>본문</body>'), /\.x\{\}/);
});
