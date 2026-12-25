// Causes found on the 21st batch of unseen sites (2026-12-26). Each test pins one cause and keeps the true finding
// next to it, so the fix cannot hide a real problem.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sha256 } from '../src/cas.mjs';
import { runAllChecks } from '../src/checks/index.mjs';
import { sameAddress } from '../src/checks/content-meta.mjs';
import { boardListing } from '../src/checks/page-context.mjs';
import { buildJudgeQueue, clientDrawn, fullBodies } from '../src/judge.mjs';
import { recheckAbsences } from '../src/absence-recheck.mjs';
import { reasonSummary } from '../src/report/json.mjs';

const origin = 'https://shop.example';
const page = (path, html, extra = {}) => ({ url: origin + path, normalized_url: origin + path, status: 200,
  headers: { 'content-type': 'text/html' }, html, decoded_sha256: sha256(html), depth: 1, ...extra });
const config = { url: origin + '/', lang: 'ko', engines: ['google', 'naver', 'ai'], offline: true };
const korean = '정원 공사는 현장 실측 뒤 설계안을 드리고, 공사 기간은 보통 이 주에서 삼 주가 걸립니다. '.repeat(5);
const article = '이 현장은 마당 잔디를 걷어 내고 자갈길과 소나무 세 그루를 심었습니다. 공사비는 천이백만 원이 들었습니다. '.repeat(4);
const absentEntry = (row, unit_id = 'answer_clarity') => ({ url: row.url, unit_id, verdict: 'partial', quote: '공사 기간',
  reason: '공사비 질문에 답이 없습니다.', evidence_sha256: row.decoded_sha256 });

test('a "missing" finding on a page never drawn is not confirmed; on a drawn page read whole it stands', async () => {
  const drawn = page('/a', '<html><body><main><h1>정원 A</h1><p>' + korean + '</p></main></body></html>');
  const undrawn = page('/b', '<html><body><main><h1>정원 B</h1><p>' + korean + '</p></main></body></html>');
  const pages = [drawn, undrawn];
  const queue = await buildJudgeQueue({ pages, judgeMode: 'all' });
  const bodies = fullBodies({ queue, pages, rendered: { rendered: [{ url: drawn.url, rendered_html: drawn.html }] } });
  const entries = [absentEntry(drawn), absentEntry(undrawn)];
  let asked = 0;
  const receipt = await recheckAbsences({ judgeFileData: { entries }, queue, bodies, runner: 'claude', ask: async () => { asked++; return '{}'; } });
  assert.equal(asked, 0);
  assert.equal(receipt.undrawn, 1);
  assert.equal(entries[0].verdict, 'partial');
  assert.deepEqual([entries[1].verdict, entries[1].reason, entries[1].unverified_reason], ['unknown', 'absence_unverified', '공사비 질문에 답이 없습니다.']);
});

test('a page drawn after the AI read its HTML is read again whole: the article only in <noscript> answers the finding', async () => {
  // designpine: the server bailed out of drawing the article, which sits only in <noscript>; the browser draws it.
  const html = '<html><body><main><h1>용인 정원</h1><!--$!--><template data-dgst="BAILOUT_TO_CLIENT_SIDE_RENDERING"></template>' +
    '<div class="skeleton"></div><!--/$--><noscript><p>' + article + '</p></noscript><p>' + korean + '</p></main></body></html>';
  const portfolio = page('/portfolio/yongin', html);
  const queue = await buildJudgeQueue({ pages: [portfolio], judgeMode: 'all' });
  assert.ok(!queue.batches[0].pages[0].text_utf8.includes('자갈길'));
  const rendered = { rendered: [{ url: portfolio.url, rendered_html: '<html><body><main><h1>용인 정원</h1><p>' + article + '</p><p>' + korean + '</p></main></body></html>' }] };
  const bodies = fullBodies({ queue, pages: [portfolio], rendered });
  assert.ok(bodies.get(portfolio.url).unseen > 0);
  const entries = [absentEntry(portfolio)];
  const ask = async prompt => {
    assert.match(prompt, /자갈길/);
    return JSON.stringify({ entries: [{ id: '0:0', verdict: 'answered', quote: '공사비는 천이백만 원이 들었습니다.' }] });
  };
  const receipt = await recheckAbsences({ judgeFileData: { entries }, queue, bodies, runner: 'claude', ask });
  assert.equal(receipt.answered, 1);
  assert.equal(entries[0].verdict, 'pass');
});

test('a body left for the browser to draw is marked for drawing; a tracking <noscript> is not', () => {
  assert.equal(clientDrawn('<div><!--$!--><template data-dgst="BAILOUT_TO_CLIENT_SIDE_RENDERING"></template></div>'), true);
  assert.equal(clientDrawn('<noscript><p>' + article.repeat(2) + '</p></noscript>'), true);
  assert.equal(clientDrawn('<noscript><iframe src="https://www.googletagmanager.com/ns.html?id=GTM-1"></iframe></noscript><p>' + korean + '</p>'), false);
});

test('a theme showing the home body at every address may name the home as canonical; a page of its own may not', async () => {
  const canon = '<link rel="canonical" href="https://shop.example">';
  const body = '<nav>점심코스 코스 메인요리</nav><p>' + korean + '</p>';
  const doc = (title, main = '') => '<html><head><title>' + title + '</title>' + canon + '</head><body>' + body + main + '</body></html>';
  const pages = [page('/', doc('대려도'), { depth: 0 }), page('/menu/', doc('MENU | 대려도')),
    page('/guide/', doc('안내 | 대려도', '<p>' + article + '</p>'))];
  const audit = await runAllChecks({ pages, config });
  assert.deepEqual(audit.checks.filter(row => row.check_id === 'canonical-consistent' && row.status === 'fail')
    .map(row => [row.url.replace(origin, ''), row.reason]), [['/guide/', 'canonical_to_home']]);
});

test('one address written with a bracketed dong and a short province is the same address; another number is not', () => {
  assert.equal(sameAddress('경기 고양시 덕양구 화정로 53-1 (화정동) 501호', '경기도 고양시 덕양구 화정로 53-1, 501호 10497'), true);
  assert.equal(sameAddress('서울 강남구 테헤란로 1', '서울특별시 강남구 테헤란로 12'), false);
});

test('a board list page is a list of posts, not a page of its own; the post it opens is', () => {
  const rows = [1, 2, 3, 4, 5, 6].map(n => '<a href="board.php?b_id=nm_faq&amp;cmd=view&amp;num=' + n + '">질문 ' + n + '</a>').join('');
  assert.equal(boardListing({ url: 'https://shop.example/board/board.php?b_id=nm_faq', html: '<body>' + rows + '</body>' }), true);
  assert.equal(boardListing({ url: 'https://shop.example/board/board.php?b_id=nm_faq&cmd=view&num=3', html: '<body>' + rows + '</body>' }), false);
});

test('a link that runs a script is told as one crawlers cannot follow, not as one that does not open', () => {
  const checks = [{ check_id: 'internal-links-healthy', status: 'fail', reason: 'javascript_link',
    evidence: { issues: [{ reason: 'javascript_link', href: "javascript:goPage('/list?page=2')" }] } }];
  const text = reasonSummary(checks, 'internal-links-healthy', 'ko');
  assert.match(text, /검색 로봇은 따라가지 못해/);
  assert.doesNotMatch(text, /눌러도 열리지 않는/);
});
