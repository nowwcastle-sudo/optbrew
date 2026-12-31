import { randomUUID } from 'node:crypto';
import { scriptShell } from '../checks/page-context.mjs';
import { INTENTIONAL_NOINDEX } from '../checks/crawl-index.mjs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CHECK_CATALOG } from '../checks/index.mjs';
import { normalizeUrl } from '../crawl.mjs';
import { VERSION } from '../config.mjs';
import { buildDiagnosticEvidence } from './diagnostic-evidence.mjs';
import { noindexTagOf } from './fix-examples.mjs';
import { buildComparisonEvidence } from '../evidence.mjs';
import { anchorTexts, buildPagePreviews } from '../html.mjs';
import { messages as en } from '../i18n/en.mjs';
import { messages as ko } from '../i18n/ko.mjs';

import { buildVerifyCmd } from '../source-map.mjs';
import { detectPlatform, platformSteps } from '../platform.mjs';

const verdictRank = { fail: 0, partial: 1, pass: 2 };

function buildFieldTelemetry(checks = []) {
  const plane3 = checks.filter(row => row?.plane === 'plane3');
  if (!plane3.length) return null;
  const cwvRow = plane3.find(row => row.check_id === 'field-cwv-vitals');
  const cwv = cwvRow ? {
    status: cwvRow.status, reason: cwvRow.reason ?? null,
    source: cwvRow.evidence?.source ?? (cwvRow.status === 'unknown' ? 'crux/psi' : 'field'),
    lcp_ms: cwvRow.evidence?.lcp_ms ?? null, inp_ms: cwvRow.evidence?.inp_ms ?? null, cls: cwvRow.evidence?.cls ?? null,
  } : null;
  const owner_exports = plane3.filter(row => row.check_id === 'owner-export-signal').map(row => ({
    source: row.evidence?.source ?? 'unknown', status: row.status, reason: row.reason ?? null,
    from: row.evidence?.from ?? null, to: row.evidence?.to ?? null,
    clicks: row.evidence?.clicks ?? null, impressions: row.evidence?.impressions ?? null, ctr: row.evidence?.ctr ?? null,
  }));
  return cwv || owner_exports.length ? { cwv, owner_exports } : null;
}

function buildSemanticSummary(judgeResults = []) {
  if (!judgeResults.length) return null;
  const skipReasons = new Set(['skipped_by_cluster', 'thin_page', 'quote_mismatch']);
  return {
    judged_pages: new Set(judgeResults.filter(row => row?.status && row.status !== 'unknown').map(row => row.url)).size,
    skipped_cluster_pages: new Set(judgeResults.filter(row => row?.reason === 'skipped_by_cluster').map(row => row.url)).size,
    skipped_cluster_units: judgeResults.filter(row => row?.reason === 'skipped_by_cluster').length,
    thin_pages: new Set(judgeResults.filter(row => row?.reason === 'thin_page').map(row => row.url)).size,
    quote_mismatch_units: judgeResults.filter(row => row?.reason === 'quote_mismatch').length,
    unjudged_units: judgeResults.filter(row => row?.status === 'unknown' && !skipReasons.has(row.reason)).length,
  };
}

// Private report only. Group confirmed, actually observed broken links by destination.
// Never treat a file-resolution status as a live HTTP response or an actual conversion failure.
function buildPrivateBrokenLinks(pages, checks) {
  const byUrl = new Map(pages.map(page => [normalizeUrl(page.url ?? page.final_url ?? page.normalized_url), page]));
  const groups = new Map();
  const safe = value => {
    try {
      const url = new URL(value);
      return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url : null;
    } catch { return null; }
  };
  for (const row of checks) {
    if (row.check_id !== 'internal-links-healthy' || row.status !== 'fail') continue;
    const source = safe(row.normalized_url ?? row.url);
    if (!source) continue;
    const page = byUrl.get(normalizeUrl(source));
    const links = page?.html ? anchorTexts(page.html, source) : [];
    for (const issue of row.evidence?.issues ?? []) {
      if (issue.reason !== 'broken_link' || !Number.isInteger(issue.status) || issue.status < 400 || issue.status > 599) continue;
      const dest = safe(issue.href);
      if (!dest || source.origin !== dest.origin) continue;
      const key = normalizeUrl(dest);
      // Match the exact observed destination; labels are text, never markup or commands.
      const labels = [...new Set(links.filter(link => {
        const url = safe(link.url);
        return url && normalizeUrl(url) === key;
      }).map(link => link.text.replace(/\s+/gu, ' ').trim().slice(0, 120)).filter(Boolean))].slice(0, 3);
      // Suppress query/fragment values in these summaries, even in a private report.
      // Distinct original destinations remain separate internally if their query differs.
      const group = groups.get(key) ?? { destination_path: dest.pathname, status: issue.status, sources: new Map() };
      group.sources.set(normalizeUrl(source), { page_path: source.pathname, labels });
      groups.set(key, group);
    }
  }
  return [...groups.values()].slice(0, 100).map(group => ({
    ...group, sources: [...group.sources.values()].slice(0, 20), source_count: group.sources.size,
  }));
}

