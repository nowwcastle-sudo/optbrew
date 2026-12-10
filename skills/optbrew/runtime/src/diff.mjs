import { VERSION } from './config.mjs';
import { normalizeUrl } from './crawl.mjs';
import { pageUrl } from './checks/crawl-index.mjs';

function normalized(value) {
  try { return normalizeUrl(value); } catch { return null; }
}

const score = report => report.planes?.plane1_technical?.score ?? report.plane1_score ?? null;
const target = report => report.target?.url ?? report.target_url ?? null;
const clusterKey = row => String(row.template_id ?? row.cluster_id ?? '') + '|' + row.check_id;

function snapshot(report) {
  const urls = new Set((report.normalized_urls ?? report.pages?.map(page => page.normalized_url ?? pageUrl(page)) ?? [])
    .map(normalized).filter(Boolean));
  const findings = new Map();
  const clusters = new Map();
  function add(row, url) {
    const location = normalized(url);
    if (!location || !row.check_id) return;
    urls.add(location);
    const key = location + '|' + row.check_id;
    const prior = findings.get(key);
    if (!prior || (row.severity === 'P0' && prior.severity !== 'P0')) findings.set(key, { url: location, severity: row.severity });
    const group = clusterKey(row);
    if (!clusters.has(group)) clusters.set(group, new Set());
    clusters.get(group).add(location);
  }
  for (const cluster of report.clusters ?? []) for (const url of cluster.affected_urls ?? []) add(cluster, url);
  for (const row of report.checks ?? []) {
    if (row.applicable !== false && (row.status ?? row.verdict) === 'fail' && row.severity !== 'info') {
      const url = row.normalized_url ?? row.url;
      const key = normalized(url) + '|' + row.check_id;
      if (!findings.has(key)) add(row, url);
      else if (row.severity === 'P0') findings.get(key).severity = 'P0';
    }
  }
  return { urls, findings, clusters };
}

function counts(findings) {
  return [...findings.values()].reduce((sum, row) => {
    sum.p0 += Number(row.severity === 'P0');
    sum.p1 += Number(row.severity === 'P1');
    return sum;
  }, { p0: 0, p1: 0 });
}

export function createBaseline(report) {
  const { urls, findings, clusters } = snapshot(report);
  const { p0, p1 } = counts(findings);
  return { schema_version: VERSION, target_url: target(report), created_at: new Date().toISOString(),
    plane1_score: score(report), p0_count: p0, p1_count: p1,
    cluster_keys: [...clusters.keys()].sort(), finding_keys: [...findings.keys()].sort(),
    // Successful URLs have no finding key, but are required by the intersection ratchet.
    normalized_urls: [...urls].sort(),
    cluster_urls: Object.fromEntries([...clusters].sort(([a], [b]) => a.localeCompare(b))
      .map(([key, locations]) => [key, [...locations].sort()])),
  };
}

export function compareReports(beforeReport, afterReport) {
  const before = snapshot(beforeReport);
  const after = snapshot(afterReport);
  const baseline = Array.isArray(beforeReport.finding_keys);
  const beforeKeys = new Set(baseline ? beforeReport.finding_keys : before.findings.keys());
  // Older baseline files did not retain the set of successful URLs.
  const common = new Set([...after.urls].filter(url => baseline && !beforeReport.normalized_urls || before.urls.has(url)));
  const comparable = groups => [...groups].filter(([, urls]) => [...urls].some(url => common.has(url))).map(([key]) => key);
  const baselineClusters = beforeReport.cluster_urls ? new Map(Object.entries(beforeReport.cluster_urls)) : null;
  const beforeClusters = new Set(baseline ? baselineClusters ? comparable(baselineClusters) :
    beforeReport.cluster_keys ?? [] : comparable(before.clusters));
  const afterClusters = new Set(comparable(after.clusters));
  const newFindings = new Map([...after.findings].filter(([key, row]) => common.has(row.url) && !beforeKeys.has(key)));
  const { p0, p1 } = counts(newFindings);
  const previous = score(beforeReport);
  const current = score(afterReport);
  return {
    common_urls: [...common].sort(), plane1_delta: previous == null || current == null ? null :
      Math.round((current - previous) * 10) / 10,
    resolved_clusters: [...beforeClusters].filter(key => !afterClusters.has(key)).sort(),
    new_clusters: [...afterClusters].filter(key => !beforeClusters.has(key)).sort(),
    persisting_clusters: [...afterClusters].filter(key => beforeClusters.has(key)).sort(),
    new_p0_count: p0, new_p1_count: p1,
    regression: p0 > 0 || p1 > 0 || (previous != null && current != null && current < previous - 0.5),
  };
}

export function evaluateCiGate({ report, baseline, failOn = baseline ? 'regression' : 'p0' }) {
  const diff = baseline ? compareReports(baseline, report) : null;
  const observed = counts(snapshot(report).findings);
  const p0 = report.p0_fail_count ?? observed.p0;
  const p1 = report.p1_fail_count ?? observed.p1;
  const rawThreshold = /^score:(\d{1,3}(?:\.\d+)?)$/.exec(failOn);
  let reason = null;
  if (failOn === 'p0' || failOn === 'blockers') reason = p0 ? 'p0_failure' : null;
  else if (failOn === 'p1') reason = p0 || p1 ? 'p1_or_higher_failure' : null;
  else if (failOn === 'regression') reason = diff ? diff.regression ? 'regression' : null : p0 ? 'p0_failure' : null;
  else if (rawThreshold && Number(rawThreshold[1]) <= 100) {
    const current = score(report);
    if (current == null || current < Number(rawThreshold[1])) reason = 'score_below_threshold';
  } else return { ok: false, passed: false, exit_code: 2, reason: 'invalid_fail_on', diff };
  return { ok: reason === null, passed: reason === null, exit_code: reason ? 1 : 0, reason, diff };
}
