// The start page's own words for the question writer. An AI engine with only a web search often knows
// nothing about a small business site (it may even find a domain-sale listing) and writes no questions;
// with the page text it can. One page, robots.txt obeyed, same address checks as an audit.
import { crawlSite } from './crawl.mjs';
import { extractAiMarkdown, metaTags, titleText } from './html.mjs';
import { createScope } from './scope.mjs';
import { createTransport } from './transport.mjs';

const LIMIT = 3000;

export async function readSiteText(url, { transport = createTransport({ timeoutMs: 15_000 }), resolve } = {}) {
  try {
    const start = new URL(url);
    const scope = createScope('production', { targetUrl: start, maxPages: 1, concurrency: 1 });
    const { pages } = await crawlSite({ startUrl: start, scope, transport, resolve, maxPages: 1, obeyRobots: true });
    const page = pages[0];
    if (!page?.html || page.status >= 400) return '';
    const description = metaTags(page.html).description?.[0] ?? '';
    return [titleText(page.html), description, extractAiMarkdown(page.html)].filter(Boolean).join('\n').slice(0, LIMIT);
  } catch { return ''; }
}
