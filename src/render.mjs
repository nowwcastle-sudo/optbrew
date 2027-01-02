import { spawn } from 'node:child_process';
import { lookup } from 'node:dns/promises';
import { createServer } from 'node:http';
import { isIP } from 'node:net';
import { createChromeProfile, endProfileProcesses, guardProfile, recordChromePid, sweepLeftoverProfiles } from './chrome-cleanup.mjs';
import { accessSync, constants, statSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { clusterPages } from './cluster.mjs';
import { DEFAULT_LIMITS } from './config.mjs';
import { parseRobots } from './crawl.mjs';
import { assertAllowedUrl, createScope, isBlockedIp, unbracket } from './scope.mjs';
import { redactSecrets } from './secrets.mjs';
import { createTransport, fetchScoped, resolvePinned } from './transport.mjs';

export function findChromePath(env = process.env) {
  const win = process.platform === 'win32';
  const windows = [env.ProgramFiles ?? 'C:\\Program Files', env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', env.LOCALAPPDATA].filter(Boolean);
  const candidates = [env.OPTBREW_CHROME_PATH, env.OPTBREW_CHROME, ...(win ? [
    ...windows.map(root => join(root, 'Google', 'Chrome', 'Application', 'chrome.exe')),
    ...windows.map(root => join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe')),
  ] : process.platform === 'darwin' ? [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  ] : [])];
  const names = win ? ['chrome.exe', 'msedge.exe'] : ['google-chrome', 'chromium', 'chromium-browser', 'msedge', 'microsoft-edge'];
  const path = env.PATH ?? env.Path ?? (win ? '' : '/usr/local/bin:/usr/bin:/bin');
  for (const dir of path.split(delimiter).filter(Boolean)) {
    candidates.push(...names.map(name => join(dir.replace(/^"|"$/g, ''), name)));
  }
  for (const candidate of candidates.filter(Boolean)) {
    try {
      if (!statSync(candidate).isFile()) continue;
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {}
  }
  return null;
}

export const RENDER_CACHE_VERSION = 3;

const PASSIVE_CAPS = Object.freeze({ Stylesheet: 2 * 1024 * 1024, Font: 4 * 1024 * 1024, Image: 8 * 1024 * 1024 });
const PASSIVE_ACCEPT = Object.freeze({
  Stylesheet: 'text/css,*/*;q=0.1',
  Font: 'font/woff2,font/woff,font/*,*/*;q=0.1',
  Image: 'image/avif,image/webp,image/*,*/*;q=0.1',
});
const PASSIVE_REDIRECTS = new Set([301, 302, 303, 307, 308]);
const PASSIVE_MAX_REDIRECTS = 3;
const PASSIVE_TIMEOUT_MS = 4_000;
const PAGE_PASSIVE_MAX_COUNT = 40;
const PAGE_PASSIVE_MAX_BYTES = 25 * 1024 * 1024;
const STRIPPED_PASSIVE_HEADERS = new Set([
  'transfer-encoding', 'content-length', 'connection', 'set-cookie', 'www-authenticate', 'clear-site-data', 'x-content-type-options',
]);

export function createAssetCache(maxBytes = 64 * 1024 * 1024) {
  const entries = new Map();
  let totalBytes = 0;
  let hits = 0;
  return {
    get bytes() { return totalBytes; },
    get size() { return entries.size; },
    get hits() { return hits; },
    get(key) {
      const entry = entries.get(key);
      if (!entry) return null;
      entries.delete(key);
      entries.set(key, entry);
      hits++;
      return entry;
    },
    set(key, entry) {
      const size = Number(entry?.bytes ?? 0);
      if (!Number.isFinite(size) || size <= 0 || size > maxBytes) return;
      const prior = entries.get(key);
      if (prior) {
        totalBytes -= prior.bytes;
        entries.delete(key);
      }
      while (totalBytes + size > maxBytes && entries.size > 0) {
        const oldest = entries.keys().next().value;
        totalBytes -= entries.get(oldest).bytes;
        entries.delete(oldest);
      }
      entries.set(key, { ...entry, bytes: size });
      totalBytes += size;
    },
    clear() {
      entries.clear();
      totalBytes = 0;
    },
  };
}

function assertPassiveUrl(input) {
  let url;
  try { url = new URL(input); } catch { throw new Error('invalid passive asset URL'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('passive URL scheme or userinfo rejected');
  }
  const host = unbracket(url.hostname).toLowerCase().replace(/\.$/, '');
  if (!host || /(?:^|\.)(?:localhost|local|internal)$/i.test(host)) {
    throw new Error('passive internal hostname rejected');
  }
  const family = isIP(host);
  if (!family && !host.includes('.')) throw new Error('passive single-label hostname rejected');
  if (family && isBlockedIp(host)) throw new Error('passive non-public IP rejected');
  url.hash = '';
  return url;
}

function isFontBinary(body) {
  if (!Buffer.isBuffer(body) || body.length < 4) return false;
  const tag = body.subarray(0, 4).toString('latin1');
  return tag === 'wOF2' || tag === 'wOFF' || tag === 'OTTO' || tag === 'true' || tag === 'ttcf' ||
    (body[0] === 0 && body[1] === 1 && body[2] === 0 && body[3] === 0);
}

function validPassiveContentType(resourceType, headers, body) {
  const raw = Array.isArray(headers?.['content-type']) ? headers['content-type'][0] : headers?.['content-type'];
  const mime = String(raw ?? '').split(';')[0].trim().toLowerCase();
  if (!mime) return false;
  if (/^(?:text\/(?:html|plain|xml|javascript)|application\/(?:json|ld\+json|xml|xhtml\+xml|javascript|ecmascript|x-javascript))\b/.test(mime)) {
    return false;
  }
  if (resourceType === 'Stylesheet') return mime === 'text/css';
  if (resourceType === 'Image') return mime.startsWith('image/');
  if (resourceType === 'Font') {
    if (/^(?:font\/[a-z0-9.+-]+|application\/(?:font-woff2?|x-font-[a-z0-9.+-]+|vnd\.ms-fontobject))$/.test(mime)) return true;
    return mime === 'application/octet-stream' && isFontBinary(body);
  }
  return false;
}

export async function fetchPassiveAsset({
  url, resourceType, scope, resolve = lookup, signal, cache, pageState, timeoutMs = PASSIVE_TIMEOUT_MS, transport,
}) {
  if (!Object.hasOwn(PASSIVE_CAPS, resourceType)) throw new Error('passive resourceType rejected');
  if (!scope || !['production', 'competitor'].includes(scope.targetClass)) throw new Error('passive scope rejected');
  const initial = assertPassiveUrl(url);
  const cacheKey = initial.href + '|' + resourceType;
  if (pageState && pageState.count >= PAGE_PASSIVE_MAX_COUNT) throw new Error('passive per-page count exceeded');
  const hit = cache?.get(cacheKey);
  if (hit) {
    if (pageState) {
      if (pageState.bytes + hit.bytes > PAGE_PASSIVE_MAX_BYTES) throw new Error('passive per-page byte cap exceeded');
      pageState.count++;
      pageState.bytes += hit.bytes;
    }
    return hit;
  }
  const typeCap = PASSIVE_CAPS[resourceType];
  const remaining = pageState ? PAGE_PASSIVE_MAX_BYTES - pageState.bytes : typeCap;
  const budgetBytes = Math.min(typeCap, remaining);
  if (budgetBytes <= 0) throw new Error('passive per-page byte cap exceeded');
  if (pageState) pageState.count++;
  const capTimeout = Math.max(1, Math.min(Math.trunc(timeoutMs) || PASSIVE_TIMEOUT_MS, PASSIVE_TIMEOUT_MS));
  const deadline = AbortSignal.timeout(capTimeout);
  const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const client = transport ?? createTransport({
    timeoutMs: capTimeout, maxBytes: budgetBytes, maxRedirects: 0, headers: { Accept: PASSIVE_ACCEPT[resourceType] },
  });
  let current = initial;
  for (let hop = 0; ; hop++) {
    requestSignal.throwIfAborted();
    const host = unbracket(current.hostname);
    const addresses = await resolvePinned(host, resolve, requestSignal);
    if (!Array.isArray(addresses) || addresses.length === 0) throw new Error('passive DNS resolution empty');
    for (const item of addresses) {
      const addr = typeof item === 'string' ? item : item?.address;
      if (!isIP(addr) || isBlockedIp(addr)) throw new Error('passive resolved IP blocked');
    }
    const first = addresses[0];
    const address = typeof first === 'string' ? first : first.address;
    const response = await client.request(current, { address, family: isIP(address) }, requestSignal);
    const location = response.headers?.location;
    if (PASSIVE_REDIRECTS.has(response.status) && location) {
      if (hop >= PASSIVE_MAX_REDIRECTS) throw new Error('passive redirect limit exceeded');
      const trimmed = String(location).trim();
      if (!trimmed || /[\t\r\n\\]/.test(trimmed)) throw new Error('passive invalid redirect');
      const next = assertPassiveUrl(new URL(trimmed, current).href);
      if (current.protocol === 'https:' && next.protocol === 'http:') throw new Error('passive HTTPS downgrade rejected');
      current = next;
      continue;
    }
    if (response.status !== 200 || response.decoded_encoding === false) throw new Error('passive non-200 status');
    if (response.body.length > budgetBytes) throw new Error('passive byte cap exceeded');
    if (!validPassiveContentType(resourceType, response.headers, response.body)) {
      throw new Error('passive Content-Type mismatch');
    }
    if (pageState) pageState.bytes += response.body.length;
    const responseHeaders = [
      ...Object.entries(response.headers).flatMap(([name, values]) => {
        const lower = name.toLowerCase();
        if (STRIPPED_PASSIVE_HEADERS.has(lower) || (response.decoded_encoding && lower === 'content-encoding')) return [];
        return [values].flat().map(value => ({ name: lower, value: String(value) }));
      }),
      { name: 'x-content-type-options', value: 'nosniff' },
    ];
    const entry = {
      status: 200,
      responseHeaders,
      bodyBase64: response.body.toString('base64'),
      bytes: response.body.length,
    };
    cache?.set(cacheKey, entry);
    return entry;
  }
}

const unavailable = reason => ({ available: false, reason, rendered: [], lab_cwv: null });

function cdpClient(url) {
  const socket = new WebSocket(url);
  const pending = new Map();
  const sessions = new Map();
  let sequence = 0;
  const ready = new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', () => reject(new Error('Chrome CDP connection failed')), { once: true });
    socket.addEventListener('close', () => reject(new Error('Chrome CDP connection closed')), { once: true });
  });
  ready.catch(() => {});
  const disconnected = () => {
    for (const command of pending.values()) command.reject(new Error('Chrome CDP disconnected'));
  };
  socket.addEventListener('close', disconnected);
  socket.addEventListener('error', disconnected);
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) {
      const command = pending.get(message.id);
      if (message.error) command?.reject(new Error('Chrome CDP command failed: ' + message.error.message));
      else command?.resolve(message.result);
    } else sessions.get(message.sessionId)?.(message.method, message.params);
  });
  async function send(method, params = {}, sessionId, signal = AbortSignal.timeout(10_000)) {
    await withDeadline(ready, signal);
    const id = ++sequence;
    try {
      return await withDeadline(new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        socket.send(JSON.stringify({ id, method, params, sessionId }));
      }), signal);
    } finally {
      pending.delete(id);
    }
  }
  return { ready, send, sessions, close: () => socket.close() };
}

