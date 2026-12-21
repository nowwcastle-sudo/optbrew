// Original audit report tokens: one source for all report surfaces.
export const reportThemeCss = String.raw`:root {
  color-scheme: light;
  --font-display: 'Newsreader', 'MaruBuri', 'Noto Serif KR', 'AppleMyungjo', Georgia, serif;
  --font-sans: 'Pretendard Variable', 'Pretendard', 'IBM Plex Sans KR', 'Noto Sans KR', 'Apple SD Gothic Neo', sans-serif;
  --font-mono: 'IBM Plex Mono', 'Cascadia Code', 'SF Mono', ui-monospace, monospace;
  --bg: oklch(0.9906 0.0017 247.84);
  --surface: oklch(1.0000 0.0000 0.00);
  --surface-2: oklch(0.9635 0.0045 258.32);
  --surface-3: oklch(0.9420 0.0090 258.34);
  --fg: oklch(0.1831 0.0309 263.38);
  --muted: oklch(0.4067 0.0336 260.20);
  --subtle: oklch(0.5631 0.0309 260.27);
  --primary: oklch(0.4234 0.1112 255.11);
  --primary-fg: oklch(1.0000 0.0000 0.00);
  --accent-soft: oklch(0.9568 0.0091 258.34);
  --field-1: oklch(0.7859 0.1674 70.04);
  --field-1-fg: oklch(0.2508 0.0550 262.40);
  --rule: oklch(0.8869 0.0122 259.82);
  --rule-strong: oklch(0.1831 0.0309 263.38);
  --input-border: oklch(0.5631 0.0309 260.27);
  --ring: oklch(0.4234 0.1112 255.11);
  --pass: oklch(0.47 0.11 155);
  --pass-bg: oklch(0.955 0.025 155);
  --fail: oklch(0.52 0.18 27);
  --fail-bg: oklch(0.962 0.022 27);
  --warn: oklch(0.53 0.13 62);
  --warn-bg: oklch(0.962 0.030 70);
  --info: oklch(0.48 0.12 250);
  --info-bg: oklch(0.955 0.020 250);
  --code-bg: oklch(0.1831 0.0309 263.38);
  --code-fg: oklch(0.9556 0.0096 273.36);
}
@media screen {
  [data-theme="dark"] {
    color-scheme: dark;
    --bg: oklch(0.1792 0.0333 274.50);
    --surface: oklch(0.2237 0.0398 272.18);
    --surface-2: oklch(0.2050 0.0365 273.10);
    --surface-3: oklch(0.2747 0.0497 269.93);
    --fg: oklch(0.9556 0.0096 273.36);
    --muted: oklch(0.7996 0.0276 271.79);
    --subtle: oklch(0.6400 0.0320 271.46);
    --primary: oklch(0.7787 0.0878 266.34);
    --primary-fg: oklch(0.1792 0.0333 274.50);
    --accent-soft: oklch(0.2747 0.0497 269.93);
    --field-1: oklch(0.7219 0.1433 77.80);
    --field-1-fg: oklch(0.1792 0.0333 274.50);
    --rule: oklch(0.3286 0.0524 272.87);
    --rule-strong: oklch(0.8600 0.0150 273.00);
    --input-border: oklch(0.5895 0.0457 271.46);
    --ring: oklch(0.7787 0.0878 266.34);
    --pass: oklch(0.74 0.11 155);
    --pass-bg: oklch(0.25 0.04 155);
    --fail: oklch(0.72 0.15 25);
    --fail-bg: oklch(0.26 0.05 25);
    --warn: oklch(0.80 0.12 75);
    --warn-bg: oklch(0.26 0.04 75);
    --info: oklch(0.74 0.10 250);
    --info-bg: oklch(0.26 0.04 250);
    --code-bg: oklch(0.135 0.026 274.5);
  }
}

`;
