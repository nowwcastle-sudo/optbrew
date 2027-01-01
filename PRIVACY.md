# Privacy Policy — optbrew

Last updated: 2026-12-30

Optbrew is an open-source, local-first website audit, customer journey and performance tool. Audits and manual imports require no accounts. The maintainers do not operate a centralized database of customer metrics or sell user data.

## Local data
Audit reports, imported aggregates, and content-addressed cache records are stored on the user's device. The operator selects the output directory and controls retention and deletion. Shareable reports omit raw provider identifiers and unnecessary source details. Local repository scanning excludes sensitive file patterns and redacts recognized secret patterns. Repository edits require explicit approval. Owner-provided files (`--gsc`, `--naver`, `performance --import`) are parsed locally and are not uploaded by Optbrew.

## Network requests
Audit requests go to the explicitly chosen target and optional isolated competitor under request and security limits. Local rendering uses an isolated temporary profile, not personal browser sessions. Optional standalone field data uses an environment-supplied Google API key (`OPTBREW_GOOGLE_API_KEY` or `GOOGLE_API_KEY`) for CrUX or PageSpeed Insights; no API key is stored on disk.

## AI checks you turn on
The content check (`--ai`, or the review inside an agent session) and the citation check (`cite`) run only when you ask for them. The content check sends text from the checked pages to the AI tool you choose: your signed-in `claude` or `codex` command, or the Anthropic API with your own key. The citation check sends your questions, the site address and, when it writes the questions for you, text from the site's pages to the tools it uses (`claude`, `codex`, or the Anthropic API), which search the web to answer. That provider receives the text under its own terms, privacy policy and retention; optbrew's maintainers receive none of it. Leave these checks off to send nothing to an AI provider.

## Directory skill
The directory skill contains instructions and references without shared customer accounts or private access details. Optional standalone connection and any separately chosen host service have their own explicit authorization.

## Contact
Project issues: https://github.com/nowwcastle-sudo/optbrew/issues . Never attach credentials or private data to a public issue; use an agreed private channel for sensitive disclosures.
