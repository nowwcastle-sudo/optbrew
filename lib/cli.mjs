import os from 'node:os';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { PRESETS, VERSION } from '../src/config.mjs';
import { readDraftProposal, runOperatorDraft } from '../src/conversion/operator-draft.mjs';
import { compareReports } from '../src/diff.mjs';
import { fetchGoogleFieldData } from '../src/field-google.mjs';
import { keyStatus, removeGoogleKey, setGoogleKey } from '../src/keys.mjs';
import { writePerformanceReport } from '../src/performance/report.mjs';
import { googleConsentInstructions } from '../src/performance/google-desktop-oauth.mjs';
import { publicGoogleClientConfig } from '../src/performance/google-public-client.mjs';
import { readGoogleConfig, runGooglePerformanceReport, runSearchConsoleSelection, runAnalyticsSelection } from '../src/performance/google-operator.mjs';
import { readReportInput, runAuditPipeline } from '../src/pipeline.mjs';
import { aiFailureAdvice, classifyAiFailure, isPermanentFailure, plainReason } from '../src/ai-failure.mjs';
import { CITE_TOOLS, CiteError, pickCiteRunner, runCite } from '../src/cite-runner.mjs';
import { compareCitations, gapNoteText, readCiteFile, writeCiteReport } from '../src/cite.mjs';
import { renderCompareTerminalSummary, renderTerminalSummary } from '../src/report/terminal.mjs';
import { writeJsonFile } from '../src/report/json.mjs';
import { writeCompareMarkdown } from '../src/report/md.mjs';
import { redactSecrets } from '../src/secrets.mjs';
import { runLocalMonitor } from '../src/verification/local-monitor.mjs';
import { doctor, install, uninstall } from './installer.mjs';

class UsageError extends Error {
  exitCode = 2;
}

const intro = [
  'optbrew: 내 웹사이트가 검색·AI 답변에 잘 나오고 손님이 연락까지 갈 수 있는지 점검합니다.',
  'optbrew checks whether search engines and AI answers can find your website and whether visitors can reach you.',
  '',
  '처음이면 이것만 / Start here:',
  '  optbrew https://내사이트.com --ai auto  검사하고 report.html을 만듭니다 (공개 주소, 글 내용까지 AI로 검토)',
  '    --ai auto에는 로그인한 claude·codex 명령이나 ANTHROPIC_API_KEY가 필요합니다. 없으면 --ai auto를 빼고 실행하세요.',
  '  optbrew http://localhost:3000/          이 컴퓨터에서 만들고 있는 사이트 검사',
  '  optbrew preview --dir ./dist            빌드 폴더 검사 (서버 없이)',
  '',
  '다음 단계 / Next:',
  '  고친 뒤: 검사 끝에 나오는 「다시 검사」 명령을 그대로 붙여 넣으세요 (전후 비교 명령도 함께 나옵니다).',
  '  optbrew cite https://내사이트.com      AI 답변(claude·codex·agy)이 내 사이트를 출처로 드는지 확인',
  '  --pdf  보고서 PDF도 만들기     --lang ko  한국어 보고서',
  '',
  '내 사이트 점검에는 위 명령이면 충분합니다. 아래는 정해진 용도가 있을 때만 씁니다 / Most people need only the commands above:',
  '  audit 꼼꼼히 검사(기본)  pulse 빠른 검사  preview 만드는 중인 사이트  ci 자동 배포 검사  cite AI 답변 출처 확인',
  '  compare 전후 비교  performance 검색 노출·방문 수치(구글 연결)  draft·monitor·key·install 개발자·자동화용',
  '',
  '전체 명령 / All commands (optbrew <command> --help):',
].join('\n');

const usage = [
  'optbrew [pulse|audit|preview|ci] [<target>] [--sitebrew <dir|file>] [--ai auto|claude|codex|anthropic] [options]',
  'optbrew preview --dir <local-build> --static-preview [--only <check-group>] [--out <dir>]',
  'optbrew cite <site-url> [--question <text>]... [--count <n>] [--ai auto|claude|codex|agy|anthropic|none] [--naver-html <saved-page>]... [--baseline <cite.json>] [--brand <name>] [--out <dir>] [--lang ko|en] [--json]',
  'optbrew compare --before <report.json> --after <report.json> [--cite-before <cite.json> --cite-after <cite.json>] [--out <dir>] [--lang ko|en] [--json]',
  'optbrew performance --import <aggregate.json> --out <new-dir> [--lang ko|en] [--json]',
  'optbrew performance --site <website-url> [--provider gsc|ga4] [--oauth-client <developer-test.json>] --start <date> --end <date> --out <new-dir> [--import <aggregate.json>] [--lang ko|en]',
  'optbrew performance --google <gsc-binding.json> --oauth-client <desktop.json> --start <date> --end <date> --out <new-dir> [--import <aggregate.json>] [--lang ko|en]',
  'optbrew draft --plan <proposal.json> [--open] [--lang ko|en] [--json]',
  'optbrew monitor <init|tick|observe|run|status|pause|resume|stop> --dir <folder> [--settings <file>] [--sample <file>] [--baseline <file>] [--report <file>]',
  'optbrew key <set|status|remove> [google]',
  'optbrew install|uninstall|doctor [--agents <csv>] [--scope user|project] [--project <dir>] [--home <dir>]',
].join('\n');
const installer = { install, uninstall, doctor };
const auditValues = {
  config: 'config', repo: 'repo', sitebrew: 'sitebrew', pages: 'pages', only: 'only', judge: 'judge', 'judge-file': 'judgeFile', ai: 'ai',
  diff: 'diff', baseline: 'baseline', 'fail-on': 'failOn', vs: 'vs', gsc: 'gsc', naver: 'naver',
  lang: 'lang', out: 'out', timeout: 'timeoutMs', proxy: 'proxy', dir: 'dir', 'cache-dir': 'cacheDir',
};
const auditFlags = {
  fresh: 'fresh', 'obey-robots': 'obeyRobots', 'no-render': 'noRender', 'require-render': 'requireRender', 'no-repo': 'noRepo',
  'non-interactive': 'nonInteractive', 'emit-judge-queue': 'emitJudgeQueue', 'update-baseline': 'updateBaseline',
  'include-snippets': 'includeSnippets', 'spa-fallback': 'spaFallback', 'static-preview': 'staticPreview', json: 'json', pdf: 'pdf',
};

