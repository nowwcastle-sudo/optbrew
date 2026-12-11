# Plane 3 Metrics & Local Owner Search Exports (GSC & Naver)

Plane 3 records optional owner search export metrics (`owner-export-signal`: date range, clicks,
impressions, and CTR) alongside any available field CWV checks. In the bundled plugin runtime,
Plane 1 and Plane 2 (including local headless Chrome Lab CWV) require no accounts, logins, or API keys.

## Three Ways to Provide Plane 3 Metrics

1. **Method 1 — Screenshot or pasted numbers (fastest, no file download):**
   Ask the user to share a screenshot or paste the visible date range, clicks, and impressions
   from their search analytics overview. Transcribe **only** clearly legible figures verbatim
   into `gsc-summary.txt` or `naver-summary.txt` inside the audit output directory and pass
   `--gsc` / `--naver`. Never guess obscured numbers or invent missing digits.
2. **Method 2 — Local exported files:**
   Pass user-downloaded Search Console (`.zip`, `.csv`, `.txt`) or Naver Search Advisor
   (`.txt`, `.csv`) files directly via `--gsc <path>` and `--naver <path>` for offline parsing.
3. **Method 3 — Real-user field CWV (optional, standalone CLI only):**
   The bundled Claude plugin intentionally does not collect or store API keys and uses local
   headless Chrome for Lab LCP/CLS. Users who also want real-user CrUX/PSI field CWV can run
   the standalone CLI documented in the GitHub repository README.

## Safety Boundaries

- **Local files only:** Only read export files explicitly supplied by the user from local disk
  or plain-text summaries transcribed from the user's screenshot/paste (`--gsc <zip|csv|txt>`,
  `--naver <txt|csv>`). Files are parsed strictly offline (10 MiB max, UTF-8 and ZIP checksum/size
  validated) and are never sent over the network.
- **No portal access or credentials:** Never ask the user to sign in, never open or automate
  logged-in browser sessions, and never request cookies, passwords, or API keys.

## Supported Input Formats for `--gsc` and `--naver`

Pass local export files directly to the bundled `optbrew` CLI:

```sh
node <skill-dir>/runtime/cli.mjs audit https://example.com --gsc ./gsc-summary.txt --naver ./naver-summary.txt --out ./audit-out --lang ko --json
```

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
