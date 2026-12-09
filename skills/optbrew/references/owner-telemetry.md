# Plane 3 Owner Telemetry Collection (GSC & Naver)

Plane 3 separates real-world field Core Web Vitals (`field-cwv-vitals`) from owner search telemetry (`owner-export-signal`):

- **Google CrUX / PageSpeed Insights:** Public API via `optbrew key set google` (no browser required).
- **Google Search Console (`search.google.com/search-console`):** Search performance (clicks, impressions, CTR) requires property access or export.
- **Naver Search Advisor (`searchadvisor.naver.com`):** No public telemetry API exists; reading or exporting metrics requires owner portal access.

Do not ask non-technical site operators to download and format portal files manually when a browser tool is available.

## Browser Tool Priority (Existing Logged-In Session First)

Choose the highest tier available in the current environment before falling back to manual export:

1. **Tier 1 — Existing User-Session Browser Tools (minimize login prompts):**
   Check installed tools that reuse the user's already-authenticated browser profile:
   - `ego-browser` (`ego-browser nodejs`): runs scripts inside the user's Ego profile session.
   - `aside` / `browser-skill` (`bsk`): operates the user's connected Chromium session via extension/CLI.
   - **Active-session Chrome / Firefox MCP or DevTools bridge:** attaches to the user's signed-in profile.
2. **Tier 2 — Harness Built-in Browser + Login Handoff:**
   Open `https://search.google.com/search-console` and `https://searchadvisor.naver.com/`. If a portal redirects to login, 2FA/OTP, QR login, or CAPTCHA, pause immediately and hand control to the user:
   > "로그인만 완료해 주시면 구글 서치 콘솔·네이버 서치어드바이저 지표를 대신 조회·내려받아 Plane 3까지 진행하겠습니다."
   After the user confirms sign-in, resume the same browser session in read-only mode.
3. **Tier 3 — API Key & Manual Export Fallback:**
   - Field CWV only: `optbrew key set google`
   - Manual portal exports: `--gsc <zip|csv|txt>` and `--naver <txt|csv>`

## Hard Safety Boundaries

- **Read-only ONLY:** Only inspect overview/performance dashboards or export search metrics. Never alter property settings, users/owners, sitemaps, `robots.txt` test/submit actions, URL removal, or indexing requests.
- **No raw credential/cookie inspection:** Never read browser cookie SQLite databases, DPAPI blobs, local storage tokens, or print session secrets.
- **No auth/anti-bot bypass:** Never automate login passwords, OTPs, security keypads, or CAPTCHAs.

## Output Templates for `--gsc` and `--naver`

Save clean UTF-8 exports under the audit output directory and pass them to `optbrew`:

```powershell
optbrew audit https://example.com --gsc ./gsc-summary.txt --naver ./naver-summary.txt --out ./audit-out --lang ko --json
```

### `gsc-summary.txt` (plain text, CSV, or Search Console Performance `.zip`)

```text
2026-11-10 ~ 2026-12-08
Clicks: 420
Impressions: 12500
```

Or plain CSV (`Date,Clicks,Impressions` columns):

```csv
Date,Clicks,Impressions
2026-12-07,18,520
2026-12-08,21,610
```

### `naver-summary.txt` (Search Advisor Report -> Summary / Period UTF-8 export)

```text
2026.11.10 ~ 2026.12.08
클릭수: 310
노출수: 9800
```

## Browser Script Templates

### 1. `ego-browser` (Windows PowerShell UTF-8 `.mjs` entry point)

Write `./ego-round-01.mjs` as UTF-8, then run `ego-browser nodejs -e "await import('file:///D:/path/to/ego-round-01.mjs')"`:

```js
const task = await taskSpace("optbrew plane3 telemetry");
const naver = (await task.pages())[0] ?? (await task.newPage());
await naver.goto("https://searchadvisor.naver.com/");
const gsc = await task.newPage();
await gsc.goto("https://search.google.com/search-console");
console.log({
  taskSpaceId: task.spaceId,
  naver: { label: naver.label, url: await naver.url() },
  gsc: { label: gsc.label, url: await gsc.url() },
});
// If login/2FA is required, run in next round: await task.handOff();
// On completion with no kept tabs, finish cleanly: await task.finish({ keep: [] });
```

### 2. `bsk` (`browser-skill`, logged-in Chromium extension)

```powershell
bsk tab list
bsk tab new "https://searchadvisor.naver.com/"
bsk tab new "https://search.google.com/search-console"
```

### 3. `aside` / Chrome-Firefox Active-Session Bridge

Attach read-only to the signed-in profile, navigate to the target property's 28-day search performance view (`Performance -> Search results` in GSC; `리포트 -> 사이트 통계 / 검색 실적` in Naver Search Advisor), extract exact period (`YYYY-MM-DD ~ YYYY-MM-DD`), clicks, and impressions without modifying any site setting, and verify metrics match visible portal figures before running `optbrew`.
