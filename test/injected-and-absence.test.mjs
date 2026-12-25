// Causes found on the 17th batch of unseen sites (2026-12-26). Each test pins one cause and keeps the true finding
// next to it, so the fix cannot hide a real problem.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sha256 } from '../src/cas.mjs';
import { runAllChecks } from '../src/checks/index.mjs';
import { alertExitPage } from '../src/checks/page-context.mjs';
import { buildJudgeQueue, applyJudgeFile, fullBodies } from '../src/judge.mjs';
import { recheckAbsences } from '../src/absence-recheck.mjs';
import { reasonSummary } from '../src/report/json.mjs';

const origin = 'https://shop.example';
const page = (path, html, extra = {}) => ({ url: origin + path, normalized_url: origin + path, status: 200,
  headers: { 'content-type': 'text/html' }, html, decoded_sha256: sha256(html), depth: 1, ...extra });
const config = { url: origin + '/', lang: 'ko', engines: ['google', 'naver', 'ai'], offline: true };
const fails = (audit, id, path) => audit.checks.filter(row => row.check_id === id && row.status === 'fail' &&
  (!path || row.url === origin + path));
// Each page drawn in the browser exactly as its HTML reads.
const drawnAs = pages => ({ rendered: pages.map(row => ({ url: row.url, rendered_html: row.html })) });
const korean = '우리 가게는 매일 아침 열 시에 문을 열고 저녁 여덟 시에 닫습니다. 수리 문의는 전화로 받습니다. '.repeat(6);
const french = 'Lame de scie à ruban pour le bois, livraison rapide et prix bas pour toute la famille. '.repeat(6);
const shell = (lang, body, head = '') => '<html lang="' + lang + '"><head><title>' + body.slice(0, 20) + '</title>' + head +
  '</head><body><h1>' + body.slice(0, 10) + '</h1><p>' + body + '</p></body></html>';

test('a hacked page in another language gets one finding to remove it, not advice to polish it', async () => {
  const home = page('/', shell('ko', korean + ' 전화 02-2135-8801'), { depth: 0 });
  const spam = page('/details/lame-de-scie', shell('fr-FR', french, '<link rel="alternate" hreflang="fr-FR" href="/details/lame-de-scie">'));
  const english = page('/en/', shell('en', 'We repair phones and laptops in Seoul every day of the week. '.repeat(6)));
  const version = page('/fr/', shell('fr', french, '<link rel="alternate" hreflang="ko" href="/">'));
  // bloomandgreen (8th-12th replay): Japanese pages under -ja.html that name their English twin, or give the shop's phone.
  const twin = page('/delivery-ja.html', shell('ja', french, '<link rel="alternate" hreflang="en" href="/delivery.html">'));
  const phone = page('/order-ja.html', shell('ja', french + ' ☎ +82 2 2135 8801'));
  const audit = await runAllChecks({ pages: [home, spam, english, version, twin, phone], config });
  assert.equal(fails(audit, 'site-injected-content', '/details/lame-de-scie')[0]?.reason, 'foreign_language_pages');
  // No other advice (description, preview) on the spam page; the site's own pages are still checked.
  assert.deepEqual(audit.checks.filter(row => row.url === spam.url && row.status === 'fail').map(row => row.check_id),
    ['site-injected-content']);
  assert.ok(fails(audit, 'meta-description-valid', '/').length);
  // An English page and marked language versions are the owner's.
  assert.equal(fails(audit, 'site-injected-content').length, 1);
  assert.equal(audit.aiSkip.has(spam.url), true);
});

