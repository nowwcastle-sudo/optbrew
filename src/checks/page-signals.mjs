import { anchorTexts, htmlElements, jsonLdBlocks, metaTags, visibleText } from '../html.mjs';
import { schemaNodes } from './facts-sieve.mjs';
import { isHtml, pageUrl, result, safeUrl } from './crawl-index.mjs';
import { validLanguage } from './content-meta.mjs';

// Page signals that search engines and AI answer engines read directly from the markup:
// whether a passage may be quoted, whether dated content says when it changed, and whether the page
// is usable on a phone, served securely and labelled with its language.

const snippetAgents = ['robots', 'googlebot', 'yeti'];

function header(page, name) {
  return Object.entries(page.headers ?? {}).filter(([key]) => key.toLowerCase() === name).flatMap(([, value]) => [value].flat())
    .map(String).join(',');
}

export function snippetDirectives(page) {
  const meta = metaTags(page.html);
  const text = [...snippetAgents.flatMap(name => meta[name] ?? []), header(page, 'x-robots-tag')].join(',').toLowerCase();
  const nosnippet = /(?:^|[\s,;:])nosnippet(?=$|[\s,;])/.test(text);
  const limits = [...text.matchAll(/max-snippet\s*:\s*(-?\d+)/g)].map(match => Number(match[1]));
  const maxSnippet = limits.length ? Math.min(...limits) : null;
  return { nosnippet, maxSnippet };
}

const ARTICLE_TYPES = new Set(['Article', 'BlogPosting', 'NewsArticle', 'TechArticle', 'Report', 'ScholarlyArticle']);
const isoDate = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

