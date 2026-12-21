import { ownerExportChecks } from '../checks/render-perf.mjs';
import { normalizeMetricRow } from './ledger.mjs';

const GOOGLE = {
  'google-search-console': { scope: 'https://www.googleapis.com/auth/webmasters.readonly',
    metrics: ['search_clicks', 'search_impressions'] },
  'google-analytics': { scope: 'https://www.googleapis.com/auth/analytics.readonly',
    metrics: ['analytics_sessions', 'analytics_key_events'] },
};
const DAY = 86_400_000;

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
    return normalizeMetricRow({ ...row, source: 'official_file' });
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
  if (gsc ? !gscProperty(property) || binding.timezone !== 'America/Los_Angeles' :
    typeof property !== 'string' || !/^properties\/[1-9]\d{0,19}$/.test(property)) {
    throw new TypeError('Invalid bound property or timezone');
  }
  const template = {
    provider, account: binding.account, asset: binding.asset, definition: gsc ? 'web-property-v1' : 'core-property-v1',
    grain: 'window', filters: { surface: gsc ? 'web' : 'core' }, attribution: gsc ? 'platform' : 'provider_session',
    start, end, timezone: binding.timezone, unit: 'count', currency: null, source: 'api', collected_at,
  };
  const make = (values, state) => type.metrics.map((metric, index) => normalizeMetricRow({
    ...template, metric, value: values[index] ?? null, state: values[index] == null && state === 'complete' ? 'unknown' : state,
  }));
  // Validate all metadata and keep provider calls bounded before consulting the network adapter.
  make([], 'unknown');
  if (Date.parse(end) > Date.parse(collected_at) || Date.parse(end) - Date.parse(start) > 92 * DAY) {
    throw new TypeError('Report date range exceeds limits');
  }
  const endpoint = gsc ? 'https://www.googleapis.com/webmasters/v3/sites/' + encodeURIComponent(property) + '/searchAnalytics/query' :
    'https://analyticsdata.googleapis.com/v1beta/' + property + ':runReport';
  const body = gsc ? { startDate: start, endDate: end, dimensions: [], type: 'web', dataState: 'final', rowLimit: 1 } :
    { dateRanges: [{ startDate: start, endDate: end }], metrics: [{ name: 'sessions' }, { name: 'keyEvents' }], limit: '1' };
  const response = await readBoundJson({ endpoint, method: 'POST', body, scope: type.scope, property });
  if (!Array.isArray(response?.rows) || response.rows.length !== 1) return make([], 'unknown');
  if (gsc) {
    const aggregate = response.rows[0];
    const clicks = analyticsCount(aggregate?.clicks);
    const impressions = analyticsCount(aggregate?.impressions);
    return clicks !== null && impressions !== null && clicks <= impressions ? make([clicks, impressions], 'complete') :
      make([], 'unknown');
  }
  if (response.rowCount !== 1 || response.metadata?.timeZone !== binding.timezone) return make([], 'unknown');
  const names = Array.isArray(response.metricHeaders) ? response.metricHeaders.map(item => item?.name) : [];
  const values = ['sessions', 'keyEvents'].map(metric => analyticsCount(response.rows[0]?.metricValues?.[names.indexOf(metric)]?.value));
  const sampling = response.metadata?.samplingMetadatas;
  const partial = response.metadata?.subjectToThresholding === true || response.metadata?.dataLossFromOtherRow === true ||
    response.metadata?.emptyReason || (Array.isArray(sampling) && sampling.length > 0);
  const ongoing = Date.parse(collected_at) - Date.parse(end) < 4 * DAY;
  return make(values, partial ? 'partial' : ongoing ? 'delayed' : 'complete');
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
