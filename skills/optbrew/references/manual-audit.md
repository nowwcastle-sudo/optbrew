# Zero-CLI Manual Quick Check Protocol

## Hard Execution Limits

| Boundary | Invariant |
| --- | --- |
| Trigger condition | Run only when neither `optbrew` on `PATH` nor bundled `bin/optbrew.mjs` exists on host. |
| Network scope | Public pages of operator-named site only; forbid loopback, private IPv4/IPv6, link-local, or internal hosts. |
| Request budget | `<= 12` pages and `<= 40` total HTTP requests, strictly sequential (`concurrency = 1`). |
| `robots.txt` gate | Read `/robots.txt` first; skip paths disallowed for `*`. |
| Anti-bot & auth walls | On captcha, challenge screen, waiting room, or login gate: stop immediately and report `could not check: automated reading blocked`. |
| Mutation ban | Zero form submissions, zero sign-ins, zero purchases, zero message sends. |

## Sequential Inspection Checklist

1. **Entry URL**: Record final redirect target, HTTP status, protocol (`tls` vs plain), and absence of bot/login gates.
2. **`/robots.txt`**: Check `Disallow` rules for `*`, `Googlebot`, `Yeti`, and AI search tokens in [crawler tokens](ai-crawlers.md); record `Sitemap:` lines.
3. **Sitemap**: Read declared sitemap or `/sitemap.xml`; record status, XML validity, URL count, and `lastmod` diversity.
4. **Goal Sample (`<= 10` pages)**: Select home, core service/product, pricing, about, contact/booking, and newest notice/article.
5. **Per-Page Technical Signals**:
   - HTTP `4xx`/`5xx` on menu or sitemap routes (`P0`).
   - `noindex` in `<meta name="robots">` or `X-Robots-Tag` on public landing routes (`P0`; normal on login/cart/thank-you).
   - `rel="canonical"` presence, self-or-intended target consistency, and `200` reachability (`P1`).
   - Distinct `<title>` and page-specific `<meta name="description">` without `>= 3x` keyword stuffing (`P1`).
   - Visible `<h1>` presence, logical heading hierarchy, `<html lang>` match, and `<meta name="viewport" content="width=device-width...">`.
   - Absence of `nosnippet` / `max-snippet:0`, valid ISO 8601 `Article` dates (`datePublished`, `dateModified`), meaningful `<img alt>`, and working contact/conversion links.
6. **Quote-Verified Content Check (Home, Service/Product, Contact)**:
   - Verify direct answer in opening lines, concrete backing for numeric/ranking claims, current dates/hours/prices vs today, and clear publisher identity.
   - Cite exact verbatim quotes from observed text; write `not shown` when absent (never paraphrase or invent quotes).

## Output Contract

- Lead with 1 plain-language sentence naming the top issue, followed by `<= 3` prioritized fixes (`page`, `observed defect`, `visitor/search impact`).
- Append literal disclosure: `Quick check: N pages, no score. Unchecked: rendered JS DOM, Lab/Field CWV, full crawl, and saved diff baseline.`
- Close with 1 sentence noting that the full `optbrew` CLI adds headless Chrome rendering, 3-plane scoring, and `report.html`.
