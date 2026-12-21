import { CHECK_CATALOG } from './checks/index.mjs';
import { normalizeUrl } from './crawl.mjs';

export const COMPARISON_PROFILE_VERSION = 1;
const measuredStatuses = new Set(['pass', 'fail', 'partial']);
const priorities = new Set(['P0', 'P1', 'P2']);

export function buildComparisonEvidence({ checks, target, knownUrls, renderedPages, method, only }) {
  const urls = new Set(knownUrls);
  const measured = new Set();
  const technical = new Set();
  const findings = [];
  for (const row of checks) {
    const status = row.status ?? row.verdict;
    const raw = row.normalized_url ?? row.url;
    const parsed = typeof raw === 'string' ? URL.parse(raw) : null;
    if (!parsed || row.applicable !== true || !measuredStatuses.has(status) ||
      !Object.hasOwn(CHECK_CATALOG, row.check_id)) continue;
    const url = normalizeUrl(parsed);
    if (!urls.has(url)) continue;
    const key = url + '|' + row.check_id;
    measured.add(key);
    if ((row.plane ?? 'plane1') === 'plane1' && priorities.has(row.severity)) technical.add(key);
    if (status === 'fail' && priorities.has(row.severity)) {
      findings.push({ url, check_id: row.check_id, severity: row.severity, status });
    }
  }
  const list = value => [...new Set(Array.isArray(value) ? value : String(value ?? '').split(','))]
    .map(value => value.trim()).filter(Boolean).sort().join(',');
  return {
    comparison_profile: { version: COMPARISON_PROFILE_VERSION,
      method: method === 'static_file' ? 'static_file' : method === 'proxy' ? 'proxy' : 'direct', lens: list(only), engines: list(target.engines),
      rendered_pages: renderedPages, technical_measured: technical.size },
    comparison_measured: [...measured].sort(),
    comparison_findings: findings,
  };
}