function parseArgs(argv, values, flags, allowTarget = false) {
  const options = {};
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (!arg.startsWith('-') && allowTarget && !Object.hasOwn(options, 'target')) {
      // A word with no dot (for example the placeholder 「주소」 typed as is) is not a web address.
      if (!/^https?:\/\//i.test(arg) && !arg.includes('.') && !/^localhost(?::\d+)?(?:\/|$)/i.test(arg)) {
        throw new UsageError('「' + arg + '」 자리에는 실제 홈페이지 주소를 넣어야 합니다(예: www.가게이름.co.kr). / "' + arg + '" is not a web address; put the site address there.');
      }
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

function isLoopbackTarget(target) {
  if (typeof target !== 'string') return false;
  try { return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(target).hostname); } catch { return false; }
}

function integer(value, flag) {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1) {
    throw new UsageError('Invalid ' + flag);
  }
  return Number(value);
}

function parseInstaller(command, rest, cwd, env) {
  const values = { agents: 'agents', scope: 'scope', project: 'projectRoot', home: 'home' };
  const flags = { json: 'json' };
  if (command === 'install') values.strategy = 'strategy';
  if (command !== 'doctor') flags['dry-run'] = 'dryRun';
  const options = parseArgs(rest, values, flags);
  if (options.scope !== 'project' && options.projectRoot) throw new UsageError('--project requires --scope project');
  if (options.agents) options.agents = options.agents.split(',');
  if (options.projectRoot) options.projectRoot = resolve(cwd, options.projectRoot);
  options.home = options.home ? resolve(cwd, options.home) : (process.platform === 'win32' ? env.USERPROFILE : env.HOME) || os.homedir();
  return options;
}

function readSecret(stdin, stderr) {
  if (stdin.readableEnded) return Promise.resolve('');
  const hidden = stdin.isTTY && typeof stdin.setRawMode === 'function';
  const wasRaw = stdin.isRaw ?? false;
  if (hidden) {
    stderr.write('Google API key (input hidden): ');
    stdin.setRawMode(true);
  }
  return new Promise((resolve, reject) => {
    let value = '';
    function finish(error) {
      stdin.off('data', onData);
      stdin.off('end', onEnd);
      stdin.off('error', finish);
      stdin.pause();
      if (hidden) {
        stdin.setRawMode(wasRaw);
        stderr.write('\n');
      }
      if (error) reject(error);
      else resolve(value.trim());
    }
    function onEnd() { finish(); }
    function onData(chunk) {
      for (const char of String(chunk)) {
        if (char === '\r' || char === '\n') return finish();
        if (hidden && (char === '\x03' || char === '\x04')) return finish(new Error('Cancelled'));
        if (hidden && (char === '\x7f' || char === '\b')) value = value.slice(0, -1);
        else value += char;
        if (value.length > 4096) return finish(new UsageError('Invalid Google API key'));
      }
    }
    stdin.setEncoding('utf8');
    stdin.on('data', onData).once('end', onEnd).once('error', finish);
    stdin.resume();
  });
}

async function runKey(rest, { env, stdin, stderr }) {
  const [action, provider = 'google'] = rest;
  if (rest.length > 2 || provider !== 'google' || !['status', 'remove', 'set'].includes(action)) {
    throw new UsageError('Usage: optbrew key <set|status|remove> [google]');
  }
  if (action === 'status') return keyStatus({ env });
  if (action === 'remove') return removeGoogleKey({ env });
  const apiKey = await readSecret(stdin, stderr);
  if (!apiKey || /\s/.test(apiKey)) throw new UsageError('Invalid Google API key');
  return setGoogleKey({ apiKey, env });
}

async function askProxy(stdin, stderr) {
  if (!stdin.isTTY || !stderr.isTTY) return false;
  const terminal = createInterface({ input: stdin, output: stderr });
  try {
    return /^(?:y|yes)$/i.test((await terminal.question('Trust this proxy for audit egress? [y/N] ')).trim());
  } finally { terminal.close(); }
}



// One line per AI review batch, in the report's language: done, or failed with the short reason.
export function judgeProgressLine(batch, { lang = 'en', outcome = { ok: true } } = {}, said = new Set()) {
  const ko = lang === 'ko';
  if (outcome.ok) return (ko ? 'AI 검토 ' : 'AI review ') + batch.batch_id + (ko ? ' 완료' : ' done');
  // Batches sent side by side fail together for the same reason: give the reason once.
  const reason = plainReason(outcome.error).slice(0, 160);
  if (said.has(reason)) return (ko ? 'AI 검토 ' : 'AI review ') + batch.batch_id + (ko ? ' 실패(같은 이유)' : ' failed (same reason)');
  said.add(reason);
  return (ko ? 'AI 검토 ' : 'AI review ') + batch.batch_id + (ko ? ' 실패: ' : ' failed: ') + reason +
    (isPermanentFailure(outcome.kind) ? (ko ? ' (다시 해도 같은 결과라 남은 묶음은 묻지 않습니다)' : ' (the same on every retry, so the other batches are not sent)') : '');
}
const TIMING_LABELS = {
  ko: { crawl: '수집', render: '화면 그리기', checks: '검사', judge_queue: '검토 준비', ai_review: 'AI 검토', reports: '보고서', field_data: '그중 Google 현장 데이터', total: '합계' },
  en: { crawl: 'crawl', render: 'render', checks: 'checks', judge_queue: 'review prep', ai_review: 'AI review', reports: 'reports', field_data: 'of which Google field data', total: 'total' },
};

