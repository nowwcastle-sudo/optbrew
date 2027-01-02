import assert from 'node:assert/strict';
import test from 'node:test';
import { recheckAbsences } from '../../src/absence-recheck.mjs';
import { sameAddress } from '../../src/checks/content-meta.mjs';
import { accessBlocked, emptyBody } from '../../src/checks/crawl-index.mjs';
import { runAllChecks } from '../../src/checks/index.mjs';
import { alertExitPage, archiveListing, boardListing, canonicalToHome, challengeBody, softErrorPage } from '../../src/checks/page-context.mjs';
import { ownerType } from '../../src/checks/schema-types.mjs';
import { headingOutline, linkHrefs, visibleText } from '../../src/html.mjs';
import { buildJudgeQueue, clientDrawn, pagesToDraw } from '../../src/judge.mjs';
import { normalizePhone, phoneNumbers } from '../../src/phones.mjs';
import { buildReportJson, reasonSummary } from '../../src/report/json.mjs';
import { runSecondCheck } from '../../src/second-check.mjs';
import { scoreAudit } from '../../src/score.mjs';

const ORIGIN = 'https://fixture.example';
const BODY = '안내 문구와 서비스 설명이 충분히 들어 있는 본문 단락입니다. '.repeat(10);
const mkPage = (path, html, extra = {}) => ({
  url: ORIGIN + path,
  final_url: ORIGIN + path,
  normalized_url: ORIGIN + (path === '/' ? '/' : path.replace(/\/$/, '')),
  status: 200,
  headers: { 'content-type': 'text/html; charset=utf-8' },
  html,
  decoded_sha256: 'a'.repeat(64),
  ...extra,
});
const baseHead = (title = '대표 안내', extra = '') =>
  `<head><meta charset="utf-8"><title>${title}</title><meta name="description" content="${title} 상세 페이지 설명입니다."><meta name="viewport" content="width=device-width, initial-scale=1">${extra}</head>`;

test('01: schema.org Bakery subtype satisfies ownerType and naver-channels-marked sameAs', async () => {
  assert.equal(ownerType('Bakery'), true);
  const ld = JSON.stringify({
    '@context': 'https://schema.org', '@type': 'Bakery', name: '한옥베이커리',
    url: ORIGIN + '/', sameAs: ['https://blog.naver.com/hanokbakery', 'https://www.instagram.com/hanokbakery'],
  });
  const home = mkPage('/', `<!doctype html><html lang="ko">${baseHead('한옥베이커리', `<script type="application/ld+json">${ld}</script>`)}<body><h1>한옥베이커리</h1><p>${BODY}</p><a href="https://blog.naver.com/hanokbakery">블로그</a><a href="https://www.instagram.com/hanokbakery">인스타</a></body></html>`);
  const res = await runAllChecks({ pages: [home], config: { url: ORIGIN + '/', lang: 'ko', engines: ['google', 'naver', 'ai'] } });
  const row = res.checks.find(r => r.check_id === 'naver-channels-marked');
  assert.equal(row?.status, 'pass');
});

test('02: Article missing only dateModified routes to review while missing datePublished fails', async () => {
  const pubOnly = `<script type="application/ld+json">{"@context":"https://schema.org","@type":"Article","headline":"공지","datePublished":"2026-05-01T09:00:00+09:00"}</script>`;
  const noDates = `<script type="application/ld+json">{"@context":"https://schema.org","@type":"Article","headline":"공지2"}</script>`;
  const p1 = mkPage('/post-1', `<!doctype html><html lang="ko">${baseHead('공지 1', pubOnly)}<body><h1>공지 1</h1><p>${BODY}</p></body></html>`);
  const p2 = mkPage('/post-2', `<!doctype html><html lang="ko">${baseHead('공지 2', noDates)}<body><h1>공지 2</h1><p>${BODY}</p></body></html>`);
  const res = await runAllChecks({ pages: [p1, p2], config: { url: ORIGIN + '/post-1', lang: 'ko' } });
  const r1 = res.checks.find(r => r.check_id === 'content-dates-present' && r.url.endsWith('/post-1'));
  const r2 = res.checks.find(r => r.check_id === 'content-dates-present' && r.url.endsWith('/post-2'));
  assert.equal(r1?.excluded_reason, 'date_modified_missing');
  assert.equal(r2?.status, 'fail');
});

