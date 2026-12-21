# Read-only direct Google performance

The CLI requests one Google report scope at a time through a user-approved Desktop OAuth client. Use a Google Cloud project you control, with the relevant Search Console API or Analytics Data API enabled and the application's OAuth consent configuration approved for the account. Google requires the account owner to approve access in a browser. See [Google Desktop OAuth](https://developers.google.com/identity/protocols/oauth2/native-app).

Download the **Desktop** OAuth client JSON using the authorized Google Cloud console. Keep it outside the source repository, never paste it into a chat or report, and never commit or share it. The CLI reads the explicitly selected local file, uses the fixed Google authorization and token endpoints and a local loopback callback with PKCE. Access is online-only; the token remains in process memory for the single bounded report. No refresh token is persisted and no provider writes are implemented. If Google rejects the application, fix the app approval with the project owner, not a broader or borrowed scope.

Choose the exact property with a separate binding file. Example only:

    {"provider":"google-search-console","property":"sc-domain:example.test","account":"my-account","asset":"my-site","timezone":"America/Los_Angeles"}

For Google Analytics use provider "google-analytics", the exact "properties/123..." identifier, and the property's actual reporting timezone. Account and asset are local pseudonymous grouping labels, not credentials or proof of ownership. The CLI limits its use to the selected property even if the authorized Google account sees other properties.

    optbrew performance --google binding.json --oauth-client desktop-client.json --start 2026-12-01 --end 2026-12-07 --out report --lang ko

Read the displayed property, scope and dates; type READ to continue only when they match, then open the Google consent link and approve in the browser on the same computer. The local listener expires after five minutes; denied or wider scopes fail closed. Do not copy browser authorization codes or tokens into the terminal. A successful API read produces a performance HTML with API provenance, the date and coverage limitations. Add an approved aggregate export with --import if useful; differing source definitions are not merged. No credential or provider account ID is shown in the shareable report.

This implementation supports operator-owned Desktop client configuration. A managed novice-friendly OAuth application, approval of actual property access, and verification against real provider responses remain separate release requirements; fixture tests do not establish live authorization.
