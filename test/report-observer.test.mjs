import test from 'node:test';
import assert from 'node:assert/strict';
import * as observer from '../src/verification/report-observer.mjs';
import { advanceMonitor } from '../src/verification/postdeploy.mjs';

const key='https://fixture.example/|title-present-unique';
const settings={opted_in:true,target:'fixture',site_url:'https://fixture.example/',environment:'production',
 runner_id:'runner',destination:'local-inbox',checks:['title-present-unique']};
const report=(id, created_at, severity, measured=[key])=>{
 const profile={version:1,method:'direct',lens:'',engines:'google',rendered_pages:0,technical_measured:measured.length};
 return {run_id:id,created_at,target:{url:settings.site_url,class:'production'},normalized_urls:[settings.site_url],
  planes:{plane1_technical:{score:80}},comparison_profile:profile,comparison_measured:measured,
  comparison_findings:severity?[{url:settings.site_url,check_id:'title-present-unique',status:'fail',severity}]:[],
  comparison_observations:measured.includes(key)?[{url:settings.site_url,check_id:'title-present-unique',status:severity?'fail':'pass',...(severity&&{severity})}]:[]};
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
test('escalated incident stays open at baseline failure and recovers only on actual pass',()=>{
 const before=report('base','2026-12-19T00:00:00Z','P1');
 let state=null;
 const visit=(id,hour,severity,extra={})=>{
   const after={...report(id,'2026-12-19T0'+hour+':00:00Z',severity),...extra};
   const observation=observer.reportObservations({settings,before,after})[0];
   const result=advanceMonitor({settings,state,sample:observation});state=result.state;
   return { observation,result };
 };
 assert.equal(visit('up1',1,'P0').result.health,'watching');
 assert.equal(visit('up2',2,'P0').result.notification.type,'regression');
 const restored=visit('baseline',3,'P1');
 assert.equal(restored.observation.verdict,'still_failing');
 assert.equal(restored.result.health,'still_failing');
 assert.equal(restored.result.notification,null);
 assert.equal(visit('lower',4,'P2').result.notification,null);
 const partial=visit('partial',5,null,{comparison_observations:[{url:settings.site_url,check_id:'title-present-unique',status:'partial'}]});
 assert.equal(partial.result.health,'incomplete');
 assert.equal(partial.result.notification,null);
 const pass=visit('pass',6,null);
 assert.equal(pass.observation.verdict,'healthy');
 assert.equal(pass.result.notification.type,'recovery');
 assert.equal(visit('pass-again',7,null).result.notification,null);
});

test('monitor rejects malformed, conflicting, absent or unsupported report inventories',()=>{
 const before=report('base','2026-12-19T00:00:00Z',null);
 const after=report('later','2026-12-19T01:00:00Z','P1');
 const fail=after.comparison_findings[0];
 const obs=after.comparison_observations[0];
 const bad=[
   {normalized_urls:[settings.site_url,settings.site_url]},
   {normalized_urls:['ftp://fixture.example/']},
   {normalized_urls:['https://fixture.example/?utm_source=obsolete']},
   {comparison_measured:[key,key]},
   {comparison_measured:[key,'delimiterless']},
   {comparison_measured:[key,'https://unknown.example/|title-present-unique']},
   {comparison_measured:[key,settings.site_url+'|unknown-check']},
   {comparison_findings:[{...fail,status:'unknown'}]},
   {comparison_findings:[{...fail,severity:'unrecognized'}]},
   {comparison_findings:[{...fail,url:'https://unknown.example/'}]},
   {comparison_findings:[{...fail,check_id:'unknown-check'}]},
   {comparison_findings:[fail,{...fail,severity:'P0'}]},
   {comparison_findings:[]},
   {comparison_observations:undefined},
   {comparison_observations:[]},
   {comparison_observations:[{...obs,severity:'P0'}]},
   {comparison_observations:[obs,{...obs,status:'pass',severity:undefined}]},
   {comparison_observations:[{url:obs.url,check_id:obs.check_id,status:'unknown'}]},
   {comparison_observations:[{url:obs.url,check_id:obs.check_id,status:'error'}]},
   {comparison_observations:[{url:obs.url,check_id:obs.check_id,status:'pass'}]},
 ];
 for(const extra of bad){
   assert.throws(()=>observer.reportObservations({settings,before,after:{...after,...extra}}),/inventory/i);
   assert.throws(()=>observer.reportObservations({settings,before:{...after,...extra},after:{...after,run_id:'new',created_at:'2026-12-19T02:00:00Z'}}),/inventory/i);
 }
 const unknown={...after,comparison_findings:[],comparison_measured:[],comparison_profile:{...after.comparison_profile,technical_measured:0},comparison_observations:[{url:obs.url,check_id:obs.check_id,status:'unknown'}]};
 assert.notEqual(observer.reportObservations({settings,before,after:unknown})[0].verdict,'healthy');
 assert.throws(()=>observer.selectedBaseline(settings,unknown),/baseline/i);
 // Last delimiter parsing supports a valid URL containing a literal vertical bar.
 const path='https://fixture.example/a|b';
 const valid={...before,normalized_urls:[path],comparison_measured:[path+'|title-present-unique'],comparison_observations:[{url:path,check_id:'title-present-unique',status:'pass'}]};
 assert.equal(observer.selectedBaseline(settings,valid).keys[0],path+'|title-present-unique');
});

test('manual report observe refuses invalid evidence without closing a pending incident',async()=>{
 const {mkdtemp,writeFile,readdir,readFile}=await import('node:fs/promises');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const {runLocalMonitor}=await import('../src/verification/local-monitor.mjs');
 const root=await mkdtemp(join(tmpdir(),'optbrew-malformed-manual-'));
 const dir=join(root,'runner'),settingsFile=join(root,'settings.json'),baselineFile=join(root,'baseline.json'),reportFile=join(root,'later.json');
 await writeFile(settingsFile,JSON.stringify(settings));
 const before=report('base',new Date(Date.now()-5000).toISOString(),'P1');
 await writeFile(baselineFile,JSON.stringify({...before,comparison_observations:undefined}));
 await assert.rejects(runLocalMonitor({action:'init',dir,settingsFile,baselineFile}),/baseline/i);
 assert.deepEqual((await readdir(root)).sort(),['baseline.json','settings.json']);
 await writeFile(baselineFile,JSON.stringify(before));
 await runLocalMonitor({action:'init',dir,settingsFile,baselineFile});
 const start=Date.now()+10;
 const observe=async(id,offset,severity,extra={})=>{
   await writeFile(reportFile,JSON.stringify({...report(id,new Date(start+offset).toISOString(),severity),...extra}));
   return runLocalMonitor({action:'observe',dir,baselineFile,reportFile});
 };
 assert.equal((await observe('one',10,'P0')).health,'watching');
 assert.equal((await observe('two',20,'P0')).health,'alert');
 const state=await readFile(join(dir,'state.json'),'utf8');
 await assert.rejects(observe('malformed',30,null,{comparison_observations:[]}),/inventory/i);
 assert.equal(await readFile(join(dir,'state.json'),'utf8'),state);
 assert.equal((await observe('baseline',40,'P1')).health,'still_failing');
 assert.equal((await readdir(join(dir,'inbox'))).length,1);
 assert.equal((await observe('pass',50,null)).health,'healthy');
 const files=await readdir(join(dir,'inbox'));
 assert.equal(files.length,2);
 assert.deepEqual((await Promise.all(files.map(async file=>JSON.parse(await readFile(join(dir,'inbox',file),'utf8')).type))).sort(),['recovery','regression']);
});

test('a legacy initialized baseline is rejected before a new bound network audit',async()=>{
 const http=await import('node:http');
 const {createHash}=await import('node:crypto');
 const {mkdtemp,writeFile,readFile,readdir}=await import('node:fs/promises');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const {runLocalMonitor}=await import('../src/verification/local-monitor.mjs');
 const root=await mkdtemp(join(tmpdir(),'optbrew-legacy-runner-'));
 const dir=join(root,'runner'),settingsFile=join(root,'settings.json'),baselineFile=join(root,'baseline.json');
 let requests=0;
 const server=http.createServer((req,res)=>{requests++;res.end('unexpected');});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try {
   const site_url='http://127.0.0.1:'+server.address().port+'/';
   const localSettings={...settings,site_url,environment:'preview'};
   const before={...report('base',new Date(Date.now()-5000).toISOString(),null),target:{url:site_url,class:'preview'},
     normalized_urls:[site_url],comparison_measured:[site_url+'|title-present-unique'],
     comparison_observations:[{url:site_url,check_id:'title-present-unique',status:'pass'}]};
   await writeFile(settingsFile,JSON.stringify(localSettings));
   await writeFile(baselineFile,JSON.stringify(before));
   await runLocalMonitor({action:'init',dir,settingsFile,baselineFile});
   // Simulate a state initialized by the old implementation with a legacy baseline.
   const legacy={...before};delete legacy.comparison_observations;
   await writeFile(baselineFile,JSON.stringify(legacy));
   const stateFile=join(dir,'state.json'),state=JSON.parse(await readFile(stateFile,'utf8'));
   state.baseline_digest=createHash('sha256').update(JSON.stringify(legacy)+'\n').digest('hex');
   await writeFile(stateFile,JSON.stringify(state));
   await assert.rejects(runLocalMonitor({action:'run',dir,baselineFile}),/inventory.*rerun/i);
   assert.equal(requests,0);
   assert.deepEqual((await readdir(dir)).sort(),['inbox','state.json']);
 } finally {await new Promise(resolve=>server.close(resolve));}
});
