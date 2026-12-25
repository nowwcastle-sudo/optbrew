import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sha256 } from '../src/cas.mjs';
import { runAllChecks } from '../src/checks/index.mjs';
import {
  articleDateIssues, imagesWithoutAlt, insecureIssue, languageIssue, sitemapLastmodIssue, snippetDirectives, viewportIssue,
} from '../src/checks/page-signals.mjs';
import { renderChecks } from '../src/checks/render-perf.mjs';
import { applyFindingGate } from '../src/checks/finding-gate.mjs';

const origin = 'https://example.kr';
const page = (path, html, extra = {}) => ({
  url: origin + path, normalized_url: origin + path, final_url: origin + path, status: 200,
  headers: { 'content-type': 'text/html' }, html, decoded_sha256: sha256(html), ...extra,
});
const korean = '장기요양 주야간보호 센터는 어르신이 낮 동안 안전하게 머무르며 식사와 프로그램을 받는 곳입니다. '.repeat(6);
const article = fields => '<script type="application/ld+json">' + JSON.stringify({ '@type': 'BlogPosting', ...fields }) + '</script>';
const NEW_CHECKS = ['ai-snippet-allowed', 'content-dates-present', 'images-alt-present', 'mobile-viewport', 'https-secure',
  'html-lang-declared', 'sitemap-lastmod'];

test('a correct Korean page with a dated sitemap passes every new page check', async () => {
  // Shaped like youthdc.com: decorative alt="", zoom allowed, Article dated, lastmod on every URL.
  const html = '<html lang="ko"><head><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="robots" content="index, follow, max-snippet:-1">' +
    article({ datePublished: '2026-11-02', dateModified: '2026-12-01T09:00:00+09:00' }) +
    '<link rel="stylesheet" href="https://cdn.example.kr/a.css"></head><body><h1>주야간보호</h1>' +
    '<img src="/logo.png" alt="더청춘"><img src="/line.png" alt=""><img src="/px.gif" width="1" height="1">' +
    '<p>' + korean + '</p></body></html>';
  const sitemaps = [{ url: origin + '/sitemap.xml', status: 200, valid: true, lastmod: { urls: 8, dated: 8, distinct: 5 } }];
  const audit = await runAllChecks({ pages: [page('/', html)], sitemaps, config: { checks: {} } });
  for (const id of NEW_CHECKS) {
    const rows = audit.checks.filter(row => row.check_id === id);
    assert.ok(rows.length, id + ' ran');
    assert.ok(rows.every(row => row.status === 'pass'), id + ' passed: ' + JSON.stringify(rows.map(row => row.reason)));
  }
});

test('snippet controls: nosnippet and max-snippet:0 block quoting, a tiny limit is a lesser issue', () => {
  assert.deepEqual(snippetDirectives(page('/', '<meta name="robots" content="nosnippet">')), { nosnippet: true, maxSnippet: null });
  assert.equal(snippetDirectives(page('/', '', { headers: { 'X-Robots-Tag': 'max-snippet:0' } })).maxSnippet, 0);
  assert.equal(snippetDirectives(page('/', '<meta name="googlebot" content="max-snippet:20">')).maxSnippet, 20);
  // "nosnippet" inside another token (data-nosnippet is an attribute, not a directive) is not a block.
  assert.equal(snippetDirectives(page('/', '<meta name="robots" content="index, follow">')).nosnippet, false);
});

test('article dates: missing, unparseable, future and reversed dates are each reported', () => {
  const now = Date.parse('2026-12-25T00:00:00Z');
  const reasons = fields => articleDateIssues(article(fields), now).issues.map(issue => issue.reason);
  assert.deepEqual(reasons({ datePublished: '2026-01-01' }), ['date_modified_missing']);
  assert.deepEqual(reasons({ dateModified: '2026-01-01' }), ['date_published_missing']);
  assert.deepEqual(reasons({ datePublished: '2026년 1월 1일', dateModified: '2026-01-02' }), ['date_unparseable']);
  assert.deepEqual(reasons({ datePublished: '2026-01-01', dateModified: '2027-03-01' }), ['date_in_future']);
  assert.deepEqual(reasons({ datePublished: '2026-05-01', dateModified: '2026-01-01' }), ['date_modified_before_published']);
  // An Organization or WebPage node is not dated content.
  assert.equal(articleDateIssues('<script type="application/ld+json">{"@type":"Organization"}</script>', now).articles, 0);
});

