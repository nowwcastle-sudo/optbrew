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
    confirmListing:async()=>true, choose:async candidates=>{assert.equal(candidates.length,1);return candidates[0].property;},
    confirm:async params=>{assert.equal(params.property,'sc-domain:example.com');return true;},announce:()=>{},
    authorize:async({binding})=>({property:binding.property,scopes:[scope],accessToken:'synthetic-token-value',expiresAt:'2099-01-01T00:00:00Z'}),fetcher};

 await assert.rejects(runSearchConsoleSelection({...opts,start:'2026-12-10',end:'2026-12-01',confirmListing:async()=>assert.fail('invalid period must not request property access')}),/period/i);
 await assert.rejects(runSearchConsoleSelection({...opts,outDir:root,confirmListing:async()=>assert.fail('existing output must not request property access')}),/already exists/i);

 await assert.rejects(runSearchConsoleSelection({...opts,choose:async()=>null}),/selected/i);
 assert.equal(calls.length,1);
 calls.length=0;
 const receipt=await runSearchConsoleSelection(opts);
 assert.equal(receipt.count,2);
 assert.deepEqual(calls,[['https://www.googleapis.com/webmasters/v3/sites','GET'],['https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Aexample.com/searchAnalytics/query','POST']]);
});