# Privacy Policy — optbrew

Last updated: 2026-12-11

**optbrew** is an open-source, local-first search and AI-answer readiness audit tool. The maintainers do not operate any backend server for optbrew and do not collect, store, or sell user telemetry or analytics.

## 1. Data Processed Locally
- **Audit Outputs & Cache:** Audit reports (`report.html`, `report.md`, `fixes.md`, `report.json`) and content-addressed cache entries (`.optbrew/`) are written solely to your local filesystem.
- **Local Repository Scanning:** When `--repo` is enabled, optbrew reads local project files to suggest candidate remediation files. Paths matching `.env*`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*secret*`, or `*credential*` are excluded, and common secret/token patterns are redacted from snippets and error output.
- **Local Owner Search Exports:** Files supplied via `--gsc` or `--naver` are parsed strictly offline on your machine and are never transmitted to any third party.

## 2. Network Requests
- **User-Specified Targets Only:** optbrew sends HTTP/HTTPS requests only to the target site URL (and optional `--vs` competitor URL) explicitly provided by you, bounded by SSRF checks and configured request limits.
- **Optional Local Headless Chrome:** When rendering pages locally, optbrew uses an isolated temporary profile with component updates, WebRTC UDP, WebSocket, and WebTransport disabled. It never reads or reuses your personal browser profiles, cookies, or credentials.

## 3. Claude Directory Plugin vs. Standalone CLI
- **Claude Directory Plugin:** The bundled Claude plugin runs completely without accounts, logins, or API keys and makes no calls to Google CrUX/PSI or external authentication endpoints.
- **Standalone npm CLI (Optional):** Users of the standalone npm CLI who voluntarily run `optbrew key set google` store their Google API key locally in `~/.optbrew/credentials.json` (`0600` permissions on POSIX) and send it solely to `chromeuxreport.googleapis.com` and `pagespeedonline.googleapis.com` via the `X-Goog-Api-Key` HTTP header.

## 4. Contact
For privacy questions or security reports, please open an issue at:
https://github.com/nowwcastle-sudo/optbrew/issues
