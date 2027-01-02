import { htmlTokens, visibleText } from './html.mjs';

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
  for (let round = 0; round < 8; round++) {
    const next = placeParts([...htmlTokens(placed)], parts);
    if (next === null) break;
    placed = next;
  }
  return placed;
}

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

export const fetchedSeenHtml = html => settleCounters(resolveStreamed(html ?? ''));

export function drawingsByUrl(rendered) {
  const map = new Map();
  for (const row of rendered?.rendered ?? []) if (row?.url && (row.rendered_html || row.rendered_text?.trim())) map.set(row.url, row);
  return map;
}

const squash = text => String(text ?? '').replace(/\s+/g, ' ').trim();

export function seenSource(page, drawn, read = visibleText) {
  const fetchedHtml = fetchedSeenHtml(page?.html);
  if (drawn?.rendered_html) {
    const drawnHtml = settleCounters(drawn.rendered_html);
    if (squash(read(drawnHtml)).length >= squash(read(fetchedHtml)).length * 0.8) return { from: 'drawn', html: drawnHtml };
    return { from: 'fetched', html: fetchedHtml };
  }
  const text = drawn?.rendered_text?.trim();
  if (text && squash(text).length > squash(read(fetchedHtml)).length * 1.2) return { from: 'drawn_text', text };
  return { from: 'fetched', html: fetchedHtml };
}

export function seenText(page, drawn) {
  const source = seenSource(page, drawn);
  return source.html !== undefined ? visibleText(source.html) : squash(source.text);
}

export function seenHtml(page, drawn) {
  const source = seenSource(page, drawn);
  return source.html ?? fetchedSeenHtml(page?.html);
}

export const seenOf = page => page?.seen_html ?? fetchedSeenHtml(page?.html);

export function markSeen(pages = [], rendered, urlOf = page => page?.url) {
  const drawings = drawingsByUrl(rendered);
  for (const page of pages) {
    if (!page || typeof page.html !== 'string') continue;
    Object.defineProperty(page, 'seen_html', { value: seenHtml(page, drawings.get(urlOf(page))), configurable: true, enumerable: false, writable: true });
  }
}
