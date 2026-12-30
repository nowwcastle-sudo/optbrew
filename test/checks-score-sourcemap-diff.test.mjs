import { reasonSummary } from '../src/report/json.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { drawnAsServed } from './helpers/drawn.mjs';
import { crc32, deflateRawSync } from 'node:zlib';
import { createCas, sha256 } from '../src/cas.mjs';
import { CHECK_CATALOG, runAllChecks } from '../src/checks/index.mjs';
import { computeSiteChrome } from '../src/checks/facts-sieve.mjs';
import { regionBlocked } from '../src/checks/crawl-index.mjs';
import { batchPrompt } from '../src/judge-runner.mjs';
import { evalRobots, evaluateRobotsMatrix, parseRobotsDoc } from '../src/checks/robots.mjs';
import { clusterPages } from '../src/cluster.mjs';
import { runCompetitorBenchmark } from '../src/competitor.mjs';
import { compareReports, createBaseline, evaluateCiGate } from '../src/diff.mjs';
import { fetchGoogleFieldData } from '../src/field-google.mjs';
import {
  alternateLinks, anchorTexts, buildPagePreviews, canonicalLink, decodeEntities, extractAiMarkdown,
  headingOutline, jsonLdBlocks, metaTags, stripInert, visibleText, visitAnchorLinks,
} from '../src/html.mjs';
import { applyJudgeFile, buildJudgeQueue, EVALUATION_UNITS, settleCounters } from '../src/judge.mjs';
import { scoreAudit, SEVERITY_WEIGHTS } from '../src/score.mjs';
import { enrichSourceMap } from '../src/source-map.mjs';

const origin = 'https://audit.example';
const absolute = path => origin + path;
const page = (path, html, extra = {}) => ({
  url: absolute(path), normalized_url: absolute(path), status: 200,
  headers: { 'content-type': 'text/html' }, html, decoded_sha256: sha256(html), ...extra,
});
const find = (audit, id, path) => audit.checks.find(row => row.check_id === id && (path == null || row.url === absolute(path)));
// A noindex finding put to the owner as a question: on the check-by-eye list, not the fix list.
const asked = (audit, path) => find(audit, 'index-meta-noindex', path).status === 'pass' &&
  audit.anomalies.find(row => row.check_id === 'index-meta-noindex' && row.review && row.url === absolute(path));
const robots = text => ({ url: absolute('/robots.txt'), status: 200, text });
const defaults = { url: origin, engines: ['google', 'naver', 'ai'], goals: ['conversion'], offline: true };
const body = 'Grounded supporting content explains the product, its price and the published service terms. '.repeat(8);
const check = (check_id, severity, status, url = absolute('/'), plane = 'plane1') =>
  ({ check_id, severity, status, url, plane, applicable: true });

