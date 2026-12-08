# Search and AI crawler tokens (checked 2026-10-15)

The `plane1_technical` audit checks whether each applicable search or AI-answer crawler can fetch a sampled public page. The robots rules and token matrix are implemented in `src/checks/robots.mjs`. The rows below summarize vendor documentation checked on the date above. Recheck the linked sources before making policy decisions.

| Protocol engine | robots.txt token | Role | Vendor statement (summary) |
| --- | --- | --- | --- |
| `google`, `google_ai` | Googlebot | search | Google's AI features need no extra technical requirement: a page must be indexed and snippet-eligible, and "robots.txt directives for Googlebot is the control for site owners" ([AI features](https://developers.google.com/search/docs/appearance/ai-features)). |
| `naver` | Yeti | search | Naver Search Advisor robots guidance ([robots.txt guide](https://searchadvisor.naver.com/guide/seo-basic-robots)): its robots.txt examples use `User-agent: Yeti`. Read again on 2026-10-15 (HTTP 200, page text sha256 `ff8ddc85c5dd42e0d1133abae6928fb9b42f67f35d1b2c89b40378009571ed49`). |
| `chatgpt` (alias `openai`) | OAI-SearchBot | search | Sites opted out of OAI-SearchBot are not shown in ChatGPT search answers ([OpenAI bots](https://developers.openai.com/api/docs/bots)). |
| `claude` (alias `anthropic`) | Claude-SearchBot | search | Blocking stops indexing for Claude search and may reduce visibility ([Anthropic](https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler)). |
| `perplexity` | PerplexityBot | search | Surfaces and links sites in Perplexity results and is not used for foundation-model training ([Perplexity](https://docs.perplexity.ai/guides/bots)). |

Tokens that are never scored, as the design rule "allowing training bots earns no score" requires. Blocking them is a content-licensing choice, not a failure:

| Token | Role | robots.txt controls it |
| --- | --- | --- |
| GPTBot | OpenAI model training | yes |
| ChatGPT-User | user-initiated visits | OpenAI: robots.txt rules may not apply |
| ClaudeBot | Anthropic model training | yes |
| Claude-User | user-initiated retrieval | yes |
| Perplexity-User | user-initiated fetch | generally ignores robots.txt |
| Google-Extended | Gemini training and grounding | yes; it "does not impact a site's inclusion in Google Search" |

Select the applicable engines with `engines` in the project config. The audit reports
`robots-allow-google`, `robots-allow-naver`, and `robots-allow-ai-search`. The
`technical` check group includes Google access and sitemap discovery. An AI search
block is a P1 finding. Training controls are informational. An access-denied or
rate-limited robots response can leave access unknown, and a server error is
reported as unreachable. See [policies](policies.md) before changing crawler access.
