import test from 'node:test';
import assert from 'node:assert/strict';
import { renderPerformanceHtml } from '../src/performance/report.mjs';

test('performance report uses the original report theme token values', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../src/report/html.mjs', import.meta.url), 'utf8');
  const themeSource = source.includes('reportThemeCss') ? await readFile(new URL('../src/report/report-theme.mjs', import.meta.url), 'utf8') : source;
  const tokens = ['--primary: oklch(0.4234 0.1112 255.11)', '--bg: oklch(0.9906 0.0017 247.84)',
    "--font-display: 'Newsreader', 'MaruBuri'", "--font-sans: 'Pretendard Variable', 'Pretendard'"];
  const html = renderPerformanceHtml([], 'ko');
  for (const token of tokens) {
    assert.ok(themeSource.includes(token));
    assert.ok(html.includes(token), token);
  }
  assert.doesNotMatch(html, /#f5f3ea|#f5f3eb|#142a29|#142d2a|#102b28/);
  assert.match(html, /var\(--font-sans\)/);
  assert.match(html, /var\(--font-display\)/);
});

test('first-use guide in performance report has anchored navigation and never claims unverified passed', () => {
  const perf = renderPerformanceHtml([], 'ko');
  assert.match(perf, /id="start-guide"/);
  assert.match(perf, /확인되지 않은 값은 0이 아닙니다/);
  assert.match(perf, /href="#performance-data"/);
});