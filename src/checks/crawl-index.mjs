import { emailProtectionHref, normalizeUrl, templateHref } from '../crawl.mjs';
import { anchorTexts, canonicalLink, htmlElements, metaTags, titleText, visibleText } from '../html.mjs';
import { evaluateRobotsMatrix, parseRobotsDoc } from './robots.mjs';
import { canonicalToHome, challengeBody, removedNotice, httpsUpgrade, selfOrHome, softErrorPage, unreachable, wwwPair } from './page-context.mjs';
import { documentKeys } from './same-document.mjs';

export const pageUrl = page => page.url ?? page.final_url ?? page.normalized_url;
export const safeUrl = (value, base) => {
  if (!value) return null;
  try {
    const url = new URL(value, base);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url : null;
  } catch { return null; }
};
export const isHtml = page => page.decoded_encoding !== false &&
  (Boolean(page.html) || (typeof page.html === 'string' && /html/i.test(page.headers?.['content-type'] ?? '')));
export const result = (check_id, page, status, reason, evidence, extra) => ({
  check_id, ...(page ? { url: pageUrl(page), normalized_url: page.normalized_url ?? normalizeUrl(pageUrl(page)) } : {}),
  status, ...(reason ? { reason } : {}), ...(evidence ? { evidence } : {}), ...extra,
});

export function pageIndex(pages) {
  const index = new Map();
  for (const page of pages) for (const value of [page.normalized_url, page.final_url, page.url]) {
    const url = safeUrl(value);
    if (url) index.set(normalizeUrl(url), page);
  }
  return index;
}

const indexingAgents = ['robots', 'googlebot', 'yeti', 'oai-searchbot', 'perplexitybot', 'claude-searchbot'];
export function indexingDirectives(page) {
  const meta = metaTags(page.html);
  const header = Object.entries(page.headers ?? {}).find(([name]) => name.toLowerCase() === 'x-robots-tag')?.[1];
  const headerDirectives = [header ?? ''].flat().flatMap(value => {
    let active = true;
    return String(value).split(',').flatMap(part => {
      const prefixed = /^\s*([\w-]+)\s*:\s*(.*)$/.exec(part);
      if (prefixed && !/^(?:max-|unavailable_after)/i.test(prefixed[1])) {
        active = indexingAgents.includes(prefixed[1].toLowerCase());
        return active ? [prefixed[2]] : [];
      }
      return active ? [part] : [];
    });
  }).join(' ');
  const metaDirectives = indexingAgents.flatMap(name => meta[name] ?? []).join(' ');
  const has = (text, directive) => new RegExp('(?:^|[\\s,;])(?:' + directive + ')(?=$|[\\s,;])', 'i').test(text);
  // Which tag says noindex, as written: the fix deletes that line, and a googlebot or yeti tag is not the robots tag.
  const noindexMeta = indexingAgents.flatMap(name => (meta[name] ?? []).filter(value => has(value, 'noindex|none'))
    .map(content => ({ name, content: String(content).trim() })))[0] ?? null;
  return {
    noindex: has(metaDirectives, 'noindex|none') || has(headerDirectives, 'noindex|none'),
    meta: noindexMeta,
    header: has(headerDirectives, 'noindex|none'),
    nosourceinfo: has(metaDirectives, 'nosourceinfo') || has(headerDirectives, 'nosourceinfo'),
  };
}

function resources(html) {
  // Script bodies are inert, but their src attributes are resource requests.
  const scriptSources = htmlElements(html, 'script', { includeInert: true })
    .filter(item => item.src).map(item => ({ url: item.src, type: 'script' }));
  const links = htmlElements(html, 'link').filter(item => /(?:^|\s)(?:stylesheet|preload|modulepreload)(?:\s|$)/i.test(item.rel ?? ''))
    .filter(item => item.href).map(item => ({ url: item.href, type: /\bstylesheet\b/i.test(item.rel) || item.as === 'style' ?
      'stylesheet' : /\bmodulepreload\b/i.test(item.rel) || item.as === 'script' ? 'script' : null }));
  return [...scriptSources, ...links];
}

