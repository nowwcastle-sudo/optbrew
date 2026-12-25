// Pages the owner did not write. A hacked site serves pages a spammer put there (109i, 17th batch: every page read,
// the home page too, was a French product page on a Korean shop's address), and an open board fills with posts that
// advertise someone else (fixshop, 17th batch: one phone number twelve times in the post titles). Advice on such a page
// (write a better title, cite a source) tells the owner to polish the spam. The fix is to remove it, so these pages
// get one finding that says so, and no other advice.
import { normalizeUrl } from '../crawl.mjs';
import { htmlElements, htmlLang, visibleText } from '../html.mjs';
import { normalizePhone, phoneNumbers } from '../phones.mjs';
import { pageUrl, result } from './crawl-index.mjs';
import { localeSegment } from './page-context.mjs';
import { seenOf } from '../page-text.mjs';

const HANGUL = /[\uac00-\ud7a3]/gu;
const LETTER = /\p{L}/gu;
const MIN_LETTERS = 100;
// A Korean page has Hangul in most of its letters; a page with almost none, which declares another language, is not
// the Korean site's own page unless it says it is a language version (a /fr/ path, a Korean hreflang alternate).
const FOREIGN_SHARE = 0.05;
const declaredLang = html => /^([a-z]{2,3})\b/i.exec(htmlLang(html) ?? '')?.[1].toLowerCase() ?? null;
// The owner's own language version says so in one of two ways: it lists another language version among its hreflang
// alternates (bloomandgreen, 8th-12th replay: a Japanese page naming its English twin), or it gives the same phone or
// e-mail as the home page. A hacked page lists only itself (109i: a lone hreflang="fr-FR") and gives no owner contact.
const hreflangs = html => htmlElements(html, 'link').map(attrs => /^([a-z]{2,3})\b/i.exec(attrs.hreflang?.trim() ?? '')?.[1].toLowerCase())
  .filter(Boolean);
const namesOtherVersion = (html, declared) => hreflangs(html).some(code => code !== declared);
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[a-z]{2,})+/gi;
export function contactsOf(html) {
  const linked = htmlElements(html, 'a').map(attrs => /^\s*(?:mailto|tel):(.+)/i.exec(attrs.href ?? '')?.[1]).filter(Boolean);
  const text = `${visibleText(html ?? '')} ${linked.join(' ')}`;
  return new Set([...phoneNumbers(text).map(normalizePhone),
    ...(text.match(EMAIL) ?? []).map(email => email.toLowerCase())]);
}
const localePath = page => {
  try { return new URL(pageUrl(page)).pathname.split('/').some(part => part && localeSegment(part)); } catch { return false; }
};

export function foreignPage(page, lang, ownContacts = new Set()) {
  if (lang !== 'ko' || typeof page?.html !== 'string') return false;
  const declared = declaredLang(page.html);
  // English pages are common on Korean sites (a menu, a brochure) and need no marking to be the owner's.
  if (!declared || declared === 'ko' || declared === 'en' || namesOtherVersion(page.html, declared) || localePath(page)) return false;
  if ([...contactsOf(seenOf(page))].some(contact => ownContacts.has(contact))) return false;
  const text = visibleText(seenOf(page));
  const letters = text.match(LETTER)?.length ?? 0;
  return letters >= MIN_LETTERS && (text.match(HANGUL)?.length ?? 0) / letters < FOREIGN_SHARE;
}

// A phone number the site does not show as its own, written again and again on one page: posts that advertise
// another business. The site's own numbers are the ones on its home page or on half its pages or more.
const SPAM_REPEATS = 8;
// Each number as written, with the digits that identify it however it is written.
const phonesOf = page => phoneNumbers(visibleText(seenOf(page))).map(shown => ({ key: normalizePhone(shown), shown: shown.trim() }));

export function spamPosts(pages, home) {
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

// Returns the finding rows and the pages to keep out of other advice: foreign pages out of every page check and the AI
// review, spam-carrying pages out of the AI review (their own title and links are still the owner's board).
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
