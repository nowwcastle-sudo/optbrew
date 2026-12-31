const htmlEscapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = value => String(value ?? '').replace(/[&<>"']/g, char => htmlEscapes[char]);

const named = { amp: '&', apos: "'", quot: '"', lt: '<', gt: '>', nbsp: '\u00a0',
  copy: '©', reg: '®', trade: '™', hellip: '…', ndash: '–', mdash: '—',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', middot: '·', euro: '€', pound: '£', yen: '¥',
  cent: '¢', times: '×', divide: '÷', rarr: '→', larr: '←', bull: '•', colon: ':', tab: '\t', newline: '\n', yuml: 'ÿ' };
for (const [i, name] of 'Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig'.split(' ').entries()) {
  named[name] = String.fromCharCode(192 + i);
  if (name !== 'times' && name !== 'szlig') named[name.toLowerCase()] = String.fromCharCode(224 + i);
}
const voidTags = new Set('area base br col embed hr img input link meta param source track wbr'.split(' '));
const inert = new Set(['script', 'style', 'textarea', 'template', 'noscript']);
const rawTags = new Set(['script', 'style', 'textarea', 'title', 'noscript']);
const blocks = new Set('address article aside blockquote body br dd div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr li main nav ol p pre section table td th tr ul'.split(' '));
const normalize = text => text.replace(/\s+/gu, ' ').trim();

export function decodeEntities(value) {
  return String(value ?? '').replace(/&(#\d+|#x[\da-f]+|[a-z][\da-z]+);/gi, (entity, key) => {
    if (key[0] !== '#') return Object.hasOwn(named, key) ? named[key] :
      Object.hasOwn(named, key.toLowerCase()) ? named[key.toLowerCase()] : entity;
    const n = /^#x/i.test(key) ? parseInt(key.slice(2), 16) : Number(key.slice(1));
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '\ufffd';
  });
}

function attributes(raw) {
  const attrs = Object.create(null);
  for (const [, name, double, single, bare] of raw.matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
    attrs[name.toLowerCase()] ??= decodeEntities(double ?? single ?? bare ?? '');
  }
  return attrs;
}

const HTML_CACHE_MAX = 64;
const htmlCache = new Map();

// One tokenizer for the extractors. Raw-text elements consume their entire body.
function* tokenize(html) {
  const tags = /<!--[\s\S]*?(?:-->|$)|<![^>]*>|<(\/?)([a-z][\w:-]*)(?=[\s/>])((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
  let cursor = 0;
  for (let m; (m = tags.exec(html));) {
    if (m.index > cursor) yield { raw: html.slice(cursor, m.index), text: true };
    cursor = tags.lastIndex;
    if (!m[2]) { yield { raw: m[0], comment: m[0].startsWith('<!--') }; continue; }
    const tag = m[2].toLowerCase();
    const close = Boolean(m[1]);
    const attrs = close ? undefined : attributes(m[3]);
    if (!close && rawTags.has(tag)) {
      const end = new RegExp('</' + tag + '\\s*>', 'gi');
      end.lastIndex = cursor;
      const found = end.exec(html);
      const body = html.slice(cursor, found?.index ?? html.length);
      cursor = tags.lastIndex = found ? end.lastIndex : html.length;
      yield { tag, attrs, body, raw: m[0] + body + (found?.[0] ?? '') };
    } else yield { tag, close, attrs, raw: m[0] };
  }
  if (cursor < html.length) yield { raw: html.slice(cursor), text: true };
}

function getParsed(raw) {
  const html = String(raw ?? '');
  let entry = htmlCache.get(html);
  if (entry) {
    htmlCache.delete(html);
    htmlCache.set(html, entry);
    return entry;
  }
  entry = {
    tokens: [...tokenize(html)],
    live: null,
    liveByTag: null,
    metaTags: null,
    titleText: null,
    jsonLdBlocks: null,
    visibleText: null,
  };
  if (htmlCache.size >= HTML_CACHE_MAX) htmlCache.delete(htmlCache.keys().next().value);
  htmlCache.set(html, entry);
  return entry;
}

const tokens = html => getParsed(html).tokens;

const shownTextarea = ({ attrs, body }) => Boolean(attrs) && (attrs.readonly !== undefined || attrs.disabled !== undefined) &&
  Boolean(String(body ?? '').trim());

function* withoutTokens(allTokens, drop, allowInert) {
  const stack = [];
  const positions = new Map();
  let hidden = 0;
  for (const token of allTokens) {
    const { tag, close, body } = token;
    if (!tag) {
      if (!hidden && !token.comment) yield token;
    } else if (close) {
      const index = positions.get(tag)?.at(-1);
      if (index === undefined) { if (!hidden && !inert.has(tag)) yield token; continue; }
      const emit = !hidden;
      while (stack.length > index) {
        const removed = stack.pop();
        positions.get(removed.tag).pop();
        hidden -= Number(removed.hide);
      }
      if (emit) yield token;
    } else {
      // </head> may be left out: <body> ends the head (HTML parsing rules). Without this an unclosed head hid the
      // whole page (curblhouse, 18th batch: every page read as empty, so the AI review was skipped).
      const head = tag === 'body' ? positions.get('head')?.at(-1) : undefined;
      if (head !== undefined) while (stack.length > head) {
        const removed = stack.pop();
        positions.get(removed.tag).pop();
        hidden -= Number(removed.hide);
      }
      const hide = (inert.has(tag) && tag !== allowInert) || Boolean(drop(token, stack));
      if (!hidden && !hide) yield token;
      // A read-only text box holding text (terms of use in <textarea readonly>, bps2 24th batch) is text the visitor
      // reads, not a field they fill: its words are page text. An empty or editable box stays out.
      else if (!hidden && tag === 'textarea' && tag !== allowInert && shownTextarea(token) && !drop(token, stack)) {
        yield { raw: '\n' + body + '\n', text: true };
      }
      if (body === undefined && !voidTags.has(tag)) {
        if (!positions.has(tag)) positions.set(tag, []);
        positions.get(tag).push(stack.length);
        stack.push({ tag, hide });
        hidden += Number(hide);
      }
    }
  }
}

const getLive = entry => (entry.live ??= [...withoutTokens(entry.tokens, () => false)]);

const without = (html, drop, allowInert) => withoutTokens(tokens(html), drop, allowInert);

// Every tag, comment and text run in order, with its offset. Joined, the raw parts give back the HTML. For code that
// rewrites the HTML in place; a tag written inside an attribute value stays part of that value (bgbrew, 23rd batch).
export function* htmlTokens(html) {
  let start = 0;
  for (const token of tokens(html)) {
    yield { ...token, start };
    start += token.raw.length;
  }
}

// The tags of the page outside comments and inert containers (script, style, template, textarea, noscript).
export function* liveTags(html) {
  for (const token of getLive(getParsed(html))) if (token.tag) yield token;
}

// Each script with its attributes and code. A script inside a template is not run.
export function scriptElements(html) {
  const scripts = [];
  let templates = 0;
  for (const { tag, close, attrs, body } of tokens(html)) {
    if (tag === 'template') templates = Math.max(0, templates + (close ? -1 : 1));
    if (!templates && tag === 'script' && !close) scripts.push({ attrs, body: body ?? '' });
  }
  return scripts;
}

// What each noscript element holds, as HTML.
export function noscriptBodies(html) {
  return tokens(html).filter(token => token.tag === 'noscript' && !token.close).map(token => token.body ?? '');
}

// The language the html element declares, or null.
export function htmlLang(html) {
  return htmlElements(html, 'html')[0]?.lang?.trim() || null;
}

// The href of every link the HTML holds (shown or hidden), as written.
export function linkHrefs(html) {
  return htmlElements(html, 'a').map(attrs => attrs.href?.trim()).filter(Boolean);
}

export function stripInert(html) {
  return getLive(getParsed(html)).map(token => token.raw).join('');
}

// A short inline note switched off by class (cafe24 displaynone) or marked hidden when the page was drawn is not shown.
const INLINE = new Set(['span', 'em', 'strong', 'small', 'b', 'i', 'sup', 'sub', 'label', 'font']);
// React streams a slow part of the page in a hidden <div id="S:n"> and its script moves it into place at once
// (lesfleurs 25th batch): that part is the page, not hidden text.
const streamedPart = ({ tag, attrs }) => tag === 'div' && /^S:\d+$/.test(attrs.id ?? '');
const hidden = ({ tag, attrs }) => tag === 'head' || tag === 'title' || (Object.hasOwn(attrs, 'hidden') && !streamedPart({ tag, attrs })) ||
  Object.hasOwn(attrs, 'data-ob-hidden') ||
  (INLINE.has(tag) && /(?:^|\s)(?:displaynone|display-none)(?:\s|$)/i.test(attrs.class ?? '')) ||
  attrs['aria-hidden']?.toLowerCase() === 'true' || /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(attrs.style ?? '');
// Site-wide menus, sidebars and footers are left out of the text the AI reads. An aside or footer inside the main
// content (main or article) belongs to that content: an "event ended" note, a price box, a byline. Keep those.
// A list of links inside the main content is that page's content (a column index, a hub page's list of services):
// keep it. Only site-wide menus outside main and article are left out.
const boilerplate = (token, stack = []) => hidden(token) ||
  (['footer', 'aside', 'nav'].includes(token.tag) || token.attrs.role?.toLowerCase().split(/\s+/).includes('navigation')) &&
    !stack.some(open => open.tag === 'main' || open.tag === 'article');

// Text of the site-wide parts the AI text leaves out: header and footer outside the main content. One entry per
// block of text, for telling the AI who runs the site and how to reach them.
export function sharedPartsText(html) {
  const parts = [];
  const open = [];
  let depth = 0;
  let current = '';
  for (const token of without(html, hidden)) {
    const { tag, close, text, raw } = token;
    // A tag between two pieces of text (「전화</span><span>031…」) keeps them apart as words.
    // Menus are links, not facts about the site: leave them out.
    if (text) { if (depth && !open.includes('nav')) current += ' ' + decodeEntities(raw); continue; }
    if (!tag) continue;
    if (close) {
      // Unclosed or self-closed tags (<li>, <path/>) must not hide the end of a header or footer.
      const at = open.lastIndexOf(tag);
      if (at >= 0) for (const gone of open.splice(at)) if (['header', 'footer'].includes(gone) && depth) depth--;
    } else if (!voidTags.has(tag) && !/\/\s*>$/.test(raw ?? '')) {
      const inMain = open.includes('main') || open.includes('article');
      open.push(tag);
      if (['header', 'footer'].includes(tag) && !inMain) depth++;
    }
    // A term and its value (<dt>주소</dt><dd>…</dd>) stay on one line.
    if (depth && blocks.has(tag) && tag !== 'dt' && !(tag === 'dd' && !close) || (close && ['header', 'footer'].includes(tag))) {
      const line = normalize(current);
      if (line) parts.push(line);
      current = '';
    }
  }
  return [...new Set(parts)];
}

export function visibleText(html) {
  const entry = getParsed(html);
  return entry.visibleText ??= [...withoutTokens(entry.tokens, hidden)]
    .map(({ tag, text, raw }) => text ? decodeEntities(raw) : blocks.has(tag) ? ' ' : '')
    .join('').replace(/\s+/gu, ' ').trim();
}

// The page's own content: its main elements, or the body without the site-wide header, menus and footer.
const SITE_PARTS = new Set(['header', 'nav', 'footer', 'aside']);
const textOf = parts => parts.map(({ tag, text, raw }) => text ? decodeEntities(raw) : blocks.has(tag) ? ' ' : '')
  .join('').replace(/\s+/gu, ' ').trim();
export function ownContentText(html) {
  const entry = getParsed(html);
  const live = [...withoutTokens(entry.tokens, hidden)];
  if (!live.some(token => token.tag === 'main' && !token.close)) {
    return textOf([...withoutTokens(entry.tokens, token => hidden(token) || SITE_PARTS.has(token.tag))]);
  }
  let depth = 0;
  const inside = [];
  for (const token of live) {
    if (token.tag === 'main') depth = Math.max(0, depth + (token.close ? -1 : 1));
    else if (depth) inside.push(token);
  }
  return textOf(inside);
}

export function htmlElements(html, tag, { includeInert = false } = {}) {
  const entry = getParsed(html);
  if (includeInert) {
    return [...withoutTokens(entry.tokens, () => false, tag)]
      .filter(token => token.tag === tag && !token.close).map(token => token.attrs);
  }
  if (!entry.liveByTag) {
    const byTag = new Map();
    for (const token of getLive(entry)) {
      if (!token.tag || token.close) continue;
      let list = byTag.get(token.tag);
      if (!list) { list = []; byTag.set(token.tag, list); }
      list.push(token.attrs);
    }
    entry.liveByTag = byTag;
  }
  return [...(entry.liveByTag.get(tag) ?? [])];
}

export function htmlForms(html) {
  const forms = [];
  let form;
  for (const token of without(html, hidden, 'textarea')) {
    if (token.tag === 'form') {
      if (!token.close) { form = { attrs: token.attrs, controls: [] }; forms.push(form); }
      else form = undefined;
    } else if (form && !token.close && ['input', 'select', 'textarea'].includes(token.tag)) {
      form.controls.push({ tag: token.tag, ...token.attrs });
    }
  }
  return forms;
}

export function resolveLink(href, base) {
  try { return href?.trim() ? new URL(href, base).href : null; } catch { return null; }
}

export function anchorTexts(html, base) {
  const live = [...without(html, hidden)];
  const declaredBase = htmlElements(html, 'base').find(attrs => attrs.href)?.href;
  const linkBase = resolveLink(declaredBase, base) ?? base;
  const anchors = [];
  let anchor;
  for (const { tag, attrs, close, raw, text } of live) {
    if (tag === 'a') {
      if (anchor) { anchor.text = normalize(anchor.text); anchors.push(anchor); }
      const href = attrs?.href?.trim();
      anchor = !close && href ? { href, url: resolveLink(href, linkBase), text: '' } : undefined;
    } else if (anchor && text) anchor.text += decodeEntities(raw);
    else if (anchor && blocks.has(tag)) anchor.text += ' ';
  }
  if (anchor) { anchor.text = normalize(anchor.text); anchors.push(anchor); }
  return anchors;
}

export function visitAnchorLinks(html, base, visit) {
  for (const anchor of anchorTexts(html, base)) if (anchor.url) visit(anchor.url, anchor.text, anchor.href);
}

const rel = (attrs, name) => attrs.rel?.toLowerCase().split(/\s+/).includes(name);
export function canonicalLink(html) {
  return htmlElements(html, 'link').find(attrs => rel(attrs, 'canonical'))?.href?.trim() ?? null;
}

export function alternateLinks(html, base) {
  return htmlElements(html, 'link').filter(attrs => rel(attrs, 'alternate') && Object.hasOwn(attrs, 'hreflang'))
    .map(({ hreflang, href }) => ({ hreflang: hreflang.trim(), href: href ?? '', url: resolveLink(href, base) }));
}

export function jsonLdBlocks(html) {
  // Keep the JSON-LD script itself, but exclude scripts inside other inert containers.
  const entry = getParsed(html);
  if (!entry.jsonLdBlocks) {
    const blocks = [];
    let templates = 0;
    for (const { tag, close, attrs, body } of entry.tokens) {
      if (tag === 'template') templates = Math.max(0, templates + (close ? -1 : 1));
      if (!templates && tag === 'script' && attrs?.type?.trim().toLowerCase() === 'application/ld+json') blocks.push(body);
    }
    entry.jsonLdBlocks = blocks;
  }
  return [...entry.jsonLdBlocks];
}

export function metaTags(html) {
  const entry = getParsed(html);
  if (!entry.metaTags) {
    const meta = Object.create(null);
    for (const attrs of htmlElements(html, 'meta')) {
      for (const name of [attrs.name, attrs.property, attrs['http-equiv']]) {
        if (name) (meta[name.trim().toLowerCase()] ??= []).push((attrs.content ?? '').trim());
      }
    }
    entry.metaTags = meta;
  }
  return entry.metaTags;
}

export function titleText(html) {
  const entry = getParsed(html);
  if (entry.titleText === null) {
    const title = getLive(entry).find(token => token.tag === 'title');
    entry.titleText = normalize(decodeEntities(title?.body));
  }
  return entry.titleText;
}

// An outline that goes down more than one level at once (H1, then H3).
export const headingSkip = outline => outline.some(({ level }, i) => i > 0 && level > outline[i - 1].level + 1);

export function headingOutline(html) {
  const headings = [];
  let heading;
  for (const token of without(html, hidden)) {
    if (/^h[1-6]$/.test(token.tag ?? '')) {
      if (heading) { heading.text = normalize(heading.text); headings.push(heading); }
      heading = token.close ? undefined : { level: Number(token.tag[1]), text: '' };
    } else if (heading && token.text) heading.text += decodeEntities(token.raw);
  }
  if (heading) { heading.text = normalize(heading.text); headings.push(heading); }
  return headings;
}

const tick = String.fromCharCode(96);
export function extractAiMarkdown(html) {
  const output = [];
  const lists = [];
  let table = [];
  let row;
  let cell;
  let pre;
  function flushCell() {
    if (row && cell !== undefined) row.push(normalize(cell).replaceAll('|', '\\|'));
    cell = undefined;
  }
  function flushTable() {
    flushCell();
    row = undefined;
    if (!table.length) return;
    const width = table.reduce((max, cells) => Math.max(max, cells.length), 0);
    const format = cells => '| ' + Array.from({ length: width }, (_, i) => cells[i] ?? '').join(' | ') + ' |';
    const header = format(table.shift());
    output.push('\n\n' + [header, format(Array(width).fill('---')), ...table.map(format)].join('\n') + '\n\n');
    table = [];
  }
  function flushCode() {
    let length = 3;
    for (const match of pre.matchAll(new RegExp(tick + '+', 'g'))) length = Math.max(length, match[0].length + 1);
    const fence = tick.repeat(length);
    output.push('\n\n' + fence + '\n' + pre.replace(/^\n|\n$/g, '') + '\n' + fence + '\n\n');
    pre = undefined;
  }
  for (const { tag, close, attrs, text, raw } of without(html, boilerplate)) {
    if (tag === 'pre' && !close) { pre = ''; continue; }
    if (pre !== undefined) {
      if (tag === 'pre' && close) flushCode();
      else if (text) pre += decodeEntities(raw);
      else if (tag === 'br') pre += '\n';
      continue;
    }
    if (tag === 'table' && close) { flushTable(); continue; }
    if (tag === 'tr') {
      flushCell();
      row = close ? undefined : [];
      if (row) table.push(row);
      continue;
    }
    if (row && /^t[dh]$/.test(tag ?? '')) {
      flushCell();
      if (!close) cell = '';
      continue;
    }
    if (cell !== undefined) { if (text) cell += decodeEntities(raw); continue; }
    if (text) output.push(decodeEntities(raw).replace(/\s+/gu, ' '));
    else if (/^h[1-6]$/.test(tag ?? '')) output.push(close ? '\n\n' : '\n\n' + '#'.repeat(Number(tag[1])) + ' ');
    else if (tag === 'ol' || tag === 'ul') {
      if (close) lists.pop();
      else lists.push(tag === 'ul' ? null : Number.parseInt(attrs.start, 10) || 1);
      if (!lists.length) output.push('\n\n');
    } else if (tag === 'li' && !close) {
      const i = lists.length - 1;
      output.push('\n' + '  '.repeat(Math.max(0, i)) + (lists[i] == null ? '- ' : lists[i]++ + '. '));
    } else if (tag === 'br') output.push('\n');
    else if (blocks.has(tag) && tag !== 'li' && tag !== 'table') output.push('\n\n');
  }
  if (pre !== undefined) flushCode();
  flushTable();
  // Keep indentation and blank lines inside fenced code unchanged.
  const fencePattern = new RegExp('^(' + tick + '{3,})\\n[\\s\\S]*?\\n\\1$', 'gm');
  const markdown = output.join('');
  const clean = part => part.replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+\n/g, '\n\n').replace(/\n{3,}/g, '\n\n');
  let cursor = 0;
  const parts = [];
  for (const match of markdown.matchAll(fencePattern)) {
    parts.push(clean(markdown.slice(cursor, match.index)), match[0]);
    cursor = match.index + match[0].length;
  }
  parts.push(clean(markdown.slice(cursor)));
  return parts.join('').trim();
}

const truncate = (value, limit) => {
  const chars = [...value];
  return chars.length <= limit ? value : chars.slice(0, limit - 3).join('') + '...';
};

export function renderContentLoss(rawChars, renderedChars, renderedDomChars) {
  if (!Number.isFinite(renderedChars)) return null;
  if (rawChars < 200 && renderedChars >= 600) return 'csr_dependency';
  if (Number.isFinite(renderedDomChars)) {
    return (renderedDomChars < rawChars * 0.5 || (rawChars >= 600 && renderedChars < 200)) ?
      'rendered_content_collapsed' : null;
  }
  return renderedChars < rawChars * 0.5 ? 'rendered_content_collapsed' : null;
}

export function buildPagePreviews(page, baseUrl) {
  const { html = '' } = page;
  const url = resolveLink(page.url ?? page.final_url ?? page.normalized_url ?? baseUrl, baseUrl) ?? '';
  const meta = metaTags(html);
  const title = titleText(html);
  const description = meta.description?.[0] ?? '';
  const ogTitle = meta['og:title']?.[0] || title;
  const ogDescription = meta['og:description']?.[0] || description;
  const image = resolveLink(meta['og:image']?.[0], url);
  const markdown = [...extractAiMarkdown(html)];
  const notes = [];
  if (markdown.length > 4000) notes.push('[Truncated at 4000 characters]');
  const raw = page.rawChars ?? visibleText(html).length;
  const rendered = page.renderedChars ?? page.rendered_text?.length ?? page.render?.rendered_text?.length;
  const renderedDom = page.rendered_dom_chars ?? page.render?.rendered_dom_chars;
  if (renderContentLoss(raw, rendered, renderedDom)) {
    notes.push('[Raw and rendered content differ substantially]');
  }
  return {
    google_serp: { title: truncate(title, 60), display_url: url, description: truncate(description, 155) },
    naver_serp: { title: truncate(ogTitle, 38), display_url: url, description: truncate(ogDescription, 110), og_image: image },
    og_card: { title: truncate(ogTitle, 45), description: truncate(ogDescription, 80), image, url: resolveLink(meta['og:url']?.[0], url) ?? url },
    ai_markdown: [markdown.slice(0, 4000).join(''), ...notes].filter(Boolean).join('\n\n'),
  };
}
