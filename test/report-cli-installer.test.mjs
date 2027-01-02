import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { runInNewContext } from 'node:vm';
import { main } from '../lib/cli.mjs';
import { doctor, install, uninstall } from '../lib/installer.mjs';
import { CHECK_CATALOG } from '../src/checks/index.mjs';
import { clusterPages } from '../src/cluster.mjs';
import { VERSION } from '../src/config.mjs';
import { messages as en } from '../src/i18n/en.mjs';
import { messages as ko } from '../src/i18n/ko.mjs';
import { readReportInput, runAuditPipeline } from '../src/pipeline.mjs';
import { VIEWER_SCRIPT, cspHeaderForScript, renderReportHtml } from '../src/report/html.mjs';
import { buildReportJson } from '../src/report/json.mjs';
import { renderFixesMarkdown, renderReportMarkdown } from '../src/report/md.mjs';
import { renderTerminalSummary } from '../src/report/terminal.mjs';
import { scoreAudit } from '../src/score.mjs';

const json = async path => JSON.parse(await readFile(path, 'utf8'));
const payload = '</script><script>alert(1)</script>';
const targetText = 'RAW-TARGET-ONLY [click](https://bad.invalid) ![image](https://bad.invalid)\n```html\n' + payload;
const targetUrl = 'https://audit.example/';
const sampleQuote = 'Verified clinic information';
const live = '<!doctype html><html lang="ko"><head><title>감사 자료</title><meta name="robots" content="noindex">' +
  '<meta name="description" content="' + 'A clear page description. '.repeat(4) + '"></head><body><main><h1>' +
  sampleQuote + '</h1><p>' + Array.from({ length: 40 }, (_, i) => 'Information for readers ' + i + '.').join(' ') +
  '</p></main></body></html>';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'optbrew-track-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 30 }));
  return realpath(root);
}

async function cli(argv, options) {
  let stdout = '', stderr = '';
  const code = await main(argv, {
    ...options, stdout: { write: text => { stdout += text; } },
    stderr: { write: text => { stderr += text; } },
  });
  return { code, stdout, stderr };
}

const resolvePublic = async () => ['1.1.1.1'];
function siteTransport(host, respond, kind = 'direct') {
  return { kind, timeoutMs: 1000, maxRedirects: 3, async request(url, peer) {
    assert.equal(url.hostname, host);
    assert.equal(peer.address, '1.1.1.1');
    const [status, body, type] = respond(url.pathname);
    return { status, headers: { 'content-type': type ?? 'text/plain' }, body: Buffer.from(body) };
  } };
}

function sampleReport() {
  const pages = [{ url: targetUrl, status: 200, renderedChars: 12,
    html: '<html><head><title>' + 'G'.repeat(90) + '</title><meta name="description" content="' + 'D'.repeat(200) +
      '"><meta property="og:title" content="' + 'N'.repeat(80) + '"><meta property="og:image" content="javascript:alert(1)">' +
      '<meta property="og:url" content="javascript:alert(1)"></head><main><h1>Visible</h1><p>' + 'T'.repeat(6000) + '</p></main></html>',
  }];
  const pageClusters = clusterPages(pages);
  const scores = scoreAudit({ pages, clusters: pageClusters, checks: [
    { check_id: 'index-meta-noindex', status: 'fail', url: targetUrl, severity: 'P0', applicable: true },
  ] });
  const report = buildReportJson({ target: { url: targetUrl, class: 'production', lang: 'en', engines: ['google'] },
    repoDir: '.', scores, pages, pageClusters, sieve_anomalies: [{ reason: 'fixture', url: targetText }],
    competitor: { url: 'https://rival.example/', status: 'ok', planes: scores.planes, page_count: 1,
      gaps: { plane1_delta: 0, checks: [{ check_id: 'index-meta-noindex', primary_affected: 1, competitor_affected: 1 }] } },
    diff: { plane1_delta: 10, common_urls: [targetUrl], new_p0_count: 0, new_p1_count: 0,
      resolved_clusters: ['x|index-meta-noindex'], new_clusters: [], persisting_clusters: [], regression: false },
  });
  report.clusters[0].fix_spec.candidate_files = [{ path: 'src/app/[slug]/page.tsx', line: 18, confidence: 'candidate' }];
  report.clusters[0].summary_en = targetText;
  report.clusters[0].summary_ko = '한국어 수정 안내';
  report.pages[0].previews.google_serp.description = payload + '&\u2028\u2029';
  return report;
}

function viewerHarness(data) {
  class Element {
    constructor(tag) { this.tag = tag; this.children = []; this.events = {}; this.attributes = {}; }
    append(...nodes) { this.children.push(...nodes); }
    replaceChildren(...nodes) { this.children = nodes; }
    setAttribute(name, value) { this.attributes[name] = value; }
    removeAttribute(name) { delete this.attributes[name]; }
    hasAttribute(name) { return Object.hasOwn(this.attributes, name); }
    addEventListener(name, action) { this.events[name] = action; }
    focus() {}
    select() {}
  }
  const root = new Element('div');
  const copied = [];
  const document = {
    documentElement: {}, createElement: name => new Element(name),
    getElementById: name => name === 'optbrew-data' ? { textContent: data } : root,
  };
  runInNewContext(VIEWER_SCRIPT, { document, URL, navigator: { clipboard: { writeText: async text => copied.push(text) } } });
  const descendants = node => [node, ...node.children.flatMap(descendants)];
  const nodes = () => descendants(root);
  const find = (tag, label) => {
    const result = nodes().find(node => node.tag === tag && (label === undefined || node.textContent === label));
    assert.ok(result, tag + ' ' + label);
    return result;
  };
  return { copied, document, find, nodes, click: label => find('button', label).events.click() };
}

