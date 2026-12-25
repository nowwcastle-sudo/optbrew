import { lstat, open } from 'node:fs/promises';
import { createBoundGoogleReader, readSearchConsolePropertyList, readMatchingAnalyticsStreams } from './google-http.mjs';
import { createHash } from 'node:crypto';
import { gaScopeFilter, matchingSearchConsoleProperties, validAnalyticsPath, validPublicHost } from './google-property-selection.mjs';
import { readAnalyticsTopPages, readGooglePerformance } from './google-readonly.mjs';
import { desktopClientConfig, desktopGoogleGrant, readOnlyGoogleScope } from './google-desktop-oauth.mjs';
import { readAggregateFile, writePerformanceRows } from './report.mjs';

const trustedStreamSelection=Symbol('selected GA4 web stream');
/** Explicit local JSON input, bounded and never echoed. */
export async function readGoogleConfig(file) {
 const handle=await open(file,'r');
 try {
   const stat=await handle.stat();
   if(!stat.isFile()||stat.size>65536)throw new Error('Google configuration file too large');
   const bytes=Buffer.alloc(65537);let size=0;
   while(size<bytes.length){const {bytesRead}=await handle.read(bytes,size,bytes.length-size,size);if(!bytesRead)break;size+=bytesRead;}
   if(size>=bytes.length)throw new Error('Google configuration file too large');
   return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,size)).replace(/^\uFEFF/,''));
 } catch {throw new Error('Invalid Google configuration file');}
 finally {await handle.close();}
}
export async function runGooglePerformanceReport({binding,client,start,end,outDir,lang,file,confirm,announce,
 authorize=desktopGoogleGrant,fetcher=globalThis.fetch,selectionProof,requestedTarget}) {
 const keys=['provider','property','account','asset','timezone',...(selectionProof===trustedStreamSelection?['host','streamId','pagePath']:[])];
 const scope=readOnlyGoogleScope(binding?.provider);
 if(!scope || !binding || Object.keys(binding).some(key=>!keys.includes(key)) || typeof confirm!=='function') {
   throw new TypeError('Invalid Google binding');
 }
 const approved={...binding,scope};
 if(binding.provider==='google-analytics'){
   if(selectionProof!==trustedStreamSelection)throw new TypeError('Invalid Google binding: GA4 requires a selected, verified website stream. Use --site <root-website-url> --provider ga4.');
   gaScopeFilter(approved);
 }
 desktopClientConfig(client);
 try{await lstat(outDir);throw new Error('Performance output directory already exists');}
 catch(error){if(error.code!=='ENOENT')throw error;}
 const imported=file?await readAggregateFile(file):[];
 const created=new Date().toISOString();
 const reader=createBoundGoogleReader({binding:approved,
   obtainGrant:()=>authorize({binding:approved,client,announce,fetcher,lang}),fetcher});
 const rows=await readGooglePerformance({binding:approved,start,end,collected_at:created},async request=>{
   // readGooglePerformance validates the exact property, date and metadata before calling this function.
   if(!await confirm({...approved,start,end,...(requestedTarget&&{requestedTarget})})) throw new Error('Google report cancelled');
   return reader(request);
 });
 // The operator approved this property's report above; the page breakdown is part of it, on the same binding and reader.
 const pages=binding.provider==='google-analytics'&&!binding.pagePath?await readAnalyticsTopPages({binding:approved,start,end,collected_at:created},reader):null;
 return writePerformanceRows({rows:[...imported,...rows],outDir,lang,pages});
}

