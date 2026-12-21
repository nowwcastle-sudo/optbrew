# Optbrew performance evidence implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:executing-plans and verify every stage from synthetic fixtures first.

**Goal:** Accept comparable read-only API receipts and official aggregate exports without double-counting, hiding missing data or treating clicks as real conversions.
**Architecture:** Normalize field-level receipts into metric identities; keep provenance and collection time separate; separate dashboards from source account permissions and from touchpoint attribution. Reject malformed or row-level inputs.
**Tech Stack:** Node ESM, node:test, endpoint-specific adapters and a bounded JSON/file import.
**Spec:** Approved 2026-12-19 Optbrew design sections 4 and 7; PR4 in section 8.

## Tasks
1. Test a common evidence ledger: strict UTC collection timestamps and IANA property timezone, days/windows, definition, units, separated metric classes; identical API/export value is one metric with two proofs, conflicting contributions never sum.
2. Add bounded aggregate import and read-only direct adapter contracts. GSC returns a limited set, omits dates without data and uses Pacific dates. Do not treat absent data as confirmed zero. GA4's response timezone, thresholds and sampling need to be preserved. Validate with a real consented property only once credentials for least-privilege access are already configured; do not request secrets.
3. Add a site/marketing comparison view with clearly separate visits, actual consultation/visit/order metrics, platform attribution, advertising clicks and costs. Do not infer effectiveness from incomparable windows or thresholds.
4. Regression fixtures: duplicates, conflicts, unknown versus zero, timezone windows, missing data delays, currency and refunds, public-output redaction; actual provider verification before general release.

## Primary interface references
- [Google Search Console Search Analytics](https://developers.google.com/webmaster-tools/v1/searchanalytics/query)
- [GA4 Data API runReport](https://developers.google.com/analytics/devguides/reporting/data/v1/rest/v1beta/properties/runReport)
- [GA4 reporting metadata](https://developers.google.com/analytics/devguides/reporting/data/v1/rest/v1beta/ResponseMetaData)

## Draft interface
- Run `optbrew performance --import aggregate.json --out new-report --lang ko`. A new output directory is required, so files are not overwritten. It writes a local, standalone dashboard. The input JSON is an envelope `{"version":1,"rows":[...]}`; the source is assigned by the importer, not supplied by the file. The aggregate row cannot contain raw customer fields. The HTML uses anonymous data-set and cohort numbers.
- Native GSC CSV/ZIP and Search Advisor exports reuse the existing bounded official-export parser. Missing or mismatched export windows are unknown. A file whose format cannot prove exhaustive collection is partial, never proof of zero.
- The GSC/GA4 code only builds the two approved report-reading API requests under read-only scopes. Adapter tests use synthetic response fixtures, not live accounts. OAuth and real property verification remain a release gate. The approved fallback is another verified analytics integration, not file-only general release.
- Independent sources are retained as evidence without adding their metrics together. Date windows can be compared only if keys match and the ranges are equal length and adjacent. These reports do not infer consultation or conversion from search, web or ad clicks.

## Provider coverage and proof follow-up
Search Console now requests bounded finalized daily property totals. A returned period total is not evidence that every requested day is available. An omitted, malformed or duplicated date does not establish coverage or zero. Missing recent dates are treated as delayed using Pacific calendar days; older gaps stay unverified. Proof details show observed versus requested days, source type and collection time; no raw property/account identifier is displayed.

Official reference: https://developers.google.com/webmaster-tools/v1/searchanalytics/query and https://support.google.com/webmasters/answer/17010575. The four-day classification is a conservative local UI rule, not a provider SLA. Synthetic fixtures only; a live authorization check remains separate.

## GA4 key-event totals are reference-only

- A complete aggregate may be displayed, but never compared as a trend or described as calls, inquiries, first visits or confirmed orders. Session comparisons retain their own coverage and cohort criteria.
- Google documents that configuring key events and changing their counting method do not recalculate past data: https://developers.google.com/analytics/devguides/reporting/data/v1/api-schema and https://support.google.com/analytics/answer/13366706. A current setting cannot prove how earlier windows were counted.
- Before any future named-action comparison, require independently verified historical definition, counting method and effective dates spanning both windows. Otherwise omit the comparison. This draft does not expand OAuth scopes, add event-level collection or verify a live property.

## Google live read-only acceptance

GA4 future-date validation and the four-calendar-day freshness guard both use the bound property's reporting date, including across daylight-saving transitions. This threshold is an Optbrew rule, not a guarantee of GA4 finality. Thresholding, reported data loss and sampling still cannot be marked complete. Older UTC-based rows use a separate definition and cannot fill in newer evidence.

Use an explicitly approved regular property bound to the exact read-only scope. Compare one aged, sufficiently covered GA4 sessions window and one Search Console property window against the matching source views. Record only the redacted property reference, date window, timezone, aggregation, query time and available quality evidence. If a property binding is missing, keep the live check pending. Google's demo account does not support the Analytics Data API: https://support.google.com/analytics/answer/6367342 . Do not add a connection, increase permissions or treat demo exports as live API proof.