test('03: lazy LCP image with unloaded_styles > 0 moves to review; unloaded_styles === 0 stays fail', async () => {
  const p1 = mkPage('/a', `<!doctype html><html lang="ko">${baseHead('화면 A')}<body><h1>화면 A</h1><img src="/hero.jpg" alt="대표" loading="lazy"><p>${BODY}</p></body></html>`);
  const p2 = mkPage('/b', `<!doctype html><html lang="ko">${baseHead('화면 B')}<body><h1>화면 B</h1><img src="/hero2.jpg" alt="대표2" loading="lazy"><p>${BODY}</p></body></html>`);
  const lcp = { tag: 'img', loading: 'lazy', fetchpriority: null, src: ORIGIN + '/hero.jpg', size: 90000, text_size: 80000 };
  const rendered = {
    available: true,
    rendered: [
      { url: p1.url, rendered_html: p1.html, rendered_text: BODY, unloaded_styles: 2, lcp_element: lcp, broken_images: [] },
      { url: p2.url, rendered_html: p2.html, rendered_text: BODY, unloaded_styles: 0, lcp_element: lcp, broken_images: [] },
    ],
  };
  const res = await runAllChecks({ pages: [p1, p2], rendered, config: { url: p1.url, lang: 'ko' } });
  assert.equal(res.checks.find(r => r.check_id === 'lcp-image-eager' && r.url === p1.url)?.excluded_reason, 'lcp_image_lazy_styles_unloaded');
  assert.equal(res.checks.find(r => r.check_id === 'lcp-image-eager' && r.url === p2.url)?.status, 'fail');
});

test('04: second-check protects markup-confirmed googlebot noindex P0 while routing doubted title finding to ai_doubt', async () => {
  const p1 = mkPage('/', `<!doctype html><html lang="ko">${baseHead('홈 안내', '<meta name="googlebot" content="noindex">')}<body><h1>안내</h1><p>${BODY}</p></body></html>`, { from_sitemap: true });
  const p2 = mkPage('/sub', `<!doctype html><html lang="ko">${baseHead('코드 코드 코드 안내')}<body><h1>서브</h1><p>${BODY}</p></body></html>`);
  const evald = await runAllChecks({ pages: [p1, p2], config: { url: p1.url, lang: 'ko' } });
  const out = await runSecondCheck({
    checks: evald.checks, anomalies: evald.anomalies, pages: [p1, p2], lang: 'ko', runner: 'claude', site: p1.url,
    ask: async () => JSON.stringify({ entries: [{ id: 0, fits_page: 'no', fix_safe: 'no', why: '약어 반복임' }, { id: 1, fits_page: 'no', fix_safe: 'no', why: '오판 시도' }] }),
  });
  assert.equal(out.checks.find(r => r.check_id === 'index-meta-noindex' && r.url === p1.url)?.status, 'fail');
  assert.equal(out.checks.find(r => r.check_id === 'title-present-unique' && r.url === p2.url)?.reason, 'moved_to_review');
  assert.ok(out.anomalies.some(a => a.check_id === 'title-present-unique' && a.review_note === 'ai_doubt'));
});

test('05: alert and location redirect split across two script blocks is recognized as alertExitPage', async () => {
  const p = mkPage('/secret', '<!doctype html><html><head><title>안내</title></head><body><script>alert("권한이 없습니다.");</script><script>top.window.location.href="/list";</script></body></html>');
  assert.equal(alertExitPage(p), true);
  const res = await runAllChecks({ pages: [mkPage('/', `<!doctype html><html lang="ko">${baseHead('홈')}<body><h1>홈</h1><p>${BODY}</p></body></html>`), p], config: { url: ORIGIN + '/', lang: 'ko' } });
  assert.equal(res.checks.find(r => r.check_id === 'heading-h1-structure' && r.url === p.url)?.reason, 'alert_exit_page');
});

test('06: HTTP 200 with 0-byte body reports empty_body unknown without fabricating missing-title failures', async () => {
  const blank = mkPage('/empty', '<!-- empty -->');
  assert.equal(emptyBody(blank), true);
  const res = await runAllChecks({ pages: [blank], config: { url: blank.url, lang: 'ko' } });
  assert.equal(res.checks.find(r => r.check_id === 'http-status-ok')?.reason, 'empty_body');
  assert.equal(res.checks.some(r => r.check_id === 'title-present-unique' && r.status === 'fail'), false);
});

