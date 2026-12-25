// Why an AI tool (claude, codex, agy or the Anthropic API) failed, in words a first-time user can act on.
// The tools explain a failure in different places: claude prints its reason in the JSON on standard output
// (is_error, result) and exits 1; codex and agy write to standard error; the API answers with a status. The
// reason is cut short and anything that looks like a key, token or e-mail address is hidden before it is shown.

const NAMED_SECRET = /\b(bearer|token|key|secret|password|api[-_]?key)(["'\s:=]+)[^\s"',]{6,}/gi; // name = value
const SECRET = [
  /\b[\w.+-]+@[\w-]+(\.[\w-]+)+\b/g, // e-mail address
  /\b(sk|pk|rk|ghp|gho|ghs|xox[abpr]|AIza|ya29)[-_.][\w-]{8,}/gi, // known key and token prefixes
  /\b[A-Za-z0-9+/_-]{32,}={0,2}/g, // long opaque strings
];

export function redact(text) {
  let out = String(text ?? '').replace(NAMED_SECRET, (match, name, sep) => name + sep + '[가림]');
  for (const pattern of SECRET) out = out.replace(pattern, '[가림]');
  return out;
}

// The reason a finished command gave: claude's JSON result on standard output, else the last lines of either stream.
export function commandReason(out, err) {
  const parts = [];
  for (const line of String(out ?? '').split('\n').reverse()) {
    const text = line.trim();
    if (!text.startsWith('{')) continue;
    try {
      const data = JSON.parse(text);
      const said = data.is_error || data.subtype === 'error' ? data.result ?? data.error : data.error;
      if (said) { parts.push(typeof said === 'string' ? said : JSON.stringify(said)); break; }
    } catch {}
  }
  if (!parts.length) {
    const plain = String(out ?? '').trim().split('\n').slice(-2).join(' ');
    if (plain && !plain.startsWith('{')) parts.push(plain);
  }
  const tail = String(err ?? '').trim().split('\n').slice(-2).join(' ');
  if (tail) parts.push(tail);
  return redact(parts.join(' | ').replace(/\s+/g, ' ').slice(0, 300));
}

// auth: not signed in or the key is wrong. quota: a usage or rate limit. missing: the command is not installed.
// timeout: no answer in time. other: anything else. auth, quota and missing end the same way on every retry.
export function classifyAiFailure(message) {
  const text = String(message ?? '');
  if (/not (found|recognized) on PATH|ENOENT|command not found|is not recognized/i.test(text)) return 'missing';
  if (/not (signed|logged) in|isn'?t (signed|logged) in|sign in|log ?in|authenticat|unauthori[sz]ed|\b401\b|\b403\b|invalid.{0,20}(api.?key|token|credential)|credential|expired/i.test(text)) return 'auth';
  if (/usage limit|rate.?limit|quota|\b429\b|limit reached|hit your( usage)? limit|too many requests|credit balance|insufficient/i.test(text)) return 'quota';
  if (/timed out|timeout/i.test(text)) return 'timeout';
  return 'other';
}

export const isPermanentFailure = kind => kind === 'auth' || kind === 'quota' || kind === 'missing';

const TOOLS = ['claude', 'codex', 'anthropic'];

// What to try instead: the other tools, never the one that just failed.
export function otherTools(runner, tools = TOOLS) {
  return tools.filter(tool => tool !== runner);
}

const signIn = { claude: 'claude', codex: 'codex login', agy: 'agy' };

export function aiFailureAdvice(kind, runner, lang = 'en', { tools = TOOLS } = {}) {
  const ko = lang === 'ko';
  const label = tool => '--ai ' + tool + (tool === 'anthropic' ? (ko ? '(ANTHROPIC_API_KEY 필요)' : ' (needs ANTHROPIC_API_KEY)') : '');
  const others = otherTools(runner, tools).map(label).join(ko ? ', ' : ' or ');
  const instead = others ? (ko ? ' 다른 도구를 쓰려면 ' + others + ' 중 하나를 붙이세요.' : ' Or use another tool: ' + others + '.') : '';
  if (runner === 'anthropic') {
    if (kind === 'auth') return (ko ? 'ANTHROPIC_API_KEY 값이 맞지 않습니다. 키를 다시 확인한 뒤 다시 하세요.' : 'ANTHROPIC_API_KEY was refused. Check the key and run again.') + instead;
    if (kind === 'quota') return (ko ? 'Anthropic API 사용 한도에 걸렸습니다. 한도가 풀린 뒤 다시 하세요.' : 'The Anthropic API usage limit was reached. Run again once it resets.') + instead;
  }
  if (kind === 'auth') return (ko ? runner + '에 로그인되어 있지 않습니다. 터미널에서 `' + signIn[runner] + '`를 한 번 실행해 로그인한 뒤 다시 하세요.'
    : runner + ' is not signed in. Run `' + signIn[runner] + '` once in a terminal, sign in, then run again.') + instead;
  if (kind === 'quota') return (ko ? runner + ' 사용 한도에 걸렸습니다. 한도가 풀린 뒤 다시 하세요.' : runner + ' reached its usage limit. Run again once it resets.') + instead;
  if (kind === 'missing') return (ko ? runner + ' 명령을 찾지 못했습니다. 설치하고 로그인한 뒤 다시 하세요.' : 'The ' + runner + ' command was not found. Install it and sign in, then run again.') + instead;
  if (kind === 'timeout') return (ko ? runner + '가 제시간에 답하지 않았습니다. 다시 하거나 OPTBREW_AI_TIMEOUT_S로 기다리는 시간을 늘리세요.'
    : runner + ' did not answer in time. Run again, or allow longer with OPTBREW_AI_TIMEOUT_S.') + instead;
  return (ko ? '다시 실행해 보세요.' : 'Run again.') + instead;
}

// "claude: claude exited with 1: Authentication error" → "Authentication error": the tool is named next to it anyway.
export function plainReason(message) {
  return String(message ?? '').replace(/^(?:(?:claude|codex|agy|Anthropic API)(?::| exited with -?\d+:| timed out after \d+ s:?)\s*)+/i, '').trim() || String(message ?? '');
}
