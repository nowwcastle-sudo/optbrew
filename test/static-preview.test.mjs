import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink, link, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import { createStaticPreview, startPreviewServer, crawlSite } from '../src/crawl.mjs';
import { runAuditPipeline } from '../src/pipeline.mjs';
import { compareReports } from '../src/diff.mjs';
import { createScope } from '../src/scope.mjs';
import { runAllChecks } from '../src/checks/index.mjs';

test('static preview is bounded, isolated, and rejects sensitive / outside files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'static-preview-test-'));
  try {
    const build = join(dir, 'build');
    await mkdir(build);
    await writeFile(join(build, 'index.html'), '<html>hello</html>');
    await writeFile(join(build, 'credential.html'), 'secret');
    await writeFile(join(build, 'huge.html'), Buffer.alloc(5*1024*1024+1));
    await writeFile(join(dir, 'outside.html'), 'outside');
    await link(join(dir, 'outside.html'), join(build, 'hardlink.html'));
    let linked = true;
    try { await symlink(join(dir, 'outside.html'), join(build, 'escape.html'), 'file'); }
    catch (error) { if (!['EPERM','EACCES'].includes(error.code)) throw error; linked = false; }
    const {url, transport} = createStaticPreview({dir:build});
    const read = path => transport.request(new URL(path,url),{address:'127.0.0.1'},AbortSignal.timeout(1000));
    assert.equal((await read('/')).status,200);
    assert.equal((await read('/missing')).status,404);
    assert.equal((await read('/credential.html')).status,403);
    assert.equal((await read('/hardlink.html')).status,403);
    assert.equal((await read('/%2eenv')).status,403);
    assert.equal((await read('/%5c..%5coutside.html')).status,403);
    assert.equal((await read('/huge.html')).status,413);
    if (linked) assert.equal((await read('/escape.html')).status,403);
    await assert.rejects(read('https://example.com'), /outside preview root/);
  } finally { await rm(dir,{recursive:true,force:true}); }
});

test('static pipeline never calls sockets, network, DNS, browser field data', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'static-preview-pipeline-'));
  const build = join(dir,'build');
  await mkdir(build);
  await writeFile(join(build,'index.html'), '<html lang="en"><head><title>Test title</title></head><body><h1>Welcome</h1><a href="/missing">Missing page</a><a href="https://example.com">External</a><a href="http://localhost:12345/path">Other local origin</a></body></html>');
  // It must not read an unrelated implicit config.
  await writeFile(join(dir,'optbrew.config.json'), 'bad-config');
  let attempts=0;
  const forbidden=()=>{attempts++;throw Error('network not permitted');};
  const mocks=[[net.Server.prototype,'listen'],[net.Socket.prototype,'connect'],[http,'request'],[https,'request'],[globalThis,'fetch']];
  const old=mocks.map(([obj,key])=>obj[key]);
  mocks.forEach(([obj,key])=>{obj[key]=forbidden;});
  try {
    const options={mode:'preview',dir:build,staticPreview:true,cwd:dir,lang:'en',
      resolve:forbidden,fieldDataFetcher:forbidden};
    const first=await runAuditPipeline(options);
    const report=JSON.parse(await readFile(first.reports.json,'utf8'));
    assert.equal(report.comparison_profile.method,'static_file');
    assert.equal(report.ship_readiness,'blocked');
    assert.equal(report.render.pages_rendered,0);
    assert.equal(report.target.preview_source,'static_files');
    assert.equal(report.target.class,'preview');
    assert.equal(report.field_telemetry.cwv.status,'unknown');
    assert.ok(report.pages.every(page=>page.status_source==='synthetic_file_resolution'));
    assert.ok(report.limitations.includes('live_http_render_cwv_indexing_conversion_unverified'));
    assert.equal(report.render.reason,'static_preview_no_render');
    assert.ok(report.clusters.some(row=>row.check_id==='internal-links-healthy'));
    assert.ok(!report.comparison_measured.some(row=>row.endsWith('|http-status-ok')));
    assert.equal(first.reports.evidence, undefined);
    assert.match(await readFile(first.reports.html,'utf8'),/Static file audit: no HTTP/);
    assert.equal(report.target.url, 'https://static-preview.invalid/');
    assert.ok(report.pages.every(page => page.url.startsWith('https://static-preview.invalid/')));
    assert.ok(!JSON.stringify(report).includes('http://127.0.0.1:'));
    for (const path of [first.reports.html,first.reports.md]) {
      assert.ok(!(await readFile(path,'utf8')).includes('http://127.0.0.1:'));
    }
    await assert.rejects(access(join(dir,'.optbrew')), /ENOENT/);
    await assert.rejects(runAuditPipeline({...options,mode:'ci'}), /static-preview/);
    await assert.rejects(runAuditPipeline({...options,dir:undefined}), /static-preview/);
    await assert.rejects(runAuditPipeline({...options,spaFallback:true}), /static-preview/);
    const second=await runAuditPipeline({...options,diff:first.reports.json});
    const report2=JSON.parse(await readFile(second.reports.json,'utf8'));
    assert.equal(report2.diff.score_comparison,'comparable');
    assert.equal(compareReports({...report,comparison_profile:{...report.comparison_profile,method:'direct'}},report).score_comparison,'different_scope');
    await assert.rejects(runAuditPipeline({...options,vs:'https://example.com'}),/static-preview/);
    assert.equal(attempts,0);
  } finally {
    mocks.forEach(([obj,key],i)=>{obj[key]=old[i];});
    await rm(dir,{recursive:true,force:true});
  }
});