function seconds(ms) {
  return ms >= 60_000 ? Math.floor(ms / 60_000) + 'm ' + Math.round((ms % 60_000) / 1000) + 's' : (ms / 1000).toFixed(1) + 's';
}

// One line naming where the run spent its time, so a slow run on the operator's machine can be traced to a stage.
export function formatTimings(timings, lang) {
  const labels = TIMING_LABELS[lang === 'ko' ? 'ko' : 'en'];
  const order = ['crawl', 'render', 'checks', 'field_data', 'judge_queue', 'ai_review', 'reports'];
  const parts = order.filter(name => timings[name] >= 100 || (name === 'ai_review' && timings[name] !== undefined))
    .map(name => labels[name] + ' ' + seconds(timings[name]));
  return (lang === 'ko' ? '걸린 시간: ' : 'Time taken: ') + labels.total + ' ' + seconds(timings.total ?? 0) +
    (parts.length ? ' (' + parts.join(' · ') + ')' : '');
}

export async function main(argv, {
  stdin = process.stdin, stdout = process.stdout, stderr = process.stderr, env = process.env,
  cwd = process.cwd(), bundleRoot, confirmProxy, transport, competitorTransport, competitorResolve,
  resolve: dnsResolve, fieldDataFetcher = fetchGoogleFieldData,
} = {}) {
  const print = value => stdout.write(JSON.stringify(value) + '\n');
  try {
    const help = ['--help', '-h'];
    const commands = ['pulse', 'audit', 'preview', 'ci', 'cite', 'compare', 'performance', 'draft', 'monitor', 'key',
      'install', 'uninstall', 'doctor'];
    // `optbrew <address> --help` or `optbrew audit <address> --help`: show that command's help instead of refusing the flag.
    if (argv.length > 1 && argv.slice(1).some(arg => help.includes(arg)) && (commands.includes(argv[0]) || /^https?:\/\/|^[\w-]+(?:\.[\w-]+)+/i.test(argv[0]))) {
      argv = [commands.includes(argv[0]) ? argv[0] : 'audit', '--help'];
    }
    const [command, ...rest] = argv;
    if (argv.length === 1 && help.includes(command)) { stdout.write(intro + '\n' + usage + '\n'); return 0; }
    if (rest.length === 1 && help.includes(rest[0]) &&
        ['pulse', 'audit', 'preview', 'ci', 'cite', 'compare', 'performance', 'draft', 'monitor', 'key',
          'install', 'uninstall', 'doctor'].includes(command)) {
      const runModes = ['pulse', 'audit', 'preview', 'ci'];
      const lines = runModes.includes(command)
        ? [
          {
            audit: 'audit: 공개 사이트를 꼼꼼히 검사합니다. 그냥 optbrew <주소> 와 같습니다.',
            pulse: 'pulse: 몇 쪽만 빠르게 검사합니다.',
            preview: 'preview: 이 컴퓨터에서 만들고 있는 사이트나 빌드 폴더를 검사합니다.',
            ci: 'ci: 자동 배포 과정에서 검사하고, 문제가 있으면 실패 코드를 냅니다(개발자용).',
          }[command],
          '예 / e.g.: ' + (command === 'preview' ? 'optbrew preview --dir ./dist' : 'optbrew ' + command + ' https://내사이트.com'),
          '  --pages <쪽수>  검사할 최대 쪽수      --out <폴더>  결과를 둘 새 폴더      --lang ko|en  보고서 언어',
          '  --pdf  PDF도 만들기      --fresh  저장해 둔 결과를 쓰지 않고 새로 받기',
          '  이 검사는 내 사이트 점검용이라 robots.txt가 막은 페이지도 읽습니다. 남의 사이트를 볼 때는 --obey-robots를 붙이세요.',
          '  --obey-robots  robots.txt가 막은 페이지는 읽지 않기(남의 사이트용)',
          '  --only <검사 묶음>  고친 문제 하나만 새로 다시 검사(점수 없음). 묶음 이름 ai는 「AI 검색에 필요한 표시」 검사이고 아래 --ai와 다릅니다.',
          '  --ai auto  글 내용까지 AI로 검토: 로그인한 claude·codex 명령이나 ANTHROPIC_API_KEY가 있어야 합니다. 없으면 이 검토는 할 수 없습니다.',
          '',
          command === 'preview' ? 'optbrew preview --dir <local-demo-folder> --out <new-report-folder> [--lang ko|en]' :
            'optbrew ' + command + ' <public-website-url> --out <new-report-folder> [--lang ko|en]',
          'Options: --pages <count> --only <check-group> --pdf --obey-robots --ai auto|claude|codex|anthropic --config <file> --repo <dir> --no-repo --no-render --json',
          ...(command === 'preview' ? ['Local preview also accepts a loopback URL. If loopback is unavailable, use --dir <folder> --static-preview (file-only; no browser, HTTP, or live conversion verification). Do not submit live forms.'] : []),
          'Open report.html for the full private audit or evidence.html for the shareable evidence briefing. Use a rendered Markdown reader for report.md.',
          'No Google login is required for this audit. Actual conversion metrics require separate evidence.',
          'Run optbrew --help for more commands.',
        ] : command === 'cite' ? [
          ...usage.split('\n').filter(line => line.startsWith('optbrew cite ')),
          '손님이 AI에게 물을 질문을 AI 답변 엔진에 묻고, 답변이 이 사이트를 출처로 드는지 확인합니다.',
          'Asks an AI answer engine the questions a customer would ask and checks whether the answers cite this site.',
          '예 / e.g.: optbrew cite https://내사이트.com --question "전주 한옥마을 카페 추천해 줘"',
          '--ai: 로그인한 claude·codex·agy 명령이나 ANTHROPIC_API_KEY 중 하나를 씁니다 (auto는 있는 것을 고름).',
          '네이버: 자동 검색이 금지라서 cite.md에 질문별 네이버 주소를 적어 줍니다. 브라우저로 열어 저장(Ctrl+S)한 파일을 --naver-html로 주세요.',
          '--question을 안 주면 AI가 손님 질문 --count개(기본 3)를 만들어 묻습니다. 질문 하나가 AI 호출 한 번입니다.',
          '--brand "가게 이름": 링크 없이 이름만 나온 답변을 찾을 이름입니다 (쉼표로 여러 개).',
          '고친 뒤: --baseline <이전 폴더>/cite.json 으로 같은 질문을 다시 묻고 변화를 봅니다.',
        ] : [...({
          compare: ['compare: 고치기 전 검사와 고친 뒤 검사를 비교해 고쳐진 문제·새로 생긴 문제를 보여 줍니다.', '보통은 검사 끝에 나오는 「나아졌는지 비교」 명령을 그대로 붙여 넣으면 됩니다.'],
          performance: ['performance: 구글 서치 콘솔·애널리틱스의 검색 노출·방문 수치를 함께 봅니다(구글 연결 필요).'],
          draft: ['draft: AI가 낸 수정 제안을 검토합니다(개발자용).'],
          monitor: ['monitor: 정해진 주기로 다시 검사하며 변화를 지켜봅니다(자동화용).'],
          key: ['key: 구글 API 키를 저장하거나 지웁니다.'],
          install: ['install: Claude Code·Codex 같은 에이전트에 optbrew 기능을 설치합니다.'],
          uninstall: ['uninstall: 에이전트에서 optbrew 기능을 지웁니다.'],
          doctor: ['doctor: 에이전트 설치 상태를 점검합니다.'],
        }[command] ?? []), ...usage.split('\n').filter(line => line.startsWith('optbrew ' + command + ' ') ||
          (Object.hasOwn(installer, command) && line.startsWith('optbrew install|')))];
      stdout.write(lines.join('\n') + '\n');
      return 0;
    }
    if (argv.length === 1 && command === '--version') { stdout.write(VERSION + '\n'); return 0; }
    if (command === 'key') { print(await runKey(rest, { env, stdin, stderr })); return 0; }
    if (Object.hasOwn(installer, command)) {
      const options = parseInstaller(command, rest, cwd, env);
      const result = await installer[command]({ ...options, bundleRoot, env });
      print(result);
      return command === 'doctor' && !result.ok ? 1 : 0;
    }
    if (command === 'draft') {
      const options = parseArgs(rest, { plan: 'plan', lang: 'lang' }, { open: 'openDraft', json: 'json' });
      if (!options.plan) throw new UsageError('Draft review requires --plan');
      if (options.lang && !['ko', 'en'].includes(options.lang)) throw new UsageError('Invalid --lang');
      const proposal = await readDraftProposal(resolve(cwd, options.plan));
      const receipt = await runOperatorDraft({ proposal, openDraft: options.openDraft, lang: options.lang, stdin, stderr });
      if (options.json) print(receipt);
      else if (receipt.url) stdout.write(receipt.url + '\n');
      else if (receipt.state === 'operator_feedback') stdout.write(receipt.opinion + '\n');
      return (['draft_exists','operator_feedback','operator_deferred','operator_cancelled'].includes(receipt.state) ||
        (!options.openDraft && receipt.state === 'ready_for_draft')) ? 0 : 1;
    }
    if (command === 'monitor') {
      const [action, ...args] = rest;
      const options = parseArgs(args, {dir:'dir', settings:'settingsFile', sample:'sampleFile', baseline:'baselineFile', report:'reportFile'}, {});
      if (!options.dir || !['init','tick','observe','run','status','pause','resume','stop'].includes(action) ||
          Boolean(options.settingsFile) !== (action === 'init') || Boolean(options.sampleFile) !== (action === 'tick') ||
          Boolean(options.reportFile) !== (action === 'observe') || (['observe','run'].includes(action) && !options.baselineFile) ||
          (options.baselineFile && !['init','observe','run'].includes(action))) {
        throw new UsageError('Monitor requires --dir and exactly the input for the chosen action');
      }
      print(await runLocalMonitor({action, dir:resolve(cwd,options.dir),
        settingsFile: options.settingsFile && resolve(cwd,options.settingsFile),
        sampleFile: options.sampleFile && resolve(cwd,options.sampleFile),
        baselineFile: options.baselineFile && resolve(cwd,options.baselineFile), reportFile: options.reportFile && resolve(cwd,options.reportFile)}));
      return 0;
    }
    if (command === 'performance') {
      const options = parseArgs(rest, { import:'file',out:'out',lang:'lang',google:'google',site:'site',provider:'provider',
        'oauth-client':'oauthClient',start:'start',end:'end' }, { json:'json' });
      if (!options.out || (!options.file && !options.google && !options.site)) throw new UsageError('Performance requires --import, --site or --google and --out');
      if (options.lang && !['ko','en'].includes(options.lang)) throw new UsageError('Invalid --lang');
      let receipt;
      if(options.provider&&(!options.site||!['gsc','ga4'].includes(options.provider)))throw new UsageError('Provider requires --site and gsc or ga4');
      if (options.google || options.site) {
        if(options.google && options.site) throw new UsageError('Choose --site or --google, not both');
        if (!options.start||!options.end||options.google&&!options.oauthClient) throw new UsageError('Google requires --start and --end; advanced --google mode also requires a developer-test client');
        let client;
        if (!options.oauthClient) {
          // The public Google app is not verified yet: stop before any terminal prompt or network call.
          try { client = publicGoogleClientConfig(); }
          catch { throw new UsageError(options.lang === 'ko'
            ? 'Google 계정 연결은 아직 열리지 않았습니다. Google의 앱 확인이 끝나야 쓸 수 있습니다. 지금은 Search Console이나 GA4 합계를 담은 파일로 optbrew performance --import <파일> --out <새 폴더> 를 쓰세요.'
            : 'Google account connection is not open yet: it needs Google app verification first. For now, use optbrew performance --import <file> --out <new-dir> with a Search Console or GA4 aggregate file.'); }
        }
        if (!stdin.isTTY||!stderr.isTTY) throw new UsageError('Google consent requires an interactive terminal');
        client ??= await readGoogleConfig(resolve(cwd,options.oauthClient));
        const confirm = async request => {
          const terminal=createInterface({input:stdin,output:stderr});
          const prompt=options.lang==='ko'?'지정한 속성의 읽기 전용 보고서를 조회하려면 READ를 입력하세요.':
            'Type READ to request the read-only report for this property.';
          try {
            if(request.requestedTarget)stderr.write((options.lang==='ko'?'요청 사이트: ':'Requested site: ')+request.requestedTarget+'\n');
            if(request.provider==='google-search-console'&&request.requestedTarget&&request.property!==request.requestedTarget)stderr.write((options.lang==='ko'
              ?'주의: 요청 페이지와 등록 속성의 주소가 다릅니다. 아래 선택한 더 넓은 속성 전체의 합계이며 요청 페이지 단독 수치가 아닙니다.'
              :'Warning: the property differs from the requested URL. This is the whole, broader property total, not the requested page alone.')+'\n');
            if(request.property.startsWith('sc-domain:'))stderr.write((options.lang==='ko'?'도메인 전체 범위: 하위 도메인과 HTTP/HTTPS 포함':'Domain-wide scope includes subdomains and HTTP/HTTPS')+'\n');
            else if(request.provider==='google-search-console')stderr.write((options.lang==='ko'?'선택된 URL 접두어 전체 집계':'Selected URL-prefix total')+'\n');
            if(request.pagePath)stderr.write((options.lang==='ko'?'선택 웹 스트림의 지정 페이지 활동 (하위 페이지 미포함): ':'Selected web stream, exact page activity (descendants excluded): ')+request.pagePath+'\n');
            else if(request.streamId)stderr.write((options.lang==='ko'?'웹 스트림 및 전체 호스트 활동만 집계 (경로/프로토콜별 구분 아님)':'Selected web stream and whole-host activity, not path- or protocol-specific')+'\n');
            if(request.streamId&&!request.pagePath)stderr.write((options.lang==='ko'?'같은 범위의 페이지별 조회수 상위 20개 경로도 함께 읽습니다':'Also reads page views for the top 20 page paths in the same scope')+'\n');
            stderr.write([request.provider,request.property,...(request.streamId?[request.host,"web stream "+request.streamId]:[]),request.timezone,request.start+' ~ '+request.end,request.scope].join('\n')+'\n');
            return (await terminal.question(prompt+' ')).trim()==='READ';
          } finally {terminal.close();}
        };
        const ask = async (message) => {
          const terminal=createInterface({input:stdin,output:stderr});
          try{return (await terminal.question(message+' ')).trim();}finally{terminal.close();}
        };
        const common={client,start:options.start,end:options.end,file:options.file&&resolve(cwd,options.file),outDir:resolve(cwd,options.out),lang:options.lang,confirm,
          announce:link=>stderr.write(googleConsentInstructions(options.lang)+'\n'+link+'\n')};
        if(options.site){
          const isGA=options.provider==='ga4';
          const select=isGA?runAnalyticsSelection:runSearchConsoleSelection;
          receipt=await select({...common,target:options.site,
            confirmListing:async ({target,scope,start,end})=>{
              stderr.write(target+'\n'+scope+'\n'+start+' ~ '+end+'\n'+(options.lang==='ko'?'Google 동의는 계정 단위 읽기 권한입니다. Optbrew는 대상 사이트와 일치하는 속성만 표시하고 별도 승인한 범위의 성과만 읽습니다.':'Google grants account-level read access. Optbrew shows matching properties only and reads performance only for the separately approved scope.')+'\n');
              const prompt=isGA?(options.lang==='ko'?'대상 사이트의 GA4 웹 스트림을 찾기 위해 읽기 전용 메타데이터 조회를 허용하려면 READ를 입력하세요.':'Type READ to discover matching Analytics web streams.'):
                (options.lang==='ko'?'대상 사이트의 접근 가능한 Search Console 속성을 확인하려면 READ를 입력하세요.':'Type READ to look up Search Console properties matching this website.');
              return (await ask(prompt))==='READ';
            },
            choose:async candidates=>{
              if(!candidates.length)return null;
              if(!isGA){
                stderr.write((options.lang==='ko'?'선택한 등록 속성의 전체 검색 실적을 읽습니다. 주소가 같아도 하위 URL을 포함할 수 있으며 요청 페이지 단독 실적이 아닙니다. 끝 슬래시(/)가 다른 주소는 동일한 속성으로 취급하지 않습니다.':'Each option reads the entire registered Search Console property. Even an exact URL-prefix match may include subpaths; it is not a report for one page. A different trailing slash (/) is not an exact match.')+'\n');
                if(!candidates.some(c=>c.scopeMatch==='exact'))stderr.write((options.lang==='ko'?'요청 주소와 정확히 일치하는 속성이 없습니다. 아래 속성은 더 넓은 범위이며 자동 선택하지 않습니다.':'No exact property matches the requested URL. The options are broader scopes; none is selected automatically.')+'\n');
              }
              stderr.write(candidates.map((c,i)=>(i+1)+'. '+c.property+(isGA?' / '+[c.propertyName,c.streamName,c.host,c.pagePath,'web stream '+c.streamId,c.timezone].filter(Boolean).join(' / '):' ('+(c.scopeMatch==='exact'?(options.lang==='ko'?'주소 일치':'exact URL match'):(options.lang==='ko'?'더 넓은 범위':'broader scope'))+' / '+c.kind+' / '+c.permission+')')).join('\n')+'\n');
              for(let attempt=0;attempt<3;attempt++){
                const answer=await ask(options.lang==='ko'?'조회할 번호를 입력하세요. 취소는 0.':'Select a number, or 0 to cancel.');
                if(answer==='0'||answer==='')return null;
                if(/^[1-9][0-9]*$/.test(answer)){
                  const chosen=candidates[Number(answer)-1];
                  if(chosen)return isGA?chosen:chosen.property;
                }
                stderr.write(options.lang==='ko'?'표시된 목록의 번호를 입력하세요.\n':'Choose a number from the displayed list.\n');
              }
              return null;
            }});
        }else{
          const binding=await readGoogleConfig(resolve(cwd,options.google));
          receipt=await runGooglePerformanceReport({...common,binding});
        }
      } else {
        if(options.oauthClient||options.start||options.end) throw new UsageError('Google options require --site or --google');
        receipt=await writePerformanceReport({file:resolve(cwd,options.file),outDir:resolve(cwd,options.out),lang:options.lang});
      }
      if (options.json) print(receipt);
      else stdout.write(receipt.html+'\n');
      return 0;
    }

    if (command === 'cite') {
      const options = { questions: [], naver: [] };
      const single = { '--count': 'count', '--ai': 'ai', '--baseline': 'baseline', '--brand': 'brand', '--out': 'out', '--lang': 'lang', '--config': 'config' };
      for (let index = 0; index < rest.length; index++) {
        const arg = rest[index];
        if (!arg.startsWith('-')) { if (options.target) throw new UsageError('Unknown argument: ' + arg); options.target = arg; continue; }
        if (arg === '--json') { options.json = true; continue; }
        const value = rest[index + 1];
        if (!value || value.startsWith('--')) throw new UsageError('Missing value for ' + arg);
        index++;
        if (arg === '--question') options.questions.push(value);
        else if (arg === '--naver-html') options.naver.push(value);
        else if (Object.hasOwn(single, arg) && !Object.hasOwn(options, single[arg])) options[single[arg]] = value;
        else throw new UsageError('Unknown or repeated argument: ' + arg);
      }
      if (options.lang && !['ko', 'en'].includes(options.lang)) throw new UsageError('Invalid --lang');
      const configPath = resolve(cwd, options.config ?? 'optbrew.config.json');
      let config = {};
      try { config = JSON.parse(await readFile(configPath, 'utf8')); } catch (error) { if (options.config) throw error; }
      const url = options.target ?? config.url;
      if (!url) throw new UsageError('Cite requires a site URL');
      const lang = options.lang ?? config.lang ?? 'ko';
      const choice = options.ai ?? 'auto';
      const runner = choice === 'none' ? null : pickCiteRunner(choice, env);
      if (choice !== 'none' && choice !== 'auto' && !runner) throw new UsageError('Invalid --ai');
      const naverPages = await Promise.all(options.naver.map(async path => ({ name: path, html: await readFile(resolve(cwd, path), 'utf8') })));
      const questions = options.questions.length ? options.questions : Array.isArray(config.questions) ? config.questions : [];
      if (!options.json && isLoopbackTarget(url)) stderr.write(lang === 'ko'
        ? '알림: 이 주소는 이 컴퓨터 안의 주소라서 AI 답변에 나올 수 없습니다. 인터넷에 공개된 주소로 확인하세요.\n'
        : 'Note: this address is on this computer only, so AI answers cannot cite it. Check the public address instead.\n');
      if (runner && !options.json) stderr.write(lang === 'ko'
        ? 'AI(' + runner + ')에게 손님 질문을 묻습니다. 질문마다 ' + '1~2분' + '쯤 걸립니다.\n'
        : 'Asking the AI (' + runner + ') customer questions. Each takes about ' + '1 to 2' + ' minutes.\n');
      try {
        const result = await runCite({ url, questions, count: options.count ? integer(options.count, '--count') : 3, runner, naverPages,
          baseline: options.baseline ? await readCiteFile(resolve(cwd, options.baseline)) : null,
          brand: options.brand ?? config.confirmed_facts?.name, lang, env,
          onQuestions: options.json ? undefined : () => stderr.write(lang === 'ko' ? '사이트를 읽고 손님이 물을 질문을 만드는 중입니다(1분쯤).\n'
            : 'Reading the site and writing the questions a customer would ask (about a minute).\n'),
          onAsk: options.json ? undefined : (question, index, total) => stderr.write('[' + index + '/' + total + '] ' + (lang === 'ko' ? '묻는 중: ' : 'Asking: ') + question + '\n'),
          onQuestion: options.json ? undefined : (question, index, total, outcome = { ok: true }) => stderr.write('[' + index + '/' + total + '] ' + (outcome.ok
            ? (lang === 'ko' ? '답 받음' : 'Answered')
            : (lang === 'ko' ? '실패: ' : 'Failed: ') + plainReason(outcome.error).slice(0, 160)) + '\n'),
          onGaps: options.json ? undefined : () => stderr.write(lang === 'ko' ? '대신 인용된 페이지와 우리 사이트를 비교하는 중입니다(1~3분).\n'
            : 'Comparing the pages cited instead with your site (1 to 3 minutes).\n') });
        const paths = await writeCiteReport(resolve(cwd, options.out ?? 'optbrew-cite'), result, { lang });
        if (options.json) print({ ...result, reports: paths });
        else {
          const s = result.summary;
          stdout.write(paths.md + '\n' + (s.failed && !s.asked ? (lang === 'ko' ? `AI 답변 인용: 질문 ${s.failed}개를 하나도 묻지 못했습니다.` : `AI answer citations: none of the ${s.failed} questions could be asked.`) : lang === 'ko'
            ? `AI 답변 인용: 질문 ${s.asked}개 중 ${s.cited}개 인용, 주소만 적힘 ${s.address_only ?? 0}개, 이름만 나온 답변 ${s.mentioned_only}개` +
              (s.unsure ? `, 출처를 확인 못 해 정하지 못함 ${s.unsure}개` : '') + (s.failed ? `, 묻지 못한 질문 ${s.failed}개` : '')
            : `AI answer citations: ${s.cited} of ${s.asked} cited, ${s.address_only ?? 0} address only, ${s.mentioned_only} named without a link` +
              (s.unsure ? `, ${s.unsure} undecided (sources not checked)` : '') + (s.failed ? `, ${s.failed} not asked` : '')) + '\n');
          const failedRow = result.rows.find(row => row.error && row.engine !== 'naver');
          if (failedRow) stdout.write((lang === 'ko' ? '묻지 못한 이유: ' : 'Why questions failed: ') + plainReason(failedRow.error).slice(0, 160) + '\n' +
            aiFailureAdvice(failedRow.kind ?? classifyAiFailure(failedRow.error), runner, lang, { tools: CITE_TOOLS }) + '\n');
          const instead = [...new Set(result.rows.flatMap(row => row.cited ? [] : row.other_sites ?? []))].slice(0, 5);
          if (instead.length) stdout.write((lang === 'ko' ? '대신 인용된 곳: ' : 'Cited instead: ') + instead.join(', ') + '\n');
          const beside = [...new Set(result.rows.flatMap(row => row.cited ? row.other_sites ?? [] : []))].filter(site => !instead.includes(site)).slice(0, 5);
          if (beside.length) stdout.write((lang === 'ko' ? '함께 인용된 곳: ' : 'Also cited: ') + beside.join(', ') + '\n');
          const missing = (result.gaps ?? []).reduce((sum, gap) => sum + gap.items.length, 0);
          if (missing) stdout.write(lang === 'ko' ? `대신 인용된 페이지에 있고 우리 사이트에서 확인한 쪽에는 없는 내용 ${missing}개: ${paths.md}의 「대신 인용된 페이지에는 있고」 절을 보세요.\n`
            : `${missing} facts on the pages cited instead are missing from the pages of your site that were checked: see ${paths.md}.\n`);
          if (!missing && result.gap_notes?.length) {
            const notes = [...new Set(result.gap_notes.map(note => gapNoteText({ reason: note.reason }, lang)))].join(' ');
            // When every question cited the site there is nothing to compare, and the note says so on its own.
            stdout.write((result.gap_notes.every(note => note.reason === 'all_cited') ? notes
              : (lang === 'ko' ? '비교하지 못한 질문: ' : 'Questions not compared: ') + notes) + '\n');
          }
          if (result.change) stdout.write((lang === 'ko' ? `지난 확인 대비: 새로 인용 ${result.change.gained.length}개, 빠짐 ${result.change.lost.length}개` : `Since last check: ${result.change.gained.length} gained, ${result.change.lost.length} lost`) + '\n');
        }
        return 0;
      } catch (error) {
        if (error instanceof CiteError) throw new UsageError(error.message);
        throw error;
      }
    }

    if (command === 'compare') {
      const options = parseArgs(rest, { before: 'before', after: 'after', out: 'out', lang: 'lang', 'cite-before': 'citeBefore', 'cite-after': 'citeAfter' }, { json: 'json' });
      if (!options.before || !options.after) throw new UsageError('Compare requires --before and --after');
      if (options.lang && !['ko', 'en'].includes(options.lang)) throw new UsageError('Invalid --lang');
      const [before, after] = await Promise.all([readReportInput(resolve(cwd, options.before)), readReportInput(resolve(cwd, options.after))]);
      const comparison = compareReports(before, after);
      // An AI answer citation check saved next to each report (optbrew cite --out <same folder>) joins the comparison.
      const citeFile = (explicit, report) => explicit ? resolve(cwd, explicit) : join(dirname(resolve(cwd, report)), 'cite.json');
      const [citeBefore, citeAfter] = await Promise.all([citeFile(options.citeBefore, options.before), citeFile(options.citeAfter, options.after)]
        .map((path, index) => readCiteFile(path).catch(error => { if (index === 0 ? options.citeBefore : options.citeAfter) throw error; return null; })));
      if (citeBefore && citeAfter) comparison.citations = compareCitations(citeBefore, citeAfter);
      const outDir = resolve(cwd, options.out ?? '.');
      await mkdir(outDir, { recursive: true });
      const [json, md] = await Promise.all([
        writeJsonFile(join(outDir, 'compare.json'), comparison),
        writeCompareMarkdown(outDir, comparison, { lang: options.lang ?? after.target?.lang }),
      ]);
      if (options.json) print(comparison);
      else {
        stdout.write(json + '\n' + md + '\n');
        stdout.write('\n' + renderCompareTerminalSummary(comparison, { lang: options.lang ?? after.target?.lang, paths: { md } }));
      }
      return 0;
    }
    const explicitMode = Object.hasOwn(PRESETS, command);
    const options = parseArgs(explicitMode ? rest : argv, auditValues, auditFlags, true);
    let mode = explicitMode ? command : 'audit';
    // A site on this computer (localhost, 127.0.0.1) can only be checked by preview. Run it instead of refusing.
    if ((mode === 'audit' || mode === 'pulse') && isLoopbackTarget(options.target)) {
      mode = 'preview';
      stderr.write((options.lang === 'en'
        ? 'This address is on this computer, so optbrew runs a local preview check (same as `optbrew preview`). Check the public address after you publish.'
        : '이 주소는 이 컴퓨터 안의 주소라서 로컬 미리보기 검사(optbrew preview)로 확인합니다. 인터넷에 올린 뒤에는 공개 주소로 다시 검사하세요.') + '\n');
    }
    if (options.pages !== undefined) options.pages = integer(options.pages, '--pages');
    if (options.timeoutMs !== undefined) options.timeoutMs = integer(options.timeoutMs, '--timeout');
    // audit reads pages robots.txt disallows (an owner may have blocked their own site by mistake). Say so before the
    // run, so nobody points it at someone else's site without --obey-robots.
    if ((mode === 'audit' || mode === 'pulse') && !options.json) stderr.write((options.obeyRobots
      ? (options.lang === 'en' ? 'robots.txt is obeyed: pages it disallows are not read.' : 'robots.txt를 지킵니다: 막힌 페이지는 읽지 않습니다.')
      : (options.lang === 'en'
        ? 'This check is for your own site and also reads pages robots.txt disallows. For someone else\'s site add --obey-robots.'
        : '이 검사는 내 사이트 점검용이라 robots.txt가 막은 페이지도 읽습니다. 남의 사이트는 --obey-robots를 붙이세요.')) + '\n');
    const receipt = await runAuditPipeline({ ...options, mode, cwd, env,
      confirmProxy: confirmProxy ?? (() => askProxy(stdin, stderr)), transport, competitorTransport,
      competitorResolve, resolve: dnsResolve, fieldDataFetcher,
      onJudgeBatch: options.ai && !options.json ? ((said) => (batch, info) => stderr.write(judgeProgressLine(batch, info, said) + '\n'))(new Set()) : undefined });
    if (options.json) print(receipt);
    else {
      stdout.write((receipt.reports.html ?? receipt.judge_queue) + '\n');
      if (receipt.reports.json) {
        try {
          const report = JSON.parse(await readFile(receipt.reports.json, 'utf8'));
          stdout.write('\n' + renderTerminalSummary(report, { lang: report.target?.lang, paths: receipt.reports, cwd }));
          if (receipt.timings_ms) stdout.write(formatTimings(receipt.timings_ms, report.target?.lang) + '\n');
        } catch {}
      }
    }
    if (receipt.exit_code === 1) stderr.write('Audit gate failed\n');
    return receipt.exit_code;
  } catch (error) {
    const lang = argv[argv.indexOf('--lang') + 1] === 'en' ? 'en' : 'ko';
    stderr.write(redactSecrets(fileErrorMessage(error, lang) ?? error.message) + '\n');
    return error.exitCode === 2 ? 2 : 1;
  }
}

