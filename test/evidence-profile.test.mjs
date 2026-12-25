import test from 'node:test';
import assert from 'node:assert/strict';
import { CHECK_CATALOG } from '../src/checks/index.mjs';
import { EVALUATION_UNITS } from '../src/judge.mjs';
import { buildReportJson } from '../src/report/json.mjs';
import { compareReports, createBaseline } from '../src/diff.mjs';

const url = 'https://example.test/';
const row = (severity, extra = {}) => ({ url, plane: 'plane1', applicable: true,
  check_id: 'title-present-unique', status: 'fail', severity, ...extra });
const report = (checks, options = {}) => buildReportJson({ target: { url, class: 'production', engines: ['google'] },
  pages: [{ url }], scores: { planes: { plane1_technical: { score: 90 } },
    clusters: [{ id: 'fix-1', check_id: 'title-present-unique', severity: 'P0', affected_urls: [url] }] },
  checks, ...options });

test('pins released check catalog and semantic units for migration', () => {
  assert.equal(Object.keys(CHECK_CATALOG).sort().join(' '), [
    'http-status-ok', 'redirect-chain-clean', 'robots-allow-google', 'robots-allow-naver',
    'robots-allow-ai-search', 'robots-has-sitemap', 'index-meta-noindex', 'canonical-consistent',
    'internal-links-healthy', 'hreflang-valid', 'title-present-unique', 'meta-description-valid',
    'naver-og-complete', 'heading-h1-structure', 'jsonld-valid-truth', 'facts-consistency',
    'render-content-loss', 'conversion-routes-present', 'field-cwv-vitals', 'owner-export-signal',
    'ai-snippet-allowed', 'content-dates-present', 'sitemap-lastmod', 'images-alt-present', 'mobile-viewport',
    'https-secure', 'html-lang-declared', 'lcp-image-eager', 'images-load', 'naver-channels-marked',
    'site-injected-content',
  ].sort().join(' '));
  assert.deepEqual(EVALUATION_UNITS, ['answer_clarity', 'claim_support', 'freshness_truth', 'source_transparency']);
});

test('an additive, versioned profile contains no raw evidence and uses page severity', () => {
  const before = report([row('P1', { evidence: { comment: 'private mock evidence' } })]);
  assert.equal(before.comparison_profile.version, 1);
  assert.deepEqual(before.comparison_findings, [{
    url, check_id: 'title-present-unique', severity: 'P1', status: 'fail',
  }]);
  assert.doesNotMatch(JSON.stringify(before.comparison_profile), /private mock evidence/);
  const diff = compareReports(createBaseline(before), report([row('P0')]));
  assert.equal(diff.score_comparison, 'comparable');
  assert.equal(diff.escalations.length, 1);
});

test('equal-sized measured sets from different checks do not compare aggregate scores', () => {
  const before = report([row('P1', { status: 'pass' })]);
  const after = report([row('P1', { status: 'pass', check_id: 'http-status-ok' })]);
  assert.equal(compareReports(before, after).score_comparison, 'different_coverage');
});

test('changing engine selection or audit lens prevents comparison', () => {
  const before = report([row('P1')]);
  assert.equal(compareReports(before, report([row('P1')], { only: ['technical'] })).score_comparison, 'different_scope');
  const after = report([row('P1')], { target: { url, class: 'production', engines: ['naver'] } });
  assert.equal(compareReports(before, after).score_comparison, 'different_scope');
});

test('comparison observations preserve explicit pass, partial and unknown, and conflicts cannot produce a pass',()=>{
  const observation=rows=>report(rows).comparison_observations;
  const check_id='title-present-unique';
  assert.deepEqual(observation([row('P1',{status:'pass'})]),[{url,check_id,status:'pass'}]);
  assert.deepEqual(observation([row('P1',{status:'partial'})]),[{url,check_id,status:'partial'}]);
  for(const rows of [[row('P1',{status:'unknown'})],[row('invalid')],[row('P1',{status:'pass'}),row('P0')]]){
    const current=report(rows);
    assert.deepEqual(current.comparison_observations,[{url,check_id,status:'unknown'}]);
    assert.deepEqual(current.comparison_measured,[]);
    assert.deepEqual(current.comparison_findings,[]);
  }
  const duplicates=report([row('P1'),row('P1')]);
  assert.equal(duplicates.comparison_findings.length,1);
  assert.equal(duplicates.comparison_observations.length,1);
});