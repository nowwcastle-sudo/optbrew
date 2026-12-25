# Read-only Google performance connections

Optbrew's intended public flow is **website URL → Google account selection and consent → matching properties → explicit scope approval → local report**. A public dedicated OAuth app is in preparation. General operators should not need to create their own Google Cloud project or distribute OAuth credentials. The public CLI entry will omit --oauth-client and use a release-maintained approved native client identity only. Until the public app passes verification, this route stops before authorization and explains the offline export alternative. The developer test path remains explicit.

## Developer testing (not the public onboarding flow)

Use a maintainer-approved Desktop OAuth client in a private test configuration. Keep the downloaded JSON outside the repository and never paste it into a chat, report, or public issue. Google requires the account owner to approve access themselves in a browser on the same computer. The local callback uses PKCE and a one-time state value. No refresh credential or token file is persisted; each process reads one exact scope.

    optbrew performance --site https://example.com/ --provider gsc --oauth-client <private-test-client.json> --start 2026-12-01 --end 2026-12-07 --out report --lang ko

    optbrew performance --site https://example.com/ --provider ga4 --oauth-client <private-test-client.json> --start 2026-12-01 --end 2026-12-07 --out report-ga4 --lang ko

Choose the matching account, then approve metadata discovery. Select a displayed property or verified GA4 web stream. Confirm the exact property, dates, time zone and scope. Domain property totals include subdomains and schemes; URL-prefix totals have their own scope. GA4 uses a verified web stream. A root selection reports matching host activity; an exact configured directory-page selection reports only that page, excluding descendants. It does not combine aliases, streams or sites. Host-filtered sessions are not unique visitors and do not prove actual inquiries or orders. Key-event totals are reference-only.

GA4 live reads require a verified web stream selected in this flow. For a non-root stream, enter the canonical configured directory URL, including its final slash. Its scheme, host and path must match the stream configuration. The report is scoped to the verified host, stream ID and exact case-sensitive page path; it does not show entry-page or full-directory totals. A binding file or property ID cannot substitute for GA4 stream verification. If you cannot confirm a matching stream, import an official aggregate export for offline reporting; this does not test OAuth or prove a live connection. No third-party property is selected automatically.

If the account lacks property rights, verify the correct Google account and existing property access. If GA4 lacks a matching web data stream or has no measurements, report unavailability; do not silently create streams, install tracking, change permissions, or invent zero metrics. Naver Search Advisor remains a manual source: use the user's displayed actual period and official export or transcribed aggregate; a site API request is not an analytics report.

## Public app verification gates

Before public publication, the maintainer must select an appropriate project homepage and privacy-policy origin that they can verify and control; make the public support/contact information suitable for users; request only the two required read-only scopes; test the full browser consent, site selection and result flow with approved real properties; and confirm the package's configured distribution path. No private developer JSON, token, test account list, internal site report or raw analytics appears in distributed files. Public consent verification and production publication require approval and evidence of completion. Testing credentials and UI fixture tests do not prove public approval.

Official references:
- [Google Desktop OAuth](https://developers.google.com/identity/protocols/oauth2/native-app)
- [Google application verification preparation](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification)
- [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy)
- [Search Console Sites list](https://developers.google.com/webmaster-tools/v1/sites/list)
- [Analytics account summaries](https://developers.google.com/analytics/devguides/config/admin/v1/rest/v1beta/accountSummaries/list)
- [Analytics web stream metadata](https://developers.google.com/analytics/devguides/config/admin/v1/rest/v1beta/properties.dataStreams/list)
