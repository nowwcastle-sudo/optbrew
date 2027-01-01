import { normalizeUrl, parseRobots } from '../crawl.mjs';
import { htmlElements } from '../html.mjs';
import { fetchScoped } from '../transport.mjs';
import { pageUrl } from './crawl-index.mjs';

const FEED_TYPES = new Set(['application/rss+xml', 'application/atom+xml']);
const META_KEYS = ['name', 'version', 'schema_version', 'issuer', 'provider', 'title'];
const DESCRIPTOR_KEYS = ['resources', 'endpoints', 'agents', 'tools', 'documents', 'feeds', 'capabilities', 'services'];

const notApplicable = (check_id, url, normalized_url) => ({
  check_id, url, normalized_url, status: 'not_applicable', reason: 'not_applicable', applicable: false,
});

function isHtmlPayload(headers, body) {
  const raw = Array.isArray(headers?.['content-type']) ? headers['content-type'][0] : headers?.['content-type'];
  const mime = String(raw ?? '').split(';')[0].trim().toLowerCase();
  return mime === 'text/html' || mime === 'application/xhtml+xml' || /^\s*<(?:!doctype\s+html|html|head|body)\b/i.test(body);
}

export async function probeAgenticResources({
  startUrl, scope, transport, resolve, staticPreview = false, robots, obeyRobots = true,
  wantLlms = true, wantCatalog = true,
} = {}) {
  if (!startUrl || !transport) return null;
  let origin;
  try { origin = new URL(startUrl).origin; } catch { return null; }
  const allows = !staticPreview && obeyRobots && typeof robots?.text === 'string'
    ? parseRobots(robots.text, '*').allows : () => true;
  async function fetchPath(pathname) {
    let target;
    try { target = new URL(pathname, origin); } catch { return null; }
    if (!allows(target) || (staticPreview && pathname !== '/llms.txt')) return null;
    try {
      const res = staticPreview
        ? await transport.request(target, { address: '127.0.0.1', family: 4 })
        : await fetchScoped({ url: target, scope, transport, resolve });
      return res.decoded_encoding === false ? null : { path: pathname, status: res.status, headers: res.headers, body: res.body.toString('utf8') };
    } catch { return null; }
  }
  const llmsTxt = wantLlms ? await fetchPath('/llms.txt') : null;
  const primary = wantCatalog && !staticPreview ? await fetchPath('/.well-known/ai-catalog.json') : null;
  const catalog = wantCatalog && !staticPreview ? (primary?.status === 200 ? primary : await fetchPath('/.well-known/ard.json')) : null;
  return { llmsTxt, catalog };
}

function validCatalogSchema(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  if (!META_KEYS.some(key => typeof data[key] === 'string' && data[key].trim().length > 0)) return false;
  if (typeof data.llms_txt === 'string' && data.llms_txt.trim().length > 0) return true;
  return DESCRIPTOR_KEYS.some(key => Array.isArray(data[key]) ? data[key].length > 0
    : Boolean(data[key] && typeof data[key] === 'object' && Object.keys(data[key]).length > 0));
}

export function agenticChecks({ pages = [], startUrl, enabled = () => true, agentic = null } = {}) {
  const first = pages[0];
  const rawUrl = (first && pageUrl(first)) ?? startUrl;
  if (!rawUrl) return [];
  let normalized_url;
  try { normalized_url = first?.normalized_url ?? normalizeUrl(rawUrl); } catch { return []; }
  const url = first ? pageUrl(first) : normalized_url;
  const out = [];
  if (enabled('llms-txt-valid')) {
    const llms = agentic?.llmsTxt;
    if (!llms || llms.status !== 200) out.push(notApplicable('llms-txt-valid', url, normalized_url));
    else if (isHtmlPayload(llms.headers, llms.body)) {
      const sameShell = Boolean(first?.html && llms.body === first.html && !/\b404\b|not\s+found|페이지를\s*찾을\s*수\s*없/i.test(llms.body));
      out.push(sameShell ? notApplicable('llms-txt-valid', url, normalized_url)
        : { check_id: 'llms-txt-valid', url, normalized_url, status: 'fail', reason: 'llms_txt_html_soft_404', evidence: { path: '/llms.txt' } });
    } else {
      const text = String(llms.body ?? '').replace(/^\uFEFF/, '').trim();
      const valid = text.length >= 50 && !text.includes('\0') && /^#\s+\S+/m.test(text) && /\[[^\]\r\n]+\]\((?:https?:\/\/|\/)[^)\s]+\)/.test(text);
      out.push(valid ? { check_id: 'llms-txt-valid', url, normalized_url, status: 'pass', evidence: { path: '/llms.txt' } }
        : { check_id: 'llms-txt-valid', url, normalized_url, status: 'fail', reason: 'llms_txt_invalid_structure', evidence: { path: '/llms.txt' } });
    }
  }
  if (enabled('ard-catalog-valid')) {
    const cat = agentic?.catalog;
    if (!cat || cat.status !== 200 || isHtmlPayload(cat.headers, cat.body)) out.push(notApplicable('ard-catalog-valid', url, normalized_url));
    else {
      let parsed;
      try { parsed = JSON.parse(String(cat.body ?? '').replace(/^\uFEFF/, '')); } catch { parsed = undefined; }
      const reason = parsed === undefined ? 'ard_catalog_invalid_json' : validCatalogSchema(parsed) ? null : 'ard_catalog_invalid_schema';
      out.push(reason ? { check_id: 'ard-catalog-valid', url, normalized_url, status: 'fail', reason, evidence: { path: cat.path } }
        : { check_id: 'ard-catalog-valid', url, normalized_url, status: 'pass', evidence: { path: cat.path } });
    }
  }
  if (enabled('rss-feed-discoverable')) {
    const feeds = first?.html ? htmlElements(first.html, 'link').filter(el =>
      String(el.rel ?? '').toLowerCase().split(/\s+/).includes('alternate') &&
      FEED_TYPES.has(String(el.type ?? '').split(';')[0].trim().toLowerCase())) : [];
    const resolved = feeds.map(el => {
      const raw = String(el.href ?? '').trim();
      if (!raw || raw.startsWith('#')) return null;
      try { const u = new URL(raw, url); return ['http:', 'https:'].includes(u.protocol) ? u.href : null; } catch { return null; }
    });
    out.push(!feeds.length ? notApplicable('rss-feed-discoverable', url, normalized_url)
      : resolved.every(Boolean) ? { check_id: 'rss-feed-discoverable', url, normalized_url, status: 'pass', evidence: { feed_url: resolved[0] } }
        : { check_id: 'rss-feed-discoverable', url, normalized_url, status: 'fail', reason: 'rss_feed_link_invalid' });
  }
  return out;
}
