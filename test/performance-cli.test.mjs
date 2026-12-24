import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../lib/cli.mjs';

test('performance CLI writes a new offline summary without printing private provider identities', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'optbrew-performance-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const standard = {
    provider: 'google-search-console', account: 'internal-acct-007', asset: 'internal-web-173',
    metric: 'search_clicks', definition: 'v1', grain: 'window', filters: { surface: 'web', cohort_code: 'private-cohort-42' },
    start: '2026-11-01', end: '2026-11-07', timezone: 'America/Los_Angeles', unit: 'count',
    currency: null, attribution: 'platform', collected_at: '2026-12-19T06:00:00Z', state: 'complete', value: 5,
  };
  const payload = JSON.stringify({ version: 1, rows: [standard,
    { ...standard, metric: 'search_impressions', state: 'delayed', value: 0 }] });
  await writeFile(join(cwd, 'owner-export.json'), payload);
  const io = { cwd, stdout: { write() {} }, stderr: { write() {} } };
  const args = ['performance', '--import', 'owner-export.json', '--out', 'report', '--lang', 'en'];
  assert.equal(await main(args, io), 0);
  const html = await readFile(join(cwd, 'report', 'performance.html'), 'utf8');
  assert.match(html, /Search clicks/);
  assert.match(html, /Delayed/);
  assert.match(html, /Operator-supplied aggregate file/);
  assert.match(html, /Provided value/);
  assert.match(html, /File origin and values have not been independently verified/);
  assert.doesNotMatch(html, /Official export/);
  assert.match(html, /America\/Los_Angeles/);
  assert.doesNotMatch(html, /internal-acct|internal-web|private-cohort|<script|https?:\/\//);
  assert.equal(await main(args, io), 1, 'never overwrite the existing output directory');
  assert.equal(await readFile(join(cwd, 'owner-export.json'), 'utf8'), payload);
});


test('beginner owner example is valid aggregate input without real identities', async t => {
  const doc = await readFile(new URL('../skills/optbrew/references/owner-telemetry.md', import.meta.url), 'utf8');
  const section = doc.split('## Beginner:')[1];
  const payload = JSON.parse(section.match(/```json\s*([\s\S]+?)```/)[1]);
  assert.equal(Object.hasOwn(payload.rows[0],'source'),false);
  assert.equal(payload.rows[0].account,'example');
  const cwd=await mkdtemp(join(tmpdir(),'optbrew-owner-example-'));
  t.after(()=>rm(cwd,{recursive:true,force:true}));
  await writeFile(join(cwd,'owner-example.json'),JSON.stringify(payload));
  let stderr='';
  assert.equal(await main(['performance','--import','owner-example.json','--out','report','--lang','en'],
    {cwd,stdout:{write(){}},stderr:{write(value){stderr+=value;}}}),0,stderr);
  const html=await readFile(join(cwd,'report','performance.html'),'utf8');
  assert.match(html,/Operator-supplied aggregate file/);
  assert.match(html,/class="value">5</);
  assert.match(section,/synthetic learning example/);
  assert.match(section,/Do not import it in an actual site report/);
});
