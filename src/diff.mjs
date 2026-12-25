import { VERSION } from './config.mjs';
import { normalizeUrl } from './crawl.mjs';
import { pageUrl } from './checks/crawl-index.mjs';

function normalized(value) {
  try { return normalizeUrl(value); } catch { return null; }
}

const score = report => report.planes?.plane1_technical?.score ?? report.plane1_score ?? null;
const target = report => report.target?.url ?? report.target_url ?? null;
const environment = report => report.target?.class ?? report.target_class ?? null;
// Google field data is a 28-day average that Google may or may not return on a given day; its pass/fail
// can change between two runs with nothing fixed, so it never counts as fixed, new or worse.
const VARIED_CHECKS = new Set(['field-cwv-vitals']);
const isVaried = key => VARIED_CHECKS.has(key.slice(key.lastIndexOf('|') + 1));
const clusterKey = row => String(row.template_id ?? row.cluster_id ?? '') + '|' + row.check_id;
const rank = severity => severity === 'P0' ? 3 : severity === 'P1' ? 2 : severity === 'P2' ? 1 : 0;
const hasInventory = report => Array.isArray(report.normalized_urls) || Array.isArray(report.pages);
const knownProfile = report => report.comparison_profile ?? null;

function snapshot(report) {
  const urls = new Set((report.normalized_urls ?? report.pages?.map(page => page.normalized_url ?? pageUrl(page)) ?? [])
    .map(normalized).filter(Boolean));
  const findings = new Map();
  const clusters = new Map();
  function group(row, location) {
    const key = clusterKey(row);
    if (!clusters.has(key)) clusters.set(key, new Set());
    clusters.get(key).add(location);
  }
  function add(row, url, direct = false) {
    const location = normalized(url);
    if (!location || !row.check_id) return;
    urls.add(location);
    const key = location + '|' + row.check_id;
    const prior = findings.get(key);
    if (!prior || (direct && !prior.direct) || (direct === prior.direct && rank(row.severity) > rank(prior.severity))) {
      findings.set(key, { url: location, check_id: row.check_id, severity: row.severity, direct });
    }
    if (!direct || !prior) group(row, location);
  }
  for (const cluster of report.clusters ?? []) for (const url of cluster.affected_urls ?? []) add(cluster, url);
  for (const row of report.checks ?? report.comparison_findings ?? []) {
    if (row.applicable !== false && (row.status ?? row.verdict) === 'fail' && rank(row.severity)) {
      add(row, row.normalized_url ?? row.url, true);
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
    normalized_urls: [...urls].sort(),
    cluster_urls: Object.fromEntries([...clusters].sort(([a], [b]) => a.localeCompare(b))
      .map(([key, locations]) => [key, [...locations].sort()])),
    target_class: environment(report),
    comparison_profile: knownProfile(report),
    ...(Array.isArray(report.comparison_measured) && { comparison_measured: report.comparison_measured }),
    finding_severities: Object.fromEntries([...findings.keys()].sort().map(key => [key, findings.get(key).severity])),
  };
}

function findingLocation(key) {
  const delimiter = key.lastIndexOf('|');
  return delimiter < 0 ? null : normalized(key.slice(0, delimiter));
}

export function compareReports(beforeReport, afterReport) {
  const before = snapshot(beforeReport);
  const after = snapshot(afterReport);
  const baseline = Array.isArray(beforeReport.finding_keys);
  const beforeKeys = new Set(baseline ? beforeReport.finding_keys : before.findings.keys());
  const beforeUrls = new Set([...before.urls, ...[...beforeKeys].map(findingLocation).filter(Boolean)]);
  const beforeProfile = knownProfile(beforeReport);
  const afterProfile = knownProfile(afterReport);
  const distinctScope = Boolean(
    (target(beforeReport) && target(afterReport) && normalized(target(beforeReport)) !== normalized(target(afterReport))) ||
    (environment(beforeReport) && environment(afterReport) && environment(beforeReport) !== environment(afterReport)) ||
    (beforeProfile && afterProfile && (
      beforeProfile.version !== afterProfile.version ||
      beforeProfile.method !== afterProfile.method ||
      beforeProfile.lens !== afterProfile.lens ||
      JSON.stringify(beforeProfile.engines) !== JSON.stringify(afterProfile.engines)
    )),
  );
  const common = new Set(distinctScope ? [] : [...after.urls].filter(url => beforeUrls.has(url)));
  const comparable = groups => [...groups].filter(([, urls]) => [...urls].some(url => common.has(url))).map(([key]) => key);
  const baselineClusters = beforeReport.cluster_urls ? new Map(Object.entries(beforeReport.cluster_urls)) : null;
  const beforeClusters = new Set(!common.size ? [] : baseline ? baselineClusters ? comparable(baselineClusters) :
    beforeReport.cluster_keys ?? [] : comparable(before.clusters));
  const afterClusters = new Set(comparable(after.clusters));
  const beforeMeasured = Array.isArray(beforeReport.comparison_measured) ? new Set(beforeReport.comparison_measured) : null;
  const afterMeasured = Array.isArray(afterReport.comparison_measured) ? new Set(afterReport.comparison_measured) : null;
  const sameChecks = !beforeMeasured || !afterMeasured || (beforeMeasured.size === afterMeasured.size &&
    [...beforeMeasured].every(key => afterMeasured.has(key)));
  // A fix can make a check measurable for the first time (a new sitemap): nothing measured before was lost,
  // so the two scores still describe the same pages.
  const gainedOnly = Boolean(beforeMeasured && afterMeasured) && [...beforeMeasured].every(key => afterMeasured.has(key));
  const newFindings = new Map();
  const escalations = [];
  let unverifiedSeverity = 0;
  for (const [key, row] of after.findings) {
    if (!common.has(row.url)) continue;
    if (!beforeKeys.has(key)) {
      if (isVaried(key)) continue;
      if (!beforeMeasured || beforeMeasured.has(key)) newFindings.set(key, row);
      continue;
    }
    const prior = baseline ? beforeReport.finding_severities?.[key] : before.findings.get(key)?.severity;
    if (!rank(prior)) unverifiedSeverity++;
    else if (rank(row.severity) > rank(prior)) {
      escalations.push({ url: row.url, check_id: row.check_id, before: prior, after: row.severity });
    }
  }
  escalations.sort((a, b) => a.url.localeCompare(b.url) || a.check_id.localeCompare(b.check_id));
  const { p0, p1 } = counts(newFindings);
  const previous = score(beforeReport);
  const current = score(afterReport);
  const scoreComparison = distinctScope ? 'different_scope' :
    !hasInventory(beforeReport) || !hasInventory(afterReport) || Boolean(beforeProfile) !== Boolean(afterProfile)
      ? 'scope_unknown' :
    !common.size || common.size !== beforeUrls.size || common.size !== after.urls.size ? 'different_sample' :
    beforeProfile && (beforeProfile.rendered_pages !== afterProfile.rendered_pages ||
      (!gainedOnly && (beforeProfile.technical_measured !== afterProfile.technical_measured || !sameChecks)))
      ? 'different_coverage' :
    previous == null || current == null ? 'score_unavailable' : 'comparable';
  // A cluster key carries the page template, so editing a page can rename its cluster.
  // Same check still failing on the same pages is the same problem, not a fix plus a new one.
  const checkOf = key => key.slice(key.lastIndexOf('|') + 1);
  const beforeGroups = baseline ? baselineClusters : before.clusters;
  const stillFailing = (groups, key, findings) => {
    const urls = [...(groups?.get(key) ?? [])].filter(url => common.has(url));
    return urls.length > 0 && urls.every(url => findings.has(url + '|' + checkOf(key)));
  };
  const renamedNew = new Set([...afterClusters].filter(key => !beforeClusters.has(key) &&
    stillFailing(after.clusters, key, beforeKeys)));
  const renamedResolved = new Set([...beforeClusters].filter(key => !afterClusters.has(key) &&
    stillFailing(beforeGroups, key, after.findings)));
  const resolvedAll = [...beforeClusters].filter(key => !afterClusters.has(key) && !renamedResolved.has(key));
  const newAll = [...afterClusters].filter(key => !beforeClusters.has(key) && !renamedNew.has(key));
  const varied = [...new Set([...resolvedAll, ...newAll].filter(isVaried).map(checkOf))].sort();
  const onlyVaried = varied.length > 0 && ![...resolvedAll, ...newAll].some(key => !isVaried(key));
  return {
    common_urls: [...common].sort(), plane1_delta: previous == null || current == null ? null :
      Math.round((current - previous) * 10) / 10,
    plane1_before: previous ?? null, plane1_after: current ?? null,
    score_comparison: scoreComparison,
    resolved_clusters: resolvedAll.filter(key => !isVaried(key)).sort(),
    new_clusters: newAll.filter(key => !isVaried(key)).sort(),
    varied_checks: varied,
    ...((afterReport.entry_gate ?? beforeReport.entry_gate) && { entry_gate: afterReport.entry_gate ?? beforeReport.entry_gate }),
    persisting_clusters: [...afterClusters].filter(key => beforeClusters.has(key) || renamedNew.has(key)).sort(),
    new_p0_count: p0, new_p1_count: p1,
    escalations, unverified_severity_count: unverifiedSeverity,
    regression: p0 > 0 || p1 > 0 || escalations.some(row => rank(row.after) >= rank('P1')) ||
      (scoreComparison === 'comparable' && !onlyVaried && current < previous - 0.5),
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
