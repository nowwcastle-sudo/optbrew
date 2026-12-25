# Quick check without the command-line tool

Use this when the optbrew command-line tool is not on this computer. Do the checks yourself with the page-reading or shell tools you already have, give the operator a result in the same turn, and never stop at "the tool is missing". The result is a quick check: it has no score, no rendered (JavaScript) view, no speed measurement and no saved report to compare later. Say so in the result.

## Limits

- Public pages of the site the operator named only. Never private, loopback or internal addresses.
- At most 12 pages and 40 requests in total, one request at a time.
- Read `/robots.txt` first. Do not open paths it disallows for all user agents.
- If a page shows a captcha, a "checking your browser" or access-denied wall, a waiting room or a login page, stop that page, write "could not check: the site blocks automated reading", and never try to get around it.
- Never submit forms, sign in, buy or send messages.

## Steps

1. **Start page.** Open the address. Note the final address after any redirect, the status, and whether it is a block page (see Limits).
2. **robots.txt.** Note whether it blocks everyone (`Disallow: /` under `User-agent: *`), Googlebot, Yeti (Naver) or the AI search tokens in [crawler tokens](ai-crawlers.md). Note any `Sitemap:` lines.
3. **Sitemap.** Open the sitemap from robots.txt, or `/sitemap.xml`. Note whether it exists and roughly how many addresses it lists.
4. **Pick the pages.** From the start page's menu and the sitemap choose up to 10 pages that matter to the operator's goal: home, services or products, prices, about, contact, booking, and the newest notice or blog post.
5. **Check each page** and keep the exact text you saw:
   - Status. An error (404, 500) on a page that the menu or sitemap lists is the most urgent finding.
   - `noindex` in a robots meta tag or an `X-Robots-Tag` header. On a page the operator wants found this is urgent; on a cart, login or thank-you page it is normal.
   - Canonical link: missing is minor; pointing to another page or to an error is a real problem.
   - Title: present, specific to the page, not the same on every page.
   - Meta description: present and specific.
   - At least one main heading (h1). Several h1 are fine.
   - `nosnippet` or `max-snippet:0` in the robots meta tag or header: search and AI answers then cannot quote the page.
   - Viewport meta tag with `width=device-width`. `user-scalable=no` or `maximum-scale` below 2 blocks zoom (minor). No viewport is fine when the page names a separate mobile site with `<link rel="alternate" media="...">`.
   - `<html lang>` matches the page language (`ko` for a Korean page).
   - On blog posts and notices with Article structured data: `datePublished` and `dateModified` are present and in date form.
   - Images without any `alt` attribute (minor; `alt=""` on decorative images is correct).
   - On home and contact pages: a visible way to reach the business (phone link, e-mail link, form, booking or map link) and that its link target opens.
   - Up to 5 internal links per page that point to main pages: do they open?
6. **Content review** for home, the main service or product page and the contact page. For each, judge with an exact quote from the page:
   - Does it answer what a visitor asks first (what, where, price or how to ask)?
   - Are claims (numbers, awards, "best") backed by something concrete?
   - Are dates, prices, hours and notices current? Compare with today's date and with facts the operator confirmed.
   - Can a reader see who runs the site and where the information comes from?
   Never invent or paraphrase a quote. If the page gives no evidence, say "not shown".

## Result

Use the plain-words format of the skill: one sentence on what most needs fixing, at most three fixes with page, what a visitor or search engine sees now and why it matters. Then one line "Quick check: N pages, no score." and the list of what was not checked: rendered JavaScript content, speed, pages beyond the sample, before/after comparison. End with one sentence that the full optbrew command-line tool adds those, and that step 2 of "Get started" on the optbrew repository front page adds it in one line.
