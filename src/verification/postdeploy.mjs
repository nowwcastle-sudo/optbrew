const id = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,89}$/.test(value);
const sha = value => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value);
const time = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) return NaN;
  const numeric = Date.parse(value);
  return Number.isFinite(numeric) && new Date(numeric).toISOString().slice(0, 19) === value.slice(0, 19) ? numeric : NaN;
};
const status = value => value ? 'verified' : 'pending';

/** The caller supplies receipts from trusted, separately verified sources, not report declarations. */
export function reviewRollout({ target, revision, receipts = {} }) {
  const approved = id(target) && sha(revision);
  const matches = (value, environment) => approved && value?.target === target && value.revision === revision &&
    value.environment === environment && value.verified === true && Number.isFinite(time(value.observed_at));
  const local = matches(receipts.local, 'local');
  const preview = matches(receipts.preview, 'preview');
  const deployed = matches(receipts.deployed, 'production');
  const external = deployed && matches(receipts.external, 'production') &&
    receipts.external.source === 'independent_observer' &&
    time(receipts.external.observed_at) >= time(receipts.deployed.observed_at);
  return { local: status(local), preview: status(preview), production: status(deployed),
    external: status(external), complete: Boolean(local && preview && deployed && external) };
}

const unresolved = new Set(['runner_offline', 'incomplete', 'permission_lost', 'quota_limited', 'different_scope']);
function validSettings(settings) {
  return settings.opted_in === true && id(settings.target) && id(settings.runner_id) && id(settings.destination) &&
    ['production', 'preview'].includes(settings.environment) && Array.isArray(settings.checks) &&
    settings.checks.length > 0 && settings.checks.length <= 100 && settings.checks.every(id);
}
function binding(settings) {
  return JSON.stringify([settings.target, settings.environment, settings.runner_id, settings.destination,
    [...new Set(settings.checks)].sort()]);
}

/**
 * Approves no external action: returns only a transition. A persistent runner must
 * commit state and deliver a bound notification separately, with deduplication.
 */
export function advanceMonitor({ settings = {}, state, sample } = {}) {
  const quiet = (state, health) => ({ state, health, notification: null });
  if (!validSettings(settings)) return quiet(null, 'disabled');
  const key = binding(settings);
  const previous = state?.binding === key && state.checks && typeof state.checks === 'object' ? state : { binding: key, checks: {} };
  if (settings.paused === true) {
    // A pause interrupts confirmation, not the incident or the observation watermark.
    const pending = Object.entries(previous.checks).filter(([, row]) => row?.consecutive > 0);
    if (pending.length === 0) return quiet(previous, 'paused');
    const checks = { ...previous.checks };
    for (const [issue, row] of pending) checks[issue] = { ...row, consecutive: 0 };
    return quiet({ binding: key, checks }, 'paused');
  }
  if (!sample || sample.target !== settings.target || sample.environment !== settings.environment ||
      sample.runner_id !== settings.runner_id || !settings.checks.includes(sample.check_id) ||
      !id(sample.id) || !id(sample.scope) || !id(sample.finding_key) || !Number.isFinite(time(sample.observed_at))) return quiet(previous, 'unverified_input');
  const issueKey = sample.check_id + '|' + sample.finding_key;
  const check = Object.hasOwn(previous.checks, issueKey) ? previous.checks[issueKey] : null;
  if (!check && Object.keys(previous.checks).length >= 1000) return quiet(previous, 'state_limit');
  if (check && (sample.id === check.last_id || time(sample.observed_at) <= time(check.last_at))) return quiet(previous, 'duplicate');
  const same = check?.scope === sample.scope;
  const next = {
    scope: sample.scope, last_id: sample.id, last_at: sample.observed_at,
    consecutive: same && Number.isInteger(check.consecutive) ? check.consecutive : 0,
    // Accept the earlier single-scope state without dropping an already open incident.
    open_scopes: Array.isArray(check?.open_scopes) ? check.open_scopes :
      check?.opened === true && id(check.scope) ? [check.scope] : [],
  };
  const publish = (type, health) => ({
    state: { binding: key, checks: { ...previous.checks, [issueKey]: next } },
    health, notification: type ? { type, destination: settings.destination, check_id: sample.check_id, finding_key: sample.finding_key } : null,
  });
  if (sample.measurement !== 'comparable') {
    next.consecutive = 0;
    return publish(null, unresolved.has(sample.measurement) ? sample.measurement : 'incomplete');
  }
  if (sample.verdict === 'healthy') {
    const notify = next.open_scopes.includes(sample.scope);
    if (notify) next.open_scopes = next.open_scopes.filter(scope => scope !== sample.scope);
    next.consecutive = 0;
    return publish(notify ? 'recovery' : null, 'healthy');
  }
  if (sample.verdict === 'still_failing' && ['P0', 'P1', 'P2'].includes(sample.severity)) {
    next.consecutive = 0;
    return publish(null, 'still_failing');
  }
  if (sample.verdict !== 'regression' || !['P0', 'P1'].includes(sample.severity)) {
    next.consecutive = 0;
    return publish(null, 'not_important_or_unverified');
  }
  next.consecutive = Math.min(next.consecutive + 1, 2);
  if (next.consecutive < 2 || next.open_scopes.includes(sample.scope)) return publish(null, 'watching');
  // Never evict an open incident to make space for another alert.
  if (next.open_scopes.length >= 100) return publish(null, 'state_limit');
  next.open_scopes = [...next.open_scopes, sample.scope];
  return publish('regression', 'alert');
}

/**
 * The approved local runner supplies an atomic state+outbox adapter, with at most one
 * incident message authorized by the reducer. No notification network call occurs here.
 * Concurrent updates fail closed and are re-read before any later application.
 */
export async function persistMonitorTransition({ settings, sample }, storage) {
  if (typeof storage?.read !== 'function' || typeof storage.compareAndSwap !== 'function') return { state: 'storage_unavailable' };
  const stored = await storage.read();
  if (!stored || (stored.version !== null && !id(stored.version))) return { state: 'storage_unavailable' };
  const result = advanceMonitor({ settings, state: stored.state, sample });
  const notification = result.notification;
  const event = notification ? {
    ...notification,
    id: [settings.runner_id, notification.destination, settings.target, sample.id,
      notification.check_id, notification.finding_key, notification.type].join('|'),
  } : null;
  if (result.state === stored.state && !event) return { state: 'unchanged', health: result.health };
  const written = await storage.compareAndSwap({ expected_version: stored.version, state: result.state, event });
  return written === true ? { state: 'recorded', health: result.health } : { state: 'write_conflict' };
}
