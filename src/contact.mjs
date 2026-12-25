import { contactPathPattern, contactSignals } from './checks/content-meta.mjs';
import { isHtml } from './checks/crawl-index.mjs';

// How many checked pages offer each way to get in touch, whether the start page does, and which
// customer-looking pages (inquiry, booking) are kept out of search. Observed facts only; no score.
export function contactPathsOf(pages = [], exclusions = []) {
  const html = pages.filter(page => page?.html && isHtml(page) && (page.status ?? 200) < 400);
  const counts = { phone: 0, inquiry: 0, form: 0 };
  let start = [];
  for (const [index, page] of html.entries()) {
    const kinds = contactSignals(page.html, page.url);
    for (const kind of kinds) counts[kind] += 1;
    if (index === 0) start = [...kinds];
  }
  const hidden = (exclusions ?? []).filter(url => {
    try { const { pathname } = new URL(url); return contactPathPattern.test(decodeURIComponent(pathname)) || /\/(?:inquiry|contact|booking|reservation|order)\b/i.test(pathname); }
    catch { return false; }
  });
  return { pages: html.length, counts, start_page: start, hidden_from_search: [...new Set(hidden.map(url => { try { return new URL(url).pathname; } catch { return url; } }))] };
}
