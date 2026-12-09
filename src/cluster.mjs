import { sha256 } from './cas.mjs';

const id = /^(?:\d+|\d{4}-\d{1,2}-\d{1,2}|[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12})$/i;
const slug = /^[\p{L}\p{N}]+(?:[-_][\p{L}\p{N}]+)+$/u;

export function urlRoutePattern(pathname) {
  return pathname.split('/').map((segment, index) => {
    let decoded = segment;
    try { decoded = decodeURIComponent(segment); } catch {}
    if (id.test(decoded)) return ':id';
    if (index > 1 && slug.test(decoded)) return ':slug';
    return segment;
  }).join('/');
}

const structural = new Set(['header', 'main', 'article', 'nav', 'aside', 'section', 'form', 'footer']);
const voidTags = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const tokenHashes = new Map();

function hashToken(token) {
  if (tokenHashes.has(token)) return tokenHashes.get(token);
  const bits = BigInt('0x' + sha256(token).slice(0, 16));
  if (tokenHashes.size < 4096) tokenHashes.set(token, bits);
  return bits;
}

export function domSimHash(html = '') {
  const live = html.replace(/<!--[\s\S]*?(?:-->|$)|<(script|style|template|textarea|noscript)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '');
  const weights = new Int32Array(64);
  const parents = [];
  let count = 0;
  function add(token, weight) {
    let bits = hashToken(token);
    for (let i = 0; i < 64; i++, bits >>= 1n) weights[i] += bits & 1n ? weight : -weight;
  }
  for (const match of live.matchAll(/<(\/?)([a-z][\w:-]*)(?=[\s/>])((?:[^>"']|"[^"]*"|'[^']*')*)>/gi)) {
    const [, closing, name, attrs] = match;
    const tag = name.toLowerCase();
    if (closing) {
      const index = parents.lastIndexOf(tag);
      if (index >= 0) parents.length = index;
      continue;
    }
    if (++count > 200) break;
    add(tag, structural.has(tag) ? 3 : 1);
    if (parents.length) add(parents.at(-1) + '>' + tag, 2);
    for (const attr of attrs.matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
      if (!/^(?:class|id)$/i.test(attr[1])) continue;
      const hints = (attr[2] ?? attr[3] ?? attr[4] ?? '').toLowerCase().split(/\s+/).slice(0, 6);
      for (const hint of hints) {
        if (/^[a-z][a-z_-]{1,39}$/.test(hint)) add(tag + '.' + hint, 1);
      }
    }
    if (!voidTags.has(tag) && !attrs.endsWith('/')) parents.push(tag);
  }
  let result = 0n;
  for (let i = 0; i < 64; i++) if (weights[i] > 0) result |= 1n << BigInt(i);
  return result;
}

export function hammingDistance(a, b) {
  let differing = BigInt.asUintN(64, a ^ b);
  let count = 0;
  while (differing) {
    differing &= differing - 1n;
    count++;
  }
  return count;
}

export function clusterPages(pages) {
  const entries = pages.map(page => {
    const url = page.url ?? page.final_url ?? page.normalized_url;
    return { page, url, pattern: urlRoutePattern(new URL(url).pathname), hash: domSimHash(page.html ?? '') };
  });
  const parents = entries.map((_, index) => index);
  function root(index) {
    while (parents[index] !== index) {
      parents[index] = parents[parents[index]];
      index = parents[index];
    }
    return index;
  }
  for (let i = 0; i < entries.length; i++) {
    for (let j = 0; j < i; j++) {
      const a = entries[i];
      const b = entries[j];
      if (a.pattern === b.pattern || (a.hash && b.hash && hammingDistance(a.hash, b.hash) <= 6)) {
        parents[root(i)] = root(j);
      }
    }
  }
  const groups = new Map();
  for (const [index, entry] of entries.entries()) {
    const parent = root(index);
    if (!groups.has(parent)) groups.set(parent, []);
    groups.get(parent).push(entry);
  }
  return [...groups.values()].map(group => {
    const exemplar = group[0];
    const pattern = group.map(entry => entry.pattern).sort()[0];
    const template_id = 'c' + sha256(pattern).slice(0, 8);
    return { template_id, cluster_id: template_id, pattern, exemplar_url: exemplar.url, count: group.length,
      pages: group.map(entry => entry.page) };
  });
}
