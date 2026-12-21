const PERMISSIONS=new Set(['siteOwner','siteFullUser','siteRestrictedUser']);
const urlFor=value=>{
  if(typeof value!=='string'||value.length>240)return null;
  const url=URL.parse(value);
  return url&&['https:','http:'].includes(url.protocol)&&!url.username&&!url.password&&!url.search&&!url.hash?url:null;
};
export function matchingSearchConsoleProperties(target,payload){
  const url=urlFor(target);
  if(!url)throw new TypeError('Invalid website target');
  if(!Array.isArray(payload?.siteEntry)||payload.siteEntry.length>10000)throw new Error('Unverified Search Console property listing');
  const candidates=new Map();
  for(const entry of payload.siteEntry){
    if(!PERMISSIONS.has(entry?.permissionLevel)||typeof entry.siteUrl!=='string')continue;
    const property=entry.siteUrl;
    const domain=property.match(/^sc-domain:((?:[a-z0-9-]+\.)+[a-z0-9-]+)$/i)?.[1].toLowerCase();
    const prefix=urlFor(property);
    if(domain){
      if(url.hostname===domain||url.hostname.endsWith('.'+domain))candidates.set(property,{property,kind:'domain',permission:entry.permissionLevel});
    }else if(prefix?.href===property&&url.href.startsWith(property)){
      candidates.set(property,{property,kind:'url-prefix',permission:entry.permissionLevel});
    }
  }
  return [...candidates.values()].sort((a,b)=> (a.kind==='url-prefix'?0:1)-(b.kind==='url-prefix'?0:1)||b.property.length-a.property.length||a.property.localeCompare(b.property));
}

export function gaScopeFilter(binding){
 const {host,streamId}=binding??{};
 if(host===undefined&&streamId===undefined)return null;
 if(typeof host!=='string'||! /^(?:[a-z0-9-]+\.)+[a-z0-9-]+$/.test(host)||host.length>253||typeof streamId!=='string'||! /^[1-9]\d{0,19}$/.test(streamId))throw new TypeError('An exact website host and web stream are required');
 return {andGroup:{expressions:[
  {filter:{fieldName:'hostName',stringFilter:{matchType:'EXACT',value:host,caseSensitive:false}}},
  {filter:{fieldName:'streamId',stringFilter:{matchType:'EXACT',value:streamId,caseSensitive:true}}},
 ]}};
}
