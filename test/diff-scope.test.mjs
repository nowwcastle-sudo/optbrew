import test from 'node:test';
import assert from 'node:assert/strict';
import { compareReports, createBaseline, evaluateCiGate } from '../src/diff.mjs';

const a = 'https://example.test/';
const b = a + 'b';
const finding = (severity, url = a) => ({ check_id: 'title-present-unique',
  cluster_id: 'main', severity, affected_urls: [url] });
const report = ({ urls = [a], score = 96, clusters = [], ...extra } = {}) => ({
  target: { url: a, class: 'public' }, normalized_urls: urls, plane1_score: score, clusters, ...extra,
});
const roundtrip = value => JSON.parse(JSON.stringify(value));

test('a new sampled URL cannot fail a whole-run score regression gate', () => {
  const before = report();
  const after = report({ urls: [a, b], score: 95, clusters: [finding('P0', b)] });
  for (const prior of [before, roundtrip(createBaseline(before))]) {
    const diff = compareReports(prior, after);
    assert.deepEqual(diff.common_urls, [a]);
    assert.equal(diff.plane1_delta, -1);
    assert.equal(diff.score_comparison, 'different_sample');
    assert.equal(diff.new_p0_count, 0);
    assert.equal(diff.regression, false);
  }
});

test('an equivalent sampled and configured run can fail a score regression gate', () => {
  const baseline = roundtrip(createBaseline(report()));
  const result = evaluateCiGate({ report: report({ score: 95 }), baseline });
  assert.equal(result.diff.score_comparison, 'comparable');
  assert.equal(result.exit_code, 1);
});

test('a repeated critical failure is escalated, not counted as a new finding', () => {
  const before = report({ clusters: [finding('P1')] });
  const after = report({ clusters: [finding('P0')] });
  for (const prior of [before, roundtrip(createBaseline(before))]) {
    const diff = compareReports(prior, after);
    assert.equal(diff.new_p0_count, 0);
    assert.deepEqual(diff.escalations, [{ url: a, check_id: 'title-present-unique', before: 'P1', after: 'P0' }]);
    assert.equal(diff.regression, true);
  }
  assert.equal(compareReports(after, before).regression, false);
});

test('a legacy baseline with unknown previous severity cannot claim escalation or infer a full sample', () => {
  const before = { target_url: a, plane1_score: 96, cluster_keys: ['main|title-present-unique'],
    finding_keys: [a + '|title-present-unique'] };
  const after = report({ urls: [a, b], score: 90, clusters: [finding('P0'), finding('P0', b)] });
  const diff = compareReports(before, after);
  assert.deepEqual(diff.common_urls, [a]);
  assert.deepEqual(diff.escalations, []);
  assert.equal(diff.unverified_severity_count, 1);
  assert.equal(diff.score_comparison, 'scope_unknown');
  assert.equal(diff.regression, false);
});

test('production and preview are not compared, even on the same URL', () => {
  const before = report();
  const after = report({ score: 90, target: { url: a, class: 'preview' }, clusters: [finding('P0')] });
  const diff = compareReports(roundtrip(createBaseline(before)), after);
  assert.deepEqual(diff.common_urls, []);
  assert.equal(diff.score_comparison, 'different_scope');
  assert.equal(diff.regression, false);
});

test('Google field data turning to fail with nothing fixed is not a new problem or a regression', () => {
  const field = { check_id: 'field-cwv-vitals', cluster_id: 'origin', severity: 'P1', affected_urls: [a] };
  const diff = compareReports(report({ score: 97 }), report({ score: 95, clusters: [field] }));
  assert.deepEqual(diff.new_clusters, []);
  assert.deepEqual(diff.varied_checks, ['field-cwv-vitals']);
  assert.equal(diff.new_p1_count, 0);
  assert.equal(diff.regression, false);
  // A real new problem in the same run still counts.
  const both = compareReports(report({ score: 97 }), report({ score: 94, clusters: [field, finding('P1')] }));
  assert.equal(both.new_p1_count, 1);
  assert.equal(both.regression, true);
});