test('07: foreign-language page without hreflang twin or owner contact fails site-injected-content while linked twin passes', async () => {
  const home = mkPage('/', `<!doctype html><html lang="ko">${baseHead('우리상점')}<body><h1>우리상점</h1><p>문의 02-555-1234 ${BODY}</p></body></html>`);
  const hacked = mkPage('/fr-bag', `<!doctype html><html lang="fr">${baseHead('Boutique Luxe')}<link rel="alternate" hreflang="fr-FR" href="${ORIGIN}/fr-bag"><body><h1>Sac de luxe</h1><p>${'Achetez maintenant livraison rapide en France '.repeat(12)}</p></body></html>`);
  const twin = mkPage('/ja-info', `<!doctype html><html lang="ja">${baseHead('ご案内')}<link rel="alternate" hreflang="ja" href="${ORIGIN}/ja-info"><link rel="alternate" hreflang="ko" href="${ORIGIN}/"><body><h1>ご案内</h1><p>${'ご案内ページです。詳細はこちらをご覧ください。'.repeat(12)}</p></body></html>`);
  const res = await runAllChecks({ pages: [home, hacked, twin], config: { url: home.url, lang: 'ko' } });
  const fails = res.checks.filter(r => r.check_id === 'site-injected-content' && r.status === 'fail');
  assert.deepEqual(fails.map(r => [r.url, r.reason]), [[hacked.url, 'foreign_language_pages']]);
  assert.equal(res.aiSkip.has(hacked.url), true);
  assert.equal(res.aiSkip.has(twin.url), false);
});

test('08: board page repeating a foreign phone >= 8 times fails spam_posts while owner phone repeats pass', async () => {
  const home = mkPage('/', `<!doctype html><html lang="ko">${baseHead('공식센터')}<body><h1>공식센터</h1><p>대표전화 02-777-8888 ${BODY}</p></body></html>`);
  const spam = mkPage('/board', `<!doctype html><html lang="ko">${baseHead('자유게시판')}<body><h1>게시판</h1><p>${'타업체 출장수리 010-9999-1111 '.repeat(10)}</p></body></html>`);
  const legit = mkPage('/faq', `<!doctype html><html lang="ko">${baseHead('자주묻는질문')}<body><h1>질문</h1><p>${'고객센터 02-777-8888 '.repeat(10)}</p></body></html>`);
  const res = await runAllChecks({ pages: [home, spam, legit], config: { url: home.url, lang: 'ko' } });
  const fails = res.checks.filter(r => r.check_id === 'site-injected-content' && r.status === 'fail');
  assert.deepEqual(fails.map(r => [r.url, r.reason]), [[spam.url, 'spam_posts']]);
});

test('09: WordPress archive body class and category paths are skipped by buildJudgeQueue', async () => {
  const arch = mkPage('/category/notices/', `<!doctype html><html lang="ko">${baseHead('공지 분류')}<body class="archive category"><h1>공지 분류</h1><p>${BODY}</p></body></html>`);
  assert.equal(archiveListing(arch), true);
  const queue = await buildJudgeQueue({ pages: [arch], judgeMode: 'all', config: { lang: 'ko' } });
  assert.equal(queue.skipped[0]?.reason, 'archive_listing');
});

test('10: board list linking to >= 5 numbered post rows is detected as boardListing', () => {
  const links = [1, 2, 3, 4, 5].map(n => `<a href="/bbs/board.php?bo_table=qna&wr_id=${n}">질문 ${n}</a>`).join('');
  const list = mkPage('/bbs/board.php?bo_table=qna', `<!doctype html><html lang="ko">${baseHead('질문답변')}<body><h1>질문답변</h1>${links}<p>${BODY}</p></body></html>`, { normalized_url: ORIGIN + '/bbs/board.php?bo_table=qna' });
  assert.equal(boardListing(list), true);
});

