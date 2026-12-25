import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runAuditPipeline } from '../src/pipeline.mjs';
import { renderTerminalSummary } from '../src/report/terminal.mjs';
import { renderFixesMarkdown, renderReportMarkdown } from '../src/report/md.mjs';
import { renderReportHtml } from '../src/report/html.mjs';

// youthdc.com with --ai (2026-12-25): the first line said 「급한 문제 없음」 above a [급함] AI content problem, and the
// "fix the first 3 → 100" sentence counted that AI problem, which does not move the technical score.
test('AI content problems: readable with their sentence and reason, counted in the first line, not in the score promise', async t => {
  const body = '<p>지역 최고의 돌봄 서비스를 제공합니다. 어르신 주간보호와 방문요양을 함께 운영합니다. 2024년 3월 신규 이용자를 모집 중입니다.</p>';
  const http = createServer((req, res) => {
    if (req.url === '/robots.txt') return res.end('User-agent: *\nAllow: /');
    if (req.url !== '/') { res.statusCode = 404; return res.end('no'); }
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end('<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>청춘 돌봄</title></head><body><h1>청춘 돌봄</h1>' + body.repeat(4) + '</body></html>');
  });
  http.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => http.close(resolve)));
  await once(http, 'listening');
  const url = 'http://127.0.0.1:' + http.address().port + '/';
  const root = await mkdtemp(join(tmpdir(), 'optbrew-ai-findings-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const judgeAsk = async () => JSON.stringify({ entries: [
    // An outdated statement is a problem; an unsupported boast at worst is something to polish.
    { url, unit_id: 'freshness_truth', verdict: 'fail', basis: 'date_passed', quote: '2024년 3월 신규 이용자를 모집 중입니다', reason: '2024년 3월 모집을 지금도 진행 중이라고 씁니다.' },
    { url, unit_id: 'claim_support', verdict: 'fail', quote: '지역 최고의 돌봄 서비스를 제공합니다', reason: '「최고」라는 말에 근거가 없습니다.' },
    { url, unit_id: 'answer_clarity', verdict: 'pass', quote: '어르신 주간보호와 방문요양을 함께 운영합니다', reason: '' },
    { url, unit_id: 'source_transparency', verdict: 'partial', quote: '어르신 주간보호와 방문요양을 함께 운영합니다', reason: '운영하는 곳의 연락처가 없습니다.' },
  ] });
  const receipt = await runAuditPipeline({ mode: 'preview', target: url, cwd: root, noRepo: true, noRender: true, offline: true,
    ai: 'claude', env: { PATH: '' }, judgeAsk });
  const report = JSON.parse(await readFile(receipt.reports.json, 'utf8'));
  const first = report.clusters.find(cluster => cluster.check_id === 'freshness_truth');
  assert.equal(report.clusters.find(cluster => cluster.check_id === 'claim_support'), undefined);
  assert.equal(first?.severity, 'P1');
  const surfaces = r => ({ terminal: renderTerminalSummary(r, { lang: 'ko' }), report: renderReportMarkdown(r, { lang: 'ko' }),
    fixes: renderFixesMarkdown(r, { lang: 'ko' }), html: renderReportHtml(r, { lang: 'ko' }) });
  for (const [name, text] of Object.entries(surfaces(report))) {
    assert.match(text, /지난 내용·틀린 내용이 없는지/, name);
    assert.match(text, /2024년 3월 신규 이용자를 모집 중입니다/, name);
    assert.match(text, /2024년 3월 모집을 지금도 진행 중이라고 씁니다/, name);
    assert.doesNotMatch(text, /\*\*fail\*\*|주장 근거 —/, name);
  }
  // The score sentence names only technical problems; the AI one is said not to count.
  const terminal = surfaces(report).terminal;
  const aiNumber = terminal.split('\n').find(line => /지난 내용·틀린 내용이 없는지/.test(line)).trim()[0];
  assert.match(terminal, new RegExp(aiNumber + '번은 AI 내용 검사 문제라 기술 점수에 들어가지 않습니다'));
  assert.doesNotMatch(terminal, /먼저 볼 문제 3개\(1~3번\)를 고치면/);
  // A site whose technical checks have no urgent problem is still not shown as 「급한 문제 없음」 above an urgent AI problem.
  const technicalOnly = { ...report, ship_readiness: 'ready', p1_fail_count: 0,
    clusters: report.clusters.filter(cluster => cluster.check_id === 'freshness_truth' || cluster.severity === 'P2') };
  for (const [name, text] of Object.entries(surfaces(technicalOnly)).filter(([name]) => name !== 'fixes')) {
    assert.match(text, /급한 문제 1가지\(AI 내용 검사에서 찾음 · 기술 항목에는 급한 문제 없음\)/, name);
    assert.doesNotMatch(text, /점검 결과(:| ·) 급한 문제 없음/, name);
  }
  // The page was not drawn (no browser here), so the "unsupported" and "no source" findings are not confirmed: they go
  // to the check-by-eye list with what the AI said, and the outdated statement still stands.
  const undrawn = report.sieve_anomalies.filter(row => row.review_note === 'absence_undrawn');
  assert.deepEqual(undrawn.map(row => row.check_id).sort(), ['claim_support', 'source_transparency']);
  assert.match(surfaces(report).report, /손님이 보는 화면으로 다시 확인하지 못했습니다[\s\S]*운영하는 곳의 연락처가 없습니다/);
  assert.doesNotMatch(surfaces(report).fixes, /## 다듬으면 좋은 곳/);
  assert.equal(receipt.exit_code, 0);
});

test('one sentence caught by two AI checks is one place to polish with both reasons', async () => {
  const quote = '가족휴가제는 연 10일입니다.';
  const report = { target: { url: 'https://example.kr/', lang: 'ko' }, pages: [], planes: {}, semantic_judgments: [
    { unit_id: 'claim_support', status: 'partial', url: 'https://example.kr/a', quote, reason: '근거가 없습니다.' },
    { unit_id: 'source_transparency', status: 'partial', url: 'https://example.kr/a', quote, reason: '출처가 없습니다.' },
  ] };
  const { aiSummaryLine } = await import('../src/report/ai-findings.mjs');
  assert.match(aiSummaryLine(report, 'ko'), /다듬으면 좋은 곳 1곳\./);
  const md = renderFixesMarkdown(report, { lang: 'ko' });
  assert.match(md, /다듬으면 좋은 곳 \(AI 내용 검사, 1곳\)/);
  assert.match(md, /근거가 없습니다\. \/ 「[^」]+」 출처가 없습니다\./);
});
