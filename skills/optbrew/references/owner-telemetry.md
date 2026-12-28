# Plane 3 Metrics & Local Owner Search Exports (GSC & Naver)

Plane 3 records optional owner search export metrics (`owner-export-signal`: date range, clicks,
impressions, and CTR) alongside any available field CWV checks. In this plugin,
Plane 1 and Plane 2 (including local headless Chrome Lab CWV) require zero accounts or external tokens.

## Three Ways to Provide Plane 3 Metrics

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

## Safety Boundaries

- **Local files only:** Only read export files explicitly supplied by the user from local disk
  or plain-text summaries transcribed from the user's screenshot/paste (`--gsc <zip|csv|txt>`,
  `--naver <txt|csv>`). Files are parsed strictly offline (10 MiB max, UTF-8 and ZIP checksum/size
  validated) and are never sent over the network.
- **No portal access or private secrets:** Never ask the user to authenticate, never open or
  automate active browser sessions, and never request session tokens, passphrases, or external keys.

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