test('board posts that repeat another business\'s phone number are named, the site\'s own number is not', async () => {
  const own = '02-875-5667';
  const home = page('/', shell('ko', korean + ' 전화 ' + own), { depth: 0 });
  const board = page('/board?list', shell('ko', korean + ' 무등록 운전연수 tel:010-2132-3111 '.repeat(12)));
  const notice = page('/notice', shell('ko', korean + (' 문의 ' + own).repeat(12)));
  const audit = await runAllChecks({ pages: [home, board, notice], config });
  const spam = fails(audit, 'site-injected-content');
  assert.deepEqual(spam.map(row => [row.url, row.reason, row.evidence.phone]), [[board.url, 'spam_posts', '010-2132-3111']]);
  // The board page is still the owner's page: its own advice stays, only the AI review skips it.
  assert.ok(fails(audit, 'meta-description-valid', '/board?list').length);
  assert.equal(audit.aiSkip.has(board.url), true);
  assert.equal(audit.aiSkip.has(notice.url), false);
});

test('an empty 200 answer is reported as unread, not as a page without a title', async () => {
  const home = page('/', '', { depth: 0, url: 'http://shop.example/', normalized_url: 'http://shop.example/' });
  const audit = await runAllChecks({ pages: [home], config: { ...config, url: 'http://shop.example/' } });
  assert.equal(audit.checks.find(row => row.check_id === 'http-status-ok')?.reason, 'empty_body');
  assert.equal(fails(audit, 'title-present-unique').length, 0);
  assert.equal(fails(audit, 'meta-description-valid').length, 0);
  // The address is known even though the body is not: a page served over http is still reported.
  assert.equal(audit.checks.filter(row => row.check_id === 'https-secure' && row.status === 'fail').length, 1);
});

test('an alert and a move in two script blocks are one alert page; a page with content is not', () => {
  assert.equal(alertExitPage({ html: '<script>alert("권한이 없습니다.");</script><script>top.window.location.href="/";</script>' }), true);
  assert.equal(alertExitPage({ html: '<h1>수리 안내</h1><p>' + korean + '</p><script>alert("a")</script><script>location.href="/"</script>' }), false);
});

test('the AI review reads posts, not lists of their excerpts', async () => {
  const post = page('/2026/11/19/guide/', '<html><body class="post-template-default single"><p>' + korean + '</p></body></html>');
  const tag = page('/tag/pc/', '<html><body class="archive tag tag-pc"><p>' + korean + '</p></body></html>');
  const author = page('/author/admin/', '<html><body><p>' + korean + '</p></body></html>');
  const queue = await buildJudgeQueue({ pages: [post, tag, author], judgeMode: 'all' });
  assert.deepEqual(queue.batches.flatMap(batch => batch.pages).map(row => row.url), [post.url]);
  assert.deepEqual(queue.skipped.map(row => row.reason), ['archive_listing', 'archive_listing']);
});

