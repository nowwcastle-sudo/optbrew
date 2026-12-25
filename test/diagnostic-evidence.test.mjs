import test from 'node:test';
import assert from 'node:assert/strict';
import { CHECK_CATALOG } from '../src/checks/index.mjs';
import { EVALUATION_UNITS } from '../src/judge.mjs';
import { buildReportJson } from '../src/report/json.mjs';

const url = 'https://example.test/path?token=fake-private-value';
const statuses = ['pass', 'fail', 'partial', 'unknown'];
const sample = (id, n) => ({ url, check_id: id, applicable: true, status: statuses[n % statuses.length],
  evidence: { title: 'never include this source page text', status: 404 },
  reason: '<script>never include this reason</script>' });
const report = ({ checks = [], judgeResults = [] } = {}) => buildReportJson({
  target: { url, class: 'production' }, pages: [{ url }], checks, judgeResults,
  scores: { planes: {}, clusters: [] },
});
test('all existing checks and semantic units have source and explicit coverage in the new report data', () => {
  const ids = [...Object.keys(CHECK_CATALOG), ...EVALUATION_UNITS];
  const all = report({
    checks: Object.keys(CHECK_CATALOG).map(sample),
    judgeResults: EVALUATION_UNITS.map((unit_id, n) => ({ url, unit_id, status: statuses[n], quote: 'private quote' })),
  }).diagnostic_evidence;
  assert.deepEqual(all.catalog.map(row => row.check_id).sort(), ids.sort());
  assert.equal(all.observations.filter(row => row.page_index === 0).length, 35);
  assert.ok(all.catalog.every(row => row.source && row.action));
  assert.ok(all.catalog.every(row => row.coverage !== 'not_run'));
  assert.doesNotMatch(JSON.stringify(all), /token=|fake-private-value|private quote|<script>|never include/);
});
test('a check not run is shown separately from checks that were observed', () => {
  const data = report({ checks: [sample('http-status-ok', 1)] }).diagnostic_evidence;
  assert.equal(data.catalog.find(row => row.check_id === 'canonical-consistent').coverage, 'not_run');
  assert.equal(data.observations[0].status, 'confirmed_issue');
  assert.deepEqual(data.observations[0].measured, { status: 404 });
});
