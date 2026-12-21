import { canonicalLink } from '../html.mjs';
import { indexingDirectives, isHtml, pageUrl } from './crawl-index.mjs';

const ENGINE_SOURCES = Object.freeze({ google: 'gsc-url-inspection', naver: 'naver-url-inspection' });

const SITEMAP_GAPS = new Set([
  'root_limit', 'child_limit', 'robots_unavailable', 'sitemap_out_of_scope', 'url_out_of_scope',
  'invalid_or_unavailable', 'observation_time_unavailable', 'unverified_xml_structure',
]);

function webIdentity(raw) {
  const url = typeof raw === 'string' ? URL.parse(raw) : null;
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
  url.hash = '';
  return url.href;
}

function time(raw) {
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(raw)) return null;
  const value = Date.parse(raw);
  return Number.isFinite(value) ? new Date(value).toISOString() : null;
}

function observation(check_id, status, reason, fields = {}) {
  return { check_id, evaluation_version: 1, status, reason, ...fields };
}

export function assessSitemapMembership({ url, expected, collection }) {
  const id = 'sitemap-url-coverage';
  const identity = webIdentity(url);
  if (!identity) return observation(id, 'unknown', 'unknown_target');
  if (expected === false) return observation(id, 'intentional_exclusion', 'not_expected_in_sitemap');
  const observed_at = time(collection?.observed_at);
  const sources = Array.isArray(collection?.sources) && collection.sources.filter(webIdentity);
  if (!observed_at || !sources?.length || !Array.isArray(collection.urls)) {
    return observation(id, 'unknown', 'sitemap_collection_unverified');
  }
  const fields = { source: 'sitemap-xml', observed_at, source_count: sources.length };
  if (collection.urls.some(entry => webIdentity(entry) === identity)) {
    return observation(id, 'pass', 'observed_in_sitemap', fields);
  }
  if (collection.complete !== true || sources.length !== collection.sources.length) {
    return observation(id, 'unknown', 'sitemap_collection_incomplete', {
      ...fields, gaps: (Array.isArray(collection.gaps) ? collection.gaps : []).filter(gap => SITEMAP_GAPS.has(gap)),
    });
  }
  if (expected !== true) return observation(id, 'unknown', 'expected_membership_unverified', fields);
  return observation(id, 'confirmed_issue', 'expected_url_absent_from_observed_sitemaps', fields);
}

export function assessEngineIndex({ url, engine, evidence, expected }) {
  const id = 'engine-index-status';
  const source = Object.hasOwn(ENGINE_SOURCES, engine) ? ENGINE_SOURCES[engine] : null;
  const identity = webIdentity(url);
  const observed_at = time(evidence?.observed_at);
  if (!source || !identity || !observed_at || evidence?.origin !== source || webIdentity(evidence.url) !== identity) {
    return observation(id, 'unknown', 'engine_url_observation_unavailable');
  }
  const fields = { source, engine, observed_at };
  if (evidence.state === 'indexed') return observation(id, 'pass', 'engine_reports_indexed', fields);
  if (evidence.state === 'not_indexed') {
    if (expected === false) return observation(id, 'intentional_exclusion', 'engine_reports_expected_exclusion', fields);
    if (expected === true) return observation(id, 'confirmed_issue', 'engine_reports_not_indexed', fields);
    return observation(id, 'unknown', 'engine_reports_not_indexed_expected_policy_unknown', fields);
  }
  return observation(id, 'unknown', 'engine_status_unverified', fields);
}

export function buildDiscoveryEvidence({ pages, sitemapCoverage, target, seedPaths = [] }) {
  const origin = URL.parse(target.url)?.origin;
  const expected = new Set(seedPaths.filter(path => typeof path === 'string' && path.startsWith('/') &&
    !path.startsWith('//') && !/[\\\x00-\x1f]/.test(path)).map(path => URL.parse(path, target.url)).filter(Boolean)
    .map(url => webIdentity(url.href)).filter(Boolean));
  const engines = (Array.isArray(target.engines) ? target.engines : []).filter(engine => Object.hasOwn(ENGINE_SOURCES, engine));
  return pages.flatMap((page, page_index) => {
    const url = pageUrl(page);
    const parsed = typeof url === 'string' ? URL.parse(url) : null;
    if (!parsed || parsed.origin !== origin || page.status < 200 || page.status >= 300 || !isHtml(page)) return [];
    if (target.preview_source === 'static_files') return [
      { page_index, ...observation('sitemap-url-coverage', 'unknown', 'sitemap_collection_unverified') },
      ...engines.map(engine => ({ page_index, engine, ...assessEngineIndex({ url, engine }) })),
    ];
    const canonical = canonicalLink(page.html);
    const canonicalUrl = canonical && URL.parse(canonical, parsed);
    const alternate = canonicalUrl && webIdentity(canonicalUrl.href) !== webIdentity(url);
    const ownerExpected = expected.has(webIdentity(url)) && !alternate && !indexingDirectives(page).noindex;
    const sitemap = alternate ? observation('sitemap-url-coverage', 'not_applicable', 'alternate_canonical_url') :
      assessSitemapMembership({ url, expected: ownerExpected || null, collection: sitemapCoverage });
    return [
      { page_index, ...sitemap },
      ...engines.map(engine => ({ page_index, engine, ...assessEngineIndex({ url, engine }) })),
    ];
  });
}
