// One place every finding passes before it is reported. A check looks at one signal; this step asks what the page
// itself says about that signal, so the same rule holds for every check:
//   - a page search engines are asked to skip (noindex, or left out of a complete sitemap) needs no snippet, share card,
//     canonical or heading advice;
//   - a login page kept out of search is right;
//   - a copy of another page (its canonical names another address on the site) is not a second page with that title,
//     nor the page its hreflang set lists.
// Network trouble (no answer, retried) is settled when the page is fetched and in crawl-index: it is unknown, not broken.
import { normalizeUrl } from '../crawl.mjs';
import { INDEX_ONLY_CHECKS, INTENTIONAL_NOINDEX, indexingDirectives, isHtml, pageUrl } from './crawl-index.mjs';
import { canonicalElsewhere, loginPage } from './page-context.mjs';

// Checks whose findings were never once confirmed on sites optbrew had not seen (2026-12 validation, 8th and 9th
// batches: every finding judged unclear). They go to the "check by eye" list, not the fix list or the score, until
// a batch shows they are right.
export const REVIEW_ONLY_CHECKS = Object.freeze(['naver-channels-marked', 'sitemap-lastmod']);
// One reason of a check that stays: a page that has its H1 but skips a level below it (H1, then H3). Search engines do
// not rank on heading order, so it is worth a look, not a fix. A page with no H1 stays on the fix list.
export const REVIEW_ONLY_REASONS = Object.freeze({ 'heading-h1-structure': ['heading_level_skipped'] });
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

function gateRows(checks, pages) {
  const byKey = new Map();
  for (const page of pages) {
    const address = pageUrl(page);
    if (!address) continue;
    try { byKey.set(page.normalized_url ?? normalizeUrl(address), page); } catch { /* not an address */ }
  }
  const intentional = new Set(checks.filter(row => row.reason === INTENTIONAL_NOINDEX).map(row => row.normalized_url));
  return checks.map(row => {
    if (row.status === 'pass' || !row.normalized_url) return row;
    const page = byKey.get(row.normalized_url);
    const html = page && isHtml(page) && !page.fetch_failed && (page.status ?? 200) < 400;
    const noindex = html && indexingDirectives(page).noindex;
    if (row.check_id === 'index-meta-noindex' && noindex && loginPage(page)) return exempt(row, 'login_page_noindex');
    if (intentional.has(row.normalized_url) && INDEX_ONLY_CHECKS.includes(row.check_id)) return exempt(row, 'excluded_from_search');
    // Any other noindex page still shows in no result: advice on what a result would show is moot, while a signal
    // that points elsewhere (a canonical to another site, a robots block) is still reported.
    if (noindex && (SNIPPET_ADVICE.includes(row.check_id) ||
      (row.check_id === 'canonical-consistent' && row.reason === 'canonical_missing'))) return exempt(row, 'excluded_from_search');
    if (html && aliasFinding(row) && canonicalElsewhere(page, pageUrl(page), pages)) return exempt(row, 'canonical_alias');
    return row;
  });
}
