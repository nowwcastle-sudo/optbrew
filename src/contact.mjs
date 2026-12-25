import { contactPathPattern, contactSignals } from './checks/content-meta.mjs';
import { isHtml } from './checks/crawl-index.mjs';
import { scriptShell } from './checks/page-context.mjs';

// How many checked pages offer each way to get in touch, whether the start page does, and which
// customer-looking pages (inquiry, booking) are kept out of search. Observed facts only; no score.
// A visitor sees what the browser drew: a site built by scripts sends an empty shell, and its phone links appear only
// once drawn. A drawn page counts what the drawing shows too. A script shell nobody drew shows nothing either way, so
// its count is not evidence that the site has no way in (unseen_pages says how many such pages there were).
export function contactPathsOf(pages = [], exclusions = [], rendered = null) {
  const html = pages.filter(page => page?.html && isHtml(page) && (page.status ?? 200) < 400);
  const drawn = new Map([...(rendered?.rendered ?? []), ...(rendered?.ai_rendered ?? [])]
    .filter(row => row?.url && typeof row.rendered_html === 'string').map(row => [row.url, row.rendered_html]));
  const counts = { phone: 0, inquiry: 0, form: 0 };
  let start = [];
  let unseen = 0;
  for (const [index, page] of html.entries()) {
    const picture = drawn.get(page.url) ?? drawn.get(page.final_url) ?? drawn.get(page.normalized_url);
    const kinds = new Set([...contactSignals(page.html, page.url), ...(picture ? contactSignals(picture, page.url) : [])]);
    if (!picture && scriptShell(page)) unseen += 1;
    for (const kind of kinds) counts[kind] += 1;
    if (index === 0) start = [...kinds];
  }
  const hidden = (exclusions ?? []).filter(url => {
    try { const { pathname } = new URL(url); return contactPathPattern.test(decodeURIComponent(pathname)) || /\/(?:inquiry|contact|booking|reservation|order)\b/i.test(pathname); }
    catch { return false; }
  });
  return { pages: html.length, counts, start_page: start, ...(unseen ? { unseen_pages: unseen } : {}), hidden_from_search: [...new Set(hidden.map(url => { try { return new URL(url).pathname; } catch { return url; } }))] };
}
