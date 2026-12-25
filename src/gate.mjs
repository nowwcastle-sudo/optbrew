// The start page is sometimes not the site customers see: a login form for staff, or a bot check that a
// person's browser passes. Auditing that screen measures the screen, not the site, so the report says so.
// Only clear cases count: a site that also shows a small login box beside its content is not a gate.

import { htmlElements, scriptElements, titleText, visibleText } from './html.mjs';

const BOT_MARKERS = /cupid\.js|ckattempt=|cf[-_]chl|challenge-platform|captcha|bot-?check|verify-human|__cf_bm|sucuri_cloudproxy/i;

// page: the crawled start page (raw HTML); rendered: its rendered record, when Chrome ran.
export function detectEntryGate(page, rendered) {
  if (!page?.html) return null;
  const html = page.html;
  const rawText = visibleText(html);
  const links = htmlElements(html, 'a').filter(anchor => anchor.href !== undefined).length;
  const scripts = scriptElements(html).map(script => script.body);
  const redirectsByScript = scripts.some(script => /location\.(?:href|replace|assign)|document\.cookie/.test(script));
  if (rawText.length < 80 && links === 0 && (BOT_MARKERS.test(html) || (redirectsByScript && /document\.cookie/.test(html)))) {
    return { kind: 'bot_check', url: page.url };
  }
  const renderedText = String(rendered?.rendered_text ?? rawText).replace(/\s+/g, ' ').trim();
  const renderedLinks = rendered?.rendered_links?.length ?? links;
  const passwords = rendered?.password_inputs ?? htmlElements(html, 'input').filter(input => input.type?.trim().toLowerCase() === 'password').length;
  const title = titleText(html).slice(0, 80);
  if (passwords > 0 && renderedText.length < 600 && renderedLinks < 15) return { kind: 'login', url: page.url, ...(title && { title }) };
  return null;
}
