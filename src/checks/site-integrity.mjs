import { normalizeUrl } from '../crawl.mjs';
import { htmlElements, htmlLang, visibleText } from '../html.mjs';
import { normalizePhone, phoneNumbers } from '../phones.mjs';
import { pageUrl, result } from './crawl-index.mjs';
import { localeSegment } from './page-context.mjs';
import { seenOf } from '../page-text.mjs';

const HANGUL = /[\uac00-\ud7a3]/gu;
const LETTER = /\p{L}/gu;
const MIN_LETTERS = 100;
const FOREIGN_SHARE = 0.05;
const declaredLang = html => /^([a-z]{2,3})\b/i.exec(htmlLang(html) ?? '')?.[1].toLowerCase() ?? null;
const hreflangs = html => htmlElements(html, 'link').map(attrs => /^([a-z]{2,3})\b/i.exec(attrs.hreflang?.trim() ?? '')?.[1].toLowerCase())
  .filter(Boolean);
const namesOtherVersion = (html, declared) => hreflangs(html).some(code => code !== declared);
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[a-z]{2,})+/gi;
function contactsOf(html) {
  const linked = htmlElements(html, 'a').map(attrs => /^\s*(?:mailto|tel):(.+)/i.exec(attrs.href ?? '')?.[1]).filter(Boolean);
  const text = `${visibleText(html ?? '')} ${linked.join(' ')}`;
  return new Set([...phoneNumbers(text).map(normalizePhone),
    ...(text.match(EMAIL) ?? []).map(email => email.toLowerCase())]);
}
const localePath = page => {
  try { return new URL(pageUrl(page)).pathname.split('/').some(part => part && localeSegment(part)); } catch { return false; }
};

function foreignPage(page, lang, ownContacts = new Set()) {
  if (lang !== 'ko' || typeof page?.html !== 'string') return false;
  const declared = declaredLang(page.html);
  if (!declared || declared === 'ko' || declared === 'en' || namesOtherVersion(page.html, declared) || localePath(page)) return false;
  if ([...contactsOf(seenOf(page))].some(contact => ownContacts.has(contact))) return false;
  const text = visibleText(seenOf(page));
  const letters = text.match(LETTER)?.length ?? 0;
  return letters >= MIN_LETTERS && (text.match(HANGUL)?.length ?? 0) / letters < FOREIGN_SHARE;
}

const SPAM_REPEATS = 8;
const phonesOf = page => phoneNumbers(visibleText(seenOf(page))).map(shown => ({ key: normalizePhone(shown), shown: shown.trim() }));

function spamPosts(pages, home) {
  const own = new Set(home ? phonesOf(home).map(phone => phone.key) : []);
  const spread = new Map();
  for (const page of pages) for (const key of new Set(phonesOf(page).map(phone => phone.key))) spread.set(key, (spread.get(key) ?? 0) + 1);
  for (const [key, count] of spread) if (count >= pages.length / 2) own.add(key);
  const found = new Map();
  for (const page of pages) {
    const counts = new Map();
    for (const { key, shown } of phonesOf(page)) if (!own.has(key)) counts.set(key, { shown, count: (counts.get(key)?.count ?? 0) + 1 });
    const [, top] = [...counts].sort((a, b) => b[1].count - a[1].count)[0] ?? [];
    if (top?.count >= SPAM_REPEATS) found.set(page, { phone: top.shown, count: top.count });
  }
  return found;
}

export function injectedContent({ pages = [], lang, startUrl, enabled = () => true }) {
  const html = pages.filter(page => typeof page.html === 'string' && page.html);
  const start = html.find(page => pageUrl(page) === startUrl) ?? html[0];
  const foreign = new Set(html.filter(page => page !== start && foreignPage(page, lang, contactsOf(start && seenOf(start)))
    || page === start && foreignPage(page, lang)));
  const rest = html.filter(page => !foreign.has(page));
  const home = rest.find(page => pageUrl(page) === startUrl) ?? rest[0];
  const spam = spamPosts(rest, home);
  const checks = [];
  if (enabled('site-injected-content')) {
    for (const page of foreign) checks.push(result('site-injected-content', page, 'fail', 'foreign_language_pages', { lang: declaredLang(page.html) }));
    for (const [page, evidence] of spam) checks.push(result('site-injected-content', page, 'fail', 'spam_posts', evidence));
  }
  const key = page => page.normalized_url ?? normalizeUrl(pageUrl(page));
  return { checks, foreign, spam: new Set(spam.keys()), foreignKeys: new Set([...foreign].map(key)),
    aiSkip: new Set([...foreign, ...spam.keys()].map(pageUrl)), mostlyForeign: html.length > 0 && foreign.size * 2 >= html.length };
}
