#!/usr/bin/env node
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { PRESETS, VERSION } from './src/config.mjs';
import { compareReports } from './src/diff.mjs';
import { readReportInput, runAuditPipeline } from './src/pipeline.mjs';
import { writeJsonFile } from './src/report/json.mjs';
import { writeCompareMarkdown } from './src/report/md.mjs';
import { redactSecrets } from './src/secrets.mjs';

class UsageError extends Error {
  exitCode = 2;
}

const usage = [
  'optbrew [pulse|audit|preview|ci] [<target>] [--sitebrew <dir|file>] [options]',
  'optbrew compare --before <report.json> --after <report.json> [--out <dir>] [--lang ko|en] [--json]',
  'optbrew --help | --version',
].join('\n');
const auditValues = {
  config: 'config', repo: 'repo', sitebrew: 'sitebrew', pages: 'pages', only: 'only', judge: 'judge', 'judge-file': 'judgeFile',
  diff: 'diff', baseline: 'baseline', 'fail-on': 'failOn', vs: 'vs', gsc: 'gsc', naver: 'naver',
  lang: 'lang', out: 'out', timeout: 'timeoutMs', proxy: 'proxy', dir: 'dir', 'cache-dir': 'cacheDir',
};
const auditFlags = {
  fresh: 'fresh', 'no-render': 'noRender', 'require-render': 'requireRender', 'no-repo': 'noRepo',
  'non-interactive': 'nonInteractive', 'emit-judge-queue': 'emitJudgeQueue', 'update-baseline': 'updateBaseline',
  'include-snippets': 'includeSnippets', 'spa-fallback': 'spaFallback', json: 'json',
};

function parseArgs(argv, values, flags, allowTarget = false) {
  const options = {};
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (!arg.startsWith('-') && allowTarget && !Object.hasOwn(options, 'target')) {
      options.target = arg;
      continue;
    }
    const name = arg.startsWith('--') ? arg.slice(2) : '';
    const takesValue = Object.hasOwn(values, name);
    const key = takesValue ? values[name] : Object.hasOwn(flags, name) ? flags[name] : null;
    if (!key || Object.hasOwn(options, key)) throw new UsageError('Unknown or repeated argument: ' + arg);
    if (!takesValue) { options[key] = true; continue; }
    const value = argv[++index];
    if (!value || value.startsWith('-')) throw new UsageError('Missing value for ' + arg);
    options[key] = value;
  }
  return options;
}

function integer(value, flag) {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1) {
    throw new UsageError('Invalid ' + flag);
  }
  return Number(value);
}

async function askProxy(stdin, stderr) {
  if (!stdin.isTTY || !stderr.isTTY) return false;
  const terminal = createInterface({ input: stdin, output: stderr });
  try {
    return /^(?:y|yes)$/i.test((await terminal.question('Trust this proxy for audit egress? [y/N] ')).trim());
  } finally { terminal.close(); }
}

export async function main(argv, {
  stdin = process.stdin, stdout = process.stdout, stderr = process.stderr, env = process.env,
  cwd = process.cwd(), confirmProxy, transport, competitorTransport, competitorResolve, resolve: dnsResolve,
} = {}) {
  const print = value => stdout.write(JSON.stringify(value) + '\n');
  try {
    const [command, ...rest] = argv;
    if (argv.length === 1 && command === '--help') { stdout.write(usage + '\n'); return 0; }
    if (argv.length === 1 && command === '--version') { stdout.write(VERSION + '\n'); return 0; }
    if (['key', 'install', 'uninstall', 'doctor'].includes(command)) {
      throw new UsageError('Command unavailable in bundled plugin runtime: ' + command);
    }
    if (command === 'compare') {
      const options = parseArgs(rest, { before: 'before', after: 'after', out: 'out', lang: 'lang' }, { json: 'json' });
      if (!options.before || !options.after) throw new UsageError('Compare requires --before and --after');
      if (options.lang && !['ko', 'en'].includes(options.lang)) throw new UsageError('Invalid --lang');
      const [before, after] = await Promise.all([readReportInput(resolve(cwd, options.before)), readReportInput(resolve(cwd, options.after))]);
      const comparison = compareReports(before, after);
      const outDir = resolve(cwd, options.out ?? '.');
      await mkdir(outDir, { recursive: true });
      const [json, md] = await Promise.all([
        writeJsonFile(join(outDir, 'compare.json'), comparison),
        writeCompareMarkdown(outDir, comparison, { lang: options.lang ?? after.target?.lang }),
      ]);
      if (options.json) print(comparison);
      else stdout.write(json + '\n' + md + '\n');
      return 0;
    }
    const explicitMode = Object.hasOwn(PRESETS, command);
    const options = parseArgs(explicitMode ? rest : argv, auditValues, auditFlags, true);
    if (options.pages !== undefined) options.pages = integer(options.pages, '--pages');
    if (options.timeoutMs !== undefined) options.timeoutMs = integer(options.timeoutMs, '--timeout');
    const receipt = await runAuditPipeline({ ...options, mode: explicitMode ? command : 'audit', cwd, env,
      confirmProxy: confirmProxy ?? (() => askProxy(stdin, stderr)), transport, competitorTransport,
      competitorResolve, resolve: dnsResolve });
    if (options.json) print(receipt);
    else stdout.write((receipt.reports.html ?? receipt.judge_queue) + '\n');
    if (receipt.exit_code === 1) stderr.write('Audit gate failed\n');
    return receipt.exit_code;
  } catch (error) {
    stderr.write(redactSecrets(error.message) + '\n');
    return error.exitCode === 2 ? 2 : 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
