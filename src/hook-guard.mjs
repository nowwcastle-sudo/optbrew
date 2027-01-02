import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

if (process.env.OPTBREW_DISABLE_HOOKS === '1') {
  process.stdout.write('{}\n');
  process.exit(0);
}

const SHELL_TOOLS = new Set(['run_command', 'Bash', 'PowerShell', 'shell', 'exec_command']);
const WRITE_TOOLS = new Set([
  'write_file', 'edit_file', 'write_to_file', 'replace_file_content', 'multi_replace_file_content',
  'Write', 'Edit', 'MultiEdit', 'apply_patch',
]);
const PROTECTED_PATH = /(?:^|\/)\.optbrew\/(?:baseline\.json|objects\/|runs\/)|(?:^|\/)(?:optbrew-audit|optbrew-cite)\/(?:.+?\/)?(?:report\.json|report\.html|compare\.json|cite\.json|timings\.json)$/i;
const OPTBREW_CMD = /(?:^|[;&|()\s"'`/\\])optbrew(?:\.mjs|\.cmd|\.exe)?(?=\s|$)/i;
const AI_NON_NONE = /(?:^|\s)--ai(?:=|\s+)(?!none(?:\s|$|["';&|]))\S+/i;
const CITE_SUBCMD = /\boptbrew(?:\.mjs|\.cmd|\.exe)?\s+cite\b/i;
const AI_EXPLICIT_NONE = /(?:^|\s)--ai(?:=|\s+)none(?:\s|$|["';&|])/i;
const QUEUE_EMIT = /(?:^|\s)--emit-(?:judge|recheck)-queue(?:\s|$|["';&|])/i;

let payload = {};
try { payload = JSON.parse(readFileSync(0, 'utf8').replace(/^\uFEFF/, '') || '{}'); } catch { payload = {}; }
const isAgy = Boolean(payload && typeof payload === 'object' &&
  ('toolCall' in payload || 'continuationActive' in payload || 'terminationReason' in payload || 'hookEventName' in payload));
const event = payload.hookEventName ?? payload.hook_event_name ??
  (('continuationActive' in payload || 'terminationReason' in payload || 'stop_hook_active' in payload) ? 'Stop'
    : ('tool_response' in payload || 'toolResponse' in payload) ? 'PostToolUse' : 'PreToolUse');

const emit = obj => { process.stdout.write(JSON.stringify(obj) + '\n'); process.exit(0); };
const allow = () => emit(isAgy && (event === 'PreToolUse' || event === 'Stop') ? { decision: 'allow' } : {});
const deny = reason => emit(isAgy ? { decision: 'deny', reason }
  : { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } });
const blockStop = reason => emit(isAgy ? { decision: 'continue', reason } : { decision: 'block', reason });

const sid = String(payload.sessionId ?? payload.session_id ?? payload.conversation_id ?? 'default');
const statePath = join(tmpdir(), 'optbrew-hook-' + createHash('sha256').update(sid).digest('hex').slice(0, 16) + '.json');
const readState = () => { try { return JSON.parse(readFileSync(statePath, 'utf8')); } catch { return {}; } };
const writeState = next => { try { writeFileSync(statePath, JSON.stringify(next)); } catch {} };

if (event === 'Stop') {
  if (payload.continuationActive === true || Boolean(payload.stop_hook_active) ||
      (payload.terminationReason && payload.terminationReason !== 'NO_TOOL_CALL')) allow();
  const state = readState();
  if ((!state.pendingQueue && !state.dirty) || state.breakerFired) allow();
  writeState({ ...state, breakerFired: true });
  blockStop('Optbrew queue remains unverified in this session: apply --judge-file / --recheck-file before finishing.');
}

const toolName = String(payload.toolCall?.name ?? payload.toolCall?.toolName ?? payload.tool_name ?? '');
const rawArgs = payload.toolCall?.arguments ?? payload.toolCall?.args ?? payload.tool_input ?? {};
let args = rawArgs;
if (typeof rawArgs === 'string') { try { args = JSON.parse(rawArgs); } catch { args = { patch: rawArgs }; } }
const cmd = String(args?.CommandLine ?? args?.command ?? (Array.isArray(args?.cmd) ? args.cmd.join(' ') : '') ?? '');

if (event === 'PostToolUse') {
  if (SHELL_TOOLS.has(toolName) && OPTBREW_CMD.test(cmd)) {
    writeState(QUEUE_EMIT.test(cmd) ? { pendingQueue: true, breakerFired: false } : { pendingQueue: false, dirty: false, breakerFired: false });
  }
  allow();
}

if (SHELL_TOOLS.has(toolName) && OPTBREW_CMD.test(cmd)) {
  if (AI_NON_NONE.test(cmd)) deny('Agent sessions forbid --ai != none. Use --emit-judge-queue / --judge-file and --emit-recheck-queue / --recheck-file.');
  if (CITE_SUBCMD.test(cmd) && !AI_EXPLICIT_NONE.test(cmd)) deny('In agent sessions, pass --ai none explicitly to optbrew cite.');
}
if (WRITE_TOOLS.has(toolName)) {
  const paths = [args?.Path, args?.TargetFile, args?.file_path, args?.path].filter(p => typeof p === 'string');
  const patchText = [args?.command, args?.patch, args?.diff, typeof rawArgs === 'string' ? rawArgs : ''].filter(Boolean).join('\n');
  for (const m of patchText.matchAll(/^\*\*\*\s+(?:(?:Add|Update|Delete)\s+File|Move to):\s+(.+)$/gm)) paths.push(m[1]);
  for (const p of paths) {
    const clean = p.trim().replace(/^["']|["']$/g, '').replaceAll('\\', '/');
    if (PROTECTED_PATH.test(clean)) deny('Direct edits to Optbrew generated evidence or baseline (' + clean + ') are blocked. Run optbrew CLI instead.');
  }
}
allow();
