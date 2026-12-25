import { isUrgent, problemSource, problemsOf } from './problems.mjs';
// One wording for a start page that is a login form or a bot check, used by the terminal, report.md and report.html.
export function entryGateNote(gate, lang = 'en') {
  if (!gate) return null;
  const ko = lang === 'ko';
  const title = gate.title ? (ko ? '(창 제목: 「' + gate.title + '」)' : ' (window title: "' + gate.title + '")') : '';
  if (gate.kind === 'login') return ko
    ? '이 주소를 열면 로그인 창' + title + '이 떠서 손님이 보는 사이트를 검사하지 못했습니다. 그래서 점수와 고칠 목록을 내지 않았습니다.'
    : 'This address opens a login form' + title + ', so the site customers see was not checked. No score or fix list was made.';
  return ko
    ? '사이트가 자동 접속을 걸러내는 확인 화면(봇 확인)을 먼저 보여 줘 실제 페이지를 검사하지 못했습니다. 그래서 점수와 고칠 목록을 내지 않았습니다.'
    : 'The site shows a bot check to automated visitors first, so its real pages were not checked. No score or fix list was made.';
}

// The status word shown instead of a readiness verdict when the start page was a gate.
export function gateStatus(gate, lang = 'en') {
  if (!gate) return null;
  return lang === 'ko' ? '검사 못 함(첫 화면이 ' + (gate.kind === 'login' ? '로그인 창' : '봇 확인 화면') + ')'
    : 'Not checked (the first screen is a ' + (gate.kind === 'login' ? 'login form' : 'bot check') + ')';
}

// What the owner does next, and the message for whoever runs the site. fixes.md holds this instead of a fix list.
export function gateNextSteps(gate, url, lang = 'en') {
  if (!gate) return [];
  const ko = lang === 'ko';
  if (gate.kind === 'login') return ko ? [
    '손님이 보는 주소 찾기: 네이버·구글에서 가게 이름을 검색해 나오는 홈페이지 주소, 네이버 플레이스나 명함에 적힌 주소를 보세요.',
    '그 주소도 같은 로그인 창이면 손님도 이 창을 보고 있는 것입니다. 아래 문의를 홈페이지를 만든 업체(관리비를 내는 곳)에 바로 보내세요.',
    '업체에 보낼 문의: 「' + url + ' 주소를 열면 로그인 창' + (gate.title ? '(「' + gate.title + '」)' : '') + '이 뜹니다. 손님이 보는 홈페이지 주소는 무엇인가요? 손님에게도 이 창이 보인다면 손님용 첫 화면이 나오게 고쳐 주세요.」',
  ] : [
    'Find the address customers use: the homepage address that a search for the business name shows, or the one on your listing or business card.',
    'If that address shows the same login form, customers see it too. Send the message below to whoever runs the site.',
    'Message for whoever runs the site: "' + url + ' opens a login form' + (gate.title ? ' ("' + gate.title + '")' : '') + '. What is the address customers use? If customers see this form too, please make the address open the customer homepage."',
  ];
  return ko ? [
    '홈페이지를 만든 업체나 서버를 맡은 호스팅 업체(관리비를 내는 곳)에 아래 요청을 보내세요. 허용을 받은 뒤 다시 검사하면 실제 페이지를 검사합니다.',
    '업체에 보낼 요청: 「홈페이지 점검 도구 optbrew가 봇 확인 화면 없이 ' + url + ' 주소를 열 수 있게 허용해 주세요. 이 도구는 접속할 때 자기 이름(User-Agent)에 optbrew를 넣어 보냅니다. 방화벽이나 봇 차단 설정에서 User-Agent에 optbrew가 들어간 접속을 허용하면 됩니다.」',
    'User-Agent는 접속하는 프로그램이 보내는 이름표입니다. 업체는 이 말로 무엇을 바꿀지 압니다.',
  ] : [
    'Send the request below to the host or site admin. Once access is allowed, audit again to check the real pages.',
    'Request: "Please let the website audit tool optbrew open ' + url + ' without the bot check. It sends optbrew in its User-Agent, so allowing visits whose User-Agent contains optbrew in the firewall or bot-protection settings is enough."',
    'The User-Agent is the name tag a visiting program sends; the host knows what to change from it.',
  ];
}

// A run with --only checks part of the list; its score is not comparable with a full run's, so it is not shown.
const LENS_KO = { technical: '기술', naver: '네이버', ai: 'AI 검색 준비(구조화 데이터·날짜)', schema: '구조화 데이터', cwv: '속도',
  links: '링크', facts: '사실 정보', conversion: '문의 경로' };
export function partialRunNote(report, lang = 'en') {
  const lens = report.comparison_profile?.lens;
  if (!lens) return null;
  const names = lens.split(',').map(name => lang === 'ko' ? LENS_KO[name] ?? name : name).join(', ');
  return lang === 'ko'
    ? '이번에는 일부 검사(' + names + ')만 했습니다. 전체 검사와 점수를 비교할 수 없어 점수는 보여 주지 않습니다.'
    : 'Only part of the checks ran (' + names + '). The score is not comparable with a full run, so it is not shown.';
}

