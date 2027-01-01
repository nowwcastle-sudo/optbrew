import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyGaps } from '../src/cite-gap.mjs';
import { runCite } from '../src/cite-runner.mjs';
import { renderCiteMarkdown } from '../src/cite.mjs';

const theirs = { url: 'https://other-center.kr/guide', text: '주야간보호 이용 안내. 본인부담금은 하루 약 1만 원입니다. 등급을 받은 어르신은 누구나 신청할 수 있습니다. ' + '안내 '.repeat(60) };
const ours = { url: 'https://youthdc.com/', text: '더청춘 주야간보호센터입니다. 등급을 받은 어르신은 누구나 신청할 수 있습니다. ' + '소개 '.repeat(60) };

// The AI's list is not trusted: a quote must be on the cited page and must not already be on ours.
test('a gap stays only when its quote is on the cited page and missing from ours', () => {
  const kept = verifyGaps([
    { point: '하루 이용 비용', quote: '본인부담금은 하루 약 1만 원입니다.' },
    { point: '지어낸 문장', quote: '저희 센터는 24시간 운영합니다.' },
    { point: '이미 있는 내용', quote: '등급을 받은 어르신은 누구나 신청할 수 있습니다.' },
  ], theirs, ours);
  assert.deepEqual(kept, [{ point: '하루 이용 비용', quote: '본인부담금은 하루 약 1만 원입니다.' }]);
});

test('a question the site was not cited for gets the cited page compared, and cite.md shows the evidence', async () => {
  const ask = async prompt => prompt.includes('PAGE A')
    ? { text: '{"gaps":[{"point":"하루 이용 비용","quote":"본인부담금은 하루 약 1만 원입니다."}]}', sources: [] }
    : { text: '다른 센터를 추천합니다. SOURCES: https://other-center.kr/guide', sources: ['https://other-center.kr/guide'] };
  const readPage = async url => url.startsWith('https://other-center.kr') ? theirs : url.startsWith('https://youthdc.com') ? ours : null;
  const result = await runCite({ url: 'https://youthdc.com', runner: 'claude', ask, readPage, questions: ['남양주 주야간보호 비용은?'] });
  assert.equal(result.gaps.length, 1);
  assert.equal(result.gaps[0].cited_url, 'https://other-center.kr/guide');
  assert.match(renderCiteMarkdown(result), /확인한 우리 페이지 · https:\/\/youthdc.com\/ 등 1쪽[\s\S]*하루 이용 비용 — 근거: 「본인부담금은 하루 약 1만 원입니다\.」/);
});

// An empty comparison says why: all cited, a cited page blocked by robots.txt, or no verified difference.
test('cite.md says why there is no comparison with the pages cited instead', async () => {
  const cited = async () => ({ text: '더청춘을 추천합니다. SOURCES: https://youthdc.com/', sources: ['https://youthdc.com/'] });
  const all = await runCite({ url: 'https://youthdc.com', runner: 'claude', ask: cited, readPage: async () => ours, questions: ['남양주 주야간보호 추천'] });
  assert.match(renderCiteMarkdown(all), /모든 질문에서 우리 사이트가 인용되어 비교할 질문이 없습니다/);
  const other = async prompt => prompt.includes('PAGE A') ? { text: '{"gaps":[]}', sources: [] }
    : { text: '다른 센터를 추천합니다. SOURCES: https://other-center.kr/guide', sources: ['https://other-center.kr/guide'] };
  const blocked = await runCite({ url: 'https://youthdc.com', runner: 'claude', ask: other, questions: ['남양주 주야간보호 비용은?'],
    readPage: async (url, { onFail } = {}) => url.startsWith('https://youthdc.com') ? ours : (onFail?.('robots'), null) });
  assert.match(renderCiteMarkdown(blocked), /남양주 주야간보호 비용은\? · 대신 인용된 페이지가 robots\.txt로 자동 접속을 막아 열지 않았습니다/);
  const same = await runCite({ url: 'https://youthdc.com', runner: 'claude', ask: other, questions: ['남양주 주야간보호 비용은?'],
    readPage: async url => url.startsWith('https://other-center.kr') ? theirs : ours });
  assert.match(renderCiteMarkdown(same), /실제로 있고 우리 페이지에 없는 문장은 확인되지 않았습니다/);
});

test('findCitationGaps runs gap comparisons concurrently (up to 3) while preserving question order', async () => {
  const { findCitationGaps } = await import('../src/cite-gap.mjs');
  const rows = [
    { engine: 'claude', question: 'q1', cited: false, other_urls: ['https://other-center.kr/1'] },
    { engine: 'claude', question: 'q2', cited: false, other_urls: ['https://other-center.kr/2'] },
    { engine: 'claude', question: 'q3', cited: false, other_urls: ['https://other-center.kr/3'] },
  ];
  let active = 0;
  let peak = 0;
  const gaps = await findCitationGaps({
    rows,
    siteUrl: 'https://youthdc.com',
    host: 'youthdc.com',
    readPage: async url => url.startsWith('https://other-center.kr') ? { ...theirs, url } : ours,
    ask: async prompt => {
      active++;
      peak = Math.max(peak, active);
      const delayMs = prompt.includes('"q1"') ? 40 : prompt.includes('"q2"') ? 20 : 5;
      await new Promise(resolve => setTimeout(resolve, delayMs));
      active--;
      return '{"gaps":[{"point":"하루 이용 비용","quote":"본인부담금은 하루 약 1만 원입니다."}]}';
    },
  });
  assert.equal(peak, 3);
  assert.deepEqual(gaps.map(gap => gap.question), ['q1', 'q2', 'q3']);
});