// Broken images by page: the image path and status the site answered. Paths only; query strings stay out.
// Some checks fail for different reasons that need different advice: a sitemap with almost no dates
// must not be told to stop stamping one build time on every address.
// Every Open Graph key some page lacks, in the check's order.
export function ogMissing(checks = []) {
  return [...new Set(checks.filter(item => item.check_id === 'naver-og-complete' && item.status === 'fail')
    .flatMap(item => item.evidence?.missing ?? []))];
}

// The Open Graph keys each failing page lacks, by the page's address: pages of one site often lack different keys.
export function ogMissingByUrl(checks = []) {
  // A row names its page by the address it answered at and by the one the crawl asked for: either can stand in a fix list.
  return new Map(checks.filter(item => item.check_id === 'naver-og-complete' && item.status === 'fail' && item.evidence?.missing?.length)
    .flatMap(item => [...new Set([item.url, item.normalized_url].filter(Boolean))].map(key => [key, item.evidence.missing])));
}
const ogSetsDiffer = checks => new Set([...ogMissingByUrl(checks).values()].map(keys => [...keys].sort().join(' '))).size > 1;

// A removed page (404, 410) that only the sitemap still lists is fixed where the sitemap is made, not at the host.
// Every failing address is a missing page (4xx) the site still points to: fixed at the link or the move, not the host.
// A server error (5xx) or no answer at all stays with the host.
const missingPagesOnly = checks => {
  const failed = checks.filter(item => item.check_id === 'http-status-ok' && item.status === 'fail');
  return failed.length > 0 && failed.every(item => item.reason === 'removed_page_in_sitemap' ||
    (item.reason === 'http_error' && item.evidence?.status >= 400 && item.evidence?.status < 500));
};
// The noindex line the example names: the one on the example page, else the first affected page's.
function noindexExampleTag(checks, example, urls = []) {
  const rows = checks.filter(item => item.check_id === 'index-meta-noindex' && item.status === 'fail');
  const row = rows.find(item => [item.url, item.normalized_url].includes(example)) ??
    rows.find(item => urls.includes(item.url) || urls.includes(item.normalized_url));
  const tag = noindexTagOf(row);
  return tag ? { noindex_tag: tag } : {};
}
const staleSitemapOnly = checks => {
  const failed = checks.filter(item => item.check_id === 'http-status-ok' && item.status === 'fail');
  return failed.length > 0 && failed.every(item => item.reason === 'removed_page_in_sitemap');
};

// Every failing address answers 200 but holds only an error or notice line (soft 404).
const softErrorOnly = checks => {
  const failed = checks.filter(item => item.check_id === 'http-status-ok' && item.status === 'fail');
  return failed.length > 0 && failed.every(item => item.reason === 'soft_error_page');
};

// Every failing canonical row of these addresses names another site's address.
const crossOriginOnly = (checks, urls = []) => {
  const inCluster = new Set(urls);
  const rows = checks.filter(item => item.check_id === 'canonical-consistent' && item.status === 'fail' &&
    inCluster.has(normalizeUrl(item.normalized_url ?? item.url ?? '')));
  return rows.length > 0 && rows.every(item => item.reason === 'canonical_cross_origin');
};

