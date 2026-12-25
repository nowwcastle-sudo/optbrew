import {isDeepStrictEqual} from 'node:util';
import {GoogleConsentTimeoutError} from './google-desktop-oauth.mjs';
import {gaScopeFilter,validAnalyticsPath,validPublicHost} from './google-property-selection.mjs';
import {analyticsTopPagesBody} from './google-readonly.mjs';
const LIMIT = 1_000_000;
const scopes = {
  'google-analytics': 'https://www.googleapis.com/auth/analytics.readonly',
  'google-search-console': 'https://www.googleapis.com/auth/webmasters.readonly',
};
const day = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
  const numeric = Date.parse(value + 'T00:00:00.000Z');
  return Number.isFinite(numeric) && new Date(numeric).toISOString().slice(0, 10) === value ? numeric : NaN;
};
const boundedWindow = (start, end) => day(end) >= day(start) && day(end) - day(start) <= 92 * 86400000;
const keys = (object, allowed) => object && typeof object === 'object' && !Array.isArray(object) &&
  Object.keys(object).every(key => allowed.includes(key));

function aggregateOnly(body, ga, binding) {
  if (ga) {
    const filter=gaScopeFilter(binding);
    if(!isDeepStrictEqual(body?.dimensionFilter??null,filter))return false;
    const range=body?.dateRanges?.[0];
    if(Array.isArray(body?.dimensions))return keys(range,['startDate','endDate'])&&boundedWindow(range.startDate,range.endDate)&&
      isDeepStrictEqual(body,analyticsTopPagesBody(binding,range.startDate,range.endDate));
    if (!keys(body, ['dateRanges', 'metrics', 'limit','dimensionFilter']) ||
        !Array.isArray(body.dateRanges) || body.dateRanges.length !== 1 ||
        !keys(body.dateRanges[0], ['startDate', 'endDate']) ||
        !Array.isArray(body.metrics) || body.metrics.length !== 2 ||
        body.metrics.some((metric, i) => !keys(metric, ['name']) || metric.name !== ['sessions', 'keyEvents'][i]) ||
        body.limit !== '1') return false;
    return boundedWindow(body.dateRanges[0].startDate, body.dateRanges[0].endDate);
  }
  return keys(body, ['startDate', 'endDate', 'dimensions', 'type', 'aggregationType', 'dataState', 'rowLimit']) &&
    boundedWindow(body.startDate, body.endDate) && Array.isArray(body.dimensions) && body.dimensions.length === 1 && body.dimensions[0] === 'date' &&
    body.type === 'web' && body.aggregationType === 'byProperty' && body.dataState === 'final' && body.rowLimit === 93;
}

async function parseJson(response) {
  const declared = Number(response.headers.get('content-length'));
  if (!response.ok) {
    const status = Number(response.status);
    await response.body?.cancel().catch(() => {});
    const hint = ({400:'invalid report request',401:'authorization unavailable',403:'permission or API access denied',404:'property or endpoint unavailable',429:'quota or rate limit'})[status] ?? 'provider error';
    throw new Error('Google aggregate read failed (HTTP ' + (Number.isInteger(status) && status >= 300 && status <= 599 ? status : 'unknown') + ': ' + hint + ')');
  }
  if (!response.headers.get('content-type')?.includes('application/json') ||
      declared > LIMIT || !response.body) throw new Error('Google aggregate read could not be verified');
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > LIMIT) throw new Error('Google aggregate response exceeds limits');
      chunks.push(Buffer.from(value));
    }
    const result = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
    if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('Unexpected report response');
    return result;
  } catch {
    await reader.cancel().catch(() => {});
    throw new Error('Google aggregate response was not usable');
  } finally {
    reader.releaseLock();
  }
}

