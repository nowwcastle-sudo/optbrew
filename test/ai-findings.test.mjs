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

// An AI content finding must be readable where the owner reads the problems: its plain name, the sentence the
// AI quoted and the reason, never the internal id or a raw "fail".
test('AI content findings appear next to the problems with the quoted sentence and the reason', async t => {
  const http = createServer((req, res) => {
    if (req.url === '/robots.txt') return res.end('User-agent: *\nAllow: /');
    res.setHeader('content-type', 'text/html');
    res.end('<html><body><p>안녕하세요</p></body></html>');
  });
  http.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => http.close(resolve)));
  await once(http, 'listening');
  const root = await mkdtemp(join(tmpdir(), 'optbrew-ai-findings-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const receipt = await runAuditPipeline({ mode: 'preview', target: 'http://127.0.0.1:' + http.address().port + '/', cwd: root,
    noRepo: true, noRender: true, offline: true });
  const base = JSON.parse(await readFile(receipt.reports.json, 'utf8'));
  const url = base.pages[0].url;
  const report = { ...base, semantic_judgments: [
    { url, cluster_id: null, unit_id: 'freshness_truth', status: 'fail', quote: '2024년 가을 행사 신청 받습니다', reason: '행사 날짜가 이미 지났습니다.' },
    { url, cluster_id: null, unit_id: 'answer_clarity', status: 'pass', quote: '안녕하세요', reason: null },
  ] };
  const outputs = { terminal: renderTerminalSummary(report, { lang: 'ko' }), report: renderReportMarkdown(report, { lang: 'ko' }),
    fixes: renderFixesMarkdown(report, { lang: 'ko' }), html: renderReportHtml(report, { lang: 'ko' }) };
  for (const [name, text] of Object.entries(outputs)) {
    assert.match(text, /AI 내용 검사에서 고칠 곳 1건/, name);
    assert.match(text, /지난 내용·틀린 내용이 없는지/, name);
    assert.match(text, /2024년 가을 행사 신청 받습니다/, name);
    assert.match(text, /행사 날짜가 이미 지났습니다/, name);
    assert.doesNotMatch(text, /\*\*fail\*\*|최신성·정확성/, name);
  }
  // The passed row is not listed as something to fix.
  assert.doesNotMatch(outputs.terminal, /손님 질문에 바로 답하는지/);
});