test('11: immediate location.replace pass-through page is exempt from heading findings but checked for broken outgoing links', async () => {
  const home = mkPage('/', `<!doctype html><html lang="ko">${baseHead('홈')}<body><h1>홈</h1><p>${BODY}</p><a href="/legacy">구주소</a></body></html>`);
  const move = mkPage('/legacy', '<!doctype html><html><head><title>이동</title></head><body><a href="/dead">이동</a><script>location.replace("/dead");</script></body></html>');
  const dead = mkPage('/dead', 'Not Found', { status: 404 });
  const res = await runAllChecks({ pages: [home, move, dead], config: { url: home.url, lang: 'ko' } });
  assert.equal(res.checks.find(r => r.check_id === 'heading-h1-structure' && r.url === move.url)?.reason, 'script_move_page');
  assert.equal(res.checks.find(r => r.check_id === 'internal-links-healthy' && r.url === move.url)?.status, 'fail');
});

test('12: CMS document mounted at both /bbs/about and /cms/bbs/about counts once for title uniqueness', async () => {
  const html = `<!doctype html><html lang="ko">${baseHead('회사소개')}<body><h1>회사소개</h1><p>${BODY}</p></body></html>`;
  const a = mkPage('/bbs/about', html);
  const b = mkPage('/cms/bbs/about', html);
  const res = await runAllChecks({ pages: [a, b], config: { url: a.url, lang: 'ko' } });
  assert.ok(res.checks.filter(r => r.check_id === 'title-present-unique').every(r => r.status === 'pass'));
});

test('13: simultaneous http and https twin uses https example_url in report clusters', () => {
  const httpUrl = 'http://fixture.example/about';
  const httpsUrl = 'https://fixture.example/about';
  const pHttp = { url: httpUrl, final_url: httpUrl, normalized_url: httpUrl, status: 200, html: '<title>소개</title><h1>소개</h1>' };
  const pHttps = { url: httpsUrl, final_url: httpsUrl, normalized_url: httpsUrl, status: 200, html: '<title>소개</title><h1>소개</h1>' };
  const checks = [{ check_id: 'meta-description-valid', url: httpUrl, normalized_url: httpUrl, status: 'fail', reason: 'description_missing', severity: 'P1', applicable: true }];
  const scores = scoreAudit({ checks, pages: [pHttp, pHttps] });
  const rep = buildReportJson({ target: { url: httpsUrl, class: 'production', lang: 'ko', engines: ['google'] }, scores, pages: [pHttp, pHttps], checks });
  assert.equal(rep.clusters[0]?.example_url, httpsUrl);
});

test('14: gnuboard comment-mode parameters and sign-in return_url parameters do not trigger duplicate title failures', async () => {
  const postHtml = `<!doctype html><html lang="ko">${baseHead('시공후기 7번')}<body><h1>시공후기</h1><p>${BODY}</p></body></html>`;
  const p1 = mkPage('/board.php?bo_table=review&wr_id=7', postHtml, { normalized_url: ORIGIN + '/board.php?bo_table=review&wr_id=7' });
  const p2 = mkPage('/board.php?bo_table=review&w=c&wr_id=7&c_id=2', postHtml, { normalized_url: ORIGIN + '/board.php?bo_table=review&c_id=2&w=c&wr_id=7' });
  const loginHtml = `<!doctype html><html lang="ko">${baseHead('회원 로그인')}<body><h1>로그인</h1><form><input name="id"><input type="password" name="pw"></form></body></html>`;
  const l1 = mkPage('/login.php?url=/shop', loginHtml, { normalized_url: ORIGIN + '/login.php?url=%2Fshop' });
  const l2 = mkPage('/login.php?url=/cart', loginHtml, { normalized_url: ORIGIN + '/login.php?url=%2Fcart' });
  const res = await runAllChecks({ pages: [p1, p2, l1, l2], config: { url: p1.url, lang: 'ko' } });
  assert.ok(res.checks.filter(r => r.check_id === 'title-present-unique').every(r => r.status === 'pass'));
});

test('15: sitemap URL /guide.html reached via /guide sharing identical HTML is not flagged as orphan_sitemap_page', async () => {
  const guideHtml = `<!doctype html><html lang="ko">${baseHead('이용안내')}<body><h1>이용안내</h1><p>${BODY}</p></body></html>`;
  const home = mkPage('/', `<!doctype html><html lang="ko">${baseHead('홈')}<body><h1>홈</h1><p>${BODY}</p><a href="/guide">이용안내</a></body></html>`, { depth: 0 });
  const alias = mkPage('/guide', guideHtml, { depth: 1 });
  const listed = mkPage('/guide.html', guideHtml, { depth: 0, from_sitemap: true });
  const sitemaps = [{ url: ORIGIN + '/sitemap.xml', valid: true, status: 200, urls: [home.url, listed.url] }];
  const res = await runAllChecks({ pages: [home, alias, listed], sitemaps, discoveredCount: 3, config: { url: home.url, lang: 'ko' } });
  assert.ok(res.checks.filter(r => r.check_id === 'internal-links-healthy').every(r => r.status === 'pass'));
});