async function withDeadline(work, signal) {
  const onAbort = Promise.withResolvers();
  const abort = () => onAbort.reject(signal.reason);
  if (signal.aborted) abort();
  else signal.addEventListener('abort', abort, { once: true });
  try { return await Promise.race([work, onAbort.promise]); }
  finally { signal.removeEventListener('abort', abort); }
}

async function chromeEndpoint(profile, signal) {
  for (;;) {
    signal.throwIfAborted();
    try {
      const [port, path] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).trim().split(/\r?\n/);
      if (/^\d+$/.test(port) && Number(port) > 0 && Number(port) <= 65535 &&
        /^\/devtools\/browser\/[a-f\d-]+$/i.test(path)) return 'ws://127.0.0.1:' + port + path;
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    await delay(50, undefined, { signal });
  }
}

function installObservers() {
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'WebSocket', 'WebTransport']) {
    Object.defineProperty(globalThis, name, { value: undefined, writable: false, configurable: false });
  }
  let lastMutation = performance.now();
  let lcp = null;
  let lcpElement = null;
  let lcpSize = null;
  let cls = null;
  let windowScore = 0;
  let firstShift = -Infinity;
  let previousShift = -Infinity;
  new MutationObserver(() => { lastMutation = performance.now(); }).observe(document,
    { subtree: true, childList: true, attributes: true, characterData: true });
  const observers = [];
  for (const [type, update] of [
    ['largest-contentful-paint', entry => { lcp = entry.startTime; lcpElement = entry.element ?? lcpElement; lcpSize = entry.size; }],
    ['layout-shift', entry => {
      if (entry.hadRecentInput) return;
      if (entry.startTime - previousShift >= 1000 || entry.startTime - firstShift >= 5000) {
        firstShift = entry.startTime;
        windowScore = 0;
      }
      previousShift = entry.startTime;
      windowScore += entry.value;
      cls = Math.max(cls ?? 0, windowScore);
    }],
  ]) {
    if (!PerformanceObserver.supportedEntryTypes.includes(type)) continue;
    if (type === 'layout-shift') cls = 0;
    const observer = new PerformanceObserver(list => list.getEntries().forEach(update));
    observer.observe({ type, buffered: true });
    observers.push([observer, update]);
  }
  Object.defineProperty(globalThis, '__optbrewSnapshot', {
    value: snapshot => {
      if (!snapshot) return { loaded: document.readyState === 'complete', quietMs: performance.now() - lastMutation };
      for (const [observer, update] of observers) observer.takeRecords().forEach(update);
      const body = document.body;
      const skipped = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'TEXTAREA', 'HEAD', 'TITLE']);
      const blocks = new Set(('ADDRESS ARTICLE ASIDE BLOCKQUOTE BODY BR DD DIV DL DT FIELDSET FIGCAPTION FIGURE ' +
        'FOOTER FORM H1 H2 H3 H4 H5 H6 HEADER HR LI MAIN NAV OL P PRE SECTION TABLE TD TH TR UL').split(' '));
      const hiddenStyle = /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i;
      const parts = [];
      function collectText(node) {
        if (node.nodeType === Node.TEXT_NODE) parts.push(node.nodeValue);
        if (node.nodeType !== Node.ELEMENT_NODE) return;
        const tag = node.tagName.toUpperCase();
        if (skipped.has(tag) || node.hasAttribute('hidden') || node.getAttribute('aria-hidden') === 'true' ||
          hiddenStyle.test(node.getAttribute('style') || '')) return;
        const block = blocks.has(tag);
        if (block) parts.push(' ');
        for (const child of node.childNodes) collectText(child);
        if (block) parts.push(' ');
      }
      if (body) collectText(body);
      if (body) for (const element of body.querySelectorAll('span,em,strong,small,b,i,sup,sub,label,font')) {
        if ((element.textContent || '').trim().length <= 80 && getComputedStyle(element).display === 'none') {
          element.setAttribute('data-ob-hidden', '');
        }
      }
      return {
        rendered_text: [body?.innerText ?? '', ...Array.from(body?.querySelectorAll('textarea[readonly],textarea[disabled]') ?? [])
          .filter(box => box.offsetParent !== null && box.value.trim()).map(box => box.value)].join('\n').slice(0, 1024 * 1024),
        rendered_html: document.documentElement.outerHTML.length <= 2 * 1024 * 1024 ? document.documentElement.outerHTML : undefined,
        rendered_dom_chars: parts.join('').replace(/\s+/g, ' ').trim().length,
        rendered_links: Array.from(document.querySelectorAll('a[href]')).slice(0, 10000).map(element => element.href)
          .filter(href => href.length <= 4096 && /^https?:\/\//i.test(href)),
        password_inputs: document.querySelectorAll('input[type="password" i]').length,
        lcp_ms: lcp, cls,
        lcp_element: lcpElement?.isConnected ? {
          tag: lcpElement.tagName.toLowerCase(),
          loading: (lcpElement.getAttribute('loading') || '').toLowerCase() || null,
          fetchpriority: (lcpElement.getAttribute('fetchpriority') || '').toLowerCase() || null,
          src: String(lcpElement.currentSrc || lcpElement.getAttribute('src') || '').slice(0, 512) || null,
          size: lcpSize,
          text_size: Math.round(Math.max(0, ...[...document.querySelectorAll('h1,h2,h3,h4,p')].map(node => {
            if (!node.textContent.trim()) return 0;
            const range = document.createRange();
            range.selectNodeContents(node);
            const box = range.getBoundingClientRect();
            const width = Math.min(box.right, innerWidth) - Math.max(box.left, 0);
            const height = Math.min(box.bottom, innerHeight) - Math.max(box.top, 0);
            return width > 0 && height > 0 ? width * height : 0;
          }))),
        } : null,
      };
    },
  });
}

