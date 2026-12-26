// What a finding needs to know about the page it is about before it is reported: the address the page answers for,
// whether search engines are asked to skip it, whether a visitor must log in, and whether it was reached at all.
// Pure helpers: no check logic, so every check reads the same answer.
import { normalizeUrl } from '../crawl.mjs';
import { canonicalLink, htmlElements, linkHrefs, scriptElements, titleText, visibleText } from '../html.mjs';

const toUrl = (value, base) => {
  if (!value) return null;
  try {
    const url = new URL(value, base);
    return ['http:', 'https:'].includes(url.protocol) ? url : null;
  } catch { return null; }
};
export const bareHost = host => String(host).toLowerCase().replace(/^www\./, '');
export const sameSite = (a, b) => bareHost(a.hostname) === bareHost(b.hostname);

const homePath = url => /^\/?(?:index\.\w+)?$/i.test(url.pathname);

// A page with a path of its own whose canonical names the site's home: the home's title when it was read, or
// undefined when the canonical is not of that kind (or the home was not read).
function homeCanonical(page, address, pages) {
  const url = toUrl(address);
  const target = url && toUrl(canonicalLink(page.html ?? '') ?? '', url);
  if (!target || !sameSite(url, target) || !homePath(target) || target.search || homePath(url)) return { kind: false };
  const home = pages.find(other => other !== page && other.html && [other.normalized_url, other.final_url, other.url]
    .some(value => { const at = toUrl(value); return at && normalizeUrl(at) === normalizeUrl(target); }));
  return { kind: true, home, same: Boolean(home) && ((titleText(home.html) ?? '').trim() === (titleText(page.html ?? '') ?? '').trim() ||
    sameBody(home.html, page.html ?? '')) };
}

// A theme that shows the home's body at every address (daeryudo, 21st batch: /menu/, /home/, a sample post and an
// author page all showed the home menu) makes those addresses copies of the home: the canonical to the home is right,
// whatever the title says. An empty script shell is not a body, so it proves nothing.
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

// A theme or plugin setting that sends every page's canonical to the home asks search engines to drop those pages:
// a page with a path and a title of its own is not a copy of the home. Known only when the home page was read.
export function canonicalToHome(page, address, pages = []) {
  const { kind, home, same } = homeCanonical(page, address, pages);
  return kind && Boolean(home) && !same;
}

// The canonical the page names, when it is on the same site and is another address: the page is a copy (a sort or
// filter variant, a tracking path, /a beside /a.html, the http copy of an https page) of that address. A canonical
// sent to the home from a page of its own counts only when the home was read and carries the same title.
export function canonicalElsewhere(page, address, pages = []) {
  const url = toUrl(address);
  const target = url && toUrl(canonicalLink(page.html ?? '') ?? '', url);
  if (!target || !sameSite(url, target)) return null;
  const { kind, same } = homeCanonical(page, address, pages);
  if (kind && !same) return null;
  return normalizeUrl(target) === normalizeUrl(url) ? null : normalizeUrl(target);
}

// An http page whose canonical names the https copy on the same host is the usual move to https, not another site.
export const httpsUpgrade = (page, target) => page.protocol === 'http:' && target.protocol === 'https:' && sameSite(page, target);

// A canonical naming the www (or bare) spelling of the same host gathers the two spellings onto one address.
export const wwwPair = (page, target) => page.hostname !== target.hostname && page.protocol === target.protocol && sameSite(page, target);

// A bookmark or share button names the site's home or the page it sits on (addFavorites('Shop','https://shop.com')).
export function selfOrHome(arg, base) {
  const target = toUrl(arg, base);
  if (!target || !sameSite(target, base)) return false;
  return (/^\/?(?:index\.\w+)?$/i.test(target.pathname) && !target.search) || normalizeUrl(target) === normalizeUrl(base);
}

