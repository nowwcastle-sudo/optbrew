// Causes found on the 20th batch of unseen sites (2026-12-26). Each test pins one cause and keeps the true finding.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sha256 } from '../src/cas.mjs';
import { runAllChecks } from '../src/checks/index.mjs';
import { crawlSite } from '../src/crawl.mjs';
import { extractAiMarkdown, visibleText } from '../src/html.mjs';
import { resolveStreamed, seenText } from '../src/page-text.mjs';
import { demoteWeakRules } from '../src/checks/weak-rules.mjs';
import { platformSteps } from '../src/platform.mjs';
import { assertAllowedUrl, createScope } from '../src/scope.mjs';
import { drawnAsServed } from './helpers/drawn.mjs';
import { createTransport } from '../src/transport.mjs';

const origin = 'https://shop.example';
const page = (path, html, extra = {}) => ({ url: origin + path, normalized_url: origin + path, status: 200,
  headers: { 'content-type': 'text/html' }, html, decoded_sha256: sha256(html), depth: 1, ...extra });
const config = { url: origin + '/', engines: ['google', 'naver', 'ai'], goals: ['conversion'], offline: true };
const rows = (audit, id) => audit.checks.filter(row => row.check_id === id && row.status === 'fail');
const text = 'Grounded content about the shop, its prices and opening hours. '.repeat(10);
const doc = (title, body, head = '') => '<html><head><title>' + title + '</title>' + head + '</head><body><h1>' + title + '</h1>' +
  body + '</body></html>';

test('a streamed part (React hidden div S:0) is read where its placeholder stands, as a visitor sees it', () => {
  const html = '<html><body><main><h1>Bag repair</h1><!--$?--><template id="B:0"></template><p>Loading…</p><!--/$-->' +
    '<p>Price list</p></main><div hidden id="S:0"><section><h2>Reviews</h2><p>Fixed my strap in two days.</p></section></div></body></html>';
  const seen = visibleText(resolveStreamed(html));
  assert.ok(seen.includes('Fixed my strap in two days.'));
  assert.ok(seen.indexOf('Reviews') < seen.indexOf('Price list'), 'the part sits at its placeholder, before what follows it');
  assert.ok(!seen.includes('Loading'));
  // A page with nothing streamed is unchanged.
  const plain = '<html><body><p>Plain</p><div hidden>secret</div></body></html>';
  assert.equal(resolveStreamed(plain), plain);
});

test('a list of content links inside the main area is page content; the site menu outside it is not', () => {
  const html = '<html><body><nav><a href="/">Home</a><a href="/contact">Contact us now</a></nav><main><h1>Lawyers</h1>' +
    '<nav class="spoke-list"><a href="/divorce">Divorce property division guide</a></nav></main><footer>Footer line</footer></body></html>';
  const markdown = extractAiMarkdown(html);
  assert.match(markdown, /Divorce property division guide/);
  assert.doesNotMatch(markdown, /Contact us now/);
  assert.doesNotMatch(markdown, /Footer line/);
});

test('the text a check reads is the drawn page when scripts build it; a page thin in the browser too stays thin', async () => {
  const shell = doc('App', '<div id="root"></div><script src="/app.js"></script>');
  const pages = [page('/', doc('Shop', '<p>' + text + '</p><a href="/spa">spa</a><a href="/thin">thin</a>'), { depth: 0 }),
    page('/spa', shell), page('/thin', doc('Thin', '<p>Short.</p>'))];
  const drawnSpa = doc('App', '<div id="root"><p>' + text + '</p></div>');
  const rendered = { available: true, reason: null, rendered: [
    { url: origin + '/', rendered_html: pages[0].html, rendered_links: [] },
    { url: origin + '/spa', rendered_html: drawnSpa, rendered_links: [] },
    { url: origin + '/thin', rendered_html: pages[2].html, rendered_links: [] }] };
  assert.ok(seenText(pages[1], rendered.rendered[1]).includes('opening hours'));
  const audit = await runAllChecks({ pages, config, rendered });
  const thin = audit.anomalies.filter(row => row.reason === 'thin_page').map(row => row.url);
  assert.ok(!thin.includes(origin + '/spa'));
  assert.ok(thin.includes(origin + '/thin'));
});

test('a picture that does not load gets no alt-text step; a missing alt text still does', () => {
  const platform = { id: 'imweb' };
  assert.equal(platformSteps(platform, 'images-load'), null);
  assert.ok(platformSteps(platform, 'images-alt-present'));
});

test('a start page that moves to the mobile site (m.) stays in scope; another site does not', () => {
  const scope = createScope('production', { startUrl: 'https://yetgan.example/' });
  assert.equal(assertAllowedUrl('https://m.yetgan.example/', scope).host, 'm.yetgan.example');
  assert.equal(assertAllowedUrl('https://www.yetgan.example/a', scope).host, 'www.yetgan.example');
  assert.throws(() => assertAllowedUrl('https://other.example/', scope));
  assert.throws(() => assertAllowedUrl('https://shop.yetgan.example/', scope));
});

