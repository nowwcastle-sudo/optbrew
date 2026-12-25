import test from 'node:test';
import assert from 'node:assert/strict';
import { desktopGoogleGrant, googleConsentInstructions, googleConsentTimeout } from '../src/performance/google-desktop-oauth.mjs';

const scope='https://www.googleapis.com/auth/webmasters.readonly';
const binding={provider:'google-search-console',property:'sc-domain:fixture.example',scope};
const client={installed:{client_id:'fixture.apps.googleusercontent.com',client_secret:'fixture-client-secret',
 auth_uri:'https://accounts.google.com/o/oauth2/auth',token_uri:'https://oauth2.googleapis.com/token'}};
test('desktop consent uses loopback and PKCE, rejects wrong state, exchanges one exact code and scope',async()=>{
 let redirected, endpointCalls=0;
 const grant=await desktopGoogleGrant({binding,client,announce:async link=>{
   const u=new URL(link);assert.equal(u.origin,'https://accounts.google.com');
   assert.equal(u.searchParams.get('scope'),scope);assert.equal(u.searchParams.get('prompt'),'select_account consent');assert.equal(u.searchParams.get('code_challenge_method'),'S256');
   assert(!link.includes('fixture-client-secret'));
   redirected=new URL(u.searchParams.get('redirect_uri'));assert.equal(redirected.hostname,'127.0.0.1');
   const bad=new URL(redirected);bad.searchParams.set('state','wrong');bad.searchParams.set('code','wrong');
   assert.equal((await fetch(bad)).status,400);
   const good=new URL(redirected);good.searchParams.set('state',u.searchParams.get('state'));good.searchParams.set('code','fixture-code');
   assert.equal((await fetch(good)).status,200);
 },fetcher:async (url,opts)=>{
   endpointCalls++;assert.equal(url,'https://oauth2.googleapis.com/token');assert.equal(opts.redirect,'error');
   const params=new URLSearchParams(opts.body);assert.equal(params.get('code'),'fixture-code');
   assert.equal(params.get('redirect_uri'),redirected.href);assert(params.get('code_verifier').length>=43);
   return new Response(JSON.stringify({access_token:'fixture-token-value',scope,expires_in:3600,token_type:'Bearer'}),
      {headers:{'Content-Type':'application/json'}});
 }});
 assert.equal(endpointCalls,1);assert.equal(grant.property,binding.property);assert.deepEqual(grant.scopes,[scope]);
});
test('wider or missing OAuth scope is refused and non-Google requested scopes do not announce consent',async()=>{
 let announces=0;
 await assert.rejects(desktopGoogleGrant({binding:{...binding,scope:'unexpected'},client,announce:()=>announces++}),/read.only/i);
 assert.equal(announces,0);
 await assert.rejects(desktopGoogleGrant({binding,client,announce:async link=>{
   const u=new URL(link),cb=new URL(u.searchParams.get('redirect_uri'));cb.searchParams.set('state',u.searchParams.get('state'));cb.searchParams.set('code','fixture-code');
   await fetch(cb);
 },fetcher:async()=>new Response(JSON.stringify({access_token:'fixture-token-value',scope:scope+' other',expires_in:3600,token_type:'Bearer'}),{headers:{'Content-Type':'application/json'}})}),/scope/i);
});

test('direct performance entry confirms the exact property then writes API provenance, not file provenance',async()=>{
 const {runGooglePerformanceReport}=await import('../src/performance/google-operator.mjs');
 const {mkdtemp,readFile,readdir}=await import('node:fs/promises');
 const {join}=await import('node:path');const {tmpdir}=await import('node:os');
 const root=await mkdtemp(join(tmpdir(),'optbrew-google-'));
 const out=join(root,'report');
 let confirmations=0,grantCalls=0,queries=0;
 const b={provider:binding.provider,property:binding.property,account:'work',asset:'fixture',timezone:'America/Los_Angeles'};
 const options={binding:b,client,start:'2026-12-10',end:'2026-12-11',outDir:out,lang:'en',
   confirm:async request=>{confirmations++;assert.equal(request.property,b.property);assert.equal(request.scope,scope);return true;},
   announce:()=>{},
   authorize:async ({binding:approved})=>{grantCalls++;return{property:approved.property,scopes:[scope],
     expiresAt:new Date(Date.now()+3600000).toISOString(),accessToken:'fixture-token-value'};},
   fetcher:async (url,opts)=>{queries++;assert(url.includes(encodeURIComponent(b.property)));assert.equal(opts.method,'POST');
    return new Response(JSON.stringify({responseAggregationType:'byProperty',rows:[{keys:['2026-12-10'],clicks:1,impressions:2},{keys:['2026-12-11'],clicks:3,impressions:4}]}),{headers:{'Content-Type':'application/json'}});}
 };
 const result=await runGooglePerformanceReport(options);
 assert.equal(confirmations,1);assert.equal(grantCalls,1);assert.equal(queries,1);
 const html=await readFile(result.html,'utf8');assert.match(html,/API query/);assert.doesNotMatch(html,/Official export|fixture-token-value|fixture-client-secret/);
 await assert.rejects(runGooglePerformanceReport({...options,outDir:join(root,'denied'),confirm:()=>false}),/cancel/i);
 assert.deepEqual(await readdir(root),['report']);assert.equal(grantCalls,1);
 await assert.rejects(runGooglePerformanceReport({...options,outDir:join(root,'invalid'),binding:{...b,scope:'other'}}),/binding/i);
 assert.equal(grantCalls,1);
});

