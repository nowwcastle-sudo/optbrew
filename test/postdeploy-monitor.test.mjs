import assert from 'node:assert/strict';
import test from 'node:test';
import { advanceMonitor, reviewRollout } from '../src/verification/postdeploy.mjs';

const revision = 'a'.repeat(40);
const target = 'site-public';
const checked_at = '2026-12-19T06:00:00Z';
const released_at = '2026-12-19T05:00:00Z';
const local = { target, revision, environment: 'local', verified: true, observed_at: '2026-12-19T03:00:00Z' };
const preview = { target, revision, environment: 'preview', verified: true, observed_at: '2026-12-19T04:00:00Z' };
const deployed = { target, revision, environment: 'production', verified: true, observed_at: released_at };
const external = { source: 'independent_observer', target, revision, environment: 'production', verified: true, observed_at: checked_at };
const review = receipts => reviewRollout({ target, revision, receipts });
test('local and preview do not prove production activation and early external receipts do not pass', () => {
  assert.equal(review({ local, preview }).production, 'pending');
  assert.equal(review({ local, preview, deployed: { ...deployed, revision: 'b'.repeat(40) }, external }).production, 'pending');
  const stale = review({ local, preview, deployed, external: { ...external, observed_at: preview.observed_at } });
  assert.equal(stale.external, 'pending');
  assert.equal(stale.complete, false);
  assert.deepEqual(review({ local, preview, deployed, external }), {
    local: 'verified', preview: 'verified', production: 'verified', external: 'verified', complete: true,
  });
});

const settings = {
  opted_in: true, paused: false, target, environment: 'production', runner_id: 'runner-one',
  destination: 'approved-inbox', checks: ['http-status-ok'],
};
const stamp = hour => '2026-12-19T' + String(hour).padStart(2, '0') + ':00:00Z';
const run = (sequence, verdict = 'regression', extra = {}) => ({
  id: 'run-' + sequence, observed_at: stamp(sequence + 6), target, scope: 'scope1', finding_key: 'issue-1', check_id: 'http-status-ok',
  runner_id: 'runner-one', environment: 'production', severity: 'P1', measurement: 'comparable', verdict, ...extra,
});
const check = (state, sample, options = settings) => advanceMonitor({ settings: options, state, sample });

test('one opted-in destination gets one alert after two comparable runs and one recovery', () => {
  const a = check(null, run(1));
  assert.equal(a.notification, null);
  const b = check(a.state, run(2));
  assert.deepEqual(b.notification, { type: 'regression', destination: settings.destination, check_id: 'http-status-ok', finding_key: 'issue-1' });
  const c = check(b.state, run(3));
  assert.equal(c.notification, null);
  const d = check(c.state, run(4, 'healthy'));
  assert.equal(d.notification.type, 'recovery');
  assert.equal(check(d.state, run(5, 'healthy')).notification, null);
  assert.equal(check(d.state, run(5)).notification, null);
});

test('disabled, paused, offline, duplicate, scope mismatch and incomplete data do not notify', () => {
  const a = check(null, run(1));
  assert.equal(check(a.state, run(1)).notification, null);
  assert.equal(check(a.state, run(2, 'regression', { scope: 'changed' })).notification, null);
  assert.equal(check(a.state, run(2, 'regression', { measurement: 'incomplete' })).notification, null);
  assert.equal(check(a.state, run(2, 'regression', { runner_id: 'other-runner' })).notification, null);
  assert.equal(check(a.state, run(2), { ...settings, opted_in: false }).notification, null);
  const paused = check(a.state, run(2), { ...settings, paused: true });
  assert.equal(paused.notification, null);
  assert.equal(check(paused.state, run(3)).notification, null);
  const offline = check(a.state, run(2, 'regression', { measurement: 'runner_offline' }));
  assert.equal(offline.health, 'runner_offline');
  assert.equal(check(offline.state, run(3)).notification, null);
});

