import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink, link } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import { createStaticPreview } from '../src/crawl.mjs';
import { runAuditPipeline } from '../src/pipeline.mjs';
import { compareReports } from '../src/diff.mjs';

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
    catch (error) { if (error.code !== 'EPERM') throw error; linked = false; }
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
  await writeFile(join(build,'index.html'), '<html lang="en"><head><title>Test title</title></head><body><h1>Welcome</h1><a href="/missing">Missing page</a><a href="https://example.com">External</a></body></html>');
  // It must not read an unrelated implicit config.
  await writeFile(join(dir,'optbrew.config.json'), 'bad-config');
  let attempts=0;
  const forbidden=()=>{attempts++;throw Error('network not permitted');};
  const mocks=[[net.Server.prototype,'listen'],[net.Socket.prototype,'connect'],[http,'request'],[https,'request'],[globalThis,'fetch']];
  const old=mocks.map(([obj,key])=>obj[key]);
  mocks.forEach(([obj,key])=>{obj[key]=forbidden;});
  try {
    const options={mode:'preview',dir:build,staticPreview:true,cwd:dir,lang:'en',only:'technical,links,cwv',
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
    assert.match(await readFile(first.reports.html,'utf8'),/Static file audit: no HTTP/);
    assert.match(await readFile(first.reports.evidence,'utf8'),/Static files only/);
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
