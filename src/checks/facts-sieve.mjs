import { sha256 } from '../cas.mjs';
import { detectLocale } from '../config.mjs';
import { extractAiMarkdown, htmlElements, jsonLdBlocks, metaTags, visibleText } from '../html.mjs';
import { isHtml, pageUrl, result } from './crawl-index.mjs';
import { seenOf } from '../page-text.mjs';

const factKeys = ['name', 'phone', 'address', 'founded'];
export const phonePattern = /(?<!\d)(?:(?:\+\d{1,3}[ .-]?)?(?:\(?\d{1,4}\)?[ .-])\d{3,4}[ .-]\d{4}|(?:15|16|18)\d{2}-\d{4}|010\d{8}|\+82(?:10\d{8}|2\d{7,8}))(?!\d)/g;
const year = /\b(?:19|20)\d{2}\b/g;
export const entityType = /(?:Organization|Corporation|Business|Store|Restaurant|Hotel|School|College|Government|NGO|Hospital|Clinic|Dentist|ProfessionalService|Agency|ChildCare)$/i;

export function computeSiteChrome(pages) {
  const counts = new Map();
  if (pages.length >= 3) for (const page of pages) {
    const lines = new Set(extractAiMarkdown(page.html).split('\n').map(line => line.trim()).filter(Boolean));
    for (const line of lines) counts.set(line, (counts.get(line) ?? 0) + 1);
  }
  const chromeLines = new Set([...counts.keys()].filter(line => counts.get(line) >= pages.length * 0.6).sort());
  return { chromeLines, site_chrome_hash: sha256([...chromeLines].join('\n')) };
}

export function schemaNodes(value) {
  const nodes = [];
  const stack = [value];
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;
    if (!Array.isArray(node)) nodes.push(node);
    for (const child of Object.values(node).reverse()) if (child && typeof child === 'object') stack.push(child);
  }
  return nodes;
}

export function addressText(value) {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') return [value.streetAddress, value.addressLocality,
    value.addressRegion, value.postalCode, value.addressCountry].filter(part => typeof part === 'string').join(' ');
  return '';
}

export function normalizeFact(key, value) {
  const text = String(value ?? '').normalize('NFKC').trim().toLowerCase();
  if (key === 'phone') {
    const digits = text.replace(/\D/g, '');
    if (text.startsWith('+82')) {
      const rest = digits.slice(2).replace(/^0/, '');
      // Nationwide numbers (1588-xxxx, 1670-xxxx) have no leading 0 at home; others (02, 031, 010) do.
      return /^1[5-9]\d{6}$/.test(rest) ? rest : '0' + rest;
    }
    return text.startsWith('+1') && digits.length === 11 ? digits.slice(1) : digits;
  }
  if (key === 'founded') return text.match(/\b(?:19|20)\d{2}\b/)?.[0] ?? text;
  return text.replace(/[\p{P}\p{Z}\s]+/gu, ' ').trim();
}

function nameCompatible(observedNorm, expectedNorm) {
  return observedNorm === expectedNorm || (observedNorm.length >= 2 && expectedNorm.length >= 2 &&
    (expectedNorm.includes(observedNorm) || observedNorm.includes(expectedNorm)));
}

