import assert from 'node:assert/strict';
import test from 'node:test';
import { buildMetricLedger, comparableMetricWindows, importAggregateMetrics } from '../src/performance/ledger.mjs';

const base = {
  provider: 'google-search-console', account: 'owner-1', asset: 'demo-site',
  metric: 'search_clicks', definition: 'v1', grain: 'window', filters: { surface: 'web', device: 'all' },
  start: '2026-12-01', end: '2026-12-07', timezone: 'America/Los_Angeles', unit: 'count',
  currency: null, attribution: 'platform', source: 'api', collected_at: '2026-12-11T12:00:00Z',
  state: 'complete', value: 5,
};
const row = extra => ({ ...base, ...extra });

test('same metric from API and file keeps both proofs but only one value', () => {
  const data = buildMetricLedger([base, row({ source: 'official_file', collected_at: '2026-12-13T12:00:00Z',
    filters: { device: 'all', surface: 'web' } })]);
  assert.equal(data.length, 1);
  assert.equal(data[0].value, 5);
  assert.equal(data[0].proofs.length, 2);
  assert.deepEqual(data[0].proofs.map(proof => proof.source).sort(), ['api', 'official_file']);
});

test('conflicts are not averaged or summed, and timezones, units and metrics stay distinct', () => {
  const data = buildMetricLedger([base, row({ source: 'official_file', value: 7 }),
    row({ timezone: 'Asia/Seoul' }), row({ metric: 'search_impressions' })]);
  assert.equal(data.length, 3);
  const conflict = data.find(item => item.state === 'conflict');
  assert.equal(conflict.value, null);
  assert.deepEqual(conflict.proofs.map(proof => proof.value).sort(), [5, 7]);
});

test('zero only counts when confirmed complete; late and unknown histories do not manufacture zeros', () => {
  assert.equal(buildMetricLedger([row({ state: 'delayed', value: 0 })])[0].value, null);
  assert.equal(buildMetricLedger([row({ state: 'unknown', value: null })])[0].state, 'unknown');
  const [result] = buildMetricLedger([row({ state: 'delayed', value: 1 }), row({ value: 0 })]);
  assert.equal(result.state, 'confirmed_zero');
  assert.equal(result.value, 0);
  assert.equal(result.proofs.length, 2);
});

test('comparisons require a matched definition and nonoverlapping equal-duration windows', () => {
  const next = row({ start: '2026-12-08', end: '2026-12-14', value: 8 });
  assert.equal(comparableMetricWindows(base, next), true);
  assert.equal(comparableMetricWindows(base, row({ ...next, timezone: 'Asia/Seoul' })), false);
  assert.equal(comparableMetricWindows(base, row({ ...next, unit: 'minor_currency', currency: 'KRW' })), false);
  assert.equal(comparableMetricWindows(base, row({ ...next, state: 'partial' })), false);
  assert.equal(comparableMetricWindows(base, row({ ...next, start: '2026-12-06' })), false);
});

test('raw customer fields and invalid dates are refused; ads clicks cannot be relabeled as visits', () => {
  assert.throws(() => buildMetricLedger([row({ raw_input: 'private mock text' })]), /Unexpected/);
  assert.throws(() => buildMetricLedger([row({ start: '2026-02-30' })]), /date/);
  assert.throws(() => buildMetricLedger([row({ metric: 'first_visits_confirmed' })]), /provider/);
});

test('importAggregateMetrics assigns operator_file provenance and validates schema', () => {
  const { source: _ignored, ...withoutSource } = base;
  const rows = importAggregateMetrics(JSON.stringify({ version: 1, rows: [withoutSource] }));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].source, 'operator_file');
  assert.throws(() => importAggregateMetrics(JSON.stringify({ version: 1, rows: [base] })), /assigned at import/);
  assert.throws(() => importAggregateMetrics(JSON.stringify({ version: 2, rows: [] })), /schema/);
});
