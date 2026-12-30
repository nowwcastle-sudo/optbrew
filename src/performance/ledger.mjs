const DAY = 86_400_000;
const STATES = new Set(['complete', 'unknown', 'delayed', 'partial', 'suppressed', 'estimated']);
const SOURCES = new Set(['api', 'official_file', 'operator_file']);
const GRAINS = new Set(['day', 'window']);
const FILTERS = new Set(['channel', 'surface', 'device', 'segment_code', 'cohort_code', 'attribution_window']);
const IDENTITY = ['provider', 'account', 'asset', 'metric', 'definition', 'grain', 'filters', 'start', 'end',
  'timezone', 'unit', 'currency', 'attribution'];
const FIELDS = new Set([...IDENTITY, 'source', 'collected_at', 'state', 'value', 'coverage']);
const metricMap = new Map([
  ['google-search-console', new Set(['search_clicks', 'search_impressions'])],
  ['naver-search-advisor', new Set(['search_clicks', 'search_impressions'])],
  ['google-analytics', new Set(['analytics_sessions', 'analytics_key_events', 'analytics_ad_clicks'])],
  ['ads-platform', new Set(['advertising_clicks', 'advertising_impressions', 'advertising_spend'])],
  ['commerce-owner', new Set(['cart_events', 'orders_confirmed', 'gross_sales', 'refund_amount'])],
  ['service-owner', new Set(['inquiries_received', 'first_visits_confirmed', 'service_starts_confirmed'])],
]);
const CURRENCY_METRICS = new Set(['advertising_spend', 'gross_sales', 'refund_amount']);
const CURRENCIES = new Set(Intl.supportedValuesOf('currency'));
const ATTRIBUTION = new Set(['platform', 'provider_session', 'owner_confirmed', 'none']);
const code = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/.test(value);
const date = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const millis = Date.parse(value + 'T00:00:00.000Z');
  return Number.isFinite(millis) && new Date(millis).toISOString().slice(0, 10) === value ? millis : null;
};
function timestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) ||
    date(value.slice(0, 10)) === null) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}
function timeZone(value) {
  if (typeof value !== 'string' || !/^[A-Za-z_]+(?:\/[A-Za-z0-9_+\-]+)*$/.test(value)) return null;
  try { return new Intl.DateTimeFormat('en', { timeZone: value }).resolvedOptions().timeZone; }
  catch { return null; }
}

export function normalizeMetricRow(input) {
  if (input == null || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !FIELDS.has(key))) {
    throw new TypeError('Unexpected aggregate fields');
  }
  if (!metricMap.get(input.provider)?.has(input.metric) || !code(input.account) || !code(input.asset) ||
      !code(input.definition) || !SOURCES.has(input.source) || !ATTRIBUTION.has(input.attribution)) {
    throw new TypeError('Unrecognized provider, metric or aggregate identity');
  }
  const { filters } = input;
  if (!filters || typeof filters !== 'object' || Array.isArray(filters) ||
      Object.entries(filters).some(([key, value]) => !FILTERS.has(key) || !code(value))) {
    throw new TypeError('Unexpected aggregate filters');
  }
  const start = date(input.start);
  const end = date(input.end);
  const collected_at = timestamp(input.collected_at);
  const timezone = timeZone(input.timezone);
  if (start === null || end === null || start > end || !collected_at || !timezone || !GRAINS.has(input.grain) ||
      (input.grain === 'day' && start !== end)) throw new TypeError('Invalid aggregate date or time zone');
  const currency = input.currency ?? null;
  const currencyMetric = CURRENCY_METRICS.has(input.metric);
  if ((currencyMetric && (input.unit !== 'minor_currency' || !CURRENCIES.has(currency))) ||
      (!currencyMetric && (input.unit !== 'count' || currency !== null))) throw new TypeError('Invalid aggregate unit or currency');
  if (!STATES.has(input.state) || (input.state === 'complete' && input.value == null) ||
      (input.value != null && (!Number.isSafeInteger(input.value) || input.value < 0))) {
    throw new TypeError('Invalid aggregate state or value');
  }
  const coverage = input.coverage;
  const requiresCoverage = input.provider === 'google-search-console' && input.definition === 'web-property-final-days-v2';
  if (coverage !== undefined || requiresCoverage && input.state === 'complete') {
    const requested = (end - start) / DAY + 1;
    if (!coverage || typeof coverage !== 'object' || Array.isArray(coverage) ||
        Object.keys(coverage).some(key => !['observed_days', 'requested_days'].includes(key)) ||
        !Number.isInteger(coverage.observed_days) || coverage.requested_days !== requested || requested > 93 ||
        coverage.observed_days < 0 || coverage.observed_days > requested ||
        (input.state === 'complete' && coverage.observed_days !== requested)) {
      throw new TypeError('Invalid aggregate coverage');
    }
  }
  return {
    ...input, ...(coverage && { coverage: { observed_days: coverage.observed_days, requested_days: coverage.requested_days } }), timezone, currency, collected_at, value: input.value ?? null,
    filters: Object.fromEntries(Object.entries(filters).sort(([a], [b]) => a.localeCompare(b))),
  };
}

const identity = (row, windows) => JSON.stringify(IDENTITY
  .filter(key => windows || (key !== 'start' && key !== 'end')).map(key => row[key]));

export function buildMetricLedger(rows) {
  if (!Array.isArray(rows) || rows.length > 10_000) throw new TypeError('Aggregate row limit exceeded');
  const records = new Map();
  for (const raw of rows) {
    const row = normalizeMetricRow(raw);
    const key = identity(row, true);
    const record = records.get(key) ?? { dimensions: Object.fromEntries(IDENTITY.map(name => [name, row[name]])), proofs: new Map() };
    const proof = { source: row.source, collected_at: row.collected_at, state: row.state, value: row.value,
      ...(row.coverage && { coverage: row.coverage }) };
    record.proofs.set(JSON.stringify(proof), proof);
    records.set(key, record);
  }
  return [...records.values()].map(({ dimensions, proofs: entries }) => {
    const proofs = [...entries.values()];
    const confirmed = new Set(proofs.filter(proof => proof.state === 'complete').map(proof => proof.value));
    const history = [...new Set(proofs.map(proof => proof.state))];
    const value = confirmed.size === 1 ? [...confirmed][0] : null;
    return { dimensions, value, state: confirmed.size > 1 ? 'conflict' : value === 0 ? 'confirmed_zero' :
      value !== null ? 'complete' : history.length === 1 ? history[0] : 'unknown', proofs };
  });
}

/** A GA4 total does not establish the historical event set or counting method. */
export const metricIsReferenceOnly = metric => metric === 'analytics_key_events';

export function comparableMetricWindows(before, after) {
  try {
    const a = normalizeMetricRow(before);
    const b = normalizeMetricRow(after);
    if (metricIsReferenceOnly(a.metric)) return false;
    if (a.state !== 'complete' || b.state !== 'complete' || identity(a, false) !== identity(b, false)) return false;
    return date(b.start) - date(a.end) === DAY && date(b.end) - date(b.start) === date(a.end) - date(a.start);
  } catch { return false; }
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
