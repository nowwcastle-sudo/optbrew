import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pickRunner, run, runJudge } from '../src/judge-runner.mjs';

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

test('AI tool arguments reach the program unchanged, with no shell in between (Windows .cmd shim too)', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'optbrew-run-'));
  try {
    const script = join(dir, 'echo-args.mjs');
    await writeFile(script, 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.stringify({args:process.argv.slice(2),stdin:s})));');
    const tricky = ['', 'a b', 'quote"inside', 'amp&pipe|lt<gt>', '%PATH%', 'caret^', 'back\\slash\\', '{"json":1}',
      'C:\\Path With Space\\answer.txt', 'Answer with JSON only: {"entries":[{"url":"..."}]}'];
    const viaNode = JSON.parse(await run('node', [script, ...tricky], 'page & text', { env: process.env, cwd: dir }));
    assert.deepEqual(viaNode, { args: tricky, stdin: 'page & text' });
    if (process.platform === 'win32') {
      await writeFile(join(dir, 'echo-shim.cmd'), '@node "%~dp0echo-args.mjs" %*\r\n');
      const env = { ...process.env, PATH: dir + ';' + (process.env.PATH ?? process.env.Path) };
      const viaShim = JSON.parse(await run('echo-shim', tricky, 'x', { env, cwd: dir }));
      assert.deepEqual(viaShim.args, tricky);
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('AI review runs batches side by side, at most three at once, and keeps results in batch order', async () => {
  const batches = Array.from({ length: 5 }, (_, i) => ({ batch_id: 'b0' + (i + 1),
    pages: [{ url: 'https://a.test/' + i, units: ['answer_clarity'], evidence_sha256: 'h' + i, text_utf8: 'x' }] }));
  let running = 0;
  let peak = 0;
  const result = await runJudge({ queue: { eval_version: 'v', rubric: 'r', batches }, runner: 'test', ask: async prompt => {
    running++;
    peak = Math.max(peak, running);
    const i = Number(prompt.match(/a\.test\/(\d)/)[1]);
    // Later batches answer first, so finishing order differs from batch order.
    await new Promise(resolve => setTimeout(resolve, 30 - i * 5));
    running--;
    if (i === 3) throw new Error('quota');
    return JSON.stringify({ entries: [{ url: 'https://a.test/' + i, unit_id: 'answer_clarity', verdict: 'pass', quote: 'Q' }] });
  } });
  assert.equal(peak, 3);
  assert.deepEqual(result.entries.map(row => row.url), [0, 1, 2, 4].map(i => 'https://a.test/' + i));
  assert.deepEqual(result.failures, [{ batch_id: 'b04', error: 'quota' }]);
});
