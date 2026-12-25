import {createHash} from 'node:crypto';
import {gaScopeFilter} from './google-property-selection.mjs';
import { ownerExportChecks } from '../checks/render-perf.mjs';
import { normalizeMetricRow } from './ledger.mjs';

const GOOGLE = {
  'google-search-console': { scope: 'https://www.googleapis.com/auth/webmasters.readonly',
    metrics: ['search_clicks', 'search_impressions'] },
  'google-analytics': { scope: 'https://www.googleapis.com/auth/analytics.readonly',
    metrics: ['analytics_sessions', 'analytics_key_events'] },
};
const DAY = 86_400_000;
function reportCalendarDay(value, timeZone) {
  const formatter = new Intl.DateTimeFormat('en', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const parts = Object.fromEntries(formatter.formatToParts(new Date(value)).map(part => [part.type, part.value]));
  return Date.parse(parts.year + '-' + parts.month + '-' + parts.day);
}
function searchConsoleDays(response, start, end) {
  const requested_days = (Date.parse(end) - Date.parse(start)) / DAY + 1;
  const days = new Set();
  let clicks = 0, impressions = 0;
  const seen = () => ({ observed_days: days.size, requested_days });
  if (response?.responseAggregationType !== 'byProperty' ||
    (response.rows != null && !Array.isArray(response.rows)) || response.rows?.length > requested_days) {
    return { coverage: seen(), values: null, trustworthy: false };
  }
  for (const row of response.rows ?? []) {
    const day = Array.isArray(row?.keys) && row.keys.length === 1 ? row.keys[0] : null;
    const valid = typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) &&
      new Date(day).toISOString().slice(0, 10) === day && day >= start && day <= end && !days.has(day);
    const c = analyticsCount(row?.clicks), i = analyticsCount(row?.impressions);
    if (!valid || c === null || i === null || c > i || !Number.isSafeInteger(clicks + c) ||
        !Number.isSafeInteger(impressions + i)) return { coverage: { observed_days: 0, requested_days }, values: null, trustworthy: false };
    days.add(day);
    clicks += c; impressions += i;
  }
  return { coverage: seen(), values: days.size === requested_days ? [clicks, impressions] : null, trustworthy: true };
}

function gscProperty(property) {
  if (typeof property !== 'string' || property.length > 240) return null;
  if (/^sc-domain:(?:[a-z\d-]+\.)+[a-z\d-]+$/i.test(property)) return property;
  const url = URL.parse(property);
  return url && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password &&
    !url.search && !url.hash && url.href === property ? property : null;
}

