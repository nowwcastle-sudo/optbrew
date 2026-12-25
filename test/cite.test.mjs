import test from 'node:test';
import assert from 'node:assert/strict';
import { compareCitations, judgeAnswer, parseNaverBriefing } from '../src/cite.mjs';
import { askAnthropic, runCite } from '../src/cite-runner.mjs';

test('a citation counts only for the site itself, and a name without a link is told apart', () => {
  const host = 'youthdc.com';
  const cited = judgeAnswer({ host, text: '참고: https://www.youthdc.com/about 그리고 https://m.youthdc.com/', sources: ['https://longtermcare.or.kr/x'] });
  assert.equal(cited.cited, true);
  assert.deepEqual(cited.other_sites, ['longtermcare.or.kr']);
  const lookalike = judgeAnswer({ host, text: 'https://youthdc.com.example.net/ https://notyouthdc.com/' });
  assert.equal(lookalike.cited, false);
  const named = judgeAnswer({ host, brand: '더청춘', text: '남양주에는 더청춘 주야간보호센터가 있습니다.' });
  assert.deepEqual([named.cited, named.mentioned], [false, true]);
});

test('a saved Naver page gives the AI Briefing sources, and a page without one says so', () => {
  const page = '<div data-block-id="ai-briefing/x">{"meta":{"query":"\\uc7a5\\uae30\\uc694\\uc591"},"body":{"sources":[{"title":"a","url":"https://www.nhis.or.kr/a.html"},{"url":"https:\\/\\/news.example.com\\/1"}]},"feedback":{"query":"x"}}</div>';
  assert.deepEqual(parseNaverBriefing(page), { found: true, query: '장기요양', sources: ['https://www.nhis.or.kr/a.html', 'https://news.example.com/1'] });
  assert.equal(parseNaverBriefing('<html>검색 결과</html>').found, false);
});

test('a recheck reports questions newly cited and no longer cited', () => {
  const row = (question, cited) => ({ engine: 'claude', question, cited, mentioned: false, cited_urls: cited ? ['https://a.com/'] : [], other_sites: [] });
  const change = compareCitations({ rows: [row('q1', false), row('q2', true), row('q3', false)] },
    { rows: [row('q1', true), row('q2', false), row('q3', false), row('new', true)] });
  assert.deepEqual([change.gained.map(r => r.question), change.lost.map(r => r.question), change.unchanged], [['q1'], ['q2'], 1]);
});

test('a failed answer is recorded, not fatal, and a recheck reuses the earlier questions', async () => {
  const asked = [];
  const ask = async prompt => {
    asked.push(prompt);
    if (prompt.includes('Search the web for this website')) return { text: '{"questions":["q1","q2"]}', sources: [] };
    if (prompt === 'q2') throw new Error('rate limited');
    return { text: '답변\nSOURCES:\nhttps://youthdc.com/price', sources: [] };
  };
  const first = await runCite({ url: 'https://youthdc.com', runner: 'claude', ask, count: 2 });
  assert.deepEqual(first.rows.map(r => [r.question, r.cited ?? null, r.error ?? null]), [['q1', true, null], ['q2', null, 'rate limited']]);
  assert.deepEqual(first.summary, { asked: 1, cited: 1, mentioned_only: 0, failed: 1 });
  asked.length = 0;
  const second = await runCite({ url: 'https://youthdc.com', runner: 'claude', ask, baseline: first });
  assert.deepEqual(asked, ['q1', 'q2']);
  assert.equal(second.change.unchanged, 1);
});

test('Claude API sources are the pages the answer cites, not every search result', async () => {
  const fetchImpl = async () => new Response(JSON.stringify({ stop_reason: 'end_turn', content: [
    { type: 'web_search_tool_result', content: [{ type: 'web_search_result', url: 'https://youthdc.com/' }] },
    { type: 'text', text: '센터 정보입니다.', citations: [{ type: 'web_search_result_location', url: 'https://other.example/a' }] },
  ] }), { status: 200 });
  const answer = await askAnthropic('q', { env: { ANTHROPIC_API_KEY: 'test' }, system: 's', fetchImpl });
  assert.deepEqual(answer.sources, ['https://other.example/a']);
});

test('agy: answer links come from the text, and an empty answer is a failure, not "not cited"', async () => {
  const { mkdtemp, writeFile, chmod, readFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { askEngine, parseAgyOutput } = await import('../src/cite-runner.mjs');
  // agy 1.6.1 with a denied terminal tool: SUCCESS, exit 0, empty response.
  assert.throws(() => parseAgyOutput('{"status":"SUCCESS","response":"","denied_actions":["run_command"]}'), /empty answer.*run_command/);
  assert.throws(() => parseAgyOutput('{"status":"ERROR","error":"not signed in"}'), /not signed in/);
  // The fake agy below is a POSIX script; Windows starts agy through its own launcher.
  if (process.platform === 'win32') return;
  const dir = await mkdtemp(join(tmpdir(), 'fake-agy-'));
  try {
    const log = join(dir, 'log.json');
    await writeFile(join(dir, 'agy'), `#!/usr/bin/env node
require('node:fs').writeFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)));
console.log(JSON.stringify({ conversation_id: 'c1', status: 'SUCCESS', response: '추천합니다.\\n\\n### 출처 URL\\n- https://a.com/menu', num_turns: 3 }));`);
    await chmod(join(dir, 'agy'), 0o755);
    const answer = await askEngine('agy', '전주 카페 추천해 줘', { env: { ...process.env, PATH: dir + ':' + process.env.PATH } });
    assert.deepEqual(answer.sources, ['https://a.com/menu']);
    assert.equal(answer.sources_from_text, true);
    const args = JSON.parse(await readFile(log, 'utf8'));
    assert.equal(args[0], '-p');
    assert.match(args[1], /Do not run terminal commands/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
