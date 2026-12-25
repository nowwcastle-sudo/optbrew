import test from 'node:test';
import assert from 'node:assert/strict';
import {matchingSearchConsoleProperties} from '../src/performance/google-property-selection.mjs';
test('authorized matching GSC properties distinguish domain from exact URL prefix',()=>{
 const payload={siteEntry:[
  {siteUrl:'sc-domain:example.com',permissionLevel:'siteFullUser'},
  {siteUrl:'https://www.example.com/',permissionLevel:'siteOwner'},
  {siteUrl:'https://www.example.com/services/',permissionLevel:'siteRestrictedUser'},
  {siteUrl:'http://www.example.com/',permissionLevel:'siteOwner'},
  {siteUrl:'sc-domain:notexample.com',permissionLevel:'siteOwner'},
  {siteUrl:'sc-domain:example.com.evil.test',permissionLevel:'siteOwner'},
  {siteUrl:'sc-domain:www.example.com',permissionLevel:'siteUnverifiedUser'},
  {siteUrl:'sc-creator-profile:tiktok.com/user/example',permissionLevel:'siteOwner'},
 ]};
 assert.deepEqual(matchingSearchConsoleProperties('https://www.example.com/services/intro',payload).map(x=>[x.property,x.kind]),[
  ['https://www.example.com/services/','url-prefix'],
  ['https://www.example.com/','url-prefix'],
  ['sc-domain:example.com','domain'],
 ]);
 assert.deepEqual(matchingSearchConsoleProperties('https://www.example.com/other',payload).map(x=>x.property),['https://www.example.com/','sc-domain:example.com']);
 assert.deepEqual(matchingSearchConsoleProperties('https://unrelated.test/',payload),[]);
 assert.throws(()=>matchingSearchConsoleProperties('https://user:pass@example.com/',payload),/target/i);
});
test('missing or malformed property listings are not a confirmed empty account',()=>{
 assert.throws(()=>matchingSearchConsoleProperties('https://example.com/',{error:'fixture'}),/listing/i);
 assert.throws(()=>matchingSearchConsoleProperties('https://example.com/',{siteEntry:'invalid'}),/listing/i);
 assert.deepEqual(matchingSearchConsoleProperties('https://example.com/',{siteEntry:[]}),[]);
});
test('read only selector shows only matching candidates and requires explicit selection before reporting',async()=>{
 const {runSearchConsoleSelection}=await import('../src/performance/google-operator.mjs');
 const {mkdtemp}=await import('node:fs/promises'); const {join}=await import('node:path'); const {tmpdir}=await import('node:os');
 const root=await mkdtemp(join(tmpdir(),'optbrew-select-gsc-'));
 const scope='https://www.googleapis.com/auth/webmasters.readonly';
 const calls=[];
 const client={installed:{client_id:'fixture.apps.googleusercontent.com',client_secret:'fixture-secret'}};
 const fetcher=async(url,request)=>{
   calls.push([url,request.method]);
   const data=url.endsWith('/sites')?{siteEntry:[{siteUrl:'sc-domain:example.com',permissionLevel:'siteOwner'},{siteUrl:'sc-domain:private.test',permissionLevel:'siteOwner'}]}:{responseAggregationType:'byProperty',rows:[{keys:['2026-12-01'],clicks:1,impressions:5}]};
   return new Response(JSON.stringify(data),{status:200,headers:{'content-type':'application/json'}});
 };
 const opts={target:'https://example.com/',client,start:'2026-12-01',end:'2026-12-01',outDir:join(root,'report'),lang:'en',
    confirmListing:async()=>true, choose:async candidates=>{assert.equal(candidates.length,1);assert.equal(candidates[0].scopeMatch,'broader');return candidates[0].property;},
    confirm:async params=>{assert.equal(params.property,'sc-domain:example.com');assert.equal(params.requestedTarget,'https://example.com/');return true;},announce:()=>{},
    authorize:async({binding})=>({property:binding.property,scopes:[scope],accessToken:'synthetic-token-value',expiresAt:'2099-01-01T00:00:00Z'}),fetcher};

 await assert.rejects(runSearchConsoleSelection({...opts,start:'2026-12-10',end:'2026-12-01',confirmListing:async()=>assert.fail('invalid period must not request property access')}),/period/i);
 await assert.rejects(runSearchConsoleSelection({...opts,outDir:root,confirmListing:async()=>assert.fail('existing output must not request property access')}),/already exists/i);

 await assert.rejects(runSearchConsoleSelection({...opts,choose:async()=>null}),/selected/i);
 assert.equal(calls.length,1);
 calls.length=0;
 await assert.rejects(runSearchConsoleSelection({...opts,confirm:async params=>{
   assert.equal(params.property,'sc-domain:example.com');assert.equal(params.requestedTarget,'https://example.com/');return false;
 }}),/cancel/i);
 assert.deepEqual(calls,[['https://www.googleapis.com/webmasters/v3/sites','GET']]);
 calls.length=0;
 const receipt=await runSearchConsoleSelection(opts);
 assert.equal(receipt.count,2);
 assert.deepEqual(calls,[['https://www.googleapis.com/webmasters/v3/sites','GET'],['https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Aexample.com/searchAnalytics/query','POST']]);
});
test('GA4 scope uses both verified stream ID and exact host, and makes scope a ledger identity',async()=>{
 const {readGooglePerformance}=await import('../src/performance/google-readonly.mjs');
 const {createBoundGoogleReader}=await import('../src/performance/google-http.mjs');
 const scope='https://www.googleapis.com/auth/analytics.readonly';
 const binding={provider:'google-analytics',scope,property:'properties/123',account:'test',asset:'test',timezone:'Asia/Seoul',host:'www.example.com',streamId:'321'};
 const calls=[];
 const reader=createBoundGoogleReader({binding,obtainGrant:async()=>({property:binding.property,scopes:[scope],accessToken:'synthetic-opaque-token',expiresAt:'2099-01-01T00:00:00Z'}),fetcher:async(url,opts)=>{
  calls.push(JSON.parse(opts.body));
  return new Response(JSON.stringify({rows:[{metricValues:[{value:'1'},{value:'2'}]}],rowCount:1,metricHeaders:[{name:'sessions'},{name:'keyEvents'}],metadata:{timeZone:'Asia/Seoul'}}),{status:200,headers:{'content-type':'application/json'}});
 }});
 const rows=await readGooglePerformance({binding,start:'2026-12-01',end:'2026-12-07',collected_at:'2026-12-19T00:00:00Z'},reader);
 assert.deepEqual(calls[0].dimensionFilter,{andGroup:{expressions:[
  {filter:{fieldName:'hostName',stringFilter:{matchType:'EXACT',value:'www.example.com',caseSensitive:false}}},
  {filter:{fieldName:'streamId',stringFilter:{matchType:'EXACT',value:'321',caseSensitive:true}}},
 ]}});
 assert.equal(rows[0].definition,'core-web-stream-host-calendar-v1');
 assert.match(rows[0].filters.segment_code,/^web-[a-f0-9]{64}$/);
 await assert.rejects(reader({endpoint:'https://analyticsdata.googleapis.com/v1beta/properties/123:runReport',property:binding.property,scope,method:'POST',body:{...calls[0],dimensionFilter:undefined}}),/binding/i);
});
test('GA4 discovery reads only metadata, filters to exact host web streams, and binds chosen time zone',async()=>{
 const {readMatchingAnalyticsStreams}=await import('../src/performance/google-http.mjs');
 const scope='https://www.googleapis.com/auth/analytics.readonly';
 const grant={property:'site-selection',scopes:[scope],accessToken:'synthetic-opaque-token',expiresAt:'2099-01-01T00:00:00Z'};
 const calls=[]; const fetcher=async(url,opts)=>{
  const parsed=new URL(url); calls.push([parsed.pathname,opts.method]); let data;
  if(parsed.pathname.endsWith('/accountSummaries'))data={accountSummaries:[{propertySummaries:[{property:'properties/123'},{property:'properties/456'}]}]};
  else if(parsed.pathname.endsWith('/123/dataStreams'))data={dataStreams:[
   {name:'properties/123/dataStreams/321',type:'WEB_DATA_STREAM',webStreamData:{defaultUri:'https://www.example.com'}},
   {name:'properties/123/dataStreams/322',type:'WEB_DATA_STREAM',webStreamData:{defaultUri:'https://private.test'}},
   {name:'properties/123/dataStreams/323',type:'WEB_DATA_STREAM',webStreamData:{defaultUri:'https://www.example.com:8443'}},
   {name:'properties/123/dataStreams/324',type:'WEB_DATA_STREAM',webStreamData:{defaultUri:'https://www.example.com/staging/'}},
  ]};
  else if(parsed.pathname.endsWith('/456/dataStreams'))data={dataStreams:[{name:'properties/456/dataStreams/789',type:'ANDROID_APP_DATA_STREAM'}]};
  else if(parsed.pathname.endsWith('/123'))data={name:'properties/123',timeZone:'Asia/Seoul'};
  else assert.fail('unrelated reporting or metadata request');
  return new Response(JSON.stringify(data),{status:200,headers:{'content-type':'application/json'}});
 };
 const list=await readMatchingAnalyticsStreams({grant,target:'https://www.example.com/',fetcher});
 assert.deepEqual(list,[{property:'properties/123',streamId:'321',host:'www.example.com',timezone:'Asia/Seoul'}]);
 assert.ok(calls.every(([,method])=>method==='GET'));
 assert.equal(calls.length,4);
});
test('GA4 requires operator-selected stream and exact filtered reporting; no manual unverified binding',async()=>{
 const {runAnalyticsSelection,runGooglePerformanceReport}=await import('../src/performance/google-operator.mjs');
 const {mkdtemp}=await import('node:fs/promises'); const {join}=await import('node:path'); const {tmpdir}=await import('node:os');
 const root=await mkdtemp(join(tmpdir(),'optbrew-select-ga-'));
 const scope='https://www.googleapis.com/auth/analytics.readonly',calls=[];
 const client={installed:{client_id:'fixture.apps.googleusercontent.com',client_secret:'fixture-secret'}};
 const fetcher=async(url,opts)=>{
  const u=new URL(url);calls.push([u.pathname,opts.method]);
  const data=u.pathname.endsWith('/accountSummaries')?{accountSummaries:[{propertySummaries:[{property:'properties/123'}]}]}:u.pathname.endsWith('/dataStreams')?{dataStreams:[{name:'properties/123/dataStreams/321',type:'WEB_DATA_STREAM',webStreamData:{defaultUri:'https://www.example.com'}}]}:u.pathname.endsWith('/123')?{name:'properties/123',timeZone:'Asia/Seoul'}:{rows:[{metricValues:[{value:'12'},{value:'2'}]}],metricHeaders:[{name:'sessions'},{name:'keyEvents'}],rowCount:1,metadata:{timeZone:'Asia/Seoul'}};
  if(opts.method==='POST')assert.equal(JSON.parse(opts.body).dimensionFilter.andGroup.expressions[1].filter.stringFilter.value,'321');
  if(opts.method==='POST'&&JSON.parse(opts.body).dimensions)return new Response(JSON.stringify({dimensionHeaders:[{name:'pagePath'}],metricHeaders:[{name:'screenPageViews'}],
   rows:[{dimensionValues:[{value:'/pricing'}],metricValues:[{value:'40'}]},{dimensionValues:[{value:'/<b>x'}],metricValues:[{value:'3'}]}],rowCount:2,metadata:{timeZone:'Asia/Seoul'}}),{status:200,headers:{'content-type':'application/json'}});
  return new Response(JSON.stringify(data),{status:200,headers:{'content-type':'application/json'}});
 };
 const opts={target:'https://www.example.com/',client,start:'2026-12-01',end:'2026-12-07',outDir:join(root,'report'),lang:'en',
  confirmListing:async()=>true,choose:async candidates=>candidates[0],confirm:async b=>{assert.equal(b.host,'www.example.com');assert.equal(b.streamId,'321');assert.equal(b.timezone,'Asia/Seoul');return true;},
  announce:()=>{},authorize:async({binding})=>({property:binding.property,scopes:[scope],accessToken:'synthetic-token-value',expiresAt:'2099-01-01T00:00:00Z'}),fetcher};
 await assert.rejects(runAnalyticsSelection({...opts,choose:async()=>({property:'properties/123',streamId:'999',host:'www.example.com',timezone:'Asia/Seoul'})}),/selected/);
 assert.equal(calls.filter(x=>x[1]==='POST').length,0);
 const receipt=await runAnalyticsSelection(opts);assert.equal(receipt.count,2);
 // One confirmed report: totals, then the top pages of the same stream and host; no other request shape.
 assert.equal(calls.filter(x=>x[1]==='POST').length,2);
 const {readFile}=await import('node:fs/promises');const html=await readFile(receipt.html,'utf8');
 assert.match(html,/Page views by page \(top 20\)/);assert.match(html,/\/pricing<\/td><td>40</);assert.match(html,/\/&lt;b&gt;x/);
 await assert.rejects(runGooglePerformanceReport({...opts,binding:{provider:'google-analytics',property:'properties/123',account:'fixture',asset:'fixture',host:'www.example.com',streamId:'321',timezone:'Asia/Seoul'},outDir:join(root,'unverified')}),/binding/i);
});
test('site matching refuses ambiguous prefix path and Analytics cannot label a subpath as whole-host measurement',async()=>{
 const response={siteEntry:[{siteUrl:'https://example.com/app',permissionLevel:'siteOwner'},{siteUrl:'https://example.com/app/',permissionLevel:'siteOwner'}]};
 assert.deepEqual(matchingSearchConsoleProperties('https://example.com/apple',response),[]);
 assert.deepEqual(matchingSearchConsoleProperties('https://example.com/app/settings',response).map(x=>x.property),['https://example.com/app/','https://example.com/app']);
 const {runAnalyticsSelection}=await import('../src/performance/google-operator.mjs');
 const client={installed:{client_id:'fixture.apps.googleusercontent.com',client_secret:'fixture-secret'}};
 await assert.rejects(runAnalyticsSelection({target:'https://example.com/customer/%2F/',client,confirmListing:async()=>assert.fail('subpath must not list properties'),confirm:async()=>true,choose:async()=>null}),/canonical/i);
});
test('valid empty provider response is distinct from malformed; public website hostname is validated',async()=>{
 const {validPublicHost}=await import('../src/performance/google-property-selection.mjs');
 assert.deepEqual(matchingSearchConsoleProperties('https://example.com/',{}),[]);
 for(const host of ['localhost','example.com.','-a.example.com','a-.example.com','127.0.0.1','a'.repeat(64)+'.com'])assert.equal(validPublicHost(host),false,host);
 assert.equal(validPublicHost('www.example.com'),true);
});