function sameOrigin(a, b) {
  try { return new URL(a).origin === new URL(b).origin; } catch { return false; }
}

function pageUrl(page) { return page.url ?? page.final_url ?? page.normalized_url; }

async function renderOne(cdp, page, { scope, transport, passiveTransport, resolve, timeoutMs, checkRobots, blockThirdParty = false, assetCache }) {
  const url = pageUrl(page);
  const lifecycle = new AbortController();
  const signal = AbortSignal.any([AbortSignal.timeout(timeoutMs), lifecycle.signal]);
  assertAllowedUrl(url, scope);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', newWindow: true }, undefined, signal);
  let sessionId;
  let requests = Promise.resolve();
  try {
    ({ sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true }, undefined, signal));
    const send = (method, params) => cdp.send(method, params, sessionId, signal);
    const console_errors = [];
    const brokenImages = new Map();
    const passivePageState = { count: 0, bytes: 0 };
    let requestCount = 0;
    let unloadedStyles = 0;
    const addError = value => {
      if (console_errors.length < 50) console_errors.push(redactSecrets(String(value).slice(0, 1024)));
    };
    async function fulfill({ requestId, request, resourceType }) {
      let inScope = false;
      try {
        if (request.method !== 'GET') throw new Error('render request method outside scope');
        try {
          const target = assertAllowedUrl(request.url, scope);
          inScope = !(scope.targetClass === 'preview' && target.origin !== new URL(url).origin);
        } catch {
          inScope = false;
        }
        if (!inScope) {
          if (blockThirdParty || !Object.hasOwn(PASSIVE_CAPS, resourceType) ||
              !['production', 'competitor'].includes(scope.targetClass)) {
            throw new Error('render request outside target origin');
          }
          const passive = await fetchPassiveAsset({
            url: request.url, resourceType, scope, resolve, signal, cache: assetCache, pageState: passivePageState,
            timeoutMs: Math.min(timeoutMs, PASSIVE_TIMEOUT_MS), transport: passiveTransport,
          });
          await send('Fetch.fulfillRequest', {
            requestId, responseCode: passive.status, responseHeaders: passive.responseHeaders, body: passive.bodyBase64,
          });
          return;
        }
        const response = await fetchScoped({
          url: request.url, scope, transport, resolve, signal, beforeRequest: checkRobots, followRedirects: false,
        });
        const responseHeaders = Object.entries(response.headers).flatMap(([name, values]) => {
          if (['transfer-encoding', 'content-length', 'connection', 'set-cookie'].includes(name) ||
            (response.decoded_encoding && name === 'content-encoding')) return [];
          return [values].flat().map(value => ({ name, value: String(value) }));
        });
        if (resourceType === 'Image' && response.status >= 400 && brokenImages.size < 20) brokenImages.set(request.url, response.status);
        await send('Fetch.fulfillRequest', {
          requestId, responseCode: response.status, responseHeaders, body: response.body.toString('base64'),
        });
      } catch {
        if (inScope && (resourceType === 'Font' || resourceType === 'Stylesheet')) unloadedStyles++;
        await send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(() => {});
      }
    }
    let dataRequests = 0;
    let lastData = 0;
    cdp.sessions.set(sessionId, (method, params) => {
      if (method === 'Fetch.requestPaused') {
        if (++requestCount <= 200) {
          const job = fulfill(params);
          requests = Promise.all([requests, job]);
          if (['Fetch', 'XHR'].includes(params.resourceType) && sameOrigin(params.request?.url, url)) {
            dataRequests++;
            lastData = Date.now();
            job.finally(() => { dataRequests--; lastData = Date.now(); });
          }
        }
        else send('Fetch.failRequest', { requestId: params.requestId, errorReason: 'BlockedByClient' }).catch(() => {});
      }
      if (method === 'Runtime.exceptionThrown') addError(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
      if (method === 'Runtime.consoleAPICalled' && params.type === 'error') {
        addError(params.args.map(arg => arg.value ?? arg.description ?? arg.type).join(' '));
      }
      if (method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: false }).catch(() => {});
    });
    await Promise.all([send('Page.enable'), send('Runtime.enable'), send('Network.enable')]);
    await Promise.all([
      send('Network.setBypassServiceWorker', { bypass: true }),
      send('Page.addScriptToEvaluateOnNewDocument', { source: '(' + installObservers.toString() + ')();' }),
      send('Fetch.enable', { patterns: [{ urlPattern: '*' }] }),
    ]);
    await send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false });
    await send('Page.bringToFront').catch(() => {});
    const navigation = await send('Page.navigate', { url });
    if (navigation.errorText) throw new Error('Chrome navigation failed');
    async function evaluate(expression, awaitPromise = false) {
      const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise });
      return exceptionDetails ? null : result.value;
    }
    let loadTime = null;
    for (;;) {
      const state = await evaluate('globalThis.__optbrewSnapshot?.(false)');
      if (state?.loaded) {
        loadTime ??= Date.now();
        const dataQuiet = !dataRequests && Date.now() - lastData >= 300 || Date.now() - loadTime >= 2500;
        if (state.quietMs >= 500 && dataQuiet || Date.now() - loadTime >= 5000) break;
      }
      await delay(50, undefined, { signal });
    }
    for (let waited = 0; waited < 2000; waited += 100) {
      const animating = await evaluate(`(document.getAnimations?.() ?? []).some(animation => animation.playState === 'running' &&
        Number.isFinite(animation.effect?.getComputedTiming?.().endTime))`);
      if (!animating) break;
      await delay(100, undefined, { signal });
    }
    await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))', true);
    let record = await evaluate('globalThis.__optbrewSnapshot?.(true)');
    for (let attempt = 0; attempt < 6 && record && record.lcp_ms == null; attempt++) {
      await delay(50, undefined, { signal });
      record = await evaluate('globalThis.__optbrewSnapshot?.(true)');
    }
    for (let waited = 0; record && !record.rendered_text?.trim() && waited < 3000; waited += 250) {
      await delay(250, undefined, { signal });
      record = await evaluate('globalThis.__optbrewSnapshot?.(true)');
    }
    if (!record) throw new Error('Chrome snapshot missing');
    let broken_images = [];
    if (brokenImages.size) {
      const places = await evaluate('Array.from(document.images).slice(0, 500).map(img => [img.currentSrc || img.src, ' +
        'Math.round(img.getBoundingClientRect().top + scrollY)])') ?? [];
      broken_images = [...brokenImages].map(([src, status]) => {
        const top = places.find(([value]) => value === src)?.[1];
        return { src: src.slice(0, 512), status, first_screen: Number.isFinite(top) && top < 768 };
      });
    }
    return { ...record, render_schema: RENDER_CACHE_VERSION, broken_images, unloaded_styles: unloadedStyles, url, decoded_sha256: page.decoded_sha256, console_errors, rendered_at: new Date().toISOString() };
  } finally {
    lifecycle.abort();
    if (sessionId) cdp.sessions.delete(sessionId);
    await cdp.send('Target.closeTarget', { targetId }).catch(() => {});
    await requests;
  }
}