export function reasonSummary(checks = [], check_id, lang) {
  const row = checks.find(item => item.check_id === check_id && item.status === 'fail');
  if (check_id === 'http-status-ok' && softErrorOnly(checks)) return lang === 'ko'
    ? '정상 응답(200)으로 열리지만 내용은 오류·안내 문구뿐인 주소가 있습니다. 검색엔진은 이런 주소를 빈 쪽이나 「가짜 404」로 봅니다. 쓰지 않는 주소라면 404를 돌려주거나 링크·메뉴에서 빼세요. 쓰는 기능이라면 설정을 고쳐 내용이 나오게 하세요.'
    : 'Some addresses answer 200 (OK) but show only an error or notice line. Search engines treat them as empty pages or "soft 404s". If the address is not in use, return 404 or take it out of links and menus; if the feature is in use, fix its setup so the page shows content.';
  if (check_id === 'http-status-ok' && staleSitemapOnly(checks)) return lang === 'ko'
    ? '지운 글·페이지 주소(404·410)가 사이트맵에 남아 있습니다. 어느 페이지도 이 주소로 링크하지 않으니 손님이 오류를 보지는 않습니다. 사이트맵에서 이 주소를 빼세요. 게시판·플러그인이 사이트맵을 만든다면 그 설정에서 사이트맵을 다시 만드세요.'
    : 'Removed pages (404, 410) are still listed in the sitemap. No page links to them, so visitors do not hit the error. Take these addresses out of the sitemap; if a board or plugin builds the sitemap, rebuild it there.';
  // Name the keys that are missing when the pages have some of the preview already.
  if (check_id === 'naver-og-complete' && ogSetsDiffer(checks)) return lang === 'ko'
    ? '링크 공유 미리보기(오픈 그래프) 정보가 페이지마다 다르게 빠졌습니다. 아래 목록에서 페이지마다 빠진 태그만 더하고, 이미 있는 태그는 두세요.'
    : 'Pages lack different Open Graph tags. Add to each page only the tags listed beside it below, and keep the tags already there.';
  if (check_id === 'naver-og-complete') {
    const missing = ogMissing(checks);
    if (missing.length && !['og:title', 'og:description', 'og:url', 'og:image'].every(key => missing.includes(key))) return lang === 'ko'
      ? '링크 공유 미리보기(오픈 그래프) 정보 중 ' + missing.join(', ') + '이(가) 빠졌습니다. 이미 있는 태그는 두고 빠진 태그만 더하세요.'
      : 'The link preview (Open Graph) lacks ' + missing.join(', ') + '. Keep the tags already there and add only the missing ones.';
  }
  // robots.txt already lists sitemaps: name the one that does not open instead of asking to publish one.
  if (check_id === 'robots-has-sitemap' && row?.reason === 'sitemap_invalid' && row.evidence?.broken?.length) {
    const declared = new Set(row.evidence.directives ?? []);
    const describe = item => item.url + ' (' + (item.redirect_to ? (lang === 'ko' ? '다른 페이지로 이동: ' : 'moves to ') + item.redirect_to :
      item.status ?? (lang === 'ko' ? '다른 사이트로 이동하거나 열리지 않음' : 'moved off-site or did not open')) + ')';
    const own = row.evidence.broken.filter(item => declared.has(item.url));
    const children = row.evidence.broken.filter(item => !declared.has(item.url));
    const parts = [];
    if (own.length) parts.push(lang === 'ko'
      ? 'robots.txt에 적힌 사이트맵 중 열리지 않는 주소가 있습니다: ' + own.map(describe).join(', ') + '. 그 줄을 실제 사이트맵 주소로 고치거나 지우세요.'
      : 'A sitemap listed in robots.txt does not open: ' + own.map(describe).join(', ') + '. Point that line at the real sitemap or remove it.');
    if (children.length) parts.push(lang === 'ko'
      ? '사이트맵 목록 안에 적힌 하위 사이트맵이 사이트맵을 주지 않습니다: ' + children.map(describe).join(', ') + '. 그 하위 사이트맵을 고치거나 목록에서 빼세요. 그 안의 페이지는 검색엔진이 사이트맵으로 찾지 못합니다.'
      : 'A child sitemap in the sitemap index does not return a sitemap: ' + children.map(describe).join(', ') + '. Fix it or remove it from the index; search engines cannot find its pages through the sitemap.');
    return parts.join(' ');
  }
  // The www and non-www spellings both serve the home page: say which two addresses and how to join them.
  const host = checks.find(item => item.check_id === check_id && item.status === 'fail' && item.reason === 'host_duplicate');
  if (check_id === 'canonical-consistent' && host) {
    const pair = (host.url ?? host.normalized_url) + ', ' + host.evidence?.duplicate_url;
    const rest = checks.filter(item => item.check_id === check_id && item.status === 'fail' && item.reason !== 'host_duplicate');
    const toHome = new Set(rest.filter(item => item.reason === 'canonical_to_home').map(item => item.url ?? item.normalized_url)).size;
    return (lang === 'ko'
      ? '같은 홈페이지가 두 주소로 열립니다: ' + pair + '. 한쪽 주소를 다른 쪽으로 301 이동시키세요(호스팅·도메인 관리 화면의 「www 연결」·「리다이렉트」 설정). 그게 어려우면 두 주소의 canonical이 같은 한 주소를 가리키게 하세요.'
      : 'The same home page opens at two addresses: ' + pair + '. Redirect one to the other with a 301 (the hosting or domain settings, "www" or "redirect"), or make both canonicals point to one address.') +
      (toHome ? (lang === 'ko'
        ? ' 이와 따로, 다른 페이지 ' + toHome + '개의 canonical이 홈 주소를 가리킵니다. 그 페이지들은 검색에서 홈으로 합쳐집니다. 페이지마다 canonical에 자기 주소를 넣으세요(공통 머리글에 홈 주소 한 줄을 넣지 마세요).'
        : ' Separately, ' + toHome + ' other pages name the home page as canonical, so search engines fold them into it. Give each page its own address as canonical (not one home-page line in a shared header).')
        : rest.length ? (lang === 'ko' ? ' 다른 페이지의 대표 주소 표시도 아래 목록대로 고치세요.' : ' Fix the other pages\' canonical tags as listed too.') : '');
  }
  // The same check fails for different reasons: say the one the pages have, not the check's general advice.
  const fails = checks.filter(item => item.check_id === check_id && item.status === 'fail');
  const allFor = reason => fails.length > 0 && fails.every(item => item.reason === reason);
  // Two different titles that each repeat a word are not "the same title".
  if (check_id === 'title-present-unique' && allFor('title_word_repeated')) {
    const words = [...new Set(fails.map(item => item.evidence?.word).filter(Boolean))].slice(0, 3);
    const named = words.length ? (lang === 'ko' ? '(' + words.map(word => '「' + word + '」').join(', ') + ')' : ' (' + words.join(', ') + ')') : '';
    return lang === 'ko'
      ? '페이지 제목 안에 같은 낱말이 되풀이됩니다' + named + '. 되풀이를 줄이고, 남은 자리에 이 페이지의 내용을 적으세요.'
      : 'A page title repeats the same word' + named + '. Cut the repeats and spend the rest of the title on what the page is about.';
  }
  if (check_id === 'site-injected-content') {
    const foreign = fails.filter(item => item.reason === 'foreign_language_pages');
    const spam = fails.filter(item => item.reason === 'spam_posts');
    const langs = [...new Set(foreign.map(item => item.evidence?.lang).filter(Boolean))].join(', ');
    const phones = [...new Set(spam.map(item => item.evidence?.phone).filter(Boolean))].slice(0, 3).join(', ');
    const parts = [];
    if (foreign.length) parts.push(lang === 'ko'
      ? '읽은 페이지 중 ' + foreign.length + '개가 한국어 사이트 주소에서 다른 언어(' + langs + ')로 된 글을 보여 줍니다. 직접 만든 언어판이 아니라면 사이트가 해킹되어 남이 넣은 페이지일 수 있습니다. 호스팅 업체나 제작 업체와 함께 이 페이지들과 robots.txt·사이트맵에 끼워 넣은 줄을 지우고, 관리자 비밀번호와 플러그인을 새로 바꾸세요. 이 페이지들에는 다른 조언을 하지 않았습니다.'
      : foreign.length + ' pages read show text in another language (' + langs + ') at the Korean site\'s address. Unless you made these language versions, the site may be hacked and the pages someone else\'s. With your host or web agency, remove them and any lines added to robots.txt or the sitemap, and change the admin password and plugins. No other advice is given for these pages.');
    if (spam.length) parts.push(lang === 'ko'
      ? '게시판 ' + spam.length + '개 페이지에 사이트의 것이 아닌 전화번호(' + phones + ')를 되풀이해 적은 광고 글이 있습니다. 이 글을 지우고 게시판에 광고 글 막기(가입한 사람만 쓰기, 자동 입력 방지)를 켜세요. 이 글들에는 AI 내용 검토를 하지 않았습니다.'
      : spam.length + ' board pages carry posts that repeat a phone number that is not the site\'s (' + phones + '). Delete those posts and turn on spam protection for the board (members-only posting, a CAPTCHA). The AI review skipped them.');
    if (parts.length) return parts.join(' ');
  }
  // The canonical names another site's address. That is right when the other address is the main one (a Korean-letter
  // domain whose canonical names the English one, 다린 25th batch) and wrong when it was copied from a template. Only
  // the owner knows which, so both ways are given; telling them to point it here would undo a deliberate main address.
  if (check_id === 'canonical-consistent' && allFor('canonical_cross_origin')) {
    const other = [...new Set(fails.map(item => { try { return new URL(item.evidence?.canonical).origin; } catch { return null; } })
      .filter(Boolean))].slice(0, 2).join(', ');
    return lang === 'ko'
      ? '페이지의 「진짜 주소」 표시(canonical)가 다른 주소(' + other + ')를 가리킵니다. 그 주소가 대표 주소라면 canonical은 그대로 두고, 이 주소로 들어온 손님과 검색엔진을 그 주소로 301 이동시키세요(호스팅·도메인 관리 화면의 리다이렉트 설정). 이 주소가 대표 주소라면 canonical을 이 주소로 고치세요(다른 사이트에서 복사해 온 줄일 수 있습니다).'
      : 'The canonical tag names another address (' + other + '). If that address is the main one, keep the canonical and redirect this address to it with a 301 (the hosting or domain redirect settings). If this address is the main one, change the canonical to this address (the line may have been copied from another site).';
  }
  // No canonical line at all: there is nothing to "point" elsewhere, a line has to be added.
  if (check_id === 'canonical-consistent' && allFor('canonical_missing')) return lang === 'ko'
    ? '페이지에 「이 페이지의 진짜 주소」 표시(canonical)가 없습니다. 페이지마다 <head> 안에 자기 주소를 적은 canonical 한 줄을 넣으세요.'
    : 'The pages have no canonical tag. Add one line in each page\'s <head> that names the page\'s own address.';
  if (check_id === 'index-meta-noindex' && row?.reason === 'noindex_in_sitemap' &&
      checks.every(item => item.check_id !== check_id || item.status !== 'fail' || item.reason === 'noindex_in_sitemap')) {
    return lang === 'ko'
      ? '사이트맵에는 들어 있는데 페이지에는 「검색에서 빼 달라」(noindex) 표시가 있어 서로 어긋납니다. 검색에 나와야 하는 페이지면 noindex를 지우고, 일부러 뺀 페이지(안내서·시험 페이지 등)면 사이트맵에서 빼세요.'
      : 'These pages are in the sitemap but carry noindex, so the two signals disagree. Remove noindex if they should appear in search; if they are kept out on purpose, take them out of the sitemap.';
  }
  // A page found only through the sitemap is not a broken link: say what is missing (a link to it) instead.
  if (check_id === 'internal-links-healthy' && row && checks.every(item => item.check_id !== check_id || item.status !== 'fail' ||
    (item.evidence?.issues ?? []).every(issue => issue.reason === 'orphan_sitemap_page'))) {
    return lang === 'ko'
      ? '사이트맵에는 있지만 사이트의 메뉴·목록 어디에서도 링크하지 않는 페이지가 있습니다. 손님과 검색엔진이 찾을 수 있게 관련 메뉴나 목록에서 링크하세요. 일부러 숨긴 페이지면 사이트맵에서 빼세요.'
      : 'Some pages are in the sitemap but no menu or list on the site links to them. Link them from a related menu or list so visitors and search engines find them, or take them out of the sitemap if they are hidden on purpose.';
  }
  // A link that runs a script (javascript:goPage(2)) opens for visitors; only search crawlers cannot follow it. Saying
  // "links that do not open" sent the owner hunting for a broken link (sumteo, 21st batch).
  const scriptIssues = checks.filter(item => item.check_id === 'internal-links-healthy' && item.status === 'fail').flatMap(item => item.evidence?.issues ?? []);
  if (check_id === 'internal-links-healthy' && scriptIssues.some(issue => issue.reason === 'javascript_link') &&
    scriptIssues.every(issue => ['javascript_link', 'orphan_sitemap_page'].includes(issue.reason))) {
    return lang === 'ko'
      ? '일부 링크가 자바스크립트로만 열립니다(예: 목록 쪽 넘김 javascript:…). 손님에게는 열리지만 검색 로봇은 따라가지 못해 그 뒤 쪽을 찾지 못합니다. 같은 주소를 일반 링크(<a href="주소">)로도 걸어 주세요.'
      : 'Some links open only through a script (for example list paging with javascript:…). Visitors can use them, but search crawlers cannot follow them and miss the pages behind them. Link the same addresses with ordinary links (<a href="address">) too.';
  }
  // A link to a removed post opens only an alert: name the posts, since the page list shows only where the links are.
  const removed = [...new Set(checks.filter(item => item.check_id === 'internal-links-healthy' && item.status === 'fail')
    .flatMap(item => (item.evidence?.issues ?? []).filter(issue => issue.reason === 'removed_post_link').map(issue => issue.href)))];
  const linkIssues = checks.filter(item => item.check_id === 'internal-links-healthy' && item.status === 'fail').flatMap(item => item.evidence?.issues ?? []);
  if (check_id === 'internal-links-healthy' && removed.length && linkIssues.every(issue => issue.reason === 'removed_post_link')) {
    const list = removed.slice(0, 5).join(', ') + (removed.length > 5 ? ' …' : '');
    return lang === 'ko'
      ? '지운 글로 가는 링크가 있습니다: ' + list + '. 이 주소를 열면 「글이 존재하지 않습니다」 알림만 뜨고 목록으로 넘어갑니다. 아래 페이지에서 이 링크를 지우거나 지금 있는 글로 바꾸세요.'
      : 'Links point to removed posts: ' + list + '. Those addresses open only a "post does not exist" alert and move to the list. Remove these links from the pages below or point them at current posts.';
  }
  if (check_id !== 'sitemap-lastmod') return null;
  const { urls, dated } = row?.evidence ?? {};
  if (row?.reason === 'sitemap_lastmod_missing') return lang === 'ko'
    ? '사이트맵 주소 ' + (urls ?? '?') + '개 중 ' + (dated ?? '?') + '개에만 수정일(lastmod)이 있습니다. 나머지 주소에도 실제 내용이 바뀐 날짜를 넣으세요. 사이트 제작 도구가 사이트맵을 만든다면 수정일 넣기 설정을 켜세요.'
    : 'Only ' + (dated ?? '?') + ' of ' + (urls ?? '?') + ' sitemap URLs have a lastmod. Add the real last content change date to the rest; if a site builder makes the sitemap, turn on its last-modified option.';
  if (row?.reason === 'sitemap_lastmod_identical') return lang === 'ko'
    ? '사이트맵의 모든 주소에 같은 수정일(lastmod)이 들어 있습니다(배포 시각으로 보임). 주소마다 실제 내용이 바뀐 날짜를 넣으세요.'
    : 'Every sitemap URL has the same lastmod (it looks like the build time). Give each URL its real last content change date.';
  return null;
}