test('GSC trailing slash stays distinct and only legitimate broader properties are offered',()=>{
 const response={siteEntry:['https://example.com/shop/','https://example.com/','sc-domain:example.com'].map(siteUrl=>({siteUrl,permissionLevel:'siteOwner'}))};
 assert.deepEqual(matchingSearchConsoleProperties('https://example.com/shop',response).map(x=>[x.property,x.scopeMatch]),[
   ['https://example.com/','broader'],['sc-domain:example.com','broader'],
 ]);
 assert.deepEqual(matchingSearchConsoleProperties('https://example.com/shop/',response).map(x=>[x.property,x.scopeMatch]),[
   ['https://example.com/shop/','exact'],['https://example.com/','broader'],['sc-domain:example.com','broader'],
 ]);
 response.siteEntry.push({siteUrl:'https://example.com/shop',permissionLevel:'siteOwner'});
 assert.equal(matchingSearchConsoleProperties('https://example.com/shop',response)[0].property,'https://example.com/shop');
 assert.equal(matchingSearchConsoleProperties('https://example.com/shop/',response)[0].property,'https://example.com/shop/');
 assert.equal(matchingSearchConsoleProperties('https://example.com/shop/',response).find(x=>x.property==='https://example.com/shop').scopeMatch,'broader');
});

