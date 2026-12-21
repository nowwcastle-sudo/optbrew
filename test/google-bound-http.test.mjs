import test from 'node:test';
import assert from 'node:assert/strict';
import { createBoundGoogleReader } from '../src/performance/google-http.mjs';
import { readGooglePerformance } from '../src/performance/google-readonly.mjs';

const scope = 'https://www.googleapis.com/auth/analytics.readonly';
const binding = { provider: 'google-analytics', account: 'synthetic-owner', asset: 'synthetic-site',
  property: 'properties/808', timezone: 'Asia/Seoul', scope };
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
        metrics: [{ name: 'sessions' }, { name: 'keyEvents' }], limit: '1',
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