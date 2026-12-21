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
