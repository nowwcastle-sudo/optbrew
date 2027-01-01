import { normalizeUrl } from '../crawl.mjs';
import { canonicalLink, htmlElements, linkHrefs, scriptElements, titleText, visibleText } from '../html.mjs';
import { safeUrl } from './crawl-index.mjs';
const bareHost = host => String(host).toLowerCase().replace(/^www\./, '');
const sameSite = (a, b) => bareHost(a.hostname) === bareHost(b.hostname);

const homePath = url => /^\/?(?:index\.\w+)?$/i.test(url.pathname);

function homeCanonical(page, address, pages) {
  const url = safeUrl(address);
  const target = url && safeUrl(canonicalLink(page.html ?? '') ?? '', url);
  if (!target || !sameSite(url, target) || !homePath(target) || target.search || homePath(url)) return { kind: false };
  const home = pages.find(other => other !== page && other.html && [other.normalized_url, other.final_url, other.url]
    .some(value => { const at = safeUrl(value); return at && normalizeUrl(at) === normalizeUrl(target); }));
  return { kind: true, home, same: Boolean(home) && ((titleText(home.html) ?? '').trim() === (titleText(page.html ?? '') ?? '').trim() ||
    sameBody(home.html, page.html ?? '')) };
}

const SAME_BODY_CHARS = 200;
function sameBody(a, b) {
  const words = html => visibleText(html).split(/\s+/u).filter(Boolean);
  const left = words(a);
  const right = words(b);
  if (left.join(' ').length < SAME_BODY_CHARS || right.join(' ').length < SAME_BODY_CHARS) return false;
  const counts = new Map();
  for (const word of left) counts.set(word, (counts.get(word) ?? 0) + 1);
  let shared = 0;
  for (const word of right) if (counts.get(word) > 0) { shared++; counts.set(word, counts.get(word) - 1); }
  return shared / Math.max(left.length, right.length) >= 0.95;
}

export function canonicalToHome(page, address, pages = []) {
  const { kind, home, same } = homeCanonical(page, address, pages);
  return kind && Boolean(home) && !same;
}

export function canonicalElsewhere(page, address, pages = []) {
  const url = safeUrl(address);
  const target = url && safeUrl(canonicalLink(page.html ?? '') ?? '', url);
  if (!target || !sameSite(url, target)) return null;
  const { kind, same } = homeCanonical(page, address, pages);
  if (kind && !same) return null;
  return normalizeUrl(target) === normalizeUrl(url) ? null : normalizeUrl(target);
}

export const httpsUpgrade = (page, target) => page.protocol === 'http:' && target.protocol === 'https:' && sameSite(page, target);

export const wwwPair = (page, target) => page.hostname !== target.hostname && page.protocol === target.protocol && sameSite(page, target);

export function selfOrHome(arg, base) {
  const target = safeUrl(arg, base);
  if (!target || !sameSite(target, base)) return false;
  return (/^\/?(?:index\.\w+)?$/i.test(target.pathname) && !target.search) || normalizeUrl(target) === normalizeUrl(base);
}

const WAIT_TITLE = /^(?:just a moment|one moment,? please|checking your browser|please wait|잠시만 기다려)/i;
const BOT_CHECK = /challenge-platform|cf[-_]chl|sgcaptcha|captcha|location\.reload\(/i;
const COOKIE_CHECK = /slowAES\.decrypt|[?&]ckattempt=|\/___verify\b/;
const WAIT_TEXT = /자동\s*등록\s*방지|보안\s*절차|prove that you are human|checking your browser|잠시만 기다려/i;
const CHECK_SCREEN_TEXT = 200;
export const challengeBody = text => {
  const head = String(text ?? '').slice(0, 65536);
  if (WAIT_TITLE.test(titleText(head)) && BOT_CHECK.test(head)) return true;
  if (!COOKIE_CHECK.test(head)) return false;
  const shown = visibleText(String(text)).replace(/\s+/g, ' ').trim();
  return shown.length < CHECK_SCREEN_TEXT && (!shown || WAIT_TEXT.test(shown));
};

export const loginPage = page => htmlElements(page.html ?? '', 'input')
  .some(input => String(input.type ?? '').toLowerCase() === 'password');

const ADMIN = /(?:^|[\/_.-])(?:admin|administrator|wp-admin|wp-login|manager|adm)(?:[\/_.-]|$)|관리자|administrator|rootlogin/i;
const SHELL_TEXT = 200;
export const scriptShell = page => scriptElements(page.html).length > 0 &&
  visibleText(page.html ?? '').replace(/\{\{[^}]*\}\}/g, ' ').replace(/\s+/g, ' ').trim().length < SHELL_TEXT;
export function adminLogin(page) {
  const address = safeUrl(page.final_url ?? page.url ?? page.normalized_url);
  if (!loginPage(page)) return Boolean(address && ADMIN.test(address.pathname) && scriptShell(page));
  const forms = htmlElements(page.html ?? '', 'form').map(form => [form.action, form.name, form.id].join(' '));
  return [address?.pathname ?? '', titleText(page.html ?? '') ?? '', ...forms].some(text => ADMIN.test(text));
}

