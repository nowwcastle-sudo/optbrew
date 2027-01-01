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
  const scriptSources = htmlElements(html, 'script', { includeInert: true })
    .filter(item => item.src).map(item => ({ url: item.src, type: 'script' }));
  const links = htmlElements(html, 'link').filter(item => /(?:^|\s)(?:stylesheet|preload|modulepreload)(?:\s|$)/i.test(item.rel ?? ''))
    .filter(item => item.href).map(item => ({ url: item.href, type: /\bstylesheet\b/i.test(item.rel) || item.as === 'style' ?
      'stylesheet' : /\bmodulepreload\b/i.test(item.rel) || item.as === 'script' ? 'script' : null }));
  return [...scriptSources, ...links];
}

export const INTENTIONAL_NOINDEX = 'noindex_not_in_sitemap';
export const INDEX_ONLY_CHECKS = Object.freeze(['canonical-consistent', 'robots-allow-google', 'robots-allow-naver',
  'robots-allow-ai-search', 'title-present-unique', 'meta-description-valid', 'naver-og-complete', 'heading-h1-structure',
  'hreflang-valid', 'ai-snippet-allowed', 'content-dates-present', 'images-alt-present', 'html-lang-declared']);

const CUSTOMER_PAGE = /contact|location|direction|map|booking|reserv|inquir|문의|오시는|찾아오|위치|약도|예약|연락|상담/i;
function customerPage(url, html) {
  const title = titleText(html).slice(0, 200);
  let path = url.pathname;
  try { path = decodeURIComponent(path); } catch {}
  return CUSTOMER_PAGE.test(path) || CUSTOMER_PAGE.test(title);
}

const CHALLENGE_TITLE = /access denied|access to this page has been denied|접근 제한|접근이 (?:차단|거부)|just a moment|attention required|request (?:blocked|rejected)|are you a (?:robot|human)|captcha|bot (?:detection|protection)/i;
const CHALLENGE_MARKS = /px-captcha|_pxVid|cf[-_]chl|challenge-platform|datadome|incapsula|perimeterx/i;
const challenged = html => CHALLENGE_TITLE.test(titleText(html)) || CHALLENGE_MARKS.test(html);
const REGION_BLOCK = /access block(?:ing|ed) country|not (?:possible|able|allowed) to access[\s\S]{0,120}from your (?:country|region)|(?:unavailable|not available|blocked) (?:in|from) your (?:country|region)|해외(?:에서)?\s*(?:의\s*)?접속[^.。]{0,12}(?:차단|제한|불가)|(?:국가|지역)[^.。]{0,10}접속[^.。]{0,10}(?:차단|제한|불가)/i;
export function regionBlocked(page) {
  if (!page || typeof page.html !== 'string' || page.status >= 400) return false;
  const html = page.html.slice(0, 20000);
  const title = titleText(html);
  const text = visibleText(html);
  const links = htmlElements(html, 'a').filter(anchor => anchor.href !== undefined).length;
  return text.length < 600 && links < 5 && (REGION_BLOCK.test(title) || REGION_BLOCK.test(text) || /\/block_state\.html(?:$|[?#])/i.test(pageUrl(page) ?? ''));
}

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
const broken = page => page && !accessBlocked(page) && !(page.fetch_failed && page.redirect_to) && !unreachable(page) &&
  (page.status >= 400 || page.fetch_failed || page.error || page.status == null);
const aiAgents = ['oai-searchbot', 'perplexitybot', 'claude-searchbot'];
const SHARED_SUBPATH_HOSTS = /(?:^|\.)(?:wixsite\.com|github\.io|weebly\.com|webflow\.io|godaddysites\.com)$/i;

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
        const call = /^javascript:\s*([\w$.]+)\s*\(/i.exec(raw)?.[1] ?? '';
        const pageArgs = /down|file|attach|print/i.test(call) ? [] : [...raw.matchAll(/['"]([^'"]*)['"]/g)].map(match => match[1])
          .filter(arg => /^(?:\/|https?:)|\.(?:s?html?|do|php|aspx?|jsp)(?:[?#]|$)/i.test(arg))
          .filter(arg => !selfOrHome(arg, url))
          .filter(arg => !/\.(?:jpe?g|png|gif|webp|svg|bmp|pdf|vcf|zip|hwpx?|docx?|xlsx?|pptx?|mp[34]|txt)(?:[?#]|$)/i.test(arg) &&
            !/\/(?:download|downloads|filedown|file_down|attach(?:ment)?s?)(?:[/?#]|$)/i.test(arg));
        if (!pageArgs.length) continue;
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
      else if (record && isHtml(record) && removedNotice(record)) issues.push({ reason: 'removed_post_link', href: key, status: record.status });
    }
    pageLinks.set(page, issues);
  }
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
  const listedUrls = sitemapCoverage?.complete === true && sitemapCoverage.urls?.length ?
    new Set(sitemapCoverage.urls.map(value => safeUrl(value)).filter(Boolean).map(url => normalizeUrl(url))) : null;
  const seenInSitemap = new Set((sitemapCoverage?.urls ?? []).map(value => safeUrl(value)).filter(Boolean).map(url => normalizeUrl(url)));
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
    if (!isHtml(page) || failed || softError) continue;
    const url = safeUrl(pageUrl(page));
    if (!url) continue;
    const directives = indexingDirectives(page);
    const key = normalizeUrl(url);
    const excluded = directives.noindex && listedUrls && !listedUrls.has(key) &&
      !(start && normalizeUrl(start) === key);
    const listed = (start && normalizeUrl(start) === key) || sitemapUrls.has(key) || page.depth === 0 || page.from_sitemap;
    const askOwner = !startNoindex && !seenInSitemap.has(key);
    const minor = listed ? undefined : askOwner ? { severity: 'P2', review_note: 'noindex_intent' } : { severity: 'P2' };
    if (excluded) add('index-meta-noindex', page, 'pass', INTENTIONAL_NOINDEX,
      { directive: 'noindex', source: directives.header ? 'header' : 'meta' }, { severity: 'info', applicable: false });
    else {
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
      const orphan = crawlComplete && !scriptBuiltLinks && !isSeed && (sitemapUrls.has(key) || page.depth === 0 || page.from_sitemap) &&
        !incoming.has(key) && !incoming.has(otherSpelling(key)) && !linkedDocuments.has(documents.get(page));
      const issues = (pageLinks.get(page) ?? []).filter(issue => issue.reason !== 'javascript_link' ||
        !issue.targets.length || !issue.targets.every(target => incoming.has(target)))
        .map(({ targets, ...issue }) => issue);
      if (orphan) issues.push({ reason: 'orphan_sitemap_page', href: key });
      const scriptOnly = issues.length && issues.every(issue => ['javascript_link', 'malformed_link', 'orphan_sitemap_page'].includes(issue.reason));
      add('internal-links-healthy', page, issues.length ? 'fail' : 'pass', issues[0]?.reason,
        issues.length ? { issues } : null, scriptOnly ? { severity: 'P2' } : undefined);
    }
  }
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
    const children = directives.length ? sitemaps.filter(sitemap => sitemap.kind === 'child' && sitemap.error !== 'robots_disallowed') : [];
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
          ...(!directives.length && !sitemaps.some(sitemap => sitemap.valid) ? { sitemap_found: false } : {}) });
    }
  }
  return checks;
}

function otherSpelling(key) {
  return /^https?:\/\/www\./i.test(key) ? key.replace(/^(https?:\/\/)www\./i, '$1') : key.replace(/^(https?:\/\/)/i, '$1www.');
}
