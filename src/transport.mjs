import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { createHash } from 'node:crypto';
import { Transform, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import { DEFAULT_LIMITS, VERSION } from './config.mjs';
import { sha256 } from './cas.mjs';
import { assertAllowedUrl, assertRedirect, assertResolvedAddresses, unbracket } from './scope.mjs';

// Node's 16 KiB default refuses sites with large security headers (long CSP) that browsers load fine.
const MAX_HEADER_BYTES = 64 * 1024;

export const USER_AGENT = 'optbrew/' + VERSION + ' (bounded public audit)';
const redirects = new Set([301, 302, 303, 307, 308]);
const decoders = new Map([['gzip', createGunzip], ['deflate', createInflate], ['br', createBrotliDecompress]]);

function byteCounter(maxBytes, hash) {
  let total = 0;
  return new Transform({
    transform(chunk, _, callback) {
      total += chunk.length;
      if (total > maxBytes) callback(new Error('response byte limit exceeded'));
      else {
        hash?.update(chunk);
        callback(null, chunk);
      }
    },
  });
}

async function readResponse(response, request, maxBytes, signal) {
  if (Number(response.headers['content-length']) > maxBytes) {
    request.destroy();
    throw new Error('response byte limit exceeded');
  }
  const wire_encoding = response.headers['content-encoding'] ?? null;
  const encodings = (wire_encoding ?? '').toLowerCase().split(',').map(value => value.trim())
    .filter(value => value && value !== 'identity');
  const decoded_encoding = encodings.every(value => decoders.has(value));
  const wireHash = createHash('sha256');
  const chunks = [];
  try {
    // Bound every intermediate stage as well as the wire and final decoded body.
    const transforms = decoded_encoding ? encodings.reverse().flatMap(value => [
      decoders.get(value)({ maxOutputLength: maxBytes }), byteCounter(maxBytes),
    ]) : [];
    await pipeline(response, byteCounter(maxBytes, wireHash), ...transforms, new Writable({
      write(chunk, _, callback) { chunks.push(chunk); callback(); },
    }), { signal });
  } catch (error) {
    request.destroy();
    if (error.code === 'ERR_BUFFER_TOO_LARGE') throw new Error('response byte limit exceeded');
    if (/^(?:Z_|ERR_ZLIB_|ERR__ERROR_|ERR_PADDING_|ERR_FORMAT_)/.test(error.code ?? '')) throw new Error('response decompression failed');
    throw error;
  }
  const body = Buffer.concat(chunks);
  return {
    status: response.statusCode, headers: response.headers, body, wire_encoding, decoded_encoding,
    wire_sha256: wireHash.digest('hex'), decoded_sha256: sha256(body),
    ...(decoded_encoding ? {} : { capability: 'raw_response' }),
  };
}

const clientFor = url => url.protocol === 'https:' ? https : http;
const targetPort = url => url.port || (url.protocol === 'https:' ? 443 : 80);

function tunnel(proxy, url, pinned, authorization, signal) {
  const authority = (pinned.family === 6 ? '[' + pinned.address + ']' : pinned.address) + ':' + targetPort(url);
  return new Promise((resolve, reject) => {
    const req = clientFor(proxy).request(proxy, {
      method: 'CONNECT', path: authority, agent: false, rejectUnauthorized: true, signal,
      headers: { Host: authority, ...(authorization ? { 'Proxy-Authorization': authorization } : {}) },
    });
    req.once('error', reject);
    req.once('connect', (response, socket, head) => {
      if (response.statusCode !== 200) {
        socket.destroy();
        reject(new Error('proxy CONNECT refused: ' + response.statusCode));
        return;
      }
      if (head.length) socket.unshift(head);
      resolve(socket);
    });
    req.end();
  });
}

export function createTransport({
  timeoutMs = DEFAULT_LIMITS.timeoutMs, maxBytes = DEFAULT_LIMITS.maxBytes,
  maxRedirects = DEFAULT_LIMITS.maxRedirects, proxyUrl, trustProxyEgress = false,
  userAgent = USER_AGENT, sleep = delay, headers: extraHeaders = {},
} = {}) {
  if (!(Number.isInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 30000) ||
    !(Number.isInteger(maxBytes) && maxBytes > 0) || !(Number.isInteger(maxRedirects) && maxRedirects >= 0)) {
    throw new Error('invalid transport limits');
  }
  let proxy;
  let authorization;
  if (proxyUrl) {
    if (trustProxyEgress !== true && trustProxyEgress !== '1') {
      throw Object.assign(new Error('proxy egress requires trust'), { code: 'proxy_untrusted' });
    }
    try {
      proxy = new URL(proxyUrl);
      if (!['http:', 'https:'].includes(proxy.protocol) || proxy.pathname !== '/' || proxy.search || proxy.hash) throw new Error();
      if (proxy.username || proxy.password) {
        const credentials = decodeURIComponent(proxy.username) + ':' + decodeURIComponent(proxy.password);
        authorization = 'Basic ' + Buffer.from(credentials).toString('base64');
        proxy.username = proxy.password = '';
      }
    } catch { throw new Error('invalid proxy URL'); }
  }
  const headers = {
    'User-Agent': userAgent,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Encoding': 'gzip, deflate, br',
    ...extraHeaders,
  };

  async function request(url, pinned, signal = AbortSignal.timeout(timeoutMs)) {
    const host = unbracket(url.hostname);
    const tlsOptions = { rejectUnauthorized: true, ...(!isIP(host) ? { servername: host } : {}) };
    let socket;
    let stream;
    try {
      if (proxy) {
        socket = await tunnel(proxy, url, pinned, authorization, signal);
        stream = url.protocol === 'https:' ? tls.connect({ socket, host, ...tlsOptions }) : socket;
      }
      return await new Promise((resolve, reject) => {
        const onResponse = response => readResponse(response, req, maxBytes, signal).then(resolve, reject);
        const req = stream ? http.request({
          hostname: host, port: targetPort(url), path: url.pathname + url.search, signal,
          headers: { ...headers, Host: url.host }, createConnection: () => stream, maxHeaderSize: MAX_HEADER_BYTES,
        }, onResponse) : clientFor(url).request(url, {
          agent: false, headers, signal, autoSelectFamily: false, maxHeaderSize: MAX_HEADER_BYTES, ...tlsOptions,
          lookup: (_, options, callback) => options.all ?
            callback(null, [pinned]) : callback(null, pinned.address, pinned.family),
        }, onResponse);
        req.once('error', reject);
        req.end();
      });
    } finally {
      stream?.destroy();
      socket?.destroy();
    }
  }
  return Object.freeze({ kind: proxy ? 'proxy' : 'direct', timeoutMs, maxRedirects, maxBytes, userAgent, sleep, request });
}

export function createAimdController({ initial = 4, ceiling = 6, sleep = delay } = {}) {
  if (![initial, ceiling].every(value => Number.isInteger(value) && value >= 1)) throw new Error('invalid AIMD window');
  let concurrency = Math.min(initial, ceiling);
  let consecutive = 0;
  return {
    get concurrency() { return concurrency; },
    observe(status) {
      if (status === 429 || status === 503) concurrency = Math.max(1, Math.floor(concurrency / 2));
      if (status >= 200 && status < 400) {
        if (++consecutive === 8) {
          concurrency = Math.min(ceiling, concurrency + 1);
          consecutive = 0;
        }
      } else consecutive = 0;
    },
    wait(retryAfterMs) { return sleep(Math.min(retryAfterMs, DEFAULT_LIMITS.retryAfterCapMs)); },
  };
}

async function resolvePinned(host, resolve, signal) {
  if (isIP(host)) return [{ address: host, family: isIP(host) }];
  let abort;
  try {
    return await Promise.race([
      resolve(host, { all: true, signal }),
      new Promise((_, reject) => {
        abort = () => reject(signal.reason);
        if (signal.aborted) abort();
        else signal.addEventListener('abort', abort, { once: true });
      }),
    ]);
  } finally {
    if (abort) signal.removeEventListener('abort', abort);
  }
}

export async function fetchScoped({
  url, scope, transport = createTransport(), resolve = lookup, aimd, beforeRequest, signal, followRedirects = true,
}) {
  let current = assertAllowedUrl(url, scope);
  if (aimd === undefined) aimd = createAimdController({
    initial: scope.concurrency, ceiling: scope.targetClass === 'competitor' ? 2 : 6, sleep: transport.sleep,
  });
  const transportKind = transport.kind;
  if (scope.targetClass === 'preview' && transportKind === 'proxy') {
    assertResolvedAddresses(current, [], scope, { transportKind });
  }
  const redirect_chain = [];
  for (;;) {
    let response;
    for (let attempt = 0; attempt < 2; attempt++) {
      await beforeRequest?.(current);
      const host = unbracket(current.hostname);
      const deadline = AbortSignal.timeout(transport.timeoutMs ?? DEFAULT_LIMITS.timeoutMs);
      const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
      requestSignal.throwIfAborted();
      const addresses = await resolvePinned(host, resolve, requestSignal);
      assertResolvedAddresses(current, addresses, scope, { transportKind });
      const first = addresses[0];
      const address = typeof first === 'string' ? first : first.address;
      try { response = await transport.request(current, { address, family: isIP(address) }, requestSignal); }
      catch (error) {
        aimd?.observe(0);
        // A dropped connection or a timeout is often one bad moment: ask once more after a pause, never when the
        // caller stopped the audit. A second failure stands, and the page is reported as not answering. A competitor's
        // site gets no second request: its request budget is a hard cap.
        if (attempt || signal?.aborted || scope.targetClass === 'competitor') throw error;
        await (transport.sleep ?? delay)(1500);
        continue;
      }
      aimd?.observe(response.status);
      if (!aimd || attempt || ![429, 503].includes(response.status)) break;
      const header = String(response.headers['retry-after'] ?? '').trim();
      const retryAfterMs = /^\d+(?:\.\d+)?$/.test(header) ? Number(header) * 1000 : 0;
      await aimd.wait(retryAfterMs);
    }
    const location = response.headers.location;
    if (!redirects.has(response.status) || !location) return { ...response, final_url: current.href, redirect_chain };
    const next = assertRedirect(current, location, scope);
    if (!followRedirects) return { ...response, final_url: current.href, redirect_chain };
    if (redirect_chain.length >= (transport.maxRedirects ?? DEFAULT_LIMITS.maxRedirects)) throw new Error('redirect limit exceeded');
    redirect_chain.push({ from_url: current.href, to_url: next.href, status: response.status });
    current = next;
  }
}
