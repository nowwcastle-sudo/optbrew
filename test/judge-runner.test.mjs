import assert from 'node:assert/strict';
import test from 'node:test';
import { pickRunner, runJudge } from '../src/judge-runner.mjs';

test('AI review keeps only answers for queued pages and units, records failed batches, and needs a tool or key', async () => {
  const queue = { eval_version: 'v', rubric: 'r', batches: [
    { batch_id: 'b01', pages: [{ url: 'https://a.test/', units: ['answer_clarity'], evidence_sha256: 'h1', text_utf8: 'x' }] },
    { batch_id: 'b02', pages: [{ url: 'https://a.test/b', units: ['claim_support'], evidence_sha256: 'h2', text_utf8: 'y' }] },
  ] };
  const answers = ['```json\n{"entries":[' +
    '{"url":"https://a.test/","unit_id":"answer_clarity","verdict":"pass","quote":"Q","reason":"ok","evidence_sha256":"forged"},' +
    '{"url":"https://a.test/","unit_id":"claim_support","verdict":"fail","quote":"Q"},' +
    '{"url":"https://evil.test/","unit_id":"answer_clarity","verdict":"pass","quote":"Q"}]}\n```'];
  const result = await runJudge({ queue, runner: 'test', ask: async () => {
    if (!answers.length) throw new Error('quota');
    return answers.shift();
  } });
  assert.deepEqual(result.entries, [{ url: 'https://a.test/', unit_id: 'answer_clarity', verdict: 'pass', quote: 'Q',
    reason: 'ok', evidence_sha256: 'h1' }]);
  assert.deepEqual(result.failures, [{ batch_id: 'b02', error: 'quota' }]);
  assert.equal(pickRunner('auto', { PATH: '' }), null);
  assert.equal(pickRunner('auto', { PATH: '', ANTHROPIC_API_KEY: 'k' }), 'anthropic');
  assert.equal(pickRunner('gpt', {}), null);
});
