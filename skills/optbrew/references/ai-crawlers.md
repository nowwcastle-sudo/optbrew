# Search, AI-Answer & Agentic Discovery Matrix

## Scored Search & AI-Answer Crawlers (`plane1_technical`)

| Engine Key | `robots.txt` Token | Check ID & Severity | Deterministic Rule |
| --- | --- | --- | --- |
| `google` | `Googlebot` | `robots-allow-google` (`P0`) | Indexable pages and required same-origin CSS/JS must remain fetchable; `5xx` robots acts as block. |
| `naver` | `Yeti` | `robots-allow-naver` (`P0`) | Required when `naver` engine is active (`ko` locale); blocks on page or required CSS/JS fail `P0`. |
| `ai` (OpenAI) | `OAI-SearchBot` | `robots-allow-ai-search` (`P1`) | Controls ChatGPT search citation eligibility; `Disallow` triggers `P1` policy review finding. |
| `ai` (Anthropic) | `Claude-SearchBot` | `robots-allow-ai-search` (`P1`) | Controls Claude search indexing and citation visibility; `Disallow` triggers `P1` finding. |
| `ai` (Perplexity) | `PerplexityBot` | `robots-allow-ai-search` (`P1`) | Controls Perplexity answer surfacing and linking (distinct from foundation-model training). |

## Unscored Training & User-Fetch Tokens (`info` Only)

| `robots.txt` Token | Vendor Role | `robots.txt` Scope & Scoring Boundary |
| --- | --- | --- |
| `GPTBot` | OpenAI model training | Honored by vendor; blocking is a licensing choice and deducts `0` points. |
| `ChatGPT-User` | User-prompted fetch | Vendor notes `robots.txt` rules may not apply to user-initiated visits; unscored. |
| `ClaudeBot` | Anthropic model training | Honored by vendor; blocking deducts `0` points. |
| `Claude-User` | User-prompted retrieval | Honored by vendor; unscored informational token. |
| `Perplexity-User` | User-prompted fetch | Generally ignores `robots.txt` for direct user requests; unscored. |
| `Google-Extended` | Gemini training & grounding | Controls training/grounding opt-out without removing pages from Google Search; unscored. |

## 2026 Agentic Web Discovery Checks (`--only agentic`)

| Check ID | Endpoint / Markup | Absent (`404`) Verdict | Present (`200`) Validation Invariant |
| --- | --- | --- | --- |
| `llms-txt-valid` | `/llms.txt` | `not_applicable` (`0` penalty) | Reject HTML soft-404 responses; require `>= 50` UTF-8 bytes, `# H1` heading, and Markdown `[label](path)` links. |
| `ard-catalog-valid` | `/.well-known/ai-catalog.json` or `ard.json` | `not_applicable` (`0` penalty) | Require valid JSON object with non-empty metadata (`name`/`version`/`issuer`) and resource/endpoint descriptors. |
| `rss-feed-discoverable` | `<link rel="alternate" type="application/rss+xml\|application/atom+xml">` | `not_applicable` (`0` penalty) | When feed `<link>` is declared on home HTML, `href` must resolve to a valid public feed address. |

## Counter-Slop Guardrails

- ❌ Treat `Disallow: /` for `GPTBot` or `Google-Extended` as an SEO defect -> ✅ Score only search/citation tokens (`Googlebot`, `Yeti`, `OAI-SearchBot`, `Claude-SearchBot`, `PerplexityBot`).
- ❌ Penalize clean brochure or static sites lacking `/llms.txt` or `ai-catalog.json` -> ✅ Emit `not_applicable` (`applicable: false`) on `404` so `plane1_technical` stays `100`.
- ❌ Assume vendor crawler policy is permanent -> ✅ Re-verify official vendor crawler docs with check date before advising `robots.txt` policy edits; see [policies](policies.md).
