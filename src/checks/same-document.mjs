// Which fetched addresses are pages of their own, and which of them are one document. Every check that compares pages
// with each other (a title shared by several pages) asks here first, so a copy, a move or a second spelling of an
// address is settled in one place instead of in each check.
//   - A page that only sends the visitor on (an alert and a move, or a script that moves at once) is not a page: no
//     visitor reads it, so page advice and page comparisons leave it out. The link to it is what can be fixed.
//   - Addresses of one document count once: its canonical names another address, the www and bare (or http and https)
//     spellings, pages of one list, a form with a date filled in, the same HTML at two addresses, and the same title and
//     text at one path with and without a folder in front (board software served under / and /gnuboard/, 19th batch
//     majornusu), a post opened in comment mode and a sign-in page with its return address (20th batch).
import { normalizeUrl } from '../crawl.mjs';
import { htmlForms, ownContentText, scriptElements, titleText, visibleText } from '../html.mjs';
import { isHtml, pageUrl, safeUrl } from './crawl-index.mjs';
import { alertExitPage, canonicalElsewhere, scriptShell, softErrorPage } from './page-context.mjs';

// Blank strings, template literals, comments and regular expressions, so braces and words inside them are not code.
function codeOnly(source) {
  let out = '';
  let last = '';
  for (let i = 0; i < source.length;) {
    const c = source[i];
    const next = source[i + 1];
    if (c === '/' && next === '/') { const end = source.indexOf('\n', i); const stop = end < 0 ? source.length : end; out += ' '.repeat(stop - i); i = stop; continue; }
    if (c === '/' && next === '*') { const end = source.indexOf('*/', i + 2); const stop = end < 0 ? source.length : end + 2; out += ' '.repeat(stop - i); i = stop; continue; }
    const regex = c === '/' && (!last || /[(,=:[!&|?{};]/.test(last));
    if (c === '"' || c === "'" || c === '`' || regex) {
      let j = i + 1;
      let klass = false;
      for (; j < source.length; j++) {
        const d = source[j];
        if (d === '\\') { j++; continue; }
        if (regex && d === '[') klass = true;
        else if (regex && d === ']') klass = false;
        else if (d === (regex ? '/' : c) && !klass) break;
        if (regex && d === '\n') break;
      }
      out += c + ' '.repeat(Math.max(0, Math.min(j, source.length - 1) - i - 1)) + (j < source.length ? source[j] : '');
      i = j + 1;
      last = 'x';
      continue;
    }
    out += c;
    if (!/\s/.test(c)) last = c;
    i++;
  }
  return out;
}

// What a block of code is: the body of a function run as the page loads (an immediately called function, a load or
// DOMContentLoaded handler, jQuery's ready), the body of any other function (run later, on a click), a try block (run
// as its parent is), or a condition or loop (run only sometimes).
function blockKind(before) {
  const head = before.slice(-200);
  if (/(?:^|[^\w$.])(?:try|finally)\s*$/.test(head)) return 'run';
  const fn = /(?:function\b\s*[\w$]*\s*\([^()]*\)|\([^()]*\)\s*=>|[\w$]+\s*=>)\s*$/.exec(head);
  if (!fn) return 'sometimes';
  const lead = head.slice(0, fn.index);
  if (/(?:^|[^\w$.])\(\s*$|[!+~]\s*$/.test(lead) ||
    /addEventListener\s*\(\s*["'`]\s*(?:DOMContentLoaded|load)\s*["'`]\s*,\s*$/.test(lead) ||
    /\.\s*(?:onload|ready)\s*(?:=|\()\s*$/.test(lead) || /(?:^|[^\w$.])(?:\$|jQuery)\s*\(\s*$/.test(lead)) return 'run';
  return 'later';
}

const MOVE = /(?:(?:window|document|top|self|parent)\s*\.\s*){0,2}location\s*(?:\.\s*(?:replace|assign)\s*\(|(?:\.\s*href)?\s*=(?!=))/g;

// A move that runs every time the page loads: a statement of its own, in code run as the page loads, not inside a
// condition, a loop or a click handler. A guard that returns early (an editor preview) does not stop it for a visitor.
function movesOnLoad(script) {
  const code = codeOnly(script);
  const stack = [];
  let cursor = 0;
  for (const match of code.matchAll(MOVE)) {
    for (; cursor < match.index; cursor++) {
      if (code[cursor] === '{') stack.push(blockKind(code.slice(0, cursor)));
      else if (code[cursor] === '}') stack.pop();
    }
    const statement = code.slice(0, match.index).split(/[;{}]/).pop().trim();
    if (!statement && stack.every(kind => kind === 'run')) return true;
  }
  return false;
}

// The page's own content: its main element, or the body without the site-wide header, menus and footer.
const OWN_TEXT = 150;

// A page that sends every visitor elsewhere with a script and has next to nothing of its own: a 64-byte page of
// location.replace('/') (19th batch jjscreen /config), or an old address that says the page moved and moves at once
// (19th batch cwhearing). A site built by scripts that moves only on a click is still a page.
// A script element with no type, or a JavaScript or module type, runs; other types (JSON, templates) are data.
const runsAsScript = type => !type?.trim() || /^(?:(?:text|application)\/(?:java|ecma)script|module)/i.test(type.trim());
export function scriptMovePage(page) {
  const html = page?.html ?? '';
  const scripts = scriptElements(html);
  if (!scripts.length || ownContentText(html).length >= OWN_TEXT) return false;
  return scripts.some(({ attrs, body }) => attrs.src === undefined && runsAsScript(attrs.type) && movesOnLoad(body));
}

// A page visitors never read: it shows an alert and leaves, or its script moves on at once.
// Pages that are not pages of their own: an alert that sends the visitor back, a script that moves them on, and an
// error or notice line served with 200 (its one finding is http-status-ok soft_error_page).
export const passThrough = page => alertExitPage(page) || scriptMovePage(page) || softErrorPage(page);
export const passThroughReason = page => alertExitPage(page) ? 'alert_exit_page' : scriptMovePage(page) ? 'script_move_page' :
  softErrorPage(page) ? 'soft_error_page' : null;

// Pages 2, 3... of one list (and the same list sorted another way) share the list's title by design.
// Paging, sorting and list-size parameters re-order or slice one list (cafe24 sortodr and page_rows, order_by, per_page).
// The gnuboard board adds its sort, search and category keys (sst, sod, sop, sfl, stx, sca, spt) to every list and post link.
const LISTING_PARAMS = /^(?:page|p|pg|pageno|page_no|pagenum|cpage|curpage|offset|start|order|limit|rows|per_?page|list_?count|sort\w*|\w*_sort|order_?by|\w*_rows|sst|sod|sop|sfl|stx|sca|spt)$/i;
// A gnuboard post opened to write or edit a comment (w=c, w=cu with c_id) is the same post (20th batch susun).
const BOARD_MODE_PARAMS = /^(?:w|c_id)$/i;
function listingKey(value) {
  const url = safeUrl(value);
  if (!url) return normalizeUrl(value);
  const board = url.searchParams.has('bo_table');
  for (const name of [...url.searchParams.keys()]) {
    if (LISTING_PARAMS.test(name) || (board && BOARD_MODE_PARAMS.test(name))) url.searchParams.delete(name);
  }
  return normalizeUrl(url);
}

// A sign-in form reached with the address to return to afterwards (login.php?url=/shop/) is one sign-in page: the
// return address only says where the visitor goes next (20th batch susun, dawoohanu).
const RETURN_PARAMS = /^(?:url|return_?url|returnurl|return_?to|redirect(?:_?(?:to|url|uri))?|next|ret_?url|back_?url|continue)$/i;
const signIn = html => htmlForms(html ?? '').some(({ controls }) => controls.some(control => /^password$/i.test(control.type ?? '')));
function returnKey(value, html) {
  const url = safeUrl(value);
  if (!url || ![...url.searchParams.keys()].some(name => RETURN_PARAMS.test(name)) || !signIn(html)) return value;
  for (const name of [...url.searchParams.keys()]) if (RETURN_PARAMS.test(name)) url.searchParams.delete(name);
  return url.href;
}
// The www and bare spellings, and the http and https copies, of one page are one page served twice;
// canonical-consistent and https-secure report the twin address.
const spellingKey = key => key.replace(/^https?:\/\/(?:www\.)?/i, '//');

// An entry form (a booking or write form) reached with a date in its address (?select=2026-12-27, ?date=…) is the same
// form with that day filled in: the date does not make it another page.
const PREFILL_VALUE = /^\d{4}-\d{1,2}-\d{1,2}(?:[T ]\d{1,2}:\d{2}(?::\d{2})?)?$|^\d{8}$/;
export const queryName = /^(?:q|s|query|search|search[-_]?term|keyword|keywords|검색어)$/i;
function entryForm(html) {
  return htmlForms(html ?? '').some(({ attrs, controls }) => !(attrs.role?.toLowerCase().split(/\s+/).includes('search') ||
    /(?:^|\/)(?:search|search-results)\/?(?:[?#]|$)/i.test(attrs.action ?? '')) &&
    controls.filter(control => !/^(?:hidden|submit|reset|button|image|search)$/i.test(control.type ?? '') && !queryName.test(control.name ?? '')).length >= 2);
}
function formKey(value, html) {
  const url = safeUrl(value);
  if (!url || !entryForm(html)) return value;
  let changed = false;
  for (const [name, item] of [...url.searchParams.entries()]) if (PREFILL_VALUE.test(item)) { url.searchParams.delete(name); changed = true; }
  return changed ? url.href : value;
}

// Text long enough to say the pages show one document, not two short pages that happen to read alike.
const SAME_TEXT = 200;

// The same address with a folder in front (/gnuboard/bbs/content.php beside /bbs/content.php, /gnuboard/ beside /): board
// software installed in a folder and also served from the site's root. Two unrelated paths stay two pages.
const pathOf = key => key.replace(/^\/\/[^/?#]*/, '') || '/';
function mounted(a, b) {
  const [long, short] = pathOf(a).length >= pathOf(b).length ? [pathOf(a), pathOf(b)] : [pathOf(b), pathOf(a)];
  if (!short.startsWith('/') || !long.endsWith(short)) return false;
  return /^(?:\/[^/?#]+)+$/.test(long.slice(0, long.length - short.length));
}

// The document each page is, as a key: pages with one key are one document. Pages visitors never read get no key.
// A script shell is the same HTML at every address by design and a crawler that does not run scripts sees one title for
// all of them, so shells are told apart by address only.
export function documentKeys(pages) {
  const html = pages.filter(page => isHtml(page) && !page.fetch_failed && (page.status ?? 200) < 400);
  const keys = new Map();
  const byHtml = new Map();
  const byBody = new Map();
  const parent = new Map();
  const find = key => { while (parent.get(key) !== key) key = parent.get(key); return key; };
  const join = (a, b) => { const x = find(a); const y = find(b); if (x !== y) parent.set(y, x); };
  for (const page of html) {
    if (passThrough(page)) continue;
    const key = spellingKey(listingKey(returnKey(formKey(canonicalElsewhere(page, pageUrl(page), html) ?? pageUrl(page), page.html), page.html)));
    if (!parent.has(key)) parent.set(key, key);
    keys.set(page, key);
    if (scriptShell(page)) continue;
    if (byHtml.has(page.html)) join(byHtml.get(page.html), key);
    else byHtml.set(page.html, key);
    const text = visibleText(page.html ?? '');
    if (text.length < SAME_TEXT) continue;
    const body = (titleText(page.html ?? '') ?? '').trim() + '\n' + text;
    const seen = byBody.get(body) ?? [];
    for (const other of seen) if (mounted(key, other)) join(other, key);
    byBody.set(body, [...seen, key]);
  }
  return new Map([...keys].map(([page, key]) => [page, find(key)]));
}