const languageNames = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' });
export const localeSegment = segment => {
  if (!/^[a-z]{2,3}(?:[-_][a-z0-9]{2,4})?$/i.test(segment)) return false;
  try { return Boolean(languageNames.of(Intl.getCanonicalLocales(segment.replace('_', '-'))[0])); } catch { return false; }
};
const withoutLocale = url => {
  const parts = url.pathname.split('/');
  const at = parts.findIndex(part => localeSegment(part));
  return { rest: at < 0 ? url.pathname : [...parts.slice(0, at), ...parts.slice(at + 1)].join('/'), locale: at < 0 ? '' : parts[at].toLowerCase() };
};
export function languageVersions(a, b) {
  const one = safeUrl(a);
  const two = safeUrl(b);
  if (!one || !two || !sameSite(one, two) || one.search !== two.search) return false;
  const x = withoutLocale(one);
  const y = withoutLocale(two);
  return x.locale !== y.locale && x.rest.replace(/\/+$/, '') === y.rest.replace(/\/+$/, '');
}

export const unreachable = page => Boolean(page) && page.status == null && !page.redirect_to &&
  Boolean(page.fetch_failed || page.error) && !/redirect/i.test(String(page.error ?? page.reason ?? ''));

const ALERT_EXIT = /\balert\s*\((?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^)"'])*\)\s*;?\s*(?:(?:window|document|top|self|parent)\.){0,2}(?:location\.(?:replace|assign)\s*\(|location(?:\.href)?\s*=|history\.(?:back|go)\s*\()/;
const ALERT_TEXT = 40;
export function alertExitPage(page) {
  const html = page?.html ?? '';
  const scripts = scriptElements(html).map(script => script.body);
  if (!scripts.length) return false;
  if (!ALERT_EXIT.test(scripts.map(code => code.trim()).join('\n'))) return false;
  return visibleText(html).length < ALERT_TEXT;
}
const SOFT_ERROR_WORDS = /오류|에러|error|not\s*found|찾을\s*수\s*없|존재하지\s*않|없습니다|권한이\s*없|잘못된\s*(?:접근|요청|경로|주소)|접근할\s*수\s*없|unavailable|forbidden/i;
const SOFT_ERROR_TEXT = 80;
const SOFT_ERROR_LINKS = 2;
export function softErrorPage(page) {
  const status = Number(page?.status ?? 200);
  const html = page?.html;
  if (typeof html !== 'string' || !html.trim() || status < 200 || status >= 300 || page.fetch_failed || page.redirect_to) return false;
  if (alertExitPage(page)) return false;
  if (linkHrefs(html).filter(href => href && !href.startsWith('#') && !/^(?:javascript|mailto|tel):/i.test(href)).length > SOFT_ERROR_LINKS) return false;
  const title = (titleText(html) ?? '').replace(/\s+/gu, ' ').trim();
  let text = visibleText(html);
  if (title && text.startsWith(title)) text = text.slice(title.length).trim();
  if (title) text = text.split(title).join(' ').replace(/\s+/gu, ' ').trim();
  if (text.length >= SOFT_ERROR_TEXT) return false;
  return SOFT_ERROR_WORDS.test(title.split(/\s[>|\-–—:]\s/u)[0]) || SOFT_ERROR_WORDS.test(text);
}

const GONE = /존재하지\s*않|삭제(?:되었|된)|없는\s*(?:글|게시물|게시글|페이지)|not\s+exist|been\s+(?:deleted|removed)|no\s+longer\s+(?:exists|available)/i;
export const removedNotice = page => alertExitPage(page) &&
  scriptElements(page.html).some(({ body }) => [...body.matchAll(/\balert\s*\(([^\n]*)/gi)].some(match => GONE.test(match[1])));


export function archiveListing(page) {
  const body = htmlElements(page?.html, 'body')[0]?.class ?? '';
  if (/(?:^|\s)archive(?:\s|$)/.test(body)) return true;
  if (boardListing(page)) return true;
  try { return /\/(?:category|tag|author)\/[^/]+\/?(?:page\/\d+\/?)?$/i.test(new URL(page.url ?? page.final_url).pathname); } catch { return false; }
}

const BOARD_ROWS = 5;
const POST_PARAM = /^(?:num|no|idx|seq|uid|wr_id|document_srl|article_?id|post_?id|bbs_?id|board_?id|id)$/i;
export function boardListing(page) {
  let here;
  try { here = new URL(page.url ?? page.final_url); } catch { return false; }
  if (POST_PARAM_IN(here)) return false;
  const posts = new Set();
  for (const href of linkHrefs(page?.html)) {
    if (href.startsWith('#')) continue;
    let link;
    try { link = new URL(href, here); } catch { continue; }
    if (link.origin !== here.origin) continue;
    const samePath = link.pathname === here.pathname && POST_PARAM_IN(link) &&
      [...here.searchParams].every(([key, value]) => !/^b_?id|^bo_table$|^board$|^code$|^bbs$/i.test(key) || link.searchParams.get(key) === value);
    const below = link.pathname.startsWith(here.pathname.replace(/\/?$/u, '/')) && /^\/\d+(?:\/|$)/u.test(link.pathname.slice(here.pathname.replace(/\/?$/u, '').length));
    if (samePath || below) posts.add(link.pathname + '?' + [...link.searchParams].filter(([key]) => POST_PARAM.test(key)).map(pair => pair.join('=')).join('&'));
  }
  return posts.size >= BOARD_ROWS;
}
function POST_PARAM_IN(url) {
  return [...url.searchParams].some(([key, value]) => POST_PARAM.test(key) && /^\d+$/u.test(value));
}
