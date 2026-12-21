import test from 'node:test';
import assert from 'node:assert/strict';
import { renderEvidenceHtml } from '../src/report/evidence-html.mjs';
const result = { target: { url: 'https://not-for-sharing.test/?key=mock' }, pages: [{},{}],
  diagnostic_evidence: {
    catalog: [{ check_id:'http-status-ok', coverage:'observed', source:'http' },
      { check_id:'hreflang-valid', coverage:'not_run' }],
    observations: [
      { check_id:'engine-index-status', status:'unknown', reason:'engine_url_observation_unavailable', page_index:0 },
      { check_id:'http-status-ok', severity:'P0', status:'confirmed_issue', page_index:0 },
      { check_id:'http-status-ok', severity:'P0', status:'confirmed_issue', page_index:1 },
      { check_id:'title-present-unique', severity:'P1', status:'confirmed_issue', page_index:1 },
    ],
  } };
test('evidence brief groups confirmed findings before unknowns and reveals its counting unit', () => {
  const html = renderEvidenceHtml(result, {lang:'ko', sample:true});
  assert.match(html, /합성 자료/);
  assert.match(html, /먼저 고칠 문제/);
  assert.match(html, /문제 유형/);
  assert.match(html, /검사하지 않은 항목/);
  assert.match(html, /2개 페이지/);
  assert.match(html, /href="#proof-http-status-ok"/);
  assert.ok(html.indexOf('id="proof-http-status-ok"') < html.indexOf('id="proof-engine-index-status"'));
  assert.doesNotMatch(html,/not-for-sharing|mock|<script/);
});
test('unknown-only coverage does not read as a site health claim', () => {
  const html = renderEvidenceHtml({diagnostic_evidence:{observations:[{check_id:'sitemap-url-coverage',status:'unknown'}]}}, {lang:'ko'});
  assert.match(html,/수집된 근거에서 확정한 문제는 없습니다/);
  assert.match(html,/점검이 끝났다는 뜻은 아닙니다/);
});

test('evidence and performance use the original report theme token values',async()=>{
 const {renderPerformanceHtml}=await import('../src/performance/report.mjs');
 const {readFile}=await import('node:fs/promises');
 const source=await readFile(new URL('../src/report/html.mjs',import.meta.url),'utf8');
 const themeSource=source.includes('reportThemeCss')?await readFile(new URL('../src/report/report-theme.mjs',import.meta.url),'utf8'):source;
 const tokens=['--primary: oklch(0.4234 0.1112 255.11)','--bg: oklch(0.9906 0.0017 247.84)',
  "--font-display: 'Newsreader', 'MaruBuri'","--font-sans: 'Pretendard Variable', 'Pretendard'"];
 for(const html of [renderEvidenceHtml(result,{lang:'ko'}),renderPerformanceHtml([], 'ko')]){
  for(const token of tokens){assert.ok(themeSource.includes(token));assert.ok(html.includes(token),token);}
  assert.doesNotMatch(html,/#f5f3ea|#f5f3eb|#142a29|#142d2a|#102b28/);
  assert.match(html,/var\(--font-sans\)/);assert.match(html,/var\(--font-display\)/);
 }
});

test('first-use guide has concrete anchored navigation and never claims that unverified passed',async()=>{
 const html=renderEvidenceHtml(result,{lang:'ko'});
 assert.match(html,/id="start-guide"/);
 assert.match(html,/href="#fix-first"/);
 assert.match(html,/href="#verify-first"/);
 assert.match(html,/href="#proof-http-status-ok"/);
 assert.match(html,/수정 범위를 승인한 뒤/);
 const zero=renderEvidenceHtml({diagnostic_evidence:{observations:[{check_id:'sitemap-url-coverage',status:'unknown'}]}},{lang:'ko'});
 assert.match(zero,/먼저 확인할 것/);
 assert.match(zero,/href="#verify-first"/);
 assert.doesNotMatch(zero,/href="#proof-http-status-ok"/);
 const {renderPerformanceHtml}=await import('../src/performance/report.mjs');
 const perf=renderPerformanceHtml([],'ko');
 assert.match(perf,/id="start-guide"/);
 assert.match(perf,/확인되지 않은 값은 0이 아닙니다/);
 assert.match(perf,/href="#performance-data"/);
});