test('OS parent aliases work but selected root symlinks and unsupported assets remain unverified', async t => {
  const dir = await mkdtemp(join(tmpdir(),'static-preview-alias-'));
  try {
    const parent=join(dir,'parent'); const build=join(parent,'build');
    await mkdir(build,{recursive:true});
    await writeFile(join(build,'index.html'),'<html>entry</html>');
    await writeFile(join(build,'menu.pdf'),'uninspected bytes');
    const alias=join(dir,'alias'); let created=true;
    try { await symlink(parent,alias,process.platform==='win32'?'junction':'dir'); }
    catch(error) { if (!['EPERM','EACCES'].includes(error.code)) throw error; created=false; }
    if (created) {
      assert.throws(()=>createStaticPreview({dir:alias}), /outside preview root/);
      const {url,transport}=createStaticPreview({dir:join(alias,'build')});
      const read=path=>transport.request(new URL(path,url),{address:'127.0.0.1'},AbortSignal.timeout(1000));
      assert.equal((await read('/')).status,200);
      const asset=await read('/menu.pdf');
      assert.equal(asset.status,415);
      assert.equal(asset.body.length,0);
    } else t.diagnostic('symlink unavailable');
  } finally { await rm(dir,{recursive:true,force:true}); }
});

test('static directory routes resolve relative links and distinguish local absence from uninspected links', async () => {
  const dir=await mkdtemp(join(tmpdir(),'static-preview-links-'));
  try {
    const build=join(dir,'build'); const shop=join(build,'shop');
    await mkdir(shop,{recursive:true});
    await writeFile(join(build,'index.html'),'<html lang="en"><head><meta name="robots" content="noindex"></head><a href="/shop">Shop</a></html>');
    await writeFile(join(shop,'index.html'),'<html lang="en"><a href="item.html">Item</a><a href="/missing">Missing</a><a href="javascript:goPage(\'/item.html\')">JS</a><a href="http://[">Malformed</a><a href="/menu.pdf">PDF</a></html>');
    await writeFile(join(shop,'item.html'),'<html lang="en"><h1>Item</h1></html>');
    await writeFile(join(build,'menu.pdf'),'uninspected');
    await writeFile(join(build,'robots.txt'),'User-agent: *\\nDisallow: /\\nSitemap: /sitemap.xml'.replaceAll('\\n','\n'));
    await writeFile(join(build,'sitemap.xml'),'<urlset><url><loc>/shop/</loc></url></urlset>');
    const {url,transport}=createStaticPreview({dir:build});
    const crawled=await crawlSite({startUrl:url,scope:createScope('preview',{startUrl:url}),transport,fresh:true});
    const usePath=p=>new URL(p.url).pathname;
    const redirect=await transport.request(new URL('/shop',url),{address:'127.0.0.1'},AbortSignal.timeout(1000));
    assert.equal(redirect.status,301);
    assert.equal(redirect.headers.location,'/shop/');
    assert.ok(crawled.pages.some(p=>usePath(p)==='/shop/' && p.status===200));
    assert.ok(crawled.pages.some(p=>usePath(p)==='/shop/item.html' && p.status===200));
    assert.ok(!crawled.pages.some(p=>usePath(p)==='/item.html'));
    assert.ok(crawled.pages.some(p=>usePath(p)==='/menu.pdf' && p.status===415));
    const raw=await runAllChecks({...crawled,config:{url,lang:'en',offline:true}});
    const links=raw.checks.find(row=>row.check_id==='internal-links-healthy' && row.url.endsWith('/shop/'));
    assert.ok(links.evidence.issues.some(i=>i.reason==='javascript_link'));
    assert.ok(links.evidence.issues.some(i=>i.reason==='malformed_link'));
    const result=await runAuditPipeline({mode:'preview',dir:build,staticPreview:true,cwd:dir,lang:'en'});
    const report=JSON.parse(await readFile(result.reports.json,'utf8'));
    const find=(id)=>report.comparison_observations.filter(row=>row.check_id===id);
    assert.ok(find('internal-links-healthy').some(row=>row.status==='fail'));
    assert.ok(find('index-meta-noindex').some(row=>row.status==='unknown'));
    assert.ok(!report.clusters.some(row=>row.check_id==='index-meta-noindex'));
    assert.ok(!find('robots-allow-google').some(row=>row.status==='fail'));
    assert.ok(!find('robots-has-sitemap').some(row=>row.status==='fail'));
    await assert.rejects(access(join(dir,'.optbrew')),/ENOENT/);
  } finally { await rm(dir,{recursive:true,force:true}); }
});