// A folder or file optbrew could not write (no permission, read-only drive, a file where a folder should be),
// said as what to do instead of the bare system error.
export function fileErrorMessage(error, lang = 'ko') {
  if (!['EACCES', 'EPERM', 'EROFS', 'ENOTDIR', 'EISDIR', 'ENOSPC', 'EBUSY'].includes(error?.code) || !error.path) return null;
  const ko = lang === 'ko';
  if (error.code === 'ENOSPC') return ko ? '디스크 공간이 부족해 결과를 저장하지 못했습니다(' + error.path + '). 공간을 비운 뒤 다시 하세요.'
    : 'The disk is full, so the results could not be saved (' + error.path + '). Free some space and run again.';
  if (error.code === 'EBUSY') return ko ? '다른 프로그램이 ' + error.path + '을(를) 쓰고 있어 저장하지 못했습니다. 그 파일을 연 프로그램(브라우저·엑셀 등)을 닫고 다시 하세요.'
    : error.path + ' is in use by another program. Close it (browser, spreadsheet) and run again.';
  return ko ? '이 폴더에 결과를 저장할 수 없습니다: ' + error.path + ' (' + error.code + '). 쓸 수 있는 폴더(예: 문서 폴더)로 옮겨 실행하거나 --out 으로 다른 폴더를 주세요.'
    : 'Cannot save the results here: ' + error.path + ' (' + error.code + '). Run from a folder you can write to (for example Documents), or give another folder with --out.';
}
