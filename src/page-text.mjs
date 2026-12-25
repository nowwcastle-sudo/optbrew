// One place that decides which HTML stands for "what a visitor reads" on a page.
//
// Checks about what a page says (is it thin, which phone number does it show, what does the AI read) use the page
// as a visitor sees it: the drawn page when a browser drew it, otherwise the fetched HTML put together the way a
// browser would without running the site's own code (streamed parts put in place, counters at their final value).
// Checks about what a crawler can read without running script (render-content-loss, raw text size) keep page.html.
import { htmlTokens, visibleText } from './html.mjs';

// React and Next.js stream part of a page after the first bytes: the part arrives at the end of the HTML in
// <div hidden id="S:0">…</div> and a small script moves it to <template id="B:0"></template>, replacing the
// placeholder that follows it up to <!--/$-->. A browser shows the part where the template was; read it there.
export function resolveStreamed(html = '') {
  if (!html.includes('id="S:')) return html;
  const list = [...htmlTokens(html)];
  const parts = new Map();
  let rest = '';
  for (let i = 0; i < list.length; i++) {
    const token = list[i];
    const id = token.tag === 'div' && !token.close && Object.hasOwn(token.attrs, 'hidden') ? token.attrs.id ?? '' : '';
    if (!id.startsWith('S:')) { rest += token.raw; continue; }
    const end = closingDiv(list, i + 1);
    if (end < 0) { rest += list.slice(i).map(part => part.raw).join(''); break; }
    parts.set(id.slice(2), list.slice(i + 1, end).map(part => part.raw).join(''));
    i = end;
  }
  let placed = rest;
  // A streamed part can itself hold the template of a later part: repeat until nothing more is placed.
  for (let round = 0; round < 8; round++) {
    const next = placeParts([...htmlTokens(placed)], parts);
    if (next === null) break;
    placed = next;
  }
  return placed;
}

// Puts each part where its <template id="B:…"></template> stands, replacing the placeholder up to <!--/$-->.
// Null when nothing was placed.
function placeParts(list, parts) {
  let out = '';
  let changed = false;
  for (let i = 0; i < list.length; i++) {
    const token = list[i];
    const id = token.tag === 'template' && !token.close ? token.attrs.id ?? '' : '';
    if (id.startsWith('B:') && parts.has(id.slice(2)) && list[i + 1]?.tag === 'template' && list[i + 1].close) {
      let end = i + 2;
      while (end < list.length && list[end].raw !== '<!--/$-->') end++;
      if (end < list.length) { out += parts.get(id.slice(2)); changed = true; i = end; continue; }
    }
    out += token.raw;
  }
  return changed ? out : null;
}

function closingDiv(list, from) {
  let depth = 1;
  for (let i = from; i < list.length; i++) {
    if (list[i].tag !== 'div') continue;
    depth += list[i].close ? -1 : 1;
    if (!depth) return i;
  }
  return -1;
}

// A count-up counter ships a placeholder number and its final value in a data attribute
// (<div data-value="1973"><span>Founded in </span><strong>2025</strong></div>); a script counts up to it.
// Its first number is replaced by the final value so the text says what visitors end up seeing.
// Text pasted from a chat answer keeps its selection offsets (<p data-start="139" data-end="148">퇴실 11:00</p>):
// a data-start beside data-end marks a range, not a counter, and a counter shows no other number before its own.
const COUNTER_ATTR = /^data-(?:value|count|count-?to|target|to|number|num|end)$/i;
const NESTED_COUNTER = /^data-(?:value|count)/i;
const COUNTER_REACH = 300;
const NUMBER = /\d[\d,.]*/;
export function settleCounters(html = '') {
  if (!/data-(?:value|count|target|to|number|num|end)/i.test(html)) return html;
  const list = [...htmlTokens(html)];
  const out = list.map(token => token.raw);
  for (const [i, token] of list.entries()) {
    if (!token.tag || token.close || Object.hasOwn(token.attrs, 'data-start')) continue;
    const name = Object.keys(token.attrs).find(key => COUNTER_ATTR.test(key));
    const target = name && /^\s*(\d[\d,.]*)/.exec(token.attrs[name])?.[1];
    if (!target) continue;
    // Its first number in the text that follows, ending a run of text, before another counter starts.
    for (let j = i + 1, reach = 0; j < list.length && reach <= COUNTER_REACH; reach += list[j++].raw.length) {
      const next = list[j];
      if (next.tag && !next.close && Object.keys(next.attrs).some(key => NESTED_COUNTER.test(key))) break;
      if (!next.text) continue;
      const number = NUMBER.exec(next.raw);
      if (!number) continue;
      const after = next.raw.slice(number.index + number[0].length);
      if (!after.trim() && j + 1 < list.length) out[j] = next.raw.slice(0, number.index) + target + after;
      break;
    }
  }
  return out.join('');
}

// The fetched HTML as a browser would show it without the site's own code having run.
export const fetchedSeenHtml = html => settleCounters(resolveStreamed(html ?? ''));

// Drawn pages by address. A drawing counts when it holds HTML or text.
export function drawingsByUrl(rendered) {
  const map = new Map();
  for (const row of rendered?.rendered ?? []) if (row?.url && (row.rendered_html || row.rendered_text?.trim())) map.set(row.url, row);
  return map;
}

const squash = text => String(text ?? '').replace(/\s+/g, ' ').trim();

// Which reading stands for the page. The drawn page wins unless the drawing lost most of the page
// (a cookie wall, a blank error page): a script can change text without adding any (a month, a price).
// `read` turns HTML into the text being compared (the AI text leaves menus out; plain checks keep them).
export function seenSource(page, drawn, read = visibleText) {
  const fetchedHtml = fetchedSeenHtml(page?.html);
  if (drawn?.rendered_html) {
    const drawnHtml = settleCounters(drawn.rendered_html);
    if (squash(read(drawnHtml)).length >= squash(read(fetchedHtml)).length * 0.8) return { from: 'drawn', html: drawnHtml };
    return { from: 'fetched', html: fetchedHtml };
  }
  // Older drawings keep only the page's whole text: use it when it is clearly fuller than the fetched page.
  const text = drawn?.rendered_text?.trim();
  if (text && squash(text).length > squash(read(fetchedHtml)).length * 1.2) return { from: 'drawn_text', text };
  return { from: 'fetched', html: fetchedHtml };
}

// The page's visible text as a visitor reads it.
export function seenText(page, drawn) {
  const source = seenSource(page, drawn);
  return source.html !== undefined ? visibleText(source.html) : squash(source.text);
}

// The HTML a visitor's page is read from, for checks that need tags as well as text (labels, phone links).
// A page known only by its drawn text falls back to the fetched HTML.
export function seenHtml(page, drawn) {
  const source = seenSource(page, drawn);
  return source.html ?? fetchedSeenHtml(page?.html);
}

// The page's visitor HTML once runAllChecks has worked it out (see markSeen), or the fetched HTML put together.
export const seenOf = page => page?.seen_html ?? fetchedSeenHtml(page?.html);

// Works out each page's visitor HTML once, for every check. Kept off the page's own fields so reports
// that list pages do not carry a second copy of every page.
export function markSeen(pages = [], rendered, urlOf = page => page?.url) {
  const drawings = drawingsByUrl(rendered);
  for (const page of pages) {
    if (!page || typeof page.html !== 'string') continue;
    Object.defineProperty(page, 'seen_html', { value: seenHtml(page, drawings.get(urlOf(page))), configurable: true, enumerable: false, writable: true });
  }
}
