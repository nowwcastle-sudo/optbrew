import { CHECK_CATALOG } from './checks/index.mjs';
import { normalizeUrl } from './crawl.mjs';

export const COMPARISON_PROFILE_VERSION = 1;
const measuredStatuses = new Set(['pass', 'fail', 'partial']);
const priorities = new Set(['P0', 'P1', 'P2']);

export function buildComparisonEvidence({ checks, target, knownUrls, renderedPages, method, only }) {
  const urls = new Set(knownUrls);
  const byKey = new Map();
  for (const row of checks) {
    const raw = row.normalized_url ?? row.url;
    const parsed = typeof raw === 'string' ? URL.parse(raw) : null;
    if (!parsed || !Object.hasOwn(CHECK_CATALOG, row.check_id)) continue;
    const url = normalizeUrl(parsed);
    if (!urls.has(url)) continue;
    const key = url + '|' + row.check_id;
    const reported = row.status ?? row.verdict;
    const status = row.applicable === false ? 'not_applicable' : row.applicable !== true ? 'unknown' :
      measuredStatuses.has(reported) && (reported !== 'fail' || priorities.has(row.severity)) ? reported : 'unknown';
    const observation = { url, check_id: row.check_id, status, ...(status === 'fail' && { severity: row.severity }) };
    const prior = byKey.get(key);
    // Multiple evaluations of a key cannot fabricate an explicit pass when they disagree.
    if (prior && (prior.observation.status !== status || prior.observation.severity !== observation.severity)) {
      byKey.set(key, { observation: { url, check_id: row.check_id, status: 'unknown' }, technical: false });
    } else if (!prior) {
      byKey.set(key, { observation, technical: (row.plane ?? 'plane1') === 'plane1' && priorities.has(row.severity) });
    }
  }
  const measured = [], findings = [], observations = [];
  let technical = 0;
  for (const [key, row] of [...byKey].sort(([a],[b]) => a.localeCompare(b))) {
    const { observation } = row;
    observations.push(observation);
    if (measuredStatuses.has(observation.status)) {
      measured.push(key);
      technical += Number(row.technical);
    }
    if (observation.status === 'fail') findings.push(observation);
  }
  const list = value => [...new Set(Array.isArray(value) ? value : String(value ?? '').split(','))]
    .map(value => value.trim()).filter(Boolean).sort().join(',');
  return {
    comparison_profile: { version: COMPARISON_PROFILE_VERSION,
      method: method === 'static_file' ? 'static_file' : method === 'proxy' ? 'proxy' : 'direct', lens: list(only), engines: list(target.engines),
      rendered_pages: renderedPages, technical_measured: technical },
    comparison_measured: measured.sort(),
    comparison_findings: findings,
    // Unlike failure-only inventories, this independently records explicit pass and partial/unknown states.
    comparison_observations: observations,
  };
}