test('a "no answer" finding is dropped only when the full page answers it, and kept when it still holds', async () => {
  // The answer paragraph sits on every product page. It is too long for the short site summary the AI is given,
  // so it stays in each page's text: the AI reads it as a visitor does, and nothing on the page goes unseen.
  const answer = '비용은 간판 규격과 소재, 설치 환경에 따라 달라지며 방문 실측 후 견적을 드립니다. '.repeat(7).trim();
  const product = n => page('/product' + n, '<html><body><main><h1>간판 ' + n + '</h1><p>' + korean.slice(0, 60 + n) +
    '</p><h3>비용은 얼마인가요?</h3><p>' + answer + '</p></main></body></html>');
  const pages = [1, 2, 3, 4].map(product);
  const siteChrome = new Set([answer]);
  const queue = await buildJudgeQueue({ pages, siteChrome, judgeMode: 'all' });
  assert.ok(queue.batches[0].pages[0].text_utf8.includes(answer));
  const bodies = fullBodies({ queue, pages, siteChrome, rendered: drawnAs(pages) });
  assert.equal(bodies.get(pages[0].url).unseen, 0);
  assert.ok(bodies.get(pages[0].url).full.includes(answer.slice(0, 40)));
  const entry = (n, unit_id, extra = {}) => ({ url: pages[n].url, unit_id, verdict: 'partial', quote: '비용은 얼마인가요?',
    reason: '질문에 답이 없습니다.', evidence_sha256: pages[n].decoded_sha256, ...extra });
  const judgeFileData = { eval_version: queue.eval_version, entries: [
    entry(0, 'answer_clarity'), entry(1, 'answer_clarity'), entry(2, 'claim_support', { quote: '간판 ' + 3 }), entry(3, 'answer_clarity'),
  ] };
  const replies = { [pages[0].url]: { verdict: 'answered', quote: answer }, [pages[1].url]: { verdict: 'answered', quote: '없는 문장' },
    [pages[2].url]: { verdict: 'still' }, [pages[3].url]: { verdict: 'unsure' } };
  const ask = async prompt => JSON.stringify({ entries: [...prompt.matchAll(/^Page (\S+)\nFindings:\n(\{.*\})$/gm)]
    .map(([, url, line]) => ({ id: JSON.parse(line).id, ...replies[url] })) });
  const receipt = await recheckAbsences({ judgeFileData, queue, bodies, runner: 'claude', ask });
  // Nothing was hidden from the AI, so only the finding repeated on many pages is looked at again; the single
  // claim_support finding is left as the AI gave it.
  assert.deepEqual([receipt.answered, receipt.still, receipt.unverified], [1, 0, 2]);
  const results = await applyJudgeFile({ queue, judgeFileData, pages });
  const status = n => results.find(row => row.url === pages[n].url && row.unit_id === judgeFileData.entries[n].unit_id);
  assert.equal(status(0).status, 'pass');
  assert.equal(status(0).quote, answer);
  // A quote that is not on the page does not drop the finding silently: the finding becomes unknown.
  assert.equal(status(1).status, 'unknown');
  assert.equal(status(2).status, 'partial');
  assert.equal(status(3).reason, 'absence_unverified');
});

test('the same "missing" finding on several pages is checked again even when nothing was taken out', async () => {
  const pages = [1, 2, 3].map(n => page('/faq' + n, '<html><body><main><h1>안내 ' + n + '</h1><p>' + korean.slice(n) + '</p></main></body></html>'));
  const queue = await buildJudgeQueue({ pages, judgeMode: 'all' });
  const bodies = fullBodies({ queue, pages, rendered: drawnAs(pages) });
  const entries = pages.map(row => ({ url: row.url, unit_id: 'source_transparency', verdict: 'partial', quote: '안내', reason: '출처 없음',
    evidence_sha256: row.decoded_sha256 }));
  let asked = 0;
  const ask = async prompt => { asked++; return JSON.stringify({ entries: [...prompt.matchAll(/"id":"([^"]+)"/g)].map(([, id]) => ({ id, verdict: 'still' })) }); };
  const receipt = await recheckAbsences({ judgeFileData: { entries }, queue, bodies, runner: 'claude', ask });
  assert.equal(receipt.findings, 3);
  assert.equal(receipt.still, 3);
  assert.equal(asked, 1);
  // One page with one such finding and nothing taken out is not asked about again.
  const single = await recheckAbsences({ judgeFileData: { entries: entries.slice(0, 1) }, queue, bodies, runner: 'claude', ask });
  assert.equal(single.findings, 0);
});

test('a title that repeats a word and a page with no canonical get advice that fits them', () => {
  const titles = [{ check_id: 'title-present-unique', status: 'fail', reason: 'title_word_repeated', evidence: { word: '유심' } }];
  assert.match(reasonSummary(titles, 'title-present-unique', 'ko'), /같은 낱말이 되풀이됩니다\(「유심」\)/);
  assert.equal(reasonSummary([...titles, { check_id: 'title-present-unique', status: 'fail', reason: 'title_duplicate' }],
    'title-present-unique', 'ko'), null);
  const canonical = [{ check_id: 'canonical-consistent', status: 'fail', reason: 'canonical_missing' }];
  assert.match(reasonSummary(canonical, 'canonical-consistent', 'ko'), /canonical\)가 없습니다/);
});