test('images: only a missing alt attribute fails, hidden and tracking images are skipped', () => {
  assert.deepEqual(imagesWithoutAlt('<img src="/a.png"><img src="/b.png" alt=""><img src="/c.png" aria-hidden="true">' +
    '<img src="/d.png" role="presentation"><img src="/e.gif" width="1">'), ['/a.png']);
});

test('viewport: missing, fixed width and blocked zoom are told apart', () => {
  assert.equal(viewportIssue('<p>x</p>').reason, 'viewport_missing');
  assert.equal(viewportIssue('<meta name="viewport" content="width=1024">').reason, 'viewport_not_device_width');
  assert.equal(viewportIssue('<meta name="viewport" content="width=device-width, user-scalable=no">').reason, 'viewport_zoom_disabled');
  assert.equal(viewportIssue('<meta name="viewport" content="width=device-width, maximum-scale=1">').reason, 'viewport_zoom_disabled');
  assert.equal(viewportIssue('<meta name="viewport" content="width=device-width, maximum-scale=5">'), null);
  // A desktop page with a separate m. site: undeclared is a lesser issue, declared with rel=alternate media passes.
  const desktop = '<a href="https://m.example.kr/news">모바일</a>';
  assert.equal(viewportIssue(desktop, 'https://www.example.kr/').reason, 'mobile_site_not_declared');
  assert.equal(viewportIssue(desktop + '<link rel="alternate" media="only screen and (max-width: 640px)" href="https://m.example.kr/">',
    'https://www.example.kr/'), null);
});

test('https: a plain-http page and http resources on an https page fail; links to http sites do not', () => {
  assert.equal(insecureIssue(page('/', '', { final_url: 'http://example.kr/' })).reason, 'page_not_https');
  const mixed = insecureIssue(page('/', '<img src="http://img.example.kr/a.png"><a href="http://law.go.kr/">법령</a>'));
  assert.deepEqual(mixed.resources, ['http://img.example.kr/a.png']);
  assert.equal(insecureIssue(page('/', '<a href="http://law.go.kr/">법령</a>')), null);
});

test('lang: missing, invalid and plainly wrong languages fail; short or mixed pages are not judged', () => {
  assert.equal(languageIssue('<html><p>x</p></html>').reason, 'html_lang_missing');
  assert.equal(languageIssue('<html lang="ko_KR"><p>x</p></html>').reason, 'html_lang_invalid');
  assert.equal(languageIssue('<html lang="en"><p>' + korean + '</p></html>').reason, 'html_lang_mismatch');
  assert.equal(languageIssue('<html lang="en"><p>짧은 한국어 글</p></html>'), null);
  assert.equal(languageIssue('<html lang="ko-KR"><p>' + korean + '</p></html>'), null);
});

test('sitemap lastmod: mostly undated or all one build time fails; small sitemaps are not judged', () => {
  const map = lastmod => [{ valid: true, lastmod }];
  assert.equal(sitemapLastmodIssue(map({ urls: 33, dated: 2, distinct: 2 })).reason, 'sitemap_lastmod_missing');
  assert.equal(sitemapLastmodIssue(map({ urls: 10, dated: 10, distinct: 1 })).reason, 'sitemap_lastmod_identical');
  assert.equal(sitemapLastmodIssue(map({ urls: 3, dated: 0, distinct: 0 })), null);
  assert.equal(sitemapLastmodIssue(map({ urls: 10, dated: 9, distinct: 4 })).status, 'pass');
});

