export function validPublicHost(host){
 if(typeof host!=='string'||host.length>253||!host.includes('.')||/^\d+(?:\.\d+){3}$/.test(host))return false;
 const labels=host.split('.');
 return labels.every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))&&!/^\d+$/.test(labels.at(-1));
}

const PERMISSIONS=new Set(['siteOwner','siteFullUser','siteRestrictedUser']);
const urlFor=value=>{
  if(typeof value!=='string'||value.length>240)return null;
  const url=URL.parse(value);
  return url&&['https:','http:'].includes(url.protocol)&&!url.username&&!url.password&&!url.search&&!url.hash?url:null;
};
export function matchingSearchConsoleProperties(target,payload){
  const url=urlFor(target);
  if(!url||!validPublicHost(url.hostname))throw new TypeError('Invalid website target');
  if(!payload||typeof payload!=='object'||Array.isArray(payload)||payload.error)throw new Error('Unverified Search Console property listing');
  if(payload.siteEntry===undefined&&Object.keys(payload).length===0)return [];
  if(!Array.isArray(payload.siteEntry)||payload.siteEntry.length>10000)throw new Error('Unverified Search Console property listing');
  const candidates=new Map();
  for(const entry of payload.siteEntry){
    if(!PERMISSIONS.has(entry?.permissionLevel)||typeof entry.siteUrl!=='string')continue;
    const property=entry.siteUrl;
    const domain=property.match(/^sc-domain:((?:[a-z0-9-]+\.)+[a-z0-9-]+)$/i)?.[1].toLowerCase();
    const prefix=urlFor(property);
    if(domain){
      if(url.hostname===domain||url.hostname.endsWith('.'+domain))candidates.set(property,{property,kind:'domain',scopeMatch:'broader',permission:entry.permissionLevel});
    }else if(prefix?.href===property&&url.origin===prefix.origin&&(url.pathname===prefix.pathname||url.pathname.startsWith(prefix.pathname.endsWith('/')?prefix.pathname:prefix.pathname+'/'))){
      candidates.set(property,{property,kind:'url-prefix',scopeMatch:prefix.href===url.href?'exact':'broader',permission:entry.permissionLevel});
    }
  }
  return [...candidates.values()].sort((a,b)=> (a.scopeMatch==='exact'?0:1)-(b.scopeMatch==='exact'?0:1)||(a.kind==='url-prefix'?0:1)-(b.kind==='url-prefix'?0:1)||b.property.length-a.property.length||a.property.localeCompare(b.property));
}

// Only explicitly configured, canonical, unescaped directory paths qualify.
export const validAnalyticsPath = path => typeof path === 'string' && path.length <= 160 &&
 /^(?:\/[A-Za-z0-9_-]+)+\/$/.test(path);

export function gaScopeFilter(binding){
 const {host,streamId,pagePath}=binding??{};
 if(pagePath!==undefined&&!validAnalyticsPath(pagePath))throw new TypeError('Invalid exact GA4 page path');
 if(!validPublicHost(host)||typeof streamId!=='string'||! /^[1-9]\d{0,19}$/.test(streamId))throw new TypeError('An exact website host and web stream are required');
 return {andGroup:{expressions:[
  {filter:{fieldName:'hostName',stringFilter:{matchType:'EXACT',value:host,caseSensitive:false}}},
  {filter:{fieldName:'streamId',stringFilter:{matchType:'EXACT',value:streamId,caseSensitive:true}}},
  ...(pagePath?[{filter:{fieldName:'pagePath',stringFilter:{matchType:'EXACT',value:pagePath,caseSensitive:true}}}]:[]),
 ]}};
}
