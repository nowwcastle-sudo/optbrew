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

test('an error notice served with 200 is one site finding, not title and heading advice; a short real page is a page', async () => {
  const home = page('/', shell('ko', korean), { depth: 0 });
  // oilboync (24th batch): an RSS address that prints one line as plain text, and gnuboard's error page whose only
  // heading repeats the title.
  const rss = page('/rss/rss.php', 'RSS 보기가 가능한 게시판이 없습니다.');
  const board = page('/bbs/qalist.php', '<html><head><title>오류안내 페이지 > 오일보이</title></head><body>' +
    '<h1 class="sound_only">오류안내 페이지 > 오일보이</h1><script>var x = 1;</script></body></html>');
  // Short but real: a staff profile popup (jinmusic) and a page whose menu leads on.
  const profile = page('/teacher', '<html><head><title>강사 소개</title></head><body><p>부원장 정관우</p></body></html>');
  const contact = page('/contact', '<html><head><title>오시는 길</title></head><body><nav><a href="/">홈</a><a href="/a">소개</a>' +
    '<a href="/b">문의</a></nav><p>문의 내용이 없습니다. 전화 주세요.</p></body></html>');
  const audit = await runAllChecks({ pages: [home, rss, board, profile, contact], config });
  const soft = fails(audit, 'http-status-ok').filter(row => row.reason === 'soft_error_page');
  assert.deepEqual(soft.map(row => row.url).sort(), [board.url, rss.url]);
  assert.ok(soft.every(row => row.template_id === 'soft_error_page'));
  // Only that finding (and https) stands on the error pages: no title, heading or description advice.
  for (const url of [rss.url, board.url]) assert.deepEqual(audit.checks.filter(row => row.url === url && row.status === 'fail')
    .map(row => row.check_id).filter(id => id !== 'https-secure'), ['http-status-ok']);
  assert.ok(fails(audit, 'meta-description-valid', '/teacher').length);
  assert.equal(fails(audit, 'http-status-ok', '/contact').length, 0);
  assert.equal(reasonSummary(soft, 'http-status-ok', 'ko').startsWith('정상 응답(200)으로 열리지만'), true);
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

test('an "I cannot tell" from the shortened copy is settled on the full text; a kept finding takes the second look\'s reason', async () => {
  // mujupension (24th batch): the room's details sat in lines taken out as repeated, and the AI could not tell.
  const full = '대나무 207호 객실 정보. 원룸형, 욕실 1개, 최대 4인. 국화 208호 객실 정보.';
  const url = n => origin + '/room' + n;
  const bodies = new Map([1, 2, 3, 4].map(n => [url(n), { full, unseen: 2, drawn: true }]));
  const entries = [
    { url: url(1), unit_id: 'answer_clarity', verdict: 'unknown', reason: '객실 정보가 본문에 없어 판단하기 어렵습니다.' },
    { url: url(2), unit_id: 'answer_clarity', verdict: 'unknown', reason: '객실 정보가 본문에 없어 판단하기 어렵습니다.' },
    { url: url(3), unit_id: 'answer_clarity', verdict: 'unknown', reason: 'absence_unverified' },
    { url: url(4), unit_id: 'claim_support', verdict: 'partial', quote: '대나무 207호', reason: '모든 객실이 넓다고 하지만 근거가 없습니다.' },
  ];
  const replies = { [url(1)]: { verdict: 'answered', quote: '원룸형, 욕실 1개, 최대 4인.' },
    [url(2)]: { verdict: 'still', quote: '국화 208호 객실 정보.', why: '208호의 구성과 인원이 없습니다.' },
    [url(4)]: { verdict: 'still', why: '객실 크기 근거가 없습니다.' } };
  const ask = async prompt => JSON.stringify({ entries: [...prompt.matchAll(/^Page (\S+)\nFindings:\n((?:\{.*\}\n)+)/gm)]
    .flatMap(([, page, lines]) => lines.trim().split('\n').map(line => ({ id: JSON.parse(line).id, ...replies[page] }))) });
  await recheckAbsences({ judgeFileData: { entries }, bodies, runner: 'claude', ask });
  assert.deepEqual(entries.map(entry => entry.verdict), ['pass', 'partial', 'unknown', 'partial']);
  assert.equal(entries[1].quote, '국화 208호 객실 정보.');
  // A skip code is not an AI's "cannot tell": it is not asked about.
  assert.equal(entries[2].reason, 'absence_unverified');
  assert.equal(entries[3].reason, '객실 크기 근거가 없습니다.');
});

test('terms of use in a read-only text box are page text; an empty or editable box is not', async () => {
  const terms = '제1조 목적 이 약관은 회원 가입과 서비스 이용 조건을 정합니다. ';
  const register = page('/register', '<html><body><main><h1>회원가입 약관</h1><textarea readonly>' + terms + '</textarea>' +
    '<textarea name="memo">메모를 입력하세요</textarea><p>' + korean.slice(0, 80) + '</p></main></body></html>');
  const queue = await buildJudgeQueue({ pages: [register], judgeMode: 'all' });
  const text = queue.batches[0].pages[0].text_utf8;
  assert.ok(text.includes('제1조 목적'));
  assert.ok(!text.includes('메모를 입력하세요'));
});

test('a title that repeats a word and a page with no canonical get advice that fits them', () => {
  const titles = [{ check_id: 'title-present-unique', status: 'fail', reason: 'title_word_repeated', evidence: { word: '유심' } }];
  assert.match(reasonSummary(titles, 'title-present-unique', 'ko'), /같은 낱말이 되풀이됩니다\(「유심」\)/);
  assert.equal(reasonSummary([...titles, { check_id: 'title-present-unique', status: 'fail', reason: 'title_duplicate' }],
    'title-present-unique', 'ko'), null);
  const canonical = [{ check_id: 'canonical-consistent', status: 'fail', reason: 'canonical_missing' }];
  assert.match(reasonSummary(canonical, 'canonical-consistent', 'ko'), /canonical\)가 없습니다/);
});

test('25th batch: streamed React parts are page text, cookie-check screens are unread, a cross-site canonical gets both ways', async () => {
  const { headingOutline } = await import('../src/html.mjs');
  const { challengeBody } = await import('../src/checks/page-context.mjs');
  const { fixExample } = await import('../src/report/fix-examples.mjs');
  // lesfleurs: Next.js sends the body inside <div hidden id="S:0"> and moves it over <template id="B:0">.
  const streamed = '<body><template id="B:0"></template><div hidden id="S:0"><h1>생화 꽃바구니</h1><h2>가격</h2></div>' +
    '<script>$RC("B:0","S:0")</script></body>';
  assert.deepEqual(headingOutline(streamed).map(h => h.level), [1, 2]);
  // A hidden dialog stays hidden.
  assert.deepEqual(headingOutline('<h1>본문</h1><div hidden id="popup"><h1>쿠폰</h1></div>').map(h => h.level), [1]);
  // kgfc (wait text) and jinjihan (no text at all) send a cookie-check script in place of the page.
  const cookie = '<script>document.cookie="CUPID="+toHex(slowAES.decrypt(c,2,a,b));location.href="http://x.kr/?ckattempt=1";</script>';
  assert.equal(challengeBody('<html><body>' + cookie + '<h1>자동등록방지를 위해 보안절차를 거치고 있습니다.</h1></body></html>'), true);
  assert.equal(challengeBody('<html><body>' + cookie + '</body></html>'), true);
  // A real page that mentions spam protection on its form is a page.
  assert.equal(challengeBody('<html><title>문의</title><body><p>' + '상담 내용을 남겨 주세요. '.repeat(20) +
    '</p><p>자동등록방지 문자를 입력하세요.</p></body></html>'), false);
  // 다린: the Korean-letter domain's canonical names darinjeju.com on purpose. The summary gives both ways.
  const row = { check_id: 'canonical-consistent', status: 'fail', reason: 'canonical_cross_origin', url: 'https://xn--2j1by2kqrnvza.com/',
    normalized_url: 'https://xn--2j1by2kqrnvza.com/', evidence: { canonical: 'https://darinjeju.com/' } };
  const summary = reasonSummary([row], 'canonical-consistent', 'ko');
  assert.match(summary, /https:\/\/darinjeju\.com/);
  assert.match(summary, /301/);
  assert.match(summary, /이 주소가 대표 주소라면/);
  assert.match(fixExample('canonical-consistent', 'ko', { page: 'https://xn--2j1by2kqrnvza.com/', canonicalElsewhere: true }), /301.*canonical/);
});

test('PR #126 review: a long inline style does not hide a page body; a shared shell keeps per-page canonical guidance', async () => {
  const { challengeBody } = await import('../src/checks/page-context.mjs');
  const { fixExample } = await import('../src/report/fix-examples.mjs');
  const page = '<html><head><script src="/___verify"></script><style>' + 'a{color:red}'.repeat(6000) + '</style></head><body><p>' +
    '상담 시간은 평일 9시부터 6시까지입니다. '.repeat(20) + '</p></body></html>';
  assert.equal(challengeBody(page), false);
  const shared = fixExample('canonical-consistent', 'ko', { page: 'https://shop.example/', canonicalElsewhere: true, sharedShell: true });
  assert.doesNotMatch(shared, /href="https:\/\/shop\.example\/"/);
});
