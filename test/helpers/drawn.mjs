// A browser render that shows each page as its HTML was served: what a site without page-building scripts draws.
export function drawnAsServed(pages) {
  return { available: true, reason: null, rendered: pages.filter(page => page.html).map(page => {
    const url = page.url ?? page.final_url ?? page.normalized_url;
    const rendered_links = [...page.html.matchAll(/<a\b[^>]*?\bhref=["']?([^"' >]+)/gi)].flatMap(match => {
      try { const href = new URL(match[1], url).href; return /^https?:/.test(href) ? [href] : []; } catch { return []; }
    });
    return { url, rendered_html: page.html, rendered_links };
  }) };
}