test('16: canonical pointing to home passes when subpath serves identical home body and fails when content differs', () => {
  const home = mkPage('/', `<!doctype html><html lang="ko">${baseHead('브랜드 홈')}<body><h1>홈</h1><p>${BODY}</p></body></html>`);
  const copy = mkPage('/menu', `<!doctype html><html lang="ko">${baseHead('메뉴 보기', `<link rel="canonical" href="${ORIGIN}/">`)}<body><h1>홈</h1><p>${BODY}</p></body></html>`);
  const distinct = mkPage('/pricing', `<!doctype html><html lang="ko">${baseHead('요금 안내', `<link rel="canonical" href="${ORIGIN}/">`)}<body><h1>요금표</h1><p>${'전혀 다른 요금 안내 상세 설명 문장입니다. '.repeat(12)}</p></body></html>`);
  assert.equal(canonicalToHome(copy, copy.url, [home, copy, distinct]), false);
  assert.equal(canonicalToHome(distinct, distinct.url, [home, copy, distinct]), true);
});

test('17: Korean province abbreviations, parenthetical dong names, and postal codes match in sameAddress', () => {
  assert.equal(
    sameAddress('경기 고양시 덕양구 화정로 53-1 (화정동) 501호 10499', '경기도 고양시 덕양구 화정로 53-1, 501호'),
    true,
  );
});

test('18: javascript:goPage paging link emits crawler-specific summary while file_download script link is ignored', async () => {
  const p = mkPage('/', `<!doctype html><html lang="ko">${baseHead('자료실')}<body><h1>자료실</h1><p>${BODY}</p><a href="javascript:file_download('/board/download/21')">첨부받기</a><a href="javascript:goPage('/news?page=2')">2쪽</a></body></html>`);
  const res = await runAllChecks({ pages: [p], config: { url: p.url, lang: 'ko' } });
  const linkRow = res.checks.find(r => r.check_id === 'internal-links-healthy');
  assert.equal(linkRow?.status, 'fail');
  assert.equal(linkRow?.evidence?.issues?.length, 1);
  assert.equal(linkRow?.evidence?.issues?.[0]?.reason, 'javascript_link');
  assert.match(reasonSummary(res.checks, 'internal-links-healthy', 'ko') ?? '', /자바스크립트로만 열립니다/);
});

test('19: noscript >= 400-char body triggers clientDrawn/pagesToDraw and recheckAbsences overturns boilerplate-stripped false absence', async () => {
  const nsHtml = `<!doctype html><html lang="ko">${baseHead('아티클')}<body><div id="app">로딩중</div><noscript><article>${BODY.repeat(2)}</article></noscript></body></html>`;
  assert.equal(clientDrawn(nsHtml), true);
  const p = mkPage('/post', nsHtml);
  assert.equal(pagesToDraw({ pages: [p] }).length, 1);

  const judgeFileData = { entries: [{ url: p.url, unit_id: 'answer_clarity', verdict: 'partial', reason: '가격 미기재', quote: '로딩중' }] };
  const bodies = new Map([[p.url, { full: `기본 요금은 월 35,000원입니다.\n${BODY}`, unseen: 2, drawn: true }]]);
  const out = await recheckAbsences({
    judgeFileData, queue: { batches: [{ pages: [{ url: p.url }] }] }, bodies, runner: 'claude',
    ask: async () => JSON.stringify({ entries: [{ id: '0:0', verdict: 'answered', quote: '기본 요금은 월 35,000원입니다.', why: '요금 명시됨' }] }),
  });
  assert.equal(out.answered, 1);
  assert.equal(judgeFileData.entries[0].verdict, 'pass');
});

