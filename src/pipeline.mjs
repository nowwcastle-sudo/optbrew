import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm } from 'node:fs/promises';
import { dirname, join, parse, resolve as absolute } from 'node:path';
import { createCas, sha256 } from './cas.mjs';
import { isAgentSession } from './ai-runner.mjs';
import { probeAgenticResources } from './checks/agentic.mjs';
import { CHECK_CATALOG, runAllChecks } from './checks/index.mjs';
import { accessBlocked, isHtml, pageUrl, regionBlocked } from './checks/crawl-index.mjs';
import { clusterPages } from './cluster.mjs';
import { runCompetitorBenchmark } from './competitor.mjs';
import { ConfigError, VERSION, detectLocale, loadConfig } from './config.mjs';
import { crawlSite, normalizeUrl, startPreviewServer, createStaticPreview } from './crawl.mjs';
import { compareReports, createBaseline, evaluateCiGate } from './diff.mjs';
import { headingOutline, headingSkip } from './html.mjs';
import { applyJudgeFile, buildJudgeQueue, fullBodies, pagesToDraw } from './judge.mjs';
import { recheckAbsences, absent } from './absence-recheck.mjs';
import { JUDGE_RUNNERS, pickRunner, runJudge } from './judge-runner.mjs';
import { applyRecheckFile, buildRecheckQueue } from './recheck-queue.mjs';
import { createRenderBrowser, renderPages } from './render.mjs';
import { runSecondCheck } from './second-check.mjs';
import { detectEntryGate } from './gate.mjs';
import { contactPathsOf } from './contact.mjs';
import { buildReportJson, writeJsonFile, writeReportJson } from './report/json.mjs';
import { writeReportHtml } from './report/html.mjs';
import { aiReviewFailureNote } from './report/terminal.mjs';
import { networkFailureText } from './network-failure.mjs';
import { writeFixesMarkdown, writeReportMarkdown } from './report/md.mjs';
import { createScope } from './scope.mjs';
import { scoreAudit } from './score.mjs';
import { problemsOf } from './report/problems.mjs';
import { enrichSourceMap } from './source-map.mjs';
import { createTransport } from './transport.mjs';

const lenses = new Set(Object.values(CHECK_CATALOG).flatMap(check => check.lenses));
const judges = ['none', 'cluster', 'all'];
const STATIC_REPORT_ORIGIN = 'https://static-preview.invalid';
const SCREEN_DRAW_LIMIT = 16;

function redactStaticOrigin(report, origin) {
  const walk = value => typeof value === 'string' ? value.replaceAll(origin, STATIC_REPORT_ORIGIN) :
    Array.isArray(value) ? value.map(walk) :
    value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, field]) => [key, walk(field)])) : value;
  return walk(report);
}

function sameAddress(a, b) {
  try { const x = new URL(a), y = new URL(b); return x.host === y.host && x.pathname.replace(/\/$/, '') === y.pathname.replace(/\/$/, ''); }
  catch { return false; }
}

export async function readReportInput(path) {
  const report = JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
  const list = value => Array.isArray(value) && value.every(item => typeof item === 'string');
  const isReport = typeof report?.target?.url === 'string' && report.planes?.plane1_technical &&
    list(report.normalized_urls) && Array.isArray(report.clusters) &&
    report.clusters.every(row => row && typeof row.check_id === 'string' && list(row.affected_urls));
  const isBaseline = typeof report?.target_url === 'string' && list(report.finding_keys) && list(report.cluster_keys) &&
    (report.normalized_urls === undefined || list(report.normalized_urls)) &&
    (report.cluster_urls === undefined || (report.cluster_urls &&
      Object.values(report.cluster_urls).every(list)));
  if (report?.schema_version !== VERSION || !(isReport || isBaseline)) {
    throw new Error('Invalid Optbrew report or baseline');
  }
  return report;
}

function validateOptions(options, mode) {
  const only = typeof options.only === 'string' ? options.only.split(',').map(value => value.trim()) : options.only;
  if (only !== undefined && (!Array.isArray(only) || !only.length || only.some(value => !lenses.has(value)))) {
    throw new ConfigError('Invalid --only lens');
  }
  if (options.failOn !== undefined && (typeof options.failOn !== 'string' ||
      evaluateCiGate({ report: {}, failOn: options.failOn }).exit_code === 2)) throw new ConfigError('Invalid --fail-on');
  if (options.judge !== undefined && !judges.includes(options.judge)) throw new ConfigError('Invalid --judge');
  if (options.lang !== undefined && !['ko', 'en'].includes(options.lang)) throw new ConfigError('Invalid --lang');
  const pages = options.pages ?? options.maxPages;
  if (pages !== undefined && (!Number.isInteger(pages) || pages < 1 || pages > 200)) throw new ConfigError('Invalid --pages');
  if (options.staticPreview && (mode !== 'preview' || !options.dir || options.target || options.url ||
      options.spaFallback || options.proxy || options.proxyUrl || options.transport || options.vs ||
      options.requireRender || options.gsc || options.naver || options.sitebrew || options.config || options.configPath ||
      options.judgeFile || options.emitJudgeQueue || options.emitRecheckQueue || options.recheckFile ||
      (options.judge && options.judge !== 'none') ||
      options.failOn || options.baseline || options.updateBaseline)) {
    throw new ConfigError('--static-preview requires preview --dir and does not accept live, config, judge, owner-data or CI options');
  }
  if ((options.dir || options.spaFallback) && mode !== 'preview') throw new ConfigError('--dir and --spa-fallback require preview');
  if (options.noRepo && (options.repo || options.repoDir)) throw new ConfigError('--repo conflicts with --no-repo');
  if ((options.noRender || options.render === false) && options.requireRender) {
    throw new ConfigError('--no-render conflicts with --require-render');
  }
  if (options.judge === 'none' && (options.emitJudgeQueue || options.judgeFile)) {
    throw new ConfigError('--judge none conflicts with a judge queue or file');
  }
  if (options.emitJudgeQueue && options.judgeFile) throw new ConfigError('--emit-judge-queue conflicts with --judge-file');
  if (options.emitRecheckQueue && options.recheckFile) throw new ConfigError('--emit-recheck-queue conflicts with --recheck-file');
  if (options.emitJudgeQueue && (options.emitRecheckQueue || options.recheckFile)) {
    throw new ConfigError('--emit-judge-queue conflicts with --emit-recheck-queue and --recheck-file');
  }
  if (options.ai !== undefined && options.ai !== 'none') {
    if (!JUDGE_RUNNERS.includes(options.ai)) throw new ConfigError('Invalid --ai (use auto, claude, codex, anthropic or none)');
    if (options.emitJudgeQueue || options.judgeFile || options.emitRecheckQueue || options.recheckFile || options.judge === 'none' || options.staticPreview) {
      throw new ConfigError('--ai conflicts with --emit-judge-queue, --judge-file, --emit-recheck-queue, --recheck-file, --judge none and --static-preview');
    }
    if (!options.judgeAsk && !options.secondCheckAsk && !options.recheckAsk && isAgentSession(options.env ?? process.env)) {
      throw new ConfigError('Agent session detected: nested --ai is disabled. Use --emit-judge-queue / --judge-file and --emit-recheck-queue / --recheck-file instead.');
    }
  }
  return only;
}

