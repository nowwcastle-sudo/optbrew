// What a page the AI cited instead says that the operator's page does not: for a question the site was not
// cited for, optbrew opens one cited page itself (its own name, robots.txt obeyed, public addresses only) and
// the operator's page, asks the same AI that answered to list what the cited page answers and ours leaves
// out, and keeps only points whose quoted sentence is really on the cited page and not on ours.
import { createScope } from './scope.mjs';
import { crawlSite, normalizeUrl } from './crawl.mjs';
import { createTransport } from './transport.mjs';
import { visibleText } from './html.mjs';
import { belongsTo, isRedirectLink, siteHost } from './cite.mjs';

const MAX_QUESTIONS = 3;
const MAX_TEXT = 12_000;
const MIN_QUOTE = 12;

const squash = text => String(text ?? '').normalize('NFC').replace(/[\s\u00a0]+/gu, ' ').trim();
const plain = text => squash(text).toLowerCase().replace(/[“”"'‘’`·.,!?()[\]{}:;~\-–—]/g, '').replace(/\s+/g, '');

// One public page, read the way optbrew reads a competitor: its own user agent and robots.txt.
// For the operator's own site, pages > 1 reads the start page and the pages it links to, so a fact that is on
// another page of the site (a price page) is not reported as missing.
export async function readPublicPage(url, { transport, resolve, pages = 1, onFail } = {}) {
  try {
    const start = normalizeUrl(new URL(url));
    const scope = createScope('competitor', { targetUrl: start, maxPages: pages, concurrency: 2 });
    const crawled = await crawlSite({ startUrl: start, scope, transport: transport ?? createTransport({ timeoutMs: 15_000 }),
      resolve, maxPages: pages, obeyRobots: true });
    const read = crawled.pages.filter(page => page.status < 400 && page.html);
    if (!read.length) {
      onFail?.(crawled.skipped?.some(row => row.reason === 'robots_disallowed') ? 'robots' : 'unreadable');
      return null;
    }
    const texts = read.map(page => squash(visibleText(page.html)));
    // The AI sees a share of each page; the check that a quote is not on the site reads every page whole.
    const text = texts.map(page => page.slice(0, pages > 1 ? 2_400 : MAX_TEXT)).join('\n').slice(0, MAX_TEXT * 2);
    if (text.length < 200) onFail?.('too_short');
    return text.length >= 200 ? { url: read[0].url ?? start, text, full: texts.join('\n'), ...(read.length > 1 ? { pages: read.length } : {}) } : null;
  } catch {
    onFail?.('unreadable');
    return null;
  }
}

export function gapPrompt(question, theirs, ours) {
  return [
    'A customer asked an AI: "' + question + '". The AI cited page A, not page B (the business owner\'s page).',
    'List at most 3 facts on page A that help answer this question and that page B does not give at all:',
    'for example prices, hours, the area served, how to sign up, steps, numbers, or who qualifies.',
    'Do not list opinions, other businesses\' names, or facts that page B already gives in other words.',
    'For each, copy one sentence from page A word for word as evidence.',
    'Answer with JSON only: {"gaps":[{"point":"what B is missing, in the language of the question","quote":"exact sentence from A"}]}.',
    'If there is nothing, answer {"gaps":[]}.',
    '', 'PAGE A (' + theirs.url + '):', theirs.text,
    '', 'PAGE B (' + ours.url + (ours.pages ? ', and ' + (ours.pages - 1) + ' pages it links to' : '') + '):', ours.text,
  ].join('\n');
}

export function parseGaps(text) {
  const json = String(text ?? '').match(/\{[\s\S]*\}/)?.[0];
  try {
    const gaps = JSON.parse(json).gaps;
    return Array.isArray(gaps) ? gaps.filter(gap => typeof gap?.point === 'string' && typeof gap?.quote === 'string') : [];
  } catch {
    return [];
  }
}

// An AI can misquote or claim a gap that is not one. A point stays only when its quote is on page A and the
// quote is not also on page B.
export function verifyGaps(gaps, theirs, ours) {
  const a = plain(theirs.text);
  const b = plain(ours.full ?? ours.text);
  const kept = [];
  for (const gap of gaps) {
    const quote = squash(gap.quote).slice(0, 300);
    const key = plain(quote);
    if (key.length < MIN_QUOTE || !a.includes(key) || b.includes(key)) continue;
    kept.push({ point: squash(gap.point).slice(0, 200), quote });
    if (kept.length === 3) break;
  }
  return kept;
}

// Rows the site was not cited for, each with the pages cited instead. notes gets one reason for every question
// that ends with no comparison, so the report can say why the section is empty instead of leaving it out.
export async function findCitationGaps({ rows, siteUrl, host, ask, readPage = readPublicPage, notes = [], concurrency = 3 }) {
  const answered = rows.filter(row => !row.error);
  if (!answered.length) { notes.push({ reason: 'none_answered' }); return []; }
  const uncited = answered.filter(row => !row.cited);
  if (!uncited.length) { notes.push({ reason: 'all_cited' }); return []; }
  const open = uncited.filter(row => !row.unresolved_sources && row.other_urls?.length).slice(0, MAX_QUESTIONS);
  for (const row of uncited.filter(row => row.unresolved_sources || !row.other_urls?.length)) notes.push({ question: row.question, reason: 'no_cited_page' });
  if (!open.length) return [];
  const ours = await readPage(siteUrl, { pages: 10 });
  if (!ours) { notes.push({ reason: 'own_unreadable' }); return []; }
  const slots = new Array(open.length);
  let cursor = 0;
  const width = Math.max(1, Math.min(Math.trunc(concurrency) || 1, open.length));
  await Promise.all(Array.from({ length: width }, async () => {
    while (cursor < open.length) {
      const index = cursor++;
      const row = open[index];
      let theirs = null;
      let why = 'unreadable';
      for (const url of row.other_urls.filter(url => !isRedirectLink(url) && !belongsTo(url, host)).slice(0, 2)) {
        theirs = await readPage(url, { onFail: reason => { why = reason; } });
        if (theirs) break;
      }
      if (!theirs) { slots[index] = { note: { question: row.question, reason: 'cited_' + why } }; continue; }
      try {
        const items = verifyGaps(parseGaps(await ask(gapPrompt(row.question, theirs, ours))), theirs, ours);
        if (items.length) slots[index] = { gap: { engine: row.engine, question: row.question, cited_url: theirs.url, cited_site: siteHost(theirs.url),
          our_url: ours.url, ...(ours.pages ? { our_pages: ours.pages } : {}), items } };
        else slots[index] = { note: { question: row.question, reason: 'no_verified_difference' } };
      } catch { slots[index] = { note: { question: row.question, reason: 'compare_failed' } }; }
    }
  }));
  const gaps = [];
  for (const slot of slots) {
    if (slot?.gap) gaps.push(slot.gap);
    else if (slot?.note) notes.push(slot.note);
  }
  return gaps;
}
