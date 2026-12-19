const required = {
  service: ['entry', 'action_keyboard', 'intent_preserved', 'fixture_confirmation'],
  shop: ['entry', 'product_opened', 'cart_present', 'checkout_accessible', 'fixture_confirmation'],
};
const identity = 'conversion-journey-verified';
const allowedStatuses = new Set(['confirmed', 'blocked', 'not_observed']);

function localFixture(environment) {
  const raw = environment?.origin;
  if (environment?.kind !== 'synthetic' || typeof raw !== 'string') return null;
  const url = URL.parse(raw);
  return url?.origin === raw && url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.port ? url.origin : null;
}

function assessTrace(type, rows, origin) {
  const steps = required[type];
  if (!Array.isArray(rows) || !rows.length) return { type, status: 'unknown', missing: steps.slice() };
  if (rows.some(row => row?.origin !== origin || row?.unexpected_request === true)) return { type, status: 'stopped' };
  if (rows.length > steps.length || rows.some((row, index) => row.step !== steps[index] ||
      !allowedStatuses.has(row.status))) return { type, status: 'unknown', reason: 'trace_invalid' };
  const blockers = rows.filter(row => row.status === 'blocked').map(row => row.step);
  if (blockers.length) return { type, status: 'confirmed_issue', blockers };
  const missing = steps.filter((_, index) => rows[index]?.status !== 'confirmed');
  return missing.length ? { type, status: 'unknown', missing } : { type, status: 'verified' };
}

/**
 * Interprets traces from a controlled browser fixture. It never drives a browser or
 * accepts production data as stateful verification. The trusted harness must independently
 * enforce origin/method restrictions before generating the trace.
 */
export function verifyJourneys({ environment, profile, traces = {} } = {}) {
  const origin = localFixture(environment);
  const types = profile === 'hybrid' ? ['service', 'shop'] : Object.hasOwn(required, profile) ? [profile] : [];
  if (!origin || !types.length) return { check_id: identity, evaluation_version: 1, status: 'not_run', journeys: [] };
  const journeys = types.map(type => assessTrace(type, traces?.[type], origin));
  const status = journeys.some(row => row.status === 'stopped') ? 'stopped' :
    journeys.some(row => row.status === 'confirmed_issue') ? 'confirmed_issue' :
      journeys.every(row => row.status === 'verified') ? 'verified' : 'unknown';
  return { check_id: identity, evaluation_version: 1, environment: 'synthetic', status, journeys };
}
