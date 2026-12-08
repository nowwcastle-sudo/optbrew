import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CHECK_CATALOG } from '../checks/index.mjs';
import { normalizeUrl } from '../crawl.mjs';
import { VERSION } from '../config.mjs';
import { buildPagePreviews } from '../html.mjs';
import { messages as en } from '../i18n/en.mjs';
import { messages as ko } from '../i18n/ko.mjs';

export function buildReportJson({
  run_id = randomUUID(), created_at = new Date().toISOString(), mode = 'audit', target,
  rendered, scores, pageClusters = [], clusters = scores.clusters, pages = [], sieve_anomalies = [],
  suggested_config = null, competitor = null, diff = null,
}) {
  const membership = new Map(pageClusters.flatMap(group =>
    (group.pages ?? []).map(page => [typeof page === 'string' ? page : page.url ?? page.final_url ?? page.normalized_url, group.cluster_id])));
  const renderedByUrl = new Map((rendered?.rendered ?? []).map(page => [page.url, page]));
  const reportPages = pages.map(page => {
    const url = page.url ?? page.final_url ?? page.normalized_url;
    return {
      url, status: page.status, cluster_id: membership.get(url) ?? null,
      previews: buildPagePreviews({ ...page, render: renderedByUrl.get(url) }, target.url),
    };
  });
  const reportClusters = clusters.map(({ id, check_id, cluster_id, severity, roi_score, affected_urls, fix_spec }) => {
    const lens = CHECK_CATALOG[check_id]?.lenses[0] ?? 'ai';
    return {
      id, check_id, cluster_id, severity, roi_score, affected_urls,
      summary_ko: ko.checks[check_id]?.[1] ?? check_id,
      summary_en: en.checks[check_id]?.[1] ?? check_id,
      fix_spec: fix_spec ?? {
        layer: cluster_id ? affected_urls.length > 1 ? 'template' : 'page' : 'edge_or_external',
        candidate_files: [], confidence: 'runtime_or_cms',
        verify_cmd: 'optbrew preview http://localhost:3000 --only ' + lens,
      },
    };
  });
  const normalizedUrls = [
    ...reportPages.map(page => page.url), ...reportClusters.flatMap(cluster => cluster.affected_urls),
  ];
  return {
    schema_version: VERSION, run_id, created_at, mode, target,
    render: { available: rendered?.available ?? false, pages_rendered: renderedByUrl.size, lab_cwv: rendered?.lab_cwv ?? null,
      ...(rendered?.reason ? { reason: rendered.reason } : {}) },
    planes: scores.planes, ship_readiness: scores.ship_readiness,
    page_clusters: pageClusters.map(({ cluster_id, pattern, exemplar_url, count }) => ({ cluster_id, pattern, exemplar_url, count })),
    clusters: reportClusters, pages: reportPages, sieve_anomalies, suggested_config, competitor, diff,
    p0_fail_count: scores.p0_fail_count, p1_fail_count: scores.p1_fail_count,
    normalized_urls: [...new Set(normalizedUrls.map(url => normalizeUrl(url)))].sort(),
  };
}

export async function writeJsonFile(file, value) {
  await writeFile(file, JSON.stringify(value, null, 2) + '\n', 'utf8');
  return file;
}

export async function writeReportJson(outDir, report) {
  await mkdir(outDir, { recursive: true });
  return writeJsonFile(join(outDir, 'report.json'), report);
}
