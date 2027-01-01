import { normalizeUrl } from '../crawl.mjs';
import { headingOutline, headingSkip as skips, htmlElements, titleText } from '../html.mjs';
import { INDEX_ONLY_CHECKS, INTENTIONAL_NOINDEX, indexingDirectives, isHtml, pageUrl } from './crawl-index.mjs';
import { adminLogin, canonicalElsewhere, languageVersions, loginPage } from './page-context.mjs';
import { passThroughReason } from './same-document.mjs';
import { naverChannelIssue } from './page-signals.mjs';

const REVIEW_ONLY_CHECKS = Object.freeze([]);
const REVIEW_ONLY_REASONS = Object.freeze({
  'lcp-image-eager': ['lcp_image_lazy_styles_unloaded'], 'content-dates-present': ['date_modified_missing'] });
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

const SCREEN_REASONS = Object.freeze({ 'heading-h1-structure': ['h1_count', 'heading_level_skipped'],
  'internal-links-healthy': ['orphan_sitemap_page'], 'naver-channels-marked': ['naver_channels_unmarked'] });

function screenView(pages, rendered) {
  const drawn = new Map();
  for (const row of [...(rendered?.rendered ?? []), ...(rendered?.ai_rendered ?? [])]) {
    if (!row?.url || typeof row.rendered_html !== 'string') continue;
    try { drawn.set(normalizeUrl(row.url), row); } catch {   }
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
    for (const href of row.rendered_links ?? []) { const target = key(href); if (target && target !== at) drawnLinks.add(target); }
    if (page) for (const link of htmlElements(page.html, 'a')) {
      try { const target = key(new URL(link.href ?? '', pageUrl(page))); if (target && target !== at) staticLinks.add(target); } catch {   }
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
  if (screen.drawnLinks.has(row.normalized_url)) return exempt(row, 'drawn_page_links_here');
  return screen.drawn.size && !screen.linksAdded ? row : unconfirmed;
}

const ALERT_PAGE_KEEP = ['https-secure', 'http-status-ok'];

const BACK_OFFICE_KEEP = ['https-secure'];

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
    try { byKey.set(page.normalized_url ?? normalizeUrl(address), page); } catch {   }
  }
  const intentional = new Set(checks.filter(row => row.reason === INTENTIONAL_NOINDEX).map(row => row.normalized_url));
  const office = backOfficePages(pages);
  return checks.map(row => {
    if (row.status === 'pass' || row.applicable === false || !row.normalized_url) return row;
    const page = byKey.get(row.normalized_url);
    if (office.has(row.normalized_url) && !BACK_OFFICE_KEEP.includes(row.check_id)) return exempt(row, 'back_office_page');
    const html = page && isHtml(page) && !page.fetch_failed && (page.status ?? 200) < 400;
    const through = html && passThroughReason(page);
    if (through && !ALERT_PAGE_KEEP.includes(row.check_id) &&
      !(through === 'script_move_page' && row.check_id === 'internal-links-healthy')) return exempt(row, through);
    const noindex = html && indexingDirectives(page).noindex;
    if (row.check_id === 'index-meta-noindex' && noindex && loginPage(page)) return exempt(row, 'login_page_noindex');
    if (intentional.has(row.normalized_url) && INDEX_ONLY_CHECKS.includes(row.check_id)) return exempt(row, 'excluded_from_search');
    if (noindex && (SNIPPET_ADVICE.includes(row.check_id) ||
      (row.check_id === 'canonical-consistent' && row.reason === 'canonical_missing'))) return exempt(row, 'excluded_from_search');
    if (html && aliasFinding(row) && canonicalElsewhere(page, pageUrl(page), pages)) return exempt(row, 'canonical_alias');
    if (html && row.check_id === 'title-present-unique' && row.reason === 'title_duplicate' && languageTwinsOnly(page, pages)) {
      return exempt(row, 'language_version');
    }
    return row;
  });
}
