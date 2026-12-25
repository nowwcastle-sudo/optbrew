// Causes found on the 23rd batch of unseen sites (2026-12-26). Each test pins one cause and keeps the true finding.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sha256 } from '../src/cas.mjs';
import { runAllChecks } from '../src/checks/index.mjs';
import { crawlSite } from '../src/crawl.mjs';
import { createScope } from '../src/scope.mjs';
import { createTransport } from '../src/transport.mjs';
import { drawnAsServed } from './helpers/drawn.mjs';

test('a link written inside an attribute value is not followed; a real link to a missing page is still broken', async () => {
  // bgbrew: the English version of a line sits in data-en, with its own <a href=&quot;tel:…&quot;> as text.
  const startUrl = 'https://brew.example/';
  const home = '<html><head><title>Brew</title></head><body><p><span data-en="Call us (<a href=&quot;tel:050713403857&quot;>' +
    '0507-1340-3857</a>)">전화 0507-1340-3857</span></p><a href="/menu">메뉴</a><a href="/gone">지난 행사</a></body></html>';
  const transport = { ...createTransport(), async request(url) {
    if (url.pathname === '/robots.txt') return { status: 200, headers: {}, body: Buffer.from('User-agent: *\nAllow: /') };
    if (url.pathname === '/sitemap.xml' || url.pathname === '/gone') return { status: 404, headers: { 'content-type': 'text/html' }, body: Buffer.from('<title>404</title>') };
    const body = url.pathname === '/' ? home : '<html><head><title>Menu</title></head><body><p>라떼</p></body></html>';
    return { status: 200, headers: { 'content-type': 'text/html' }, body: Buffer.from(body) };
  } };
  const result = await crawlSite({ startUrl, scope: createScope('production', { startUrl }), transport, fresh: true,
    resolve: async () => ['8.8.4.4'] });
  const urls = result.pages.map(row => row.url);
  assert.ok(!urls.some(url => url.includes('tel') || url.includes('%22')), urls.join(' '));
  assert.ok(urls.includes('https://brew.example/menu'));
  assert.equal(result.pages.find(row => row.url === 'https://brew.example/gone')?.status, 404);
});

const origin = 'https://store.example';
const page = (path, html) => ({ url: origin + path, normalized_url: origin + path, status: 200,
  headers: { 'content-type': 'text/html' }, html, decoded_sha256: sha256(html), depth: path === '/' ? 0 : 1 });
const config = { url: origin + '/', engines: ['google', 'naver', 'ai'], goals: ['conversion'], offline: true };
const store = (phone, body) => '<html><head><title>매장</title><script type="application/ld+json">' +
  JSON.stringify({ '@context': 'https://schema.org', '@type': 'Store', name: '원조공주', telephone: phone }) +
  '</script></head><body><h1>원조공주</h1>' + body + '<p>' + '공주 밤으로 만든 빵과 과자를 굽습니다. '.repeat(8) + '</p></body></html>';
const phoneIssues = async html => {
  const pages = [page('/', html)];
  const audit = await runAllChecks({ pages, config, rendered: drawnAsServed(pages) });
  return audit.checks.filter(row => row.check_id === 'jsonld-valid-truth' && row.status === 'fail')
    .flatMap(row => row.evidence?.issues ?? []).filter(issue => issue.field === 'telephone');
};

test('a phone number glued to a floor code is read whole; a different single number still contradicts the code', async () => {
  // wonjokongju: 「B2 010-5094-6722」 was read as 「2 010-5094」, so the JSON-LD number looked absent from the page.
  assert.deepEqual(await phoneIssues(store('+82-10-5094-6722', '<p>본점 B2 010-5094-6722</p>')), []);
  // Precedent: a store that shows one number and claims another in its code.
  const wrong = await phoneIssues(store('+82-2-999-9999', '<p>문의 02-123-4567</p>'));
  assert.equal(wrong.length, 1);
});

test('a page that lists several numbers (branches) does not prove the code wrong', async () => {
  const branches = ['02-6456-8873', '031-5174-4060', '041-400-7160'].map(phone => '<li>지점 ' + phone + '</li>').join('');
  assert.deepEqual(await phoneIssues(store('+82-10-1111-2222', '<ul>' + branches + '</ul>')), []);
});
