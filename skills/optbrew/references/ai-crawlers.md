# Search and AI crawler tokens (checked 2026-10-15)

The `plane1_technical` audit checks whether each applicable search or AI-answer crawler can fetch a sampled public page. The robots rules and token matrix are implemented in the optbrew audit engine. The rows below summarize vendor documentation checked on the date above. Recheck official vendor documentation before making policy decisions.

| Protocol engine | robots.txt token | Role | Vendor statement (summary) |
| --- | --- | --- | --- |
| `google`, `google_ai` | Googlebot | search | Google's AI features need no extra technical requirement: a page must be indexed and snippet-eligible, and robots directives for Googlebot are the control for site owners (Google Search Central AI features documentation). |
| `naver` | Yeti | search | Naver Search Advisor robots guidance uses `User-agent: Yeti` in its examples (Naver Search Advisor robots guide, checked 2026-10-15). |
| `chatgpt` (alias `openai`) | OAI-SearchBot | search | Sites opted out of OAI-SearchBot are not shown in ChatGPT search answers (OpenAI crawlers documentation). |
| `claude` (alias `anthropic`) | Claude-SearchBot | search | Blocking stops indexing for Claude search and may reduce visibility (Anthropic crawler documentation). |
| `perplexity` | PerplexityBot | search | Surfaces and links sites in Perplexity results and is not used for foundation-model training (Perplexity bots documentation). |

Tokens that are never scored, as the design rule "allowing training bots earns no score" requires. Blocking them is a content-licensing choice, not a failure:

| Token | Role | robots.txt controls it |
| --- | --- | --- |
| GPTBot | OpenAI model training | yes |
| ChatGPT-User | user-initiated visits | OpenAI: robots rules may not apply |
| ClaudeBot | Anthropic model training | yes |
| Claude-User | user-initiated retrieval | yes |
| Perplexity-User | user-initiated fetch | generally ignores robots directives |
| Google-Extended | Gemini training and grounding | yes; does not impact inclusion in Google Search |

Select the applicable engines with `engines` in the project config. The audit reports
`robots-allow-google`, `robots-allow-naver`, and `robots-allow-ai-search`. The
`technical` check group includes Google access and sitemap discovery. An AI search
block is a P1 finding. Training controls are informational. An access-denied or
rate-limited robots response can leave access unknown, and a server error is
reported as unreachable. See [policies](policies.md) before changing crawler access.
