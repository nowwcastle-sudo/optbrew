// One place every finding passes before it is reported. A check looks at one signal; this step asks what the page
// itself says about that signal, so the same rule holds for every check:
//   - a page search engines are asked to skip (noindex, or left out of a complete sitemap) needs no snippet, share card,
//     canonical or heading advice;
//   - a login page kept out of search is right;
//   - a copy of another page (its canonical names another address on the site) is not a second page with that title,
//     nor the page its hreflang set lists;
//   - each check is about the pages customers see: the site's back office (an administrator login and the pages
//     reached only from it, such as the board software's manual) is out of scope for every check but https;
//   - language versions of one page (/zh-cn/ and /zh-tw/) are one page in two languages, not two pages with one title.
// Network trouble (no answer, retried) is settled when the page is fetched and in crawl-index: it is unknown, not broken.
import { normalizeUrl } from '../crawl.mjs';
import { htmlElements, titleText } from '../html.mjs';
import { INDEX_ONLY_CHECKS, INTENTIONAL_NOINDEX, indexingDirectives, isHtml, pageUrl } from './crawl-index.mjs';
import { adminLogin, canonicalElsewhere, languageVersions, loginPage } from './page-context.mjs';

// Checks whose findings were never once confirmed on sites optbrew had not seen (2026-12 validation, 8th and 9th
// batches: every finding judged unclear). They go to the "check by eye" list, not the fix list or the score, until
// a batch shows they are right.
export const REVIEW_ONLY_CHECKS = Object.freeze(['naver-channels-marked', 'sitemap-lastmod']);
// One reason of a check that stays: a page that has its H1 but skips a level below it (H1, then H3). Search engines do
// not rank on heading order, so it is worth a look, not a fix. A page with no H1 stays on the fix list.
// A lazy picture read as the largest element on a page whose fonts or stylesheets were not loaded (13th batch:
// the heading visitors see in a web font was larger) is worth a look, not a fix.
export const REVIEW_ONLY_REASONS = Object.freeze({ 'heading-h1-structure': ['heading_level_skipped'],
  'lcp-image-eager': ['lcp_image_lazy_styles_unloaded'] });
const reviewOnly = row => REVIEW_ONLY_CHECKS.includes(row.check_id) ||
  (REVIEW_ONLY_REASONS[row.check_id] ?? []).includes(row.reason);

const SNIPPET_ADVICE = ['title-present-unique', 'meta-description-valid', 'naver-og-complete', 'heading-h1-structure',
  'hreflang-valid', 'content-dates-present', 'images-alt-present', 'html-lang-declared'];
const exempt = (row, reason) => ({ ...row, status: 'pass', reason, severity: 'info', applicable: false,
  excluded_status: row.status, excluded_reason: row.reason ?? null });

const aliasFinding = row => (row.check_id === 'title-present-unique' && row.reason === 'title_duplicate') ||
  (row.check_id === 'hreflang-valid' && (row.evidence?.issues ?? [{ reason: row.reason }])
    .every(issue => issue.reason === 'hreflang_self_reference_missing'));

// Returns the checks to score and report, and the findings moved to the "check by eye" list.
export function applyFindingGate(checks, pages) {
  const gated = gateRows(checks, pages);
  const review = [];
  const kept = gated.map(row => {
    if (row.status !== 'fail' || !reviewOnly(row)) return row;
    review.push({ ...row, status: 'unknown', review: true });
    return exempt(row, 'moved_to_review');
  });
  return { checks: kept, review };
}

// What a customer never sees: https stays, since a password sent over plain http is a real risk wherever it is typed.
const BACK_OFFICE_KEEP = ['https-secure'];

// The administrator login pages and the pages reached only from them (every link to the page is on a back-office page).
// The start page and pages the sitemap lists are the owner's public pages, whoever links to them.
function backOfficePages(pages) {
  const html = pages.filter(page => page.html && isHtml(page));
  const key = value => { try { return normalizeUrl(value); } catch { return null; } };
  const own = page => key(pageUrl(page));
  const office = new Set(html.filter(adminLogin).map(own));
  if (!office.size) return office;
  const incoming = new Map();
  for (const page of html) {
    const from = own(page);
    for (const link of htmlElements(page.html, 'a')) {
      let target;
      try { target = key(new URL(link.href ?? '', pageUrl(page))); } catch { continue; }
      if (!target || target === from) continue;
      if (!incoming.has(target)) incoming.set(target, new Set());
      incoming.get(target).add(from);
    }
  }
  for (let grew = true; grew;) {
    grew = false;
    for (const page of html) {
      const at = own(page);
      const from = incoming.get(at);
      if (office.has(at) || page.depth === 0 || page.from_sitemap || !from?.size || ![...from].every(source => office.has(source))) continue;
      office.add(at);
      grew = true;
    }
  }
  return office;
}

// A title shared only with the same page in other languages (its /zh-tw/ twin) names one page, not several.
function languageTwinsOnly(page, pages) {
  const title = (titleText(page.html ?? '') ?? '').trim().toLowerCase();
  if (!title) return false;
  const address = pageUrl(page);
  const twins = pages.filter(other => other !== page && other.html && isHtml(other) &&
    (titleText(other.html) ?? '').trim().toLowerCase() === title);
  return twins.length > 0 && twins.every(other => languageVersions(address, pageUrl(other)));
}

function gateRows(checks, pages) {
  const byKey = new Map();
  for (const page of pages) {
    const address = pageUrl(page);
    if (!address) continue;
    try { byKey.set(page.normalized_url ?? normalizeUrl(address), page); } catch { /* not an address */ }
  }
  const intentional = new Set(checks.filter(row => row.reason === INTENTIONAL_NOINDEX).map(row => row.normalized_url));
  const office = backOfficePages(pages);
  return checks.map(row => {
    if (row.status === 'pass' || !row.normalized_url) return row;
    const page = byKey.get(row.normalized_url);
    if (office.has(row.normalized_url) && !BACK_OFFICE_KEEP.includes(row.check_id)) return exempt(row, 'back_office_page');
    const html = page && isHtml(page) && !page.fetch_failed && (page.status ?? 200) < 400;
    const noindex = html && indexingDirectives(page).noindex;
    if (row.check_id === 'index-meta-noindex' && noindex && loginPage(page)) return exempt(row, 'login_page_noindex');
    if (intentional.has(row.normalized_url) && INDEX_ONLY_CHECKS.includes(row.check_id)) return exempt(row, 'excluded_from_search');
    // Any other noindex page still shows in no result: advice on what a result would show is moot, while a signal
    // that points elsewhere (a canonical to another site, a robots block) is still reported.
    if (noindex && (SNIPPET_ADVICE.includes(row.check_id) ||
      (row.check_id === 'canonical-consistent' && row.reason === 'canonical_missing'))) return exempt(row, 'excluded_from_search');
    if (html && aliasFinding(row) && canonicalElsewhere(page, pageUrl(page), pages)) return exempt(row, 'canonical_alias');
    if (html && row.check_id === 'title-present-unique' && row.reason === 'title_duplicate' && languageTwinsOnly(page, pages)) {
      return exempt(row, 'language_version');
    }
    return row;
  });
}
