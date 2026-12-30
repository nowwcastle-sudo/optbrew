import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { isIP } from 'node:net';
import { metricValues } from './checks/render-perf.mjs';
import { DEFAULT_LIMITS } from './config.mjs';
import { assertResolvedAddresses, createScope, unbracket } from './scope.mjs';
import { createTransport, fetchScoped } from './transport.mjs';

function resolveGoogleApiKey(env = process.env) {
  for (const name of ['OPTBREW_GOOGLE_API_KEY', 'GOOGLE_API_KEY']) {
    const value = typeof env?.[name] === 'string' ? env[name].trim() : '';
    if (value) return value;
  }
  return null;
}

const cruxMetrics = ['largest_contentful_paint', 'interaction_to_next_paint', 'cumulative_layout_shift'];

// Step 2-1's default transport is GET-only. Use its scoped, pinned request
// contract for the one fixed Google endpoint that requires POST.
function cruxTransport(origin, timeoutMs, apiKey) {
  const payload = JSON.stringify({ origin, metrics: cruxMetrics });
  return {
    kind: 'direct', timeoutMs,
    request(url, pinned, signal) {
      return new Promise((resolve, reject) => {
        const req = request(url, {
          method: 'POST', agent: false, signal, autoSelectFamily: false, rejectUnauthorized: true,
          lookup: (_, __, done) => done(null, pinned.address, pinned.family),
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(payload),
            'X-Goog-Api-Key': apiKey,
          },
        }, async response => {
          try {
            const chunks = [];
            let size = 0;
            for await (const chunk of response) {
              size += chunk.length;
              if (size > DEFAULT_LIMITS.maxBytes) throw new Error('field response too large');
              chunks.push(chunk);
            }
            resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) });
          } catch (error) { reject(error); }
        });
        req.on('error', reject);
        req.end(payload);
      });
    },
  };
}

export async function fetchGoogleFieldData(origin, { config = {}, env = process.env } = {}) {
  const apiKey = resolveGoogleApiKey(env);
  if (!apiKey) return null;
  const targetScope = createScope('production', { targetUrl: origin });
  const host = unbracket(new URL(origin).hostname);
  const timeoutMs = config.timeoutMs ?? DEFAULT_LIMITS.timeoutMs;
  const resolve = config.fieldResolve ?? lookup;
  let timer;
  try {
    const addresses = isIP(host) ? [{ address: host, family: isIP(host) }] : await Promise.race([
      resolve(host, { all: true }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('field DNS timeout')), timeoutMs); }),
    ]);
    assertResolvedAddresses(origin, addresses, targetScope);
  } finally { clearTimeout(timer); }
  const crux = new URL('https://chromeuxreport.googleapis.com/v1/records:queryRecord');
  const psi = new URL('https://pagespeedonline.googleapis.com/pagespeedonline/v5/runPagespeed');
  psi.searchParams.set('url', origin);
  const authHeaders = { 'X-Goog-Api-Key': apiKey };
  const transportFor = source => typeof config.fieldTransport === 'function'
    ? config.fieldTransport({ apiKey, headers: authHeaders, source })
    : config.fieldTransport;
  for (const [url, defaultTransport, source] of [
    [crux, () => cruxTransport(origin, timeoutMs, apiKey), 'crux'],
    [psi, () => createTransport({ timeoutMs, headers: authHeaders }), 'psi'],
  ]) {
    try {
      const transport = transportFor(source) ?? defaultTransport();
      const scope = createScope('production', { targetUrl: url.origin });
      const response = await fetchScoped({ url, scope, transport, resolve, followRedirects: false });
      if (response.status !== 200) continue;
      const metrics = metricValues(JSON.parse(response.body.toString('utf8')));
      if (Object.keys(metrics).length) return { metrics, source };
    } catch {}
  }
  return null;
}
