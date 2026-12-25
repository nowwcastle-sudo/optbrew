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
import { headingOutline, headingSkip as skips, htmlElements, titleText } from '../html.mjs';
import { INDEX_ONLY_CHECKS, INTENTIONAL_NOINDEX, indexingDirectives, isHtml, pageUrl } from './crawl-index.mjs';
import { adminLogin, canonicalElsewhere, languageVersions, loginPage } from './page-context.mjs';
import { passThroughReason } from './same-document.mjs';
import { naverChannelIssue } from './page-signals.mjs';

// Checks whose findings go to the "check by eye" list, not the fix list or the score. Naver channels and sitemap dates
// were here after the 8th and 9th batches judged every finding unclear; the 22nd batch judged 13 of 14 right (the 14th
// was a Bakery the channel check did not read as a business), so they are reported like any finding again.
export const REVIEW_ONLY_CHECKS = Object.freeze([]);
// A skipped heading level (H1, then H3) was here too; the 22nd batch judged all 92 right on the drawn page, so it is a
// finding, settled on the drawn page like a missing H1.
// A lazy picture read as the largest element on a page whose fonts or stylesheets were not loaded (13th batch:
// the heading visitors see in a web font was larger) is worth a look, not a fix.
// An article that has its datePublished and lacks only dateModified (12th and 16th batches: never edited posts, judged
// unclear) is worth a look, not a fix: Google lists dateModified as recommended, and a post never changed has none.
export const REVIEW_ONLY_REASONS = Object.freeze({
  'lcp-image-eager': ['lcp_image_lazy_styles_unloaded'], 'content-dates-present': ['date_modified_missing'] });
// A finding its check marks as a question for the owner (noindex on a page that may be kept out on purpose) is asked there.
const QUESTION_NOTES = Object.freeze(['noindex_intent']);
const reviewOnly = row => REVIEW_ONLY_CHECKS.includes(row.check_id) || QUESTION_NOTES.includes(row.review_note) ||
  (REVIEW_ONLY_REASONS[row.check_id] ?? []).includes(row.reason);

const SNIPPET_ADVICE = ['title-present-unique', 'meta-description-valid', 'naver-og-complete', 'heading-h1-structure',
  'hreflang-valid', 'content-dates-present', 'images-alt-present', 'html-lang-declared'];
const exempt = (row, reason) => ({ ...row, status: 'pass', reason, severity: 'info', applicable: false,
  excluded_status: row.status, excluded_reason: row.reason ?? null });

const aliasFinding = row => (row.check_id === 'title-present-unique' && row.reason === 'title_duplicate') ||
  (row.check_id === 'hreflang-valid' && (row.evidence?.issues ?? [{ reason: row.reason }])
    .every(issue => issue.reason === 'hreflang_self_reference_missing'));

// Returns the checks to score and report, and the findings moved to the "check by eye" list.
export function applyFindingGate(checks, pages, rendered) {
  const screen = screenView(pages, rendered);
  const gated = gateRows(checks, pages).map(row => row.status === 'fail' ? screenGate(row, screen) : row);
  const review = [];
  const kept = gated.map(row => {
    if (row.status !== 'fail' || !(reviewOnly(row) || row.screen === 'unconfirmed')) return row;
    review.push({ ...row, status: 'unknown', review: true });
    return exempt(row, 'moved_to_review');
  });
  return { checks: kept, review };
}

// What a visitor sees on the page (its headings, its links) is what the browser drew, not the HTML the server sent:
// a site built by scripts sends an empty shell. A finding about such a thing stands only when the drawn page shows it.
// Pages the browser did not draw (only a sample is drawn) borrow the answer from the drawn ones: when every drawn page
// showed what its HTML said, the HTML is the page; when a drawn page showed something its HTML lacked, an undrawn page's
// HTML says nothing certain, and the finding goes to the "check by eye" list. No drawn page at all: the same.
// The site's own channels can be listed by a script too (site builders add their JSON-LD after load).
const SCREEN_REASONS = Object.freeze({ 'heading-h1-structure': ['h1_count', 'heading_level_skipped'],
  'internal-links-healthy': ['orphan_sitemap_page'], 'naver-channels-marked': ['naver_channels_unmarked'] });