function labels(html) {
  // Block boundaries keep a labelled value from consuming the next field.
  return extractAiMarkdown(html).split('\n').map(line => line.replace(/^#+\s+|^[-*]\s+/, '').trim());
}

export function visibleFacts(html) {
  const facts = { name: [], phone: [], address: [], founded: [], type: [], price: [], product: [], fax: [] };
  const names = [
    ['name', /^(?:company(?: name)?|business name|organization(?: name)?|brand(?: name)?|상호(?:명)?|기관명|회사명)\s*[:：]\s*(.+)/i],
    ['phone', /^(?:phone|tel(?:ephone)?|전화(?:번호)?|연락처)\s*[:：]\s*(.+)/i],
    ['address', /^(?:address|주소|소재지)\s*[:：]\s*(.+)/i],
    ['founded', /^(?:founded(?: in)?|established(?: in)?|설립(?:일|연도)?)\s*[:：]?\s*((?:19|20)\d{2})\b/i],
    ['type', /^(?:business type|entity type|organization type|업종|기관 유형)\s*[:：]\s*(.+)/i],
    ['price', /^(?:price|가격|요금)\s*[:：]\s*(.+)/i],
    ['product', /^(?:product name|제품명|상품명)\s*[:：]\s*(.+)/i],
  ];
  for (const line of labels(html)) for (const [key, pattern] of names) {
    const match = pattern.exec(line);
    if (match && match[1].length <= 300) facts[key].push(match[1]);
  }
  const text = visibleText(html);
  // Year runs such as "2019 2020 2021" fit the digit shape of a phone number.
  facts.phone.push(...(text.match(phonePattern) ?? []).filter(value => !/^(?:(?:19|20)\d{2}[ .-]?){3}$/.test(value.trim())));
  // A labelled fax number is a second line, not a conflicting phone number.
  facts.fax = [...text.matchAll(new RegExp('(?:fax|팩스|팩시밀리)\\s*[:：.]?\\s*(' + phonePattern.source + ')', 'giu'))]
    .map(match => match[1]);
  const found = text.match(/(?:\bfounded(?: in)?|\bestablished(?: in)?|설립(?:일|연도)?)\s*[:：]?\s*((?:19|20)\d{2})\b/i);
  if (found) facts.founded.push(found[1]);
  return facts;
}

function extractedFacts(page) {
  const found = visibleFacts(seenOf(page));
  for (const block of jsonLdBlocks(page.html)) {
    let nodes;
    try { nodes = schemaNodes(JSON.parse(block)); } catch { continue; }
    for (const node of nodes) {
      for (const fax of [node.faxNumber].flat()) if (typeof fax === 'string' && fax.trim()) found.fax.push(fax.trim());
      if (![node['@type']].flat().some(type => entityType.test(type ?? ''))) continue;
      const raw = { name: node.name, phone: node.telephone, address: addressText(node.address), founded: node.foundingDate };
      for (const key of factKeys) if (typeof raw[key] === 'string' && raw[key].trim()) found[key].push(raw[key].trim());
    }
  }
  const siteName = metaTags(page.html)['og:site_name']?.[0];
  if (siteName) found.name.push(siteName);
  const faxes = new Set(found.fax.map(value => normalizeFact('phone', value)));
  return Object.fromEntries(factKeys.map(key => [key, new Map(found[key].map(value => [normalizeFact(key, value), value])
    .filter(([value]) => value && !(key === 'phone' && faxes.has(value))))]));
}

function inferredFacts(facts) {
  const summary = {};
  for (const key of factKeys) {
    const counts = new Map();
    const observed = facts.map(item => item[key]).filter(values => values.size);
    for (const values of observed) for (const [normalized, value] of values) {
      const record = counts.get(normalized) ?? { value, count: 0 };
      record.count++;
      counts.set(normalized, record);
    }
    const ranked = [...counts.values()].sort((a, b) => b.count - a.count);
    if (ranked[0]?.count > observed.length / 2 && ranked[0].count > (ranked[1]?.count ?? 0)) summary[key] = ranked[0].value;
  }
  return summary;
}

function staleYears(html, text, currentYear) {
  const values = htmlElements(html, 'time').map(attrs => attrs.datetime ?? '');
  const meta = metaTags(html);
  for (const [key, entries] of Object.entries(meta)) {
    if (/^(?:date|pubdate|article:(?:published|modified)_time|datepublished|datemodified)$/i.test(key)) values.push(...entries);
  }
  for (const block of jsonLdBlocks(html)) {
    try {
      for (const node of schemaNodes(JSON.parse(block))) {
        for (const date of [node.datePublished, node.dateModified]) if (typeof date === 'string') values.push(date);
      }
    } catch {}
  }
  for (const match of text.matchAll(/(?:©|\bcopyright\b|저작권|\b(?:published|updated|posted)(?:\s+(?:on|in))?|게시일|수정일|작성일)\s*(?:©\s*)?[:：]?\s*((?:19|20)\d{2}(?:\s*[–—-]\s*(?:19|20)\d{2})?)/gi)) values.push(match[1]);
  return [...new Set(values.flatMap(value => (value.match(year) ?? []).map(Number).slice(-1)))]
    .filter(value => value <= currentYear - 2).sort((a, b) => a - b);
}

export function runFactsSieve({ pages, config = {} }) {
  const htmlPages = pages.filter(isHtml);
  const siteChrome = computeSiteChrome(htmlPages);
  const facts = htmlPages.map(extractedFacts);
  const inferred_summary = inferredFacts(facts);
  const confirmed = config.confirmed_facts ?? {};
  const confirmedKeys = factKeys.filter(key => confirmed[key]);
  const currentYear = config.currentYear ?? new Date().getFullYear();
  const anomalies = [];
  const checks = [];
  for (const [i, page] of htmlPages.entries()) {
    const text = visibleText(seenOf(page));
    const korean = detectLocale({ url: pageUrl(page), html: page.html, flagLang: config.lang }) === 'ko';
    const words = text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)?.length ?? 0;
    const chars = [...text].length;
    if (korean ? chars < 150 : words < 40) anomalies.push(result('facts-consistency', page, 'unknown', 'thin_page', { chars, words }));
    const years = staleYears(page.html, text, currentYear);
    if (years.length) anomalies.push(result('facts-consistency', page, 'unknown', 'stale_date_candidate', { years }));
    const conflicts = [];
    for (const key of factKeys) for (const [observed, value] of facts[i][key]) {
      for (const [reason, expected] of [['confirmed_conflict', confirmed[key]], ['inferred_conflict', inferred_summary[key]]]) {
        if (!expected) continue;
        const expectedNorm = normalizeFact(key, expected);
        // A page that also shows the site's usual number lists another number beside it (a partner,
        // a public helpline), which is not a conflicting fact.
        const compatible = reason === 'inferred_conflict' && key === 'name' ? nameCompatible(observed, expectedNorm) :
          observed === expectedNorm || (reason === 'inferred_conflict' && key === 'phone' && facts[i].phone.has(expectedNorm));
        if (!compatible) conflicts.push({ reason, field: key, observed: value, expected });
      }
    }
    const confirmedConflicts = conflicts.filter(conflict => conflict.reason === 'confirmed_conflict');
    for (const conflict of conflicts) {
      anomalies.push(result('facts-consistency', page,
        conflict.reason === 'confirmed_conflict' ? 'fail' : 'unknown', conflict.reason, conflict));
    }
    const applicable = factKeys.some(key => facts[i][key].size || confirmed[key]);
    if (applicable) {
      const observed = (confirmedKeys.length ? confirmedKeys : factKeys).some(key => facts[i][key].size);
      checks.push(result('facts-consistency', page, confirmedConflicts.length ? 'fail' : observed ? 'pass' : 'unknown',
        confirmedConflicts[0]?.reason ?? (observed ? null : 'facts_unobserved'),
        confirmedConflicts.length ? { conflicts: confirmedConflicts } : null));
    }
  }
  return { checks, anomalies, ...siteChrome, inferred_summary };
}
