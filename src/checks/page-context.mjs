// What a finding needs to know about the page it is about before it is reported: the address the page answers for,
// whether search engines are asked to skip it, whether a visitor must log in, and whether it was reached at all.
// Pure helpers: no check logic, so every check reads the same answer.
import { normalizeUrl } from '../crawl.mjs';
import { canonicalLink, htmlElements } from '../html.mjs';

const toUrl = (value, base) => {
  if (!value) return null;
  try {
    const url = new URL(value, base);
    return ['http:', 'https:'].includes(url.protocol) ? url : null;
  } catch { return null; }
};
export const bareHost = host => String(host).toLowerCase().replace(/^www\./, '');
export const sameSite = (a, b) => bareHost(a.hostname) === bareHost(b.hostname);

// The canonical the page names, when it is on the same site and is another address: the page is a copy (a sort or
// filter variant, a tracking path, /a beside /a.html, the http copy of an https page) of that address.
export function canonicalElsewhere(page, address) {
  const url = toUrl(address);
  const target = url && toUrl(canonicalLink(page.html ?? '') ?? '', url);
  if (!target || !sameSite(url, target)) return null;
  return normalizeUrl(target) === normalizeUrl(url) ? null : normalizeUrl(target);
}

// An http page whose canonical names the https copy on the same host is the usual move to https, not another site.
export const httpsUpgrade = (page, target) => page.protocol === 'http:' && target.protocol === 'https:' && sameSite(page, target);

// A bookmark or share button names the site's home or the page it sits on (addFavorites('Shop','https://shop.com')).
export function selfOrHome(arg, base) {
  const target = toUrl(arg, base);
  if (!target || !sameSite(target, base)) return false;
  return (/^\/?(?:index\.\w+)?$/i.test(target.pathname) && !target.search) || normalizeUrl(target) === normalizeUrl(base);
}

// A "wait while we check your browser" screen served with 200 (SiteGround, Cloudflare): it stands in for the page,
// so nothing on it is the owner's page. The title names the wait and the body runs a bot check or reloads itself.
// Cloudflare also adds its check script to ordinary pages, so the script alone is not enough.
const WAIT_TITLE = /<title[^>]*>\s*(?:just a moment|one moment,? please|checking your browser|please wait|잠시만 기다려)[^<]*<\/title>/i;
const BOT_CHECK = /challenge-platform|cf[-_]chl|sgcaptcha|captcha|location\.reload\(/i;
export const challengeBody = text => {
  const head = String(text ?? '').slice(0, 65536);
  return WAIT_TITLE.test(head) && BOT_CHECK.test(head);
};

// A login or admin page: a password field. Keeping it out of search is right, not a lost page.
export const loginPage = page => htmlElements(page.html ?? '', 'input')
  .some(input => String(input.type ?? '').toLowerCase() === 'password');

// No answer at all (timeout, reset, DNS): the page's state is unknown, not broken. A status, even 404, is an answer.
// A redirect loop is an answer too: the server kept sending the visitor on.
export const unreachable = page => Boolean(page) && page.status == null && !page.redirect_to &&
  Boolean(page.fetch_failed || page.error) && !/redirect/i.test(String(page.error ?? page.reason ?? ''));
