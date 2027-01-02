import { messages as en } from '../i18n/en.mjs';
import { messages as ko } from '../i18n/ko.mjs';

const dict = lang => (lang === 'ko' ? ko : en).fixExamples;


const HOST = new Set(['https-secure', 'redirect-chain-clean', 'http-status-ok']);
const LOCAL = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|static-preview\.invalid)$/;

const VIEW_PARAMS = /^(?:utm_\w+|fbclid|gclid|msclkid|sst|sod|sop|sfl|stx|sca|spt|sort\w*|\w*_sort|order_?by)$/i;
const ADDRESS_TAGS = { 'canonical-consistent': true, 'naver-og-complete': 'og:url' };

export const noindexTagOf = row => row?.evidence?.source === 'header' ? { header: true } :
  row?.evidence?.meta_name ? { name: row.evidence.meta_name, content: row.evidence.meta_content ?? 'noindex' } : null;

function noindexExample(tag, lang) {
  const isKo = lang === 'ko';
  if (tag.header) return isKo ? '서버가 보내는 X-Robots-Tag: noindex 머리글을 지웁니다(호스팅·서버 설정)' : 'remove the X-Robots-Tag: noindex header the server sends (hosting or server settings)';
  const line = '<meta name="' + tag.name + '" content="' + String(tag.content).replace(/"/g, '&quot;') + '">';
  return isKo ? line + ' 줄을 지웁니다' : 'delete the ' + line + ' line';
}

export function fixExample(checkId, lang = 'en', { page, missing, noSitemap, language, sharedShell, robotsRules, robotsResourcesOnly, noindexTag, canonicalElsewhere } = {}) {
  const t = dict(lang);
  if (checkId === 'canonical-consistent' && canonicalElsewhere && !sharedShell) return fillAddress(lang === 'ko'
    ? '그 주소가 대표면: 이 주소 → 그 주소 301 이동 · 이 주소가 대표면: <link rel="canonical" href="{page}">'
    : 'if that address is the main one: 301 this address to it · if this one is: <link rel="canonical" href="{page}">', page, lang);
  if (checkId === 'index-meta-noindex' && noindexTag && (noindexTag.header || noindexTag.name)) return noindexExample(noindexTag, lang);
  if (checkId === 'html-lang-declared' && language) {
    const code = language === 'zh' ? 'zh-CN' : language;
    return t.langExamplePrefix + code + t.langExampleSuffix;
  }
  if (/^robots-allow-/.test(checkId) && robotsRules?.length) {
    const rules = robotsRules.map(rule => 'Disallow: ' + rule).join(', ');
    const text = robotsResourcesOnly
      ? t.robotsResourcesPrefix + rules + t.robotsResourcesSuffix
      : t.robotsPagePrefix + rules + t.robotsPageSuffix;
    return checkId === 'robots-allow-ai-search' ? text + t.robotsAiSuffix : text;
  }
  const shell = sharedShell && ADDRESS_TAGS[checkId] ? t.sharedShell : null;
  if (shell && checkId === 'canonical-consistent') return fillAddress(shell, page, lang);
  if (shell) {
    const own = t.ogTags;
    const keys = (missing?.length ? missing : ['og:title', 'og:description', 'og:url', 'og:image']).filter(key => own[key]);
    const rest = keys.filter(key => key !== 'og:url').map(key => own[key]).join(' ');
    return fillAddress((rest ? rest + ' · ' : '') + (keys.includes('og:url') ? 'og:url — ' + shell : ''), page, lang).replace(/ · $/, '');
  }
  const tags = checkId === 'naver-og-complete' && missing?.length ? t.ogTags : null;
  const text = tags && missing.every(key => tags[key]) ? missing.map(key => tags[key]).join(' ')
    : checkId === 'robots-has-sitemap' && noSitemap ? t.noSitemap
    : (t.examples[checkId] ?? ko.fixExamples.examples[checkId]) ?? null;
  if (!text) return null;
  return fillAddress(text, page, lang);
}

function fillAddress(text, page, lang) {
  let url = null;
  try { url = page ? new URL(page) : null; } catch {}
  const local = !url || !/^https?:$/.test(url.protocol) || LOCAL.test(url.hostname);
  const origin = local ? (lang === 'ko' ? 'https://내사이트주소' : 'https://your-site') : url.protocol + '//' + url.host;
  if (url) for (const key of [...url.searchParams.keys()]) if (VIEW_PARAMS.test(key)) url.searchParams.delete(key);
  const pageUrl = local ? origin + (lang === 'ko' ? '/이 페이지 주소' : '/this-page') : origin + url.pathname + url.search;
  return text.replaceAll('{origin}', origin).replaceAll('{page}', pageUrl).replaceAll('{path}', url?.pathname ?? '/');
}

export function fixFile(checkId) {
  return /^robots-/.test(checkId) ? 'robots.txt' : null;
}

export const isHostSetting = (checkId, fix) => HOST.has(checkId) && !fix?.fix_place;

export const linkNote = lang => dict(lang).linkNote;

export const placeNote = (checkId, fix, lang) => isHostSetting(checkId, fix) ? hostNote(lang) :
  fix?.fix_place === 'link' ? linkNote(lang) : null;

export const hostNote = lang => dict(lang).hostNote;