export async function removeProfile(profile, remove = rm) {
  if (!profile) return true;
  try {
    await remove(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    return true;
  } catch {
    return false;
  }
}

async function stopChrome(child, exited, cdp) {
  if (!child?.pid) return;
  if (cdp) {
    await cdp.send('Browser.close', {}, undefined, AbortSignal.timeout(750)).catch(() => {});
    if (await Promise.race([exited.then(() => true), delay(750, false, { ref: false })])) return;
  }
  if (process.platform === 'win32') {
    const killer = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    await new Promise(resolve => { killer.once('error', resolve); killer.once('close', resolve); });
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  } else {
    try { process.kill(-child.pid, 'SIGKILL'); }
    catch (error) { if (error.code !== 'ESRCH') throw error; }
  }
  await exited;
}

const percentile = (rows, key) => {
  const values = rows.map(row => row[key]).filter(Number.isFinite).sort((a, b) => a - b);
  return values.length ? values[Math.ceil(values.length * 0.75) - 1] : null;
};

export function createRenderBrowser({ env = process.env, timeoutMs = DEFAULT_LIMITS.timeoutMs, assetCacheBytes = 64 * 1024 * 1024 } = {}) {
  const executable = findChromePath(env);
  const assetCache = createAssetCache(assetCacheBytes);
  let root;
  let profile;
  let release;
  let proxy;
  let child;
  let exited;
  let cdp;
  let stderrTail = '';
  let launching = null;
  let closing = null;
  let closed = false;

  async function cleanupInstance() {
    const activeChild = child;
    const activeExited = exited;
    const activeCdp = cdp;
    const activeProxy = proxy;
    const activeProfile = profile;
    const activeRoot = root;
    const activeRelease = release;
    child = undefined;
    exited = undefined;
    cdp = undefined;
    proxy = undefined;
    profile = undefined;
    root = undefined;
    release = undefined;
    try { await stopChrome(activeChild, activeExited, activeCdp); }
    finally {
      activeChild?.stderr?.destroy?.();
      activeCdp?.close();
      if (activeProxy?.listening) await new Promise(resolve => { activeProxy.close(resolve); activeProxy.closeAllConnections(); });
      activeRelease?.();
      const childDead = !activeChild?.pid || activeChild.exitCode !== null || activeChild.signalCode !== null;
      const removedFirst = childDead ? await removeProfile(activeRoot) : false;
      if (!removedFirst) {
        await endProfileProcesses(activeProfile, { pid: activeChild?.pid, root: activeRoot });
        if (!(await removeProfile(activeRoot)) && activeProfile) {
          await endProfileProcesses(activeProfile, { root: activeRoot, forceSweep: true });
          await removeProfile(activeRoot);
        }
      }
    }
  }

  async function launch() {
    if (!executable) throw new Error('chrome_not_found');
    stderrTail = '';
    try {
      await sweepLeftoverProfiles();
      ({ root, profile } = await createChromeProfile('optbrew-chrome-'));
      release = guardProfile({ root, profile });
      proxy = createServer((_, response) => response.writeHead(403).end());
      proxy.on('connect', (_, socket) => socket.destroy());
      await new Promise((resolve, reject) => { proxy.once('error', reject); proxy.listen(0, '127.0.0.1', resolve); });
      child = spawn(executable, [
        '--headless=new', '--disable-gpu', '--no-first-run', '--disable-component-update', '--disable-background-networking',
        '--disable-quic', '--webrtc-ip-handling-policy=disable_non_proxied_udp', '--disable-extensions',
        '--disable-sync', '--no-default-browser-check', '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
        '--disable-features=HttpsUpgrades,HttpsFirstBalancedModeAutoEnable,HttpsFirstModeV2ForTypicallySecureUsers',
        '--proxy-server=http://127.0.0.1:' + proxy.address().port, '--proxy-bypass-list=<-loopback>',
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
        '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank',
      ], { windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'ignore', 'pipe'] });
      recordChromePid(root, child.pid);
      child.stderr?.on('data', chunk => { stderrTail = (stderrTail + chunk).slice(-512); });
      exited = new Promise(resolve => { child.once('error', resolve); child.once('close', resolve); });
      const stopStartup = new AbortController();
      exited.then(() => stopStartup.abort());
      const launchTimeoutMs = Math.max(timeoutMs, 15_000);
      const startup = AbortSignal.any([stopStartup.signal, AbortSignal.timeout(launchTimeoutMs)]);
      cdp = cdpClient(await chromeEndpoint(profile, startup));
      await withDeadline(cdp.ready, startup);
      await cdp.send('Browser.setDownloadBehavior', { behavior: 'deny' }, undefined, startup);
      return { cdp, profile, root };
    } catch (error) {
      await cleanupInstance().catch(() => {});
      throw error;
    }
  }

  return {
    available: Boolean(executable),
    assetCache,
    get stderrTail() { return stderrTail; },
    async acquire() {
      if (closed) throw new Error('Render browser closed');
      if (cdp && child?.exitCode === null && child?.signalCode === null) return { cdp, profile, root };
      if (cdp) await cleanupInstance().catch(() => {});
      launching ??= launch().finally(() => { launching = null; });
      return launching;
    },
    async close() {
      if (closing) return closing;
      closed = true;
      closing = (async () => {
        if (launching) await launching.catch(() => {});
        await cleanupInstance();
        assetCache.clear();
      })();
      return closing;
    },
  };
}