/** Takes tokens only from an approved auth provider; no token is saved, read from a file or printed. */
export function createBoundGoogleReader({ binding, obtainGrant, fetcher = globalThis.fetch } = {}) {
  const provider = binding?.provider;
  const scope = Object.hasOwn(scopes, provider) ? scopes[provider] : null;
  const property = binding?.property;
  const ga = provider === 'google-analytics';
  const propertyOk = typeof property === 'string' && (ga ? /^properties\/[1-9]\d{0,19}$/.test(property) :
    property.length > 0 && property.length <= 240);
  if (!scope || binding.scope !== scope || !propertyOk || typeof obtainGrant !== 'function' || typeof fetcher !== 'function') {
    throw new TypeError('A confirmed read-only reporting binding is required');
  }
  // Validate reporting scope before a grant provider or fetch can be called, and snapshot it against mutation.
  if(ga)gaScopeFilter(binding);
  binding=Object.freeze({...binding});
  const endpoint = ga ? 'https://analyticsdata.googleapis.com/v1beta/' + property + ':runReport' :
    'https://www.googleapis.com/webmasters/v3/sites/' + encodeURIComponent(property) + '/searchAnalytics/query';
  return async function read(request) {
    if (request?.endpoint !== endpoint || request.property !== property || request.scope !== scope ||
        request.method !== 'POST' || !aggregateOnly(request.body, ga, binding)) {
      throw new Error('Request is outside the approved reporting binding');
    }
    let grant;
    try { grant = await obtainGrant(Object.freeze({ provider, property, scope })); }
    catch (error) { if(error instanceof GoogleConsentTimeoutError)throw error;throw new Error('Read-only Google grant unavailable'); }
    if (grant?.property !== property || !Array.isArray(grant.scopes) || grant.scopes.length !== 1 || grant.scopes[0] !== scope ||
        !Number.isFinite(Date.parse(grant.expiresAt)) || Date.parse(grant.expiresAt) <= Date.now() ||
        typeof grant.accessToken !== 'string' || !/^[\x21-\x7e]{10,8192}$/.test(grant.accessToken)) {
      throw new Error('Read-only Google grant unavailable');
    }
    let response;
    try {
      response = await fetcher(endpoint, { method: 'POST', body: JSON.stringify(request.body), redirect: 'error',
        cache: 'no-store', signal: AbortSignal.timeout(10_000),
        headers: { authorization: 'Bearer ' + grant.accessToken, 'content-type': 'application/json', accept: 'application/json' } });
    } catch { throw new Error('Google aggregate read unavailable'); }
    return parseJson(response);
  };
}

/** A caller must get operator consent for discovering matching site properties first. */
export async function readSearchConsolePropertyList({grant,fetcher=globalThis.fetch}){
  const scope=scopes['google-search-console'];
  if(grant?.property!=='site-selection'||grant.scopes?.length!==1||grant.scopes[0]!==scope||
     !Number.isFinite(Date.parse(grant.expiresAt))||Date.parse(grant.expiresAt)<=Date.now()||
     typeof grant.accessToken!=='string'||!/^[\x21-\x7e]{10,8192}$/.test(grant.accessToken))throw new Error('Read-only Google grant unavailable');
  let response;
  try{response=await fetcher('https://www.googleapis.com/webmasters/v3/sites',{method:'GET',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000),
    headers:{authorization:'Bearer '+grant.accessToken,accept:'application/json'}});}
  catch{throw new Error('Google property listing unavailable');}
  return parseJson(response);
}

