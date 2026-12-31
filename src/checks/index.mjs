import { detectLocale } from '../config.mjs';
import { normalizeUrl } from '../crawl.mjs';
import { contentMetaChecks } from './content-meta.mjs';
import { crawlIndexChecks, emptyBody, pageUrl, unread } from './crawl-index.mjs';
import { applyFindingGate } from './finding-gate.mjs';
import { runFactsSieve } from './facts-sieve.mjs';
import { fieldCwvCheck, ownerExportChecks, renderChecks } from './render-perf.mjs';
import { pageSignalChecks } from './page-signals.mjs';
import { injectedContent } from './site-integrity.mjs';
import { markSeen } from '../page-text.mjs';

const definitions = {
  'http-status-ok': ['P0', 'technical'],
  'redirect-chain-clean': ['P1', 'technical'],
  'robots-allow-google': ['P0', 'technical', 'google'],
  'robots-allow-naver': ['P0', 'naver', 'naver'],
  'robots-allow-ai-search': ['P1', 'ai', 'ai'],
  'robots-has-sitemap': ['P2', 'technical'],
  'index-meta-noindex': ['P0', 'technical,ai,naver'],
  'canonical-consistent': ['P1', 'technical,naver'],
  'internal-links-healthy': ['P1', 'links'],
  'title-present-unique': ['P1', 'technical,naver'],
  'meta-description-valid': ['P1', 'technical,naver'],
  'naver-og-complete': ['P2', 'naver', 'naver'],
  'naver-channels-marked': ['P2', 'naver,schema', 'naver'],
  'heading-h1-structure': ['P2', 'technical'],
  'hreflang-valid': ['P2', 'technical'],
  'jsonld-valid-truth': ['P1', 'schema,ai'],
  'conversion-routes-present': ['P1', 'conversion', null, 'conversion'],
  'facts-consistency': ['P1', 'facts'],
  'render-content-loss': ['P1', 'technical,ai'],
  'field-cwv-vitals': ['P1', 'cwv'],
  'owner-export-signal': ['P2', 'cwv'],
  'ai-snippet-allowed': ['P1', 'ai,technical', 'ai'],
  'content-dates-present': ['P2', 'ai,schema'],
  'sitemap-lastmod': ['P2', 'technical,naver'],
  'images-alt-present': ['P2', 'technical,ai'],
  'mobile-viewport': ['P1', 'technical'],
  'https-secure': ['P1', 'technical'],
  'html-lang-declared': ['P2', 'technical,naver'],
  'lcp-image-eager': ['P2', 'technical'],
  'images-load': ['P2', 'technical'],
  'site-injected-content': ['P1', 'technical,ai'],
};

// Checks that stay on a page someone else put on the site: whether it answers, and the site-wide connection.
const INJECTED_PAGE_KEEP = ['http-status-ok', 'redirect-chain-clean', 'https-secure', 'site-injected-content'];
// When most pages read are someone else's, the crawl files may be theirs too (109i: robots.txt and a sitemap index listing
// the spam pages): advice to tidy the sitemap goes to the "check by eye" list, after the finding to remove the pages.
const SITEMAP_ADVICE = ['robots-has-sitemap', 'sitemap-lastmod'];

export const CHECK_CATALOG = Object.freeze(Object.fromEntries(Object.entries(definitions)
  .map(([check_id, [severity, lens, engine, goal]]) => [check_id, Object.freeze({
    check_id, severity, plane: lens === 'cwv' ? 'plane3' : 'plane1', lenses: Object.freeze(lens.split(',')),
    ...(engine ? { engine } : {}), ...(goal ? { goal } : {}),
  })])));

