import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { codexArgs, pickRunner, run, runJudge } from '../src/judge-runner.mjs';
import { aiReviewFailureNote } from '../src/report/terminal.mjs';
import { judgeProgressLine } from '../lib/cli.mjs';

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
    if (!answers.length) throw new Error('model overloaded');
    return answers.shift();
  } });
  assert.deepEqual(result.entries, [{ url: 'https://a.test/', unit_id: 'answer_clarity', verdict: 'pass', quote: 'Q',
    reason: 'ok', evidence_sha256: 'h1' }]);
  assert.deepEqual(result.failures, [{ batch_id: 'b02', error: 'model overloaded', kind: 'other' }]);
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
    if (i === 3) throw new Error('model overloaded');
    return JSON.stringify({ entries: [{ url: 'https://a.test/' + i, unit_id: 'answer_clarity', verdict: 'pass', quote: 'Q' }] });
  } });
  assert.equal(peak, 3);
  assert.deepEqual(result.entries.map(row => row.url), [0, 1, 2, 4].map(i => 'https://a.test/' + i));
  assert.deepEqual(result.failures, [{ batch_id: 'b04', error: 'model overloaded', kind: 'other' }]);
});

test('the deadline holds when a process the tool started keeps the output open', { timeout: 30_000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'optbrew-hold-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  // The tool hands work to a detached helper that inherits stdout and outlives the tool, as a native program can.
  const script = join(dir, 'hold.mjs');
  await writeFile(script, 'import { spawn } from "node:child_process";' +
    'const c = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { detached: true, stdio: ["ignore", "inherit", "inherit"] });' +
    'console.error("helper " + c.pid); c.unref(); setTimeout(() => {}, 60000);');
  const started = Date.now();
  let helper;
  await assert.rejects(run(process.execPath, [script], '', { env: { ...process.env, OPTBREW_AI_TIMEOUT_S: '0.5' }, cwd: dir })
    .catch(error => { helper = Number(error.message.match(/helper (\d+)/)?.[1]); throw error; }), /timed out after 1 s|timed out after 0 s/);
  if (helper) t.after(() => { try { process.kill(helper); } catch {} });
  assert.ok(Date.now() - started < 10_000, 'gave up ' + (Date.now() - started) + ' ms after start');
});

test('codex review runs light (no config.toml, skills, web search or standing instructions) and keeps a late answer',
  { timeout: 30_000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'optbrew-codex-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  // A stand-in codex that writes its answer, then keeps running past the deadline.
  const body = 'const fs = require("node:fs"); const a = process.argv.slice(2);' +
    'fs.writeFileSync(a[a.indexOf("--output-last-message") + 1], JSON.stringify({ args: a, entries: [' +
    '{ url: "https://a.test/", unit_id: "answer_clarity", verdict: "pass", quote: "Q" }] }));' +
    'setTimeout(() => {}, 60000);';
  if (process.platform === 'win32') {
    await writeFile(join(dir, 'fake-codex.cjs'), body);
    await writeFile(join(dir, 'codex.cmd'), '@"' + process.execPath + '" "' + join(dir, 'fake-codex.cjs') + '" %*\r\n');
  } else await writeFile(join(dir, 'codex'), '#!' + process.execPath + '\n' + body, { mode: 0o755 });
  const queue = { eval_version: 'v', rubric: 'r', batches: [
    { batch_id: 'b01', pages: [{ url: 'https://a.test/', units: ['answer_clarity'], evidence_sha256: 'h1', text_utf8: 'x' }] }] };
  const result = await runJudge({ queue, runner: 'codex', env: { ...process.env, PATH: dir + delimiter + process.env.PATH, OPTBREW_AI_TIMEOUT_S: '1' } });
  assert.deepEqual(result.failures, []);
  assert.equal(result.entries.length, 1);
  const args = codexArgs('/tmp/answer.txt');
  for (const flag of ['--ignore-user-config', 'project_doc_max_bytes=0', 'skills.include_instructions=false', 'web_search="disabled"']) {
    assert.ok(args.includes(flag), flag);
  }
  assert.ok(args.some(arg => arg.startsWith('developer_instructions=') && /Do not run commands/.test(arg)));
  assert.ok(codexArgs('/tmp/answer.txt', {}, { webSearch: 'live' }).includes('web_search="live"'));
});

test('a signed-out claude is named as the reason, with what to do next, and the other batches are not sent', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'optbrew-signedout-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  // What claude -p --output-format json prints when nobody is signed in: the reason is on standard output, exit 1.
  await writeFile(join(dir, 'fake-claude.cjs'), 'require("fs").appendFileSync(__dirname + "/calls", "x");' +
    'process.stdout.write(JSON.stringify({type:"result",is_error:true,result:"Authentication error: owner@example.com isn\'t signed in. Run /login"}));process.exit(1);\n');
  if (process.platform === 'win32') await writeFile(join(dir, 'claude.cmd'), '@"' + process.execPath + '" "%~dp0fake-claude.cjs" %*\r\n');
  else await writeFile(join(dir, 'claude'), '#!' + process.execPath + '\nrequire(__dirname + "/fake-claude.cjs");\n', { mode: 0o755 });
  const env = { ...process.env };
  delete env.Path;
  env.PATH = dir + delimiter + dirname(process.execPath) + delimiter + (process.env.PATH ?? process.env.Path ?? '');
  const batches = Array.from({ length: 6 }, (_, i) => ({ batch_id: 'b0' + (i + 1),
    pages: [{ url: 'https://a.test/' + i, units: ['answer_clarity'], evidence_sha256: 'h' + i, text_utf8: 'x' }] }));
  const lines = [];
  const result = await runJudge({ queue: { eval_version: 'v', rubric: 'r', batches }, runner: 'claude', concurrency: 1,
    env, onBatch: (batch, failed, outcome) => lines.push(outcome) });
  assert.equal((await readFile(join(dir, 'calls'), 'utf8')).length, 1);
  assert.equal(result.stopped, 'auth');
  assert.equal(result.failures.length, 6);
  assert.match(result.failures[0].error, /exited with 1: Authentication error: \[가림\] isn't signed in/);
  assert.deepEqual(lines.map(row => row.ok), [false]);
  const note = aiReviewFailureNote({ runner: 'claude', batches: 6, failures: result.failures, stopped: result.stopped }, 'ko');
  assert.match(note, /AI 내용 검토를 하지 못해/);
  assert.match(note, /`claude`를 한 번 실행해 로그인한 뒤 다시 하세요/);
  assert.match(note, /남은 묶음 5개는 묻지 않았습니다/);
  assert.doesNotMatch(note, /--ai claude/);
  assert.match(judgeProgressLine({ batch_id: 'b01' }, { lang: 'ko', outcome: lines[0] }), /^AI 검토 b01 실패: .*묻지 않습니다\)$/);
});
