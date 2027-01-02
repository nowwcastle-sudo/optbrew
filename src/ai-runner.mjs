import { spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { commandReason, redact } from './ai-failure.mjs';

export const AI_RUNNERS = Object.freeze(['auto', 'claude', 'codex', 'anthropic']);
const DEFAULT_TIMEOUT_MS = 300_000;
const win = process.platform === 'win32';
const CMD_META = /[()\][%!^"`<>&|;, *?]/g;

export function isAgentSession(env = process.env) {
  if (!env || typeof env !== 'object') return false;
  if (env.OPTBREW_AGENT_SESSION === '1') return true;
  return ['CLAUDECODE', 'CODEX_THREAD_ID', 'CODEX_SANDBOX', 'ANTIGRAVITY_AGENT'].some(key => {
    const val = String(env[key] ?? '').trim();
    return Boolean(val) && val !== '0' && val.toLowerCase() !== 'false';
  });
}

function pathExts(env) {
  return win ? (env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(ext => /^\.(com|exe|bat|cmd)$/i.test(ext)) : [''];
}

function findOnPath(name, env = process.env) {
  for (const dir of (env.PATH || env.Path || '').split(delimiter)) {
    if (!dir) continue;
    for (const ext of pathExts(env)) {
      for (const candidate of [join(dir, name + ext), join(dir, name + ext.toLowerCase())]) {
        if (existsSync(candidate)) return candidate;
      }
    }
  }
  return null;
}

export function onPath(name, env = process.env) {
  return findOnPath(name, env) !== null;
}

function cmdQuote(arg) {
  const text = String(arg);
  if (/[\r\n\0]/.test(text)) throw new Error('An argument for the Windows command shell cannot contain a line break.');
  const quoted = '"' + text.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, '$1$1') + '"';
  return quoted.replace(CMD_META, '^$&').replace(CMD_META, '^$&');
}

function windowsLaunch(file, args) {
  if (/\.(exe|com)$/i.test(file)) return { file, args, options: {} };
  const line = [file.replace(CMD_META, '^$&'), ...args.map(cmdQuote)].join(' ');
  return { file: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', '"' + line + '"'], options: { windowsVerbatimArguments: true } };
}

export function pickAiRunner(choice = 'auto', env = process.env) {
  if (!AI_RUNNERS.includes(choice)) return null;
  if (choice !== 'auto') return choice;
  if (onPath('claude', env)) return 'claude';
  if (onPath('codex', env)) return 'codex';
  if (env.ANTHROPIC_API_KEY) return 'anthropic';
  return null;
}

function endCommand(child, matchArg) {
  if (child.pid) {
    if (win) {
      spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => {});
    } else {
      child.kill();
    }
  }
  if (win && typeof matchArg === 'string' && matchArg.length > 0) {
    const ps = `Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne ${process.pid} -and $_.CommandLine -and $_.CommandLine.Contains($env:OPTBREW_KILL_MATCH) } | ForEach-Object { taskkill.exe /PID $_.ProcessId /T /F *> $null }`;
    spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', ps], {
      windowsHide: true, stdio: 'ignore', env: { ...process.env, OPTBREW_KILL_MATCH: matchArg },
    }).on('error', () => {});
  }
}

export function aiTimeoutMs(env = {}, fallback = DEFAULT_TIMEOUT_MS) {
  const seconds = Number(env?.OPTBREW_AI_TIMEOUT_S);
  return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : fallback;
}

