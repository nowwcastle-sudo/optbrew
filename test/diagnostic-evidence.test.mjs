import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { CHECK_CATALOG } from '../src/checks/index.mjs';
import { EVALUATION_UNITS } from '../src/judge.mjs';
import { messages as en } from '../src/i18n/en.mjs';
import { VIEWER_SCRIPT, renderReportHtml } from '../src/report/html.mjs';
import { buildReportJson } from '../src/report/json.mjs';

const url = 'https://example.test/path?token=fake-private-value';
const statuses = ['pass', 'fail', 'partial', 'unknown'];
const sample = (id, n) => ({ url, check_id: id, applicable: true, status: statuses[n % statuses.length],
  evidence: { title: 'never include this source page text', status: 404 },
  reason: '<script>never include this reason</script>' });
const report = ({ checks = [], judgeResults = [] } = {}) => buildReportJson({
  target: { url, class: 'production', lang: 'en' }, pages: [{ url }], checks, judgeResults,
  scores: { planes: {}, clusters: [] },
});

function viewerHarness(html) {
  const data = html.match(/<script id="optbrew-data" type="application\/json">([\s\S]*?)<\/script>/)[1];
  class Element {
    constructor(tag) { this.tag = tag; this.children = []; this.events = {}; this.attributes = {}; this.className = ''; }
    append(...nodes) { this.children.push(...nodes); }
    replaceChildren(...nodes) { this.children = nodes; }
    setAttribute(name, value) { this.attributes[name] = value; }
    removeAttribute(name) { delete this.attributes[name]; }
    hasAttribute(name) { return Object.hasOwn(this.attributes, name); }
    addEventListener(name, action) { this.events[name] = action; }
    focus() {}
  }
  const root = new Element('div');
  const document = {
    documentElement: new Element('html'),
    createElement: name => new Element(name),
    getElementById: name => name === 'optbrew-data' ? { textContent: data } : root,
  };
  runInNewContext(VIEWER_SCRIPT, { document, URL, navigator: { clipboard: { writeText: async () => {} } } });
  const descendants = node => [node, ...node.children.flatMap(child => typeof child === 'object' && child ? descendants(child) : [])];
  return { root, nodes: () => descendants(root) };
}

test('all existing checks and semantic units have source and explicit coverage in the new report data', () => {
  const ids = [...Object.keys(CHECK_CATALOG), ...EVALUATION_UNITS];
  const all = report({
    checks: Object.keys(CHECK_CATALOG).map(sample),
    judgeResults: EVALUATION_UNITS.map((unit_id, n) => ({ url, unit_id, status: statuses[n], quote: 'private quote' })),
  }).diagnostic_evidence;
  assert.deepEqual(all.catalog.map(row => row.check_id).sort(), ids.sort());
  assert.equal(all.observations.filter(row => row.page_index === 0).length, 38);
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

test('single report.html renders diagnostic evidence ordered by status and includes coverage without evidence.html', () => {
  const built = report({
    checks: [
      { url, check_id: 'title-present-unique', applicable: true, status: 'pass' },
      { url, check_id: 'http-status-ok', applicable: true, status: 'fail', severity: 'P0', evidence: { status: 404 } },
      { url, check_id: 'meta-description-valid', applicable: true, status: 'unknown' },
    ],
  });
  const html = renderReportHtml(built, { lang: 'en' });
  assert.doesNotMatch(html, /evidence\.html/);
  const view = viewerHarness(html);
  const items = view.nodes().filter(node => node.className === 'evidence-observation');
  assert.equal(items.length, 3);
  const statusesShown = items.map(item => item.children[0].children[1].textContent);
  assert.deepEqual(statusesShown, [
    en.diagnosticStatuses.confirmed_issue,
    en.diagnosticStatuses.unknown,
    en.diagnosticStatuses.pass,
  ]);
  const coverageSummary = view.nodes().find(node => node.tag === 'summary' && node.textContent.startsWith(en.checkCoverage));
  assert.ok(coverageSummary);
  assert.ok(view.nodes().some(node => node.tag === 'td' && node.textContent === en.notRun));
});
