import { detectLocale } from '../config.mjs';
import { normalizeUrl } from '../crawl.mjs';
import { contentMetaChecks } from './content-meta.mjs';
import { accessBlocked, crawlIndexChecks, INDEX_ONLY_CHECKS, INTENTIONAL_NOINDEX, pageUrl } from './crawl-index.mjs';
import { runFactsSieve } from './facts-sieve.mjs';
import { fieldCwvCheck, ownerExportChecks, renderChecks } from './render-perf.mjs';
import { pageSignalChecks } from './page-signals.mjs';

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
};

export const CHECK_CATALOG = Object.freeze(Object.fromEntries(Object.entries(definitions)
  .map(([check_id, [severity, lens, engine, goal]]) => [check_id, Object.freeze({
    check_id, severity, plane: lens === 'cwv' ? 'plane3' : 'plane1', lenses: Object.freeze(lens.split(',')),
    ...(engine ? { engine } : {}), ...(goal ? { goal } : {}),
  })])));

export async function runAllChecks({
  pages = [], robots, sitemaps = [], sitemapCoverage, discoveredCount, hostVariant, rendered, config = {}, ownerExports, fieldDataFetcher, skipped = config.skipped ?? [],
} = {}) {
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
  const readable = pages.filter(page => !accessBlocked(page));
  const stored = runFactsSieve({ pages: readable, config });
  const render = renderChecks({ pages: readable, rendered });
  const field = await Promise.all([
    enabled('field-cwv-vitals') ? fieldCwvCheck({ page: first, config, fieldDataFetcher }) : null,
    enabled('owner-export-signal') ? ownerExportChecks({ page: first, ownerExports }) : [],
  ]);
  const checks = [
    ...crawlIndexChecks({ pages: allPages, robots, sitemaps, sitemapCoverage, hostVariant, engines, startUrl, enabled,
      crawlComplete: Number.isInteger(discoveredCount) && discoveredCount <= pages.length + skipped.length }),
    ...contentMetaChecks({ pages: allPages.filter(page => !accessBlocked(page)), engines, goals, enabled, only, startUrl }),
    ...stored.checks.filter(row => enabled(row.check_id)),
    ...render.checks.filter(row => enabled(row.check_id)),
    ...pageSignalChecks({ pages: readable.filter(page => !page.fetch_failed && (page.status ?? 200) < 400), sitemaps, enabled }),
    ...[field[0], ...field[1]].filter(Boolean),
  ].map(row => ({ ...CHECK_CATALOG[row.check_id], applicable: true, ...row }));
  const excluded = new Set(checks.filter(row => row.reason === INTENTIONAL_NOINDEX).map(row => row.normalized_url));
  for (const [i, row] of checks.entries()) {
    if (excluded.has(row.normalized_url) && INDEX_ONLY_CHECKS.includes(row.check_id) && row.status !== 'pass') {
      checks[i] = { ...row, status: 'pass', reason: 'excluded_from_search', severity: 'info', applicable: false,
        excluded_status: row.status, excluded_reason: row.reason ?? null };
    }
  }
  return { checks, anomalies: [...stored.anomalies, ...render.anomalies], siteChrome: stored.chromeLines,
    site_chrome_hash: stored.site_chrome_hash, inferredFacts: stored.inferred_summary };
}
