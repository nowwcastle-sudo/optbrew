// Causes found on the 22nd batch of unseen sites (2026-12-26). Each test pins one cause and keeps the true finding
// next to it, so the fix cannot hide a real problem.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sha256 } from '../src/cas.mjs';
import { buildJudgeQueue, fullBodies } from '../src/judge.mjs';
import { recheckAbsences } from '../src/absence-recheck.mjs';

const origin = 'https://sign.example';
const page = (path, html) => ({ url: origin + path, normalized_url: origin + path, status: 200,
  headers: { 'content-type': 'text/html' }, html, decoded_sha256: sha256(html), depth: 1 });
const cards = count => Array.from({ length: count }, (_, i) => '<li>스탠딩 사인 모델 ' + (i + 1) + '호, 알루미늄 프레임에 양면 인쇄.</li>').join('');
const intro = '<p>판매 제품은 모두 8종입니다. 매장 앞 입간판부터 실내 안내판까지 고를 수 있습니다. '.repeat(3) + '</p>';

test('a "disagrees with the site" freshness finding on a page never drawn is not confirmed; a passed date stands', async () => {
  // signmet: the HTML holds seven cards, a script adds the eighth; the AI read seven against "8종".
  const models = page('/models', '<html><body><main><h1>모델</h1>' + intro + '<ul>' + cards(7) + '</ul></main></body></html>');
  const queue = await buildJudgeQueue({ pages: [models], judgeMode: 'all' });
  const bodies = fullBodies({ queue, pages: [models], rendered: { rendered: [] } });
  const entries = [
    { url: models.url, unit_id: 'freshness_truth', verdict: 'fail', basis: 'contradicts_site', quote: '판매 제품은 모두 8종입니다.',
      reason: '8종이라 했지만 목록에는 7개뿐입니다.', evidence_sha256: models.decoded_sha256 },
    // Precedent: a date that has passed is in the quoted sentence itself (21st and 22nd batches: right every time).
    { url: models.url, unit_id: 'freshness_truth', verdict: 'fail', basis: 'date_passed', quote: '판매 제품은 모두 8종입니다.',
      reason: '2024년 행사를 진행 중이라고 씁니다.', evidence_sha256: models.decoded_sha256 },
  ];
  const receipt = await recheckAbsences({ judgeFileData: { entries }, queue, bodies, runner: 'claude', ask: async () => '{}' });
  assert.equal(receipt.undrawn, 1);
  assert.deepEqual([entries[0].verdict, entries[0].reason], ['unknown', 'absence_unverified']);
  assert.equal(entries[1].verdict, 'fail');
});

test('on the drawn page the count disagreement is asked again: eight cards answer it, seven keep it', async () => {
  const run = async drawnCards => {
    const models = page('/models', '<html><body><main><h1>모델</h1>' + intro + '<ul>' + cards(7) + '</ul></main></body></html>');
    const queue = await buildJudgeQueue({ pages: [models], judgeMode: 'all' });
    const rendered = { rendered: [{ url: models.url, rendered_html: models.html.replace(cards(7), cards(drawnCards)) }] };
    const bodies = fullBodies({ queue, pages: [models], rendered });
    const entry = { url: models.url, unit_id: 'freshness_truth', verdict: 'fail', basis: 'contradicts_site',
      quote: '판매 제품은 모두 8종입니다.', reason: '8종이라 했지만 목록에는 7개뿐입니다.', evidence_sha256: models.decoded_sha256 };
    let seen = '';
    const ask = async text => {
      seen = text;
      const eight = text.includes('스탠딩 사인 모델 8호');
      return JSON.stringify({ entries: [{ id: '0:0', verdict: eight ? 'answered' : 'still',
        quote: eight ? '스탠딩 사인 모델 8호, 알루미늄 프레임에 양면 인쇄.' : '', why: '' }] });
    };
    await recheckAbsences({ judgeFileData: { entries: [entry] }, queue, bodies, runner: 'claude', ask });
    return { entry, seen };
  };
  const added = await run(8);
  assert.match(added.seen, /스탠딩 사인 모델 8호/);
  assert.equal(added.entry.verdict, 'pass');
  // The same seven cards on the drawn page: the finding is right and stays.
  const same = await run(7);
  assert.equal(same.entry.verdict, 'fail');
});