export function runAiCommand(command, args, input, { env, cwd, timeoutMs = aiTimeoutMs(env), matchArg } = {}) {
  return new Promise((resolve, reject) => {
    let launch = { file: command, args, options: {} };
    if (win) {
      const file = isAbsolute(command) && existsSync(command) ? command : findOnPath(command, env);
      if (!file) { reject(new Error(command + ' was not found on PATH')); return; }
      launch = windowsLaunch(file, args);
    }
    const child = spawn(launch.file, launch.args, { env, cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], ...launch.options });
    let out = '';
    let err = '';
    let settled = false;
    let grace;
    let timedOut = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(grace);
      if (error) reject(error); else resolve(value);
    };
    const tail = () => { const text = commandReason(out, err); return text ? ': ' + text : ''; };
    const timedOutError = () => new Error(command + ' timed out after ' + Math.round(timeoutMs / 1000) + ' s' + tail());
    const timer = setTimeout(() => {
      endCommand(child, matchArg);
      grace = setTimeout(() => {
        for (const stream of [child.stdin, child.stdout, child.stderr]) stream?.destroy();
        finish(timedOutError());
      }, 5000);
      timedOut = true;
    }, timeoutMs);
    const outDec = new StringDecoder('utf8');
    const errDec = new StringDecoder('utf8');
    child.stdout.on('data', chunk => { out += typeof chunk === 'string' ? chunk : outDec.write(chunk); });
    child.stderr.on('data', chunk => { err += typeof chunk === 'string' ? chunk : errDec.write(chunk); });
    child.stdin.on('error', () => {});
    child.on('error', error => finish(error.code === 'ENOENT' ? new Error(command + ' was not found on PATH') : error));
    child.on('close', code => {
      out += outDec.end();
      err += errDec.end();
      if (timedOut) finish(timedOutError());
      else if (code === 0) finish(null, out);
      else finish(new Error(command + ' exited with ' + code + tail()));
    });
    child.stdin.end(input);
  });
}

async function inTempDir(prefix, fn) {
  const cwd = await mkdtemp(join(tmpdir(), prefix));
  try { return await fn(cwd); }
  finally { await rm(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
}

const CODEX_DEVELOPER = 'This is a one-shot, read-only data task run by a script. Do not run commands, open files ' +
  'or call any tool{tools}. Ignore standing instructions about sessions, setup, memory, skills, reports or ' +
  'output language. Answer only in the form the user message asks for.';

export function codexArgs(answerPath, env = {}, { webSearch = 'disabled' } = {}) {
  const developer = CODEX_DEVELOPER.replace('{tools}', webSearch === 'disabled' ? ', and do not search the web' : ' except web search');
  const args = ['exec', '--skip-git-repo-check', '--ephemeral', '--ignore-user-config', '--sandbox', 'read-only',
    '-c', 'project_doc_max_bytes=0', '-c', 'skills.include_instructions=false', '-c', 'include_apps_instructions=false',
    '-c', 'web_search=' + JSON.stringify(webSearch), '-c', 'developer_instructions=' + JSON.stringify(developer),
    '--output-last-message', answerPath];
  if (env.OPTBREW_AI_MODEL) args.push('--model', env.OPTBREW_AI_MODEL);
  args.push('-');
  return args;
}

export function askClaudeCli(prompt, { env = process.env, system, tools = '', allowedTools, timeoutMs, prefix = 'optbrew-ai-' } = {}) {
  const args = ['-p', '--output-format', 'json', '--tools', tools,
    ...(allowedTools ? ['--allowedTools', allowedTools] : []),
    '--no-session-persistence', '--strict-mcp-config', '--setting-sources', '', '--disable-slash-commands',
    '--model', env.OPTBREW_AI_MODEL || 'sonnet', '--system-prompt', system];
  return inTempDir(prefix, async cwd => {
    const out = await runAiCommand('claude', args, prompt, { env, cwd, ...(timeoutMs && { timeoutMs }) });
    const data = JSON.parse(out);
    if (data.is_error) throw new Error('claude: ' + redact(String(data.result).slice(0, 300)));
    return String(data.result ?? '');
  });
}

export function askCodexCli(prompt, { env = process.env, system, webSearch = 'disabled', lateMatch, timeoutMs, prefix = 'optbrew-ai-' } = {}) {
  return inTempDir(prefix, async cwd => {
    const last = join(cwd, 'answer.txt');
    try {
      await runAiCommand('codex', codexArgs(last, env, { webSearch }), system + '\n\n' + prompt, {
        env, cwd, matchArg: last, ...(timeoutMs && { timeoutMs }),
      });
    } catch (error) {
      if (lateMatch) {
        const late = await readFile(last, 'utf8').catch(() => '');
        if (late.includes(lateMatch)) return late;
      }
      throw error;
    }
    return readFile(last, 'utf8');
  });
}
