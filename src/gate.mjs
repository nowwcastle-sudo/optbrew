// The start page is sometimes not the site customers see: a login form for staff, or a bot check that a
// person's browser passes. Auditing that screen measures the screen, not the site, so the report says so.
// Only clear cases count: a site that also shows a small login box beside its content is not a gate.

const BOT_MARKERS = /cupid\.js|ckattempt=|cf[-_]chl|challenge-platform|captcha|bot-?check|verify-human|__cf_bm|sucuri_cloudproxy/i;

function visibleText(html) {
  return String(html ?? '')
    .replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').trim();
}

// page: the crawled start page (raw HTML); rendered: its rendered record, when Chrome ran.
export function detectEntryGate(page, rendered) {
  if (!page?.html) return null;
  const html = page.html;
  const rawText = visibleText(html);
  const links = (html.match(/<a\b[^>]*\bhref=/gi) ?? []).length;
  const scripts = html.match(/<script\b[\s\S]*?<\/script>/gi) ?? [];
  const redirectsByScript = scripts.some(script => /location\.(?:href|replace|assign)|document\.cookie/.test(script));
  if (rawText.length < 80 && links === 0 && (BOT_MARKERS.test(html) || (redirectsByScript && /document\.cookie/.test(html)))) {
    return { kind: 'bot_check', url: page.url };
  }
  const renderedText = String(rendered?.rendered_text ?? rawText).replace(/\s+/g, ' ').trim();
  const renderedLinks = rendered?.rendered_links?.length ?? links;
  const passwords = rendered?.password_inputs ?? (html.match(/<input\b[^>]*type\s*=\s*["']?password/gi) ?? []).length;
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.replace(/\s+/g, ' ').trim().slice(0, 80);
  if (passwords > 0 && renderedText.length < 600 && renderedLinks < 15) return { kind: 'login', url: page.url, ...(title && { title }) };
  return null;
}
