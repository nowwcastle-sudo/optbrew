import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyJourneys } from '../src/conversion/journey.mjs';

const environment = { kind: 'synthetic', origin: 'http://127.0.0.1:3030' };
const serviceSteps = ['entry', 'action_keyboard', 'intent_preserved', 'fixture_confirmation'];
const shopSteps = ['entry', 'product_opened', 'cart_present', 'checkout_accessible', 'fixture_confirmation'];
const trace = names => names.map(step => ({ step, status: 'confirmed', origin: environment.origin }));
const run = overrides => verifyJourneys({ environment, profile: 'service',
  traces: { service: trace(serviceSteps) }, ...overrides });
test('service and shop require complete, distinct journeys and never conflate them', () => {
  assert.equal(run().status, 'verified');
  assert.equal(run({ profile: 'shop', traces: { shop: trace(shopSteps) } }).status, 'verified');
  assert.equal(run({ profile: 'shop' }).status, 'unknown');
  assert.equal(run({ profile: 'hybrid' }).status, 'unknown');
  assert.equal(run({ profile: 'hybrid', traces: { service: trace(serviceSteps), shop: trace(shopSteps) } }).status, 'verified');
});
test('a wrong prefilled service and keyboard or checkout blockers are reported when observed', () => {
  const service = trace(serviceSteps);
  service[2].status = 'blocked';
  const result = run({ traces: { service } });
  assert.equal(result.status, 'confirmed_issue');
  assert.deepEqual(result.journeys[0].blockers, ['intent_preserved']);
});
test('unsupported surfaces, omitted stages and out-of-order traces cannot pass', () => {
  const reordered = trace([serviceSteps[1], serviceSteps[0], ...serviceSteps.slice(2)]);
  assert.equal(run({ traces: { service: reordered } }).status, 'unknown');
  assert.equal(run({ environment: { ...environment, kind: 'production' } }).status, 'not_run');
  assert.equal(run({ environment: { ...environment, origin: 'https://example.test' } }).status, 'not_run');
  const escaped = trace(serviceSteps);
  escaped[2].origin = 'http://127.0.0.1:3031';
  assert.equal(run({ traces: { service: escaped } }).status, 'stopped');
});