/** Match the audited site before displaying property candidates, then require a second precise confirmation. */
export async function runSearchConsoleSelection({target,client,start,end,outDir,lang,file,confirmListing,choose,confirm,announce,
 authorize=desktopGoogleGrant,fetcher=globalThis.fetch}){
 const scope=readOnlyGoogleScope('google-search-console');
 desktopClientConfig(client);
 const normalized=URL.parse(target);
 if(!normalized||!['http:','https:'].includes(normalized.protocol)||normalized.username||normalized.password||normalized.search||normalized.hash||normalized.href.length>240||!validPublicHost(normalized.hostname)||
    typeof confirmListing!=='function'||typeof choose!=='function'||typeof confirm!=='function')throw new TypeError('Invalid website target or approval callbacks');

 const startDate=Date.parse(start+'T00:00:00Z'),endDate=Date.parse(end+'T00:00:00Z');
 const exact=(value,stamp)=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(stamp)&&new Date(stamp).toISOString().slice(0,10)===value;
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 if(!exact(start,startDate)||!exact(end,endDate)||endDate<startDate||endDate-startDate>92*86400000||end>today)throw new Error('Invalid report period');
 try{await lstat(outDir);throw new Error('Performance output directory already exists');}catch(error){if(error.code!=='ENOENT')throw error;}
 if(file)await readAggregateFile(file);

 if(!await confirmListing({target:normalized.href,scope,start,end}))throw new Error('Google property listing cancelled');
 const grant=await authorize({binding:{provider:'google-search-console',property:'site-selection',scope},client,announce,fetcher,lang});
 const candidates=matchingSearchConsoleProperties(normalized.href,await readSearchConsolePropertyList({grant,fetcher}));
 if(!candidates.length)throw new Error('No matching Search Console property selected: no accessible match; verify the correct account or use an official export');
 const selected=await choose(candidates.map(x=>Object.freeze({...x})));
 if(!candidates.some(x=>x.property===selected))throw new Error('No matching property selected');
 const binding={provider:'google-search-console',property:selected,account:'gsc-property',asset:createHash('sha256').update(selected).digest('hex'),timezone:'America/Los_Angeles'};
 return runGooglePerformanceReport({binding,client,start,end,outDir,lang,file,confirm,announce,fetcher,requestedTarget:normalized.href,
   authorize:async()=>({...grant,property:selected})});
}

export async function runAnalyticsSelection({target,client,start,end,outDir,lang,file,confirmListing,choose,confirm,announce,
 authorize=desktopGoogleGrant,fetcher=globalThis.fetch}){
 const scope=readOnlyGoogleScope('google-analytics');
 desktopClientConfig(client);
 const normalized=URL.parse(target);
 if(!normalized||!['http:','https:'].includes(normalized.protocol)||normalized.username||normalized.password||normalized.search||normalized.hash||normalized.href.length>240||!validPublicHost(normalized.hostname)||
    typeof confirmListing!=='function'||typeof choose!=='function'||typeof confirm!=='function')throw new TypeError('Invalid website target or approval callbacks');
 if(normalized.port||(normalized.pathname!=='/'&&(!validAnalyticsPath(normalized.pathname)||target!==normalized.href)))throw new TypeError('Analytics site selection requires an exact canonical website page');
 const sd=Date.parse(start+'T00:00:00Z'),ed=Date.parse(end+'T00:00:00Z');
 const valid=(v,d)=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(d)&&new Date(d).toISOString().slice(0,10)===v;
 if(!valid(start,sd)||!valid(end,ed)||ed<sd||ed-sd>92*86400000||end>new Date(Date.now()+14*3600000).toISOString().slice(0,10))throw new Error('Invalid report period');
 try{await lstat(outDir);throw new Error('Performance output directory already exists');}catch(error){if(error.code!=='ENOENT')throw error;}
 if(file)await readAggregateFile(file);
 if(!await confirmListing({target:normalized.href,scope,start,end}))throw new Error('Google Analytics metadata listing cancelled');
 const grant=await authorize({binding:{provider:'google-analytics',property:'site-selection',scope},client,announce,fetcher,lang});
 const candidates=await readMatchingAnalyticsStreams({grant,target:normalized.href,fetcher});
 if(!candidates.length)throw new Error('No matching Analytics web stream selected: check the Google account and exact root URL configured for the stream, or use an official aggregate export offline');
 const chosen=await choose(candidates.map(x=>Object.freeze({...x})));
 const selected=candidates.find(x=>x.property===chosen?.property&&x.streamId===chosen.streamId&&x.host===chosen.host&&x.pagePath===chosen.pagePath&&x.timezone===chosen.timezone);
 if(!selected)throw new Error('No matching Analytics web stream selected');
 const binding={provider:'google-analytics',property:selected.property,host:selected.host,streamId:selected.streamId,...(selected.pagePath&&{pagePath:selected.pagePath}),timezone:selected.timezone,account:'ga-property',asset:createHash('sha256').update(JSON.stringify([selected.property,selected.streamId,selected.host,...(selected.pagePath?[selected.pagePath]:[])])).digest('hex')};
 return runGooglePerformanceReport({binding,client,start,end,outDir,lang,file,confirm,announce,fetcher,selectionProof:trustedStreamSelection,requestedTarget:normalized.href,
  authorize:async()=>({...grant,property:selected.property})});
}
