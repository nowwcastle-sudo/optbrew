import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, writeFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../bin/optbrew.mjs', import.meta.url));
const timestamp = (offset = 0) => new Date(Date.now() + offset).toISOString();
test('local monitor uses durable inbox, preserves one incident across processes and stops on pause or stop', async () => {
  const root = await mkdtemp(join(tmpdir(), 'optbrew-local-monitor-'));
  const dir = join(root, 'runner');
  const settingsFile = join(root, 'settings.json');
  const sampleFile = join(root, 'sample.json');
  const settings = { opted_in: true, target:'fixture', environment:'preview',
    runner_id:'local-runner', destination:'local-inbox', checks:['cta'] };
  await writeFile(settingsFile, JSON.stringify(settings));
  const run = (...args) => {
    const result = spawnSync(process.execPath, [cli,'monitor', ...args,'--dir',dir], { encoding:'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  };
  const tick = async (id, observed_at, overrides = {}) => {
    await writeFile(sampleFile, JSON.stringify({ target:'fixture', environment:'preview', runner_id:'local-runner', check_id:'cta',
      finding_key:'button', scope:'mobile', id, observed_at, measurement:'comparable', verdict:'regression', severity:'P1', ...overrides }));
    return run('tick','--sample',sampleFile);
  };
  assert.equal(run('init','--settings',settingsFile).mode,'active');
  const t = Date.now();
  assert.equal((await tick('first',new Date(t+10).toISOString())).health,'watching');
  assert.equal((await tick('second',new Date(t+20).toISOString())).health,'alert');
  assert.equal((await readdir(join(dir,'inbox'))).length,1);
  const msg = JSON.parse(await readFile(join(dir,'inbox',(await readdir(join(dir,'inbox')))[0]),'utf8'));
  assert.equal(msg.type,'regression');
  assert.equal(msg.destination,'local-inbox');
  assert.equal((await tick('second',new Date(t+20).toISOString())).health,'duplicate');
  assert.equal((await tick('third',new Date(t+30).toISOString())).health,'watching');
  assert.equal((await readdir(join(dir,'inbox'))).length,1);
  assert.equal(run('pause').mode,'paused');
  assert.equal((await tick('fourth',timestamp())).health,'paused');
  assert.equal(run('resume').mode,'active');
  assert.equal((await tick('stale',new Date(t-1000).toISOString())).health,'stale');
  const after = Date.now();
  await tick('fifth',new Date(after+10).toISOString());
  await tick('sixth',new Date(after+20).toISOString());
  assert.equal((await readdir(join(dir,'inbox'))).length,1);
  assert.equal(run('stop').mode,'stopped');
  assert.equal((await tick('seventh',timestamp())).health,'stopped');
  assert.equal((await readdir(join(dir,'inbox'))).length,1);
});
test('external delivery and invalid or untrusted configuration do not initialize a runner', async () => {
  const root = await mkdtemp(join(tmpdir(),'optbrew-local-monitor-'));
  const file = join(root,'settings.json');
  await writeFile(file, JSON.stringify({opted_in:true,target:'x',environment:'preview',
    runner_id:'runner',destination:'external-email',checks:['cta']}));
  const result = spawnSync(process.execPath,[cli,'monitor','init','--dir',join(root,'runner'),'--settings',file],{encoding:'utf8'});
  assert.notEqual(result.status,0);
  assert.deepEqual(await readdir(root),['settings.json']);
});

test('a persisted outbox replays to the same inbox receipt, never a second file', async () => {
  const root = await mkdtemp(join(tmpdir(),'optbrew-local-monitor-'));
  const dir = join(root,'runner');
  const settingsFile=join(root,'settings.json'), sampleFile=join(root,'sample.json');
  await writeFile(settingsFile,JSON.stringify({opted_in:true,target:'fixture',environment:'preview',
    runner_id:'local-runner',destination:'local-inbox',checks:['cta']}));
  const run=(...args)=> {
    const result=spawnSync(process.execPath,[cli,'monitor',...args,'--dir',dir],{encoding:'utf8'});
    assert.equal(result.status,0,result.stderr);
    return JSON.parse(result.stdout);
  };
  run('init','--settings',settingsFile);
  const base=Date.now();
  const set=async (id,offset) => writeFile(sampleFile,JSON.stringify({target:'fixture',environment:'preview',runner_id:'local-runner',
    check_id:'cta',finding_key:'button',scope:'mobile',id,observed_at:new Date(base+offset).toISOString(),
    measurement:'comparable',verdict:'regression',severity:'P1'}));
  await set('one',10); run('tick','--sample',sampleFile);
  await set('two',20); run('tick','--sample',sampleFile);
  const inbox=join(dir,'inbox'), files=await readdir(inbox);
  const delivered=JSON.parse(await readFile(join(inbox,files[0]),'utf8'));
  const state=join(dir,'state.json'), row=JSON.parse(await readFile(state,'utf8'));
  row.outbox=[delivered]; // crash point: receiver has the receipt, sender has not acknowledged it
  await writeFile(state,JSON.stringify(row));
  await set('three',30); run('tick','--sample',sampleFile);
  assert.deepEqual(await readdir(inbox),files);
  assert.equal(run('status').pending,0);
  await writeFile(join(dir,'runner.lock'),'uncertain owner');
  const locked=spawnSync(process.execPath,[cli,'monitor','status','--dir',dir],{encoding:'utf8'});
  assert.notEqual(locked.status,0);
  assert.match(locked.stderr,/Monitor busy or interrupted/);
});

test('report monitor rejects unusable baseline and unmeasured selected checks before creating state',async()=>{
 const {runLocalMonitor}=await import('../src/verification/local-monitor.mjs');
 const root=await mkdtemp(join(tmpdir(),'optbrew-invalid-monitor-'));const dir=join(root,'runner'),settingsFile=join(root,'settings.json'),baselineFile=join(root,'baseline.json');
 const site_url='https://fixture.example/';
 const settings={opted_in:true,target:'fixture',environment:'preview',runner_id:'local-runner',destination:'local-inbox',checks:['title-present-unique','missing'],site_url};
 const baseline={target:{url:site_url,class:'preview'},normalized_urls:[site_url],run_id:'baseline',created_at:'2026-12-01T00:00:00Z',comparison_profile:{version:1,method:'direct',lens:'',engines:'google',rendered_pages:0,technical_measured:1},comparison_findings:[],comparison_measured:[site_url+'|title-present-unique'],comparison_observations:[{url:site_url,check_id:'title-present-unique',status:'pass'}]};
 await writeFile(settingsFile,JSON.stringify(settings));await writeFile(baselineFile,JSON.stringify(baseline));
 await assert.rejects(runLocalMonitor({action:'init',dir,settingsFile,baselineFile}),/baseline/i);
 assert.deepEqual((await readdir(root)).sort(),['baseline.json','settings.json']);
 await writeFile(settingsFile,JSON.stringify({...settings,checks:['title-present-unique']}));await writeFile(baselineFile,JSON.stringify({...baseline,normalized_urls:[]}));
 await assert.rejects(runLocalMonitor({action:'init',dir,settingsFile,baselineFile}),/baseline/i);
 assert.deepEqual((await readdir(root)).sort(),['baseline.json','settings.json']);
});
test('an in-flight audit cannot deliver after pause/resume even with identical wall-clock boundary',async()=>{
 const {runLocalMonitor}=await import('../src/verification/local-monitor.mjs');
 const root=await mkdtemp(join(tmpdir(),'optbrew-monitor-epoch-'));const dir=join(root,'runner'),settingsFile=join(root,'settings.json'),baselineFile=join(root,'baseline.json');
 const site_url='https://fixture.example/';
 const settings={opted_in:true,target:'fixture',environment:'preview',runner_id:'local-runner',destination:'local-inbox',checks:['title-present-unique'],site_url};
 const baseline={target:{url:site_url,class:'preview'},normalized_urls:[site_url],run_id:'baseline',created_at:'2026-12-01T00:00:00Z',comparison_profile:{version:1,method:'direct',lens:'',engines:'google',rendered_pages:0,technical_measured:1},comparison_findings:[],comparison_measured:[site_url+'|title-present-unique'],comparison_observations:[{url:site_url,check_id:'title-present-unique',status:'pass'}]};
 await writeFile(settingsFile,JSON.stringify(settings));await writeFile(baselineFile,JSON.stringify(baseline));await runLocalMonitor({action:'init',dir,settingsFile,baselineFile});
 const pre=await runLocalMonitor({action:'prepare_run',dir,baselineFile});await runLocalMonitor({action:'pause',dir});await runLocalMonitor({action:'resume',dir});
 const state=join(dir,'state.json');const row=JSON.parse(await readFile(state,'utf8'));row.resume_at=pre.resume_at;await writeFile(state,JSON.stringify(row));
 assert.notEqual(row.resume_epoch,pre.resume_epoch);
 assert.equal((await runLocalMonitor({action:'observe',dir,expectedEpoch:pre.resume_epoch})).health,'stale');
 assert.equal((await readdir(join(dir,'inbox'))).length,0);
});
test('outbox persists each acknowledged receipt before a later conflict and pause discards only pending entries',async()=>{
 const {runLocalMonitor}=await import('../src/verification/local-monitor.mjs');const {createHash}=await import('node:crypto');
 const root=await mkdtemp(join(tmpdir(),'optbrew-monitor-partial-'));const dir=join(root,'runner'),settingsFile=join(root,'settings.json');
 await writeFile(settingsFile,JSON.stringify({opted_in:true,target:'fixture',environment:'preview',runner_id:'local-runner',destination:'local-inbox',checks:['cta']}));
 await runLocalMonitor({action:'init',dir,settingsFile});
 const statePath=join(dir,'state.json'),row=JSON.parse(await readFile(statePath,'utf8'));
 const event1={id:'event-one',type:'regression',destination:'local-inbox',check_id:'cta',finding_key:'first'};
 const event2={...event1,id:'event-two',finding_key:'second'};row.outbox=[event1,event2];
 await writeFile(statePath,JSON.stringify(row));const hash=v=>createHash('sha256').update(v).digest('hex');
 await writeFile(join(dir,'inbox',hash(event2.id)+'.json'),'conflicting receipt');
 await assert.rejects(runLocalMonitor({action:'tick',dir}),/receipt conflict/);
 const persisted=JSON.parse(await readFile(statePath,'utf8'));assert.deepEqual(persisted.outbox,[event2]);assert.equal(await readFile(join(dir,'inbox',hash(event1.id)+'.json'),'utf8'),JSON.stringify(event1)+'\n');
 const paused=await runLocalMonitor({action:'pause',dir});assert.equal(paused.discarded,1);assert.equal(paused.pending,0);
});
test('pause and stop never acknowledge while an existing audit holds the guard', async () => {
  const root = await mkdtemp(join(tmpdir(), 'optbrew-local-monitor-'));
  const dir = join(root, 'runner'), settingsFile = join(root, 'settings.json');
  await writeFile(settingsFile, JSON.stringify({ opted_in: true, target:'fixture', environment:'preview',
    runner_id:'local-runner', destination:'local-inbox', checks:['cta'] }));
  const run = (...args) => spawnSync(process.execPath, [cli,'monitor', ...args,'--dir',dir], { encoding:'utf8' });
  assert.equal(run('init','--settings',settingsFile).status, 0);
  const lock = join(dir,'audit.lock');
  const held = 'synthetic owned active audit guard';
  await writeFile(lock, held, { flag:'wx' });
  for (const action of ['pause','stop']) {
    const result = run(action);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /audit is running or interrupted/);
    assert.equal(JSON.parse(run('status').stdout).mode, 'active');
    assert.equal(await readFile(lock,'utf8'), held);
  }
  await unlink(lock); // only the synthetic lock created by this test
  assert.equal(JSON.parse(run('pause').stdout).mode,'paused');
  assert.equal(JSON.parse(run('stop').stdout).mode,'stopped');
});