// A "wait while we check your browser" screen served with 200 (SiteGround, Cloudflare): it stands in for the page,
// so nothing on it is the owner's page. The title names the wait and the body runs a bot check or reloads itself.
// Cloudflare also adds its check script to ordinary pages, so the script alone is not enough.
const WAIT_TITLE = /^(?:just a moment|one moment,? please|checking your browser|please wait|잠시만 기다려)/i;
const BOT_CHECK = /challenge-platform|cf[-_]chl|sgcaptcha|captcha|location\.reload\(/i;
// A cookie check (hosting "testcookie" screens, kgfc and jinjihan 25th batch) sends an empty or one-line page whose
// script computes a cookie (slowAES) and reloads with ?ckattempt=: the page itself never reaches the reader.
const COOKIE_CHECK = /slowAES\.decrypt|[?&]ckattempt=|\/___verify\b/;
const WAIT_TEXT = /자동\s*등록\s*방지|보안\s*절차|prove that you are human|checking your browser|잠시만 기다려/i;
const CHECK_SCREEN_TEXT = 200;
export const challengeBody = text => {
  const head = String(text ?? '').slice(0, 65536);
  if (WAIT_TITLE.test(titleText(head)) && BOT_CHECK.test(head)) return true;
  if (!COOKIE_CHECK.test(head)) return false;
  // The marker is looked for near the top, but the text is read from the whole page: a long inline style must not
  // hide a real page's body.
  const shown = visibleText(String(text)).replace(/\s+/g, ' ').trim();
  return shown.length < CHECK_SCREEN_TEXT && (!shown || WAIT_TEXT.test(shown));
};

// A login or admin page: a password field. Keeping it out of search is right, not a lost page.
export const loginPage = page => htmlElements(page.html ?? '', 'input')
  .some(input => String(input.type ?? '').toLowerCase() === 'password');

// The site's back office: a login page for the people who run the site (a board's or CMS's administrator login,
// wp-login), not a member login for customers. Its address, title or form names it as the administrator's.
const ADMIN = /(?:^|[\/_.-])(?:admin|administrator|wp-admin|wp-login|manager|adm)(?:[\/_.-]|$)|관리자|administrator|rootlogin/i;
// A page whose script draws it: the HTML the server sends holds only a loading line or template slots ({{boardName}}).
const SHELL_TEXT = 200;
export const scriptShell = page => scriptElements(page.html).length > 0 &&
  visibleText(page.html ?? '').replace(/\{\{[^}]*\}\}/g, ' ').replace(/\s+/g, ' ').trim().length < SHELL_TEXT;
// A back office whose login screen its script draws (a single-page app's /admin) has no password field to read.
// Its address names it, and it has no page of its own to judge.
export function adminLogin(page) {
  const address = toUrl(page.final_url ?? page.url ?? page.normalized_url);
  if (!loginPage(page)) return Boolean(address && ADMIN.test(address.pathname) && scriptShell(page));
  const forms = htmlElements(page.html ?? '', 'form').map(form => [form.action, form.name, form.id].join(' '));
  return [address?.pathname ?? '', titleText(page.html ?? '') ?? '', ...forms].some(text => ADMIN.test(text));
}

// Two addresses of one page in two languages: the same path but for a language segment (/zh-cn/menu, /zh-tw/menu,
// /en/menu beside /menu). Language versions may share a title (Chinese shop names are written the same in both scripts).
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
  const one = toUrl(a);
  const two = toUrl(b);
  if (!one || !two || !sameSite(one, two) || one.search !== two.search) return false;
  const x = withoutLocale(one);
  const y = withoutLocale(two);
  return x.locale !== y.locale && x.rest.replace(/\/+$/, '') === y.rest.replace(/\/+$/, '');
}

// No answer at all (timeout, reset, DNS): the page's state is unknown, not broken. A status, even 404, is an answer.
// A redirect loop is an answer too: the server kept sending the visitor on.
export const unreachable = page => Boolean(page) && page.status == null && !page.redirect_to &&
  Boolean(page.fetch_failed || page.error) && !/redirect/i.test(String(page.error ?? page.reason ?? ''));