test('owner report groups observed broken destinations without changing technical priority or sharing private routes', async () => {
  const origin = 'https://static-preview.invalid';
  const pages = ['/', '/details.html'].map(path => ({url: origin + path, status: 200,
    html: '<html><a href="/checkout.html?key=private-value">Buy now</a></html>'}));
  const pageClusters = clusterPages(pages);
  const checks = [
    {check_id:'index-meta-noindex',status:'fail',url:pages[1].url,severity:'P0',applicable:true},
    ...pages.map(page=>({check_id:'internal-links-healthy',status:'fail',url:page.url,severity:'P1',applicable:true,
      evidence:{issues:[{reason:'broken_link',href:origin+'/checkout.html?key=private-value',status:404}]}})),
  ];
  const report = buildReportJson({target:{url:origin+'/',class:'preview',preview_source:'static_files',lang:'en',engines:['google']},
    scores:scoreAudit({pages,clusters:pageClusters,checks}),pages,pageClusters,checks,sieve_anomalies:[]});
  assert.equal(report.private_broken_links.length,1);
  assert.deepEqual(report.private_broken_links[0],{destination_path:'/checkout.html',status:404,
    source_count:2,sources:[{page_path:'/',labels:['Buy now']},{page_path:'/details.html',labels:['Buy now']}]});
  assert.equal(report.clusters.find(row=>row.check_id==='index-meta-noindex').severity,'P0');
  const html=renderReportHtml(report);
  const data=html.match(/<script id="optbrew-data" type="application\/json">([\s\S]*?)<\/script>/)[1];
  const viewer=viewerHarness(data);
  assert.ok(viewer.find('h2','Check inquiry and purchase link destinations'));
  assert.ok(viewer.find('h2','Highest technical priority'));
  assert.ok(viewer.find('strong','/checkout.html · File resolution 404'));
  assert.ok(viewer.find('span','/details.html — Buy now'));
  assert.ok(!viewer.nodes().some(node=>node.href?.includes('static-preview.invalid')));
  assert.ok(viewer.find('p','This does not establish actual inquiry or payment failure, or lost sales.'));
  assert.match(renderFixesMarkdown(report), /File resolution 404/);
  const newReportMd=renderReportMarkdown(report);
  const newFixMd=renderFixesMarkdown(report);
  assert.match(newReportMd,/Scores describe measured checks, not sales/);
  assert.match(newReportMd,/Diagnostic score .*\/100/);
  assert.match(newReportMd,/checks assessed/);
  assert.match(newReportMd,/Local static build \(not a live website address\)/);
  assert.match(newReportMd,/Page number and address map/);
  assert.match(newReportMd,/Page 2 — `\/details\.html`/);
  assert.doesNotMatch(newReportMd,/static-preview\.invalid|static&#45;preview|Runtime or CMS|&#46;|&#58;/);
  assert.doesNotMatch(newFixMd,/static-preview\.invalid|static&#45;preview|Runtime or CMS|&#46;|&#58;/);
  // Ensure the grouped list retains IDs rather than flattening the actual fix evidence.
  const linkFixes=report.clusters.filter(fix=>fix.check_id==='internal-links-healthy');
  for(const fix of linkFixes) assert.ok(newFixMd.includes(fix.id));
  assert.ok(viewer.find('summary','Page number and address map'));
  assert.ok(viewer.find('span','Page 2 — '));
  const koMd=renderReportMarkdown(report,{lang:'ko'});
  assert.doesNotMatch(koMd,/Plane [123]|런타임 또는 CMS|static&#45;preview/);
  assert.match(koMd,/진단 점수 .*\/100/);
});

test('report data, exact CSP bytes, interactive panels, safe copy, Markdown and noscript', async () => {
  const report = sampleReport();
  for (const messages of [ko, en]) {
    for (const check of Object.keys(CHECK_CATALOG)) assert.equal(messages.checks[check].length, 2);
  }
  const html = renderReportHtml(report);
  const scripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 2);
  assert.equal(scripts[0][1], ' id="optbrew-data" type="application/json"');
  assert.equal(scripts[1][2], VIEWER_SCRIPT);
  const hash = createHash('sha256').update(scripts[1][2]).digest('base64');
  assert.equal(cspHeaderForScript(), "default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-" + hash +
    "'; img-src data:; form-action 'none'; base-uri 'none'");
  assert.ok(html.includes('content="' + cspHeaderForScript() + '"'));
  assert.doesNotMatch(html, /script-src[^;]*unsafe-inline/);
  assert.doesNotMatch(VIEWER_SCRIPT, /\r|\uFEFF|\b(?:innerHTML|outerHTML|insertAdjacentHTML|eval)\b|document\.write/);
  assert.ok(scripts[0][2].includes('\\u003c/script\\u003e\\u003cscript\\u003ealert(1)\\u003c/script\\u003e'));
  assert.ok(scripts[0][2].includes('\\u0026\\u2028\\u2029'));
  // The page carries the report with fix records merged into one card per problem (check).
  const embedded = JSON.parse(scripts[0][2]).report;
  const { problem_changes: changes, notes, ...rawDiff } = embedded.diff;
  assert.deepEqual({ ...embedded, clusters: report.clusters, diff: rawDiff }, report);
  // The compare tab counts problems like the terminal and compare.md, not raw template|check keys.
  assert.deepEqual(changes, { fixed: ['index-meta-noindex'], added: [], left: [] });
  assert.deepEqual(notes, { ko: [], en: [] });
  assert.equal(embedded.clusters.length, new Set(report.clusters.map(fix => fix.check_id)).size);
  assert.match(html.match(/<noscript>([\s\S]*?)<\/noscript>/)[1], /Result · Urgent finding[\s\S]*Technical &amp; structural checks[\s\S]*&lt;script&gt;/);
  const previews = report.pages[0].previews;
  assert.equal(previews.google_serp.title.length, 60);
  assert.equal(previews.naver_serp.title.length, 38);
  assert.equal(previews.naver_serp.description.length, 110);
  assert.equal(previews.og_card.title.length, 45);
  assert.equal(previews.og_card.description.length, 80);
  assert.equal(previews.ai_markdown.split('\n\n[')[0].length, 4000);

  const view = viewerHarness(scripts[0][2]);
  await view.click(en.copy);
  assert.deepEqual(view.copied, ['Fix optbrew finding fix-1 (index-meta-noindex) at src/app/[slug]/page.tsx:18. Verify with: ' +
    'optbrew preview http://localhost:3000 --only technical']);
  assert.doesNotMatch(view.copied[0], /RAW-TARGET-ONLY|audit\.example|alert/);
  const search = view.find('input');
  search.value = 'not present';
  search.events.input();
  assert.ok(view.find('p', en.noFindings));
  search.value = 'index-meta';
  search.events.input();
  assert.ok(view.find('h3', en.checks['index-meta-noindex'][0]));
  const select = view.find('select');
  select.value = 'P2';
  select.events.change();
  assert.ok(view.find('p', en.noFindings));
  select.value = '';
  select.events.change();
  view.click('← KO / EN');
  assert.equal(view.document.documentElement.lang, 'ko');
  assert.ok(view.find('p', '한국어 수정 안내'));
  view.click(ko.preview);
  for (const tab of ['google_serp', 'naver_serp', 'og_card', 'ai_markdown']) {
    view.click(ko[tab]);
    assert.ok(view.find('article'));
    assert.ok(!view.nodes().some(node => node.href?.startsWith('javascript:') || node.src?.startsWith('javascript:')));
  }
  assert.ok(view.find('p', ko.loss));
  view.click(ko.competitor);
  assert.ok(view.find('td', '0'));
  view.click(ko.compare);
  assert.ok(view.find('summary', ko.resolved_clusters + ' (1)'));
  assert.ok(view.find('span', ko.checks['index-meta-noindex'][0]));
  assert.ok(!view.nodes().some(node => node.textContent === 'x|index-meta-noindex'));
  // A run with --only checks part of the list shows no score, as the terminal and report.md do.
  const partial = renderReportHtml({ ...report, comparison_profile: { ...report.comparison_profile, lens: 'technical' } }, { lang: 'ko' });
  assert.match(partial, /일부 검사\(기술\)만 했습니다/);
  const partialData = JSON.parse(partial.match(/id="optbrew-data" type="application\/json">([\s\S]*?)<\/script>/)[1]).report;
  assert.ok(Object.values(partialData.planes).every(plane => plane.score === null));
  for (const status of ['blocked', 'error']) {
    const blocked = viewerHarness(JSON.stringify({ report: { ...report,
      competitor: { status, reason: 'robots_disallowed', planes: null } }, translations: { en, ko }, initialLang: 'en' }));
    blocked.click(en.competitor);
    assert.ok(blocked.find('p', 'Reason · Blocked by robots.txt'));
  }

  report.clusters[0].affected_urls = [
    'https://audit.example/[sample]?a=1&b=2',
    ...Array.from({ length: 5 }, (_, i) => 'https://audit.example/sample-' + (i + 2)),
  ];
  report.sieve_anomalies.push(
    { reason: 'inferred_conflict', url: targetUrl, evidence: { field: 'name', observed: '[old]', expected: '<new>' } },
    { reason: 'rendered_content_collapsed', url: targetUrl, evidence: { rawChars: 600, renderedChars: 0 } },
  );
  const reportMarkdown = renderReportMarkdown(report);
  const fixesMarkdown = renderFixesMarkdown(report);
  const escapedSample = 'https&#58;//audit.example/\\[sample\\]?a=1\\&b=2';
  for (const markdown of [reportMarkdown, fixesMarkdown]) {
    assert.ok(markdown.includes('RAW'));
    assert.doesNotMatch(markdown, /\[click\]\(|!\[image\]|```|<script>/);
    assert.match(markdown, /\\\[click\\\]/);
    assert.ok(markdown.includes(escapedSample));
  }
  // fixes.md keeps the fix record id for agents; report.md names the problem only.
  assert.match(fixesMarkdown, /`fix-1` · `index-meta-noindex`/);
  assert.match(reportMarkdown, /sample-3` \(\+3\)\)/);
  assert.doesNotMatch(reportMarkdown, /sample-4/);
  assert.ok(reportMarkdown.includes('name: \\[old\\] \\!= \\<new\\>'));
  assert.ok(reportMarkdown.includes('600 -\\> 0'));
  assert.ok(fixesMarkdown.includes('- Pages with this problem (6)\n  - ' + escapedSample));
  assert.match(fixesMarkdown, /sample-5`\n  - \.\.\. \(\+1\)/);
  assert.doesNotMatch(fixesMarkdown, /sample-6/);

  const dashboardReport = sampleReport();
  dashboardReport.render.pages_rendered = 1;
  dashboardReport.render.lab_cwv = { lcp_ms: 1234.6, cls: 0.125 };
  dashboardReport.clusters[0].fix_spec.verify_cmd = 'optbrew preview --dir dist --only technical';
  dashboardReport.suggested_config = { url: targetUrl, inferred_facts: { name: 'Alpha' }, questions: ['Who?</script>'] };
  dashboardReport.semantic_judgments = [{ url: targetUrl, cluster_id: 'c1', unit_id: 'claim_support', status: 'partial',
    quote: payload, reason: 'Static body lacks schedule' }];
  dashboardReport.field_telemetry = { cwv: { status: 'pass', source: 'crux', lcp_ms: 1900, inp_ms: 120, cls: 0.04 },
    owner_exports: [{ source: 'gsc', status: 'pass', from: '2026-11-01', to: '2026-11-28', clicks: 37, impressions: 434, ctr: 37 / 434 }] };
  const unsafeUrl = 'javascript:<svg onload=alert(1)>';
  const escapedUrl = 'https://audit.example/<svg>?a="test"&b=2';
  dashboardReport.clusters[0].affected_urls = [escapedUrl, unsafeUrl,
    ...Array.from({ length: 19 }, (_, i) => targetUrl + i)];
  const dashboardHtml = renderReportHtml(dashboardReport);
  const dashboardData = dashboardHtml.match(/<script id="optbrew-data" type="application\/json">([\s\S]*?)<\/script>/)[1];
  assert.ok(dashboardData.includes('\\u003csvg\\u003e?a=\\"test\\"\\u0026b=2'));
  const dashboard = viewerHarness(dashboardData);
  const main = dashboard.find('main');
  assert.equal(main.attributes['data-theme'], 'light');
  dashboard.click('Dark');
  assert.equal(main.attributes['data-theme'], 'dark');
  dashboard.click('Light');
  assert.equal(main.attributes['data-theme'], 'light');
  const scoreLedger = dashboard.nodes().find(node => node.className === 'score-ledger');
  assert.deepEqual(scoreLedger?.children.map(column => column.className), ['score-col', 'score-col', 'score-col']);
  assert.match(dashboardHtml, /\.score-ledger \{ border-top: 2px solid var\(--rule-strong\)/);

  const telemetry = dashboard.nodes().find(node => node.className === 'telemetry');
  assert.ok(telemetry);
  assert.deepEqual(telemetry.children.map(metric => [
    metric.children[0].children[0].textContent,
    metric.children[1].textContent,
    metric.children[2]?.textContent ?? null,
  ]), [
    ['Crawled pages', '1', null], ['Template clusters', '1', null], ['Chrome rendered', '1', null],
    ['Lab LCP', '1235 ms', '≤2.5s Good'], ['Lab CLS', '0.13', '0.10–0.25 Needs work'],
    ['P0 fails', '1', 'Check now'], ['P1 fails', '0', 'None found'],
  ]);
  const helpDots = dashboard.nodes().filter(node => node.className === 'help-dot');
  assert.ok(helpDots.length >= 10);
  helpDots[0].events.click();
  const termPop = dashboard.nodes().find(node => node.className === 'term-popover');
  assert.equal(termPop.hasAttribute('hidden'), false);
  assert.ok(termPop.children[1].children.length === 4);
  dashboard.click(en.close);
  assert.equal(termPop.hasAttribute('hidden'), true);
  const tourBtn = dashboard.find('button', en.startTour);
  const tourNudge = dashboard.nodes().find(node => node.className === 'tour-nudge');
  const tourLayer = dashboard.nodes().find(node => node.className === 'tour-layer');
  assert.ok(tourBtn && tourNudge && tourLayer);
  assert.equal(tourLayer.hasAttribute('hidden'), true);
  tourBtn.events.click();
  assert.equal(tourLayer.hasAttribute('hidden'), false);
  assert.ok(dashboard.find('h3', en.tourSteps[0].title));
  dashboard.click(en.next);
  assert.ok(dashboard.find('h3', en.tourSteps[1].title));
  dashboard.click(en.close);
  assert.equal(tourLayer.hasAttribute('hidden'), true);
  assert.ok(dashboard.find('h2','Start here if this is your first report'));
  assert.equal(dashboard.nodes().filter(node=>node.className==='operator-start-action').length,3);
  assert.equal(dashboard.nodes().filter(node => node.className === 'glossary-row').length, Object.keys(en.glossary).length);
  const drawer = dashboard.nodes().find(node => node.tag === 'details' && node.className === 'url-drawer');
  assert.ok(drawer);
  const [summary, urls] = drawer.children;
  assert.equal(summary.textContent, 'Affected pages (21)');
  assert.equal(urls.children.length, 21);
  assert.equal(urls.children[0].children[0].tag, 'a');
  assert.equal(urls.children[0].children[0].textContent, escapedUrl);
  assert.equal(urls.children[0].children[0].href, new URL(escapedUrl).href);
  assert.equal(urls.children[1].children[0].tag, 'span');
  assert.equal(urls.children[1].children[0].textContent, unsafeUrl);
  assert.equal(urls.children[1].children[0].href, undefined);
  assert.equal(urls.children.at(-1).textContent, '+1 more');
  await dashboard.click(en.copy);
  assert.match(dashboard.copied[0], /optbrew preview --dir dist --only technical$/);
  dashboard.click(en.evidence);
  assert.ok(dashboard.find('td', '2026-11-01 ~ 2026-11-28'));
  assert.ok(dashboard.find('td', payload));
  const dashboardMd = renderReportMarkdown(dashboardReport);
  assert.match(dashboardMd, /GSC · 2026-11-01 \\~ 2026-11-28 · Clicks 37 · Impressions 434/);
  assert.match(dashboardMd, /Suggested optbrew\.config\.json/);
  assert.doesNotMatch(dashboardMd, /<script>/);

  const unsafePromptReport = sampleReport();
  unsafePromptReport.clusters[0].fix_spec.verify_cmd = 'optbrew audit --only technical; rm -rf /';
  const unsafeView = viewerHarness(renderReportHtml(unsafePromptReport).match(/<script id="optbrew-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(unsafeView.nodes().some(node => node.tag === 'button' && node.textContent === en.copy), false);

  const remoteBuild = buildReportJson({ target: { url: targetUrl, class: 'production', lang: 'en', engines: ['google'] },
    scores: scoreAudit({ pages: [{ url: targetUrl, status: 200, html: '<title>A</title>' }],
      checks: [
        { check_id: 'index-meta-noindex', status: 'fail', url: targetUrl, severity: 'P0', applicable: true },
        { check_id: 'field-cwv-vitals', plane: 'plane3', status: 'unknown', reason: 'field_data_unavailable', url: targetUrl, applicable: true },
      ] }),
    pages: [{ url: targetUrl, status: 200, html: '<title>A</title>' }],
    pageClusters: clusterPages([{ url: targetUrl, status: 200, html: '<title>A</title>' }]),
    checks: [{ check_id: 'field-cwv-vitals', plane: 'plane3', status: 'unknown', reason: 'field_data_unavailable', url: targetUrl, applicable: true }],
    judgeResults: [
      { url: targetUrl, unit_id: 'answer_clarity', status: 'pass', quote: 'A' },
      { url: targetUrl + 'b', unit_id: 'answer_clarity', status: 'unknown', reason: 'skipped_by_cluster' },
    ],
  });
  assert.equal(remoteBuild.clusters[0].fix_spec.verify_cmd, 'optbrew audit https://audit.example/ --only technical');
  assert.equal(remoteBuild.field_telemetry.cwv.reason, 'field_data_unavailable');
  assert.deepEqual(remoteBuild.semantic_summary, {
    judged_pages: 1, skipped_cluster_pages: 1, skipped_cluster_units: 1,
    thin_pages: 0, quote_mismatch_units: 0, unjudged_units: 0,
  });
  const koMd = renderReportMarkdown(remoteBuild, { lang: 'ko' });
  assert.match(koMd, /실사용 Core Web Vitals 데이터 없음/);
  assert.match(koMd, /클러스터 대표 페이지만 판정/);
});

test('preview directory produces four reports, evidence manifest, queue-only receipt and verified judge results', async t => {
  const cwd = await fixture(t);
  const build = join(cwd, 'build');
  await mkdir(build);
  await writeFile(join(build, 'index.html'), live);
  await writeFile(join(cwd, 'layout.html'), '<meta name="robots" content="noindex">');
  const competitorTransport = siteTransport('rival.example', pathname => pathname === '/robots.txt' ?
    [200, 'User-agent: *\nDisallow: /'] : [500, 'Unexpected']);
  const common = { cwd, mode: 'preview', dir: build, repo: cwd, noRender: true, timeoutMs: 2000 };
  const initial = await runAuditPipeline({ ...common, out: 'first', vs: 'https://rival.example/',
    competitorResolve: resolvePublic, competitorTransport });
  assert.equal(initial.exit_code, 0);
  const report = await json(initial.reports.json);
  assert.equal(report.target.lang, 'ko');
  assert.ok(report.target.engines.includes('naver'));
  assert.equal(report.target.class, 'preview');
  assert.equal(report.competitor.status, 'blocked');
  assert.equal(report.planes.plane2_semantic.score, null);
  assert.ok(report.clusters.some(fix => fix.fix_spec.candidate_files.some(file => file.path === 'layout.html')));
  assert.ok(Object.values(initial.reports).every(existsSync));
  const run = await json(join(cwd, '.optbrew', 'runs', report.run_id + '.json'));
  assert.equal(run.target_url, report.target.url);
  assert.equal(run.fetch_keys.length, 3);
  await assert.rejects(fetch(report.target.url, { signal: AbortSignal.timeout(1000) }));

  const emitted = await cli(['preview', '--dir', 'build', '--repo', '.', '--no-render', '--emit-judge-queue',
    '--judge', 'all', '--out', 'queue', '--json'], { cwd });
  assert.equal(emitted.code, 0, emitted.stderr);
  const queueReceipt = JSON.parse(emitted.stdout);
  const queue = await json(queueReceipt.queue_paths.judge);
  assert.ok(!existsSync(join(cwd, 'queue', 'report.html')));
  const pending = queue.batches[0].pages[0];
  assert.ok(pending.text_utf8.includes(sampleQuote));
  await writeFile(join(cwd, 'judgments.json'), JSON.stringify({ eval_version: queue.eval_version, entries: [{
    url: pending.url, evidence_sha256: pending.evidence_sha256, unit_id: 'answer_clarity', verdict: 'pass', quote: sampleQuote,
  }] }));
  const judged = await cli(['preview', '--dir', 'build', '--repo', '.', '--no-render', '--judge-file', 'judgments.json',
    '--diff', initial.reports.json, '--out', 'judged', '--json'], { cwd });
  assert.equal(judged.code, 0, judged.stderr);
  const judgedReceipt = JSON.parse(judged.stdout);
  const after = await json(judgedReceipt.reports.json);
  assert.equal(after.planes.plane2_semantic.score, 100);
  assert.equal(after.planes.plane2_semantic.coverage, 25);
  assert.deepEqual(after.diff.common_urls, [after.target.url]);
  assert.equal((await json(join(cwd, '.optbrew', 'runs', after.run_id + '.json'))).judgment_keys.length, 1);
});

test('preview CLI uses an explicit Sitebrew directory or file and discovers it from cwd', async t => {
  const cwd = await fixture(t);
  const repo = join(cwd, 'project');
  const build = join(repo, 'build');
  const info = join(repo, '.sitebrew');
  const manifest = join(info, 'project.json');
  await mkdir(build, { recursive: true });
  await mkdir(info);
  for (const name of ['index.html', 'pricing.html', 'extra.html']) await writeFile(join(build, name), live);
  await writeFile(manifest, JSON.stringify({ schemaVersion: '1.0.0', handoff: { optbrew: {
    siteDir: './build', locale: 'en', locales: ['en', 'ko'], routes: ['/', '/pricing#top', '/pricing?utm_source=fixture',
      '/extra?b=2&a=1', '//localhost:9/external', '/\\localhost:9/external', 'https://outside.example/', 'relative', 3],
    brandEntity: { name: 'Example <Clinic>', archetypePreset: 'local' }, verifiedFacts: { founded: '1994' },
    readyForAudit: false, truthGatePassed: false,
  } } }));
  const args = ['preview', '--no-render', '--pages', '3', '--json'];
  const executable = fileURLToPath(new URL('../bin/optbrew.mjs', import.meta.url));
  const file = await promisify(execFile)(process.execPath, [executable, ...args, '--sitebrew', manifest, '--out', 'file'], { cwd });
  const receipt = JSON.parse(file.stdout);
  const report = await readReportInput(receipt.reports.json);
  const { url } = report.target;
  assert.equal(report.target.lang, 'en');
  assert.deepEqual(report.normalized_urls, [url, url + 'extra?a=1&b=2', url + 'pricing']);
  assert.deepEqual(report.sitebrew_handoff, { brandEntity: { name: 'Example <Clinic>', archetypePreset: 'local' },
    verifiedFacts: { founded: '1994' }, locale: 'en', locales: ['en', 'ko'], route_count: 3,
    readyForAudit: false, truthGatePassed: false, warnings: [
      { severity: 'warning', code: 'sitebrew_not_ready_for_audit' },
      { severity: 'warning', code: 'sitebrew_truth_gate_not_passed' },
    ] });
  const md = await readFile(receipt.reports.md, 'utf8');
  const html = await readFile(receipt.reports.html, 'utf8');
  for (const warning of report.sitebrew_handoff.warnings) {
    assert.ok(md.includes(en.sitebrew[warning.code]));
    assert.ok(html.match(/<noscript>.*?<\/noscript>/s)[0].includes(en.sitebrew[warning.code]));
  }
  assert.ok(md.includes('Example \\<Clinic\\>'));
  assert.ok(html.includes('Example &lt;Clinic&gt;'));
  const previous = join(cwd, 'legacy-report.json');
  await writeFile(previous, JSON.stringify({ ...report, schema_version: '1.0.0' }));
  await assert.rejects(readReportInput(previous), /Invalid Optbrew report or baseline/);
  for (const [runCwd, flags] of [[cwd, ['--sitebrew', 'project']], [cwd, ['--repo', 'project']], [repo, []]]) {
    const run = await cli([...args, ...flags], { cwd: runCwd });
    assert.equal(run.code, 0, run.stderr);
    assert.equal((await json(JSON.parse(run.stdout).reports.json)).sitebrew_handoff.route_count, 3);
  }
  const direct = await cli([...args, '--dir', 'build', '--lang', 'ko', '--no-repo'], { cwd: repo });
  assert.equal(direct.code, 0, direct.stderr);
  const directReport = await json(JSON.parse(direct.stdout).reports.json);
  assert.equal(directReport.target.lang, 'ko');
  assert.equal(directReport.sitebrew_handoff, undefined);
  assert.equal(directReport.normalized_urls.length, 1);
});

test('public CLI modes discover Sitebrew and preserve explicit target, repo config and path exclusions', async t => {
  const cwd = await fixture(t);
  const repo = join(cwd, 'repo');
  const info = join(repo, '.sitebrew');
  await mkdir(info, { recursive: true });
  await writeFile(join(info, 'project.json'), JSON.stringify({ handoff: { optbrew: {
    siteUrl: targetUrl, siteDir: '..', locale: 'ko', routes: ['/discovered', '/private'],
  } } }));
  const content = live.replace('<meta name="robots" content="noindex">', '');
  const options = host => ({ cwd, env: {}, resolve: resolvePublic, transport: siteTransport(host, pathname =>
    pathname === '/robots.txt' ? [200, 'User-agent: *\nAllow: /'] :
      pathname === '/sitemap.xml' ? [404, ''] : [200, content, 'text/html']) });
  const args = ['--repo', 'repo', '--no-render', '--only', 'facts', '--json'];
  for (const mode of ['audit', 'pulse', 'ci']) {
    const run = await cli([mode, ...args], options('audit.example'));
    assert.equal(run.code, 0, run.stderr);
    const { target, normalized_urls } = await json(JSON.parse(run.stdout).reports.json);
    assert.equal(target.url, targetUrl);
    assert.equal(target.lang, 'ko');
    assert.deepEqual(normalized_urls, [targetUrl, targetUrl + 'discovered', targetUrl + 'private']);
  }
  await writeFile(join(repo, 'selected.json'), JSON.stringify({ url: 'https://configured.example', lang: 'en', exclude_paths: ['/private'] }));
  const configured = await cli(['audit', ...args, '--config', 'repo/selected.json'], options('configured.example'));
  assert.equal(configured.code, 0, configured.stderr);
  const report = await json(JSON.parse(configured.stdout).reports.json);
  assert.equal(report.target.lang, 'en');
  assert.deepEqual(report.normalized_urls, ['https://configured.example/', 'https://configured.example/discovered']);
  const explicit = await cli(['audit', 'explicit.example', ...args, '--config', 'repo/selected.json', '--lang', 'ko'], options('explicit.example'));
  assert.equal(explicit.code, 0, explicit.stderr);
  assert.equal((await json(JSON.parse(explicit.stdout).reports.json)).target.lang, 'ko');
});

test('CLI reports invalid explicit Sitebrew manifests and ignores automatic manifests without a handoff', async t => {
  const cwd = await fixture(t);
  const info = join(cwd, '.sitebrew');
  const manifest = join(info, 'project.json');
  const options = { cwd };
  assert.equal((await cli(['preview', '--sitebrew', 'missing.json'], options)).code, 2);
  await mkdir(info);
  for (const data of ['{', '[]', '{}', '{"handoff":{"optbrew":null}}']) {
    await writeFile(manifest, data);
    const run = await cli(['preview', '--sitebrew', '.'], options);
    assert.equal(run.code, 2);
    assert.match(run.stderr, /Sitebrew/);
  }
  await writeFile(manifest, '{"handoff":{"other":{}}}');
  const noHandoff = await cli(['preview'], options);
  assert.equal(noHandoff.code, 2);
  assert.match(noHandoff.stderr, /Preview requires exactly one/);
  await writeFile(manifest, '{"handoff":{"optbrew":{"siteUrl":"http://127.0.0.1/"}}}');
  const unsafeUrl = await cli(['audit'], options);
  assert.equal(unsafeUrl.code, 2);
  assert.match(unsafeUrl.stderr, /Invalid audit target URL/);
});

test('CLI defaults, CI pass/fail and ratchet, compare artifacts and usage errors', async t => {
  const cwd = await fixture(t);
  let content = live.replace('<meta name="robots" content="noindex">', '');
  const transport = siteTransport('audit.example', pathname => {
    if (pathname === '/robots.txt') return [200, 'User-agent: *\nAllow: /'];
    if (pathname === '/sitemap.xml') return [404, ''];
    return [200, content, 'text/html'];
  });
  const options = { cwd, env: {}, transport, resolve: resolvePublic };
  await writeFile(join(cwd, 'optbrew.config.json'), JSON.stringify({ url: targetUrl, lang: 'en', engines: ['google'] }));
  const first = await cli(['ci', '--no-render', '--only', 'technical', '--update-baseline', '--out', 'first', '--json'], options);
  assert.equal(first.code, 0, first.stderr);
  const baseline = join(cwd, '.optbrew', 'baseline.json');
  const original = await readFile(baseline, 'utf8');
  content = live;
  const second = await cli(['ci', '--no-render', '--only', 'technical', '--fresh', '--update-baseline', '--out', 'second', '--json'], options);
  assert.equal(second.code, 1, second.stderr);
  assert.equal(JSON.parse(second.stdout).status, 'gate_failed');
  assert.equal(await readFile(baseline, 'utf8'), original);
  const after = join(cwd, 'second', 'report.json');
  assert.equal((await json(after)).diff.new_p0_count, 1);
  const compared = await cli(['compare', '--before', 'first/report.json', '--after', after, '--out', 'comparison',
    '--lang', 'ko', '--json'], options);
  assert.equal(compared.code, 0, compared.stderr);
  assert.equal(JSON.parse(compared.stdout).regression, true);
  assert.equal((await json(join(cwd, 'comparison', 'compare.json'))).new_p0_count, 1);
  assert.match(await readFile(join(cwd, 'comparison', 'compare.md'), 'utf8'), /수정 전후 변화/);
  const implicit = await cli(['audit.example', '--no-render', '--only', 'technical', '--json'], options);
  assert.equal(implicit.code, 0, implicit.stderr);
  assert.equal((await json(JSON.parse(implicit.stdout).reports.json)).mode, 'audit');
  const secondDefault = await cli(['--no-render', '--only', 'technical', '--json'], options);
  assert.equal(secondDefault.code, 0, secondDefault.stderr);
  assert.match(JSON.parse(secondDefault.stdout).reports.html, /-2[\\/]report\.html$/);
  for (const args of [
    ['--no-such-option'], ['audit', '--only', 'bad'], ['audit', '--fail-on', 'score:105'],
    ['audit', '--fail-on', 'invalid'], ['preview', '--no-render'], ['audit', '--pages', '0'],
    ['audit', '--no-render', '--require-render'], ['compare', '--before', 'first/report.json'],
    ['preview', 'http://127.0.0.2:2000'], ['doctor', '--agents', 'constructor'],
  ]) assert.equal((await cli(args, options)).code, 2, args.join(' '));
  await writeFile(join(cwd, 'optbrew.config.json'), '{"custom_key": true}');
  assert.equal((await cli([], options)).code, 2);
  await rm(join(cwd, 'optbrew.config.json'));
  assert.equal((await cli(['audit'], options)).code, 2);
  const offline = siteTransport('audit.example', () => { throw new Error('unreachable test target'); });
  assert.equal((await cli([targetUrl, '--fresh', '--no-render'], { ...options, transport: offline })).code, 1);
});

test('proxy Hard Gate prompts once only for interactive untrusted production egress', async t => {
  const cwd = await fixture(t);
  let prompts = 0;
  let requests = 0;
  const transport = siteTransport('audit.example', path => {
    requests++;
    return path === '/' ? [200, live, 'text/html'] : [404, ''];
  }, 'proxy');
  const options = { cwd, resolve: resolvePublic, transport, env: {},
    confirmProxy: async () => { prompts++; return true; } };
  for (const args of [['ci'], ['audit', '--non-interactive']]) {
    assert.equal((await cli([...args, targetUrl, '--no-render'], options)).code, 1);
  }
  assert.deepEqual([prompts, requests], [0, 0]);
  assert.equal((await cli(['audit', targetUrl, '--no-render', '--only', 'technical'], options)).code, 0);
  assert.equal(prompts, 1);
  assert.ok(requests > 0);
  assert.equal((await cli(['audit', targetUrl, '--no-render', '--only', 'technical'],
    { ...options, env: { OPTBREW_TRUST_PROXY_EGRESS: '1' } })).code, 0);
  assert.equal(prompts, 1);
  assert.equal((await cli(['preview', 'http://localhost:3000', '--no-render'], options)).code, 1);
  assert.equal(prompts, 1);
});

test('installer registers distinct paths, removes only owned targets, and preserves evidence', async t => {
  const home = await fixture(t);
  const bundleRoot = join(home, 'source');
  await mkdir(bundleRoot);
  await writeFile(join(bundleRoot, 'SKILL.md'), '# Optbrew');
  const opts = { home, scope: 'user', bundleRoot, agents: ['codex', 'antigravity'] };
  for (const file of ['runs', 'objects']) await mkdir(join(home, '.optbrew', file), { recursive: true });
  const result = await install(opts);
  const [codex, antigravity] = result.record.targets;
  assert.equal(codex.path, join(home, '.agents', 'skills', 'optbrew'));
  assert.equal(antigravity.path, join(home, '.gemini', 'config', 'skills', 'optbrew'));
  const managed = join(home, '.optbrew', 'installs', 'user');
  const recordPath = join(managed, 'install-record.json');
  const record = await json(recordPath);
  assert.deepEqual(record, {
    schema_version: VERSION, release_version: VERSION, scope: 'user', scope_root: home,
    targets: [codex, antigravity],
  });
  const diagnostics = await doctor(opts);
  assert.equal(diagnostics.ok, true);
  assert.ok(diagnostics.targets.every(row => row.file_present && row.registered && row.skill_readable));
  assert.equal((await doctor({ ...opts, nodeVersion: '22.3.0' })).ok, false);
  assert.equal((await uninstall({ ...opts, agents: ['codex'], dryRun: true })).status, 'dry_run');
  assert.ok(existsSync(codex.path));
  await uninstall({ ...opts, agents: ['codex'] });
  assert.deepEqual((await json(join(managed, 'install-record.json'))).targets, [antigravity]);
  assert.equal(await readFile(join(antigravity.path, 'SKILL.md'), 'utf8'), '# Optbrew');
  await uninstall({ home });
  assert.equal(existsSync(managed), false);
  assert.equal(existsSync(antigravity.path), false);
  for (const file of ['runs', 'objects']) assert.ok(existsSync(join(home, '.optbrew', file)));
  assert.equal((await cli(['doctor', '--agents', 'codex', '--home', home])).code, 1);

  const copy = await install({ ...opts, agents: ['codex'], strategy: 'copy' });
  assert.equal(copy.record.targets[0].strategy, 'copy');
  await rm(join(codex.path, 'SKILL.md'));
  await assert.rejects(uninstall({ home }), /ownership changed/);
  assert.ok(existsSync(codex.path));
  await writeFile(join(codex.path, 'SKILL.md'), '# Optbrew');
  await uninstall({ home });
});

test('installer accepts supported historical multi-digit versions and refuses future records', async t => {
  const home = await fixture(t);
  const bundleRoot = join(home, 'source');
  await mkdir(bundleRoot);
  await writeFile(join(bundleRoot, 'SKILL.md'), '# Optbrew');
  const opts = { home, bundleRoot, agents: ['codex'] };
  await install(opts);
  const path = join(home, '.optbrew', 'installs', 'user', 'install-record.json');
  const record = await json(path);
  for (const version of ['1.2.2', '1.2.10', '1.3.0', VERSION]) {
    await writeFile(path, JSON.stringify({ ...record, schema_version: version, release_version: version }));
    assert.equal((await doctor(opts)).ok, true, version);
  }
  for (const version of ['1.2.1', '1.4.99', '1.99.0', '2.0.0', '1.02.10']) {
    await writeFile(path, JSON.stringify({ ...record, schema_version: version, release_version: version }));
    await assert.rejects(doctor(opts), /Invalid install record/, version);
  }
  await writeFile(path, JSON.stringify(record));
  await uninstall(opts);
});

test('installer refuses linked ancestors and supports cross-platform project-scope lifecycle', async t => {
  const home = await fixture(t);
  const other = join(home, 'outside');
  await mkdir(other);
  await symlink(other, join(home, '.agents'), process.platform === 'win32' ? 'junction' : 'dir');
  const opts = { home, agents: ['codex'] };
  await assert.rejects(install(opts), /Linked or invalid install ancestor/);
  await assert.rejects(doctor(opts), /Linked or invalid install ancestor/);

  const ownerScope = await fixture(t);
  const bundleRoot = join(home, 'project-bundle');
  await mkdir(bundleRoot);
  await writeFile(join(bundleRoot, 'SKILL.md'), '# Optbrew');
  const project = { scope: 'project', projectRoot: ownerScope, bundleRoot, agents: ['antigravity', 'codex'] };
  const result = await install(project);
  assert.ok(result.record.targets.some(row => row.path.endsWith(join('.agent', 'skills', 'optbrew'))));
  assert.ok(result.record.targets.some(row => row.path.endsWith(join('.agents', 'skills', 'optbrew'))));
  assert.equal((await doctor(project)).ok, true);
  await uninstall(project);
  assert.ok(!existsSync(join(ownerScope, '.optbrew', 'installs', 'project')));

  await rm(join(ownerScope, '.agent'), { recursive: true, force: true });
  await symlink(other, join(ownerScope, '.agent'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(install({ ...project, agents: ['antigravity'] }), /Linked or invalid install ancestor/);
});

test('command-specific help is safe and useful without starting a session', async () => {
  const options = { transport: { request() { throw new Error('help must not request a website'); } } };
  for (const args of [['--help'], ['-h'], ['preview','--help'], ['audit','-h'], ['performance','--help'], ['cite','--help'], ['compare','--help'], ['install','--help']]) {
    const result = await cli(args, options);
    assert.equal(result.code, 0, args.join(' '));
    assert.equal(result.stderr, '');
    assert.match(result.stdout, /optbrew/);
  }
  const preview = await cli(['preview','--help'], options);
  assert.match(preview.stdout, /--dir <local-demo-folder>/);
  assert.match(preview.stdout, /report\.html/);
  assert.match(preview.stdout, /--only <check-group>/);
  assert.match(preview.stdout, /No Google login/);
  assert.notEqual((await cli(['unknown-command','--help'], options)).code, 0);
});

test('public commands obey robots.txt by default with --ignore-robots opt-out, while preview ignores by default with --obey-robots opt-in', async t => {
  const cwd = await fixture(t);
  const seen = [];
  const transport = siteTransport('audit.example', pathname => {
    seen.push(pathname);
    if (pathname === '/robots.txt') return [200, 'User-agent: *\nDisallow: /secret'];
    if (pathname === '/sitemap.xml') return [404, ''];
    return [200, live.replace('<meta name="robots" content="noindex">', '') + '<a href="/secret">s</a>', 'text/html'];
  });
  const opts = { cwd, env: {}, resolve: resolvePublic, transport };
  const obeyed = await cli(['audit', targetUrl, '--no-render', '--only', 'technical', '--fresh', '--json'], opts);
  assert.equal(obeyed.code, 0, obeyed.stderr);
  assert.ok(!seen.includes('/secret'));
  seen.length = 0;
  const ignored = await cli(['audit', targetUrl, '--ignore-robots', '--no-render', '--only', 'technical', '--fresh', '--json'], opts);
  assert.equal(ignored.code, 0, ignored.stderr);
  assert.ok(seen.includes('/secret'));
  const conflict = await cli(['audit', targetUrl, '--obey-robots', '--ignore-robots'], opts);
  assert.equal(conflict.code, 2);
});

test('blocked local preview explains safe recovery without leaking transport details', async t => {
  const cwd = await fixture(t);
  await mkdir(join(cwd,'demo'));
  await writeFile(join(cwd,'demo','index.html'), '<h1>Test</h1>');
  const transport = {kind:'direct', timeoutMs:100, maxRedirects:0, async request() {
    throw Object.assign(new Error('private-transport-details'),{code:'EACCES'});
  }};
  const result = await cli(['preview','--dir','demo','--lang','en','--out','report'],{cwd,transport});
  assert.notEqual(result.code,0);
  assert.match(result.stderr,/no audit report was generated/);
  assert.match(result.stderr,/local loopback/);
  assert.match(result.stderr,/Do not disable security controls/);
  assert.doesNotMatch(result.stderr,/private-transport-details/);
});

test('a live audit fetches Google field data beside the crawl and records how long each stage took', async t => {
  const cwd = await fixture(t);
  const events = [];
  const page = '<!doctype html><html lang="en"><head><title>Shop</title></head><body><h1>Shop</h1><p>' +
    'We sell handmade cups and ship within two days. '.repeat(20) + '</p></body></html>';
  const site = siteTransport('shop.example', pathname => {
    events.push('fetch ' + pathname);
    return pathname === '/' ? [200, page, 'text/html'] : [404, 'missing'];
  });
  const transport = { ...site, async request(...args) {
    const response = await site.request(...args);
    return { ...response, decoded_encoding: true, decoded_sha256: createHash('sha256').update(response.body).digest('hex') };
  } };
  const receipt = await runAuditPipeline({ cwd, mode: 'audit', target: 'https://shop.example/', transport,
    resolve: resolvePublic, noRender: true, timeoutMs: 2000, out: 'out', ai: 'claude',
    env: { PATH: '' }, judgeAsk: async () => { events.push('ai'); throw new Error('codex timed out after 300 s'); },
    fieldDataFetcher: async origin => { events.push('field ' + origin); return { lcp_ms: 1800, inp_ms: 150, cls: 0.05 }; } });
  assert.equal(receipt.exit_code, 0);
  assert.deepEqual(events.filter(event => event.startsWith('field')), ['field https://shop.example']);
  assert.ok(events.indexOf('field https://shop.example') < events.indexOf('fetch /'), events.join(', '));
  const report = await json(receipt.reports.json);
  assert.equal(report.checks?.find?.(row => row.check_id === 'field-cwv-vitals')?.status ??
    report.field_telemetry.cwv.status, 'pass');
  const timings = await json(receipt.timings);
  assert.deepEqual(timings, receipt.timings_ms);
  assert.equal(receipt.ai_review?.batches, 1);
  for (const stage of ['crawl', 'checks', 'ai_review', 'reports', 'total']) assert.ok(Number.isInteger(timings[stage]), stage);
  assert.ok(events.includes('ai'));
  // A review that failed for every batch is said plainly, though the exit code stays 0.
  assert.match(report.ai_review.note, /did not run.*timed out after 300 s/);
  assert.match(await readFile(receipt.reports.md, 'utf8'), /did not run/);
  assert.match(await readFile(receipt.reports.html, 'utf8'), /did not run/);
  const ko = renderTerminalSummary({ ...report, ai_review: { ...report.ai_review } }, { lang: 'ko' });
  assert.match(ko.split('\n')[1], /^※ AI 내용 검토를 하지 못해 내용 점수가 없습니다/);
  assert.doesNotMatch(ko, /--ai auto를 붙이세요/);
});

test('loopback preview exempts https-secure as not_applicable while public http audit still fails https-secure P1', async t => {
  const cwd = await fixture(t);
  const html = '<!doctype html><html lang="en"><head><title>Home</title><meta name="description" content="Helpful page description."><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><h1>Home</h1></body></html>';
  const build = join(cwd, 'build');
  await mkdir(build);
  await writeFile(join(build, 'index.html'), html);

  const previewRun = await runAuditPipeline({ cwd, mode: 'preview', dir: build, noRender: true, out: 'preview-out', lang: 'en' });
  const previewReport = await json(previewRun.reports.json);
  assert.equal(previewReport.p1_fail_count, 0);
  assert.equal(previewReport.comparison_observations.find(row => row.check_id === 'https-secure')?.status, 'not_applicable');

  const httpAuditTransport = siteTransport('plain.example', pathname =>
    pathname === '/robots.txt' ? [200, 'User-agent: *\nAllow: /'] :
    pathname === '/sitemap.xml' ? [404, ''] : [200, html, 'text/html']);
  const auditRun = await runAuditPipeline({ cwd, mode: 'audit', target: 'http://plain.example/', noRender: true,
    transport: httpAuditTransport, resolve: resolvePublic, out: 'audit-out', lang: 'en' });
  const auditReport = await json(auditRun.reports.json);
  assert.ok(auditReport.p1_fail_count >= 1);
  assert.equal(auditReport.comparison_observations.find(row => row.check_id === 'https-secure')?.status, 'fail');
});
