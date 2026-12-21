import assert from 'node:assert/strict';
import test from 'node:test';
import { readGooglePerformance } from '../src/performance/google-readonly.mjs';
import { buildMetricLedger, comparableMetricWindows } from '../src/performance/ledger.mjs';
import { renderPerformanceHtml } from '../src/performance/report.mjs';

const binding = { provider:'google-search-console', property:'sc-domain:example.test', account:'not-for-report', asset:'private-asset',
  timezone:'America/Los_Angeles', scope:'https://www.googleapis.com/auth/webmasters.readonly' };
const base = { binding, start:'2026-12-12', end:'2026-12-18', collected_at:'2026-12-19T08:14:32Z' };
const response = (...days) => ({ responseAggregationType:'byProperty',
  rows:days.map((day,i)=>({ keys:[day], clicks:1, impressions:5+i })) });
const read = (days, options = {}) => readGooglePerformance({ ...base, ...options }, async req => {
  assert.deepEqual(req.body.dimensions, ['date']);
  assert.equal(req.body.dataState, 'final');
  assert.equal(req.body.aggregationType,'byProperty');
  return response(...days);
});
const lastWeek = Array.from({length:7},(_,i)=>'2026-12-' + String(5+i).padStart(2,'0'));
test('a recently ended partial GSC range cannot compare with the previous complete window', async()=>{
  const [before] = await read(lastWeek, { start:'2026-12-05', end:'2026-12-11' });
  const [after] = await read(['2026-12-12','2026-12-14']);
  assert.equal(before.state,'complete');
  assert.equal(before.value,7);
  assert.equal(after.state,'delayed');
  assert.equal(after.value,null);
  assert.deepEqual(after.coverage,{ observed_days:2, requested_days:7 });
  assert.equal(comparableMetricWindows(before,after),false);
});
test('mature ranges with a missing or duplicate day do not establish complete totals or confirmed zeros', async()=>{
  const [missing] = await read(lastWeek.slice(0,6), {start:'2026-12-05',end:'2026-12-11'});
  const [duplicate] = await read([...lastWeek.slice(0,6),lastWeek[0]], {start:'2026-12-05',end:'2026-12-11'});
  assert.equal(missing.state,'unknown');
  assert.equal(duplicate.state,'unknown');
  assert.equal(missing.value,null);
  assert.equal(duplicate.value,null);
});
test('shareable performance HTML identifies the evidence and time without identifiers', async()=>{
  const [api] = await read(lastWeek,{start:'2026-12-05',end:'2026-12-11'});
  const file = {...api, source:'official_file', collected_at:'2026-12-18T12:00:00Z'};
  const one = renderPerformanceHtml(buildMetricLedger([api]),'ko');
  const other = renderPerformanceHtml(buildMetricLedger([file]),'ko');
  assert.notEqual(one,other);
  const both = renderPerformanceHtml(buildMetricLedger([api,file]),'ko');
  assert.match(both,/API 조회/);
  assert.match(both,/제공된 공식 형식 파일/);
  assert.match(both,/2026-12-19 08:14 UTC/);
  assert.match(both,/7\/7일/);
  assert.doesNotMatch(both,/not-for-report|private-asset|example\.test|<script/);
});

test('Pacific calendar day is used at the UTC date boundary and incomplete coverage is shown', async()=>{
  const [pending] = await read(['2026-12-15'], {start:'2026-12-15', end:'2026-12-18', collected_at:'2026-12-19T06:30:00Z'});
  assert.equal(pending.state,'delayed');
  const html = renderPerformanceHtml(buildMetricLedger([pending]),'ko');
  assert.match(html,/집계 지연 · 기간 비교 제외/);
  assert.match(html,/1\/4일/);
  await assert.rejects(read([], { start:'2026-12-19',end:'2026-12-19',collected_at:'2026-12-19T06:30:00Z' }), /date range/);
});

test('a conflicting pair keeps each source value on a separate proof row', async()=>{
  const [api] = await read(lastWeek,{start:'2026-12-05',end:'2026-12-11'});
  const html = renderPerformanceHtml(buildMetricLedger([api,{...api,source:'official_file',value:9}]),'ko');
  assert.match(html,/출처 간 불일치 · 기간 비교 제외/);
  assert.match(html,/API 조회<\/strong> · 확인 · 7/);
  assert.match(html,/제공된 공식 형식 파일<\/strong> · 확인 · 9/);
});