// A page that only shows a script alert and moves on: board software answers a removed post's address with 200 and
// alert("글이 존재하지 않습니다"), then location.replace to the list. Its HTML is an error message, not a page of its own,
// so page advice (a heading, a title) does not apply to it. Text inside <noscript> is the same message for browsers
// without scripts.
// Inside the alert's brackets a quote starts a string and nothing else, so a long script with an unclosed quote
// cannot make the pattern try every way of splitting it (atelierflower and idadol hung on the old [^)]).
const ALERT_EXIT = /\balert\s*\((?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^)"'])*\)\s*;?\s*(?:(?:window|document|top|self|parent)\.){0,2}(?:location\.(?:replace|assign)\s*\(|location(?:\.href)?\s*=|history\.(?:back|go)\s*\()/;
const ALERT_TEXT = 40;
export function alertExitPage(page) {
  const html = page?.html ?? '';
  const scripts = scriptElements(html).map(script => script.body);
  if (!scripts.length) return false;
  // The alert and the move can sit in two script blocks (kboard: <script>alert("권한이 없습니다.");</script>
  // <script>top.window.location.href=…</script>, 17th batch), so they are read as one script.
  if (!ALERT_EXIT.test(scripts.map(code => code.trim()).join('\n'))) return false;
  return visibleText(html).length < ALERT_TEXT;
}
// A page that answers 200 but holds only an error or notice line: gnuboard's 「오류안내 페이지」 with an empty body, an
// RSS address that prints 「RSS 보기가 가능한 게시판이 없습니다.」 as plain text (oilboync, 24th batch). It is an error
// page served as a page, so it gets one finding (the address answers 200 with an error) and no page advice (a title, a
// heading, a description). Told apart from a short real page by three things together: almost no text of its own (the
// title aside), no links on to the site (a real page has its menu), and an error or "nothing here" phrase in its title
// or text. A page a script draws (an empty shell) has no such phrase and is left to the drawing.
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
  // A heading that only repeats the title (gnuboard prints it in a hidden H1) is the title, not page text.
  if (title) text = text.split(title).join(' ').replace(/\s+/gu, ' ').trim();
  if (text.length >= SOFT_ERROR_TEXT) return false;
  return SOFT_ERROR_WORDS.test(title.split(/\s[>|\-–—:]\s/u)[0]) || SOFT_ERROR_WORDS.test(text);
}

// The alert says the post or page is gone (removed or moved), not that a visitor must log in: a link to it leads nowhere.
const GONE = /존재하지\s*않|삭제(?:되었|된)|없는\s*(?:글|게시물|게시글|페이지)|not\s+exist|been\s+(?:deleted|removed)|no\s+longer\s+(?:exists|available)/i;
export const removedNotice = page => alertExitPage(page) &&
  scriptElements(page.html).some(({ body }) => [...body.matchAll(/\balert\s*\(([^\n]*)/gi)].some(match => GONE.test(match[1])));


// A list of other posts (WordPress author, category, tag and date archives; 17th batch, 011): each entry is the start of
// a post that has its own page. A claim in that excerpt is the post's, and the post's page is where it is fixed, so the
// AI review reads the post, not the list. WordPress marks these lists with the body class "archive".
export function archiveListing(page) {
  const body = htmlElements(page?.html, 'body')[0]?.class ?? '';
  if (/(?:^|\s)archive(?:\s|$)/.test(body)) return true;
  if (boardListing(page)) return true;
  try { return /\/(?:category|tag|author)\/[^/]+\/?(?:page\/\d+\/?)?$/i.test(new URL(page.url ?? page.final_url).pathname); } catch { return false; }
}

// A board's list page (board.php?b_id=faq, /board/qna): rows of post titles, each opening its own post. A question
// listed there has its answer on the post's page (isabang, 21st batch), so the list is not read as a page of its own.
// Known by its links: at least BOARD_ROWS posts of this same board, at this address with a post number added.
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