async function outputDirectory(cwd, explicit, url, createdAt) {
  if (explicit) {
    await mkdir(explicit, { recursive: true });
    return explicit;
  }
  const base = join(cwd, 'optbrew-audit');
  await mkdir(base, { recursive: true });
  const host = new URL(url).hostname.replace(/[^a-z0-9.-]/gi, '_');
  const name = host + '-' + createdAt.slice(0, 10).replaceAll('-', '');
  for (let i = 1; ; i++) {
    const path = join(base, name + (i === 1 ? '' : '-' + i));
    try { await mkdir(path); return path; }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
}

async function updateBaseline(path, report) {
  await mkdir(dirname(path), { recursive: true });
  const temp = path + '.' + randomUUID() + '.tmp';
  try {
    await writeJsonFile(temp, createBaseline(report));
    await rename(temp, path);
  } finally { await rm(temp, { force: true }); }
}

function judgeInput(data, ephemeralOrigin) {
  const rows = Array.isArray(data) ? data : data?.entries ?? data?.judgments;
  if (!Array.isArray(rows)) throw new Error('Judge file must contain an array of judgments');
  if (!ephemeralOrigin) return data;
  const entries = rows.map(row => {
    if (typeof row?.url !== 'string') return row;
    const url = URL.parse(row.url);
    if (url?.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.username || url.password) return row;
    const rebound = new URL(ephemeralOrigin);
    rebound.pathname = url.pathname;
    rebound.search = url.search;
    return { ...row, url: normalizeUrl(rebound) };
  });
  return { eval_version: data?.eval_version, entries };
}

function previousPreviewOrigin(previous, currentOrigin) {
  const from = URL.parse(previous.target?.url ?? '');
  if (!currentOrigin || previous.target?.class !== 'preview' || from?.protocol !== 'http:' ||
      from.hostname !== '127.0.0.1' || from.origin === currentOrigin) return previous;
  const rebind = raw => {
    const url = URL.parse(raw);
    if (url?.origin !== from.origin) return raw;
    url.port = new URL(currentOrigin).port;
    return url.href;
  };
  return { ...previous, target: { ...previous.target, url: rebind(previous.target.url) },
    normalized_urls: previous.normalized_urls?.map(rebind),
    clusters: previous.clusters?.map(cluster => ({ ...cluster, affected_urls: cluster.affected_urls.map(rebind) })),
    comparison_findings: previous.comparison_findings?.map(row => ({ ...row, url: rebind(row.url) })),
    comparison_observations: previous.comparison_observations?.map(row => ({ ...row, url: rebind(row.url) })),
    comparison_measured: previous.comparison_measured?.map(key => {
      const index = key.lastIndexOf('|');
      return rebind(key.slice(0, index)) + key.slice(index);
    }) };
}

async function serverPreviewHint(dir, ko) {
  if (!dir) return null;
  if (existsSync(join(dir, 'index.html')) || existsSync(join(dir, 'out', 'index.html')) ||
      existsSync(join(dir, '.sitebrew', 'static-preview', 'index.html'))) return null;
  let isServerProject = false;
  try {
    const project = JSON.parse((await readFile(join(dir, '.sitebrew', 'project.json'), 'utf8')).replace(/^\uFEFF/, ''));
    if (project?.outputMode === 'server') isServerProject = true;
  } catch {}
  if (!isServerProject) {
    try {
      const pkg = JSON.parse((await readFile(join(dir, 'package.json'), 'utf8')).replace(/^\uFEFF/, ''));
      if (pkg?.dependencies?.next || pkg?.devDependencies?.next) isServerProject = true;
    } catch {}
  }
  if (!isServerProject) return null;
  return ko
    ? 'Next.js 서버 모드(outputMode: server) 프로젝트라 정적 미리보기(out/ 또는 .sitebrew/static-preview/)가 없습니다. 먼저 로컬 서버를 실행한 뒤 `optbrew preview http://127.0.0.1:3000`으로 검사하세요.'
    : 'This Next.js server-mode project has no static entry HTML (out/ or .sitebrew/static-preview/). Start the Next.js server first and run `optbrew preview http://127.0.0.1:3000`.';
}

function fieldCheckWanted(config) {
  const only = (Array.isArray(config.only) ? config.only : String(config.only ?? '').split(',')).map(lens => lens.trim()).filter(Boolean);
  return !only.length || CHECK_CATALOG['field-cwv-vitals'].lenses.some(lens => only.includes(lens));
}

export async function runAuditPipeline(options = {}) {
  if (options.ai === 'none') options = { ...options, ai: undefined };
  const mode = options.mode ?? options.preset ?? 'audit';
  const only = validateOptions(options, mode);
  const cwd = absolute(options.cwd ?? process.cwd());
  const env = options.env ?? process.env;
  const local = value => value ? absolute(cwd, value) : undefined;
  const explicitRepo = local(options.repo ?? options.repoDir);
  const repoDir = explicitRepo ??
    (mode === 'preview' && !options.staticPreview && !options.noRepo && (parse(cwd).root !== cwd ||
      ['.git', 'package.json'].some(name => existsSync(join(cwd, name)))) ? cwd : null);
  const implicitConfig = join(repoDir ?? cwd, 'optbrew.config.json');
  const baselinePath = local(options.baseline) ?? join(cwd, '.optbrew', 'baseline.json');
  const baseline = local(options.baseline) || (mode === 'ci' && existsSync(baselinePath)) ?
    await readReportInput(baselinePath) : null;
  const configArgs = {
    preset: mode, repoDir: explicitRepo, cwd, skipProjectConfig: Boolean(options.staticPreview), sitebrewPath: options.sitebrew, discoverSitebrew: !options.noRepo && !options.staticPreview,
    configPath: local(options.config ?? options.configPath) ?? (!options.staticPreview && existsSync(implicitConfig) ? implicitConfig : undefined),
    cliOverrides: {
      url: options.target ?? options.url, dir: local(options.dir), lang: options.lang, only, noRepo: Boolean(options.noRepo || (options.staticPreview && !explicitRepo)),
      pages: options.pages ?? options.maxPages, timeoutMs: options.timeoutMs ?? options.timeout,
      failOn: options.failOn, baseline: baseline ? baselinePath : undefined,
    },
  };
  let config = await loadConfig(configArgs);
  if (options.spaFallback && !config.dir) throw new ConfigError('--spa-fallback requires a preview directory');
  const previous = options.diff ? await readReportInput(local(options.diff)) : null;
  const suppliedJudgments = options.judgeFile ?
    JSON.parse((await readFile(local(options.judgeFile), 'utf8')).replace(/^\uFEFF/, '')) : undefined;
  const suppliedRecheck = options.recheckFile ?
    JSON.parse((await readFile(local(options.recheckFile), 'utf8')).replace(/^\uFEFF/, '')) : undefined;
  const proxy = options.proxy ?? options.proxyUrl;
  const hasProxy = Boolean(proxy || options.transport?.kind === 'proxy');
  if (hasProxy && config.targetClass === 'preview') throw new Error('Preview requires direct transport');
  if (proxy) {
    const url = typeof proxy === 'string' ? URL.parse(proxy) : null;
    if (!url || !['http:', 'https:'].includes(url.protocol) || url.pathname !== '/' || url.search || url.hash) {
      throw new ConfigError('Invalid --proxy URL');
    }
  }
  if (hasProxy && env.OPTBREW_TRUST_PROXY_EGRESS !== '1') {
    if (mode === 'ci' || options.nonInteractive || !options.confirmProxy || await options.confirmProxy() !== true) {
      throw new Error('Proxy egress requires explicit trust (OPTBREW_TRUST_PROXY_EGRESS=1)');
    }
  }
  const allowHardlinks = Boolean(options.allowHardlinks);
  const blockThirdParty = Boolean(options.blockThirdParty);
  const staticPreview = options.staticPreview ? createStaticPreview({ dir: config.dir, timeoutMs: config.timeoutMs, allowHardlinks }) : null;
  const transport = staticPreview?.transport ?? options.transport ?? createTransport({ ...config, proxyUrl: proxy, trustProxyEgress: hasProxy });
  const fresh = Boolean(options.fresh || staticPreview || mode === 'preview' || options.only);
  const obeyRobots = Boolean(options.obeyRobots ?? (config.targetClass !== 'preview'));
  const cas = staticPreview ? null : createCas({ cacheDir: local(options.cacheDir) ?? join(cwd, '.optbrew'), fresh });
  const run_id = randomUUID();
  const created_at = new Date().toISOString();
  const fetchKeys = new Set();
  const judgmentKeys = new Set();
  const auditCas = staticPreview ? undefined : {
    ...cas,
    async getFetch(...args) {
      const record = await cas.getFetch(...args);
      if (record) fetchKeys.add(record.cache_key);
      return record;
    },
    async putFetch(record) {
      const key = await cas.putFetch(record);
      fetchKeys.add(key);
      return key;
    },
    async putJudgment(record) {
      const key = await cas.putJudgment(record);
      judgmentKeys.add(key);
      return key;
    },
  };
  const timings = {};
  let stageStart = performance.now();
  const stage = name => {
    const now = performance.now();
    timings[name] = (timings[name] ?? 0) + Math.round(now - stageStart);
    stageStart = now;
  };
  const prefetched = new Map();
  const timedFieldFetch = (origin, context) => {
    const start = performance.now();
    return Promise.resolve().then(() => options.fieldDataFetcher(origin, context))
      .finally(() => { timings.field_data = Math.round(performance.now() - start); });
  };
  const fieldDataFetcher = typeof options.fieldDataFetcher === 'function' ? (origin, context) =>
    prefetched.get(origin) ?? timedFieldFetch(origin, context) : options.fieldDataFetcher;
  let server;
  let sharedBrowser;
  const getSharedBrowser = () => (sharedBrowser ??= createRenderBrowser({ env, timeoutMs: config.timeoutMs }));
  try {
    if (config.dir && !staticPreview) server = await startPreviewServer({ dir: config.dir, spaFallback: options.spaFallback, allowHardlinks });
    const url = normalizeUrl(staticPreview?.url ?? server?.url ?? config.url);
    const scope = createScope(config.targetClass, { startUrl: url, maxPages: config.maxPages, concurrency: config.concurrency });
    if (!staticPreview && !hasProxy && !options.offline && config.targetClass !== 'preview' && config.targetClass !== 'competitor' &&
      typeof options.fieldDataFetcher === 'function' && fieldCheckWanted(config)) {
      const origin = new URL(url).origin;
      const early = timedFieldFetch(origin, { config: { ...config, url } });
      early.catch(() => {});
      prefetched.set(origin, early);
    }
    let crawled = await crawlSite({ startUrl: url, scope, transport, resolve: options.resolve,
      cas: auditCas, maxPages: config.maxPages, excludePaths: config.excludePaths, seedPaths: config.seedPaths, fresh, obeyRobots });
    const renderAllowed = !staticPreview && !hasProxy && config.render && !options.noRender && options.render !== false;
    let seedRenders;
    if (renderAllowed && crawled.pages.length === 1 && config.maxPages > 1 && isHtml(crawled.pages[0]) && crawled.pages[0].status < 400) {
      const startPage = crawled.pages[0];
      const probe = await renderPages({ pages: [startPage], maxRenderPages: 1, tabConcurrency: 1, scope, env,
        timeoutMs: config.timeoutMs, resolve: options.resolve, cas: auditCas, fresh, obeyRobots, blockThirdParty,
        browser: getSharedBrowser() }).catch(() => null);
      if (probe?.rendered?.length) {
        seedRenders = new Map(probe.rendered.filter(row => row?.url).map(row => [row.url, row]));
      }
      const origin = new URL(startPage.url).origin;
      const paths = [...new Set((probe?.rendered?.[0]?.rendered_links ?? []).flatMap(href => {
        try {
          const link = new URL(href);
          return link.origin === origin ? [link.pathname + link.search] : [];
        } catch { return []; }
      }))].filter(path => path !== new URL(startPage.url).pathname).slice(0, 100);
      if (paths.length) {
        const again = await crawlSite({ startUrl: url, scope, transport, resolve: options.resolve, cas: auditCas,
          maxPages: config.maxPages, excludePaths: config.excludePaths, seedPaths: [...(config.seedPaths ?? []), ...paths], fresh, obeyRobots });
        if (again.pages.length > 1) crawled = { ...again, renderedLinkSeeds: again.pages.length - 1 };
      }
    }
    const { pages } = crawled;
    stage('crawl');
    const startMoved = !staticPreview && config.targetClass !== 'preview' &&
      crawled.skipped?.find(row => row.redirect_to && sameAddress(row.url, url))?.redirect_to;
    if (config.targetClass === 'preview' && config.dir && (!pages.length || (pages[0]?.status === 404 && !pages[0]?.html))) {
      const serverHint = await serverPreviewHint(config.dir, config.lang === 'ko');
      if (serverHint) throw new Error(serverHint);
    }
    if (!pages.length || startMoved || (staticPreview && (!pages[0].html || pages[0].status !== 200))) {
      const ko = config.lang === 'ko';
      const preview = config.targetClass === 'preview';
      const codes = new Set(['scope_rejected', 'robots_disallowed', 'robots_unseen', 'timeout', 'ECONNREFUSED',
        'EACCES', 'EPERM', 'ETIMEDOUT', 'ENETUNREACH', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNRESET', 'EHOSTUNREACH']);
      const reason = crawled.skipped?.map(row => row.reason).find(value => codes.has(value));
      const entryStatus = pages[0]?.status;
      const hint = staticPreview
        ? (ko ? '정적 파일 미리보기의 시작 문서 index.html을 확인하세요. 파일이 없거나 비어 있거나, 읽기 제한 또는 용량 제한이 적용되었을 수 있습니다.' :
          'Check the static preview entry document index.html. It may be missing, empty, restricted or too large.') +
          (Number.isInteger(entryStatus) ? ' (file status ' + entryStatus + ')' : '')
        : preview
        ? (ko ? '미리보기 폴더의 시작 문서와 로컬 루프백 접속 허용 여부를 확인하세요. 보안 제한을 해제하지 말고 허용된 로컬 실행 환경에서 다시 검사하세요.' :
          'Check the preview folder has an entry document and that this host permits local loopback. Do not disable security controls; retry in an authorized local environment.')
        : (ko ? '주소, 서버 응답, 접근 허용 범위를 확인하세요. 확인되지 않은 접속 실패를 정상으로 보지 않습니다.' :
          'Check the address, server response and authorized access scope. An unavailable target is not a pass.');
      const moved = startMoved || (!staticPreview && !preview && crawled.skipped?.find(row => row.redirect_to)?.redirect_to);
      const challenge = moved && (() => {
        try { const url = new URL(moved); return /challenge|captcha|cf_chl|bot-?check|verify-human/i.test(url.pathname + url.search) ? url.host : null; }
        catch { return null; }
      })();
      if (challenge) {
        throw new Error(ko ? '사이트가 자동 접속을 막는 확인 화면(' + challenge + ')으로 보냅니다. 사람이 브라우저로 열 때만 통과하는 화면이라 optbrew가 검사할 수 없습니다. ' +
          '호스팅 업체(관리자 화면의 보안·봇 차단 설정)나 사이트 관리자에게 검사 도구 접속 허용을 요청하세요. 보고서를 생성하지 않았습니다.' :
          'The site sends automated visitors to a bot check (' + challenge + ') that only a person in a browser passes, so optbrew cannot audit it. ' +
          'Ask the host (security or bot-blocking settings) or the site admin to allow the audit. No report was generated.');
      }
      if (moved) {
        throw new Error(ko ? '시작 주소가 ' + moved + ' (으)로 이동합니다. 다른 사이트로 가거나 https 보안 연결이 풀리는 이동이라 따라가지 않았습니다. ' +
          '이 주소를 검사하려면 시작 주소를 ' + moved + ' 로 바꿔 다시 실행하세요. 해외에서 실행하면 나라별 사이트로 보내는 사이트도 있으니, 그때는 한국 컴퓨터에서 다시 실행하세요. 보고서를 생성하지 않았습니다.' :
          'The start address redirects to ' + moved + '. It leaves the site or drops the HTTPS connection, so it was not followed. ' +
          'To audit that address, run again with ' + moved + ' as the start address. Some sites send visitors from abroad to a country site; then run from a computer in the site\'s country. No report was generated.');
      }
      if (reason === 'robots_unseen') {
        throw new Error(ko ? 'robots.txt 자리에 봇 확인 화면(「잠시만 기다리세요」)이 두 번 와서 이 사이트의 robots 규칙을 읽지 못했습니다. ' +
          '규칙을 모르는 채로 읽지 않으려고 멈췄습니다. 이런 화면은 잠깐 나왔다 사라지기도 하니 몇 분 뒤 다시 실행하세요. 계속되면 사이트 관리자에게 봇 차단 설정을 물어보세요. 보고서를 생성하지 않았습니다.' :
          'A bot-check screen came twice in place of robots.txt, so the site\'s robots rules could not be read and the crawl stopped. ' +
          'These screens often pass; run again in a few minutes. If it persists, ask the site admin about its bot protection. No report was generated.');
      }
      const network = !staticPreview && !preview && await networkFailureText(reason, url, ko);
      if (network) throw new Error(network);
      throw new Error((ko ? '감사 대상 페이지를 수집하지 못했습니다. 보고서를 생성하지 않았습니다. ' :
        'Could not collect the audit target; no audit report was generated. ') + hint +
        (reason ? ' (' + reason + ')' : ''));
    }
    if (!staticPreview && accessBlocked(pages[0])) {
      const ko = detectLocale({ url, html: pages[0].html, flagLang: config.lang }) === 'ko';
      throw new Error(ko ? '사이트가 자동 검사를 막았습니다(상태 ' + pages[0].status + ', 접근 제한 화면). 실제 방문자에게는 정상으로 열릴 수 있어 결과를 만들지 않았습니다. ' +
        '사이트 관리자라면 방화벽·봇 차단 설정에서 이 검사를 허용하거나, 로컬 빌드를 preview로 검사하세요. 차단을 우회하지 않습니다.' :
        'The site blocked the automated check (status ' + pages[0].status + ', access-denied page). Visitors may still see the site, so no report was generated. ' +
        'If you run the site, allow this check in its firewall or bot protection, or audit a local build with preview. The block is not bypassed.');
    }
    if (!staticPreview && regionBlocked(pages[0])) {
      const ko = detectLocale({ url, html: pages[0].html, flagLang: config.lang }) === 'ko' || config.lang === 'ko' || /\.kr(?:[:/]|$)/i.test(url);
      const shown = pages[0].url && pages[0].url !== url ? ' (' + pages[0].url + ')' : '';
      throw new Error(ko ? '사이트가 이 검사를 실행한 나라에서 오는 접속을 막아, 손님 화면 대신 「접속 차단 안내」 화면' + shown + '만 보입니다. ' +
        '그 화면을 검사하면 사이트와 상관없는 결과가 나오므로 보고서를 만들지 않았습니다. 사이트가 열리는 나라(예: 한국)의 컴퓨터에서 다시 실행하세요. 차단을 우회하지 않습니다.' :
        'The site refuses visitors from the country this check runs in and shows only a country-block notice' + shown + ' instead of the site. ' +
        'Auditing that notice would report on the notice, so no report was generated. Run again from a computer in a country the site serves. The block is not bypassed.');
    }
    const lang = detectLocale({ url, html: pages[0].html, flagLang: config.lang });
    if (!config.lang && lang === 'ko' && !config.engines.includes('naver')) {
      config = await loadConfig({ ...configArgs, cliOverrides: { ...configArgs.cliOverrides, lang } });
    }
    Object.assign(config, { url, lang, fresh, offline: options.offline || hasProxy || Boolean(staticPreview), staticPreview: Boolean(staticPreview) });
    const onlySet = only?.length ? new Set(only) : null;
    const wantLlms = (!onlySet || onlySet.has('ai') || onlySet.has('agentic')) && (config.engines?.includes('ai') ?? true);
    const wantCatalog = wantLlms && !staticPreview;
    const agentic = (wantLlms || wantCatalog) ? await probeAgenticResources({
      startUrl: url, scope, transport, resolve: options.resolve, staticPreview: Boolean(staticPreview),
      robots: crawled.robots, obeyRobots, wantLlms, wantCatalog,
    }) : null;
    const pageClusters = clusterPages(pages);
    let rendered = staticPreview ? {available:false, reason: 'static_preview_no_render', rendered: []} : undefined;
    if (renderAllowed) {
      const drawable = pages.filter(page => isHtml(page) && page.status < 400);
      const aiReview = options.judge ? options.judge !== 'none' : Boolean(options.ai || options.emitJudgeQueue || options.judgeFile) || config.judge !== 'none';
      const headingExtra = drawable.length > config.maxRenderPages && drawable.some(page => /<script\b/i.test(page.html ?? ''))
        ? drawable.filter(page => {
            const outline = headingOutline(page.html ?? '');
            return !outline.some(h => h.level === 1) || headingSkip(outline);
          }).slice(0, SCREEN_DRAW_LIMIT)
        : [];
      const alsoDraw = [...new Set([...(aiReview ? pagesToDraw({ pages: drawable }) : []), ...headingExtra])];
      rendered = await renderPages({ pages: drawable, alsoDraw,
        clusters: pageClusters, maxRenderPages: config.maxRenderPages, tabConcurrency: config.maxRenderTabs,
        scope, env, timeoutMs: config.timeoutMs, resolve: options.resolve, cas: auditCas, fresh, obeyRobots,
        seedRenders, blockThirdParty, browser: getSharedBrowser() });
    }
    stage('render');
    if (options.requireRender && !rendered?.rendered.length) throw new Error('Required rendering unavailable');
    const drawLater = async list => {
      const draw = (pages, tabs) => renderPages({ pages, alsoDraw: pages, maxRenderPages: 0, tabConcurrency: tabs,
        scope, env, timeoutMs: config.timeoutMs, resolve: options.resolve, cas: auditCas, fresh, obeyRobots,
        blockThirdParty, browser: getSharedBrowser() });
      const first = await draw(list, config.maxRenderTabs);
      const added = [...(first?.ai_rendered ?? [])];
      const missed = list.filter(page => !added.some(row => row?.url === pageUrl(page)));
      if (missed.length && first?.available) added.push(...((await draw(missed, 1))?.ai_rendered ?? []));
      return added;
    };
    const checkInput = () => ({ ...crawled, rendered, config, agentic, fieldDataFetcher: staticPreview ? undefined : fieldDataFetcher,
      ownerExports: { gsc: local(options.gsc), naver: local(options.naver) } });
    let evaluated = await runAllChecks(checkInput());
    let screenDraw = null;
    const unsettled = new Set(evaluated.anomalies.filter(row => row.review_note === 'screen_unconfirmed' &&
      row.check_id === 'heading-h1-structure').map(row => row.url));
    if (unsettled.size && renderAllowed && rendered?.available) {
      const drawnUrls = new Set([...(rendered.rendered ?? []), ...(rendered.ai_rendered ?? [])].map(row => row?.url));
      const toDraw = pages.filter(page => isHtml(page) && page.status < 400 && unsettled.has(pageUrl(page)) &&
        !drawnUrls.has(pageUrl(page))).slice(0, SCREEN_DRAW_LIMIT);
      if (toDraw.length) {
        const started = Date.now();
        const added = await drawLater(toDraw);
        screenDraw = { pages: toDraw.length, drawn: added.length, ms: Date.now() - started };
        if (added.length) {
          rendered = { ...rendered, ai_rendered: [...(rendered.ai_rendered ?? []), ...added] };
          evaluated = await runAllChecks(checkInput());
        }
      }
    }
    if (staticPreview) {
      const httpChecks = new Set(['http-status-ok', 'redirect-chain-clean', 'robots-allow-google',
        'robots-allow-naver', 'robots-allow-ai-search', 'robots-has-sitemap', 'canonical-consistent',
        'hreflang-valid', 'conversion-routes-present', 'https-secure']);
      evaluated.checks = evaluated.checks.map(row => {
        if (row.check_id === 'index-meta-noindex') {
          return {...row, status:'unknown', reason: ['noindex', 'noindex_in_sitemap'].includes(row.reason) ?
            'static_noindex_intent_unverified' : 'static_preview_no_live_evidence'};
        }
        if (row.check_id === 'internal-links-healthy') {
          const issues = row.evidence?.issues ?? [];
          const confirmed = issues.filter(issue =>
            (issue.reason === 'broken_link' && issue.status === 404) ||
            ['javascript_link', 'malformed_link'].includes(issue.reason));
          if (confirmed.length) return {...row, status:'fail', reason:confirmed[0].reason,
            evidence:{issues:confirmed, unverified_count: issues.length - confirmed.length}};
        } else if (!httpChecks.has(row.check_id)) return row;
        const {evidence, ...rest} = row;
        return {...rest, status: 'unknown', reason: 'static_preview_no_live_evidence'};
      });
    } else if (config.targetClass === 'preview' && ['127.0.0.1', 'localhost', '[::1]'].includes(URL.parse(url)?.hostname)) {
      evaluated.checks = evaluated.checks.map(row => {
        if (row.check_id !== 'https-secure') return row;
        const { evidence, ...rest } = row;
        return { ...rest, status: 'unknown', reason: 'not_applicable', applicable: false };
      });
    }
    stage('checks');
    const judgeMode = staticPreview ? 'none' : options.judge ?? (options.ai ? 'all' : options.emitJudgeQueue || options.judgeFile ? 'cluster' : config.judge);
    const outDir = await outputDirectory(cwd, local(options.out ?? options.outDir), url, created_at);
    const receipt = { schema_version: VERSION, run_id, status: 'ok', ship_readiness: null, planes: null,
      entry_gate: null, coverage: null, top_fixes: [], queue_paths: { judge: null, recheck: null },
      reports: { json: null, md: null, fixes: null, html: null }, judge_queue: null, recheck_queue: null, exit_code: 0 };
    if (screenDraw) receipt.screen_draw = screenDraw;
    const manifest = () => cas?.putRun({ run_id, created_at, mode, target_url: url, fetch_keys: [...fetchKeys],
      render_hashes: [...new Set((rendered?.rendered ?? []).map(row => row.decoded_sha256).filter(Boolean))],
      judgment_keys: [...judgmentKeys] });
    let judgeResults;
    let activeQueue = null;
    let activeJudgeFileData = null;
    let activeJudgeRendered = null;
    let recheckApplied = false;
    if (judgeMode !== 'none') {
      let judgeRendered = rendered?.ai_rendered?.length ? { ...rendered, rendered: [...rendered.rendered, ...rendered.ai_rendered] } : rendered;
      const queue = await buildJudgeQueue({ pages, rendered: judgeRendered, clusters: pageClusters, anomalies: evaluated.anomalies,
        siteChrome: evaluated.siteChrome, site_chrome_hash: evaluated.site_chrome_hash, siteFacts: evaluated.inferredFacts,
        config, judgeMode, cas: auditCas, aiSkip: evaluated.aiSkip });
      activeQueue = queue;
      activeJudgeRendered = judgeRendered;
      if (!options.judgeFile) {
        receipt.judge_queue = await writeJsonFile(join(outDir, 'judge-queue.json'), queue);
        receipt.queue_paths.judge = receipt.judge_queue;
      }
      if (options.emitJudgeQueue) {
        stage('judge_queue');
        receipt.timings_ms = timings;
        receipt.status = 'judge_queue';
        await manifest();
        return receipt;
      }
      let judgeFileData = options.judgeFile ? judgeInput(suppliedJudgments, server?.url) : undefined;
      activeJudgeFileData = judgeFileData;
      if (options.ai && !queue.batches.length && !queue.cached.length) receipt.ai_skipped = { reason: 'no_readable_pages', pages: pages.length };
      if (options.ai && queue.batches.length) {
        const runner = pickRunner(options.ai, options.env ?? process.env);
        if (!runner) throw new ConfigError(options.ai === 'auto'
          ? '--ai auto found no claude or codex command and no ANTHROPIC_API_KEY'
          : 'Unknown --ai runner');
        stage('judge_queue');
        judgeFileData = await runJudge({ queue, runner, env: options.env ?? process.env, ask: options.judgeAsk,
          onBatch: options.onJudgeBatch && ((batch, failed, outcome) => options.onJudgeBatch(batch, { lang, failed, outcome, total: queue.batches.length, runner })) });
        activeJudgeFileData = judgeFileData;
        receipt.ai_review = { runner, batches: queue.batches.length, entries: judgeFileData.entries.length,
          failures: judgeFileData.failures, ...(judgeFileData.stopped && { stopped: judgeFileData.stopped }) };
        if (!judgeFileData.stopped) {
          const drawnUrls = new Set((judgeRendered?.rendered ?? []).map(row => row?.url));
          const wanted = new Set(judgeFileData.entries.filter(absent).map(entry => entry.url));
          const toDraw = pages.filter(page => isHtml(page) && page.status < 400 && wanted.has(pageUrl(page)) && !drawnUrls.has(pageUrl(page)));
          if (toDraw.length && renderAllowed && rendered?.available) {
            const started = Date.now();
            const added = await drawLater(toDraw);
            judgeRendered = { ...(judgeRendered ?? rendered), rendered: [...(judgeRendered?.rendered ?? []), ...added] };
            activeJudgeRendered = judgeRendered;
            receipt.ai_review.absence_draw = { pages: toDraw.length, drawn: added.length, ms: Date.now() - started };
          }
          const { log, ...recheck } = await recheckAbsences({ judgeFileData, queue, runner, env: options.env ?? process.env, lang,
            ask: options.recheckAsk, bodies: fullBodies({ queue, pages, rendered: judgeRendered, siteChrome: evaluated.siteChrome }) });
          receipt.ai_review.absence_recheck = recheck;
          if (log?.length) await writeJsonFile(join(outDir, 'absence-recheck.json'), log);
        }
        await writeJsonFile(join(outDir, 'judgments.json'), judgeFileData);
        stage('ai_review');
      }
      if (suppliedRecheck && judgeFileData) {
        const bodies = fullBodies({ queue, pages, rendered: judgeRendered, siteChrome: evaluated.siteChrome });
        const applied = applyRecheckFile({
          recheckData: suppliedRecheck, judgeFileData, queue, bodies, checks: evaluated.checks,
          anomalies: evaluated.anomalies, pages, rendered: judgeRendered, lang, ephemeralOrigin: server?.url,
        });
        evaluated.checks = applied.checks;
        evaluated.anomalies = applied.anomalies;
        receipt.second_check = applied.secondCheckReceipt;
        recheckApplied = true;
      }
      if (judgeFileData && !options.emitRecheckQueue || queue.cached.length) {
        judgeResults = await applyJudgeFile({ queue, pages, cas: auditCas, judgeFileData: options.emitRecheckQueue ? undefined : judgeFileData });
        for (const entry of (options.emitRecheckQueue ? [] : judgeFileData?.entries ?? [])) {
          if (entry.reason !== 'absence_unverified') continue;
          evaluated.anomalies.push({ check_id: entry.unit_id, url: entry.url, normalized_url: entry.url, plane: 'plane2', severity: 'P2',
            status: 'unknown', reason: 'absence_unverified', review: true, review_note: 'absence_undrawn',
            ...(entry.unverified_reason && { review_why: String(entry.unverified_reason).slice(0, 300) }) });
        }
        for (const record of queue.cached) {
          if (judgeResults.some(row => row.url === record.url && row.unit_id === record.unit_id && row.status !== 'unknown')) {
            const page = pages.find(item => item.url === record.url);
            judgmentKeys.add(cas.judgmentKey({ ...queue, decoded_sha256: page.decoded_sha256 }));
          }
        }
      }
    }
    stage('judge_queue');
    if (suppliedRecheck && !recheckApplied) {
      const applied = applyRecheckFile({
        recheckData: suppliedRecheck, checks: evaluated.checks, anomalies: evaluated.anomalies,
        pages, rendered, lang, ephemeralOrigin: server?.url,
      });
      evaluated.checks = applied.checks;
      evaluated.anomalies = applied.anomalies;
      receipt.second_check = applied.secondCheckReceipt;
    }
    if (options.ai && !staticPreview) {
      const runner = pickRunner(options.ai, options.env ?? process.env);
      if (runner) {
        const second = await runSecondCheck({
          checks: evaluated.checks, anomalies: evaluated.anomalies, pages, rendered,
          lang, runner, env: options.env ?? process.env, ask: options.secondCheckAsk, site: url,
        });
        evaluated.checks = second.checks;
        evaluated.anomalies = second.anomalies;
        receipt.second_check = second.receipt;
        stage('second_check');
      }
    }
    const scores = scoreAudit({ checks: evaluated.checks, clusters: pageClusters, pages, judgeResults });
    if (staticPreview) scores.ship_readiness = 'blocked';
    const source = enrichSourceMap({ repoDir: config.repoDir, clusters: scores.clusters, pages,
      config: { ...config, cwd, inferredFacts: evaluated.inferredFacts }, includeSnippets: options.includeSnippets });
    let report = buildReportJson({ run_id, created_at, mode, target: { url, class: config.targetClass, lang, engines: config.engines, ...(staticPreview && {preview_source: 'static_files'}) },
      rendered, scores, pageClusters, pages, sieve_anomalies: evaluated.anomalies, judgeResults, checks: evaluated.checks,
      only: config.only, method: staticPreview ? 'static_file' : hasProxy ? 'proxy' : 'direct',
      sitemapCoverage: staticPreview ? {} : crawled.sitemapCoverage, seedPaths: config.seedPaths,
      sitebrew_handoff: config.sitebrewHandoff && { ...config.sitebrewHandoff, route_count: crawled.seedCount },
      dir: config.dir, cwd, repoDir: config.repoDir, ...source });
    const entryGate = staticPreview ? null : detectEntryGate(pages[0], rendered?.rendered?.find(record => record.url === pages[0]?.url));
    if (entryGate) Object.assign(report, { entry_gate: entryGate, ship_readiness: 'blocked' });
    if (!staticPreview && !entryGate) report.contact_paths = contactPathsOf(pages, report.search_exclusions, rendered);
    const firstThree = entryGate ? [] : problemsOf(report).slice(0, 3);
    if (firstThree.length && scores.planes.plane1_technical.score != null) {
      const fixedRows = new Map(firstThree.map(problem => [problem.check_id, new Set(problem.affected_urls)]));
      const fixedChecks = evaluated.checks.map(row => row.status === 'fail' &&
        fixedRows.get(row.check_id)?.has(normalizeUrl(row.normalized_url ?? row.url)) ? { ...row, status: 'pass' } : row);
      const after = scoreAudit({ checks: fixedChecks, clusters: pageClusters, pages, judgeResults }).planes.plane1_technical.score;
      if (after > scores.planes.plane1_technical.score) {
        report.if_fixed = { problems: firstThree.map(problem => problem.check_id), technical_score: after };
      }
    }
    if (receipt.ai_review) report.ai_review = { ...receipt.ai_review, note: aiReviewFailureNote(receipt.ai_review, lang) };
    if (receipt.ai_skipped) report.ai_skipped = receipt.ai_skipped;
    if (receipt.second_check) report.second_check = receipt.second_check;
    if (receipt.screen_draw) report.screen_draw = receipt.screen_draw;
    if (options.vs) report.competitor = await runCompetitorBenchmark({ competitorUrl: options.vs,
      primaryReport: report, transport: options.competitorTransport, resolve: options.competitorResolve ?? options.resolve, cas,
      timeoutMs: config.timeoutMs, maxRenderPages: options.noRender || options.render === false ? 0 : 3 });
    const gate = mode === 'ci' || options.failOn !== undefined ?
      evaluateCiGate({ report, baseline, failOn: options.failOn ?? (baseline ? 'regression' : 'p0') }) : null;
    if (staticPreview) report = redactStaticOrigin(report, staticPreview.url);
    const previousReport = previous && staticPreview && previous.target?.preview_source === 'static_files' &&
      URL.parse(previous.target.url)?.hostname === '127.0.0.1' ? redactStaticOrigin(previous, new URL(previous.target.url).origin) :
      previous && previousPreviewOrigin(previous, server?.url);
    report.diff = previous ? compareReports(previousReport, report) : gate?.diff ?? null;
    const [json, md, fixes, html] = await Promise.all([
      writeReportJson(outDir, report), writeReportMarkdown(outDir, report, { lang }),
      writeFixesMarkdown(outDir, report, { lang }), writeReportHtml(outDir, report, { lang, visuals: options.visuals }),
    ]);
    if (options.emitRecheckQueue) {
      const reportSha256 = sha256(await readFile(json, 'utf8'));
      const bodies = activeJudgeFileData
        ? fullBodies({ queue: activeQueue, pages, rendered: activeJudgeRendered ?? rendered, siteChrome: evaluated.siteChrome })
        : new Map();
      const recheckQueue = buildRecheckQueue({
        reportSha256, pages, rendered: activeJudgeRendered ?? rendered, checks: evaluated.checks,
        judgeFileData: activeJudgeFileData, queue: activeQueue, bodies, lang,
      });
      receipt.recheck_queue = await writeJsonFile(join(outDir, 'recheck-queue.json'), recheckQueue);
    }
    await manifest();
    stage('reports');
    timings.total = Object.entries(timings).reduce((sum, [name, ms]) => name === 'field_data' ? sum : sum + ms, 0);
    const timingsPath = await writeJsonFile(join(outDir, 'timings.json'), timings);
    if (options.updateBaseline && (!gate || gate.ok)) await updateBaseline(baselinePath, report);
    const coverage = {
      plane1: report.planes?.plane1_technical?.coverage ?? 0,
      plane2: report.planes?.plane2_semantic?.coverage ?? 0,
      plane3: report.planes?.plane3_field?.coverage ?? 0,
    };
    const top_fixes = firstThree.slice(0, 3).map(problem => {
      const file = problem.candidate_files?.[0];
      const loc = file ? `${file.path}:${file.line}` : (problem.fix_spec?.layer ?? 'page');
      const action = String(problem[lang === 'ko' ? 'summary_ko' : 'summary_en'] ?? problem.check_id).replace(/\s+/g, ' ').slice(0, 92);
      const verify = problem.fix_spec?.verify_cmd ? `Verify: ${problem.fix_spec.verify_cmd}` : 'Verify: optbrew compare --before <prev> --after <next>';
      return {
        check_id: problem.check_id,
        severity: problem.severity,
        pages: problem.affected_urls?.length ?? 1,
        craft_remediation: `Fix (${loc}): ${action}\n${verify}`,
      };
    });
    const queue_paths = {
      judge: receipt.judge_queue ?? null,
      recheck: receipt.recheck_queue ?? null,
    };
    return {
      ...receipt,
      status: gate && !gate.ok ? 'gate_failed' : 'ok',
      ship_readiness: report.ship_readiness,
      entry_gate: entryGate ?? null,
      coverage,
      top_fixes,
      queue_paths,
      planes: report.planes,
      timings_ms: timings,
      timings: timingsPath,
      reports: { json, md, fixes, html },
      exit_code: gate?.exit_code ?? 0,
    };
  } finally {
    try { await sharedBrowser?.close(); } finally { await server?.close(); }
  }
}