test('sitemap lastmod advice matches why it failed: mostly empty is not told about one build time', async () => {
  const { reasonSummary } = await import('../src/report/json.mjs');
  const row = issue => [{ check_id: 'sitemap-lastmod', status: 'fail', reason: issue.reason, evidence: { urls: issue.urls, dated: issue.dated } }];
  const missing = reasonSummary(row(sitemapLastmodIssue(map35())), 'sitemap-lastmod', 'ko');
  assert.match(missing, /35개 중 4개에만/);
  assert.doesNotMatch(missing, /같은 수정일|배포 시각/);
  assert.match(reasonSummary(row(sitemapLastmodIssue([{ valid: true, lastmod: { urls: 10, dated: 10, distinct: 1 } }])), 'sitemap-lastmod', 'ko'), /같은 수정일/);
});
const map35 = () => [{ valid: true, lastmod: { urls: 35, dated: 4, distinct: 4 } }];

test('LCP image: lazy loading the largest painted image fails, an eager one passes, a text LCP is not judged', () => {
  const pages = [page('/a', '<p>a</p>'), page('/b', '<p>b</p>'), page('/c', '<p>c</p>')];
  const record = (path, lcp_element) => ({ url: origin + path, renderedChars: 10, rawChars: 10, lcp_element });
  const { checks } = renderChecks({ pages, rendered: { available: true, rendered: [
    record('/a', { tag: 'img', loading: 'lazy', src: origin + '/hero.jpg', fetchpriority: null }),
    record('/b', { tag: 'img', loading: 'eager', src: origin + '/hero.jpg' }),
    record('/c', { tag: 'h1' }),
  ] } });
  const lcp = checks.filter(row => row.check_id === 'lcp-image-eager');
  assert.deepEqual(lcp.map(row => [row.url, row.status, row.reason ?? null]),
    [[origin + '/a', 'fail', 'lcp_image_lazy'], [origin + '/b', 'pass', null]]);
});

test('broken image: an image the site answers with an error fails (P1 in the first screen); a page without one passes', () => {
  const pages = [page('/a', '<p>a</p>'), page('/b', '<p>b</p>'), page('/c', '<p>c</p>')];
  const record = (path, broken_images) => ({ url: origin + path, renderedChars: 10, rawChars: 10, broken_images });
  const { checks } = renderChecks({ pages, rendered: { available: true, rendered: [
    record('/a', [{ src: origin + '/hero.jpg', status: 404, first_screen: true }]),
    record('/b', [{ src: origin + '/footer.png', status: 404, first_screen: false }]),
    record('/c', []),
  ] } });
  const rows = checks.filter(row => row.check_id === 'images-load');
  assert.deepEqual(rows.map(row => [row.url, row.status, row.severity]),
    [[origin + '/a', 'fail', 'P1'], [origin + '/b', 'fail', 'P2'], [origin + '/c', 'pass', undefined]]);
});

test('a lazy picture only a little larger than the text drawn without the site\'s fonts is one to check by eye; a far larger one stays a finding', () => {
  const pages = [page('/a', '<p>a</p>'), page('/b', '<p>b</p>')];
  const record = (path, size, text_size) => ({ url: origin + path, renderedChars: 10, rawChars: 10, unloaded_styles: 2,
    lcp_element: { tag: 'img', loading: 'lazy', src: origin + '/hero.jpg', fetchpriority: null, size, text_size } });
  const { checks } = renderChecks({ pages, rendered: { available: true, rendered: [record('/a', 105000, 99000), record('/b', 158000, 68000)] } });
  const { checks: kept, review } = applyFindingGate(checks, pages);
  assert.deepEqual(review.filter(row => row.check_id === 'lcp-image-eager').map(row => row.url), [origin + '/a']);
  assert.deepEqual(kept.filter(row => row.check_id === 'lcp-image-eager' && row.status === 'fail').map(row => row.url), [origin + '/b']);
});