function buildPrivateBrokenImages(checks) {
  const rows = [];
  for (const row of checks) {
    if (row.check_id !== 'images-load' || row.status !== 'fail') continue;
    const images = (row.evidence?.images ?? []).flatMap(image => {
      try {
        const url = new URL(image.src);
        return /^https?:$/.test(url.protocol) && Number.isInteger(image.status) ? [{ path: url.pathname.slice(0, 300), status: image.status, first_screen: image.first_screen === true }] : [];
      } catch { return []; }
    });
    if (images.length) rows.push({ page_url: row.url, images: images.slice(0, 10) });
  }
  return rows.slice(0, 100);
}

// The example page's HTML is a script shell that other pages serve too (a single-page app): a line pasted into it
// lands on every one of those pages. The same page under two spellings (/terms and /terms.html, / and /index.html,
// a list with a query) is one page, not a shared shell, so at least three different paths must share it.
function sharedShell(pages, url) {
  if (!url) return false;
  const own = pages.find(page => [page.url, page.final_url, page.normalized_url].includes(url));
  const body = own?.decoded_sha256 ?? own?.html;
  if (!body || !scriptShell(own)) return false;
  const path = page => {
    try { return new URL(page.url ?? page.final_url ?? page.normalized_url).pathname.replace(/\/(?:index)?(?:\.\w+)?$/, '').replace(/\.html?$/, ''); }
    catch { return null; }
  };
  return new Set(pages.filter(page => (page.decoded_sha256 ?? page.html) === body && (page.status ?? 200) < 400).map(path)).size >= 3;
}

