// One wording for a start page that is a login form or a bot check, used by the terminal, report.md and report.html.
export function entryGateNote(gate, lang = 'en') {
  if (!gate) return null;
  const ko = lang === 'ko';
  if (gate.kind === 'login') return ko
    ? '첫 화면이 로그인 창이라 손님이 보는 사이트를 검사하지 못했습니다. 아래 점수와 문제는 이 로그인 화면 기준이며 사이트 점수가 아닙니다. 손님이 보는 홈페이지 주소로 다시 검사하세요.'
    : 'The first screen is a login form, so the site customers see was not checked. The score and problems below describe that login screen, not the site. Audit again with the address customers use.';
  return ko
    ? '사이트가 자동 접속을 확인하는 화면(봇 확인)을 먼저 보여 줘 실제 페이지를 검사하지 못했습니다. 아래 점수와 문제는 그 확인 화면 기준이며 사이트 점수가 아닙니다. 호스팅 업체나 사이트 관리자에게 검사 도구 접속 허용을 요청하세요.'
    : 'The site shows a bot check to automated visitors first, so its real pages were not checked. The score and problems below describe that check screen, not the site. Ask the host or site admin to allow the audit.';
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
