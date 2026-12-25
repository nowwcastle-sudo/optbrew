import test from 'node:test';
import assert from 'node:assert/strict';
import { createBoundGoogleReader } from '../src/performance/google-http.mjs';
import {gaScopeFilter} from '../src/performance/google-property-selection.mjs';
import { readGooglePerformance } from '../src/performance/google-readonly.mjs';

const scope = 'https://www.googleapis.com/auth/analytics.readonly';
const binding = { provider: 'google-analytics', account: 'synthetic-owner', asset: 'synthetic-site',
  property: 'properties/808', host:'fixture.example', streamId:'8081', timezone: 'Asia/Seoul', scope };
const syntheticGrant = { scopes: [scope], property: binding.property, accessToken: 'synthetic-readable-oauth',
  expiresAt: '2099-04-28T15:00:00Z' };
test('approved read-only grant can reach only the bound reporting API with redirect refusal', async () => {
  const calls = [];
  const reader = createBoundGoogleReader({ binding, obtainGrant: async () => syntheticGrant, fetcher: async (url, request) => {
    calls.push({ url, request });
    return new Response(JSON.stringify({ rows: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  } });
  const output = await readGooglePerformance({ binding, start: '2026-12-01', end: '2026-12-10', collected_at: '2026-12-19T06:00:00Z' }, reader);
  assert.equal(output[0].value, null);
  assert.equal(calls[0].url, 'https://analyticsdata.googleapis.com/v1beta/properties/808:runReport');
  assert.equal(calls[0].request.headers.authorization, 'Bearer synthetic-readable-oauth');
  assert.equal(calls[0].request.redirect, 'error');
  await assert.rejects(reader({ endpoint: 'https://else.example/private', property: binding.property,
    scope, method: 'POST', body: {} }), /binding/i);
  assert.equal(calls.length, 1);
});

test('broader-scope grants and wrong-property grants never send credentials', async () => {
  for (const grant of [
    { ...syntheticGrant, scopes: [scope, 'https://www.googleapis.com/auth/analytics.edit'] },
    { ...syntheticGrant, property: 'properties/1' },
    { ...syntheticGrant, expiresAt: '2025-01-01T00:00:00Z' },
  ]) {
    const reader = createBoundGoogleReader({ binding, obtainGrant: async () => grant,
      fetcher: async () => assert.fail('HTTP send denied') });
    await assert.rejects(reader({ endpoint: 'https://analyticsdata.googleapis.com/v1beta/properties/808:runReport',
      property: binding.property, scope, method: 'POST', body: {
        dateRanges: [{ startDate: '2026-12-01', endDate: '2026-12-10' }],
        metrics: [{ name: 'sessions' }, { name: 'keyEvents' }], limit: '1', dimensionFilter:gaScopeFilter(binding),
      } }), /grant/i);
  }
});

test('report API failures disclose only safe HTTP classification, never response bodies', async () => {
  for (const status of [400,401,403,404,429,500]) {
    const reader = createBoundGoogleReader({binding,obtainGrant:async()=>syntheticGrant,
      fetcher:async()=>new Response(JSON.stringify({error:{message:'private property id and token'}}),{status,headers:{'content-type':'application/json'}})});
    await assert.rejects(readGooglePerformance({binding,start:'2026-12-01',end:'2026-12-07',collected_at:'2026-12-19T06:00:00Z'},reader),error=>error.message.includes('HTTP '+status)&&!error.message.includes('private property'));
  }
});

test('GA4 unscoped reader fails before any grant or HTTP sender and binding cannot be widened after creation',async()=>{
 for(const invalid of [{host:undefined,streamId:undefined},{host:undefined},{streamId:undefined},{host:'invalid/host'},{streamId:'0'}]){
   assert.throws(()=>createBoundGoogleReader({binding:{...binding,...invalid},
     obtainGrant:async()=>assert.fail('must not authorize'),fetcher:async()=>assert.fail('must not send')}),/exact website host and web stream/);
 }
 const mutable={...binding};
 const reader=createBoundGoogleReader({binding:mutable,obtainGrant:async()=>assert.fail('must not authorize widened request'),
   fetcher:async()=>assert.fail('must not send widened request')});
 mutable.host='other.example';mutable.streamId='999';
 const request={endpoint:'https://analyticsdata.googleapis.com/v1beta/properties/808:runReport',property:binding.property,method:'POST',scope,
 body:{dateRanges:[{startDate:'2026-12-01',endDate:'2026-12-03'}],metrics:[{name:'sessions'},{name:'keyEvents'}],limit:'1'}};
 await assert.rejects(reader(request),/binding/i);
 await assert.rejects(reader({...request,body:{...request.body,dimensionFilter:gaScopeFilter(mutable)}}),/binding/i);
});

test('bound reporting preserves only the localized safe consent-expiry recovery message',async()=>{
 const {GoogleConsentTimeoutError}=await import('../src/performance/google-desktop-oauth.mjs');
 const reader=createBoundGoogleReader({binding,obtainGrant:async()=>{throw new GoogleConsentTimeoutError('ko');},
   fetcher:async()=>assert.fail('timed out consent must not send credentials')});
 await assert.rejects(readGooglePerformance({binding,start:'2026-12-01',end:'2026-12-07',collected_at:'2026-12-19T06:00:00Z'},reader),/만료.*기존 링크.*다시 실행/);
 const unsafe=createBoundGoogleReader({binding,obtainGrant:async()=>{throw new Error('private-token');},fetcher:async()=>assert.fail('failed grant must not send credentials')});
 await assert.rejects(readGooglePerformance({binding,start:'2026-12-01',end:'2026-12-07',collected_at:'2026-12-19T06:00:00Z'},unsafe),
   error=>error.message==='Read-only Google grant unavailable');
});

test('page breakdown: only the exact top-pages request passes, and an unverifiable answer is unknown, not zero', async () => {
  const { analyticsTopPagesBody, readAnalyticsTopPages } = await import('../src/performance/google-readonly.mjs');
  const calls = [];
  let answer = { dimensionHeaders: [{ name: 'pagePath' }], metricHeaders: [{ name: 'screenPageViews' }],
    rows: [{ dimensionValues: [{ value: '/menu' }], metricValues: [{ value: '9' }] }], metadata: { timeZone: 'Asia/Seoul' } };
  const reader = createBoundGoogleReader({ binding, obtainGrant: async () => syntheticGrant, fetcher: async (url, request) => {
    calls.push(JSON.parse(request.body));
    return new Response(JSON.stringify(answer), { status: 200, headers: { 'Content-Type': 'application/json' } });
  } });
  const window = { binding, start: '2026-12-01', end: '2026-12-10', collected_at: '2026-12-19T06:00:00Z' };
  const pages = await readAnalyticsTopPages(window, reader);
  assert.deepEqual([pages.state, pages.pages], ['complete', [{ path: '/menu', views: 9 }]]);
  // Wider reads are refused before any credential is used: query strings, more rows, another host filter.
  const exact = analyticsTopPagesBody(binding, '2026-12-01', '2026-12-10');
  const request = body => reader({ endpoint: 'https://analyticsdata.googleapis.com/v1beta/properties/808:runReport',
    property: binding.property, scope, method: 'POST', body });
  for (const body of [{ ...exact, dimensions: [{ name: 'pagePathPlusQueryString' }] }, { ...exact, limit: '10000' },
    { ...exact, dimensionFilter: gaScopeFilter({ host: 'other.example', streamId: '8081' }) }]) {
    await assert.rejects(request(body), /binding/i);
  }
  assert.equal(calls.length, 1);
  answer = { ...answer, rows: [{ dimensionValues: [{ value: 'https://evil.example/x' }], metricValues: [{ value: '9' }] }] };
  const bad = await readAnalyticsTopPages(window, reader);
  assert.deepEqual([bad.state, bad.pages], ['unknown', []]);
});
