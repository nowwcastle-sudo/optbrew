import { normalizeUrl } from '../crawl.mjs';
import { htmlForms, ownContentText, scriptElements, titleText, visibleText } from '../html.mjs';
import { isHtml, pageUrl, safeUrl } from './crawl-index.mjs';
import { alertExitPage, canonicalElsewhere, scriptShell, softErrorPage } from './page-context.mjs';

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

const OWN_TEXT = 150;

const runsAsScript = type => !type?.trim() || /^(?:(?:text|application)\/(?:java|ecma)script|module)/i.test(type.trim());
export function scriptMovePage(page) {
  const html = page?.html ?? '';
  const scripts = scriptElements(html);
  if (!scripts.length || ownContentText(html).length >= OWN_TEXT) return false;
  return scripts.some(({ attrs, body }) => attrs.src === undefined && runsAsScript(attrs.type) && movesOnLoad(body));
}

export const passThrough = page => alertExitPage(page) || scriptMovePage(page) || softErrorPage(page);
export const passThroughReason = page => alertExitPage(page) ? 'alert_exit_page' : scriptMovePage(page) ? 'script_move_page' :
  softErrorPage(page) ? 'soft_error_page' : null;

const LISTING_PARAMS = /^(?:page|p|pg|pageno|page_no|pagenum|cpage|curpage|offset|start|order|limit|rows|per_?page|list_?count|sort\w*|\w*_sort|order_?by|\w*_rows|sst|sod|sop|sfl|stx|sca|spt)$/i;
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

const RETURN_PARAMS = /^(?:url|return_?url|returnurl|return_?to|redirect(?:_?(?:to|url|uri))?|next|ret_?url|back_?url|continue)$/i;
const signIn = html => htmlForms(html ?? '').some(({ controls }) => controls.some(control => /^password$/i.test(control.type ?? '')));
function returnKey(value, html) {
  const url = safeUrl(value);
  if (!url || ![...url.searchParams.keys()].some(name => RETURN_PARAMS.test(name)) || !signIn(html)) return value;
  for (const name of [...url.searchParams.keys()]) if (RETURN_PARAMS.test(name)) url.searchParams.delete(name);
  return url.href;
}
const spellingKey = key => key.replace(/^https?:\/\/(?:www\.)?/i, '//');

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

const SAME_TEXT = 200;

const pathOf = key => key.replace(/^\/\/[^/?#]*/, '') || '/';
function mounted(a, b) {
  const [long, short] = pathOf(a).length >= pathOf(b).length ? [pathOf(a), pathOf(b)] : [pathOf(b), pathOf(a)];
  if (!short.startsWith('/') || !long.endsWith(short)) return false;
  return /^(?:\/[^/?#]+)+$/.test(long.slice(0, long.length - short.length));
}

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
