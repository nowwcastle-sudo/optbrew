# Read-only Google performance connections

Optbrew's intended public flow is **website URL → Google account selection and consent → matching properties → explicit scope approval → local report**. A public dedicated OAuth app is in preparation. General operators should not need to create their own Google Cloud project or distribute OAuth credentials. The public CLI entry will omit --oauth-client and use a release-maintained approved native client identity only. Until the public app passes verification, this route stops before authorization and explains the offline export alternative. The developer test path remains explicit.

## Developer testing (not the public onboarding flow)

Use a maintainer-approved Desktop OAuth client in a private test configuration. Keep the downloaded JSON outside the repository and never paste it into a chat, report, or public issue. Google requires the account owner to approve access themselves in a browser on the same computer. The local callback uses PKCE and a one-time state value. No refresh credential or token file is persisted; each process reads one exact scope.

    optbrew performance --site https://example.com/ --provider gsc --oauth-client <private-test-client.json> --start 2026-12-01 --end 2026-12-07 --out report --lang ko

    optbrew performance --site https://example.com/ --provider ga4 --oauth-client <private-test-client.json> --start 2026-12-01 --end 2026-12-07 --out report-ga4 --lang ko

Choose the matching account, then approve metadata discovery. Select a displayed property or verified GA4 web stream. Confirm the exact property, dates, time zone and scope. Domain property totals include subdomains and schemes; URL-prefix totals have their own scope. GA4 selection is limited to the root website host with a verified web stream; it does not combine subpaths, aliases, multiple streams or different sites. Host-filtered sessions are not unique visitors and do not prove actual inquiries or orders. Key-event totals are reference-only. The GA4 report adds page views for the top 20 page paths (`pagePath`, `screenPageViews`) under the same stream and host filter and the same approval; an answer that cannot be verified is shown as unknown, never as zero.

Optional exact-property binding files are an advanced diagnostic fallback, not the recommended novice flow. An unfiltered GA4 property report is clearly labeled property-wide; it should not be interpreted as an isolated site's performance. No third-party property is selected automatically.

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
