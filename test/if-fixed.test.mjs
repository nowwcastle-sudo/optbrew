import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runAuditPipeline } from '../src/pipeline.mjs';
import { problemsOf } from '../src/report/problems.mjs';
import { renderTerminalSummary } from '../src/report/terminal.mjs';
import { renderFixesMarkdown, renderReportMarkdown } from '../src/report/md.mjs';
import { renderReportHtml } from '../src/report/html.mjs';

// A bare page fails several technical checks; the projection must name the summary's first three problems and
// score higher than now, because only their failing rows turn into passes.
test('the score after fixing the first three problems is projected from those problems only', async t => {
  const http = createServer((req, res) => {
    if (req.url === '/robots.txt') return res.end('User-agent: *\nAllow: /');
    res.setHeader('content-type', 'text/html');
    res.end('<html><body><p>안녕하세요</p></body></html>');
  });
  http.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => http.close(resolve)));
  await once(http, 'listening');
  const root = await mkdtemp(join(tmpdir(), 'optbrew-if-fixed-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const receipt = await runAuditPipeline({ mode: 'preview', target: 'http://127.0.0.1:' + http.address().port + '/', cwd: root,
    noRepo: true, noRender: true, offline: true });
  const report = JSON.parse(await readFile(receipt.reports.json, 'utf8'));
  assert.deepEqual(report.if_fixed.problems, problemsOf(report).slice(0, 3).map(problem => problem.check_id));
  assert.ok(report.if_fixed.technical_score > report.planes.plane1_technical.score);
  // Every place the owner reads the first problems says what fixing them is worth, in the same words.
  const said = /먼저 볼 문제 3개\(1~3번\)를 고치면 이 검사의 기술 점수가 [\d.]+점에서 [\d.]+점이 됩니다/;
  for (const text of [renderTerminalSummary(report, { lang: 'ko' }), renderReportMarkdown(report, { lang: 'ko' }),
    renderFixesMarkdown(report, { lang: 'ko' }), renderReportHtml(report, { lang: 'ko' })]) assert.match(text, said);
  // One problem is named without a range (it read 「1개(1~1번)」).
  const one = { ...report, clusters: report.clusters.filter(cluster => cluster.check_id === problemsOf(report)[0].check_id) };
  assert.match(renderTerminalSummary(one, { lang: 'ko' }), /먼저 볼 문제 1개\(1번\)를 고치면/);
  // A partial run shows no score, so it shows no score after fixing either.
  const partial = { ...report, comparison_profile: { ...report.comparison_profile, lens: 'technical' } };
  for (const text of [renderTerminalSummary(partial, { lang: 'ko' }), renderReportMarkdown(partial, { lang: 'ko' }), renderReportHtml(partial, { lang: 'ko' })])
    assert.doesNotMatch(text, /고치면 이 검사의 기술 점수가/);
});
