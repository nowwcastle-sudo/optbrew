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

function aggregateOnly(body, ga) {
  if (ga) {
    if (!keys(body, ['dateRanges', 'metrics', 'limit']) ||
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
  const endpoint = ga ? 'https://analyticsdata.googleapis.com/v1beta/' + property + ':runReport' :
    'https://www.googleapis.com/webmasters/v3/sites/' + encodeURIComponent(property) + '/searchAnalytics/query';
  return async function read(request) {
    if (request?.endpoint !== endpoint || request.property !== property || request.scope !== scope ||
        request.method !== 'POST' || !aggregateOnly(request.body, ga)) {
      throw new Error('Request is outside the approved reporting binding');
    }
    let grant;
    try { grant = await obtainGrant(Object.freeze({ provider, property, scope })); }
    catch { throw new Error('Read-only Google grant unavailable'); }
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