test('entry failures are static, not loopback, and never generate a report', async () => {
  const dir=await mkdtemp(join(tmpdir(),'static-preview-entry-'));
  try {
    const build=join(dir,'build');
    await mkdir(build);
    const run=()=>runAuditPipeline({mode:'preview',staticPreview:true,cwd:dir,dir:build,lang:'en'});
    for (const [size,status] of [[null,404],[0,200],[5*1024*1024+1,413]]) {
      if(size!==null) await writeFile(join(build,'index.html'),Buffer.alloc(size));
      await assert.rejects(run(), error => error.message.includes('static preview entry') &&
        !error.message.includes('loopback') && error.message.includes('file status '+status));
    }
    await assert.rejects(access(join(dir,'optbrew-audit')), /ENOENT/);
    await assert.rejects(access(join(dir,'.optbrew')), /ENOENT/);
  } finally { await rm(dir,{recursive:true,force:true}); }
});

test('HTTP preview denies sensitive file names and hardlinks without serving SPA fallback', async () => {
  const dir=await mkdtemp(join(tmpdir(),'http-preview-sensitive-'));
  let server;
  try {
    const build=join(dir,'build');await mkdir(build);
    await writeFile(join(build,'index.html'),'<html>public</html>');
    await writeFile(join(build,'.env'),'not-for-serving');
    await writeFile(join(build,'credential.html'),'not-for-serving');
    await writeFile(join(dir,'private.txt'),'not-for-serving');
    await link(join(dir,'private.txt'),join(build,'other.txt'));
    server=await startPreviewServer({dir:build,spaFallback:true});
    for (const pathname of ['/.env','/credential','/credential.html','/other.txt']) {
      const response=await fetch(server.url+pathname,{headers:{accept:'text/html'}});
      assert.equal(response.status,403);
      assert.equal(await response.text(),'');
    }
    assert.equal((await fetch(server.url+'/')).status,200);
  } finally { await server?.close();await rm(dir,{recursive:true,force:true}); }
});

test('zero-config preview resolves .sitebrew/static-preview and out/ and exempts staticPreview from https-secure P1', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'static-preview-zeroconfig-'));
  try {
    const project = join(dir, 'sitebrew-app');
    const staticDir = join(project, '.sitebrew', 'static-preview');
    await mkdir(staticDir, { recursive: true });
    const cleanHtml = '<html lang="en"><head><title>Solbit Clinic</title><meta name="description" content="Trusted neighborhood clinic in Seoul."><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><h1>Solbit Clinic</h1></body></html>';
    await writeFile(join(staticDir, 'index.html'), cleanHtml);

    const staticRun = await runAuditPipeline({ mode: 'preview', dir: project, staticPreview: true, cwd: dir, lang: 'en' });
    const staticReport = JSON.parse(await readFile(staticRun.reports.json, 'utf8'));
    assert.equal(staticReport.p0_fail_count, 0);
    assert.equal(staticReport.p1_fail_count, 0);
    assert.ok(!staticReport.comparison_measured.some(row => row.endsWith('|https-secure')));
    assert.equal(staticReport.comparison_observations.find(row => row.check_id === 'https-secure')?.status, 'unknown');

    // out/ takes precedence over .sitebrew/static-preview/ when both exist.
    const outDir = join(project, 'out');
    await mkdir(outDir, { recursive: true });
    await writeFile(join(outDir, 'index.html'), cleanHtml.replace('Solbit Clinic', 'Built Out Clinic'));
    const outRun = await runAuditPipeline({ mode: 'preview', dir: project, staticPreview: true, cwd: dir, lang: 'en' });
    const outReport = JSON.parse(await readFile(outRun.reports.json, 'utf8'));
    assert.equal(outReport.pages[0].previews.google_serp.title, 'Built Out Clinic');
    assert.equal(outReport.p1_fail_count, 0);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