export async function runAllChecks({
  pages = [], robots, sitemaps = [], sitemapCoverage, discoveredCount, hostVariant, rendered, config = {}, ownerExports, fieldDataFetcher, skipped = config.skipped ?? [],
} = {}) {
  markSeen(pages, rendered, pageUrl);
  const first = pages[0];
  const startUrl = config.url ?? (first && pageUrl(first));
  const englishEngines = ['google', 'ai'];
  const engines = config.engines ?? (detectLocale({ url: startUrl, html: first?.html, flagLang: config.lang }) === 'ko' ?
    [...englishEngines, 'naver'] : englishEngines);
  const goals = config.goals ?? [];
  const only = (Array.isArray(config.only) ? config.only : String(config.only ?? '').split(',')).map(lens => lens.trim()).filter(Boolean);
  const enabled = id => {
    const { lenses, engine, goal } = CHECK_CATALOG[id];
    return (!engine || engines.includes(engine)) && (!goal || goals.includes(goal)) &&
      (!only.length || lenses.some(lens => only.includes(lens) &&
        (lens !== 'naver' || engines.includes('naver')) && (lens !== 'ai' || engines.includes('ai'))));
  };
  const audited = new Set(pages.map(page => page.normalized_url ?? normalizeUrl(pageUrl(page))));
  const failures = skipped.filter(row => !['excluded_path', 'robots_disallowed'].includes(row.reason) &&
    !audited.has(row.normalized_url ?? normalizeUrl(row.url)))
    .map(row => ({ ...row, fetch_failed: true }));
  const allPages = [...pages, ...failures];
  let host = '';
  try { host = new URL(startUrl).hostname; } catch { /* no start address */ }
  const injected = injectedContent({ pages: pages.filter(page => !unread(page)), startUrl, enabled,
    lang: config.lang ?? (engines.includes('naver') || /\.kr$/i.test(host) ? 'ko' : null) });
  const own = page => !injected.foreign.has(page);
  const readable = pages.filter(page => !unread(page));
  const stored = runFactsSieve({ pages: readable.filter(own), config });
  const render = renderChecks({ pages: readable.filter(own), rendered });
  const field = await Promise.all([
    enabled('field-cwv-vitals') ? fieldCwvCheck({ page: first, config, fieldDataFetcher }) : null,
    enabled('owner-export-signal') ? ownerExportChecks({ page: first, ownerExports }) : [],
  ]);
  const isPreviewHandoff = config.targetClass === 'preview' && Boolean(config.sitebrewHandoff);
  const intendedSiteUrl = isPreviewHandoff ? (config.sitebrewHandoff.siteUrl ?? null) : null;
  const checks = [
    ...crawlIndexChecks({ pages: allPages, robots, sitemaps, sitemapCoverage, hostVariant, engines, startUrl, enabled,
      crawlComplete: Number.isInteger(discoveredCount) && discoveredCount <= pages.length + skipped.length,
      targetClass: config.targetClass, intendedSiteUrl, sitebrewPreview: isPreviewHandoff }),
    ...contentMetaChecks({ pages: allPages.filter(page => !unread(page) && own(page)), engines, goals, enabled, only, startUrl,
      targetClass: config.targetClass, intendedSiteUrl }),
    ...stored.checks.filter(row => enabled(row.check_id)),
    ...render.checks.filter(row => enabled(row.check_id)),
    ...pageSignalChecks({ pages: readable.filter(page => !page.fetch_failed && (page.status ?? 200) < 400), sitemaps, enabled }),
    // An empty page was not read, but its address is known: a page served over http is still reported.
    ...pageSignalChecks({ pages: pages.filter(emptyBody), sitemaps, enabled: id => id === 'https-secure' && enabled(id) }),
    ...[field[0], ...field[1]].filter(Boolean),
    ...injected.checks,
  ].filter(row => !injected.foreignKeys.has(row.normalized_url) || INJECTED_PAGE_KEEP.includes(row.check_id))
    .map(row => ({ ...CHECK_CATALOG[row.check_id], applicable: true, ...row }));
  const { checks: gatedRows, review: reviewRows } = applyFindingGate(checks, allPages, rendered);
  const review = [...reviewRows];
  const gated = !injected.mostlyForeign ? gatedRows : gatedRows.map(row => {
    if (row.status !== 'fail' || !SITEMAP_ADVICE.includes(row.check_id)) return row;
    review.push({ ...row, status: 'unknown', review: true, review_note: 'injected_site' });
    return { ...row, status: 'pass', reason: 'moved_to_review', severity: 'info', applicable: false,
      excluded_status: row.status, excluded_reason: row.reason ?? null };
  });
  return { checks: gated, anomalies: [...stored.anomalies, ...render.anomalies, ...review], siteChrome: stored.chromeLines,
    site_chrome_hash: stored.site_chrome_hash, inferredFacts: stored.inferred_summary, aiSkip: injected.aiSkip };
}
