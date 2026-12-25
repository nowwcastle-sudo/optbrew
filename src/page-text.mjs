// One place that decides which HTML stands for "what a visitor reads" on a page.
//
// Checks about what a page says (is it thin, which phone number does it show, what does the AI read) use the page
// as a visitor sees it: the drawn page when a browser drew it, otherwise the fetched HTML put together the way a
// browser would without running the site's own code (streamed parts put in place, counters at their final value).
// Checks about what a crawler can read without running script (render-content-loss, raw text size) keep page.html.
import { visibleText } from './html.mjs';

// React and Next.js stream part of a page after the first bytes: the part arrives at the end of the HTML in
// <div hidden id="S:0">…</div> and a small script moves it to <template id="B:0"></template>, replacing the
// placeholder that follows it up to <!--/$-->. A browser shows the part where the template was; read it there.
export function resolveStreamed(html = '') {
  if (!/<div hidden id="S:[^"]+"/.test(html)) return html;
  const parts = new Map();
  let rest = '';
  let at = 0;
  const open = /<div hidden id="(S:[^"]+)">/g;
  for (let match; (match = open.exec(html));) {
    const end = closingDiv(html, open.lastIndex);
    if (end < 0) break;
    parts.set(match[1].slice(2), html.slice(open.lastIndex, end));
    rest += html.slice(at, match.index);
    at = end + '</div>'.length;
    open.lastIndex = at;
  }
  rest += html.slice(at);
  let placed = rest;
  // A streamed part can itself hold the template of a later part: repeat until nothing more is placed.
  for (let round = 0; round < 8; round++) {
    let changed = false;
    placed = placed.replace(/<template id="B:([^"]+)"><\/template>([\s\S]*?)<!--\/\$-->/g, (match, id) => {
      if (!parts.has(id)) return match;
      changed = true;
      return parts.get(id);
    });
    if (!changed) break;
  }
  return placed;
}

function closingDiv(html, from) {
  const tag = /<(\/?)div\b[^>]*>/gi;
  tag.lastIndex = from;
  let depth = 1;
  for (let match; (match = tag.exec(html));) {
    depth += match[1] ? -1 : 1;
    if (!depth) return match.index;
  }
  return -1;
}

// A count-up counter ships a placeholder number and its final value in a data attribute
// (<div data-value="1973"><span>Founded in </span><strong>2025</strong></div>); a script counts up to it.
// Its first number is replaced by the final value so the text says what visitors end up seeing.
// Text pasted from a chat answer keeps its selection offsets (<p data-start="139" data-end="148">퇴실 11:00</p>):
// a data-start beside data-end marks a range, not a counter, and a counter shows no other number before its own.
const COUNTER = /(<[a-z][\w-]*\b[^>]*?\sdata-(?:value|count|count-?to|target|to|number|num|end)\s*=\s*["']?(\d[\d,.]*)["']?[^>]*>)((?:[^<]|<(?![a-z][^>]*\sdata-(?:value|count))[^>]*>){0,300}?>?)(\d[\d,.]*)(?=\s*<)/gi;
export function settleCounters(html = '') {
  return html.replace(COUNTER, (match, open, target, before) =>
    /\sdata-start\s*=/i.test(open) || /\d/.test(before.replace(/<[^>]*>/g, '')) ? match : open + before + target);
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