export async function renderPages({
  pages = [], clusters, maxRenderPages = DEFAULT_LIMITS.maxRenderPages,
  tabConcurrency = DEFAULT_LIMITS.maxRenderTabs, env = process.env, timeoutMs = DEFAULT_LIMITS.timeoutMs,
  scope, resolve, cas, fresh = false, alsoDraw = [], obeyRobots = false, browser, browserPool,
  seedRenders, blockThirdParty = false, assetCache, transport: suppliedTransport, passiveTransport,
} = {}) {
  const sharedBrowser = browser ?? browserPool;
  if (sharedBrowser ? !sharedBrowser.available : !findChromePath(env)) return unavailable('chrome_not_found');
  const byUrl = new Map(pages.map(page => [pageUrl(page), page]));
  const ordered = new Set((clusters ?? clusterPages(pages)).map(cluster => byUrl.get(cluster.exemplar_url)).filter(Boolean));
  for (const page of pages) ordered.add(page);
  const budget = [...ordered].slice(0, Math.max(0, maxRenderPages));
  const forAi = new Set(alsoDraw.filter(page => !budget.includes(page)));
  const selected = [...budget, ...forAi];
  if (!selected.length) return { available: true, reason: null, rendered: [], lab_cwv: null };
  const targetClass = scope?.targetClass ?? selected[0].mode_class ?? 'production';
  const runScope = scope ?? createScope(targetClass, { targetUrl: pageUrl(selected[0]) });
  const transport = suppliedTransport ?? createTransport({ timeoutMs });
  const activeAssetCache = assetCache ?? sharedBrowser?.assetCache ?? createAssetCache();
  const robotCache = new Map();
  async function checkRobots(url) {
    if (targetClass !== 'competitor' && !obeyRobots) return;
    if (!robotCache.has(url.origin)) {
      robotCache.set(url.origin, fetchScoped({ url: new URL('/robots.txt', url), scope: runScope, transport, resolve })
        .then(record => {
          if (record.status === 404 || record.status === 410) return () => true;
          if (record.status !== 200 || !record.decoded_encoding) return () => false;
          return parseRobots(record.body.toString('utf8'), '*').allows;
        }).catch(() => () => false));
    }
    if (!(await robotCache.get(url.origin))(url)) throw new Error('render request disallowed by robots.txt');
  }

  const records = await Promise.all(selected.map(async page => {
    const seeded = seedRenders?.get(pageUrl(page));
    if (seeded) return { ...seeded, url: pageUrl(page) };
    if (fresh || !cas || !page.decoded_sha256) return null;
    const cached = await cas.getRender(page.decoded_sha256, undefined, pageUrl(page));
    return cached && cached.render_schema === RENDER_CACHE_VERSION ? { ...cached, url: pageUrl(page) } : null;
  }));
  const missing = selected.flatMap((page, index) => records[index] ? [] : [{ page, index }]);
  if (missing.length) {
    const ownBrowser = !sharedBrowser;
    const activeBrowser = sharedBrowser ?? createRenderBrowser({ env, timeoutMs });
    try {
      const { cdp } = await activeBrowser.acquire();
      const limit = Math.max(1, Math.min(Math.trunc(tabConcurrency) || 1, targetClass === 'competitor' ? 2 : DEFAULT_LIMITS.maxRenderTabs));
      let cursor = 0;
      await Promise.all(Array.from({ length: Math.min(limit, missing.length) }, async () => {
        while (cursor < missing.length) {
          const { page, index } = missing[cursor++];
          try {
            records[index] = await renderOne(cdp, page, {
              scope: runScope, transport, passiveTransport, resolve, timeoutMs, checkRobots, blockThirdParty, assetCache: activeAssetCache,
            });
            if (cas && page.decoded_sha256) await cas.putRender({ ...records[index], url: pageUrl(page), render_schema: RENDER_CACHE_VERSION });
          } catch {
            records[index] ??= null;
          }
        }
      }));
    } catch (error) {
      if (!records.some(Boolean)) {
        const failure = unavailable('chrome_launch_failed');
        const tail = activeBrowser.stderrTail;
        const note = (error?.message ?? String(error)) + (tail ? ' | ' + tail.replace(/\s+/g, ' ').trim() : '');
        Object.defineProperty(failure, 'detail', { value: redactSecrets(note), enumerable: false });
        return failure;
      }
    } finally {
      if (ownBrowser) await activeBrowser.close();
    }
  }
  const drawnForAi = new Set([...forAi].map(pageUrl));
  const ai_rendered = records.filter(record => record && drawnForAi.has(record.url));
  const rendered = records.filter(record => record && !drawnForAi.has(record.url));
  return { available: true, reason: rendered.length ? null : 'render_failed', rendered, ai_rendered,
    lab_cwv: rendered.length ? { lcp_ms: percentile(rendered, 'lcp_ms'), cls: percentile(rendered, 'cls') } : null };
}
