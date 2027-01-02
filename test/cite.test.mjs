import test from 'node:test';
import assert from 'node:assert/strict';
import { compareCitations, judgeAnswer, parseNaverBriefing } from '../src/cite.mjs';
import { askAnthropic, CITE_RUNNERS, CITE_TOOLS, pickCiteRunner, resolveSources, runCite } from '../src/cite-runner.mjs';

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
  const first = await runCite({ url: 'https://youthdc.com', runner: 'claude', ask, count: 2, readSite: async () => '' });
  assert.deepEqual(first.rows.map(r => [r.question, r.cited ?? null, r.error ?? null]), [['q1', true, null], ['q2', null, 'rate limited']]);
  assert.deepEqual(first.summary, { asked: 1, cited: 1, unsure: 0, address_only: 0, mentioned_only: 0, failed: 1 });
  asked.length = 0;
  const second = await runCite({ url: 'https://youthdc.com', runner: 'claude', ask, baseline: first });
  assert.deepEqual(asked, ['q1', 'q2']);
  assert.equal(second.change.unchanged, 1);
});

test('no questions written ends with the engine reason and --question, for every engine; the page text is offered', async () => {
  const { CiteError } = await import('../src/cite-runner.mjs');
  // As measured with claude on youthdc.com: web search found only a domain-sale listing and no questions came back.
  const empty = '{"questions":[],"note":"이 도메인은 판매 중이라는 목록만 찾았습니다."}';
  for (const runner of ['claude', 'codex', 'anthropic']) {
    const prompts = [];
    const ask = async prompt => { prompts.push(prompt); return { text: empty, sources: [] }; };
    await assert.rejects(runCite({ url: 'https://youthdc.com', runner, ask, count: 2, readSite: async () => '청춘 주야간보호 · 전주시 노인 돌봄' }),
      error => error instanceof CiteError && /손님 질문을 만들지 못해/.test(error.message) && /판매 중/.test(error.message) && /--question/.test(error.message));
    assert.equal(prompts.length, 1);
    assert.match(prompts[0], /청춘 주야간보호 · 전주시 노인 돌봄/);
  }
  // JSON after prose and a brace is still read.
  const ask = async prompt => prompt.includes('Search the web') ? { text: '검색 결과 {요약} 입니다.\n```json\n{"questions":["q1"]}\n```', sources: [] }
    : { text: '답변', sources: [] };
  const result = await runCite({ url: 'https://youthdc.com', runner: 'claude', ask, count: 2, readSite: async () => '' });
  assert.deepEqual(result.rows.map(row => row.question), ['q1']);
});

test('Claude API sources are the pages the answer cites, not every search result', async () => {
  const fetchImpl = async () => new Response(JSON.stringify({ stop_reason: 'end_turn', content: [
    { type: 'web_search_tool_result', content: [{ type: 'web_search_result', url: 'https://youthdc.com/' }] },
    { type: 'text', text: '센터 정보입니다.', citations: [{ type: 'web_search_result_location', url: 'https://other.example/a' }] },
  ] }), { status: 200 });
  const answer = await askAnthropic('q', { env: { ANTHROPIC_API_KEY: 'test' }, system: 's', fetchImpl });
  assert.deepEqual(answer.sources, ['https://other.example/a']);
});

test('agy is removed from cite runners and tools', () => {
  assert.equal(CITE_TOOLS.includes('agy'), false);
  assert.equal(CITE_RUNNERS.includes('agy'), false);
  assert.equal(pickCiteRunner('agy', {}), null);
});

test('an address written in the answer is not a citation, and unresolved redirect sources leave the answer undecided', async () => {
  const { askEngine } = await import('../src/cite-runner.mjs');
  const host = 'youthdc.com';
  // The answer writes the homepage address in its prose; its sources are other sites.
  const prose = judgeAnswer({ host, text: '더청춘(https://youthdc.com)에 문의하세요.\n\n### 출처\n- https://longtermcare.or.kr/x' });
  assert.deepEqual([prose.cited, prose.address_written, prose.other_sites], [false, true, ['longtermcare.or.kr']]);
  // Grounding redirect sources go through vertexaisearch.cloud.google.com: the Location header names the site,
  // a domain label is the fallback, and a link with neither is counted as unresolved.
  const redirect = n => 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/R' + n;
  const text = '추천합니다.\n\n### 출처\n- [blog](' + redirect(1) + ')\n- [youthdc.com](' + redirect(2) + ')\n- [기사](' + redirect(3) + ')';
  const opened = [];
  const fetchImpl = async (url, init) => {
    opened.push([url, init.redirect]);
    if (url === redirect(1)) return new Response(null, { status: 302, headers: { location: 'https://blog.example/post' } });
    return new Response(null, { status: 500 });
  };
  const ask = async () => ({ text, sources: [], sources_from_text: true });
  const answer = await askEngine('claude', 'q', { ask, fetchImpl });
  assert.deepEqual(answer.sources.sort(), ['https://blog.example/post', 'https://youthdc.com/']);
  assert.equal(answer.unresolved, 1);
  assert.ok(opened.every(([, mode]) => mode === 'manual'));
  const unsure = judgeAnswer({ host: 'other.example', text, sources: answer.sources, unresolved: answer.unresolved });
  assert.deepEqual([unsure.cited, unsure.unresolved_sources, unsure.other_sites.includes('vertexaisearch.cloud.google.com')], [false, 1, false]);
});

test('resolveSources blocks private and loopback SSRF targets directly and in redirect locations', async () => {
  const redirect = n => 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/R' + n;
  const fetched = [];
  const fetchImpl = async url => {
    fetched.push(url);
    if (url === redirect(1)) return new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/admin' } });
    if (url === redirect(2)) return new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data/' } });
    return new Response(null, { status: 302, headers: { location: 'https://public.example/guide' } });
  };
  const result = await resolveSources(
    ['http://127.0.0.1/secret', 'http://169.254.169.254/latest/meta-data/', redirect(1), redirect(2), redirect(3)],
    '',
    { fetchImpl },
  );
  assert.deepEqual(result.sources, ['https://public.example/guide']);
  assert.equal(result.unresolved, 2);
  assert.equal(fetched.some(url => url.includes('127.0.0.1') || url.includes('169.254.169.254')), false);
});

test('runCite runs questions with bounded concurrency of 3 while preserving row order and stopping on permanent failure', async () => {
  let active = 0;
  let peak = 0;
  const questions = ['q1', 'q2', 'q3', 'q4', 'q5'];
  const result = await runCite({
    url: 'https://youthdc.com',
    runner: 'claude',
    questions,
    ask: async prompt => {
      active++;
      peak = Math.max(peak, active);
      const n = Number(prompt.slice(1));
      await new Promise(resolve => setTimeout(resolve, (6 - n) * 10));
      active--;
      return { text: '답변 ' + prompt + '\nSOURCES:\nhttps://youthdc.com/' + n, sources: [] };
    },
  });
  assert.equal(peak, 3);
  assert.deepEqual(result.rows.map(row => row.question), questions);
  assert.ok(result.rows.every(row => row.cited));

  const perm = await runCite({
    url: 'https://youthdc.com',
    runner: 'claude',
    concurrency: 1,
    questions: ['q1', 'q2', 'q3'],
    ask: async () => { throw new Error('claude exited with 1: Authentication error: not signed in'); },
  });
  assert.deepEqual(perm.rows.map(row => Boolean(row.not_asked)), [false, true, true]);
});