test('20: unlisted tag page with noindex routes to noindex_intent review note instead of P0 blocker', async () => {
  const home = mkPage('/', `<!doctype html><html lang="ko">${baseHead('홈')}<body><h1>홈</h1><p>${BODY}</p></body></html>`, { depth: 0 });
  const tag = mkPage('/tag/tips', `<!doctype html><html lang="ko">${baseHead('팁 태그', '<meta name="robots" content="noindex">')}<body><h1>팁</h1><p>${BODY}</p></body></html>`, { depth: 2 });
  const res = await runAllChecks({ pages: [home, tag], config: { url: home.url, lang: 'ko' } });
  const gated = res.checks.find(r => r.check_id === 'index-meta-noindex' && r.url === tag.url);
  assert.equal(gated?.reason, 'moved_to_review');
  assert.ok(res.anomalies.some(a => a.url === tag.url && a.review_note === 'noindex_intent'));
});

test('21: phoneNumbers ignores floor-code prefixes and multi-branch phone lists do not contradict HQ JSON-LD telephone', async () => {
  assert.deepEqual([...phoneNumbers('지하 B2 010-5094-6722 안내')].map(normalizePhone), ['01050946722']);
  const branches = Array.from({ length: 6 }, (_, i) => `지점${i + 1} 전화: 02-500-000${i}`).join(' ');
  const ld = `<script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"전국체인","telephone":"1588-1234"}</script>`;
  const p = mkPage('/stores', `<!doctype html><html lang="ko">${baseHead('매장안내', ld)}<body><h1>매장안내</h1><p>${branches} ${BODY}</p></body></html>`);
  const res = await runAllChecks({ pages: [p], config: { url: ORIGIN + '/', lang: 'ko' } });
  assert.equal(res.checks.find(r => r.check_id === 'jsonld-valid-truth')?.status, 'pass');
});

test('22: HTML markup stored inside data-* attributes does not leak into headingOutline or linkHrefs', () => {
  const html = '<!doctype html><html><body><div data-en="<h1>Ghost</h1><a href=\'/ghost\'>Ghost</a>"><h1>실제 제목</h1><a href="/real">실제</a></div></body></html>';
  assert.deepEqual(headingOutline(html).map(h => h.text), ['실제 제목']);
  assert.deepEqual(linkHrefs(html), ['/real']);
});

test('23: readonly textarea content is visible while plain-text notice with 0 menu links is flagged as softErrorPage', () => {
  const terms = '<!doctype html><html><body><h1>이용약관</h1><textarea readonly>제1조 목적 및 이용조건 상세 조항</textarea></body></html>';
  assert.match(visibleText(terms), /제1조 목적/);
  const rssErr = mkPage('/bbs/rss.php', '<!doctype html><html><head><title>오류안내 페이지</title></head><body>RSS 보기가 가능한 게시판이 없습니다.</body></html>');
  assert.equal(softErrorPage(rssErr), true);
});

test('24: undecided short-copy semantic verdict upgrades to partial when full text confirms absence with verbatim quote', async () => {
  const url = ORIGIN + '/room';
  const judgeFileData = { entries: [{ url, unit_id: 'answer_clarity', verdict: 'unknown', reason: '객실 기준 인원 정보가 잘려 확인 불가' }] };
  const bodies = new Map([[url, { full: '스탠다드 객실 안내입니다. 체크인은 오후 3시입니다.', unseen: 3, drawn: true }]]);
  const out = await recheckAbsences({
    judgeFileData, queue: { batches: [{ pages: [{ url }] }] }, bodies, runner: 'claude',
    ask: async () => JSON.stringify({ entries: [{ id: '0:0', verdict: 'still', quote: '스탠다드 객실 안내입니다.', why: '전문에도 기준 인원 안내가 없음' }] }),
  });
  assert.equal(out.still, 1);
  assert.equal(judgeFileData.entries[0].verdict, 'partial');
});

test('25: slowAES cookie challenge triggers accessBlocked and cross-origin canonical summary explains both remedies', () => {
  const wall = mkPage('/', '<html><head><script src="/aes.js"></script><script>slowAES.decrypt(c,2,a,b);location.href="/?ckattempt=1";</script></head><body></body></html>');
  assert.equal(challengeBody(wall.html), true);
  assert.equal(accessBlocked(wall), true);
  const summary = reasonSummary([
    { check_id: 'canonical-consistent', status: 'fail', reason: 'canonical_cross_origin', evidence: { canonical: 'https://primary.example/' } },
  ], 'canonical-consistent', 'ko');
  assert.match(summary ?? '', /301/);
  assert.match(summary ?? '', /복사/);
});
