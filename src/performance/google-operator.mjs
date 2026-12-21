import { lstat, open } from 'node:fs/promises';
import { createBoundGoogleReader } from './google-http.mjs';
import { readGooglePerformance } from './google-readonly.mjs';
import { desktopClientConfig, desktopGoogleGrant, readOnlyGoogleScope } from './google-desktop-oauth.mjs';
import { readAggregateFile, writePerformanceRows } from './report.mjs';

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
 authorize=desktopGoogleGrant,fetcher=globalThis.fetch}) {
 const keys=['provider','property','account','asset','timezone'];
 const scope=readOnlyGoogleScope(binding?.provider);
 if(!scope || !binding || Object.keys(binding).some(key=>!keys.includes(key)) || typeof confirm!=='function') {
   throw new TypeError('Invalid Google binding');
 }
 const approved={...binding,scope};
 desktopClientConfig(client);
 try{await lstat(outDir);throw new Error('Performance output directory already exists');}
 catch(error){if(error.code!=='ENOENT')throw error;}
 const imported=file?await readAggregateFile(file):[];
 const created=new Date().toISOString();
 const reader=createBoundGoogleReader({binding:approved,
   obtainGrant:()=>authorize({binding:approved,client,announce,fetcher}),fetcher});
 const rows=await readGooglePerformance({binding:approved,start,end,collected_at:created},async request=>{
   // readGooglePerformance validates the exact property, date and metadata before calling this function.
   if(!await confirm({...approved,start,end})) throw new Error('Google report cancelled');
   return reader(request);
 });
 return writePerformanceRows({rows:[...imported,...rows],outDir,lang});
}
