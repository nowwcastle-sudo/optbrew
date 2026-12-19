import test from 'node:test';
import assert from 'node:assert/strict';
import { importAggregateMetrics, readGooglePerformance } from '../src/performance/google-readonly.mjs';

const window = { start: '2026-11-01', end: '2026-11-07' };
const date = '2026-12-19T06:00:00Z';
const gsc = { provider: 'google-search-console', account: 'demo', asset: 'site',
  property: 'sc-domain:example.test', timezone: 'America/Los_Angeles', scope: 'https://www.googleapis.com/auth/webmasters.readonly' };
const ga = { provider: 'google-analytics', account: 'demo', asset: 'site',
  property: 'properties/1234', timezone: 'Asia/Seoul', scope: 'https://www.googleapis.com/auth/analytics.readonly' };

test('GSC reads only the bound property and does not convert absent rows into zero', async () => {
  const calls = [];
  const rows = await readGooglePerformance({ binding: gsc, ...window, collected_at: date }, async request => {
    calls.push(request);
    return { rows: [] };
  });
  assert.equal(calls.length, 1);
  assert.match(calls[0].endpoint, /^https:\/\/www\.googleapis\.com\/webmasters\/v3\/sites\/sc-domain%3Aexample.test\/searchAnalytics\/query$/);
  assert.equal(calls[0].body.dataState, 'final');
  assert.deepEqual(calls[0].body.dimensions, ['date']);
  assert.equal(rows[0].state, 'unknown');
  assert.equal(rows[0].value, null);
  await assert.rejects(readGooglePerformance({ binding: { ...gsc, scope: 'write' }, ...window, collected_at: date },
    async () => assert.fail('must not send')), /read-only/);
});

test('GA4 thresholds and sampled results cannot produce complete totals', async () => {
  const gaResponse = {
    metricHeaders: [{ name: 'sessions' }, { name: 'keyEvents' }],
    rows: [{ metricValues: [{ value: '8' }, { value: '2' }] }],
    rowCount: 1, metadata: { timeZone: 'Asia/Seoul' },
  };
  const input = { binding: ga, ...window, collected_at: date };
  const rows = await readGooglePerformance(input, async request => {
    assert.match(request.endpoint, /^https:\/\/analyticsdata.googleapis.com\/v1beta\/properties\/1234:runReport$/);
    return gaResponse;
  });
  assert.deepEqual(rows.map(item => item.value), [8, 2]);
  assert.equal(rows[0].state, 'complete');
  const sampled = await readGooglePerformance(input, async () => ({ ...gaResponse,
    metadata: { ...gaResponse.metadata, subjectToThresholding: true } }));
  assert.equal(sampled[0].state, 'partial');
});

test('aggregate import uses file provenance instead of a caller-supplied API claim', async () => {
  const rows = await readGooglePerformance({ binding: gsc, ...window, collected_at: date }, async () =>
    ({ rows: [{ clicks: 4, impressions: 9 }] }));
  const packet = JSON.stringify({ version: 1, rows: rows.map(({ source, ...row }) => row) });
  assert.equal(importAggregateMetrics(packet)[0].source, 'official_file');
  assert.throws(() => importAggregateMetrics(JSON.stringify({ version: 1, rows })), /source/);
});

test('native Search Console export imports only aggregate metrics and rejects a mismatched date window', async () => {
  const { readNativeSearchExport } = await import('../src/performance/google-readonly.mjs');
  const content = new TextEncoder().encode('Date,Clicks,Impressions\n2026-11-01,1,4\n2026-11-07,2,5\n');
  const input = { content, binding: gsc, ...window, collected_at: date };
  const imported = await readNativeSearchExport(input);
  assert.deepEqual(imported.map(row => row.value), [3, 9]);
  assert.equal(imported[0].state, 'partial');
  assert.equal(imported[0].source, 'official_file');
  const mismatch = await readNativeSearchExport({ ...input, end: '2026-11-06' });
  assert.equal(mismatch[0].state, 'unknown');
  assert.equal(mismatch[0].value, null);
});