// An article node whose address names another page (a newspaper story the page cites, or one entry of a list of posts
// that each carry their own dates) is not this page's article: its dates are that page's business.
const samePage = (a, b) => {
  const key = value => { const url = new URL(value); return url.host.replace(/^www\./, '') + url.pathname.replace(/\/(?:index\.\w+)?$/, '') + url.search; };
  try { return key(a) === key(b); } catch { return true; }
};
const nodeAddress = node => [node.url, node.mainEntityOfPage?.['@id'] ?? node.mainEntityOfPage, node['@id']]
  .flat().find(value => typeof value === 'string' && /^https?:\/\//i.test(value));

export function articleDateIssues(html, now = Date.now(), pageAddress = null) {
  const issues = [];
  let articles = 0;
  for (const block of jsonLdBlocks(html)) {
    let data;
    try { data = JSON.parse(block); } catch { continue; }
    for (const node of schemaNodes(data)) {
      const types = [node['@type']].flat().filter(value => typeof value === 'string').map(value => value.split(/[/#]/).at(-1));
      if (!types.some(type => ARTICLE_TYPES.has(type))) continue;
      const address = nodeAddress(node);
      if (pageAddress && address && !samePage(address.split('#')[0], pageAddress)) continue;
      articles += 1;
      const parse = field => {
        const raw = [node[field]].flat().find(value => typeof value === 'string');
        if (raw === undefined) return { missing: true };
        const value = raw.trim();
        const time = isoDate.test(value) ? Date.parse(value) : NaN;
        return Number.isFinite(time) ? { value, time } : { value, invalid: true };
      };
      const published = parse('datePublished');
      const modified = parse('dateModified');
      if (published.missing) issues.push({ reason: 'date_published_missing', type: types[0] });
      if (modified.missing) issues.push({ reason: 'date_modified_missing', type: types[0] });
      for (const [field, date] of [['datePublished', published], ['dateModified', modified]]) {
        if (date.invalid) issues.push({ reason: 'date_unparseable', field, value: date.value });
        else if (date.time > now + 36 * 3600 * 1000) issues.push({ reason: 'date_in_future', field, value: date.value });
      }
      if (published.time && modified.time && modified.time < published.time) {
        issues.push({ reason: 'date_modified_before_published', published: published.value, modified: modified.value });
      }
    }
  }
  return { articles, issues };
}

const hiddenImage = attrs => Object.hasOwn(attrs, 'hidden') || attrs['aria-hidden']?.toLowerCase() === 'true' ||
  /(?:^|\s)(?:presentation|none)(?:\s|$)/i.test(attrs.role ?? '') ||
  /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(attrs.style ?? '') ||
  (Number(attrs.width) > 0 && Number(attrs.width) <= 2) || (Number(attrs.height) > 0 && Number(attrs.height) <= 2) ||
  // <img id="sendImage" src="">: a slot a script fills later, with no picture of its own yet.
  !['src', 'data-src', 'srcset', 'data-srcset'].some(name => attrs[name]?.trim());

export function imagesWithoutAlt(html) {
  // alt="" marks a decorative image on purpose; only a missing attribute leaves the image unnamed.
  return htmlElements(html, 'img').filter(attrs => !hiddenImage(attrs) && !Object.hasOwn(attrs, 'alt'))
    .map(attrs => attrs.src ?? attrs['data-src'] ?? attrs.srcset ?? '').filter((src, i, all) => all.indexOf(src) === i);
}

// A desktop page that hands phones to a separate m. site carries no viewport of its own. Google reads such a pair only
// when the desktop page names its mobile twin with <link rel="alternate" media="...">.
function mobileTwin(html, url) {
  const declared = htmlElements(html, 'link').find(attrs => /(?:^|\s)alternate(?:\s|$)/i.test(attrs.rel ?? '') &&
    /max-width|handheld/i.test(attrs.media ?? '') && attrs.href);
  if (declared) return { declared: true, href: declared.href };
  const host = safeUrl(url)?.hostname.replace(/^www\./, '');
  if (!host) return null;
  const mobileHost = new RegExp('^(?:https?:)?//(?:m|mobile)\\.' + host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:[/:?#]|$)', 'i');
  const href = htmlElements(html, 'a').map(attrs => attrs.href ?? '').find(value => mobileHost.test(value.trim()));
  return href ? { declared: false, href: href.trim() } : null;
}

export function viewportIssue(html, url) {
  const values = metaTags(html).viewport?.filter(Boolean) ?? [];
  if (!values.length) {
    const twin = url ? mobileTwin(html, url) : null;
    if (twin?.declared) return null;
    if (twin) return { reason: 'mobile_site_not_declared', mobile_url: twin.href };
    return { reason: 'viewport_missing' };
  }
  const content = values.at(-1).toLowerCase();
  if (!/width\s*=\s*device-width/.test(content)) return { reason: 'viewport_not_device_width', content: values.at(-1) };
  const scalable = /user-scalable\s*=\s*(?:no|0)(?![\d.])/.test(content);
  const maxScale = Number(/maximum-scale\s*=\s*([\d.]+)/.exec(content)?.[1]);
  if (scalable || (Number.isFinite(maxScale) && maxScale < 2)) return { reason: 'viewport_zoom_disabled', content: values.at(-1) };
  return null;
}

const mixedSources = [['img', 'src'], ['script', 'src'], ['iframe', 'src'], ['source', 'src'], ['video', 'src'],
  ['audio', 'src'], ['embed', 'src'], ['object', 'data']];

export function insecureIssue(page) {
  const url = safeUrl(page.final_url ?? pageUrl(page));
  if (!url) return null;
  if (url.protocol === 'http:') return { reason: 'page_not_https', url: url.href };
  const insecure = [];
  for (const [tag, attr] of mixedSources) {
    for (const attrs of htmlElements(page.html, tag, { includeInert: tag === 'script' })) {
      if (/^\s*http:\/\//i.test(attrs[attr] ?? '')) insecure.push(attrs[attr].trim());
    }
  }
  for (const attrs of htmlElements(page.html, 'link')) {
    if (/(?:^|\s)stylesheet(?:\s|$)/i.test(attrs.rel ?? '') && /^\s*http:\/\//i.test(attrs.href ?? '')) insecure.push(attrs.href.trim());
  }
  return insecure.length ? { reason: 'mixed_content', resources: [...new Set(insecure)].slice(0, 5), count: insecure.length } : null;
}

export function languageIssue(html) {
  const lang = htmlElements(html, 'html').find(attrs => Object.hasOwn(attrs, 'lang'))?.lang?.trim();
  if (!lang) {
    const language = pageLanguage(visibleText(html));
    return { reason: 'html_lang_missing', ...(language ? { language } : {}) };
  }
  if (!validLanguage(lang)) return { reason: 'html_lang_invalid', lang };
  const text = visibleText(html);
  const letters = text.match(/[\p{L}]/gu)?.length ?? 0;
  const hangul = text.match(/\p{Script=Hangul}/gu)?.length ?? 0;
  const primary = lang.toLowerCase().split('-')[0];
  // Only a page that is plainly Korean but declared otherwise, or the reverse, is a mismatch.
  if (letters >= 200 && hangul / letters >= 0.6 && primary !== 'ko') return { reason: 'html_lang_mismatch', lang, detected: 'ko' };
  if (letters >= 200 && hangul / letters < 0.02 && primary === 'ko') return { reason: 'html_lang_mismatch', lang, detected: 'not_ko',
    ...(pageLanguage(text) ? { language: pageLanguage(text) } : {}) };
  return null;
}

// The language a page's own text is plainly written in, by its letters, for a pasteable <html lang> example:
// Korean, Japanese (kana), Chinese (Han without kana) or English (Latin). null when the text says too little.
function pageLanguage(text) {
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  if (letters < 200) return null;
  const share = script => (text.match(script)?.length ?? 0) / letters;
  if (share(/\p{Script=Hangul}/gu) >= 0.6) return 'ko';
  if (share(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu) >= 0.1) return 'ja';
  if (share(/\p{Script=Han}/gu) >= 0.6) return 'zh';
  if (share(/\p{Script=Latin}/gu) >= 0.9) return 'en';
  return null;
}

export function sitemapLastmodIssue(sitemaps = []) {
  const stats = sitemaps.filter(sitemap => sitemap.valid && sitemap.lastmod).map(sitemap => sitemap.lastmod);
  const urls = stats.reduce((sum, row) => sum + row.urls, 0);
  if (urls < 5) return null;
  const dated = stats.reduce((sum, row) => sum + row.dated, 0);
  const distinct = Math.max(0, ...stats.map(row => row.distinct));
  if (dated / urls < 0.5) return { status: 'fail', reason: 'sitemap_lastmod_missing', urls, dated };
  // Every URL stamped with one time is usually the build time, which tells crawlers nothing.
  if (dated >= 5 && distinct === 1 && stats.every(row => row.distinct <= 1)) {
    return { status: 'fail', reason: 'sitemap_lastmod_identical', urls, dated };
  }
  return { status: 'pass', urls, dated };
}

// Channels Naver reads as a site's own (searchadvisor.naver.com/guide/structured-data-channel, Dec 2026):
// it shows them beside the site in search when the home page lists them in Organization or Person sameAs.
const NAVER_CHANNELS = /^(?:(?:m\.)?blog\.naver\.com|(?:m\.)?smartstore\.naver\.com|kin\.naver\.com|chzzk\.naver\.com|clip\.naver\.com|(?:www\.)?daangn\.com|(?:www\.)?threads\.(?:net|com)|(?:www\.)?instagram\.com|(?:www\.|m\.)?youtube\.com|story\.kakao\.com|pf\.kakao\.com|[a-z0-9-]+\.tistory\.com|(?:www\.)?tiktok\.com|(?:www\.|m\.)?facebook\.com|(?:www\.)?(?:x|twitter)\.com)$/i;
// Share buttons, single posts and videos point at a channel's content, not at the channel itself.
const NOT_A_PROFILE = /share|sharer|intent|\/p\/|\/reels?\/|\/status\/|\/watch|\/shorts\/|\/video\/|\/posts?\/|\/hashtag\/|\/explore\/|\/\d{6,}/i;

function channelUrl(raw) {
  const url = safeUrl(raw);
  if (!url || !NAVER_CHANNELS.test(url.hostname) || NOT_A_PROFILE.test(url.pathname + url.search)) return null;
  if (url.pathname.replace(/\/+$/, '') === '' && !/\.tistory\.com$/i.test(url.hostname)) return null;
  return url.hostname.replace(/^(?:www|m)\./i, '') + url.pathname.replace(/\/+$/, '');
}

// The home page links to the owner's channels but does not list them where Naver looks for them.
export function naverChannelIssue(html, base) {
  const linked = new Map();
  for (const anchor of anchorTexts(html, base)) {
    const key = anchor.url && channelUrl(anchor.url);
    if (key && !linked.has(key)) linked.set(key, anchor.url);
  }
  const marked = new Set();
  for (const block of jsonLdBlocks(html)) {
    let data;
    try { data = JSON.parse(block); } catch { continue; }
    for (const node of schemaNodes(data)) {
      const types = [node['@type']].flat().filter(value => typeof value === 'string').map(value => value.split(/[/#]/).at(-1));
      if (!types.some(type => type === 'Person' || type === 'Organization' || /Business|Store|Organization$/.test(type))) continue;
      for (const value of [node.sameAs].flat()) if (typeof value === 'string' && channelUrl(value)) marked.add(channelUrl(value));
    }
  }
  for (const attrs of htmlElements(html, 'a').concat(htmlElements(html, 'link'))) {
    if (/\bsameAs\b/.test(attrs.itemprop ?? '') && channelUrl(safeUrl(attrs.href, base)?.href)) marked.add(channelUrl(safeUrl(attrs.href, base).href));
  }
  if (marked.size) return { status: 'pass', marked: marked.size };
  if (!linked.size) return null;
  return { status: 'fail', reason: 'naver_channels_unmarked', channels: [...linked.values()].slice(0, 10) };
}

export function pageSignalChecks({ pages, sitemaps, enabled, now }) {
  const checks = [];
  const first = pages.find(isHtml);
  if (first && enabled('sitemap-lastmod')) {
    const issue = sitemapLastmodIssue(sitemaps);
    if (issue) {
      const { status, reason, ...evidence } = issue;
      checks.push(result('sitemap-lastmod', first, status, reason, status === 'fail' ? evidence : null));
    }
  }
  // Naver reads the channel list from the site's root page only: the start page, when it is the home page
  // or where the home page sends visitors (/kr/, /ko).
  const root = first && (first.depth ?? 0) === 0 &&
    (safeUrl(pageUrl(first))?.pathname ?? '/x/y').split('/').filter(Boolean).length <= 1 ? first : null;
  if (root && enabled('naver-channels-marked')) {
    const issue = naverChannelIssue(root.html, pageUrl(root));
    if (issue) {
      const { status, reason, ...evidence } = issue;
      checks.push(result('naver-channels-marked', root, status, reason, status === 'fail' ? evidence : null));
    }
  }
  const add = (id, page, issue, extra) => {
    if (!enabled(id)) return;
    checks.push(result(id, page, issue ? 'fail' : 'pass', issue?.reason, issue ?? null, extra));
  };
  for (const page of pages.filter(isHtml)) {
    if (enabled('ai-snippet-allowed')) {
      const { nosnippet, maxSnippet } = snippetDirectives(page);
      const issue = nosnippet || maxSnippet === 0 ? { reason: 'snippet_blocked', max_snippet: maxSnippet } :
        maxSnippet !== null && maxSnippet > 0 && maxSnippet < 50 ? { reason: 'snippet_too_short', max_snippet: maxSnippet } : null;
      add('ai-snippet-allowed', page, issue, issue?.reason === 'snippet_too_short' ? { severity: 'P2' } : undefined);
    }
    if (enabled('content-dates-present')) {
      const { articles, issues } = articleDateIssues(page.html, now, page.final_url ?? pageUrl(page));
      if (articles) {
        const serious = issues.find(issue => issue.reason !== 'date_modified_missing');
        add('content-dates-present', page, issues.length ? { reason: (serious ?? issues[0]).reason, issues } : null);
      }
    }
    if (enabled('images-alt-present')) {
      const missing = imagesWithoutAlt(page.html);
      add('images-alt-present', page, missing.length ? { reason: 'img_alt_missing', count: missing.length, images: missing.slice(0, 5) } : null);
    }
    if (enabled('mobile-viewport')) {
      const issue = viewportIssue(page.html, page.final_url ?? pageUrl(page));
      const lesser = issue?.reason === 'viewport_zoom_disabled' || issue?.reason === 'mobile_site_not_declared';
      add('mobile-viewport', page, issue, lesser ? { severity: 'P2' } : undefined);
    }
    if (enabled('https-secure')) add('https-secure', page, insecureIssue(page));
    if (enabled('html-lang-declared')) add('html-lang-declared', page, languageIssue(page.html));
  }
  return checks;
}
