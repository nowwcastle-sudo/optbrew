import { clusterPages } from './cluster.mjs';
import { runAllChecks } from './checks/index.mjs';
import { DEFAULT_LIMITS, detectLocale } from './config.mjs';
import { crawlSite, normalizeUrl } from './crawl.mjs';
import { renderPages } from './render.mjs';
import { scoreAudit } from './score.mjs';
import { createScope } from './scope.mjs';
import { createTransport } from './transport.mjs';

const label = 'competitor_readonly';
const lenses = ['technical', 'naver', 'ai', 'schema', 'links', 'facts'];

function benchmarkGaps(primary, competitor) {
  const primaryScore = primary?.planes?.plane1_technical?.score;
  const competitorScore = competitor.planes.plane1_technical.score;
  function findings(clusters) {
    const byCheck = new Map();
    for (const cluster of clusters ?? []) {
      if (!byCheck.has(cluster.check_id)) byCheck.set(cluster.check_id, new Set());
      for (const url of cluster.affected_urls ?? []) byCheck.get(cluster.check_id).add(url);
    }
    return byCheck;
  }
  const ours = findings(primary?.clusters);
  const theirs = findings(competitor.clusters);
  return { plane1_delta: primaryScore == null || competitorScore == null ? null :
    Math.round((competitorScore - primaryScore) * 10) / 10,
  checks: [...new Set([...ours.keys(), ...theirs.keys()])].sort().map(check_id => ({ check_id,
    primary_affected: ours.get(check_id)?.size ?? 0, competitor_affected: theirs.get(check_id)?.size ?? 0 })) };
}

export async function runCompetitorBenchmark({
  competitorUrl, primaryReport, transport, resolve, cas, maxRenderPages = 3, timeoutMs,
} = {}) {
  let url = null;
  let page_count = 0;
  const unavailable = (status, reason) => ({ url, status, reason, label, planes: null, page_count, gaps: null });
  try {
    const start = new URL(competitorUrl);
    if (['https:', 'http:'].includes(start.protocol) && !start.username && !start.password) url = normalizeUrl(start);
    const scope = createScope('competitor', { targetUrl: start, maxPages: 15, concurrency: 2 });
    if (transport?.kind === 'proxy') return unavailable('error', 'scope_rejected');
    const timeout = Math.max(1, Math.min(30000, Math.trunc(timeoutMs ?? transport?.timeoutMs) || DEFAULT_LIMITS.timeoutMs));
    const direct = transport ?? createTransport({ timeoutMs: timeout });
    const scopedTransport = { ...direct, timeoutMs: timeout, request: (...args) => direct.request(...args) };
    const crawled = await crawlSite({ startUrl: url, scope, transport: scopedTransport, resolve, cas,
      maxPages: 15, obeyRobots: true });
    page_count = crawled.pages.length;
    const first = crawled.pages.find(page => page.normalized_url === url);
    const skipped = crawled.skipped.find(page => page.url === url);
    if (!first) return unavailable(skipped?.reason === 'robots_disallowed' ? 'blocked' : 'error',
      skipped?.reason === 'robots_disallowed' ? 'robots_disallowed' : 'competitor_fetch_failed');
    if ([401, 403, 429].includes(first.status)) return unavailable('blocked', 'http_' + first.status);
    if (first.status >= 400) return unavailable('error', 'http_' + first.status);
    const clusters = clusterPages(crawled.pages);
    const limit = Math.max(0, Math.min(3, Math.trunc(maxRenderPages) || 0));
    const rendered = limit ? await renderPages({ pages: crawled.pages.filter(page => page.status < 400), clusters, maxRenderPages: limit,
      tabConcurrency: 2, timeoutMs: timeout, scope, resolve }) : undefined;
    const lang = detectLocale({ url, html: first.html });
    const config = { url, lang, only: lenses, targetClass: 'competitor', offline: true };
    const { checks } = await runAllChecks({ ...crawled, rendered, config });
    const scores = scoreAudit({ checks, clusters, pages: crawled.pages, judgeResults: [] });
    return { url, status: 'ok', reason: null, label, planes: scores.planes, page_count, gaps: benchmarkGaps(primaryReport, scores) };
  } catch (error) {
    return unavailable('error', error?.code === 'scope_rejected' ? 'scope_rejected' :
      error?.name === 'TimeoutError' ? 'timeout' : 'competitor_fetch_failed');
  }
}