// The language the example page (the first listed) is written in, so its <html lang> example is that page's own.
function exampleLanguage(checks, urls = []) {
  const row = checks.find(item => item.check_id === 'html-lang-declared' && item.status === 'fail' &&
    [item.url, item.normalized_url].includes(urls[0]));
  return row?.evidence?.language ? { example_language: row.evidence.language } : {};
}

// A canonical example names a page whose own tag is wrong. The home page found at both www and bare addresses is fixed
// by a redirect, so when other pages fail too the example is one of theirs: an example naming the home page, pasted
// into a shared header, would point every page at the home page.
function ownCanonicalExample(checks, urls = []) {
  const failing = new Map(checks.filter(item => item.check_id === 'canonical-consistent' && item.status === 'fail')
    .flatMap(item => [item.url, item.normalized_url].filter(Boolean).map(key => [key, item.reason])));
  return urls.find(url => failing.has(url) && failing.get(url) !== 'host_duplicate') ?? urls[0];
}

// The robots.txt lines that block the example page, or only its stylesheets and scripts, so the example names the
// line that is really there instead of a guess built from the page's path.
function robotsRules(checks, checkId, urls = []) {
  const row = checks.find(item => item.check_id === checkId && item.status === 'fail' && [item.url, item.normalized_url].includes(urls[0]));
  const rules = row?.evidence?.blocked_rules;
  if (!rules?.length) return {};
  return { robots_rules: rules.slice(0, 5), ...(row.reason === 'robots_resources_blocked' ? { robots_resources_only: true } : {}) };
}

