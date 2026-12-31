import { normalizeUrl } from '../crawl.mjs';
import { alternateLinks, anchorTexts, headingOutline, headingSkip, htmlForms, jsonLdBlocks, metaTags, titleText, visibleText } from '../html.mjs';
import { addressText, entityType, normalizeFact, phonePattern, schemaNodes, visibleFacts } from './facts-sieve.mjs';
import { isHtml, pageIndex, pageUrl, result, safeUrl } from './crawl-index.mjs';
import { documentKeys, queryName } from './same-document.mjs';
import { seenOf } from '../page-text.mjs';

const inquiry = /(?:\b(?:contact(?:[-_ ]us)?|inquir(?:y|ies)|enquir(?:y|ies)|request[-_ ](?:a[-_ ])?quote|book[-_ ]now)\b|문의|상담|예약)/i;
const bookingHost = /^(?:[\w-]+\.)*(?:calendly\.com|cal\.com|wa\.me|pf\.kakao\.com|open\.kakao\.com|talk\.kakao\.com|channel\.kakao\.com|booking\.naver\.com|talk\.naver\.com)$/i;

// Which ways to reach the business a page offers: a phone link or number, an inquiry/booking link, a form.
// The terminal reports these for every audit, because "can a customer get in touch" is what owners ask first.
export function contactSignals(html, url) {
  const kinds = new Set();
  if (visibleText(html).match(phonePattern)) kinds.add('phone');
  for (const link of anchorTexts(html, url)) {
    if (/^(?:tel|sms):\s*[^?\s]/i.test(link.href)) kinds.add('phone');
    else if (/^mailto:\s*[^?\s]/i.test(link.href)) kinds.add('inquiry');
    const target = safeUrl(link.url);
    if (!target) continue;
    let path = target.pathname;
    try { path = decodeURIComponent(path); } catch {}
    if (bookingHost.test(target.hostname) || inquiry.test(path) || (inquiry.test(link.text) && !link.href.startsWith('#'))) kinds.add('inquiry');
  }
  if (htmlForms(html).some(({ attrs, controls }) => !(attrs.role?.toLowerCase().split(/\s+/).includes('search') ||
      /(?:^|\/)(?:search|search-results)\/?(?:[?#]|$)/i.test(attrs.action ?? '')) &&
      controls.some(control => !/^(?:hidden|submit|reset|button|image|search)$/i.test(control.type ?? '') && !queryName.test(control.name ?? '')))) kinds.add('form');
  return kinds;
}

// A path that looks like the page customers use to ask, book or order.
export const contactPathPattern = inquiry;

function hasConversionRoute(html, url) {
  if (visibleText(html).match(phonePattern)) return true;
  for (const link of anchorTexts(html, url)) {
    if (/^(?:tel|sms|mailto):\s*[^?\s]/i.test(link.href)) return true;
    const target = safeUrl(link.url);
    if (!target) continue;
    let path = target.pathname;
    try { path = decodeURIComponent(path); } catch {}
    if (bookingHost.test(target.hostname) || inquiry.test(path) || (inquiry.test(link.text) && !link.href.startsWith('#')) ||
      /(?:^|\.)place\.naver\.com$/i.test(target.hostname) && /\/(?:booking|reservation|talk)(?:\/|$)/i.test(path)) return true;
  }
  return htmlForms(html).some(({ attrs, controls }) => {
    if (attrs.role?.toLowerCase().split(/\s+/).includes('search') ||
      /(?:^|\/)(?:search|search-results)\/?(?:[?#]|$)/i.test(attrs.action ?? '')) return false;
    const inputs = controls.filter(control => !Object.hasOwn(control, 'disabled') && !Object.hasOwn(control, 'readonly') &&
      !/^(?:hidden|submit|reset|button|image)$/i.test(control.type ?? ''));
    return inputs.some(control => !/^search$/i.test(control.type ?? '') && !queryName.test(control.name ?? ''));
  });
}

const ogRequired = ['og:title', 'og:description', 'og:image', 'og:url', 'og:type'];
const bcp47 = /^(?:(?:[a-z]{2,3}(?:-[a-z]{3}){0,3}|[a-z]{4,8})(?:-[a-z]{4})?(?:-[a-z]{2}|-\d{3})?(?:-(?:[a-z0-9]{5,8}|\d[a-z0-9]{3}))*(?:-[0-9a-wy-z](?:-[a-z0-9]{2,8})+)*(?:-x(?:-[a-z0-9]{1,8})+)?|x(?:-[a-z0-9]{1,8})+)$/i;
const grandfathered = new Set('art-lojban cel-gaulish en-gb-oed i-ami i-bnn i-default i-enochian i-hak i-klingon i-lux i-mingo i-navajo i-pwn i-tao i-tay i-tsu no-bok no-nyn sgn-be-fr sgn-be-nl sgn-ch-de zh-guoyu zh-hakka zh-min zh-min-nan zh-xiang'.split(' '));

export function validLanguage(tag) {
  const lower = tag.toLowerCase();
  if (lower === 'x-default' || grandfathered.has(lower)) return true;
  if (!bcp47.test(lower)) return false;
  const extensions = lower.split('-x-')[0].split('-').slice(1).filter(part => part.length === 1);
  if (extensions.length !== new Set(extensions).size) return false;
  try { Intl.getCanonicalLocales(lower); return true; }
  catch { return /^x-|^[a-z]{2,3}-[a-z]{3}(?:-|$)/.test(lower); }
}

function repeatedWord(title) {
  const words = new Map();
  for (const word of title.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
    // Numbers are figures, not keywords: 「1:1·2:1 수업」 names two class sizes.
    // A single letter is a code's prefix (the D of visa types D-2·D-4·D-10), not a keyword.
    if (!/\p{L}/u.test(word) || [...word].length < 2) continue;
    const count = (words.get(word) ?? 0) + 1;
    if (count >= 3) return word;
    words.set(word, count);
  }
  return null;
}

// "블루타이어" and "(주)블루타이어 본사" name one business: a name matches when one contains the other without spaces,
// or most words of the shorter name appear in the longer.
function sameName(a, b) {
  const x = a.replaceAll(' ', ''), y = b.replaceAll(' ', '');
  if (!x || !y) return false;
  if (x.includes(y) || y.includes(x)) return true;
  const [short, long] = [a.split(' ').filter(Boolean), b.split(' ').filter(Boolean)].sort((p, q) => p.length - q.length);
  const words = new Set(long);
  return short.length > 0 && short.filter(word => words.has(word)).length / short.length >= 0.75;
}

function shownStreet(address, compactText) {
  const street = typeof address === 'object' && address ? address.streetAddress : null;
  const value = normalizeFact('address', typeof street === 'string' ? street : '').replace(/ /g, '');
  return value.length >= 4 && compactText.includes(value);
}

// One address written two ways: 「경기도 고양시 덕양구 화정로 53-1, 501호」 in the code and 「경기 고양시 덕양구 화정로
// 53-1 (화정동) 501호」 on the page (sumteo, 21st batch). The dong name in brackets, the postal code, the country and the
// long or short province name are left out before the two are compared.
const PROVINCES = [['서울특별시', '서울'], ['부산광역시', '부산'], ['대구광역시', '대구'], ['인천광역시', '인천'], ['광주광역시', '광주'],
  ['대전광역시', '대전'], ['울산광역시', '울산'], ['세종특별자치시', '세종'], ['경기도', '경기'], ['강원특별자치도', '강원'], ['강원도', '강원'],
  ['충청북도', '충북'], ['충청남도', '충남'], ['전북특별자치도', '전북'], ['전라북도', '전북'], ['전라남도', '전남'], ['경상북도', '경북'],
  ['경상남도', '경남'], ['제주특별자치도', '제주']];
export function addressCore(value) {
  let text = String(value ?? '').normalize('NFKC').replace(/\([^)]*\)/gu, ' ').replace(/\b\d{5}\b/gu, ' ')
    .replace(/대한민국|\bkorea\b|\bkr\b/giu, ' ');
  for (const [long, short] of PROVINCES) text = text.replaceAll(long, short);
  return text.toLowerCase().replace(/[\p{P}\p{Z}\s]+/gu, '');
}
export function sameAddress(visible, claim) {
  const a = addressCore(visible);
  const b = addressCore(claim);
  return a.length >= 6 && b.length >= 6 && (a === b || a.endsWith(b) || b.endsWith(a));
}

function schemaIssues(html, blocks, { siteAddresses = [] } = {}) {
  const seen = visibleFacts(html);
  const text = visibleText(html);
  // The page's own words with spaces and marks removed: a claimed street address printed anywhere on the page
  // (its header or footer included, which the labelled facts leave out) is the business's address, shown.
  const compactText = normalizeFact('address', text).replace(/ /g, '');
  const visiblePrices = text.match(/(?:[$₩€£]\s*\d[\d,.]*|\d[\d,.]*\s*원)/g) ?? [];
  const price = value => {
    const number = String(value).match(/\d[\d,.]*/)?.[0];
    return number ? Number(number.replaceAll(',', '')) : NaN;
  };
  const issues = [];
  for (const [index, block] of blocks.entries()) {
    let data;
    try { data = JSON.parse(block); }
    catch { issues.push({ reason: 'jsonld_syntax', block: index }); continue; }
    if (!data || typeof data !== 'object') { issues.push({ reason: 'jsonld_syntax', block: index }); continue; }
    for (const node of schemaNodes(data)) {
      const types = [node['@type']].flat().filter(value => typeof value === 'string').map(value => value.split(/[/#]/).at(-1));
      const organization = types.some(type => entityType.test(type));
      const fields = [
        ['@type', organization ? types : [], seen.type, 'name'],
        ['name', [node.name], organization ? seen.name : types.includes('Product') ? seen.product : [], 'name'],
        ['telephone', [node.telephone].flat(), seen.phone, 'phone'],
        ['address', [addressText(node.address)], seen.address, 'address'],
        ['price', [node.price], [...seen.price, ...visiblePrices], 'price'],
      ];
      for (const [field, claims, observations, key] of fields) {
        const normalize = key === 'price' ? price : value => normalizeFact(key, value);
        const actual = observations.map(normalize).filter(value => key === 'price' ? Number.isFinite(value) : Boolean(value));
        const values = claims.filter(value => typeof value === 'string' || typeof value === 'number');
        if (!actual.length) continue;
        if (key === 'price' && !seen.price.length && new Set(actual).size > 1) continue;
        // A page that shows several addresses or phone numbers lists other places (partner lodgings, branches,
        // venues, a branch's line): none of them is known to be the business's own, so a claim that matches none is
        // unconfirmed, not contradicted (wonjokongju, 23rd batch: ten branch numbers on one store list).
        if ((key === 'address' || key === 'phone') && new Set(actual).size > 1) continue;
        const contradicts = values.length && values.every(value => {
          const claim = normalize(value);
          if (key === 'price' && !Number.isFinite(claim) || !claim && key !== 'price') return false;
          // The business address shown on another page of the site (its footer, contact page) confirms the claim even
          // where this page lists other addresses (branches, partners, venues).
          if (key === 'address' && siteAddresses.some(visible => visible.includes(claim) || claim.includes(visible))) return false;
          if (key === 'address' && shownStreet(node.address, compactText)) return false;
          if (key === 'address' && observations.some(visible => sameAddress(visible, value))) return false;
          return !actual.some(visible => visible === claim ||
            (key === 'address' && (visible.includes(claim) || claim.includes(visible))) ||
            (key === 'name' && sameName(visible, claim)) ||
            (field === '@type' && (visible.replaceAll(' ', '') === claim.replaceAll(' ', '') ||
              ['organization', 'localbusiness'].includes(claim.replaceAll(' ', '')) && entityType.test(visible.replaceAll(' ', '')))));
        });
        if (contradicts) issues.push({ reason: 'jsonld_truth_mismatch', field, claimed: values, observed: observations });
      }
    }
  }
  return issues;
}

function landingPage(page, startUrl) {
  const url = safeUrl(pageUrl(page));
  if (!url) return false;
  let path = url.pathname;
  try { path = decodeURIComponent(path); } catch {}
  return path === '/' || normalizeUrl(url) === startUrl || page.normalized_url === startUrl ||
    /(?:^|\/)(?:index|home|contact(?:-us)?|landing|pricing|book|booking|inquiry|문의|상담|예약)(?:\/|\.html?$|$)/i.test(path);
}

export function contentMetaChecks({ pages, engines, goals, enabled, only, startUrl, targetClass, intendedSiteUrl = null }) {
  const checks = [];
  const add = (...args) => { if (enabled(args[0])) checks.push(result(...args)); };
  const intendedOrigin = targetClass === 'preview' && intendedSiteUrl ? safeUrl(intendedSiteUrl)?.origin ?? null : null;
  // An error page (404, 500) or a page that could not be read is reported once by http-status-ok; its title, meta and
  // headings are the server's error template, not the owner's page.
  const htmlPages = pages.filter(page => isHtml(page) && !page.fetch_failed && (page.status ?? 200) < 400);
  const titles = new Map(htmlPages.map(page => [page, titleText(page.html)]));
  // Each document counts once however many addresses serve it, and a page visitors never read (it moves on at once)
  // counts not at all: same-document.mjs settles both for every check that compares pages.
  const documents = documentKeys(pages);
  const occurrences = new Map();
  for (const [page, title] of titles) {
    if (!documents.has(page)) continue;
    const key = title.toLowerCase();
    if (!occurrences.has(key)) occurrences.set(key, new Set());
    occurrences.get(key).add(documents.get(page));
  }
  const index = pageIndex(pages);
  const seed = startUrl && safeUrl(startUrl) ? normalizeUrl(startUrl) : null;
  const sitePhones = new Map();
  if (enabled('jsonld-valid-truth')) for (const page of htmlPages) {
    for (const phone of new Set(visibleFacts(seenOf(page)).phone.map(value => normalizeFact('phone', value)).filter(Boolean))) {
      sitePhones.set(phone, (sitePhones.get(phone) ?? 0) + 1);
    }
  }
  const sharedPhoneMin = Math.max(2, Math.ceil(htmlPages.length / 2));
  const siteAddresses = enabled('jsonld-valid-truth') ? [...new Set(htmlPages.flatMap(page =>
    visibleFacts(seenOf(page)).address.map(value => normalizeFact('address', value)).filter(Boolean)))] : [];
  for (const page of htmlPages) {
    const { html } = page;
    const url = pageUrl(page);
    const meta = metaTags(html);
    const title = titles.get(page);
    const repeated = repeatedWord(title);
    const titleIssue = !title ? 'title_missing' : (occurrences.get(title.toLowerCase())?.size ?? 0) > 1 ? 'title_duplicate' :
      repeated ? 'title_word_repeated' : null;
    add('title-present-unique', page, titleIssue ? 'fail' : 'pass', titleIssue, titleIssue ? { title, word: repeated } : null);
    const description = meta.description?.[0];
    const descIssue = !description ? 'description_missing' : description.replace(/\s+/g, ' ').toLowerCase() === title.toLowerCase() ?
      'description_equals_title' : null;
    add('meta-description-valid', page, descIssue ? 'fail' : 'pass', descIssue, descIssue && description ? { description } : null);
    if (engines.includes('naver') && enabled('naver-og-complete')) {
      const missing = ogRequired.filter(key => !meta[key]?.some(Boolean));
      // mobile-viewport owns the viewport finding (it also knows separate m. sites); report it here only when that check is off.
      if (!enabled('mobile-viewport') && !meta.viewport?.some(Boolean)) missing.push('viewport');
      add('naver-og-complete', page, missing.length ? 'fail' : 'pass', missing.length ? 'naver_meta_missing' : null,
        missing.length ? { missing } : null);
    }
    if (enabled('heading-h1-structure')) {
      const headings = headingOutline(html);
      const count = headings.filter(heading => heading.level === 1).length;
      const jump = headingSkip(headings);
      // Several h1 elements are valid HTML and accepted by search engines; a page without one is the gap.
      const issue = count === 0 ? 'h1_count' : jump ? 'heading_level_skipped' : null;
      add('heading-h1-structure', page, issue ? 'fail' : 'pass', issue, issue ? { h1_count: count } : null);
    }
    if (enabled('hreflang-valid')) {
      const alternates = alternateLinks(html, url);
      if (alternates.length) {
        const issues = [];
        let self = false;
        const previewOrigin = safeUrl(url)?.origin ?? null;
        for (const link of alternates) {
          const href = safeUrl(link.url);
          const valid = validLanguage(link.hreflang);
          if (!valid) issues.push({ reason: 'hreflang_invalid_tag', ...link });
          const key = href && normalizeUrl(href);
          const localHref = href && intendedOrigin && previewOrigin && href.origin === intendedOrigin
            ? safeUrl(href.pathname + href.search, previewOrigin) : null;
          const localKey = localHref && normalizeUrl(localHref);
          const target = key && (index.get(key) ?? (localKey ? index.get(localKey) : undefined));
          if (!key || (target && (target.status >= 400 || target.error || target.fetch_failed))) {
            issues.push({ reason: 'hreflang_broken_href', ...link });
          }
          if (valid && link.hreflang.toLowerCase() !== 'x-default' &&
              (key === normalizeUrl(url) || (localKey && localKey === normalizeUrl(url)))) self = true;
        }
        if (!self) issues.push({ reason: 'hreflang_self_reference_missing' });
        add('hreflang-valid', page, issues.length ? 'fail' : 'pass', issues[0]?.reason, issues.length ? { issues } : null);
      }
    }
    if (enabled('jsonld-valid-truth')) {
      const blocks = jsonLdBlocks(html);
      if (blocks.length || only.includes('schema')) {
        // A phone the page shows that no other page shows belongs to that page (a lawyer's direct line, a branch),
        // not to the business the site-wide JSON-LD describes. Only a number shown site-wide, on the home or
        // contact page, or beside the business's labelled name can contradict the JSON-LD telephone.
        const issues = schemaIssues(seenOf(page), blocks, { siteAddresses }).filter(issue => issue.field !== 'telephone' || landingPage(page, seed) ||
          visibleFacts(seenOf(page)).name.length > 0 ||
          issue.observed.some(value => (sitePhones.get(normalizeFact('phone', value)) ?? 0) >= sharedPhoneMin));
        add('jsonld-valid-truth', page, issues.length ? 'fail' : 'pass', issues[0]?.reason, issues.length ? { issues } : null);
      }
    }
    if (goals.includes('conversion') && enabled('conversion-routes-present') && landingPage(page, seed)) {
      const route = hasConversionRoute(seenOf(page), url);
      add('conversion-routes-present', page, route ? 'pass' : 'fail', route ? null : 'conversion_route_missing');
    }
  }
  return checks;
}
