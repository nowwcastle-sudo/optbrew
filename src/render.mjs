import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createChromeProfile, endProfileProcesses, guardProfile, recordChromePid, sweepLeftoverProfiles } from './chrome-cleanup.mjs';
import { accessSync, constants, statSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { clusterPages } from './cluster.mjs';
import { DEFAULT_LIMITS } from './config.mjs';
import { parseRobots } from './crawl.mjs';
import { assertAllowedUrl, createScope } from './scope.mjs';
import { redactSecrets } from './secrets.mjs';
import { createTransport, fetchScoped } from './transport.mjs';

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

export const RENDER_CACHE_VERSION = 2;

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
  // A startup timeout can close the socket before the caller awaits ready.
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
      // A short inline note the page's own style switches off (cafe24 <span class="displaynone">(해외배송 가능상품)</span>)
      // is not shown to visitors. Mark it so the AI review leaves it out of the drawn HTML. Block panels that a click
      // opens (tabs, FAQ answers) stay readable: their text is on the page.
      if (body) for (const element of body.querySelectorAll('span,em,strong,small,b,i,sup,sub,label,font')) {
        if ((element.textContent || '').trim().length <= 80 && getComputedStyle(element).display === 'none') {
          element.setAttribute('data-ob-hidden', '');
        }
      }
      return {
        // innerText leaves out what a text box holds; a read-only box holding text (terms of use) is read like the page.
        rendered_text: [body?.innerText ?? '', ...Array.from(body?.querySelectorAll('textarea[readonly],textarea[disabled]') ?? [])
          .filter(box => box.offsetParent !== null && box.value.trim()).map(box => box.value)].join('\n').slice(0, 1024 * 1024),
        // The drawn page as HTML, so the AI review can read its main content the same way as fetched HTML.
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
          // The largest heading or paragraph text on the first screen, measured like the browser measures text
          // (the box of its words, cut to the screen). A close second can overtake a picture when fonts differ.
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

async function renderOne(cdp, page, { scope, transport, resolve, timeoutMs, checkRobots }) {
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
    // Images the site itself answered with an error status (404, 500...). A request optbrew refused
    // (outside the audit scope) is not counted: the visitor's browser would load it.
    const brokenImages = new Map();
    let requestCount = 0;
    // Fonts and stylesheets the page asked for that were not loaded (another host is outside the audit scope). Without
    // them text is drawn in a fallback font, so which element is largest on screen can differ from the visitor's view.
    let unloadedStyles = 0;
    const addError = value => {
      if (console_errors.length < 50) console_errors.push(redactSecrets(String(value).slice(0, 1024)));
    };
    async function fulfill({ requestId, request, resourceType }) {
      try {
        if (request.method !== 'GET') throw new Error('render request method outside scope');
        const target = assertAllowedUrl(request.url, scope);
        if (scope.targetClass === 'preview' && target.origin !== new URL(url).origin) throw new Error('render request outside preview origin');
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
        if (resourceType === 'Font' || resourceType === 'Stylesheet') unloadedStyles++;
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
          // A page that asks its own site for data by script draws what it gets afterwards: wait for those answers
          // too. Requests to other sites (analytics, chat widgets) do not fill the page and are not waited for.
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
    // A heading or picture that fades or slides in is painted, and becomes the page's largest content, only when its
    // entrance animation ends. Wait up to 2 s for finite animations to finish (endless sliders do not count), so the
    // largest-content reading is the element visitors see, not a lazy picture painted before the heading appeared.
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
    // A script-drawn page (a login form, an app shell) can be quiet for 500 ms before it draws anything.
    // An empty screen gets up to 3 more seconds to draw, so the snapshot is not of a blank page.
    for (let waited = 0; record && !record.rendered_text?.trim() && waited < 3000; waited += 250) {
      await delay(250, undefined, { signal });
      record = await evaluate('globalThis.__optbrewSnapshot?.(true)');
    }
    if (!record) throw new Error('Chrome snapshot missing');
    let broken_images = [];
    if (brokenImages.size) {
      // Where each broken image sits: one in the first screen (768 px) is the first thing a visitor sees.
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

// Windows keeps the profile lockfile open while Chrome helper processes wind down, so removal
// can fail with EBUSY after the browser itself exited. A leftover temp folder must never fail the audit.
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

export function createRenderBrowser({ env = process.env, timeoutMs = DEFAULT_LIMITS.timeoutMs } = {}) {
  const executable = findChromePath(env);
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
      await endProfileProcesses(activeProfile, { pid: activeChild?.pid, root: activeRoot });
      activeRelease?.();
      await removeProfile(activeRoot);
    }
  }

  async function launch() {
    if (!executable) throw new Error('chrome_not_found');
    stderrTail = '';
    try {
      await sweepLeftoverProfiles();
      ({ root, profile } = await createChromeProfile('optbrew-chrome-'));
      release = guardProfile({ root, profile });
      // Only the CDP handler can open a scoped connection. Unattached workers and popups get no network.
      proxy = createServer((_, response) => response.writeHead(403).end());
      proxy.on('connect', (_, socket) => socket.destroy());
      await new Promise((resolve, reject) => { proxy.once('error', reject); proxy.listen(0, '127.0.0.1', resolve); });
      child = spawn(executable, [
        '--headless=new', '--disable-gpu', '--no-first-run', '--disable-component-update', '--disable-background-networking',
        '--disable-quic', '--webrtc-ip-handling-policy=disable_non_proxied_udp', '--disable-extensions',
        '--disable-sync', '--no-default-browser-check', '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
        // Chrome tries https first for an http address. A site served only over http (cleanhama, 22nd batch) then fails
        // its robots check on the https origin that does not answer, and the page is never drawn: ask for the address given.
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
      })();
      return closing;
    },
  };
}

export const openRenderBrowser = createRenderBrowser;

export async function renderPages({
  pages = [], clusters, maxRenderPages = DEFAULT_LIMITS.maxRenderPages,
  tabConcurrency = DEFAULT_LIMITS.maxRenderTabs, env = process.env, timeoutMs = DEFAULT_LIMITS.timeoutMs,
  scope, resolve, cas, fresh = false, alsoDraw = [], obeyRobots = false, browser, browserPool,
} = {}) {
  const sharedBrowser = browser ?? browserPool;
  if (sharedBrowser ? !sharedBrowser.available : !findChromePath(env)) return unavailable('chrome_not_found');
  const byUrl = new Map(pages.map(page => [pageUrl(page), page]));
  const ordered = new Set((clusters ?? clusterPages(pages)).map(cluster => byUrl.get(cluster.exemplar_url)).filter(Boolean));
  for (const page of pages) ordered.add(page);
  const budget = [...ordered].slice(0, Math.max(0, maxRenderPages));
  // Pages drawn only for the AI review ride along in the same browser; they stay out of the speed figures and checks.
  const forAi = new Set(alsoDraw.filter(page => !budget.includes(page)));
  const selected = [...budget, ...forAi];
  if (!selected.length) return { available: true, reason: null, rendered: [], lab_cwv: null };
  const targetClass = scope?.targetClass ?? selected[0].mode_class ?? 'production';
  const runScope = scope ?? createScope(targetClass, { targetUrl: pageUrl(selected[0]) });
  const transport = createTransport({ timeoutMs });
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
            records[index] = await renderOne(cdp, page, { scope: runScope, transport, resolve, timeoutMs, checkRobots });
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