// The example names what its own page lacks; when pages lack different keys each address carries its own list.
function ogTags(checks, urls = []) {
  const byUrl = ogMissingByUrl(checks);
  const own = urls.map(url => [url, byUrl.get(url)]).filter(([, keys]) => keys);
  return { missing_tags: own[0]?.[1] ?? ogMissing(checks),
    ...(ogSetsDiffer(checks) && own.length ? { missing_by_url: Object.fromEntries(own) } : {}) };
}

export function buildReportJson({
  run_id = randomUUID(), created_at = new Date().toISOString(), mode = 'audit', target,
  rendered, scores, pageClusters = [], clusters = scores.clusters, pages = [], sieve_anomalies = [],
  suggested_config = null, competitor = null, diff = null, judgeResults = [], checks = [],
  dir, cwd, repoDir, sitebrew_handoff, only, method, sitemapCoverage, seedPaths,
}) {
  const membership = new Map(pageClusters.flatMap(group =>
    (group.pages ?? []).map(page => [typeof page === 'string' ? page : page.url ?? page.final_url ?? page.normalized_url, group.cluster_id])));
  const renderedByUrl = new Map((rendered?.rendered ?? []).map(page => [page.url, page]));
  const reportPages = pages.map(page => {
    const url = page.url ?? page.final_url ?? page.normalized_url;
    return {
      url, status: page.status, ...(target.preview_source === 'static_files' && {status_source: 'synthetic_file_resolution'}), cluster_id: membership.get(url) ?? null,
      previews: buildPagePreviews({ ...page, render: renderedByUrl.get(url) }, target.url),
    };
  });
  // A local repo means the source files are the place to fix; the builder's admin screen matters only without one.
  const site_platform = repoDir ? null : detectPlatform(pages);
  // Checks name a page by the address the crawl asked for; a site that moves http to https serves it at another one.
  // A pasteable example must use the address the page answered at, or it tells the owner to write http on an https site.
  // An http address whose https copy also answered (both are served, 19th batch boilermaster) is shown as the https one:
  // an example or a recheck command must not send the owner back to http.
  const answeredHttps = new Set(pages.filter(page => (page.status ?? 200) < 400 && !page.fetch_failed)
    .map(page => page.url ?? page.final_url ?? page.normalized_url).filter(url => /^https:/i.test(url ?? '')));
  const secure = url => {
    const twin = /^http:/i.test(url ?? '') ? 'https:' + url.slice(5) : null;
    return twin && answeredHttps.has(twin) ? twin : url;
  };
  const servedAt = new Map();
  for (const page of pages) {
    const served = secure(page.url ?? page.final_url ?? page.normalized_url);
    for (const key of [page.normalized_url, page.final_url, page.url]) if (key && !servedAt.has(key)) servedAt.set(key, served);
  }
  const reportClusters = clusters.map(({ id, check_id, cluster_id, severity, roi_score, affected_urls, fix_spec }) => {
    const lens = CHECK_CATALOG[check_id]?.lenses[0] ?? 'ai';
    const steps = site_platform && platformSteps(site_platform, check_id, 'ko');
    const first = check_id === 'canonical-consistent' ? ownCanonicalExample(checks, affected_urls) : affected_urls?.[0];
    const example_url = first ? servedAt.get(first) ?? first : undefined;
    // The status summary and where to fix it speak for this cluster's addresses only: a site with both a removed page
    // and an error page served as 200 gets two clusters with two different fixes.
    const inCluster = new Set(affected_urls ?? []);
    const own = check_id === 'http-status-ok'
      ? checks.filter(item => item.check_id !== check_id || inCluster.has(normalizeUrl(item.normalized_url ?? item.url ?? ''))) : checks;
    return {
      id, check_id, cluster_id, severity, roi_score, affected_urls, ...(example_url ? { example_url } : {}),
      ...(check_id === 'naver-og-complete' && ogMissing(checks).length ? ogTags(checks, affected_urls) : {}),
      ...(check_id === 'http-status-ok' && staleSitemapOnly(own) ? { fix_place: 'sitemap' } :
        check_id === 'http-status-ok' && missingPagesOnly(own) ? { fix_place: 'link' } : {}),
      ...(check_id === 'html-lang-declared' ? exampleLanguage(checks, affected_urls) : {}),
      ...(check_id === 'index-meta-noindex' ? noindexExampleTag(checks, example_url ?? first, affected_urls) : {}),
      ...(/^robots-allow-/.test(check_id) ? robotsRules(checks, check_id, affected_urls) : {}),
      ...(['canonical-consistent', 'naver-og-complete'].includes(check_id) && sharedShell(pages, example_url) ? { shared_shell: true } : {}),
      ...(check_id === 'canonical-consistent' && crossOriginOnly(checks, affected_urls) ? { canonical_elsewhere: true } : {}),
      ...(check_id === 'robots-has-sitemap' && checks.some(item => item.check_id === check_id && item.status === 'fail' &&
        item.evidence?.sitemap_found === false) ? { no_sitemap: true } : {}),
      ...(steps ? { platform_steps_ko: steps, platform_steps_en: platformSteps(site_platform, check_id, 'en') } : {}),
      summary_ko: reasonSummary(own, check_id, 'ko') ?? ko.checks[check_id]?.[1] ?? check_id,
      summary_en: reasonSummary(own, check_id, 'en') ?? en.checks[check_id]?.[1] ?? check_id,
      fix_spec: fix_spec ?? {
        layer: cluster_id ? affected_urls.length > 1 ? 'template' : 'page' : 'edge_or_external',
        candidate_files: [], confidence: 'runtime_or_cms',
        verify_cmd: buildVerifyCmd({ targetClass: target?.class, targetUrl: secure(target?.url), dir, cwd, repoDir, lens, staticPreview: target?.preview_source === 'static_files' }),
      },
    };
  });
  // Unknown verdicts stay out, except a "needs fixing" the AI gave without a basis: it is shown so a person checks it.
  const semantic_judgments = judgeResults.filter(row => row && row.status && (row.status !== 'unknown' || row.basis_missing))
    .map(({ url, cluster_id, unit_id, status, quote, reason, basis, basis_missing }) => ({
      url, cluster_id: cluster_id ?? null, unit_id, status, quote: quote ?? '', reason: reason ?? null,
      ...(basis ? { basis } : {}), ...(basis_missing ? { basis_missing: true } : {}),
    }))
    .sort((a, b) => (verdictRank[a.status] ?? 9) - (verdictRank[b.status] ?? 9) ||
      a.url.localeCompare(b.url) || a.unit_id.localeCompare(b.unit_id));
  const field_telemetry = buildFieldTelemetry(checks);
  const semantic_summary = buildSemanticSummary(judgeResults);
  const normalizedUrls = [
    ...reportPages.map(page => page.url), ...reportClusters.flatMap(cluster => cluster.affected_urls),
  ];
  const knownUrls = [...new Set(normalizedUrls.map(url => normalizeUrl(url)))].sort();
  return {
    schema_version: VERSION, run_id, created_at, mode, target,
    ...(target.preview_source === 'static_files' && {limitations: ['static_files_only', 'synthetic_route_status', 'no_network_or_browser', 'live_http_render_cwv_indexing_conversion_unverified']}),
    ...(sitebrew_handoff && { sitebrew_handoff }),
    render: { available: rendered?.available ?? false, pages_rendered: renderedByUrl.size, lab_cwv: rendered?.lab_cwv ?? null,
      ...(rendered?.reason ? { reason: rendered.reason } : {}) },
    planes: scores.planes, ship_readiness: scores.ship_readiness,
    page_clusters: pageClusters.map(({ cluster_id, pattern, exemplar_url, count }) => ({ cluster_id, pattern, exemplar_url, count })),
    clusters: reportClusters, pages: reportPages, sieve_anomalies, semantic_judgments, semantic_summary, field_telemetry,
    suggested_config, competitor, diff, site_platform,
    p0_fail_count: scores.p0_fail_count, p1_fail_count: scores.p1_fail_count,
    normalized_urls: knownUrls,
    search_exclusions: [...new Set(checks.filter(row => row.reason === INTENTIONAL_NOINDEX).map(row => row.url))].sort(),
    private_broken_links: buildPrivateBrokenLinks(pages, checks),
    private_broken_images: buildPrivateBrokenImages(checks),
    diagnostic_evidence: buildDiagnosticEvidence({ pages, checks, judgeResults, sitemapCoverage, seedPaths, target }),
    ...buildComparisonEvidence({ checks, target, knownUrls, renderedPages: renderedByUrl.size, method, only }),
  };
}

export async function writeJsonFile(file, value) {
  await writeFile(file, JSON.stringify(value, null, 2) + '\n', 'utf8');
  return file;
}

export async function writeReportJson(outDir, report) {
  await mkdir(outDir, { recursive: true });
  return writeJsonFile(join(outDir, 'report.json'), report);
}