export const INTENTIONAL_NOINDEX = 'noindex_not_in_sitemap';
// Search-presentation checks that do not apply to a page deliberately kept out of search.
export const INDEX_ONLY_CHECKS = Object.freeze(['canonical-consistent', 'robots-allow-google', 'robots-allow-naver',
  'robots-allow-ai-search', 'title-present-unique', 'meta-description-valid', 'naver-og-complete', 'heading-h1-structure',
  'hreflang-valid', 'ai-snippet-allowed', 'content-dates-present', 'images-alt-present', 'html-lang-declared']);

// A page a customer looks for before calling or visiting (contact, directions, booking). Kept out of search,
// it is a missed customer, so a robots block on it is more than a deliberate trim of a deep page.
const CUSTOMER_PAGE = /contact|location|direction|map|booking|reserv|inquir|문의|오시는|찾아오|위치|약도|예약|연락|상담/i;
function customerPage(url, html) {
  const title = titleText(html).slice(0, 200);
  let path = url.pathname;
  try { path = decodeURIComponent(path); } catch {}
  return CUSTOMER_PAGE.test(path) || CUSTOMER_PAGE.test(title);
}

// Bot walls and rate limits answer the checker, not visitors: what they show is not the site's page.
const CHALLENGE_TITLE = /access denied|access to this page has been denied|접근 제한|접근이 (?:차단|거부)|just a moment|attention required|request (?:blocked|rejected)|are you a (?:robot|human)|captcha|bot (?:detection|protection)/i;
const CHALLENGE_MARKS = /px-captcha|_pxVid|cf[-_]chl|challenge-platform|datadome|incapsula|perimeterx/i;
const challenged = html => CHALLENGE_TITLE.test(titleText(html)) || CHALLENGE_MARKS.test(html);
// A shop host that refuses visitors from other countries answers 200 with a short notice page (cafe24: block_state.html).
// Auditing that notice measures the notice, so the run stops; a long page that only mentions countries is not this.
const REGION_BLOCK = /access block(?:ing|ed) country|not (?:possible|able|allowed) to access[\s\S]{0,120}from your (?:country|region)|(?:unavailable|not available|blocked) (?:in|from) your (?:country|region)|해외(?:에서)?\s*(?:의\s*)?접속[^.。]{0,12}(?:차단|제한|불가)|(?:국가|지역)[^.。]{0,10}접속[^.。]{0,10}(?:차단|제한|불가)/i;
export function regionBlocked(page) {
  if (!page || typeof page.html !== 'string' || page.status >= 400) return false;
  const html = page.html.slice(0, 20000);
  const title = titleText(html);
  const text = visibleText(html);
  const links = htmlElements(html, 'a').filter(anchor => anchor.href !== undefined).length;
  return text.length < 600 && links < 5 && (REGION_BLOCK.test(title) || REGION_BLOCK.test(text) || /\/block_state\.html(?:$|[?#])/i.test(pageUrl(page) ?? ''));
}

// HTTP 200 with nothing in the body (1234pension, 17th batch: 0 bytes, again on a second fetch, and the browser drew
// nothing either). The page was not read, so nothing on it is known: no title, no text. It is reported as unread,
// never judged as a page that lacks everything.
export const emptyBody = page => Boolean(page) && !page.fetch_failed && !page.redirect_to &&
  Number(page.status ?? 200) >= 200 && Number(page.status ?? 200) < 300 && typeof page.html === 'string' &&
  page.html.replace(/<!--[\s\S]*?-->/g, '').trim() === '' && !(Buffer.isBuffer(page.body) && page.body.length);
export const unread = page => accessBlocked(page) || emptyBody(page);
export function accessBlocked(page) {
  if (page && page.status === 200 && typeof page.html === 'string' && challengeBody(page.html)) return true;
  if (!page || ![401, 403, 429, 503].includes(page.status)) return false;
  if (page.status === 429) return true;
  const header = name => String(page.headers?.[name] ?? '');
  if (/challenge/i.test(header('cf-mitigated'))) return true;
  const body = typeof page.html === 'string' && page.html ? page.html :
    Buffer.isBuffer(page.body) ? page.body.subarray(0, 8192).toString('utf8') : String(page.body ?? '');
  return challenged(body.slice(0, 8192));
}
// A page that gave no answer (timeout, reset) is unknown, not broken: one dropped connection is no broken link.
const broken = page => page && !accessBlocked(page) && !(page.fetch_failed && page.redirect_to) && !unreachable(page) &&
  (page.status >= 400 || page.fetch_failed || page.error || page.status == null);
const aiAgents = ['oai-searchbot', 'perplexitybot', 'claude-searchbot'];
const SHARED_SUBPATH_HOSTS = /(?:^|\.)(?:wixsite\.com|github\.io|weebly\.com|webflow\.io|godaddysites\.com)$/i;

// Both spellings of the host (www and bare) serve the same home page, and neither moves visitors to the other nor names
// the other as canonical: search engines see two copies of the site.
export function hostDuplicate(hostVariant) {
  const { start, variant, status, final_url: finalUrl, url } = hostVariant ?? {};
  if (status !== 200 || !start || !variant || !start.title) return false;
  const host = value => safeUrl(value)?.hostname;
  if (host(finalUrl) !== host(url)) return false;
  const startHost = url && host(url).startsWith('www.') ? host(url).slice(4) : 'www.' + host(url);
  if (host(variant.canonical) === startHost || host(start.canonical) === host(url)) return false;
  const longer = Math.max(start.text_length, variant.text_length, 1);
  return variant.title === start.title && Math.abs(start.text_length - variant.text_length) / longer <= 0.05;
}

const canonicalPath = pathname => String(pathname ?? '/').replace(/\/index\.html?$/i, '/').replace(/\/+$/, '') || '/';

export function crawlIndexChecks({ pages, robots, sitemaps = [], sitemapCoverage, hostVariant, engines, startUrl, enabled, crawlComplete = false, targetClass, intendedSiteUrl = null, sitebrewPreview = Boolean(intendedSiteUrl) }) {
  const checks = [];
  const add = (...args) => { if (enabled(args[0])) checks.push(result(...args)); };
  const htmlPages = pages.filter(page => isHtml(page) && !unread(page));
  const index = pageIndex(pages);
  const start = startUrl ?? (pages[0] && pageUrl(pages[0]));
  const intendedOrigin = targetClass === 'preview' && intendedSiteUrl ? safeUrl(intendedSiteUrl)?.origin ?? null : null;
  const previewOrigin = targetClass === 'preview' ? safeUrl(start)?.origin ?? null : null;
  const robotsOrigin = safeUrl(robots?.url)?.origin;
  const doc = parseRobotsDoc(robots?.text ?? robots?.robotsText ?? (typeof robots === 'string' ? robots : ''));
  const incoming = new Set();
  const pageLinks = new Map();
  const needLinks = enabled('internal-links-healthy');
  // A page whose links are client-side templates ({{landingUrl}}) builds its menus in the browser: the raw HTML shows
  // only part of the link graph, so a sitemap page no raw link reaches is not known to be an orphan.
  let scriptBuiltLinks = false;
  if (needLinks) for (const page of htmlPages) {
    const url = safeUrl(pageUrl(page));
    if (!url) continue;
    const issues = [];
    for (const link of anchorTexts(page.html, url)) {
      const raw = (link.url ?? link.href).replace(/[\t\r\n]/g, '');
      if (templateHref(link.href) || templateHref(raw)) { scriptBuiltLinks = true; continue; }
      if (emailProtectionHref(raw)) continue;
      if (/^javascript:/i.test(raw)) {
        // A javascript: href is a button for visitors (menus, tabs, a vCard download, "more"): it works and is not broken.
        // Only a script call that carries a page address (goPage('/news')) hides a page from search crawlers.
        // A file argument (doImgPop('/upload/a.jpg'), a PDF or vCard download) is a popup or download, not a page.
        // A download call (file_download('/board/download/21'), fileDown(...)) hands over a file, whatever the address looks like.
        const call = /^javascript:\s*([\w$.]+)\s*\(/i.exec(raw)?.[1] ?? '';
        const pageArgs = /down|file|attach|print/i.test(call) ? [] : [...raw.matchAll(/['"]([^'"]*)['"]/g)].map(match => match[1])
          .filter(arg => /^(?:\/|https?:)|\.(?:s?html?|do|php|aspx?|jsp)(?:[?#]|$)/i.test(arg))
          .filter(arg => !selfOrHome(arg, url))
          .filter(arg => !/\.(?:jpe?g|png|gif|webp|svg|bmp|pdf|vcf|zip|hwpx?|docx?|xlsx?|pptx?|mp[34]|txt)(?:[?#]|$)/i.test(arg) &&
            !/\/(?:download|downloads|filedown|file_down|attach(?:ment)?s?)(?:[/?#]|$)/i.test(arg));
        if (!pageArgs.length) continue;
        // A page that an ordinary link also reaches is not hidden (a share button passing a post's address): kept
        // here with its targets and dropped below once every page's ordinary links are known.
        const targets = pageArgs.map(arg => safeUrl(arg, url)).filter(Boolean).map(target => {
          const record = index.get(normalizeUrl(target));
          return record ? normalizeUrl(pageUrl(record)) : normalizeUrl(target);
        });
        issues.push({ reason: 'javascript_link', href: link.href, targets });
        continue;
      }
      if (link.url === null) {
        issues.push({ reason: 'malformed_link', href: link.href });
        continue;
      }
      const target = safeUrl(link.url);
      if (!target || target.origin !== url.origin) continue;
      const key = normalizeUrl(target);
      const record = index.get(key);
      const final = record ? normalizeUrl(pageUrl(record)) : key;
      if (final !== normalizeUrl(url)) incoming.add(final);
      if (broken(record)) issues.push({ reason: 'broken_link', href: key, status: record.status });
      // A removed post answers 200 with only an alert ("the post does not exist"): to a visitor the link leads nowhere.
      else if (record && isHtml(record) && removedNotice(record)) issues.push({ reason: 'removed_post_link', href: key, status: record.status });
    }
    pageLinks.set(page, issues);
  }
  // A link to another address of the same document (/blog/ and /blog/index.html, /jang and /jang.html, 20th batch)
  // reaches it: same-document.mjs settles which addresses are one document.
  const documents = needLinks ? documentKeys(pages) : new Map();
  const linkedDocuments = new Set();
  for (const [page, document] of documents) {
    const key = normalizeUrl(pageUrl(page));
    if (incoming.has(key) || incoming.has(otherSpelling(key)) || (page.normalized_url && incoming.has(page.normalized_url))) linkedDocuments.add(document);
  }
  const sitemapUrls = new Set();
  for (const sitemap of sitemaps) for (const value of sitemap.urls ?? sitemap.links ?? []) {
    const url = safeUrl(value, sitemap.url);
    if (url) sitemapUrls.add(normalizeUrl(url));
  }
  // Only a fully observed sitemap can show that a page was left out on purpose.
  const listedUrls = sitemapCoverage?.complete === true && sitemapCoverage.urls?.length ?
    new Set(sitemapCoverage.urls.map(value => safeUrl(value)).filter(Boolean).map(url => normalizeUrl(url))) : null;
  // A page seen in any observed sitemap is listed, even when the sitemap could not be read in full.
  const seenInSitemap = new Set((sitemapCoverage?.urls ?? []).map(value => safeUrl(value)).filter(Boolean).map(url => normalizeUrl(url)));
  // Addresses some read page links to. A removed page (404, 410) that only a sitemap still lists is a stale sitemap
  // entry, fixed where the sitemap is made; no visitor follows a link to it.
  const linked = new Set();
  const sitemapNamed = new Set(sitemapCoverage?.named ?? []);
  for (const page of htmlPages) for (const link of htmlElements(page.html ?? '', 'a')) {
    const target = safeUrl(link.href ?? '', pageUrl(page));
    if (target) linked.add(normalizeUrl(target));
  }
  const startPage = start && pages.find(page => isHtml(page) && safeUrl(pageUrl(page)) && normalizeUrl(safeUrl(pageUrl(page))) === normalizeUrl(start));
  const startNoindex = Boolean(startPage && indexingDirectives(startPage).noindex);
  for (const page of pages) {
    if (accessBlocked(page)) {
      add('http-status-ok', page, 'unknown', 'access_blocked', { status: page.status });
      continue;
    }
    if (emptyBody(page)) {
      add('http-status-ok', page, 'unknown', 'empty_body', { status: page.status ?? 200 });
      continue;
    }
    // A redirect the audit refused to follow (another site, HTTPS to HTTP, often a login page) was not observed.
    if (page.fetch_failed && page.redirect_to) {
      add('http-status-ok', page, 'unknown', 'redirect_not_followed', { redirect_to: page.redirect_to });
      continue;
    }
    if (unreachable(page)) {
      add('http-status-ok', page, 'unknown', 'no_response', { status: null });
      continue;
    }
    const error = String(page.error ?? page.reason ?? '');
    const failed = broken(page);
    const own = page.normalized_url ?? normalizeUrl(pageUrl(page));
    const named = sitemapUrls.has(own) || seenInSitemap.has(own) || sitemapNamed.has(own);
    const staleEntry = failed && [404, 410].includes(page.status) && named && !linked.has(own);
    // An error or notice page served with 200 (soft 404) is one finding for the whole site, not page advice per page:
    // grouped under one template so the report shows it once with every such address.
    const softError = !failed && isHtml(page) && softErrorPage(page);
    if (staleEntry) add('http-status-ok', page, 'fail', 'removed_page_in_sitemap', { status: page.status }, { severity: 'P2' });
    else if (softError) add('http-status-ok', page, 'fail', 'soft_error_page',
      { status: page.status ?? 200, title: titleText(page.html ?? '').slice(0, 120) || null, text: visibleText(page.html ?? '').slice(0, 120) },
      { severity: linked.has(own) || named ? 'P1' : 'P2', template_id: 'soft_error_page' });
    else add('http-status-ok', page, failed ? 'fail' : 'pass',
      failed ? page.status >= 400 ? 'http_error' : 'fetch_failed' : null, failed ? { status: page.status ?? null } : null);
    const hops = page.redirect_chain ?? [];
    const loop = /redirect limit exceeded|redirect_loop/i.test(error) ||
      new Set(hops.map(hop => hop.from_url).concat(hops.at(-1)?.to_url)).size < hops.length + 1;
    if (hops.length || loop) add('redirect-chain-clean', page, loop || hops.length > 1 ? 'fail' : 'pass',
      loop ? 'redirect_loop' : hops.length > 1 ? 'multiple_redirects' : null, { hop_count: hops.length });
    // An error page gets one finding (http-status-ok above); its noindex, canonical and links are the error template's.
    if (!isHtml(page) || failed || softError) continue;
    const url = safeUrl(pageUrl(page));
    if (!url) continue;
    const directives = indexingDirectives(page);
    const key = normalizeUrl(url);
    // A noindex page the owner also left out of an observed sitemap is a deliberate exclusion
    // (inquiry forms, print flyers), not a release blocker. The start page is never exempt.
    const excluded = directives.noindex && listedUrls && !listedUrls.has(key) &&
      !(start && normalizeUrl(start) === key);
    // Only the start page and pages the owner lists in a sitemap are known to matter for search.
    // A deeper page kept out (old docs versions, terms pages) is usually deliberate: worth confirming, not a blocker.
    const listed = (start && normalizeUrl(start) === key) || sitemapUrls.has(key) || page.depth === 0 || page.from_sitemap;
    // Removing noindex is advice only where the page plainly should be found: the start page, a page the owner lists, or
    // any page when the whole site is kept out (its start page too). Elsewhere (archives, tag and search lists, which
    // WordPress keeps out on purpose; familystudio, 22nd batch) only the owner knows: the finding asks, it does not advise.
    const askOwner = !startNoindex && !seenInSitemap.has(key);
    const minor = listed ? undefined : askOwner ? { severity: 'P2', review_note: 'noindex_intent' } : { severity: 'P2' };
    if (excluded) add('index-meta-noindex', page, 'pass', INTENTIONAL_NOINDEX,
      { directive: 'noindex', source: directives.header ? 'header' : 'meta' }, { severity: 'info', applicable: false });
    else {
      // Listed in the sitemap yet marked noindex: the two signals disagree, and only the owner knows which one is right
      // (a style guide left in the sitemap is as likely as a page wrongly hidden), so the advice names both fixes.
      const sitemapConflict = directives.noindex && (sitemapUrls.has(key) || seenInSitemap.has(key)) &&
        !(start && normalizeUrl(start) === key);
      add('index-meta-noindex', page, directives.noindex ? 'fail' : 'pass',
        directives.noindex ? sitemapConflict ? 'noindex_in_sitemap' : 'noindex' : null,
        directives.noindex ? { directive: 'noindex', source: directives.header ? 'header' : 'meta',
          ...(directives.meta && { meta_name: directives.meta.name, meta_content: directives.meta.content }) } : null,
        directives.noindex ? minor : undefined);
    }
    if (directives.nosourceinfo) add('index-meta-noindex', page, 'pass', 'nosourceinfo', null,
      { severity: 'info', applicable: false });

    if (['robots-allow-google', 'robots-allow-naver', 'robots-allow-ai-search'].some(enabled)) {
      const observed = robots && (!robotsOrigin || robotsOrigin === url.origin) && !robots.error && !robots.challenge;
      const matrix = evaluateRobotsMatrix({ robotsText: doc, url, resourceUrls: resources(page.html), engines });
      const robotsStatus = robots?.status;
      for (const [id, bots] of [['robots-allow-google', ['googlebot']], ['robots-allow-naver', ['yeti']],
        ['robots-allow-ai-search', aiAgents]]) {
        if (!bots.some(bot => matrix[bot].applicable)) continue;
        const serverError = observed && robotsStatus >= 500;
        const denied = observed ? bots.filter(bot => !matrix[bot].allowed || matrix[bot].blocked_resources.length) : [];
        // The page itself is crawlable when only some of its scripts or stylesheets are disallowed
        // (store platforms routinely disallow checkout preload scripts): report that as an improvement, not a block.
        const pageDenied = denied.some(bot => !matrix[bot].allowed);
        const unknown = !observed || [401, 403, 429].includes(robotsStatus);
        add(id, page, serverError || denied.length ? 'fail' : unknown ? 'unknown' : 'pass',
          serverError ? 'robots_unreachable' : pageDenied ? 'robots_disallowed' : denied.length ? 'robots_resources_blocked' :
            unknown ? 'robots_unavailable' : null,
          denied.length ? { blocked_agents: denied, blocked_resources: denied.flatMap(bot => matrix[bot].blocked_resources),
            blocked_rules: [...new Set(denied.flatMap(bot => pageDenied ?
              matrix[bot].matched_rules.filter(rule => rule.type === 'disallow').map(rule => rule.path) : matrix[bot].blocked_resource_rules))] } : null,
          !serverError && denied.length && (!pageDenied || minor) ?
            { severity: pageDenied && customerPage(url, page.html) ? 'P1' : 'P2' } : undefined);
      }
      for (const [bot, verdict] of Object.entries(matrix)) {
        if (bot !== '*' && engines.includes('ai') && verdict.severity === 'info' && observed && !verdict.allowed) {
          add('robots-allow-ai-search', page, 'pass', 'training_bot_disallowed', { agent: bot }, { severity: 'info', applicable: false });
        }
      }
    }

    const canonical = canonicalLink(page.html);
    const target = safeUrl(canonical);
    const isPreviewHandoff = targetClass === 'preview' && sitebrewPreview;
    const relativeSelfCanonical = isPreviewHandoff && !intendedOrigin && canonical && !/^https?:\/\//i.test(canonical)
      ? safeUrl(canonical, url) : null;
    if (relativeSelfCanonical && relativeSelfCanonical.origin === url.origin &&
        canonicalPath(relativeSelfCanonical.pathname) === canonicalPath(url.pathname) &&
        relativeSelfCanonical.search === url.search) {
      add('canonical-consistent', page, 'unknown', 'preview_site_url_unset', { canonical }, { applicable: false });
    } else {
      const intendedMatch = Boolean(intendedOrigin && target && target.origin === intendedOrigin &&
        canonicalPath(target.pathname) === canonicalPath(url.pathname) && target.search === url.search);
      const localTarget = intendedMatch ? safeUrl(target.pathname + target.search, url) : null;
      const canonicalPage = (target && index.get(normalizeUrl(target))) ?? (localTarget && index.get(normalizeUrl(localTarget)));
      const canonicalIssue = !canonical ? 'canonical_missing' : !target || !/^https?:\/\//i.test(canonical) ? 'canonical_relative' :
        target.origin !== url.origin && !intendedMatch && !httpsUpgrade(url, target) && !wwwPair(url, target) ? 'canonical_cross_origin' : broken(canonicalPage) ? 'canonical_broken' :
          canonicalPage && canonicalPage !== page && indexingDirectives(canonicalPage).noindex ? 'canonical_noindex' :
            canonicalToHome(page, pageUrl(page), pages) ? 'canonical_to_home' : null;
      // A missing canonical is a recommendation (search engines pick one themselves); a wrong one misdirects them.
      const isStart = page === pages[0];
      const hostIssue = isStart && (!canonicalIssue || canonicalIssue === 'canonical_missing') && hostDuplicate(hostVariant);
      const issue = hostIssue ? 'host_duplicate' : canonicalIssue;
      add('canonical-consistent', page, issue ? 'fail' : 'pass', issue,
        hostIssue ? { ...(canonical && { canonical }), duplicate_url: hostVariant.url } : canonical ? { canonical } : null,
        issue === 'canonical_missing' || issue === 'host_duplicate' ? { severity: 'P2' } : undefined);
    }

    if (needLinks) {
      const key = normalizeUrl(url);
      const isSeed = start && [page.normalized_url, key].includes(normalizeUrl(start));
      // Step 2-1 puts sitemap-discovered pages at depth zero.
      // "No page links here" is only known when every discovered page was fetched; a capped sample cannot show it.
      // A link to the other spelling of the host (www or bare) reaches the same page; host_duplicate reports the pair.
      const orphan = crawlComplete && !scriptBuiltLinks && !isSeed && (sitemapUrls.has(key) || page.depth === 0 || page.from_sitemap) &&
        !incoming.has(key) && !incoming.has(otherSpelling(key)) && !linkedDocuments.has(documents.get(page));
      const issues = (pageLinks.get(page) ?? []).filter(issue => issue.reason !== 'javascript_link' ||
        !issue.targets.length || !issue.targets.every(target => incoming.has(target)))
        .map(({ targets, ...issue }) => issue);
      if (orphan) issues.push({ reason: 'orphan_sitemap_page', href: key });
      // javascript: links still work for visitors; only links that lead nowhere are broken.
      // A page reached only through the sitemap still opens: a missing link is an improvement, not a broken path.
      const scriptOnly = issues.length && issues.every(issue => ['javascript_link', 'malformed_link', 'orphan_sitemap_page'].includes(issue.reason));
      add('internal-links-healthy', page, issues.length ? 'fail' : 'pass', issues[0]?.reason,
        issues.length ? { issues } : null, scriptOnly ? { severity: 'P2' } : undefined);
    }
  }
  // A site on a subpath of a shared address (example.wixsite.com/shop, user.github.io/project) cannot edit the
  // robots.txt at that address's root: telling the owner to add a Sitemap line there gives them work they cannot do.
  const startUrlParsed = safeUrl(start);
  const sharedRobots = startUrlParsed && startUrlParsed.pathname.replace(/\/+$/, '') !== '' &&
    SHARED_SUBPATH_HOSTS.test(startUrlParsed.hostname);
  if (robots?.challenge) {
    add('robots-has-sitemap', pages[0], 'unknown', 'robots_unseen', null);
  } else if (robots?.status === 200 && sharedRobots && !doc.sitemaps.length) {
    add('robots-has-sitemap', pages[0], 'pass', 'robots_shared_host', null, { severity: 'info', applicable: false });
  } else if (robots?.status === 200) {
    const isPreviewHandoff = targetClass === 'preview' && sitebrewPreview;
    const mapPreviewSitemap = value => {
      const trimmed = String(value ?? '').trim();
      const parsed = safeUrl(trimmed);
      if (parsed) {
        if (intendedOrigin && previewOrigin && parsed.origin === intendedOrigin) {
          return safeUrl(parsed.pathname + parsed.search, previewOrigin);
        }
        return parsed;
      }
      if (isPreviewHandoff && previewOrigin && /^\/(?!\/)/.test(trimmed)) return safeUrl(trimmed, previewOrigin);
      return null;
    };
    const directives = (isPreviewHandoff && previewOrigin
      ? doc.sitemaps.map(mapPreviewSitemap)
      : doc.sitemaps.map(value => safeUrl(value))).filter(Boolean).map(url => url.href);
    const observed = sitemaps.filter(sitemap => directives.includes(safeUrl(sitemap.url)?.href));
    // A sitemap index is only as good as the sitemaps it lists: a child that moved to a login page or vanished hides
    // every page it listed. A child robots.txt keeps optbrew out of was not observed, so it is not counted.
    const children = directives.length ? sitemaps.filter(sitemap => sitemap.kind === 'child' && sitemap.error !== 'robots_disallowed') : [];
    // A sitemap behind a bot check, or one that gave no answer, was not seen: unknown, not broken.
    const unseen = sitemap => sitemap.challenge || unreachable(sitemap);
    const broken = [...observed, ...children].filter(sitemap => !unseen(sitemap) && (sitemap.status >= 400 || sitemap.valid === false));
    const failed = !directives.length || broken.length > 0;
    const seen = observed.filter(sitemap => !unseen(sitemap));
    const relativeOnly = isPreviewHandoff && !intendedOrigin && !failed && doc.sitemaps.length > 0 &&
      doc.sitemaps.every(value => !safeUrl(value) && /^\/(?!\/)/.test(String(value ?? '').trim())) &&
      seen.length > 0 && seen.length === observed.length && !children.some(unseen);
    if (relativeOnly) {
      add('robots-has-sitemap', pages[0], 'unknown', 'preview_site_url_unset', { directives: doc.sitemaps }, { applicable: false });
    } else {
      add('robots-has-sitemap', pages[0], failed ? 'fail' : seen.length && seen.length === observed.length &&
        !children.some(unseen) ? 'pass' : 'unknown',
        !directives.length ? 'sitemap_directive_missing' : failed ? 'sitemap_invalid' : observed.length ? null : 'sitemap_unobserved',
        { directives, broken: broken.slice(0, 5).map(({ url, status, error, redirect_to }) =>
          ({ url, status, ...(error && { error }), ...(redirect_to && { redirect_to }) })),
          // No sitemap answered anywhere (not at /sitemap.xml either): a robots.txt line alone would point at nothing.
          ...(!directives.length && !sitemaps.some(sitemap => sitemap.valid) ? { sitemap_found: false } : {}) });
    }
  }
  return checks;
}

// https://www.shop.com/a ↔ https://shop.com/a
function otherSpelling(key) {
  return /^https?:\/\/www\./i.test(key) ? key.replace(/^(https?:\/\/)www\./i, '$1') : key.replace(/^(https?:\/\/)/i, '$1www.');
}
