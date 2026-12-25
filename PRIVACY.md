# Privacy Policy — optbrew

Last updated: 2026-12-21 (expanded-product development candidate; public authorization is subject to review)

Optbrew is an open-source, local-first website audit, customer journey and performance tool. Audits and manual imports require no accounts. The maintainers do not operate a centralized database of customer metrics or sell user data.

## Local data
Audit and evidence reports, imported aggregates, monitoring observations and the local inbox are stored on the user's device. The operator selects the output directory and controls retention and deletion. Shareable reports omit raw provider identifiers and unnecessary source details. Local repository scanning excludes sensitive file patterns and redacts recognized secret patterns. Repository edits require explicit approval; an approved GitHub draft is not a deployment. Owner-provided files are parsed locally and are not uploaded by Optbrew.

## Network requests
Audit requests go to the explicitly chosen target and optional isolated competitor under request and security limits. Local rendering uses an isolated temporary profile, not personal browser sessions. Optional standalone field data uses a separately configured Google key for CrUX or PageSpeed Insights.

## Google account data
The optional standalone development candidate uses official Google consent and requests only Search Console read access (`webmasters.readonly`) or Analytics read access (`analytics.readonly`). The intended public connection is a separate Optbrew application; no maintainer or institution's account is part of the product. Public application verification is pending.
The user chooses an authorized property and report period. The Google grant may permit access to additional properties visible to that account; Optbrew restricts the report to the selected property and bounded aggregates. Multiple websites in one Analytics property are not presented as the selected website's result without verified matching scope. For Analytics, the report also lists page views for the 20 most viewed page paths of the selected web stream and host; paths exclude query strings and are kept only in the local report.
The one-time authorization uses a local loopback callback and proof key for code exchange. Access is held in process memory for the single request only. No refresh credentials are stored, passwords are not requested, and no user metrics are sent to a maintainer-operated backend. No provider write operations are implemented in this connection.
Google user data is used solely to provide the requested report or explicitly approved visible analysis. It is not sold, used for advertising, transferred for independent third-party purposes or used to train generalized models. The user can decline consent, remove access in their Google Account, and delete local reports. One-time access does not create always-on Analytics monitoring.
Optbrew's use of information received from Google APIs is subject to the Google API Services User Data Policy, including Limited Use requirements.

## Directory skill
The directory skill contains instructions and references without shared customer accounts or private access details. Optional standalone connection and any separately chosen host service have their own explicit authorization. A production connection is not represented as approved until verification is completed.

## Contact
Project issues: https://github.com/nowwcastle-sudo/optbrew/issues . Never attach credentials or private data to a public issue; use an agreed private channel for sensitive disclosures.