// A comparison where either run only saw a login or bot-check screen compares those screens, not the site.
export function compareGateNote(comparison, lang = 'en') {
  const gate = comparison?.entry_gate;
  if (!gate) return null;
  return lang === 'ko'
    ? '비교한 검사의 첫 화면이 ' + (gate.kind === 'login' ? '로그인 창' : '봇 확인 화면') + '이었습니다. 이 비교는 그 화면끼리의 비교이며 사이트가 나아졌는지 알려 주지 않습니다.'
    : 'A compared run only saw a ' + (gate.kind === 'login' ? 'login form' : 'bot check') + '. This compares those screens and does not tell whether the site improved.';
}

// What fixing the first problems is worth, said the same way in the terminal, report.md, fixes.md and report.html.
// Nothing when the score is not shown (a partial run or a login/bot-check first screen) or the numbers are not plain.
const sourceName = (source, lang) => ({ content: lang === 'ko' ? 'AI 내용 검사' : 'the AI content review',
  field: lang === 'ko' ? '실제 방문자 속도 자료' : 'real-visitor speed data' })[source];

// The fixes that would raise the technical score are only the technical problems among the first three; a content
// or field problem there is named as not counting, so the sentence never says it raises the score.
export function ifFixedNote(report, lang = 'en') {
  const fixed = report.if_fixed;
  const before = report.planes?.plane1_technical?.score;
  const after = fixed?.technical_score;
  if (report.entry_gate || partialRunNote(report) || !Array.isArray(fixed?.problems) || !fixed.problems.length ||
    !Number.isFinite(before) || !Number.isFinite(after) || after <= before) return null;
  const first = problemsOf(report).slice(0, 3);
  const numbers = first.map((problem, i) => problemSource(problem.check_id) === 'technical' ? i + 1 : null).filter(Boolean);
  const others = first.map((problem, i) => problemSource(problem.check_id) === 'technical' ? null : [i + 1, problemSource(problem.check_id)]).filter(Boolean);
  if (!numbers.length) return null;
  const ko = lang === 'ko';
  const all = numbers.length === first.length;
  const which = all ? (numbers.length === 1 ? (ko ? '먼저 볼 문제 1개(1번)' : 'the first problem (1)')
    : ko ? '먼저 볼 문제 ' + numbers.length + '개(1~' + numbers.length + '번)' : 'the first ' + numbers.length + ' problems (1–' + numbers.length + ')')
    : (ko ? '먼저 볼 문제 중 기술 항목 ' + numbers.length + '개(' + numbers.join('·') + '번)' : 'the ' + numbers.length + ' technical problem' + (numbers.length > 1 ? 's' : '') + ' among the first three (' + numbers.join(', ') + ')');
  const skipped = others.map(([number, source]) => ko ? number + '번은 ' + sourceName(source, lang) + ' 문제라 기술 점수에 들어가지 않습니다.'
    : 'Problem ' + number + ' comes from ' + sourceName(source, lang) + ' and does not count in the technical score.').join(' ');
  return (ko
    ? which + '를 고치면 이 검사의 기술 점수가 ' + before + '점에서 ' + after + '점이 됩니다(같은 계산식으로 다시 매긴 값). 검색 순위나 AI 인용이 그만큼 오른다는 뜻은 아닙니다.'
    : 'Fixing ' + which + ' takes this audit\'s technical score from ' + before + ' to ' + after + ' (same formula, recomputed). It does not promise higher rankings or AI citations.') +
    (skipped ? ' ' + skipped : '');
}

// Problems further down the list that do not count in the technical score, said where the list says "N more".
export function outsideScoreNote(problems, lang = 'en') {
  const outside = problems.filter(problem => problemSource(problem.check_id) !== 'technical');
  if (!outside.length) return null;
  const sources = [...new Set(outside.map(problem => sourceName(problemSource(problem.check_id), lang)))].join(lang === 'ko' ? '·' : ' and ');
  return lang === 'ko' ? '이 중 ' + outside.length + '가지는 ' + sources + ' 문제라 기술 점수에 들어가지 않습니다.'
    : outside.length + ' of them come' + (outside.length === 1 ? 's' : '') + ' from ' + sources + ' and do' + (outside.length === 1 ? 'es' : '') + ' not count in the technical score.';
}

// The readiness word; under 「급한 문제 없음」 it names the urgent problems the list still has. The verdict itself (exit codes, CI gate) is
// computed from technical checks only; an urgent problem from the AI content review must still not sit under
// "no urgent problem".
export function readinessText(report, lang = 'en', m) {
  const state = report.ship_readiness;
  const base = m?.[state] ?? state;
  const urgent = problemsOf(report).filter(isUrgent);
  const ko = lang === 'ko';
  // --ai was asked for and no batch came back: "no urgent problem" would read as if the content had been checked too.
  const review = report.ai_review;
  const aiMissed = Boolean(review?.failures?.length) && review.failures.length >= (review.batches ?? review.failures.length);
  if (state === 'ready' && !urgent.length && aiMissed && !report.entry_gate) {
    return ko ? '기술 항목에는 급한 문제 없음 · AI 내용 검토는 하지 못함' : 'No urgent problem in the technical checks · the AI content review did not run';
  }
  if (state !== 'ready' || !urgent.length || report.entry_gate) return base;
  const sources = [...new Set(urgent.map(problem => sourceName(problemSource(problem.check_id), lang)).filter(Boolean))].join(ko ? '·' : ' and ');
  return ko ? '급한 문제 ' + urgent.length + '가지(' + sources + '에서 찾음 · 기술 항목에는 급한 문제 없음)'
    : urgent.length + ' urgent problem' + (urgent.length > 1 ? 's' : '') + ' (from ' + sources + '; none in the technical checks)';
}
