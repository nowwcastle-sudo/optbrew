import test from 'node:test';
import assert from 'node:assert/strict';
import { importAggregateMetrics, readGooglePerformance } from '../src/performance/google-readonly.mjs';

const window = { start: '2026-11-01', end: '2026-11-07' };
const date = '2026-12-19T06:00:00Z';
const gsc = { provider: 'google-search-console', account: 'demo', asset: 'site',
  property: 'sc-domain:example.test', timezone: 'America/Los_Angeles', scope: 'https://www.googleapis.com/auth/webmasters.readonly' };
const ga = { provider: 'google-analytics', account: 'demo', asset: 'site',
  property: 'properties/1234', host: 'fixture.example', streamId: '4321', timezone: 'Asia/Seoul', scope: 'https://www.googleapis.com/auth/analytics.readonly' };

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
  assert.equal(importAggregateMetrics(packet)[0].source, 'operator_file');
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

test('GA4 key-event composition changes cannot appear as comparable conversion gains', async () => {
  const { buildMetricLedger, comparableMetricWindows } = await import('../src/performance/ledger.mjs');
  const { renderPerformanceHtml } = await import('../src/performance/report.mjs');
  const read = (start, end, events) => readGooglePerformance({ binding: ga, start, end, collected_at: date }, async () => ({
    metricHeaders: [{ name: 'sessions' }, { name: 'keyEvents' }], rowCount: 1,
    metadata: { timeZone: 'Asia/Seoul' }, rows: [{ metricValues: [{ value: '100' }, { value: events }] }],
  }));
  const [sessionsA, eventsA] = await read('2026-11-01', '2026-11-07', '2');
  const [sessionsB, eventsB] = await read('2026-11-08', '2026-11-14', '12');
  assert.deepEqual([eventsA.value, eventsB.value], [2, 12]);
  assert.equal(comparableMetricWindows(sessionsA, sessionsB), true);
  assert.equal(comparableMetricWindows(eventsA, eventsB), false);
  // An official export still does not prove a historically unchanged event definition.
  assert.equal(comparableMetricWindows({ ...eventsA, source: 'official_file' },
    { ...eventsB, source: 'official_file' }), false);
  const rows = buildMetricLedger([sessionsA, sessionsB, eventsA, eventsB]);
  const en = renderPerformanceHtml(rows);
  assert.match(en, /Key-event settings can change/);
  assert.equal(en.match(/Excluded from period comparison/g)?.length, 2);
  assert.match(en, /class="value">12</);
  assert.match(renderPerformanceHtml(rows, 'ko'), /주요 이벤트의 지정이나 집계 방식이 바뀔 수 있습니다/);
});

test('GA4 freshness uses the property date, not UTC midnight', async () => {
  const read = (tz, end, collected_at, reader) => readGooglePerformance({
    binding: { ...ga, timezone: tz }, start: end, end, collected_at,
  }, reader ?? (async () => ({
    rowCount: 1, metadata: { timeZone: tz },
    metricHeaders: [{ name: 'sessions' }, { name: 'keyEvents' }],
    rows: [{ metricValues: [{ value: '8' }, { value: '2' }] }],
  })));
  const la = 'America/Los_Angeles', seoul = 'Asia/Seoul';
  assert.equal((await read(la, '2026-12-16', '2026-12-20T00:15:00Z'))[0].state, 'delayed');
  assert.equal((await read(la, '2026-12-16', '2026-12-20T08:00:00Z'))[0].state, 'complete');
  assert.equal((await read(seoul, '2026-12-20', '2026-12-19T15:00:00Z'))[0].state, 'delayed');
  await assert.rejects(read(la, '2026-12-20', '2026-12-20T07:59:59Z',
    async () => assert.fail('future property dates must not be requested')), /date range/);
  assert.equal((await read(la, '2026-03-06', '2026-03-10T06:59:59Z'))[0].state, 'delayed');
  assert.equal((await read(la, '2026-03-06', '2026-03-10T07:00:00Z'))[0].state, 'complete');
});


test('GA4 missing or malformed website scope never calls its reporting adapter', async()=>{
 for(const invalid of [{host:undefined,streamId:undefined},{host:undefined},{streamId:undefined},{host:'bad/host'},{streamId:'0'},{streamId:'abc'},{host:'127.0.0.1'}]){
  await assert.rejects(readGooglePerformance({binding:{...ga,...invalid},...window,collected_at:date},
    async()=>assert.fail('unscoped report adapter must never be invoked')),/exact website host and web stream/);
 }
});