async function scratch(t) {
  const root = await mkdtemp(join(tmpdir(), 'optbrew-checks-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return root;
}

test('HTML extraction preserves metadata and text while dropping inert and hidden content', () => {
  const html = '<head><base href="/docs/"><title>Title &amp; proof</title><link rel=canonical href="https://audit.example/">' +
    '<link rel=alternate hreflang=ko-KR href="/ko"><meta name=description content="A &quot;description&quot;">' +
    '<script type="application/ld+json">{"name":"live"}</script></head>' +
    '<!-- <a href="/comment"> --><template><template><h1>nested</h1></template><div>inert</div></template>' +
    '<noscript><script type="application/ld+json">{"name":"ignored"}</script></noscript>' +
    '<nav>Nav item</nav><footer>Footer item</footer><aside>Aside item</aside>' +
    '<div role=navigation><div>Role item</div></div><div aria-hidden=true><h1>Hidden heading</h1></div>' +
    '<h1>Read <em>me</em></h1><p>First&nbsp;paragraph</p><a href="next?a=1&amp;b=2">Next <b>page</b></a>';
  assert.equal(decodeEntities('&copy; &#44032; &#x1f363; &bogus;'), '© 가 🍣 &bogus;');
  assert.doesNotMatch(stripInert(html), /inert|nested|ignored|comment|application\/ld\+json/);
  assert.equal(canonicalLink(html), absolute('/'));
  assert.deepEqual(alternateLinks(html, origin), [{ hreflang: 'ko-KR', href: '/ko', url: absolute('/ko') }]);
  assert.deepEqual(jsonLdBlocks(html), ['{"name":"live"}']);
  assert.deepEqual(metaTags(html).description, ['A "description"']);
  assert.deepEqual(headingOutline(html), [{ level: 1, text: 'Read me' }]);
  assert.equal(anchorTexts(html, origin)[0].url, absolute('/docs/next?a=1&b=2'));
  const visits = [];
  visitAnchorLinks(html, origin, (url, title) => visits.push([url, title]));
  assert.deepEqual(visits, [[absolute('/docs/next?a=1&b=2'), 'Next page']]);
  assert.match(visibleText(html), /Read me First paragraph/);
  assert.doesNotMatch(visibleText(html), /Hidden heading|Title & proof/);
  const markdown = extractAiMarkdown(html + '<ol start=3><li>First</li><li>Second</li></ol>' +
    '<table><tr><th>Key</th><th>Value</th></tr><tr><td>a</td><td>b</td></tr></table>' +
    '<pre><code>first\n  second\n\n\n  third</code></pre>');
  assert.match(markdown, /# Read me\n\nFirst paragraph/);
  assert.match(markdown, /3\. First\n4\. Second/);
  assert.match(markdown, /\| Key \| Value \|\n\| --- \| --- \|\n\| a \| b \|/);
  assert.match(markdown, /first\n  second\n\n\n  third/);
  assert.doesNotMatch(markdown, /(?:Nav|Aside|Footer|Role) item/);
  assert.match(extractAiMarkdown('<table><tr><th>A<th>B<tr><td>C<td>D</table>'), /\| A \| B \|\n\| --- \| --- \|\n\| C \| D \|/);
});

test('page previews enforce all truncation limits and disclose render loss', () => {
  const html = '<title>' + '가'.repeat(100) + '</title><meta name=description content="' + 'd'.repeat(180) +
    '"><meta property=og:image content=/img.png><p>' + '🍣'.repeat(4100) + '</p>';
  const p = buildPagePreviews(page('/', html, { rawChars: 4100, renderedChars: 8 }), origin);
  for (const [key, t, d] of [['google_serp', 60, 155], ['naver_serp', 38, 110], ['og_card', 45, 80]]) {
    assert.equal([...p[key].title].length, t);
    assert.equal(p[key].description.length, d);
    assert.match(p[key].description, /\.\.\.$/);
  }
  assert.equal(p.naver_serp.og_image, absolute('/img.png'));
  assert.equal(p.og_card.image, absolute('/img.png'));
  assert.equal([...p.ai_markdown.split('\n')[0]].length, 4000);
  assert.match(p.ai_markdown, /Truncated.*\n\n.*rendered content/s);
});

test('RFC 9309 matching merges exact agents, normalizes octets and permits ties', () => {
  const text = '\ufeffUser-agent: *\r\nDisallow: /all\r\n' +
    'User-agent: Googlebot\r\nDisallow: /private\r\nDisallow: /abc*xyz$\r\nDisallow: /caf%C3%A9x\r\nAllow: /café*\r\n' +
    'User-agent: googlebot\nAllow: /private\nDisallow: /two\nDisallow: /%2fv\n' +
    'User-agent: Yeti\nDisallow: /assets/\nUser-agent: OAI-SearchBot\nDisallow: /all\n' +
    'User-agent: PerplexityBot\nDisallow: /all\nUser-agent: Claude-SearchBot\nDisallow: /all\n' +
    'User-agent: GPTBot\nDisallow: /\nUser-agent: ClaudeBot\nDisallow: /\n' +
    'User-agent: Google-Extended\nDisallow: /\nUser-agent: CCBot\nDisallow: /\n' +
    'Sitemap: https://audit.example/sitemap.xml';
  const doc = parseRobotsDoc(text);
  assert.equal(evalRobots(doc, 'GOOGLEBOT/2.1', '/private').allowed, true);
  assert.equal(evalRobots(doc, 'googlebot', '/two').allowed, false);
  assert.equal(evalRobots(doc, 'googlebot', '/abcxyzxyz').allowed, false);
  assert.equal(evalRobots(doc, 'googlebot', '/abcxyz?p=1').allowed, true);
  assert.equal(evalRobots(doc, 'googlebot', '/caf%C3%A9x').allowed, false);
  assert.equal(evalRobots(doc, 'googlebot', '/%2Fv').allowed, false);
  assert.equal(evalRobots(doc, 'googlebot', '//v').allowed, true);
  assert.equal(evalRobots(doc, '*', '/robots.txt?test').allowed, true);
  assert.deepEqual(doc.sitemaps, [absolute('/sitemap.xml')]);
  const matrix = evaluateRobotsMatrix({ robotsText: text, url: absolute('/all'), resourceUrls: [
    '/assets/main.css?v=1', '/assets/app.mjs', '/assets/logo.png', 'https://outside.example/assets/other.js',
  ] });
  assert.equal(matrix.googlebot.allowed, true);
  assert.equal(matrix['*'].allowed, false);
  assert.deepEqual(matrix.yeti.blocked_resources, [absolute('/assets/main.css?v=1'), absolute('/assets/app.mjs')]);
  for (const bot of ['oai-searchbot', 'perplexitybot', 'claude-searchbot']) assert.equal(matrix[bot].allowed, false);
  for (const bot of ['gptbot', 'claudebot', 'google-extended', 'ccbot']) {
    assert.equal(matrix[bot].severity, 'info');
    assert.equal(matrix[bot].applicable, false);
  }
});

test('crawl checks use collection records, both indexing channels, resource robots and sitemap topology', async () => {
  const text = 'User-agent: Googlebot\nDisallow: /indexed\nUser-agent: Yeti\nDisallow: /assets\n' +
    'User-agent: Claude-SearchBot\nDisallow: /indexed\nUser-agent: GPTBot\nDisallow: /\nSitemap: ' + absolute('/sitemap.xml');
  const pages = [
    page('/', '<a href="/gone">broken</a><a href="javascript:goPage(\'/news\')">script</a><a href="javascript:void(0)" onclick="openMenu()">menu</a><a href="javascript:;">tab</a><a href="javascript:view.fnVcardDown(\'kim\',\'kim.vcf\')">vcard</a><a href="javascript:doImgPop(\'/upload/song.jpg\')">photo</a><a href="/unknown">not collected</a>'),
    page('/indexed', '<link rel=canonical href="' + absolute('/noindex') + '"><script src="/assets/site.js"></script>' +
      '<meta name=oai-searchbot content=nosourceinfo>', { redirect_chain: [{ from_url: absolute('/a'), to_url: absolute('/b') },
        { from_url: absolute('/b'), to_url: absolute('/indexed') }] }),
    page('/noindex', '<h1>page</h1>', { headers: { 'content-type': 'text/html', 'X-Robots-Tag': 'otherbot: none, googlebot: noindex' } }),
    page('/gone', '', { status: 404 }),
    page('/orphan', '<h1>Orphan sitemap page</h1>', { depth: 0 }),
    page('/offsite', '<link rel=canonical href="https://other.example/"><meta name=robots content=none>'),
    page('/relative', '<link rel=canonical href="/relative">'),
  ];
  const audit = await runAllChecks({ pages, skipped: [{ url: absolute('/loop'), reason: 'redirect limit exceeded' }],
    robots: robots(text), sitemaps: [{ url: absolute('/sitemap.xml'), status: 200, valid: false }], config: defaults,
    discoveredCount: pages.length + 1, rendered: drawnAsServed(pages) });
  assert.equal(find(audit, 'http-status-ok', '/gone').status, 'fail');
  assert.equal(find(audit, 'http-status-ok', '/loop').reason, 'fetch_failed');
  assert.equal(find(audit, 'redirect-chain-clean', '/loop').reason, 'redirect_loop');
  assert.equal(find(audit, 'redirect-chain-clean', '/indexed').reason, 'multiple_redirects');
  assert.equal(find(audit, 'robots-allow-google', '/indexed').status, 'fail');
  assert.deepEqual(find(audit, 'robots-allow-naver', '/indexed').evidence.blocked_resources, [absolute('/assets/site.js')]);
  // The page stays crawlable for Yeti; only a script is disallowed, so it is not a P0 block.
  assert.equal(find(audit, 'robots-allow-naver', '/indexed').reason, 'robots_resources_blocked');
  assert.equal(find(audit, 'robots-allow-naver', '/indexed').severity, 'P2');
  assert.deepEqual(find(audit, 'robots-allow-ai-search', '/indexed').evidence.blocked_agents, ['claude-searchbot']);
  assert.equal(find(audit, 'robots-has-sitemap').reason, 'sitemap_invalid');
  // The advice names the listed sitemap that does not open instead of asking for a new one.
  assert.match(reasonSummary(audit.checks, 'robots-has-sitemap', 'ko'), /robots\.txt에 적힌 사이트맵 중 열리지 않는 주소.*sitemap/);
  assert.equal(find(audit, 'index-meta-noindex', '/noindex').evidence.source, 'header');
  // A deeper page no sitemap lists: whether it is kept out on purpose is asked, not advised.
  assert.equal(asked(audit, '/offsite').review_note, 'noindex_intent');
  assert.equal(find(audit, 'index-meta-noindex', '/indexed').status, 'pass');
  assert(audit.checks.some(row => row.reason === 'nosourceinfo' && row.severity === 'info'));
  assert(audit.checks.some(row => row.reason === 'training_bot_disallowed' && row.severity === 'info'));
  assert.equal(find(audit, 'canonical-consistent', '/indexed').reason, 'canonical_noindex');
  assert.equal(find(audit, 'canonical-consistent', '/offsite').reason, 'canonical_cross_origin');
  assert.equal(find(audit, 'canonical-consistent', '/relative').reason, 'canonical_relative');
  assert.equal(find(audit, 'canonical-consistent', '/').reason, 'canonical_missing');
  assert.deepEqual(find(audit, 'internal-links-healthy', '/').evidence.issues.map(row => row.reason), ['broken_link', 'javascript_link']);
  assert.equal(find(audit, 'internal-links-healthy', '/orphan').reason, 'orphan_sitemap_page');
  // A capped crawl sample cannot show that no page links to a sitemap page.
  const sampled = await runAllChecks({ pages, robots: robots(text), config: defaults, discoveredCount: pages.length + 40 });
  assert.equal(find(sampled, 'internal-links-healthy', '/orphan').status, 'pass');
  const unavailable = await runAllChecks({ pages: [pages[0]], robots: { ...robots(''), status: 503 }, config: defaults });
  assert.equal(find(unavailable, 'robots-allow-google').reason, 'robots_unreachable');
});

test('content checks cover duplicates, repeated words, Naver tags, headings, hreflang and schema truth', async () => {
  const good = '<title>Unique result</title><meta name=description content="A different description">' +
    ['title', 'description', 'image', 'url', 'type'].map(key => '<meta property="og:' + key + '" content="value">').join('') +
    '<meta name=viewport content="width=device-width"><h1>Main</h1><h2>Section</h2>';
  const pages = [
    page('/', '<title>Duplicate title</title><meta name=description content="Duplicate title"><h1>First</h1><h4>Jump</h4>' +
      '<link rel=alternate hreflang="en_US" href="/gone"><link rel=alternate hreflang="en" href="/">'),
    page('/contact', '<title>Duplicate title</title><h1>One</h1><h1>Two</h1>'),
    page('/repeated', '<title>abc ABC abc</title><script type=application/ld+json>{invalid</script>'),
    page('/gone', '', { status: 410 }),
    page('/good', good + '<link rel=alternate hreflang="ko-KR" href="/good"><link rel=alternate hreflang=x-default href="/">'),
    page('/schema', '<p>Business type: Restaurant</p><p>Company name: Alpha Bakery</p><p>Phone: 02-1234-5678</p>' +
      '<p>Address: 100 Main Street</p><p>Price: $35</p><script type=application/ld+json>' +
      '{"@type":"Dentist","name":"Bravo Cafe","telephone":"02-4321-8765","address":{"streetAddress":"33 Side Street"},"price":"70"}</script>'),
  ];
  assert.equal(Object.keys(CHECK_CATALOG).length, 31);
  const audit = await runAllChecks({ pages, config: defaults });
  assert.equal(find(audit, 'title-present-unique', '/').reason, 'title_duplicate');
  assert.equal(find(audit, 'title-present-unique', '/repeated').reason, 'title_word_repeated');
  assert.equal(find(audit, 'title-present-unique', '/schema').reason, 'title_missing');
  assert.equal(find(audit, 'meta-description-valid', '/').reason, 'description_equals_title');
  assert.equal(find(audit, 'meta-description-valid', '/good').status, 'pass');
  assert.equal(find(audit, 'naver-og-complete', '/good').status, 'pass');
  assert.deepEqual(find(audit, 'naver-og-complete', '/').evidence.missing,
    ['og:title', 'og:description', 'og:image', 'og:url', 'og:type']);
  assert.equal(find(audit, 'mobile-viewport', '/').reason, 'viewport_missing');
  // A skipped level under an H1 is found, then moved to the check-by-eye list.
  assert.equal(find(audit, 'heading-h1-structure', '/').excluded_reason, 'heading_level_skipped');
  assert.equal(find(audit, 'heading-h1-structure', '/').reason, 'moved_to_review');
  assert.equal(find(audit, 'heading-h1-structure', '/contact').status, 'pass');
  assert.equal(find(audit, 'hreflang-valid', '/good').status, 'pass');
  assert.deepEqual(find(audit, 'hreflang-valid', '/').evidence.issues.map(row => row.reason),
    ['hreflang_invalid_tag', 'hreflang_broken_href']);
  assert.equal(find(audit, 'jsonld-valid-truth', '/repeated').reason, 'jsonld_syntax');
  assert.deepEqual(find(audit, 'jsonld-valid-truth', '/schema').evidence.issues.map(row => row.field),
    ['@type', 'name', 'telephone', 'address', 'price']);
  const naver = await runAllChecks({ pages, config: { ...defaults, only: 'naver', engines: ['google'] } });
  assert.deepEqual(naver.checks, []);
  const schema = await runAllChecks({ pages: [pages[0]], config: { ...defaults, only: ['schema'] } });
  assert.equal(schema.checks.length, 1);
  assert.equal(schema.checks[0].check_id, 'jsonld-valid-truth');
});

test('conversion accepts contact providers and actual input but excludes search forms', async () => {
  const routes = [
    ['<form role=search><input name=email></form>', 'fail'],
    ['<form><input name=q><input type=hidden name=session></form>', 'fail'],
    ['<form action=/search><input name=unexpected></form>', 'fail'],
    ['<form><input name=email type=email disabled><button>Send</button></form>', 'fail'],
    ['<form action=/contact method=post><textarea name=message></textarea></form>', 'pass'],
    ['<form><select name=service><option>Ask</option></select></form>', 'pass'],
    ['<a href="tel:0212345678">Call</a>', 'pass'],
    ['<a href="sms:+821012341234">Text</a>', 'pass'],
    ['<a href="mailto:help@example.com">Ask</a>', 'pass'],
    ['<p>02-1234-5678</p>', 'pass'],
    ['<a href="https://booking.naver.com/booking/42">Naver</a>', 'pass'],
    ['<a href="https://pf.kakao.com/_test/chat">Kakao</a>', 'pass'],
    ['<a href="https://talk.naver.com/example">Naver Talk</a>', 'pass'],
    ['<a href="https://calendly.com/booking">Calendar</a>', 'pass'],
    ['<a href="https://cal.com/booking">Calendar</a>', 'pass'],
    ['<a href="https://wa.me/821012341234">Chat</a>', 'pass'],
    ['<a href="/inquiry">Send</a>', 'pass'],
    ['<a href="https://cal.com.other.example/">Other site</a>', 'fail'],
  ];
  const pages = routes.map(([html], i) => page('/contact/' + i, html));
  const audit = await runAllChecks({ pages, config: { ...defaults, only: 'conversion' } });
  assert.deepEqual(audit.checks.map(row => row.status), routes.map(([, status]) => status));
  const noGoal = await runAllChecks({ pages, config: { ...defaults, only: 'conversion', goals: [] } });
  assert.deepEqual(noGoal.checks, []);
});

test('sieve tracks repeated chrome, date markers and majority findings without overwriting confirmation', async () => {
  const pages = [
    page('/', '<nav>Not in the AI view</nav><p>Shared chrome</p><p>Company name: Alpha Bakery</p><p>Phone: 02-1234-5678</p>' +
      '<p>Address: 100 Main Street</p><p>Founded in 2010</p><time datetime=2022-01-06>Then</time>' + body),
    page('/a', '<p>Shared chrome</p><p>Company name: Alpha Bakery</p><p>Phone: +82 2 1234 5678</p>' + body),
    page('/b', '<p>Company name: Bravo Cafe</p><p>Address: 200 Side Street</p><footer>© 2012–2026</footer>'),
  ];
  const empty = computeSiteChrome(pages.slice(0, 2));
  assert.equal(empty.chromeLines.size, 0);
  const confirmed_facts = Object.freeze({ name: 'Charlie Coffee', phone: '02-1234-5678', founded: '2010' });
  const audit = await runAllChecks({ pages, config: { ...defaults, only: 'facts', currentYear: 2026, confirmed_facts } });
  assert(audit.siteChrome.has('Shared chrome'));
  assert.equal(audit.site_chrome_hash, sha256([...audit.siteChrome].sort().join('\n')));
  assert.equal(audit.inferredFacts.name, 'Alpha Bakery');
  assert.equal(audit.inferredFacts.address, undefined);
  assert.equal(confirmed_facts.name, 'Charlie Coffee');
  assert(audit.anomalies.some(row => row.url === absolute('/b') && row.reason === 'confirmed_conflict'));
  assert(audit.anomalies.some(row => row.url === absolute('/b') && row.reason === 'inferred_conflict'));
  assert(audit.anomalies.some(row => row.url === absolute('/b') && row.reason === 'thin_page'));
  assert(audit.anomalies.some(row => row.url === absolute('/') && row.reason === 'stale_date_candidate'));
  assert(!audit.anomalies.some(row => row.url === absolute('/b') && row.reason === 'stale_date_candidate'));
  const conflict = find(audit, 'facts-consistency', '/b');
  assert.equal(conflict.status, 'fail');
  assert.deepEqual(conflict.evidence.conflicts.map(row => row.reason), ['confirmed_conflict']);
});

test('inferred fact conflicts are advisory and compatible Korean brand names agree', async () => {
  const jointName = '더청춘요양원 · 더청춘주야간보호센터';
  const majority = '<p>기관명: ' + jointName + '</p><p>주소: 100 Main Street</p><p>전화: 02-1234-5678</p>';
  const pages = [
    page('/a', majority), page('/b', majority), page('/c', majority),
    page('/brand', '<p>기관명: 더청춘</p><p>주소: 200 Side Street</p><p>전화: 02-8765-4321</p>'),
    page('/facility', '<p>기관명: 더청춘요양원</p>'),
  ];
  const audit = await runAllChecks({ pages, config: { ...defaults, only: 'facts' } });
  assert.equal(audit.inferredFacts.name, jointName);
  const conflicts = audit.anomalies.filter(row => row.reason === 'inferred_conflict');
  assert.deepEqual(conflicts.map(row => [row.url, row.evidence.field, row.status]), [
    [absolute('/brand'), 'phone', 'unknown'], [absolute('/brand'), 'address', 'unknown'],
  ]);
  assert.equal(find(audit, 'facts-consistency', '/brand').status, 'pass');
  assert.equal(scoreAudit({ pages, checks: audit.checks }).planes.plane1_technical.score, 100);
  const confirmed = await runAllChecks({ pages, config: { ...defaults, only: 'facts', confirmed_facts: { name: '더청춘' } } });
  assert.equal(find(confirmed, 'facts-consistency', '/facility').reason, 'confirmed_conflict');
});

test('fax lines, year runs and helplines beside the usual number are not phone conflicts', async () => {
  const usual = '<p>전화: 031-553-1288</p><p>팩스 031-553-1287</p>';
  const pages = [
    page('/a', usual), page('/b', usual), page('/c', usual + '<p>2019 2020 2021</p><p>분쟁조정 1833-6972</p>'),
    page('/ld', '<script type="application/ld+json">{"@type":"LocalBusiness","telephone":"+82-31-553-1288",' +
      '"faxNumber":"+82-31-553-1287"}</script><p>031-553-1287</p>'),
    page('/moved', '<p>전화: 031-000-0000</p>'),
  ];
  const audit = await runAllChecks({ pages, config: { ...defaults, only: 'facts' } });
  const conflicts = audit.anomalies.filter(row => row.reason === 'inferred_conflict');
  assert.deepEqual(conflicts.map(row => [row.url, row.evidence.observed]), [[absolute('/moved'), '031-000-0000']]);
});

test('JSON-LD telephone: +82 nationwide numbers match, and a page-local direct line is not the business phone', async () => {
  const org = '<script type="application/ld+json">{"@type":"Organization","name":"Law Group","telephone":"+82-2-3404-0000"}</script>';
  const pages = [
    page('/', org + '<p>대표전화 02-3404-0000</p>'),
    page('/stay', '<script type="application/ld+json">{"@type":"Organization","telephone":"+82-1670-4123"}</script><p>고객센터 1670-4123</p>'),
    page('/lawyer', org + '<p>02-3404-6522</p>'),
    page('/moved', org + '<p>Company name: Law Group</p><p>Phone: 02-9999-0000</p>'),
  ];
  const audit = await runAllChecks({ pages, config: { ...defaults, only: ['schema'] } });
  for (const path of ['/', '/stay', '/lawyer']) assert.equal(find(audit, 'jsonld-valid-truth', path).status, 'pass', path);
  assert.deepEqual(find(audit, 'jsonld-valid-truth', '/moved').evidence.issues.map(row => row.field), ['telephone']);
});

test('a country-block notice is not the site, but a short real page is', () => {
  const blocked = { status: 200, url: 'https://shop.example/front/html/block_state.html',
    html: '<title>Access blocking country info</title><p>It is not possible to access this site from your country.</p>' };
  const home = { status: 200, url: 'https://shop.example/', html: '<title>가게</title><p>영업시간 안내</p><a href="/a">a</a>' };
  assert.equal(regionBlocked(blocked), true);
  assert.equal(regionBlocked(home), false);
});

test('a noindex page left out of a complete sitemap is a deliberate exclusion, not a blocker', async () => {
  const listed = ['/', '/listed-noindex', '/services'].map(absolute);
  const pages = [
    page('/', '<title>Home</title><link rel=canonical href="' + absolute('/') + '">'),
    page('/services', '<title>Services</title><link rel=canonical href="' + absolute('/services') + '">'),
    page('/inquiry', '<title>Ask</title><meta name=robots content="noindex, nofollow"><a href="/gone">x</a>'),
    page('/inquiry?about=a', '<title>Ask</title><meta name=robots content="noindex, nofollow">'),
    page('/listed-noindex', '<title>Listed</title><meta name=robots content=noindex>'),
    page('/gone', '', { status: 404 }),
  ];
  const run = coverage => runAllChecks({ pages, robots: robots('User-agent: *\nDisallow: /inquiry'), sitemapCoverage: coverage,
    config: { ...defaults, goals: [] } });
  const audit = await run({ complete: true, urls: listed });
  for (const path of ['/inquiry', '/inquiry?about=a']) {
    assert.equal(find(audit, 'index-meta-noindex', path).reason, 'noindex_not_in_sitemap');
    for (const id of ['canonical-consistent', 'robots-allow-ai-search', 'title-present-unique']) {
      const row = find(audit, id, path);
      assert.equal(row.applicable, false, id);
    }
  }
  // Link health still applies to an excluded page; a listed noindex page still blocks.
  assert.equal(find(audit, 'internal-links-healthy', '/inquiry').status, 'fail');
  assert.equal(find(audit, 'index-meta-noindex', '/listed-noindex').status, 'fail');
  // Listed and noindex at once: a real conflict, but either signal may be the wrong one, so the advice names both fixes.
  assert.equal(find(audit, 'index-meta-noindex', '/listed-noindex').reason, 'noindex_in_sitemap');
  assert.match(reasonSummary(audit.checks, 'index-meta-noindex', 'ko'), /사이트맵에서 빼세요/);
  // Without a complete sitemap the intent cannot be shown: the owner is asked (familystudio archives, 22nd batch).
  const partial = await run({ complete: false, urls: listed });
  assert.equal(asked(partial, '/inquiry').review_note, 'noindex_intent');
  assert.equal(find(partial, 'index-meta-noindex', '/listed-noindex').status, 'fail');
  const home = await runAllChecks({ pages: [page('/', '<meta name=robots content=noindex>')],
    sitemapCoverage: { complete: true, urls: [absolute('/other')] }, config: { ...defaults, goals: [] } });
  assert.equal(find(home, 'index-meta-noindex', '/').status, 'fail');
  assert.equal(find(home, 'index-meta-noindex', '/').reason, 'noindex');
});

function zipFile(name, content) {
  const filename = Buffer.from(name);
  const data = Buffer.from(content);
  const compressed = deflateRawSync(data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  local.writeUInt16LE(filename.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(crc32(data), 16);
  central.writeUInt32LE(compressed.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(filename.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + filename.length, 12);
  end.writeUInt32LE(local.length + filename.length + compressed.length, 16);
  return Buffer.concat([local, filename, compressed, central, filename, end]);
}

test('render loss boundaries, field tiers and both telemetry export formats', async () => {
  const pages = [page('/', '<p>Short</p>'), page('/collapse', '<p>' + body + '</p>'), page('/missing', '<p>Short</p>')];
  const domCases = [
    ['/ssr', 3500, 15800, null],
    ['/visible-collapse', 50, 15800, 'rendered_content_collapsed'],
    ['/dom-collapse', 3500, 3500, 'rendered_content_collapsed'],
  ];
  const rendered = { available: true, rendered: [
    { url: absolute('/'), rawChars: 199, renderedChars: 600 }, { url: absolute('/collapse'), rawChars: 400, renderedChars: 199 },
  ] };
  for (const [path, renderedChars, renderedDomChars] of domCases) {
    pages.push(page(path, '<p>' + body + '</p>'));
    rendered.rendered.push({ url: absolute(path), rawChars: 16000, renderedChars, rendered_dom_chars: renderedDomChars });
  }
  const ownerExports = { gsc: zipFile('Dates.csv', 'Date,Clicks,Impressions,CTR\n2026-03-01,2,50,4%\n2026-03-02,3,50,6%\n'),
    naver: '2026.03.01 ~ 2026.03.02\n클릭수: 10\n노출수: 100\nCTR: 10%' };
  const config = { ...defaults, only: ['technical', 'cwv'], offline: false };
  const audit = await runAllChecks({ pages, rendered, ownerExports, config,
    fieldDataFetcher: async url => { assert.equal(url, origin); return { lcp_ms: 4000, inp_ms: 500, cls: 0.25 }; } });
  assert.equal(find(audit, 'render-content-loss', '/').reason, 'csr_dependency');
  assert.equal(find(audit, 'render-content-loss', '/collapse').reason, 'rendered_content_collapsed');
  assert.equal(find(audit, 'render-content-loss', '/missing').status, 'unknown');
  for (const [path, renderedChars, renderedDomChars, reason] of domCases) {
    // Text the HTML has and the drawn page hides is a place to look, not a problem: search engines read the HTML.
    const row = find(audit, 'render-content-loss', path);
    assert.equal(row.status, 'pass');
    assert.equal(row.reason, reason ?? undefined);
    assert.equal(audit.anomalies.some(item => item.check_id === 'render-content-loss' && item.url === absolute(path)), Boolean(reason));
    assert.deepEqual(row.evidence, { rawChars: 16000, renderedChars, renderedDomChars });
    const previews = buildPagePreviews(page(path, '<p>' + body + '</p>', {
      rawChars: 16000, render: { rendered_text: 'x'.repeat(renderedChars), rendered_dom_chars: renderedDomChars },
    }), origin);
    assert.equal(previews.ai_markdown.includes('[Raw and rendered content differ substantially]'), Boolean(reason));
  }
  assert.equal(find(audit, 'field-cwv-vitals').severity, 'P2');
  assert.equal(find(audit, 'field-cwv-vitals').reason, 'cwv_needs_improvement');
  const exports = audit.checks.filter(row => row.check_id === 'owner-export-signal');
  assert.equal(exports[0].evidence.ctr, 0.05);
  assert.equal(exports[1].evidence.from, '2026-03-01');
  assert.equal(exports[1].evidence.ctr, 0.1);
  const poor = await runAllChecks({ pages, config, fieldDataFetcher: async () => ({
    originLoadingExperience: { metrics: { CUMULATIVE_LAYOUT_SHIFT_SCORE: { percentile: 26 } } },
  }) });
  assert.equal(find(poor, 'field-cwv-vitals').severity, 'P1');
  const good = await runAllChecks({ pages, config, fieldDataFetcher: async () => ({ lcp_ms: 2500, inp_ms: 200, cls: 0.1 }) });
  assert.equal(find(good, 'field-cwv-vitals').status, 'pass');
  const offline = await runAllChecks({ pages, ownerExports: { gsc: Buffer.from('invalid'), naver: '2026.02.30 ~ 2026.03.02' },
    config: { ...config, offline: true }, fieldDataFetcher: () => assert.fail('offline fetch') });
  assert.equal(find(offline, 'field-cwv-vitals').status, 'unknown');
  assert(offline.checks.filter(row => row.check_id === 'owner-export-signal').every(row => row.status === 'unknown'));

  const flexible = await runAllChecks({
    pages,
    config: { ...config, offline: true },
    ownerExports: {
      gsc: 'Date,Clicks,Impressions\n2026-11-10,12,240\n2026-11-11,8,160\n',
      naver: '2026-11-10 ~ 2026-12-08\n총 클릭수: 15\n총 노출수: 300',
    },
  });
  const flexExports = flexible.checks.filter(row => row.check_id === 'owner-export-signal');
  assert.equal(flexExports.length, 2);
  assert.equal(flexExports[0].status, 'pass');
  assert.equal(flexExports[0].evidence.clicks, 20);
  assert.equal(flexExports[0].evidence.impressions, 400);
  assert.equal(flexExports[1].status, 'pass');
  assert.equal(flexExports[1].evidence.from, '2026-11-10');
  assert.equal(flexExports[1].evidence.clicks, 15);

  const gscSummary = await runAllChecks({
    pages,
    config: { ...config, offline: true },
    ownerExports: { gsc: '2026-11-10 ~ 2026-12-08\nTotal clicks: 40\nTotal impressions: 1,000' },
  });
  const summarySignal = find(gscSummary, 'owner-export-signal');
  assert.equal(summarySignal.status, 'pass');
  assert.equal(summarySignal.evidence.ctr, 0.04);

  const rejected = await runAllChecks({
    pages,
    config: { ...config, offline: true },
    ownerExports: { gsc: '2026-11-10 ~ 2026-12-08\nClicks: 500\nImpressions: 100' },
  });
  assert.equal(find(rejected, 'owner-export-signal').status, 'unknown');

  const koZip = Buffer.concat([]);
  assert.ok(koZip);
  const gscKoAudit = await runAllChecks({
    pages,
    config: { ...config, offline: true },
    ownerExports: { gsc: zipFile('차트.csv', '날짜,클릭수,노출,CTR,게재 순위\n2026-12-05,3,100,3%,4.2\n2026-12-06,2,100,2%,3.1\n') },
  });
  const gscKoSignal = find(gscKoAudit, 'owner-export-signal');
  assert.equal(gscKoSignal.status, 'pass');
  assert.equal(gscKoSignal.evidence.clicks, 5);
  assert.equal(gscKoSignal.evidence.impressions, 200);
  assert.equal(gscKoSignal.evidence.from, '2026-12-05');
});

test('configured field collection uses pinned public Google scopes and a PSI fallback', async t => {
  const key = 'test-key-public-fixture';
  const previous = process.env.OPTBREW_GOOGLE_API_KEY;
  process.env.OPTBREW_GOOGLE_API_KEY = key;
  t.after(() => {
    if (previous === undefined) delete process.env.OPTBREW_GOOGLE_API_KEY;
    else process.env.OPTBREW_GOOGLE_API_KEY = previous;
  });
  const attempts = [];
  const fieldTransport = ({ headers }) => ({
    kind: 'direct', timeoutMs: 100,
    async request(url, pinned) {
      attempts.push(url);
      assert.equal(pinned.address, '1.1.1.1');
      assert.equal(headers['X-Goog-Api-Key'], key);
      assert.equal(url.searchParams.get('key'), null);
      if (url.hostname === 'chromeuxreport.googleapis.com') {
        return { status: 302, headers: { location: 'https://other.example/' } };
      }
      assert.equal(url.hostname, 'pagespeedonline.googleapis.com');
      assert.equal(url.searchParams.get('url'), origin);
      const body = Buffer.from(JSON.stringify({ originLoadingExperience: {
        metrics: { INTERACTION_TO_NEXT_PAINT: { percentile: 501 } },
      } }));
      return { status: 200, headers: {}, body };
    },
  });
  const config = { url: origin, only: 'cwv', fieldTransport, fieldResolve: async () => [{ address: '1.1.1.1', family: 4 }] };
  const withoutFetcher = await runAllChecks({ config });
  assert.equal(find(withoutFetcher, 'field-cwv-vitals').reason, 'field_data_unavailable');
  assert.equal(attempts.length, 0);
  const signal = await runAllChecks({ config, fieldDataFetcher: fetchGoogleFieldData });
  assert.equal(find(signal, 'field-cwv-vitals').evidence.inp_ms, 501);
  assert.equal(find(signal, 'field-cwv-vitals').evidence.source, 'psi');
  assert.equal(attempts.length, 2);
  const privateHost = await runAllChecks({
    config: { ...config, fieldResolve: async () => ['192.168.0.1', '1.1.1.1'] },
    fieldDataFetcher: fetchGoogleFieldData,
  });
  assert.equal(find(privateHost, 'field-cwv-vitals').reason, 'field_data_unavailable');
  assert.equal(attempts.length, 2);
});

test('Judge batches bound UTF-8 bytes, verify evidence, isolate siblings and reuse trusted CAS only', async t => {
  const pages = Array.from({ length: 9 }, (_, i) => page('/case/' + i,
    '<p>Boilerplate</p><p>Evidence case number ' + i + '</p><script>hidden claim</script>' + (i === 8 ? '<p>' + '한🍣'.repeat(9000) + '</p>' : '<p>' + body + '</p>')));
  const cluster = { cluster_id: 'c-test', exemplar_url: pages[0].url, pages };
  const dir = await scratch(t);
  const cas = createCas({ cacheDir: dir });
  const input = { pages, clusters: [cluster], anomalies: [{ url: pages[8].url, reason: 'stale_date_candidate' }],
    siteChrome: new Set(['Boilerplate']), judgeMode: 'cluster', cas };
  const queue = await buildJudgeQueue(input);
  assert.equal(queue.batches.flatMap(batch => batch.pages).length, 2);
  for (const { nonce, pages } of queue.batches) {
    assert.match(nonce, /^[0-9a-f]+$/);
    assert(pages.length <= 3);
    assert(pages.reduce((total, item) => total + Buffer.byteLength(item.text_utf8), 0) <= 24576);
    for (const item of pages) {
      assert(item.text_utf8.startsWith('<OB_PAGE_' + nonce + '>'));
      assert(item.text_utf8.endsWith('</OB_PAGE_' + nonce + '>'));
      assert.doesNotMatch(item.text_utf8, /Boilerplate|\ufffd/);
    }
  }
  assert.notEqual(queue.batches[0].nonce, queue.batches[1].nonce);
  const [queued] = queue.batches[0].pages;
  const entries = [
    { url: pages[0].url, unit_id: 'answer_clarity', verdict: 'pass', quote: 'Evidence   case number 0', evidence_sha256: pages[0].decoded_sha256 },
    { url: pages[0].url, unit_id: 'claim_support', verdict: 'fail', quote: 'Evidence case number 0', evidence_sha256: sha256('other') },
    { url: pages[0].url, unit_id: 'freshness_truth', verdict: 'partial', quote: 'hidden claim', evidence_sha256: pages[0].decoded_sha256 },
    { url: pages[1].url, unit_id: 'answer_clarity', verdict: 'pass', quote: 'Evidence case number 1', evidence_sha256: pages[1].decoded_sha256 },
  ];
  const results = await applyJudgeFile({ queue, judgeFileData: { entries }, pages, cas });
  assert.deepEqual(results.slice(0, 4).map(row => row.status), ['pass', 'unknown', 'unknown', 'unknown']);
  assert.equal(results[1].reason, 'quote_mismatch');
  assert.equal(results[2].reason, 'quote_mismatch');
  assert.equal(results[4].reason, 'skipped_by_cluster');
  const stored = await cas.getJudgment(queued.composite_key);
  assert.deepEqual(stored.entries.map(row => row.unit_id), ['answer_clarity']);
  const reuse = await buildJudgeQueue(input);
  assert.equal(reuse.cached.length, 1);
  assert.equal(reuse.batches[0].pages[0].units.length, 3);
  const ci = await buildJudgeQueue({ ...input, config: { disableJudgeCache: true },
    cas: { ...cas, getJudgment: () => assert.fail('CI cache read') }, judgeMode: 'all' });
  assert.equal(ci.cached.length, 0);
  // Nine pages spread evenly over batches of at most three, so batches run side by side end together.
  assert.deepEqual(ci.batches.map(batch => batch.pages.length).slice(0, 2), [3, 3]);
  assert.equal(ci.batches[0].pages[0].units.length, EVALUATION_UNITS.length);
});

test('scores keep three separate planes, round half-tenths, and rank ROI by unique affected URLs', () => {
  assert.deepEqual(SEVERITY_WEIGHTS, { P0: 5, P1: 2, P2: 1, info: 0 });
  const empty = scoreAudit();
  for (const plane of Object.values(empty.planes)) assert.deepEqual(plane,
    { score: null, coverage: 0, passed: 0, failed: 0, partial: 0, unknown: 0, applicable: 0 });
  assert.equal(empty.ship_readiness, 'blocked');
  const one = check('http-status-ok', 'P0', 'pass');
  const minor = check('meta-small', 'P2', 'fail');
  const ready = scoreAudit({ checks: [one, minor, check('unknown', 'P2', 'unknown'),
    check('partial', 'P2', 'partial'), check('field', 'P2', 'pass', absolute('/'), 'plane3'),
    { ...check('observe', 'info', 'fail'), applicable: false }], judgeResults: [{ applicable: true, status: 'partial' }] });
  assert.equal(ready.planes.plane1_technical.score, 78.6);
  assert.equal(ready.planes.plane1_technical.coverage, 75);
  assert.equal(ready.planes.plane2_semantic.score, 50);
  assert.equal(ready.planes.plane3_field.score, 100);
  assert.equal(ready.ship_readiness, 'blocked');
  assert.equal(scoreAudit({ checks: [one, minor] }).ship_readiness, 'ready');
  assert.equal(scoreAudit({ checks: [one, check('redirect', 'P1', 'fail')] }).ship_readiness, 'needs_work');
  const ranked = scoreAudit({ checks: [
    check('links', 'P1', 'fail', absolute('/a')), check('links', 'P1', 'fail', absolute('/b')),
    check('links', 'P1', 'fail', absolute('/b')), check('content', 'P0', 'fail', absolute('/c')),
  ], clusters: [{ template_id: 'c1', pages: [absolute('/a'), absolute('/b')] }, { template_id: 'c2', pages: [absolute('/c')] }] });
  assert.deepEqual(ranked.clusters.map(row => row.roi_score), [5, 4]);
  assert.deepEqual(ranked.clusters.map(row => row.template_id), ['c2', 'c1']);
  assert.equal(ranked.ship_readiness, 'blocked');
});

test('Source Map applies topology, containment, file limits and secret scrubbing', async t => {
  const root = await scratch(t);
  const repo = join(root, 'repo');
  await mkdir(join(repo, 'src', 'app', 'pricing'), { recursive: true });
  await mkdir(join(repo, 'tests'), { recursive: true });
  await writeFile(join(repo, 'src', 'app', 'layout.mjs'), '\nUnique Brand Title ' + 'sk-' + 'a'.repeat(25));
  await writeFile(join(repo, 'src', 'app', 'pricing', 'page.mjs'), 'Specific pricing mismatch');
  await writeFile(join(repo, 'src', 'app', 'pricing', 'template.mjs'), 'Common pricing content');
  await writeFile(join(repo, 'tests', 'match.mjs'), 'Unique Brand Title');
  for (const host of ['.agents', '.claude', '.agent', '.cursor', '.opencode', '.pi']) {
    await mkdir(join(repo, host, 'skills', 'optbrew'), { recursive: true });
    await writeFile(join(repo, host, 'skills', 'optbrew', 'layout.mjs'), 'Unique Brand Title Specific pricing mismatch Common pricing content');
  }
  await writeFile(join(repo, '.env'), 'Unique Brand Title');
  await writeFile(join(repo, 'storage.key'), 'Unique Brand Title');
  await writeFile(join(repo, 'overflow.txt'), 'Unique Brand Title' + 'z'.repeat(512 * 1024));
  await writeFile(join(root, 'outside.mjs'), 'Unique Brand Title');
  try { await symlink(join(root, 'outside.mjs'), join(repo, 'outside.mjs'), 'file'); }
  catch (error) {
    if (error.code !== 'EPERM' && error.code !== 'EACCES') throw error;
    await mkdir(join(root, 'external'));
    await writeFile(join(root, 'external', 'outside.mjs'), 'Unique Brand Title');
    await symlink(join(root, 'external'), join(repo, 'external'), 'junction');
  }
  const pages = ['/', '/pricing/a', '/pricing/b', '/pricing/c', '/contact'].map(path => page(path, '<p>Company name: My Brand</p>'));
  const clusters = [
    { check_id: 'title-present-unique', affected_urls: pages.slice(0, 4).map(p => p.url), evidence: [{ title: 'Unique Brand Title' }] },
    { check_id: 'meta-description-valid', affected_urls: [pages[1].url], evidence: [{ description: 'Specific pricing mismatch' }] },
    { check_id: 'facts-consistency', pattern: '/pricing/:slug', affected_urls: [pages[1].url, pages[2].url],
      evidence: [{ observed: 'Common pricing content' }] },
    { check_id: 'redirect-chain-clean', affected_urls: [pages[2].url] },
  ];
  const mapped = enrichSourceMap({ repoDir: repo, clusters, pages, config: defaults, includeSnippets: true });
  assert.deepEqual(mapped.clusters.map(row => row.fix_spec.layer), ['global', 'page', 'template', 'edge_or_external']);
  assert.deepEqual(mapped.clusters[0].fix_spec.candidate_files, [
    { path: 'src/app/layout.mjs', line: 2, confidence: 'exact', snippet: 'Unique Brand Title [REDACTED]' },
  ]);
  assert.equal(mapped.clusters[1].fix_spec.candidate_files[0].path, 'src/app/pricing/page.mjs');
  assert.equal(mapped.clusters[2].fix_spec.candidate_files[0].path, 'src/app/pricing/template.mjs');
  assert.equal(mapped.clusters[3].fix_spec.confidence, 'runtime_or_cms');
  assert.match(mapped.clusters[0].fix_spec.verify_cmd, /^optbrew preview http:\/\/localhost:3000 --only technical$/);
  assert.equal(mapped.suggested_config.inferred_facts.name, 'My Brand');
  assert.equal(mapped.suggested_config.confirmed_facts, undefined);
  await writeFile(join(repo, 'optbrew.config.json'), '{}');
  const noSnippet = enrichSourceMap({ repoDir: repo, clusters, pages, config: defaults });
  assert.equal(noSnippet.suggested_config, null);
  assert.equal(noSnippet.clusters[0].fix_spec.candidate_files[0].snippet, undefined);
});

test('CI ratchet compares normalized intersections, handles thresholds and survives baseline JSON round-trips', () => {
  const before = { target: { url: origin }, pages: ['/', '/old', '/keep', '/fix'].map(path => page(path, 'hi')),
    planes: { plane1_technical: { score: 90 } }, clusters: [
      { check_id: 'links', cluster_id: 'c-old', severity: 'P1', affected_urls: [absolute('/old')] },
      { check_id: 'links', cluster_id: 'c-keep', severity: 'P1', affected_urls: [absolute('/keep')] },
      { check_id: 'links', cluster_id: 'c-fix', severity: 'P1', affected_urls: [absolute('/fix')] },
    ] };
  const after = { ...before, pages: ['/','/new', '/keep', '/fix'].map(path => page(path, 'hi')),
    planes: { plane1_technical: { score: 89.5 } }, clusters: [before.clusters[1],
      { check_id: 'robots', cluster_id: 'c-new', severity: 'P0', affected_urls: [absolute('/new')] },
    ] };
  const diff = compareReports(before, after);
  assert.deepEqual(diff.common_urls, [absolute('/'), absolute('/fix'), absolute('/keep')]);
  assert.deepEqual(diff.persisting_clusters, ['c-keep|links']);
  assert.deepEqual(diff.resolved_clusters, ['c-fix|links']);
  assert.deepEqual(diff.new_clusters, []);
  assert.equal(diff.regression, false);
  const baseline = JSON.parse(JSON.stringify(createBaseline(before)));
  assert.equal(evaluateCiGate({ report: after, baseline }).passed, true);
  assert.deepEqual(compareReports(baseline, after).resolved_clusters, ['c-fix|links']);
  const renamed = { ...after, clusters: [{ ...before.clusters[1], cluster_id: 'c-keep2' }] };
  for (const prior of [before, baseline]) {
    const moved = compareReports(prior, renamed);
    assert.deepEqual([moved.new_clusters, moved.resolved_clusters, moved.persisting_clusters],
      [[], ['c-fix|links'], ['c-keep2|links']]);
  }
  assert.equal(evaluateCiGate({ report: after, failOn: 'blockers' }).passed, false);
  assert.equal(evaluateCiGate({ report: after, failOn: 'p1' }).passed, false);
  assert.equal(evaluateCiGate({ report: after, failOn: 'score:89.5' }).passed, true);
  assert.equal(evaluateCiGate({ report: after, failOn: 'score:90' }).passed, false);
  assert.equal(evaluateCiGate({ report: { planes: { plane1_technical: { score: null } } }, failOn: 'score:0' }).passed, false);
  const regress = { ...after, clusters: [...after.clusters, {
    check_id: 'title', cluster_id: 'c-title', severity: 'P1', affected_urls: [absolute('/?utm_source=tracking')],
  }] };
  assert.equal(evaluateCiGate({ report: regress, baseline }).diff.new_p1_count, 1);
  assert.equal(evaluateCiGate({ report: regress, baseline }).passed, false);
  assert.equal(evaluateCiGate({ report: { ...after, planes: { plane1_technical: { score: 89.49 } } }, baseline }).passed, true);
});

test('competitor benchmarking isolates origins, respects robots first, caps requests and handles 403/timeouts', async t => {
  const called = [];
  let active = 0;
  let concurrency = 0;
  const html = '<h1>Competitor</h1>' + Array.from({ length: 25 }, (_, i) => '<a href="/page/' + i + '">Link</a>').join('') +
    '<a href="http://127.0.0.1/">local</a><a href="https://else.example/">external</a><a href="/denied">disallowed</a>';
  const publicDns = async () => [{ address: '1.1.1.1', family: 4 }];
  const transport = {
    kind: 'direct', timeoutMs: 100, sleep: async () => {},
    async request(url, pinned) {
      assert.equal(pinned.address, '1.1.1.1');
      called.push(url.href);
      concurrency = Math.max(concurrency, ++active);
      try {
        await new Promise(resolve => setImmediate(resolve));
        const content = url.pathname === '/robots.txt' ? 'User-agent: *\nDisallow: /denied\n' : html;
        return { status: url.pathname === '/sitemap.xml' ? 404 : 200, decoded_encoding: true,
          headers: { 'content-type': url.pathname === '/robots.txt' ? 'text/plain' : 'text/html' },
          body: Buffer.from(content), decoded_sha256: sha256(content) };
      } finally { active--; }
    },
  };
  const competitorUrl = 'https://competitor.example/';
  const dir = await scratch(t);
  const cas = createCas({ cacheDir: dir });
  const primaryReport = { planes: { plane1_technical: { score: 95 } }, clusters: [], target: { url: origin } };
  const args = { competitorUrl, primaryReport, transport, resolve: publicDns, cas, maxRenderPages: 0 };
  const result = await runCompetitorBenchmark(args);
  assert.equal(result.status, 'ok');
  assert.equal(result.label, 'competitor_readonly');
  assert.equal(result.page_count, 15);
  assert.equal(result.planes.plane2_semantic.applicable, 0);
  assert.equal(result.planes.plane3_field.applicable, 0);
  assert.equal(called[0], competitorUrl + 'robots.txt');
  assert(called.every(value => new URL(value).origin === new URL(competitorUrl).origin));
  assert(!called.some(value => value.endsWith('/denied')));
  assert(concurrency >= 1 && concurrency <= 2);
  assert.equal(await cas.getFetch(competitorUrl, 'production'), null);
  assert(await cas.getFetch(competitorUrl, 'competitor'));
  assert.equal(clusterPages([page('/', html)]).length, 1);
  const deny = { ...transport, async request(url) {
    assert.equal(url.pathname, '/robots.txt');
    return { status: 200, headers: {}, decoded_encoding: true, body: Buffer.from('User-agent: *\nDisallow: /') };
  } };
  const blocked = await runCompetitorBenchmark({ ...args, transport: deny, cas: undefined });
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.planes, null);
  const forbidden = await runCompetitorBenchmark({ ...args, cas: undefined, transport: { ...transport, async request(url) {
    return { status: url.pathname === '/robots.txt' ? 404 : 403, headers: {}, body: Buffer.alloc(0) };
  } } });
  assert.equal(forbidden.status, 'blocked');
  const timeout = await runCompetitorBenchmark({ ...args, cas: undefined, transport: { ...transport, async request(url) {
    if (url.pathname === '/robots.txt') return { status: 404, headers: {}, body: Buffer.alloc(0) };
    throw new DOMException('mock timeout', 'TimeoutError');
  } } });
  assert.equal(timeout.status, 'error');
  const privateTarget = await runCompetitorBenchmark({ ...args, competitorUrl: 'http://127.0.0.1:80/' });
  assert.equal(privateTarget.reason, 'scope_rejected');
  assert.equal(primaryReport.planes.plane1_technical.score, 95);
});

test('competitor caps attempted pages and honors octet-based robots precedence before all children', async () => {
  const url = 'https://competitor.example/';
  const requests = [];
  const html = '<a href="/caféx">Denied</a>' +
    Array.from({ length: 30 }, (_, i) => '<a href="/failing/' + i + '">Page</a>').join('');
  const transport = {
    kind: 'direct',
    async request(target) {
      const path = target.pathname;
      requests.push(path);
      if (path.startsWith('/failing')) throw new Error('mock request failed');
      const data = path === '/robots.txt' ? 'User-agent: *\nDisallow: /caf%C3%A9x\nAllow: /café*' : html;
      return { status: path === '/sitemap.xml' ? 404 : 200, headers: { 'content-type': 'text/html' },
        body: Buffer.from(data), decoded_encoding: true };
    },
  };
  const args = { competitorUrl: url, transport, resolve: async () => ['1.1.1.1'], maxRenderPages: 0 };
  const result = await runCompetitorBenchmark(args);
  assert.equal(result.status, 'ok');
  assert(!requests.includes('/caf%C3%A9x'));
  assert(requests.filter(path => path === '/' || path.startsWith('/failing/')).length <= 15);
  const blocked = await runCompetitorBenchmark({ ...args, competitorUrl: url + 'allowed', transport: { ...transport,
    async request(target) {
      assert.equal(target.pathname, '/robots.txt');
      return { status: 200, headers: {}, body: Buffer.from('User-agent: *\nDisallow: /\nAllow: /allowed') };
    },
  } });
  assert.equal(blocked.status, 'blocked');
});

test('a bot wall answering the checker is unknown, while a real error page still fails', async () => {
  const wall = '<html><head><meta name="robots" content="noindex"><title>Access to this page has been denied</title></head>' +
    '<body><div id="px-captcha"></div></body></html>';
  const pages = [
    page('/', '<title>Home</title><h1>Home</h1><a href="/pricing">Pricing</a><a href="/gone">Gone</a>'),
    page('/pricing', wall, { status: 403 }),
    page('/gone', '<title>Not found</title><h1>Not found</h1>', { status: 404 }),
  ];
  const audit = await runAllChecks({ pages, robots: robots('User-agent: *\nAllow: /'), config: defaults });
  const status = path => find(audit, 'http-status-ok', path);
  assert.deepEqual([status('/pricing').status, status('/pricing').reason], ['unknown', 'access_blocked']);
  assert.equal(audit.checks.some(row => row.url === absolute('/pricing') && row.status === 'fail'), false);
  assert.equal(status('/gone').status, 'fail');
  const links = find(audit, 'internal-links-healthy', '/').evidence.issues.map(issue => issue.href);
  assert.deepEqual(links, [absolute('/gone')]);
});

test('search exclusions block release only on the start page or pages the owner lists', async () => {
  const noindex = '<meta name="robots" content="noindex"><title>Old</title><h1>Old</h1>';
  const pages = [
    page('/', '<title>Home</title><h1>Home</h1><a href="/old/">Old</a><a href="/terms">Terms</a><a href="/listed">L</a>'),
    page('/old/', '<title>Old docs</title><h1>Old docs</h1>', { depth: 1 }),
    page('/terms', noindex, { depth: 1 }),
    page('/listed', noindex, { depth: 1 }),
    page('/visit', '<title>오시는 길</title><h1>오시는 길</h1>', { depth: 1 }),
  ];
  const sitemaps = [{ url: absolute('/sitemap.xml'), status: 200, urls: [absolute('/'), absolute('/listed')] }];
  const audit = await runAllChecks({ pages, sitemaps, robots: robots('User-agent: *\nDisallow: /old/\nDisallow: /visit'), config: defaults });
  const row = (id, path) => find(audit, id, path);
  assert.equal(asked(audit, '/terms').review_note, 'noindex_intent');
  assert.equal(row('index-meta-noindex', '/listed').severity, 'P0');
  assert.deepEqual([row('robots-allow-google', '/old/').status, row('robots-allow-google', '/old/').severity], ['fail', 'P2']);
  // A blocked page customers use to find or contact the business is important, not an improvement.
  assert.deepEqual([row('robots-allow-google', '/visit').status, row('robots-allow-google', '/visit').severity], ['fail', 'P1']);
});

test('a freshness problem counts only with a stated basis; a real outdated notice still counts', async () => {
  const html = '<html><body><main><h1>공지</h1><p>2024년 3월 2일 봄맞이 행사가 열립니다.</p>' +
    '<p>오늘(12월 25일) 기준 이용 인원은 40명입니다.</p><p>' + body + '</p></main></body></html>';
  const pages = [page('/notice', html)];
  const queue = await buildJudgeQueue({ pages, judgeMode: 'all', config: { today: '2026-12-25' } });
  assert.equal(queue.today, '2026-12-25');
  const entry = (verdict, quote, basis) => ({ url: pages[0].url, unit_id: 'freshness_truth', verdict, quote,
    reason: 'r', evidence_sha256: pages[0].decoded_sha256, ...(basis ? { basis } : {}) });
  const judge = async row => (await applyJudgeFile({ queue, judgeFileData: { entries: [row] }, pages }))
    .find(item => item.unit_id === 'freshness_truth');
  // "No source to check the count against" is not a problem.
  const unchecked = await judge(entry('partial', '오늘(12월 25일) 기준 이용 인원은 40명입니다.'));
  assert.equal(unchecked.status, 'pass');
  assert.equal(unchecked.reason, null);
  // An urgent verdict without a basis is not turned into a pass: it is left for a person to check.
  const urgent = await judge(entry('fail', '2024년 3월 2일 봄맞이 행사가 열립니다.'));
  assert.equal(urgent.status, 'unknown');
  assert.equal(urgent.basis_missing, true);
  assert.equal(urgent.reason, 'r');
  const passed = await judge(entry('partial', '2024년 3월 2일 봄맞이 행사가 열립니다.', 'date_passed'));
  assert.equal(passed.status, 'partial');
  assert.equal(passed.basis, 'date_passed');
});

test('a count-up counter reaches the AI with its final number, and ordinary numbers stay as written', () => {
  assert.equal(settleCounters('<div data-value="1973"><span>Founded in </span><strong>2025</strong></div>'),
    '<div data-value="1973"><span>Founded in </span><strong>1973</strong></div>');
  for (const html of ['<p>2025년 <span>3</span>월 공지</p>', '<li data-target="#tab1">2025 공지</li>']) assert.equal(settleCounters(html), html);
  // A chat answer pasted into the page keeps its selection offsets; they are not counters (ecowanggok 「퇴실 11:00」).
  for (const html of ['<p data-start="139" data-end="148">입실 15:00 · 퇴실 11:00</p>',
    '<div>곳<br data-start="153" data-end="156"><strong data-start="156" data-end="192">예약 문의 061-335-8101</strong></div>']) {
    assert.equal(settleCounters(html), html);
  }
});

test('a Korean report asks the AI for Korean reasons even on a Chinese page; other reports keep the page language', async () => {
  const pages = [page('/zh', '<html lang="zh"><body><main><h1>合伙人</h1><p>' + body + '</p></main></body></html>')];
  const ko = await buildJudgeQueue({ pages, judgeMode: 'all', config: { today: '2026-12-25', lang: 'ko' } });
  const plain = await buildJudgeQueue({ pages, judgeMode: 'all', config: { today: '2026-12-25' } });
  assert.match(batchPrompt(ko, ko.batches[0]), /Write every reason in Korean/);
  assert.doesNotMatch(batchPrompt(plain, plain.batches[0]), /Write every reason in/);
});

test('a quote keeps its verdict when it carries the Markdown marks we added, and a made-up quote is still dropped', async () => {
  const html = '<html><body><main><h1>10월 17일(토) 가든파티에 가족분들을 초대합니다</h1><ul><li>점심 제공</li></ul><p>' +
    body + '</p></main></body></html>';
  const pages = [page('/party', html)];
  const queue = await buildJudgeQueue({ pages, judgeMode: 'all', config: { today: '2026-12-25' } });
  const row = (unit_id, quote, extra = {}) => ({ url: pages[0].url, unit_id, verdict: 'fail', quote, reason: 'r',
    evidence_sha256: pages[0].decoded_sha256, ...extra });
  const results = await applyJudgeFile({ queue, pages, judgeFileData: { entries: [
    row('freshness_truth', '# 10월 17일(토) 가든파티에 가족분들을 초대합니다', { basis: 'date_passed' }),
    row('answer_clarity', '- 점심 제공'),
    row('claim_support', '# 11월 3일 송년회를 엽니다'),
  ] } });
  const by = unit => results.find(item => item.unit_id === unit);
  assert.equal(by('freshness_truth').status, 'fail');
  assert.equal(by('freshness_truth').quote, '10월 17일(토) 가든파티에 가족분들을 초대합니다');
  assert.equal(by('answer_clarity').status, 'partial');
  assert.equal(by('answer_clarity').demoted_from, 'fail');
  assert.equal(by('claim_support').reason, 'quote_mismatch');
});

test('an "event ended" note in an aside inside the article reaches the AI; the site sidebar does not', async () => {
  const html = '<html><body><aside>사이드 배너</aside><main><article><h1>10월 17일(토) 가든파티에 가족분들을 초대합니다</h1>' +
    '<aside aria-label="지난 행사 안내">지난 행사 · 2026-10-17 종료</aside><p>' + body + '</p></article></main></body></html>';
  const queue = await buildJudgeQueue({ pages: [page('/party-ended', html)], judgeMode: 'all' });
  const sent = queue.batches[0].pages[0].text_utf8;
  assert.match(sent, /지난 행사 · 2026-10-17 종료/);
  assert.doesNotMatch(sent, /사이드 배너/);
});

test('the AI gets each page title and the shared header and footer once; a missing byline is not urgent', async () => {
  const shared = '<header><a href="/">더청춘</a></header><footer>운영 더청춘요양원 · 전화 02-123-4567 · 서울 광진구</footer>';
  const pages = ['/a', '/b', '/c'].map(path => page(path, '<html><head><title>식단 | 더청춘요양원</title></head><body>' + shared +
    '<main><h1>식단 ' + path + '</h1><p>' + path + ' ' + body + '</p></main></body></html>'));
  const queue = await buildJudgeQueue({ pages, judgeMode: 'all', siteChrome: computeSiteChrome(pages).chromeLines,
    siteFacts: { phone: '02-123-4567' } });
  assert.equal(queue.batches[0].pages[0].title, '식단 | 더청춘요양원');
  assert.deepEqual(queue.site_context.common_lines, ['운영 더청춘요양원 · 전화 02-123-4567 · 서울 광진구']);
  assert.equal(queue.site_context.phone, '02-123-4567');
  const [row] = await applyJudgeFile({ queue, pages: [pages[0]], judgeFileData: { entries: [{ url: pages[0].url,
    unit_id: 'source_transparency', verdict: 'fail', quote: '식단 /a', reason: 'r', evidence_sha256: pages[0].decoded_sha256 }] } })
    .then(rows => rows.filter(item => item.unit_id === 'source_transparency'));
  assert.equal(row.status, 'partial');
  assert.equal(row.severity, 'P2');
});

test('the AI reads a month or date a script changed, not the fetched one; a drawing that lost the page is not used', async () => {
  const shell = month => '<html><body><main><h1>예약</h1><p>' + body + '</p><p>예약 달력 2026년 ' + month + '</p></main></body></html>';
  const fetched = page('/booking', shell('10월'));
  const read = async drawn => (await buildJudgeQueue({ pages: [fetched], judgeMode: 'all',
    rendered: { rendered: [{ url: fetched.url, rendered_html: drawn }] } })).batches[0].pages[0].text_utf8;
  assert.match(await read(shell('12월')), /2026년 12월/);
  assert.match(await read('<html><body><main><p>쿠키 사용에 동의해 주세요.</p></main></body></html>'), /2026년 10월/);
});

test('text a script draws inside main reaches the AI, but the drawn menu does not', async () => {
  const fetched = page('/inquiry', '<html><body><nav><a href="/">메뉴 홈</a></nav><main><h1>문의</h1><p>' + body + '</p></main></body></html>');
  const drawn = '<html><body><nav><a href="/">메뉴 홈</a></nav><main><h1>문의</h1><p>' + body + '</p>' +
    '<form><label>보호자 휴대전화번호</label><p>문의 처리가 끝난 날부터 90일 뒤 지웁니다.</p></form></main></body></html>';
  const queue = await buildJudgeQueue({ pages: [fetched], judgeMode: 'all',
    rendered: { rendered: [{ url: fetched.url, rendered_html: drawn, rendered_text: '메뉴 홈 문의 ' + body }] } });
  const text = queue.batches[0].pages[0].text_utf8;
  assert.match(text, /보호자 휴대전화번호/);
  assert.match(text, /90일 뒤 지웁니다/);
  assert.doesNotMatch(text, /메뉴 홈/);
});

test('Source Map maps Sitebrew global site-model.json and design/ templates while ignoring .sitebrew cache', async t => {
  const root = await scratch(t);
  const project = join(root, 'sitebrew-site');
  await mkdir(join(project, 'lib'), { recursive: true });
  await mkdir(join(project, 'design', 'a'), { recursive: true });
  await mkdir(join(project, '.sitebrew', 'static-preview'), { recursive: true });
  await writeFile(join(project, 'lib', 'site-model.json'), '{"title":"Global Site Model Title"}');
  await writeFile(join(project, 'design', 'a', 'index.html'), '<title>Design Candidate Title</title>');
  await writeFile(join(project, '.sitebrew', 'static-preview', 'index.html'), '<title>Global Site Model Title</title>');

  const pages = ['/', '/services', '/contact'].map(path => page(path, '<title>Global Site Model Title</title>'));
  const clusters = [
    { check_id: 'title-present-unique', affected_urls: pages.map(p => p.url), evidence: [{ title: 'Global Site Model Title' }] },
    { check_id: 'meta-description-valid', affected_urls: [pages[0].url, pages[1].url], evidence: [{ description: 'Design Candidate Title' }] },
  ];
  const mapped = enrichSourceMap({
    repoDir: project,
    clusters,
    pages,
    config: { ...defaults, targetClass: 'preview', staticPreview: true, cwd: project, dir: join(project, '.sitebrew', 'static-preview') },
  });
  assert.equal(mapped.clusters[0].fix_spec.layer, 'global');
  assert.deepEqual(mapped.clusters[0].fix_spec.candidate_files[0], {
    path: 'lib/site-model.json', line: 1, confidence: 'exact',
  });
  assert.ok(!mapped.clusters[0].fix_spec.candidate_files.some(file => file.path.startsWith('.sitebrew/')));
  assert.equal(mapped.clusters[0].fix_spec.verify_cmd, 'optbrew preview --dir .sitebrew/static-preview --static-preview --only technical');
  assert.equal(mapped.clusters[1].fix_spec.layer, 'template');
  assert.equal(mapped.clusters[1].fix_spec.candidate_files[0].path, 'design/a/index.html');
});