function analyticsCount(value) {
  if (typeof value === 'string' && /^(?:0|[1-9]\d*)$/.test(value)) value = Number(value);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function importAggregateMetrics(content) {
  if (typeof content !== 'string' || Buffer.byteLength(content) > 1_000_000) throw new TypeError('Aggregate file exceeds limits');
  const packet = JSON.parse(content.replace(/^\uFEFF/, ''));
  if (packet?.version !== 1 || !Array.isArray(packet.rows) || packet.rows.length > 10_000 ||
      Object.keys(packet).some(key => !['version', 'rows'].includes(key))) throw new TypeError('Invalid aggregate file schema');
  return packet.rows.map(row => {
    if (!row || typeof row !== 'object' || Object.hasOwn(row, 'source')) {
      throw new TypeError('The file source is assigned at import');
    }
    return normalizeMetricRow({ ...row, source: 'operator_file' });
  });
}

/**
 * Only a trusted connection adapter may supply the approved property/reader binding
 * and authenticate the exact Google request. These endpoint-specific POST operations
 * read reports; no login fields, token storage, mutation or configurable API host.
 */
export async function readGooglePerformance({ binding, start, end, collected_at }, readBoundJson) {
  const provider = binding?.provider;
  const type = Object.hasOwn(GOOGLE, provider) ? GOOGLE[provider] : null;
  if (!type || binding.scope !== type.scope || typeof readBoundJson !== 'function') {
    throw new TypeError('A Google read-only binding is required');
  }
  const gsc = provider === 'google-search-console';
  const property = binding.property;
  const gaFilter=gsc?null:gaScopeFilter(binding);
  if (gsc ? !gscProperty(property) || binding.timezone !== 'America/Los_Angeles' :
    typeof property !== 'string' || !/^properties\/[1-9]\d{0,19}$/.test(property)) {
    throw new TypeError('Invalid bound property or timezone');
  }
  const template = {
    provider, account: binding.account, asset: binding.asset, definition: gsc ? 'web-property-final-days-v2' : binding.pagePath ? 'core-web-stream-exact-page-v1' : 'core-web-stream-host-calendar-v1',
    grain: 'window', filters: { surface: gsc ? 'web' : 'core', ...(gsc && {segment_code:property.startsWith('sc-domain:')?'gsc-domain':'gsc-url-prefix'}), ...(gaFilter&&{segment_code:'web-'+createHash('sha256').update(JSON.stringify([binding.host,binding.streamId,...(binding.pagePath?[binding.pagePath]:[])])).digest('hex')}) }, attribution: gsc ? 'platform' : 'provider_session',
    start, end, timezone: binding.timezone, unit: 'count', currency: null, source: 'api', collected_at,
  };
  const make = (values, state, coverage) => type.metrics.map((metric, index) => normalizeMetricRow({
    ...template, ...(coverage && { coverage }), metric, value: values[index] ?? null, state: values[index] == null && state === 'complete' ? 'unknown' : state,
  }));
  // Validate all metadata and keep provider calls bounded before consulting the network adapter.
  const [validated] = make([], 'unknown');
  const collectedDay = reportCalendarDay(validated.collected_at, validated.timezone);
  const endDay = Date.parse(end);
  if (endDay > collectedDay || endDay - Date.parse(start) > 92 * DAY) {
    throw new TypeError('Report date range exceeds limits');
  }
  const endpoint = gsc ? 'https://www.googleapis.com/webmasters/v3/sites/' + encodeURIComponent(property) + '/searchAnalytics/query' :
    'https://analyticsdata.googleapis.com/v1beta/' + property + ':runReport';
  const body = gsc ? { startDate: start, endDate: end, dimensions: ['date'], type: 'web', aggregationType: 'byProperty', dataState: 'final', rowLimit: 93 } :
    { dateRanges: [{ startDate: start, endDate: end }], metrics: [{ name: 'sessions' }, { name: 'keyEvents' }], limit: '1', ...(gaFilter&&{dimensionFilter:gaFilter}) };
  const response = await readBoundJson({ endpoint, method: 'POST', body, scope: type.scope, property });
  if (gsc) {
    const { values, coverage, trustworthy } = searchConsoleDays(response, start, end);
    // 'final' qualifies returned rows, not absent dates. Recent gaps may be delayed;
    // older gaps are unverified, never zero. Four Pacific calendar days is a local guard,
    // not a promise about the provider's collection deadline.
    const recent = collectedDay - endDay < 4 * DAY;
    return values ? make(values, 'complete', coverage) : make([], recent && trustworthy ? 'delayed' : 'unknown', coverage);
  }
  if (!Array.isArray(response?.rows) || response.rows.length !== 1) return make([], 'unknown');
  if (response.rowCount !== 1 || response.metadata?.timeZone !== binding.timezone) return make([], 'unknown');
  const names = Array.isArray(response.metricHeaders) ? response.metricHeaders.map(item => item?.name) : [];
  const values = ['sessions', 'keyEvents'].map(metric => analyticsCount(response.rows[0]?.metricValues?.[names.indexOf(metric)]?.value));
  const sampling = response.metadata?.samplingMetadatas;
  const partial = response.metadata?.subjectToThresholding === true || response.metadata?.dataLossFromOtherRow === true ||
    response.metadata?.emptyReason || (Array.isArray(sampling) && sampling.length > 0);
  // This is a property-calendar guard, not a guarantee of GA4 finality.
  const ongoing = collectedDay - endDay < 4 * DAY;
  return make(values, partial ? 'partial' : ongoing ? 'delayed' : 'complete');
}

export const TOP_PAGE_LIMIT = 20;
/** The one per-page GA4 request: page views by page path for the selected stream and host, most viewed first. */
export function analyticsTopPagesBody(binding, start, end) {
  return { dateRanges: [{ startDate: start, endDate: end }], dimensions: [{ name: 'pagePath' }], metrics: [{ name: 'screenPageViews' }],
    dimensionFilter: gaScopeFilter(binding), orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }], limit: String(TOP_PAGE_LIMIT) };
}
const pagePath = value => {
  if (typeof value !== 'string') return null;
  const clean = value.replace(/[\x00-\x1f\x7f]/g, '').trim();
  return clean === '(not set)' || (clean.startsWith('/') && clean.length <= 300) ? clean : null;
};
/**
 * Page views for the most viewed page paths of the selected GA4 web stream. Paths exclude query strings.
 * Any response that cannot be verified gives state 'unknown' and no pages, never zeros.
 */
