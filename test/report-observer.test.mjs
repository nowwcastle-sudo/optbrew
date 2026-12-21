import test from 'node:test';
import assert from 'node:assert/strict';
import * as observer from '../src/verification/report-observer.mjs';

const key='https://fixture.example/|title-present-unique';
const settings={opted_in:true,target:'fixture',site_url:'https://fixture.example/',environment:'production',
 runner_id:'runner',destination:'local-inbox',checks:['title-present-unique']};
const report=(id, created_at, severity, measured=[key])=>{
 const profile={version:1,method:'direct',lens:'',engines:'google',rendered_pages:0,technical_measured:measured.length};
 return {run_id:id,created_at,target:{url:settings.site_url,class:'production'},normalized_urls:[settings.site_url],
  planes:{plane1_technical:{score:80}},comparison_profile:profile,comparison_measured:measured,
  comparison_findings:severity?[{url:settings.site_url,check_id:'title-present-unique',status:'fail',severity}]:[]};
};
test('matched audit reports yield one durable finding per selected URL and check; unmeasured coverage is not recovery',()=>{
 const before=report('base','2026-12-19T00:00:00Z',null);
 const first=report('one','2026-12-19T01:00:00Z','P1');
 const second=report('two','2026-12-19T02:00:00Z','P1');
 const build=after=>observer.reportObservations({settings,before,after});
 const [a]=build(first),[b]=build(second);
 assert.equal(a.verdict,'regression');assert.equal(a.severity,'P1');assert.equal(a.measurement,'comparable');
 assert.equal(a.finding_key,b.finding_key);assert.equal(a.scope,b.scope);assert.notEqual(a.id,b.id);
 assert.equal(a.id,build(first)[0].id);
 const [missing]=build(report('missing','2026-12-19T03:00:00Z',null,[]));
 assert.equal(missing.measurement,'different_scope');assert.notEqual(missing.verdict,'healthy');
 assert.equal(build(report('ok','2026-12-19T03:00:00Z',null))[0].verdict,'healthy');
 assert.throws(()=>build({...first,target:{url:'https://other.example/',class:'production'}}),/bound/i);
});

test('report-bound runner checks exact baseline and uses actual report inputs, not hand-labelled samples',async () => {
 const {mkdtemp,writeFile,readdir}=await import('node:fs/promises');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const {spawnSync}=await import('node:child_process');
 const {fileURLToPath}=await import('node:url');
 const root=await mkdtemp(join(tmpdir(),'optbrew-bound-monitor-'));
 const dir=join(root,'runner'), cfg=join(root,'settings.json'), base=join(root,'base.json'), after=join(root,'after.json');
 const cli=fileURLToPath(new URL('../bin/optbrew.mjs',import.meta.url));
 const invoke=(action,...args)=>spawnSync(process.execPath,[cli,'monitor',action,'--dir',dir,...args],{encoding:'utf8'});
 const run=(action,...args)=>{const r=invoke(action,...args);assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);};
 await writeFile(cfg,JSON.stringify(settings));
 const before=report('base',new Date(Date.now()-5000).toISOString(),null);
 await writeFile(base,JSON.stringify(before));
 assert.equal(run('init','--settings',cfg,'--baseline',base).mode,'active');
 const later=async(id,severity,coverage=[key])=>{
   await writeFile(after,JSON.stringify(report(id,new Date().toISOString(),severity,coverage)));
   return run('observe','--baseline',base,'--report',after);
 };
 assert.equal((await later('one','P1')).health,'watching');
 assert.equal((await later('two','P1')).health,'alert');
 assert.equal((await readdir(join(dir,'inbox'))).length,1);
 assert.notEqual(invoke('tick','--sample',after).status,0);
 await writeFile(base,JSON.stringify({...before,run_id:'unapproved-base'}));
 assert.notEqual(invoke('observe','--baseline',base,'--report',after).status,0);
 assert.equal(run('stop').mode,'stopped');
});

test('one-shot run collects a local preview audit itself and stops collecting when paused or stopped',async () => {
 const http=await import('node:http');
 const {mkdtemp,writeFile,readdir}=await import('node:fs/promises');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const {spawn}=await import('node:child_process');
 const {fileURLToPath}=await import('node:url');
 const root=await mkdtemp(join(tmpdir(),'optbrew-auto-monitor-'));
 const dir=join(root,'runner'), cfg=join(root,'settings.json');
 let requests=0, good=true;
 const server=http.createServer((req,res)=>{
   requests++;
   if(req.url==='/robots.txt'){res.writeHead(200,{'Content-Type':'text/plain'});return res.end('User-agent: *\nAllow: /');}
   if(req.url!=='/'){res.writeHead(404);return res.end('not found');}
   res.writeHead(200,{'Content-Type':'text/html'});res.end('<html><head>'+(good?'<title>Consultation</title>':'')+'<meta name="description" content="Synthetic only"></head><body><h1>Visit</h1></body></html>');
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const url='http://127.0.0.1:'+server.address().port+'/';
 const cli=fileURLToPath(new URL('../bin/optbrew.mjs',import.meta.url));
 const invoke=(...args)=>new Promise((resolve,reject)=>{
   const child=spawn(process.execPath,[cli,...args],{cwd:root,stdio:['ignore','pipe','pipe']});
   let out='',err='';child.stdout.on('data',v=>out+=v);child.stderr.on('data',v=>err+=v);
   child.on('error',reject);child.on('close',code=>{if(code!==0)reject(Error(err));else resolve(JSON.parse(out));});
 });
 const run=(action,...args)=>invoke('monitor',action,'--dir',dir,...args);
 try {
   const baseline=await invoke('preview',url,'--pages','1','--no-render','--no-repo','--fresh','--out',join(root,'baseline'),'--json');
   await writeFile(cfg,JSON.stringify({...settings,site_url:url,environment:'preview'}));
   await run('init','--settings',cfg,'--baseline',baseline.reports.json);
   good=false;
   assert.equal((await run('run','--baseline',baseline.reports.json)).health,'watching');
   assert.equal((await run('run','--baseline',baseline.reports.json)).health,'alert');
   assert.equal((await readdir(join(dir,'inbox'))).length,1);
   await run('pause');const pausedRequests=requests;
   assert.equal((await run('run','--baseline',baseline.reports.json)).health,'paused');
   assert.equal(requests,pausedRequests);
   await run('stop');
   assert.equal((await run('run','--baseline',baseline.reports.json)).health,'stopped');
   assert.equal(requests,pausedRequests);
 } finally {await new Promise(resolve=>server.close(resolve));}
});

test('new P2 failure is not reported as a healthy or recovered observation',()=>{
 const before=report('base','2026-12-19T00:00:00Z',null), after=report('one','2026-12-19T01:00:00Z','P2');
 const observation=observer.reportObservations({settings,before,after})[0];
 assert.equal(observation.verdict,'regression');assert.equal(observation.severity,'P2');
 assert.throws(()=>observer.reportObservations({settings,before,after:{...after,comparison_findings:[null]}}),/inventory/i);
});