# Plane 3 Field Metrics & Local Owner Telemetry

## Telemetry Sources & Boundaries

| Signal | CLI Flag / Source | Account / Key Requirement | Offline & Safety Invariant |
| --- | --- | --- | --- |
| Lab LCP & CLS | Automatic headless Chrome (`render.mjs`) | Zero accounts or keys | Air-gapped CDP proxy; passive cross-origin CSS/Font/Image DNS-pinned. |
| Field CWV (`field-cwv-vitals`) | Optional external CrUX/PSI runner (`plane3`) | Zero keys stored in plugin | Skipped automatically in `preview`, `--static-preview`, proxy, and offline runs; absence is `unknown`, never a `plane1` deduction. |
| Google Search Console | `--gsc <zip\|csv\|txt>` (`owner-export-signal`) | Zero login; user-supplied file/paste | Offline parser (`<= 10 MiB`, ZIP CRC/size checked); transcribe only legible user-provided range, clicks, impressions. |
| Naver Search Advisor | `--naver <csv\|txt>` (`owner-export-signal`) | Zero login; user-supplied file/paste | No public read API in this tool; operator copies totals in their own browser. |
| Confirmed Outcomes | `performance --import <aggregate.json>` | Zero PII; operator-confirmed totals | Keeps ad clicks, organic clicks, sessions, inquiries, visits, orders, and revenue strictly separate. |

- ❌ Guess blurred digits, average partial windows, or treat search clicks as inquiries/orders -> ✅ Transcribe exact visible totals and mark unverified metrics `"state": "unknown", "value": null`.
- ❌ Request portal logins, session cookies, or browser profile access -> ✅ Accept only local export files or cropped summary numbers provided by the operator.

## Naver Search Advisor Manual Collection (EN / KO Unified)

1. Sign in directly to Naver Search Advisor Webmaster Tools (웹마스터 도구) and select the verified site matching the exact audited scheme and host.
2. Open `Reports -> Content Exposure and Clicks` (`리포트 -> 콘텐츠 노출 및 클릭`), select an offered window (`1`, `7`, `30`, `60`, or `90` days), and record the portal's update reference date (`갱신 기준일`) and actual displayed date range.
3. Copy total clicks (`클릭수`) and impressions (`노출수`), or export the file if offered; never enter `0` for blank/uncollected days and note the ~7-day reporting lag (`90`-day retention, web-search surface only).
4. Save `naver-summary.txt` (UTF-8) and pass `--naver <path>` alongside `--out <dir>` (`--lang ko|en`, `--json`).

## Local Export Wire Formats (`--gsc` / `--naver`)

```text
# gsc-summary.txt
2026-11-10 ~ 2026-12-08
Clicks: 420
Impressions: 12500
```

```csv
Date,Clicks,Impressions
2026-12-07,18,520
2026-12-08,21,610
```

```text
# naver-summary.txt
2026.11.10 ~ 2026.12.08
클릭수: 310
노출수: 9800
```

## Beginner: owner-confirmed inquiries or orders (`optbrew performance --import`)

- Prepare `owner-example.json` below as a synthetic learning example from confirmed totals (zero PII; omit `source` field). Do not import it in an actual site report.

```json
{
  "version": 1,
  "rows": [
    {
      "provider": "service-owner",
      "account": "example",
      "asset": "example-site",
      "metric": "inquiries_received",
      "definition": "confirmed-website-inquiries-v1",
      "grain": "window",
      "filters": {},
      "start": "2026-11-01",
      "end": "2026-11-07",
      "timezone": "Asia/Seoul",
      "unit": "count",
      "currency": null,
      "attribution": "owner_confirmed",
      "collected_at": "2026-11-08T10:00:00+09:00",
      "state": "complete",
      "value": 5
    }
  ]
}
```