export async function readAnalyticsTopPages({ binding, start, end, collected_at }, readBoundJson) {
  if (binding?.provider !== 'google-analytics' || binding.scope !== GOOGLE['google-analytics'].scope || typeof readBoundJson !== 'function' ||
      typeof binding.property !== 'string' || !/^properties\/[1-9]\d{0,19}$/.test(binding.property)) {
    throw new TypeError('A Google Analytics read-only binding is required');
  }
  const body = analyticsTopPagesBody(binding, start, end);
  const result = { start, end, timezone: binding.timezone, collected_at, limit: TOP_PAGE_LIMIT, state: 'unknown', pages: [] };
  const response = await readBoundJson({ endpoint: 'https://analyticsdata.googleapis.com/v1beta/' + binding.property + ':runReport',
    method: 'POST', body, scope: binding.scope, property: binding.property });
  const rows = response?.rows ?? [];
  if (!Array.isArray(rows) || rows.length > TOP_PAGE_LIMIT || response.metadata?.timeZone !== binding.timezone ||
      response.dimensionHeaders?.[0]?.name !== 'pagePath' || response.metricHeaders?.[0]?.name !== 'screenPageViews') return result;
  const pages = [];
  for (const row of rows) {
    const path = pagePath(row?.dimensionValues?.[0]?.value), views = analyticsCount(row?.metricValues?.[0]?.value);
    if (path === null || views === null) return result;
    pages.push({ path, views });
  }
  const sampling = response.metadata?.samplingMetadatas;
  const partial = response.metadata?.subjectToThresholding === true || response.metadata?.dataLossFromOtherRow === true ||
    Boolean(response.metadata?.emptyReason) || (Array.isArray(sampling) && sampling.length > 0);
  const ongoing = reportCalendarDay(collected_at, binding.timezone) - Date.parse(end) < 4 * DAY;
  return { ...result, pages, state: partial ? 'partial' : ongoing ? 'delayed' : 'complete' };
}

/** Read aggregate Search Console or Search Advisor data from the existing official-export parser. */
export async function readNativeSearchExport({ content, binding, start, end, collected_at }) {
  const provider = binding?.provider;
  const source = provider === 'google-search-console' ? 'gsc' : provider === 'naver-search-advisor' ? 'naver' : null;
  if (!source || !(content instanceof Uint8Array)) throw new TypeError('A bounded native search export is required');
  if (source === 'gsc' && binding.timezone !== 'America/Los_Angeles') throw new TypeError('Invalid Search Console timezone');
  const template = {
    provider, account: binding.account, asset: binding.asset, definition: source === 'gsc' ? 'web-property-v1' : 'web-export-v1',
    grain: 'window', filters: { surface: 'web' }, attribution: 'platform', start, end,
    timezone: binding.timezone, unit: 'count', currency: null, source: 'official_file', collected_at,
  };
  const make = (evidence, state) => ['search_clicks', 'search_impressions'].map((metric, index) => normalizeMetricRow({
    ...template, metric, value: (index ? evidence?.impressions : evidence?.clicks) ?? null, state,
  }));
  make(null, 'unknown');
  const [record] = await ownerExportChecks({ ownerExports: { [source]: content } });
  const evidence = record?.evidence;
  if (record?.status !== 'pass' || evidence.from !== start || evidence.to !== end) return make(null, 'unknown');
  // The export format alone does not prove a complete window or exhaustive row coverage.
  return make(evidence, 'partial');
}
