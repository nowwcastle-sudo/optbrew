import http from 'node:http';
import { randomInt } from 'node:crypto';
import { open } from 'node:fs/promises';
import { sha256 } from './cas.mjs';
import { isSensitiveRepoPath } from './secrets.mjs';
import { constants, lstatSync, realpathSync, statSync } from 'node:fs';
import { dirname, extname, isAbsolute, relative, resolve as resolvePath, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { evalRobots, parseRobotsDoc } from './checks/robots.mjs';
import { challengeBody } from './checks/page-context.mjs';
import { DEFAULT_LIMITS } from './config.mjs';
import { canonicalLink, htmlElements, metaTags, titleText, visibleText } from './html.mjs';
import { assertAllowedUrl, assertRedirect } from './scope.mjs';
import { createAimdController, createTransport, fetchScoped } from './transport.mjs';

export function normalizeUrl(raw, base) {
  const url = new URL(raw, base);
  url.hash = '';
  // %ec and %EC are one byte: one case for escapes, so one address is not counted twice.
  url.pathname = url.pathname.replace(/%[0-9a-f]{2}/gi, escape => escape.toUpperCase());
  for (const key of [...url.searchParams.keys()]) {
    if (/^(?:utm_.*|fbclid|gclid)$/i.test(key)) url.searchParams.delete(key);
  }
  if (url.search) url.searchParams.sort();
  else url.search = ''; // "/page?" and "/page" are one address.
  return url.href;
}

// An href still holding a template placeholder ({{id}}, ${id}, <%= id %>) is markup the site's script fills in before
// a visitor can click it. As written it is no address, so it is neither followed nor reported as broken.
export function templateHref(href) {
  return /\{\{|\}\}|%7B%7B|%7D%7D|\$\{|\$%7B|<%|%3C%/i.test(String(href ?? ''));
}

// Cloudflare's email obfuscation writes a mail link as /cdn-cgi/l/email-protection#…; a script in the visitor's
// browser turns it back into the address. Fetched directly it is a 404, but no visitor ever opens it as a page.
export function emailProtectionHref(href) {
  return /(?:^|\/)cdn-cgi\/l\/email-protection(?:[?#]|$)/i.test(String(href ?? ''));
}

// Child sitemaps read from one sitemap index. A WordPress index lists one per post type and taxonomy (familystudio, 22nd
// batch: 7). Reading only 5 left the sitemap incomplete, so its deliberate noindex pages were reported as mistakes.
export const SITEMAP_CHILD_LIMIT = 25;

const mime = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml', '.css': 'text/css',
  '.js': 'application/javascript', '.mjs': 'application/javascript', '.json': 'application/json',
  '.png': 'image/png', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.webp': 'image/webp',
  '.avif': 'image/avif', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2',
};

function forbidden() {
  return Object.assign(new Error('path outside preview root'), { statusCode: 403 });
}

function createPreviewFileResolver({ dir, spaFallback = false, strict = false }) {
  if (strict) {
    // Resolve trusted OS-level parent aliases (e.g. macOS /var). The selected
    // directory itself and every descendant must not be a symbolic link.
    if (typeof dir !== 'string' || !dir) throw new Error('static preview directory required');
    const chosen = resolvePath(dir);
    if (dirname(chosen) === chosen) throw forbidden();
    if (/^[\\/]{2}/.test(chosen)) throw forbidden();
    if (lstatSync(chosen).isSymbolicLink()) throw forbidden();
  }
  const root = realpathSync(dir);
  if (strict && /^[\\/]{2}/.test(root)) throw forbidden();
  if (!statSync(root).isDirectory()) throw new Error('preview root must be a directory');

  function contained(real) {
    const inside = relative(root, real);
    if (inside === '..' || inside.startsWith('..' + sep) || isAbsolute(inside)) throw forbidden();
  }

  function allowed(relativePath) {
    return !isSensitiveRepoPath(relativePath) && !relativePath.split(/[\\/]/).some(part => part.startsWith('.'));
  }

  function findFile(candidate) {
    const inside = relative(root, candidate);
    if (!allowed(inside)) throw forbidden();
    contained(candidate);
    if (strict) {
      for (let path = root, i = 0, parts = inside.split(sep); i < parts.length; i++) {
        path = resolvePath(path, parts[i]);
        try { if (lstatSync(path).isSymbolicLink()) throw forbidden(); }
        catch (error) {
          if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
          throw error;
        }
      }
    }
    let real;
    for (let ancestor = candidate; ; ancestor = dirname(ancestor)) {
      try {
        real = realpathSync(ancestor);
        contained(real);
        if (ancestor !== candidate) return null;
        break;
      } catch (error) {
        if (ancestor === root || (error.code !== 'ENOENT' && error.code !== 'ENOTDIR')) throw error;
      }
    }
    if (!allowed(relative(root, real))) throw forbidden();
    const stat = statSync(real, {bigint:true});
    // A hardlinked file may disclose bytes from an unrelated directory.
    if (stat.isFile() && stat.nlink !== 1n) throw forbidden();
    return stat.isFile() ? { real, size: Number(stat.size), dev: stat.dev, ino: stat.ino,
      supported: !strict || ['.html', '.htm', '.txt', '.xml'].includes(extname(real).toLowerCase()) } : null;
  }

  return (rawPath, accept = '') => {
      const pathname = decodeURIComponent(rawPath.split('?')[0]);
      if (!pathname.startsWith('/') || pathname.startsWith('//') || /[\\:\x00-\x1f]/.test(pathname) ||
        pathname.split('/').some(segment => segment === '..' ||
          (process.platform === 'win32' && (/[. ]$/.test(segment) || /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(segment))))) {
        throw forbidden();
      }
      const base = resolvePath(root, '.' + pathname);
      const candidates = pathname.endsWith('/') ? [resolvePath(base, 'index.html')] :
        [base, base + '.html', resolvePath(base, 'index.html')];
      if (spaFallback && /\btext\/html\b/i.test(accept ?? '')) {
        candidates.push(resolvePath(root, '200.html'), resolvePath(root, 'index.html'));
      }
      for (const candidate of candidates) {
        const file = findFile(candidate);
        if (file) {
          const directoryIndex = !pathname.endsWith('/') && candidate === resolvePath(base, 'index.html');
          return {...file, directoryIndex};
        }
      }
      return null;
  };
}

// Open without following a replaced leaf symlink and bind the opened descriptor
// to the exact file identity observed inside the selected root. Verify pathname
// and link count again before reading any bytes; this also rejects swapped parents.
async function openPreviewFile(file) {
  let handle;
  try {
    handle = await open(file.real, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const stat = await handle.stat({bigint:true});
    const current = lstatSync(file.real, {bigint:true});
    if (!stat.isFile() || stat.nlink !== 1n || stat.dev !== file.dev || stat.ino !== file.ino ||
        realpathSync(file.real) !== file.real || !current.isFile() || current.nlink !== 1n ||
        current.dev !== stat.dev || current.ino !== stat.ino) throw forbidden();
    return {handle, size:Number(stat.size)};
  } catch (error) {
    await handle?.close();
    if (['ELOOP', 'ENOENT', 'ENOTDIR'].includes(error.code)) throw forbidden();
    throw error;
  }
}

export async function startPreviewServer({ dir, spaFallback = false }) {
  const resolveFile = createPreviewFileResolver({dir, spaFallback});
  const server = http.createServer(async (request, response) => {
    const end = status => response.writeHead(status).end();
    if (request.method !== 'GET' && request.method !== 'HEAD') return end(405);
    try {
      const file = resolveFile(request.url, request.headers.accept);
      if (!file) return end(404);
      const {handle, size} = await openPreviewFile(file);
      try {
        response.writeHead(200, {
          'Content-Type': mime[extname(file.real).toLowerCase()] ?? 'application/octet-stream',
          'Content-Length': size, 'X-Content-Type-Options': 'nosniff',
        });
        if (request.method === 'HEAD') response.end();
        else await pipeline(handle.createReadStream({autoClose:false}), response);
      } finally { await handle.close(); }
    } catch (error) {
      if (response.headersSent) response.destroy();
      else end(error.statusCode ?? (error instanceof URIError ? 400 : 500));
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  let closed;
  return {
    url: 'http://127.0.0.1:' + port, port,
    close() {
      closed ??= new Promise((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve());
        server.closeAllConnections();
      });
      return closed;
    },
  };
}

// A synthetic loopback identity is used solely for URL resolution; no server is bound.
export function createStaticPreview({ dir, timeoutMs = DEFAULT_LIMITS.timeoutMs }) {
  const resolveFile = createPreviewFileResolver({ dir, strict: true });
  const url = 'http://127.0.0.1:' + randomInt(40000, 60000);
  const maxBytes = DEFAULT_LIMITS.maxBytes;
  const response = (status, body = Buffer.alloc(0), type) => ({
    status, headers: type ? { 'content-type': type } : {}, body, decoded_encoding: true,
    wire_encoding: null, wire_sha256: sha256(body), decoded_sha256: sha256(body),
  });
  const transport = Object.freeze({ kind: 'direct', cacheClass: 'static_file', timeoutMs, maxBytes, maxRedirects: 2,
    async request(target, pinned, signal) {
      signal.throwIfAborted();
      if (target.origin !== url || pinned.address !== '127.0.0.1') throw forbidden();
      let file;
      try { file = resolveFile(target.pathname); }
      catch (error) { return response(error.statusCode ?? (error instanceof URIError ? 400 : 500)); }
      if (!file) return response(404);
      if (!file.supported) return response(415); // deliberately uninspected asset
      if (file.directoryIndex) {
        return {...response(301), headers:{location: target.pathname + '/' + target.search}};
      }
      if (file.size > maxBytes) return response(413);
      let handle;
      try {
        const opened = await openPreviewFile(file);
        handle = opened.handle;
        const size = opened.size;
        if (size > maxBytes) return response(413);
        const buffer = Buffer.alloc(size + 1);
        let total = 0;
        while (total < buffer.length) {
          signal.throwIfAborted();
          const {bytesRead} = await handle.read(buffer, total, buffer.length - total, total);
          if (!bytesRead) break;
          total += bytesRead;
        }
        signal.throwIfAborted();
        if (total !== size) return response(409);
        return response(200, buffer.subarray(0, total), mime[extname(file.real).toLowerCase()]);
      } catch (error) {
        return response(error.statusCode ?? 500);
      } finally { await handle?.close(); }
    },
  });
  return {url, transport};
}

const entities = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>' };
function decodeEntities(text) {
  return text.replace(/&(amp|quot|apos|lt|gt|#\d+|#x[\da-f]+);/gi, (match, name) => {
    const lower = name.toLowerCase();
    if (lower[0] !== '#') return entities[lower];
    const value = lower[1] === 'x' ? parseInt(lower.slice(2), 16) : Number(lower.slice(1));
    return value <= 0x10ffff ? String.fromCodePoint(value) : match;
  });
}

// Older Korean sites still send EUC-KR. Read the bytes the way a browser does: the HTTP charset first,
// then a <meta> charset near the top, else UTF-8. Reading EUC-KR as UTF-8 turns every Korean letter into noise.
export function decodeHtml(body, contentType = '') {
  if (!Buffer.isBuffer(body)) return String(body ?? '');
  const head = body.subarray(0, 2048).toString('latin1');
  const label = /charset\s*=\s*["']?([\w.:-]+)/i.exec(contentType)?.[1] ??
    /<meta[^>]+charset\s*=\s*["']?([\w.:-]+)/i.exec(head)?.[1];
  if (!label || /^utf-?8$/i.test(label)) return body.toString('utf8');
  try { return new TextDecoder(label.toLowerCase()).decode(body); } catch { return body.toString('utf8'); }
}

export function instantRefresh(html) {
  for (const content of metaTags(html.slice(0, 65536)).refresh ?? []) {
    const match = /^\s*(\d+(?:\.\d+)?)\s*[;,]\s*(?:url\s*=\s*)?['"]?([^'"\s][^'"]*)/i.exec(content);
    if (match && Number(match[1]) <= 1) return match[2].trim();
  }
  return null;
}

// Links and the base address through the shared reader: a tag written inside an attribute value (an English
// version of the page kept in data-en, bgbrew 23rd batch) is that value's text, not a link.
function htmlLinks(html) {
  const base = htmlElements(html, 'base').map(attrs => attrs.href).find(href => href !== undefined);
  const hrefs = htmlElements(html, 'a').filter(attrs => attrs.href !== undefined).map(attrs => attrs.href)
    .filter(href => !templateHref(href) && !emailProtectionHref(href));
  return { base, hrefs };
}

export function parseRobots(text, agent) {
  const parsed = parseRobotsDoc(text);
  return { sitemaps: parsed.sitemaps, allows: url => evalRobots(parsed, agent, url.pathname + url.search).allowed };
}

// Google also takes an RSS 2.0 or Atom 1.0 feed as a sitemap (WordPress SEO plugins publish sitemap.rss). A feed
// lists recent pages only, so it adds pages without making the sitemap's list of pages complete.
function feedLinks(document) {
  const root = /^<(rss|feed)\b[^>]*>[\s\S]*<\/\1\s*>$/i.exec(document)?.[1].toLowerCase();
  if (!root || (root === 'rss' && !/<channel\b/i.test(document))) return null;
  const entries = [...document.matchAll(root === 'rss' ? /<item\b[^>]*>([\s\S]*?)<\/item\s*>/gi : /<entry\b[^>]*>([\s\S]*?)<\/entry\s*>/gi)]
    .map(match => match[1]);
  const linkOf = entry => {
    if (root === 'rss') {
      const match = /<link\b[^>]*>\s*(?:<!\[CDATA\[([\s\S]*?)\]\]>|([^<]*?))\s*<\/link\s*>/i.exec(entry);
      return match && (match[1] ?? decodeEntities(match[2]));
    }
    const attrs = [...entry.matchAll(/<link\b([^>]*?)\/?>/gi)].map(match => match[1])
      .find(value => !/\brel\s*=\s*["']?(?!alternate\b)/i.test(value));
    const href = attrs && /\bhref\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1];
    return href && decodeEntities(href);
  };
  const links = entries.map(linkOf).map(value => value?.trim()).filter(Boolean);
  return { index: false, feed: true, links, verifiedStructure: links.length === entries.length, verifiedLinks: links, lastmod: null };
}

function sitemapLinks(xml) {
  const document = xml.replace(/<!--[\s\S]*?-->|<\?[\s\S]*?\?>/g, '').trim();
  const root = /^<(urlset|sitemapindex)\b[^>]*>[\s\S]*<\/\1\s*>$/i.exec(document)?.[1].toLowerCase();
  if (!root) return feedLinks(document);
  const links = [...document.matchAll(/<loc\b[^>]*>\s*(?:<!\[CDATA\[([\s\S]*?)\]\]>|([^<]*?))\s*<\/loc\s*>/gi)]
    .map(match => match[1] ?? decodeEntities(match[2]));
  // The legacy collector still discovers links using its permissive parser.
  // An absence verdict additionally requires a fully understood core XML document.
  const index = root === 'sitemapindex';
  const body = document.slice(document.indexOf('>') + 1, document.lastIndexOf('</'));
  const entry = index ? 'sitemap' : 'url';
  const loc = /<loc>\s*(?:<!\[CDATA\[([\s\S]*?)\]\]>|([^<]*?))\s*<\/loc>/iy;
  const field = index ? /<(lastmod)>[^<]*<\/\1>/iy : /<(lastmod|changefreq|priority)>[^<]*<\/\1>/iy;
  const opening = new RegExp('<' + entry + '>', 'iy');
  const closing = new RegExp('</' + entry + '\\s*>', 'iy');
  const spacing = /\s*/y;
  // Namespaced extensions (xhtml:link hreflang alternates, image:image, video:video, news:news) sit beside <loc>
  // in valid sitemaps: they add to an entry and never change which pages it lists.
  const extension = /<([a-z][\w.-]*:[\w.-]+)\b[^>]*?(?:\/>|>[\s\S]*?<\/\1\s*>)/iy;
  const exact = [];
  let cursor = 0;
  function read(expression) {
    spacing.lastIndex = cursor;
    spacing.exec(body);
    expression.lastIndex = spacing.lastIndex;
    const match = expression.exec(body);
    if (match) cursor = expression.lastIndex;
    return match;
  }
  let verifiedStructure = true;
  while (body.slice(cursor).trim()) {
    if (!read(opening)) { verifiedStructure = false; break; }
    while (read(extension)) { /* extension before <loc> */ }
    const match = read(loc);
    if (!match || (!match[1] && /&(?!amp;|lt;|gt;|apos;|quot;|#\d+;|#x[0-9a-f]+;)/i.test(match[2] ?? ''))) {
      verifiedStructure = false;
      break;
    }
    const location = (match[1] ?? decodeEntities(match[2])).trim();
    while (read(field) || read(extension)) { /* optional metadata and extensions do not affect membership */ }
    if (!location || !read(closing)) { verifiedStructure = false; break; }
    exact.push(location);
  }
  // How many listed URLs say when they last changed, and whether those dates are one build stamp.
  const lastmods = index ? [] : [...document.matchAll(/<url\b[^>]*>([\s\S]*?)<\/url\s*>/gi)]
    .map(match => /<lastmod\b[^>]*>\s*([^<]*?)\s*<\/lastmod\s*>/i.exec(match[1])?.[1] ?? null);
  const dated = lastmods.filter(Boolean);
  const lastmod = index ? null : { urls: lastmods.length, dated: dated.length, distinct: new Set(dated).size };
  return { index, links, verifiedStructure, verifiedLinks: verifiedStructure ? exact : [], lastmod };
}

export async function crawlSite({
  startUrl, scope, transport = createTransport(), resolve, cas, maxPages = DEFAULT_LIMITS.maxPages,
  excludePaths = [], seedPaths = [], fresh = false, obeyRobots = false,
  aimd = createAimdController({ initial: scope.concurrency, ceiling: scope.targetClass === 'competitor' ? 2 : 6, sleep: transport.sleep }),
}) {
  const start = normalizeUrl(assertAllowedUrl(startUrl, scope));
  const mode = scope.targetClass;
  const cacheClass = transport.cacheClass ?? mode;
  const pageLimit = Math.min(scope.maxPages, Math.max(1, Math.trunc(maxPages) || 1));
  const obey = obeyRobots || mode === 'competitor';
  const pages = [];
  const sitemaps = [];
  const skipped = [];
  const discovered = new Set();
  const finals = new Set();
  const robotOrigins = new Map();
  const queue = [];

  function inScope(raw, base) {
    const url = new URL(raw, base);
    // Preserve raw loopback host spelling through the initial scope check.
    const input = /^https?:\/\//i.test(raw) ? raw : String(raw).startsWith('//') ? url.protocol + raw : url;
    assertAllowedUrl(input, scope);
    if (cacheClass === 'static_file' && url.origin !== new URL(start).origin) throw forbidden();
    return normalizeUrl(url);
  }

  async function fetchRecord(url, beforeRequest) {
    const cached = fresh ? null : await cas?.getFetch(url, cacheClass);
    if (cached) {
      let current = assertAllowedUrl(url, scope);
      await beforeRequest?.(current);
      for (const hop of cached.redirect_chain ?? []) {
        current = assertRedirect(current, hop.to_url, scope);
        await beforeRequest?.(current);
      }
      if (cached.final_url === current.href) return { ...cached, cache_hit: true };
    }
    const response = await fetchScoped({ url, scope, transport, resolve, aimd, beforeRequest });
    const record = { ...response, normalized_url: url, mode_class: cacheClass, fetched_at: new Date().toISOString(), cache_hit: false };
    if (cas) record.cache_key = await cas.putFetch(record);
    return record;
  }

  function getRobots(origin) {
    if (!robotOrigins.has(origin)) {
      const url = new URL('/robots.txt', origin).href;
      robotOrigins.set(origin, (async () => {
        try {
          const read = response => response.status >= 200 && response.status < 300 && response.decoded_encoding !== false ?
            response.body.toString('utf8') : '';
          let response = await fetchRecord(url);
          let body = read(response);
          // Bot-check screens come and go: ask once more after a pause, uncached, before giving up on the rules.
          if (response.status === 200 && challengeBody(body)) {
            await (transport.sleep ?? (ms => new Promise(done => setTimeout(done, ms))))(3000);
            response = await fetchScoped({ url, scope, transport, resolve, aimd });
            body = read(response);
          }
          // A bot-check screen served in place of robots.txt hides the rules: treat it as unavailable, never as "allow all".
          const challenge = response.status === 200 && challengeBody(body);
          const text = challenge ? '' : body;
          const agent = mode === 'competitor' ? '*' : (transport.userAgent ?? 'optbrew').toLowerCase().split('/')[0];
          const parsed = parseRobots(text, agent);
          const unavailable = challenge || response.status >= 500 || [401, 403, 429].includes(response.status) ||
            response.decoded_encoding === false;
          return { url, status: response.status, text, sitemaps: parsed.sitemaps, ...(challenge ? { challenge: true } : {}),
            allows: target => !unavailable && parsed.allows(target) };
        } catch (error) {
          return { url, status: null, text: '', sitemaps: [], error: error.code ?? error.message, allows: () => false };
        }
      })());
    }
    return robotOrigins.get(origin);
  }

  async function checkPath(url) {
    if (excludePaths.some(prefix => url.pathname.startsWith(prefix))) {
      throw Object.assign(new Error('excluded path'), { code: 'excluded_path' });
    }
    if (obey) {
      const robots = await getRobots(url.origin);
      if (!robots.allows(url) || (mode === 'competitor' && !robots.allows(new URL('/', url)))) {
        if (robots.challenge) throw Object.assign(new Error('robots.txt answered with a bot check'), { code: 'robots_unseen' });
        throw Object.assign(new Error('disallowed by robots.txt'), { code: 'robots_disallowed' });
      }
    }
  }

  function enqueue(raw, base, depth) {
    let url;
    try { url = inScope(raw, base); } catch { return; }
    if (discovered.has(url)) return;
    discovered.add(url);
    queue.push({ url, depth });
  }

  async function visit({ url, depth }, refreshHops = 0) {
    if (finals.has(url)) return null;
    try {
      const record = await fetchRecord(url, checkPath);
      const html = record.decoded_encoding !== false &&
        /(?:text\/html|application\/xhtml\+xml)/i.test(record.headers['content-type'] ?? '') ? decodeHtml(record.body, record.headers['content-type']) : '';
      const finalUrl = normalizeUrl(record.final_url);
      // An instant <meta http-equiv="refresh"> is a redirect: search engines index its target, not the empty shell.
      const target = refreshHops < 2 && record.status >= 200 && record.status < 300 && instantRefresh(html);
      if (target) {
        let next;
        try { next = inScope(target, finalUrl); } catch {}
        if (next && next !== finalUrl) {
          discovered.add(next);
          const page = await visit({ url: next, depth }, refreshHops + 1);
          if (page) return { ...page, meta_refresh_from: page.meta_refresh_from ?? finalUrl };
          return null;
        }
      }
      return { ...record, url: finalUrl, depth, html };
    } catch (error) {
      skipped.push({ url, reason: error.code ?? error.message, error: error.message,
        ...(error.redirect_to && { redirect_to: error.redirect_to }) });
      return null;
    }
  }

  // The same home page answering on both www.example.com and example.com splits search results between two
  // addresses. One request to the other spelling shows whether it moves visitors over (or points its canonical) or
  // serves a second copy. The answer is kept apart from the crawled pages.
  async function probeHostVariant(page) {
    if (!page?.html || page.status < 200 || page.status >= 300) return null;
    let alt;
    try {
      alt = new URL(page.url);
      if (/^[\d.]+$|^\[|^localhost$/i.test(alt.hostname) || !alt.hostname.includes('.')) return null;
      alt.hostname = alt.hostname.startsWith('www.') ? alt.hostname.slice(4) : 'www.' + alt.hostname;
      alt = normalizeUrl(alt);
    } catch { return null; }
    const summary = (url, html) => ({ title: titleText(html).trim(), text_length: visibleText(html).length,
      canonical: (() => { try { return new URL(canonicalLink(html), url).href; } catch { return null; } })() });
    try {
      const record = await fetchRecord(alt, checkPath);
      const html = record.decoded_encoding !== false &&
        /(?:text\/html|application\/xhtml\+xml)/i.test(record.headers['content-type'] ?? '') ? decodeHtml(record.body, record.headers['content-type']) : '';
      return { url: alt, status: record.status, final_url: record.final_url, start: summary(page.url, page.html),
        ...(html ? { variant: summary(record.final_url, html) } : {}) };
    } catch (error) {
      return { url: alt, status: null, error: error.code ?? error.message };
    }
  }

  function accept(page) {
    if (!page || finals.has(page.url)) return;
    finals.add(page.url);
    pages.push(page);
    discovered.add(page.url);
  }

  function follow(page) {
    if (!page || page.depth >= 3 || page.status < 200 || page.status >= 300) return;
    const { base, hrefs } = htmlLinks(page.html);
    let linkBase = page.url;
    try { if (base) linkBase = new URL(base, page.url).href; } catch {}
    for (const href of hrefs) enqueue(href, linkBase, page.depth + 1);
  }

  if (mode === 'preview' && transport.kind === 'proxy') {
    throw Object.assign(new Error('preview requires direct transport'), { code: 'scope_rejected' });
  }
  const robotsPromise = obey ? getRobots(new URL(start).origin) : null;
  discovered.add(start);
  const first = await visit({ url: start, depth: 0 });
  accept(first);
  const hostVariant = mode === 'competitor' || mode === 'preview' ? null : await probeHostVariant(first);
  const seedUrls = new Set();
  const startOrigin = new URL(start).origin;
  for (const path of seedPaths) {
    if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//') || /[\\\x00-\x1f]/.test(path)) continue;
    const url = new URL(path, start);
    if (url.origin === startOrigin) seedUrls.add(normalizeUrl(url));
  }
  for (const url of seedUrls) enqueue(url, start, 0);
  // Read robots.txt where the start page actually lives: a site that moves http to https serves the pages from there.
  const siteOrigin = first?.url ? new URL(first.url).origin : new URL(start).origin;
  const { allows: _allows, ...robots } = await (robotsPromise && siteOrigin === new URL(start).origin ? robotsPromise : getRobots(siteOrigin));
  if (mode === 'competitor' && (!first || first.status >= 400)) {
    return { pages, robots, sitemaps, skipped, discoveredCount: discovered.size };
  }
  const seenSitemaps = new Set();
  const observedSitemaps = new Set();
  const observedFeeds = new Set();
  const listedUrls = new Set();
  // Every page address a sitemap names, read in full or not: a removed page it still names is a stale sitemap entry.
  const namedUrls = new Set();
  const sitemapGaps = new Set();
  let oldestObservation = null;
  let children = 0;
  if (robots.status !== 200 && robots.status !== 404) sitemapGaps.add('robots_unavailable');
  if (robots.sitemaps.length > 5) sitemapGaps.add('root_limit');

  const sitemapQueue = [];
  let sitemapCursor = 0;
  let sitemapActive = 0;
  let sitemapWake = null;
  const notifySitemap = () => {
    const fn = sitemapWake;
    sitemapWake = null;
    fn?.();
  };

  function enqueueSitemap(raw, base, kind = 'declared') {
    let url;
    try { url = inScope(raw, base); }
    catch { sitemapGaps.add('sitemap_out_of_scope'); return; }
    if (seenSitemaps.has(url)) return;
    const child = kind === 'child';
    if (child && children >= SITEMAP_CHILD_LIMIT) {
      sitemapGaps.add('child_limit');
      return;
    }
    seenSitemaps.add(url);
    if (child) children++;
    sitemapQueue.push({ url, kind });
    notifySitemap();
  }

  async function processSitemap({ url, kind }) {
    try {
      const record = await fetchRecord(url, checkPath);
      const parsed = record.status === 200 && record.decoded_encoding !== false ? sitemapLinks(record.body.toString('utf8')) : null;
      const challenge = !parsed && record.status === 200 && challengeBody(record.body?.toString('utf8'));
      sitemaps.push({ url, kind, status: record.status, valid: Boolean(parsed), ...(challenge ? { challenge: true } : {}),
        ...(parsed?.lastmod ? { lastmod: parsed.lastmod } : {}), ...(parsed?.feed ? { feed: true } : {}),
        ...(record.final_url && record.final_url !== url ? { redirect_to: record.final_url } : {}) });
      if (!parsed) {
        if (kind !== 'fallback' || record.status !== 404) sitemapGaps.add('invalid_or_unavailable');
        return;
      }
      if (!parsed.verifiedStructure) sitemapGaps.add('unverified_xml_structure');
      else if (parsed.feed) observedFeeds.add(url);
      else observedSitemaps.add(url);
      const verifiedLinks = new Set(parsed.verifiedLinks);
      if (!Number.isFinite(Date.parse(record.fetched_at))) sitemapGaps.add('observation_time_unavailable');
      else if (!oldestObservation || Date.parse(record.fetched_at) < Date.parse(oldestObservation)) {
        oldestObservation = record.fetched_at;
      }
      for (const link of parsed.links) {
        if (parsed.index) enqueueSitemap(link, record.final_url, 'child');
        else {
          try { namedUrls.add(normalizeUrl(link.trim(), record.final_url)); } catch { /* not an address */ }
          try {
            if (!verifiedLinks.has(link.trim())) { enqueue(link, record.final_url, 0); continue; }
            const absolute = new URL(link, record.final_url);
            // Keep exact listed identity, rather than the crawler's deduplicated query order and tracking policy.
            assertAllowedUrl(absolute, scope);
            absolute.hash = '';
            listedUrls.add(absolute.href);
          } catch { sitemapGaps.add('url_out_of_scope'); }
          enqueue(link, record.final_url, 0);
        }
      }
    } catch (error) {
      sitemapGaps.add('invalid_or_unavailable');
      sitemaps.push({ url, kind, status: null, valid: false, error: error.code ?? error.message });
    }
  }

  async function drainSitemaps() {
    const workers = Array.from({ length: 4 }, async () => {
      for (;;) {
        if (sitemapCursor < sitemapQueue.length) {
          const item = sitemapQueue[sitemapCursor++];
          sitemapActive++;
          try { await processSitemap(item); }
          finally {
            sitemapActive--;
            notifySitemap();
          }
          continue;
        }
        if (sitemapActive === 0) break;
        await new Promise(resolve => {
          const prev = sitemapWake;
          sitemapWake = () => { prev?.(); resolve(); };
        });
      }
    });
    await Promise.all(workers);
  }

  for (const url of robots.sitemaps.slice(0, 5)) enqueueSitemap(url, robots.url);
  if (sitemapQueue.length) await drainSitemaps();
  enqueueSitemap('/sitemap.xml', start, 'fallback');
  if (sitemapCursor < sitemapQueue.length) await drainSitemaps();
  // Internal evidence only; reports consume allowed verdict fields, not these URL lists.
  const sitemapCoverage = {
    sources: [...observedSitemaps, ...observedFeeds], urls: [...listedUrls], named: [...namedUrls], complete: observedSitemaps.size > 0 && !sitemapGaps.size,
    gaps: [...sitemapGaps], observed_at: oldestObservation,
  };
  follow(first);
  let cursor = 0;
  let active = 0;
  let wake = null;
  const notify = () => {
    const fn = wake;
    wake = null;
    fn?.();
  };
  const attemptLimit = mode === 'competitor' ? pageLimit - 1 : Infinity;
  const maxWorkers = mode === 'competitor' ? 2 : 6;
  const uniqueAccepted = new Set(finals);
  const results = new Map();
  await Promise.all(Array.from({ length: maxWorkers }, async () => {
    for (;;) {
      const cap = Math.min(maxWorkers, aimd.concurrency);
      if (uniqueAccepted.size >= pageLimit || cursor >= attemptLimit || (cursor >= queue.length && active === 0)) break;
      if (cursor < queue.length && active < cap) {
        const index = cursor++;
        const item = queue[index];
        active++;
        try {
          const page = await visit(item);
          if (page) {
            results.set(index, page);
            if (!uniqueAccepted.has(page.url)) {
              uniqueAccepted.add(page.url);
              follow(page);
            }
          }
        } finally {
          active--;
          notify();
        }
        continue;
      }
      await new Promise(resolve => {
        const prev = wake;
        wake = () => { prev?.(); resolve(); };
      });
    }
  }));
  for (const index of [...results.keys()].sort((a, b) => a - b)) {
    if (pages.length >= pageLimit) break;
    accept(results.get(index));
  }
  return { pages, robots, sitemaps, sitemapCoverage, skipped, discoveredCount: discovered.size, seedCount: seedUrls.size, hostVariant };
}