test('CLI refuses to start consent from noninteractive input',async()=>{
 const {spawnSync}=await import('node:child_process');
 const {fileURLToPath}=await import('node:url');
 const cli=fileURLToPath(new URL('../bin/optbrew.mjs',import.meta.url));
 const result=spawnSync(process.execPath,[cli,'performance','--google','binding.json','--oauth-client','desktop.json',
   '--start','2026-12-10','--end','2026-12-11','--out','never-created'],{encoding:'utf8'});
 assert.notEqual(result.status,0);assert.match(result.stderr,/interactive terminal/i);
});

test('CLI Google site connection stops before prompts or files until the public app is verified',async()=>{
 const {spawnSync}=await import('node:child_process');
 const {fileURLToPath}=await import('node:url');
 const {mkdtemp,readdir}=await import('node:fs/promises');
 const {tmpdir}=await import('node:os');const {join}=await import('node:path');
 const cli=fileURLToPath(new URL('../bin/optbrew.mjs',import.meta.url));
 const cwd=await mkdtemp(join(tmpdir(),'optbrew-public-google-'));
 const result=spawnSync(process.execPath,[cli,'performance','--site','https://example.com/','--provider','ga4',
   '--start','2026-12-10','--end','2026-12-11','--out','never-created','--lang','ko'],{cwd,encoding:'utf8'});
 assert.notEqual(result.status,0);
 assert.match(result.stderr,/Google의 앱 확인/);assert.match(result.stderr,/--import/);
 assert.doesNotMatch(result.stderr,/interactive terminal/i);
 assert.deepEqual(await readdir(cwd),[]);
});

test('public Desktop OAuth config can use PKCE without a client secret; only approved public config is default',async()=>{
 const {desktopClientConfig}=await import('../src/performance/google-desktop-oauth.mjs');
 const {publicGoogleClientConfig}=await import('../src/performance/google-public-client.mjs');
 assert.equal(desktopClientConfig({installed:{client_id:'fixture.apps.googleusercontent.com'}}).secret,null);
 assert.throws(()=>publicGoogleClientConfig(),/public.*verification|not available/i);
 assert.throws(()=>publicGoogleClientConfig({status:'testing',client_id:'fixture.apps.googleusercontent.com'}),/public.*verification|not available/i);
 assert.deepEqual(publicGoogleClientConfig({status:'verified',client_id:'fixture.apps.googleusercontent.com',scopes:['https://www.googleapis.com/auth/webmasters.readonly','https://www.googleapis.com/auth/analytics.readonly']}),{installed:{client_id:'fixture.apps.googleusercontent.com'}});
});

test('public PKCE-only token exchange does not send a secret',async()=>{
 let count=0;
 const grant=await desktopGoogleGrant({binding,client:{installed:{client_id:'fixture.apps.googleusercontent.com'}},
  announce:async link=>{const u=new URL(link);const cb=new URL(u.searchParams.get('redirect_uri'));cb.searchParams.set('state',u.searchParams.get('state'));cb.searchParams.set('code','fixture-code');assert.equal((await fetch(cb)).status,200);},
  fetcher:async(url,opts)=>{count++;const params=new URLSearchParams(opts.body);assert.equal(url,'https://oauth2.googleapis.com/token');assert.equal(params.has('client_secret'),false);assert.ok(params.get('code_verifier').length>=43);return new Response(JSON.stringify({access_token:'fixture-token-value',scope,expires_in:3600,token_type:'Bearer'}),{headers:{'Content-Type':'application/json'}});}
 });
 assert.equal(count,1);assert.deepEqual(grant.scopes,[scope]);
});

test('OAuth consent instructions name same computer, five minutes, retry and cancel in both languages',()=>{
 assert.match(googleConsentInstructions('en'),/same computer/);
 assert.match(googleConsentInstructions('en'),/5 minutes/);
 assert.match(googleConsentInstructions('en'),/rerun the same command/);
 assert.match(googleConsentInstructions('en'),/Ctrl\+C/);
 assert.match(googleConsentInstructions('ko'),/같은 PC/);
 assert.match(googleConsentInstructions('ko'),/5분/);
 assert.match(googleConsentInstructions('ko'),/같은 명령/);
 assert.match(googleConsentInstructions('ko'),/Ctrl\+C/);
 assert.match(googleConsentTimeout('ko'),/기존 링크를 사용하지 마세요/);
});
test('expired local OAuth callback is closed and never exchanges authorization',async()=>{
 let callback, grantCalls=0;
 await assert.rejects(desktopGoogleGrant({binding,client,timeoutMs:1000,lang:'en',announce:link=>{
   const u=new URL(link);callback=new URL(u.searchParams.get('redirect_uri'));callback.searchParams.set('state',u.searchParams.get('state'));callback.searchParams.set('code','fixture-code');
 },fetcher:async()=>{grantCalls++;assert.fail('expired authorization must not be exchanged');}}),/timed out.*Discard the expired link.*rerun the same command/);
 assert.equal(grantCalls,0);
 await assert.rejects(fetch(callback),/fetch failed|network|ECONNREFUSED/i);
 assert.equal(grantCalls,0);
});