test('a change of approved destination invalidates a previous alert candidate', () => {
  const a = check(null, run(1));
  const b = check(a.state, run(2), { ...settings, destination: 'second-inbox' });
  assert.equal(b.notification, null);
});

test('different findings under the same check do not count as a reproduction', () => {
  const a = check(null, run(1));
  const b = check(a.state, run(2, 'regression', { finding_key: 'issue-2' }));
  assert.equal(b.notification, null);
  const c = check(b.state, run(3, 'regression', { finding_key: 'issue-2' }));
  assert.equal(c.notification.type, 'regression');
});

test('runner commits state and its one authorized event together, without sending it directly', async () => {
  const { persistMonitorTransition } = await import('../src/verification/postdeploy.mjs');
  const writes = [];
  const state = check(null, run(1)).state;
  const result = await persistMonitorTransition({ settings, sample: run(2) }, {
    read: async () => ({ version: 'v1', state }),
    compareAndSwap: async request => { writes.push(request); return true; },
  });
  assert.equal(result.state, 'recorded');
  assert.equal(writes[0].expected_version, 'v1');
  assert.equal(writes[0].event.destination, 'approved-inbox');
  assert.equal(writes[0].event.id, 'runner-one|approved-inbox|site-public|run-2|http-status-ok|issue-1|regression');
  const conflict = await persistMonitorTransition({ settings, sample: run(2) }, {
    read: async () => ({ version: 'v1', state }),
    compareAndSwap: async () => false,
  });
  assert.deepEqual(conflict, { state: 'write_conflict' });
});

test('scope change and pause preserve reported incidents until comparable recovery', () => {
  let state = null;
  const events = [];
  const observe = (sample, options) => {
    const result = check(state, sample, options);
    state = result.state;
    events.push(result.notification?.type ?? null);
  };
  observe(run(1));
  observe(run(2));
  observe(run(3, 'healthy', { scope: 'scope2', measurement: 'different_scope' }));
  observe(run(4));
  observe(run(5));
  observe(undefined, { ...settings, paused: true });
  observe(run(6));
  observe(run(7));
  observe(run(8, 'healthy', { scope: 'scope2' }));
  observe(run(9, 'healthy'));
  observe(run(10));
  observe(run(11));
  assert.deepEqual(events, [null, 'regression', null, null, null, null, null, null, null, 'recovery', null, 'regression']);
});

test('pause breaks an unreported streak but preserves restart watermarks', () => {
  const a = check(null, run(2));
  const paused = check(a.state, undefined, { ...settings, paused: true });
  const restored = JSON.parse(JSON.stringify(paused.state));
  assert.equal(check(restored, run(2)).health, 'duplicate');
  assert.equal(check(restored, run(1)).health, 'duplicate');
  const b = check(restored, run(3));
  assert.equal(b.notification, null);
  assert.equal(check(b.state, run(4)).notification.type, 'regression');
});

test('a committed alert cannot be re-queued after a storage round trip, scope change, or pause', async () => {
  const { persistMonitorTransition } = await import('../src/verification/postdeploy.mjs');
  let row = { version: null, state: null };
  let version = 0;
  const outbox = [];
  const storage = {
    read: async () => JSON.parse(JSON.stringify(row)),
    compareAndSwap: async update => {
      if (update.expected_version !== row.version) return false;
      row = { version: 'v' + ++version, state: update.state };
      if (update.event) outbox.push(update.event);
      return true;
    },
  };
  const handle = (sample, options = settings) => persistMonitorTransition({ settings: options, sample }, storage);
  await handle(run(1));
  await handle(run(2));
  assert.equal((await handle(run(2))).health, 'duplicate');
  await handle(run(3, 'regression', { scope: 'scope2', measurement: 'incomplete' }));
  await handle(undefined, { ...settings, paused: true });
  assert.equal((await handle(run(1))).health, 'duplicate');
  await handle(run(4));
  await handle(run(5));
  await handle(run(6, 'healthy'));
  assert.deepEqual(outbox.map(event => event.type), ['regression', 'recovery']);
});
