import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runSecondCheck } from '../src/second-check.mjs';

const origin = 'https://shop.example';
const page = (path, html) => ({ url: origin + path, normalized_url: origin + path, status: 200, html });
const fail = (check_id, path, reason) => ({ check_id, status: 'fail', reason, url: origin + path, normalized_url: origin + path });

test('a rule finding the AI says its page contradicts goes to the check-by-eye list with the reason; the rest stay', async () => {
  const pages = [page('/', '<title>D-2·D-4 비자</title><h1>비자</h1>'), page('/about', '<title>About</title><p>text</p>')];
  const checks = [fail('title-present-unique', '/', 'title_word_repeated'), fail('heading-h1-structure', '/about', 'h1_count')];
  let prompt;
  const ask = async text => {
    prompt = text;
    return JSON.stringify({ entries: [{ id: 0, fits_page: 'no', fix_safe: 'no', why: '비자 코드 앞 글자입니다' },
      { id: 1, fits_page: 'yes', fix_safe: 'no', why: '예시가 한 주소입니다' }] });
  };
  const out = await runSecondCheck({ checks, anomalies: [], pages, runner: 'claude', ask, site: origin + '/' });
  assert.match(prompt, /D-2·D-4 비자/);
  // Only "does not fit this page" moves a finding; a doubt about the fix alone does not.
  assert.deepEqual(out.checks.filter(row => row.status === 'fail').map(row => row.check_id), ['heading-h1-structure']);
  assert.deepEqual(out.anomalies.map(row => [row.check_id, row.review_note, row.review_why]),
    [['title-present-unique', 'ai_doubt', '비자 코드 앞 글자입니다']]);
  // A runner that fails leaves every finding where it was.
  const failed = await runSecondCheck({ checks, anomalies: [], pages, runner: 'claude', ask: async () => { throw new Error('limit'); } });
  assert.equal(failed.checks.filter(row => row.status === 'fail').length, 2);
  assert.match(failed.receipt.failed, /limit/);
});