test('an RSS feed given as the sitemap lists the site pages', async () => {
  const startUrl = 'https://blog.example/';
  const rss = '<?xml version="1.0"?><rss version="2.0"><channel><title>B</title><link>https://blog.example/</link>' +
    '<item><title>One</title><link>https://blog.example/posts/one</link></item>' +
    '<item><title>Two</title><link>https://blog.example/posts/two</link></item></channel></rss>';
  const transport = { ...createTransport(), async request(url) {
    if (url.pathname === '/robots.txt') return { status: 200, headers: {}, body: Buffer.from('User-agent: *\nAllow: /\nSitemap: https://blog.example/rss') };
    if (url.pathname === '/rss') return { status: 200, headers: { 'content-type': 'application/rss+xml' }, body: Buffer.from(rss) };
    if (url.pathname === '/sitemap.xml') return { status: 404, headers: {}, body: Buffer.alloc(0) };
    return { status: 200, headers: { 'content-type': 'text/html' }, body: Buffer.from('<title>' + url.pathname + '</title><p>post</p>') };
  } };
  const result = await crawlSite({ startUrl, scope: createScope('production', { startUrl }), transport, fresh: true,
    resolve: async () => ['8.8.4.4'] });
  const feed = result.sitemaps.find(sitemap => sitemap.url.endsWith('/rss'));
  assert.equal(feed.valid, true);
  assert.equal(feed.feed, true);
  const urls = result.pages.map(row => row.url);
  assert.ok(urls.includes('https://blog.example/posts/one') && urls.includes('https://blog.example/posts/two'));
});

test('a sitemap page linked under another address of the same document is not an orphan; an unlinked one is', async () => {
  const body = '<p>' + text + '</p>';
  const pages = [
    page('/', doc('Shop', body + '<a href="/jang">Jang</a><a href="/blog/index.html">Blog</a>'), { depth: 0 }),
    page('/jang', doc('Jang', body + 'jang', '<link rel="canonical" href="' + origin + '/jang.html">')),
    page('/jang.html', doc('Jang', body + 'jang', '<link rel="canonical" href="' + origin + '/jang.html">'), { from_sitemap: true }),
    page('/blog/index.html', doc('Blog', body + 'blog')),
    page('/blog/', doc('Blog', body + 'blog'), { from_sitemap: true }),
    page('/hidden', doc('Hidden', body + 'hidden'), { from_sitemap: true })];
  const audit = await runAllChecks({ pages, config, discoveredCount: pages.length, rendered: drawnAsServed(pages) });
  const orphans = rows(audit, 'internal-links-healthy').filter(row => row.reason === 'orphan_sitemap_page').map(row => row.url);
  assert.deepEqual(orphans, [origin + '/hidden']);
});

test('a sign-in page with its return address and a post in comment mode count once; two posts with one title still clash', async () => {
  // The form carries the return address back, so each copy differs a little, as the 20th batch's susun pages did.
  const login = back => doc('Login', '<form action="/bbs/login_check.php"><input type="hidden" name="url" value="' + back + '">' +
    '<input name="mb_id"><input type="password" name="mb_password"></form><p>' + text + '</p>');
  const post = (n, extra = '') => doc('Notice', '<p>' + text + n + '</p>' + extra);
  const pages = [page('/', doc('Home', '<p>' + text + 'home</p>'), { depth: 0 }),
    page('/bbs/login.php', login('')), page('/bbs/login.php?url=%2Fshop%2F', login('/shop/')), page('/bbs/login.php?url=%2Fabout', login('/about')),
    page('/bbs/board.php?bo_table=gallery&wr_id=10', post('ten')),
    page('/bbs/board.php?bo_table=gallery&wr_id=10&w=c&c_id=11', post('ten', '<form><textarea name="wr_content"></textarea></form>'))];
  const audit = await runAllChecks({ pages, config });
  assert.equal(rows(audit, 'title-present-unique').filter(row => row.reason === 'title_duplicate').length, 0);
  const second = await runAllChecks({ pages: [...pages, page('/bbs/board.php?bo_table=gallery&wr_id=20', post('twenty'))], config });
  assert.ok(rows(second, 'title-present-unique').some(row => row.reason === 'title_duplicate' && row.url.endsWith('wr_id=20')));
  // A return address on a page that is not a sign-in form is a different page.
  const other = await runAllChecks({ pages: [page('/', doc('Home', '<p>' + text + 'home</p>'), { depth: 0 }),
    page('/go?url=a', doc('Go', '<p>' + text + 'a</p>')), page('/go?url=b', doc('Go', '<p>' + text + 'b</p>'))], config });
  assert.equal(rows(other, 'title-present-unique').filter(row => row.reason === 'title_duplicate').length, 2);
});

test('without a second check, a finding of a rule often wrong moves to the check-by-eye list; a P0 and a reliable rule stay', () => {
  const row = (check_id, severity) => ({ check_id, severity, status: 'fail', reason: 'r', url: origin + '/', normalized_url: origin + '/' });
  const { checks, anomalies, moved } = demoteWeakRules([row('title-present-unique', 'P1'), row('http-status-ok', 'P0'),
    row('https-secure', 'P1'), { ...row('internal-links-healthy', 'P2'), status: 'pass' }]);
  assert.equal(moved, 1);
  assert.deepEqual(checks.filter(item => item.status === 'fail').map(item => item.check_id), ['http-status-ok', 'https-secure']);
  assert.equal(anomalies[0].review_note, 'weak_rule');
});