test('GA4 advanced untrusted binding, even missing both scope fields, fails before approval or OAuth',async()=>{
 const {runGooglePerformanceReport}=await import('../src/performance/google-operator.mjs');
 const binding={provider:'google-analytics',property:'properties/111',account:'fixture',asset:'fixture',timezone:'Asia/Seoul'};
 for(const overrides of [{},{host:'www.example.com'},{streamId:'123'},{host:'www.example.com',streamId:'123'},{host:'invalid/host',streamId:'abc'}]){
   await assert.rejects(runGooglePerformanceReport({binding:{...binding,...overrides},
     confirm:async()=>assert.fail('must not approve unverified GA4 scope'),authorize:async()=>assert.fail('must not authorize'),
     fetcher:async()=>assert.fail('must not send')}),/binding/i);
 }
});

test('GA4 exact-page QA matches configured URI only and enforces case-sensitive pagePath',async()=>{
 const {runAnalyticsSelection}=await import('../src/performance/google-operator.mjs');
 const target='https://www.example.com/site/qa/';
 const property='properties/123';
 const requested=[];
 const mk=(id,defaultUri)=>({name:property+'/dataStreams/'+id,type:'WEB_DATA_STREAM',webStreamData:{defaultUri}});
 const fetcher=async(input,opts)=>{
  const path=new URL(input).pathname;
  let packet;
  if(path.endsWith('/accountSummaries')) packet={accountSummaries:[{propertySummaries:[{property}]}]};
  else if(path.endsWith('/dataStreams')) packet={dataStreams:[
   mk('321',target),mk('322','https://www.example.com/'),mk('323',target+'child/'),mk('324',target.slice(0,-1)+'-sibling/'),mk('325',target.replace('https:','http:')),
   mk('326',target.slice(0,-1)),mk('327',target+'?query=1'),mk('328',target.replace('/qa/','/QA/'))]};
  else if(path.endsWith('/123')) packet={name:property,timeZone:'Asia/Seoul'};
  else {
   assert.equal(path,'/v1beta/properties/123:runReport');
   requested.push(JSON.parse(opts.body));
   packet={rows:[],rowCount:0,metadata:{timeZone:'Asia/Seoul'}};
  }
  return new Response(JSON.stringify(packet),{headers:{'content-type':'application/json'}});
 };
 const {mkdtemp,readFile,rm}=await import('node:fs/promises'); const {join}=await import('node:path'); const {tmpdir}=await import('node:os');
 const root=await mkdtemp(join(tmpdir(),'optbrew-ga-exact-'));
 try{
  const opts={target,client:{installed:{client_id:'fixture.apps.googleusercontent.com',client_secret:'fixture-secret'}},
   start:'2026-12-01',end:'2026-12-02',outDir:join(root,'exact'),lang:'en',confirmListing:async()=>true,
   choose:async c=>{assert.equal(c.length,1);assert.equal(c[0].streamId,'321');assert.equal(c[0].pagePath,'/site/qa/');return c[0];},
   confirm:async x=>{assert.equal(x.pagePath,'/site/qa/');return true;},
   authorize:async({binding})=>({property:binding.property,scopes:[binding.scope],expiresAt:new Date(Date.now()+60_000).toISOString(),accessToken:'fixture-access-token'}),fetcher};
  await assert.rejects(runAnalyticsSelection({...opts,choose:async c=>({...c[0],pagePath:undefined})}),/No matching/);
  assert.equal(requested.length,0);
  await runAnalyticsSelection(opts);
  assert.equal(requested.length,1);
  const expr=requested[0].dimensionFilter.andGroup.expressions.map(x=>x.filter);
  assert.deepEqual(expr.map(x=>x.fieldName),['hostName','streamId','pagePath']);
  assert.deepEqual(expr[2].stringFilter,{matchType:'EXACT',caseSensitive:true,value:'/site/qa/'});
  const html=await readFile(join(opts.outDir,'performance.html'),'utf8');
  assert.match(html,/exact page activity/);
  assert.match(html,/Unknown/);
 }finally{await rm(root,{recursive:true,force:true});}
});
