# Plane 3 Metrics & Local Owner Search Exports (GSC & Naver)

Plane 3 records optional owner search export metrics (`owner-export-signal`: date range, clicks,
impressions, and CTR) alongside any available field CWV checks. In this plugin,
Plane 1 and Plane 2 (including local headless Chrome Lab CWV) require zero accounts or external tokens.

## Local evidence and optional connected performance

1. **Method 1 — Screenshot or pasted numbers (fastest, no file export needed):**
   Ask the user to share a screenshot or paste the visible date range, clicks, and impressions
   from their search analytics overview. Transcribe **only** clearly legible figures verbatim
   into `gsc-summary.txt` or `naver-summary.txt` inside the audit output directory and pass
   `--gsc` / `--naver`. Never guess obscured numbers or invent missing digits.
2. **Method 2 — Local exported files:**
   Pass existing local Search Console (`.zip`, `.csv`, `.txt`) or Naver Search Advisor
   (`.txt`, `.csv`) files directly via `--gsc <path>` and `--naver <path>` for offline parsing.
3. **Method 3 — Real-user field CWV (optional, outside this plugin):**
   This plugin intentionally never collects or stores external keys and uses local headless Chrome
   for Lab LCP/CLS. Users who also want real-user CrUX/PSI field CWV can run their own local
   CLI configuration outside this plugin.

For wider performance, use a verified user-approved reporting source when the host provides it, or a normalized aggregate file. Do not treat a file as a live API receipt, combine unmatched measures, or substitute search clicks for actual inquiries or orders. Optional standalone connection steps are separate from this directory skill.

## Safety Boundaries

- **Local import:** Read export files explicitly supplied by the user from local disk
  or plain-text summaries transcribed from the user's screenshot/paste (`--gsc <zip|csv|txt>`,
  `--naver <txt|csv>`). Files are parsed strictly offline (10 MiB max, UTF-8 and ZIP checksum/size
  validated) and are never sent over the network.
- **No private secrets or portal changes:** Never request account access details, never open or
  automate active browser sessions, and never request session tokens, passphrases, or external keys.

## Naver manual reporting checklist (recommended)

Naver Search Advisor does not have a verified public read-only report connection in this product. Guide the operator in their own browser; no automated login, collection or portal change is needed.

1. Open Naver Search Advisor, choose Webmaster Tools, and sign in yourself. Select the verified site matching the audited URL including scheme and host. If the site is not verified, follow the official site registration and ownership guide before attempting metrics; do not assume ownership.
2. Open Reports, then Content Exposure and Clicks (리포트 → 콘텐츠 노출 및 클릭). Record the update/reference date and actual displayed range; choose a period the screen offers (1, 7, 30, 60 or 90 days). Do not substitute the date the user opened the screen for the provider's update date.
3. Copy the displayed total clicks and impressions or share a screenshot cropped to the site/range/totals. If the portal provides an export, use it; otherwise a clearly legible summary is sufficient. No native CSV availability is assumed. Do not include account details or unrelated sites.
4. Save the confirmed figures in a local `naver-summary.txt` using the example below and pass `--naver <path>` in the audit, or use a normalized performance aggregate with the documented source and actual period. Do not average a partial range or relabel it as an exact selected period.
5. Show the outcome as Naver web-search exposures and clicks. The report can lag by about a week, has a 90-day window from the update date, and excludes advertising and various non-web result surfaces. Keep incomplete days unknown, and do not infer inquiry or conversion counts.

If the operator also supplies a collection/index report, record it separately as an observation of that report, not proof of each individual URL being indexed. If the portal has no values or no access, state what is missing; do not block the remaining site audit.

## 한국어 안내: 네이버 검색 성과 가져오기

1. 네이버 서치어드바이저의 웹마스터 도구에 직접 로그인합니다. 감사 대상과 주소가 일치하는 등록 사이트를 선택합니다.
2. 리포트에서 콘텐츠 노출 및 클릭으로 이동합니다. 갱신 기준일과 실제 표시 기간을 기록합니다. 선택 가능한 기간(1·7·30·60·90일) 중 필요한 범위를 선택합니다.
3. 노출수와 클릭수 합계를 복사하거나 사이트·기간·합계만 보이는 화면을 제공합니다. 내보내기가 제공되면 그 파일을 사용합니다. 미표시 수치는 0으로 입력하지 않습니다.
4. 확인한 날짜·클릭수·노출수를 아래 예시처럼 기록하고 감사의 --naver <path>에 전달합니다. 요청 기간과 실제 제공 기간이 다르면 구분합니다.
5. 이 값은 네이버 웹 검색 지표입니다. 광고·블로그 등 다른 검색 영역과 실제 문의·방문·주문 성과는 별개입니다. 갱신 지연과 제한된 제공 기간을 함께 표시합니다.

자료가 없으면 네이버 성과만 미확인으로 남기고 다른 감사는 계속합니다. 수집·색인 리포트는 별도 근거로 기록하며 개별 URL의 실제 색인을 단정하지 않습니다.


## Supported Input Formats for `--gsc` and `--naver`

Pass local export files via the CLI options:

- `--gsc`: Path to local Google Search Console ZIP, CSV, or plain-text summary
- `--naver`: Path to local Naver Search Advisor CSV or plain-text summary
- `--out`: Output directory path for generated reports
- `--lang`: Report language (`ko` or `en`)
- `--json`: Print machine-readable JSON summary to stdout

### `gsc-summary.txt` (plain text, CSV, or Search Console Performance `.zip`)

```text
2026-11-10 ~ 2026-12-08
Clicks: 420
Impressions: 12500
```

Or plain CSV (`Date,Clicks,Impressions` columns, English or Korean headers):

```csv
Date,Clicks,Impressions
2026-12-07,18,520
2026-12-08,21,610
```

### `naver-summary.txt` (Naver Search Advisor UTF-8 period summary)

```text
2026.11.10 ~ 2026.12.08
클릭수: 310
노출수: 9800
```


## Beginner: owner-confirmed inquiries or orders (separate from search clicks)

You can start with just one aggregate count; no customer names, phone numbers, order IDs, or raw order rows.
Ask the responsible staff member for the exact date range, confirmed count, site/store and counting rule.
For example, save the following **synthetic learning example** as `owner-example.json` in a new local folder:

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

Run `optbrew performance --import owner-example.json --out owner-example-report` to learn the format.
The example value 5 is not measured data. Do not import it in an actual site report. For a real report,
replace each example identifier, date, counting definition and count with operator-confirmed values.
For a shop, use `commerce-owner` and `orders_confirmed` plus a defined confirmed-order counting rule;
keep cancellations/refunds and sales separate. If the count is not established, use `"state": "unknown", "value": null`
rather than entering zero. This form is operator-supplied, not an official export or an API receipt. Do not add a source field; Optbrew assigns operator-file provenance during import.
The agent can prepare the file from the user's verified aggregate totals; the user need not edit JSON themselves.