/** Discover only web stream metadata matching the requested host; no measurement IDs or account names returned. */
export async function readMatchingAnalyticsStreams({grant,target,fetcher=globalThis.fetch}){
 const scope=scopes['google-analytics'],url=URL.parse(target);
 if(!url||!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash||
    grant?.property!=='site-selection'||grant.scopes?.length!==1||grant.scopes[0]!==scope||
    !Number.isFinite(Date.parse(grant.expiresAt))||Date.parse(grant.expiresAt)<=Date.now()||
    typeof grant.accessToken!=='string'||!/^[\x21-\x7e]{10,8192}$/.test(grant.accessToken))throw new Error('Read-only Google grant or site unavailable');
 const host=url.hostname.toLowerCase();
 const pagePath=url.pathname==='/'?undefined:url.pathname;
 if(!validPublicHost(host)||(pagePath&&!validAnalyticsPath(pagePath))||url.port)throw new TypeError('Analytics site selection requires an exact canonical website page');
 const deadline=Date.now()+60_000;let requests=0;
 const get=async(path,params)=>{
  if(Date.now()>=deadline||++requests>100)throw new Error('Analytics metadata discovery exceeded safe limit; use an official aggregate export for offline reporting');
  const endpoint=new URL('https://analyticsadmin.googleapis.com/v1beta/'+path);
  for(const [key,value] of Object.entries(params))endpoint.searchParams.set(key,value);
  try{return await parseJson(await fetcher(endpoint.href,{method:'GET',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000),
   headers:{authorization:'Bearer '+grant.accessToken,accept:'application/json'}}));}catch(error){throw new Error('Analytics metadata read failed'+(String(error?.message??'').match(/HTTP \d{3}/)?.[0]?' ('+String(error?.message??'').match(/HTTP \d{3}/)[0]+')':''));}
 };
 const pages=async(path,field,fields)=>{
  const output=[];let pageToken;const pageTokens=new Set();
  for(let n=0;n<10;n++){
   const packet=await get(path,{pageSize:'50',fields:fields+',nextPageToken',...(pageToken&&{pageToken})});
   if(packet[field]!=null&&!Array.isArray(packet[field]))throw new Error('Unverified Analytics metadata listing');
   output.push(...(packet[field]??[]));
   if(!packet.nextPageToken)return output;
   if(typeof packet.nextPageToken!=='string'||packet.nextPageToken.length>4096||pageTokens.has(packet.nextPageToken))throw new Error('Unverified Analytics metadata pagination');
   pageToken=packet.nextPageToken;pageTokens.add(pageToken);
  }
  throw new Error('Analytics metadata listing exceeds safe pagination limit');
 };
 const accounts=await pages('accountSummaries','accountSummaries','accountSummaries(propertySummaries(property))');
 const properties=[...new Set(accounts.flatMap(a=>Array.isArray(a?.propertySummaries)?a.propertySummaries.map(p=>p?.property):[]).filter(p=>typeof p==='string'&&/^properties\/[1-9]\d{0,19}$/.test(p)))];
 if(properties.length>50)throw new Error('Analytics account has too many properties for automatic selection');
 const matches=[];
 for(const property of properties){
  const streams=await pages(property+'/dataStreams','dataStreams','dataStreams(name,type,displayName,webStreamData(defaultUri))');
  const found=streams.filter(s=>{
   const uri=URL.parse(s?.webStreamData?.defaultUri);
   return s?.type==='WEB_DATA_STREAM'&&uri&&['http:','https:'].includes(uri.protocol)&&!uri.username&&!uri.password&&!uri.port&&!uri.search&&!uri.hash&&uri.pathname===url.pathname&&uri.hostname===host&&(!pagePath||uri.origin===url.origin)&&
    typeof s.name==='string'&&s.name.startsWith(property+'/dataStreams/')&&/^[1-9]\d{0,19}$/.test(s.name.slice(property.length+13));
  });
  if(!found.length)continue;
  const metadata=await get(property,{fields:'name,timeZone,displayName'});
  if(metadata.name!==property||typeof metadata.timeZone!=='string')throw new Error('Unverified Analytics property time zone');
  try{new Intl.DateTimeFormat('en',{timeZone:metadata.timeZone});}catch{throw new Error('Unverified Analytics property time zone');}
  const safeName=v=>typeof v==='string'?v.replace(/[\x00-\x1f\x7f]/g,' ').trim().slice(0,120):'';
  for(const stream of found)matches.push({property,streamId:stream.name.split('/').at(-1),host,...(pagePath&&{pagePath}),timezone:metadata.timeZone,...(safeName(metadata.displayName)&&{propertyName:safeName(metadata.displayName)}),...(safeName(stream.displayName)&&{streamName:safeName(stream.displayName)})});
 }
 return matches;
}
