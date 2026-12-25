import { normalizeUrl } from './crawl.mjs';
import { EVALUATION_UNITS, UNIT_SEVERITY } from './judge.mjs';
import { isHtml, pageUrl } from './checks/crawl-index.mjs';

export const SEVERITY_WEIGHTS = Object.freeze({ P0: 5, P1: 2, P2: 1, info: 0 });
const planeNames = { plane1: 'plane1_technical', plane2: 'plane2_semantic', plane3: 'plane3_field' };
const credits = { pass: 1, fail: 0, partial: 0.5 };
const counts = { pass: 'passed', fail: 'failed', partial: 'partial' };
const rounded = ratio => Math.round(ratio * 1000) / 10;
const emptyPlane = () => ({ score: null, coverage: 0, passed: 0, failed: 0, partial: 0, unknown: 0, applicable: 0 });
const statusOf = row => row.status ?? row.verdict;

export function scoreAudit({ checks = [], judgeResults, clusters = [], pages = [] } = {}) {
  const membership = new Map();
  for (const cluster of clusters) for (const page of cluster.pages ?? []) {
    const url = typeof page === 'string' ? page : pageUrl(page);
    if (url) membership.set(normalizeUrl(url), cluster.template_id ?? cluster.cluster_id);
  }
  for (const page of pages) {
    const template = page.template_id ?? page.cluster_id;
    if (template) membership.set(normalizeUrl(pageUrl(page)), template);
  }
  const semantic = judgeResults ?? pages.filter(isHtml).flatMap(page => EVALUATION_UNITS.map(unit_id =>
    ({ url: pageUrl(page), unit_id, status: 'unknown', applicable: true, severity: UNIT_SEVERITY[unit_id] ?? 'P1' })));
  const evaluations = [...checks, ...semantic.map(row => ({ severity: UNIT_SEVERITY[row.unit_id] ?? 'P1', ...row, plane: 'plane2' }))];
  const planes = Object.fromEntries(Object.values(planeNames).map(name => [name, emptyPlane()]));
  const tallies = Object.fromEntries(Object.keys(planes).map(name => [name, { earned: 0, possible: 0 }]));
  const grouped = new Map();
  let p0FailCount = 0;
  let p1FailCount = 0;
  for (const row of evaluations) {
    const { severity, check_id } = row;
    const weight = SEVERITY_WEIGHTS[severity];
    const planeName = planeNames[row.plane] ?? row.plane ?? planeNames.plane1;
    if (!Object.hasOwn(planes, planeName) || row.applicable !== true || !Number.isFinite(weight)) continue;
    const plane = planes[planeName];
    const status = statusOf(row);
    plane.applicable++;
    plane[counts[status] ?? 'unknown']++;
    if (Object.hasOwn(credits, status)) {
      tallies[planeName].possible += weight;
      tallies[planeName].earned += weight * credits[status];
    }
    if (status !== 'fail' || weight === 0) continue;
    if (planeName === planeNames.plane1) {
      p0FailCount += Number(severity === 'P0');
      p1FailCount += Number(severity === 'P1');
    }
    const url = row.normalized_url ?? row.url;
    if (!url || !check_id) continue;
    const template_id = row.template_id ?? row.cluster_id ?? membership.get(normalizeUrl(url)) ?? null;
    const key = JSON.stringify([template_id, check_id]);
    const group = grouped.get(key) ?? { template_id, cluster_id: template_id, check_id, severity, urls: new Set(), evidence: [] };
    if (weight > SEVERITY_WEIGHTS[group.severity]) group.severity = severity;
    group.urls.add(normalizeUrl(url));
    if (row.evidence || row.reason) group.evidence.push({ url: normalizeUrl(url), reason: row.reason, ...row.evidence });
    grouped.set(key, group);
  }
  for (const [name, plane] of Object.entries(planes)) {
    if (plane.applicable) plane.coverage = rounded((plane.applicable - plane.unknown) / plane.applicable);
    const { possible, earned } = tallies[name];
    if (possible) plane.score = rounded(earned / possible);
  }
  const technical = planes.plane1_technical;
  const ship_readiness = technical.coverage < 80 || p0FailCount > 0 ? 'blocked' :
    technical.score >= 80 && p1FailCount === 0 ? 'ready' : 'needs_work';
  const ranked = [...grouped.values()].map(({ urls, ...group }) => ({ ...group, affected_urls: [...urls].sort(),
    roi_score: SEVERITY_WEIGHTS[group.severity] * urls.size })).sort((a, b) => b.roi_score - a.roi_score ||
    a.check_id.localeCompare(b.check_id) || String(a.template_id).localeCompare(String(b.template_id)));
  return { planes, ship_readiness, p0_fail_count: p0FailCount, p1_fail_count: p1FailCount,
    clusters: ranked.map((group, i) => ({ id: 'fix-' + (i + 1), ...group })) };
}