function screenView(pages, rendered) {
  const drawn = new Map();
  for (const row of [...(rendered?.rendered ?? []), ...(rendered?.ai_rendered ?? [])]) {
    if (!row?.url || typeof row.rendered_html !== 'string') continue;
    try { drawn.set(normalizeUrl(row.url), row); } catch { /* not an address */ }
  }
  const key = value => { try { return normalizeUrl(value); } catch { return null; } };
  const staticPage = new Map(pages.filter(page => page.html && isHtml(page)).map(page => [key(pageUrl(page)), page]));
  const h1 = html => headingOutline(html).some(heading => heading.level === 1);
  const staticLinks = new Set(), drawnLinks = new Set();
  const levels = html => headingOutline(html).map(heading => heading.level).join(',');
  let headingsAdded = false, outlineChanged = false;
  for (const [at, row] of drawn) {
    const page = staticPage.get(at);
    if (page && !h1(page.html) && h1(row.rendered_html)) headingsAdded = true;
    if (page && levels(page.html) !== levels(row.rendered_html)) outlineChanged = true;
    // A page's link to itself is no way in.
    for (const href of row.rendered_links ?? []) { const target = key(href); if (target && target !== at) drawnLinks.add(target); }
    if (page) for (const link of htmlElements(page.html, 'a')) {
      try { const target = key(new URL(link.href ?? '', pageUrl(page))); if (target && target !== at) staticLinks.add(target); } catch { /* skip */ }
    }
  }
  const linksAdded = [...drawnLinks].some(target => !staticLinks.has(target));
  return { drawn, h1, skipped: html => skips(headingOutline(html)), headingsAdded, outlineChanged, linksAdded, drawnLinks };
}

function screenGate(row, screen) {
  if (!(SCREEN_REASONS[row.check_id] ?? []).includes(row.reason)) return row;
  const own = screen.drawn.get(row.normalized_url);
  const unconfirmed = { ...row, screen: 'unconfirmed', review_note: 'screen_unconfirmed' };
  if (row.reason === 'h1_count') {
    if (own) return screen.h1(own.rendered_html) ? exempt(row, 'drawn_page_has_h1') : row;
    return screen.drawn.size && !screen.headingsAdded ? row : unconfirmed;
  }
  if (row.reason === 'heading_level_skipped') {
    if (own) return screen.skipped(own.rendered_html) ? row : exempt(row, 'drawn_page_no_skip');
    return screen.drawn.size && !screen.outlineChanged ? row : unconfirmed;
  }
  if (row.check_id === 'naver-channels-marked') {
    if (!own) return unconfirmed;
    return naverChannelIssue(own.rendered_html, own.url ?? row.url)?.status === 'fail' ? row : exempt(row, 'drawn_page_marks_channels');
  }
  // A page the sitemap lists that no fetched page links to: a link the drawn menu holds is a link.
  if (screen.drawnLinks.has(row.normalized_url)) return exempt(row, 'drawn_page_links_here');
  return screen.drawn.size && !screen.linksAdded ? row : unconfirmed;
}

// Kept on an alert-and-leave page: whether it is served safely, and whether it answers at all.
const ALERT_PAGE_KEEP = ['https-secure', 'http-status-ok'];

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
    // An alert-and-leave page (a removed post's notice) or a page whose script moves on at once is not read by anyone:
    // the link to it, or the move, is what can be fixed. A moving page's broken link is where it sends visitors: kept.
    const through = html && passThroughReason(page);
    if (through && !ALERT_PAGE_KEEP.includes(row.check_id) &&
      !(through === 'script_move_page' && row.check_id === 'internal-links-healthy')) return exempt(row, through);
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
