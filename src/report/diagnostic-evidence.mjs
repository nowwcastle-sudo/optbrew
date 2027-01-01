import { CHECK_CATALOG } from '../checks/index.mjs';
import { EVALUATION_UNITS } from '../judge.mjs';
import { pageUrl } from '../checks/crawl-index.mjs';
import { buildDiscoveryEvidence } from '../checks/discovery-observations.mjs';
import { normalizeUrl } from '../crawl.mjs';
import { messages as en } from '../i18n/en.mjs';

const groups = {
  http: ['http-status-ok', 'redirect-chain-clean'],
  crawl_policy: ['robots-allow-google', 'robots-allow-naver', 'robots-allow-ai-search'],
  sitemap: ['robots-has-sitemap', 'sitemap-lastmod'],
  indexing_directive: ['index-meta-noindex', 'canonical-consistent', 'hreflang-valid', 'ai-snippet-allowed'],
  links: ['internal-links-healthy'],
  page_markup: ['title-present-unique', 'meta-description-valid', 'naver-og-complete', 'heading-h1-structure',
    'images-alt-present', 'mobile-viewport', 'https-secure', 'html-lang-declared'],
  structured_claims: ['jsonld-valid-truth', 'facts-consistency', 'content-dates-present', 'naver-channels-marked'],
  rendered_dom: ['render-content-loss', 'conversion-routes-present', 'lcp-image-eager', 'images-load'],
  field_data: ['field-cwv-vitals'],
  owner_export: ['owner-export-signal'],
  site_integrity: ['site-injected-content'],
  agentic_discovery: ['llms-txt-valid', 'ard-catalog-valid', 'rss-feed-discoverable'],
  semantic_review: EVALUATION_UNITS,
};
const registry = new Map(Object.entries(groups).flatMap(([source, ids]) => ids.map(check_id => [check_id, source])));
const statusOf = { pass: 'pass', fail: 'confirmed_issue', partial: 'partial', unknown: 'unknown' };
const priority = { P0: 0, P1: 1, P2: 2, info: 3 };
const measuredKeys = ['status', 'hop_count', 'lcp_ms', 'inp_ms', 'cls', 'clicks', 'impressions', 'ctr'];
const normalized = url => {
  try { return typeof url === 'string' ? normalizeUrl(url) : null; } catch { return null; }
};

export function buildDiagnosticEvidence({ pages, checks, judgeResults, sitemapCoverage, seedPaths, target }) {
  const indexes = new Map();
  pages.forEach((page, index) => {
    const key = normalized(pageUrl(page));
    if (key && !indexes.has(key)) indexes.set(key, index);
  });
  const observations = [];
  const totals = new Map();
  const add = ({ row, id, semantic }) => {
    const source = registry.get(id);
    if (!source) return;
    const verdict = row.status ?? row.verdict;
    const status = row.applicable === false ? 'not_applicable' :
      Object.hasOwn(statusOf, verdict) ? statusOf[verdict] : 'unknown';
    const severity = Object.hasOwn(priority, row.severity) ? row.severity : CHECK_CATALOG[id]?.severity ?? 'info';
    const page_index = indexes.get(normalized(row.normalized_url ?? row.url)) ?? null;
    const measured = Object.fromEntries(measuredKeys.flatMap(key =>
      Number.isFinite(row.evidence?.[key]) ? [[key, row.evidence[key]]] : []));
    const reason = Object.hasOwn(en.reasons, row.reason) ? row.reason : undefined;
    observations.push({ check_id: id, evaluation_version: 1, page_index, status, severity, source,
      environment: target.class === 'production' ? 'production' : target.class === 'preview' ? 'preview' : 'unknown',
      ...(reason && { reason }),
      ...(page_index !== null && typeof pages[page_index].fetched_at === 'string' &&
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(pages[page_index].fetched_at) &&
        { collected_at: pages[page_index].fetched_at }),
      ...(Object.keys(measured).length && { measured }),
      ...(semantic && { evidence_kind: 'reviewed_page_text' }),
    });
    const tally = totals.get(id) ?? { observed: 0, unresolved: 0, not_applicable: 0 };
    if (status === 'unknown') tally.unresolved++;
    else if (status === 'not_applicable') tally.not_applicable++;
    else tally.observed++;
    totals.set(id, tally);
  };
  for (const row of checks) add({ row, id: row.check_id });
  for (const row of judgeResults) add({ row, id: row.unit_id, semantic: true });
  if (sitemapCoverage) observations.push(...buildDiscoveryEvidence({ pages, sitemapCoverage, seedPaths, target }));
  const severityOrder = row => priority[row.severity] ?? priority.info;
  const statusOrder = row => row.status === 'confirmed_issue' ? 0 : row.status === 'partial' ? 1 : row.status === 'unknown' ? 2 : 3;
  observations.sort((a, b) => statusOrder(a) - statusOrder(b) || severityOrder(a) - severityOrder(b) ||
    (a.page_index ?? -1) - (b.page_index ?? -1) || a.check_id.localeCompare(b.check_id));
  const catalog = Array.from(registry, ([check_id, source]) => {
    const tally = totals.get(check_id) ?? { observed: 0, unresolved: 0, not_applicable: 0 };
    const coverage = tally.observed ? (tally.unresolved ? 'partial' : 'observed') :
      tally.unresolved ? 'unverified' : tally.not_applicable ? 'not_applicable' : 'not_run';
    return { check_id, source, action: source, coverage, ...tally };
  });
  return { version: 1, catalog, observations };
}
