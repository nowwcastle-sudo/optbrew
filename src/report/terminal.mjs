import { cliCommand } from '../cli-name.mjs';
import { messages as en } from '../i18n/en.mjs';
import { messages as ko } from '../i18n/ko.mjs';
import { isAbsolute, join, relative } from 'node:path';
import { fixExample, placeNote } from './fix-examples.mjs';
import { isUrgent, problemChanges, problemsOf } from './problems.mjs';
import { compareGateNote, entryGateNote, gateNextSteps, gateStatus, ifFixedNote, outsideScoreNote, partialRunNote, readinessText } from './gate-note.mjs';
import { aiEvidence, aiSummaryLine, evidenceLine } from './ai-findings.mjs';
import { aiFailureAdvice, classifyAiFailure, plainReason } from '../ai-failure.mjs';

function shorten(path, cwd) {
  if (typeof path !== 'string' || !isAbsolute(path)) return path;
  const rel = relative(cwd, path);
  return rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel : path;
}

// One sentence when the AI content review that the operator asked for (--ai) failed for some or all batches.
// An exit code of 0 is easy to miss, so the terminal, report.md and report.html all say it the same way.
export function aiReviewFailureNote(review, lang = 'en') {
  const failures = review?.failures ?? [];
  if (!failures.length) return null;
  const first = failures.find(row => !row.not_asked) ?? failures[0];
  const reason = plainReason(first.error).slice(0, 160);
  const kind = review.stopped ?? first.kind ?? classifyAiFailure(reason);
  const all = failures.length >= (review.batches ?? failures.length);
  const advice = aiFailureAdvice(kind, review.runner, lang);
  const notAsked = failures.filter(row => row.not_asked).length;
  if (lang === 'ko') {
    return all ? 'AI 내용 검토를 하지 못해 내용 점수가 없습니다(' + review.runner + ': ' + reason + ')' +
      (notAsked ? ', 같은 이유로 남은 묶음 ' + notAsked + '개는 묻지 않았습니다' : '') + '. ' + advice :
      'AI 내용 검토 중 묶음 ' + failures.length + '/' + review.batches + '개가 실패해 그 쪽은 판정이 없습니다(' + reason + '). ' + advice;
  }
  return all ? 'The AI content review did not run, so there is no content score (' + review.runner + ': ' + reason + ')' +
    (notAsked ? '; the other ' + notAsked + ' batches were not sent for the same reason' : '') + '. ' + advice :
    'The AI content review failed for ' + failures.length + ' of ' + review.batches + ' batches; their pages have no verdict (' + reason + '). ' + advice;
}

// Chrome or Edge was not found or would not start, so pages were read as plain HTML only. Easy to miss: the run
// still ends with a score, so the terminal and report.md say what was left out and how to turn it on.
export function renderSkippedNote(render, lang = 'en') {
  const reason = render?.available === false ? render.reason : null;
  if (reason !== 'chrome_not_found' && reason !== 'chrome_launch_failed') return null;
  const ko = lang === 'ko';
  if (reason === 'chrome_not_found') return ko
    ? 'Chrome이나 Edge를 찾지 못해 화면을 직접 그려 보는 검사(자바스크립트로 그리는 내용, 화면 속도)는 하지 않았습니다. Chrome을 설치하거나, 설치한 위치를 환경 변수 OPTBREW_CHROME_PATH로 알려 주면 다음 검사부터 함께 합니다.'
    : 'Chrome or Edge was not found, so pages were not rendered (content drawn by JavaScript, page speed). Install Chrome, or set OPTBREW_CHROME_PATH to where it is, and the next run includes it.';
  return ko
    ? 'Chrome을 띄우지 못해 화면을 직접 그려 보는 검사(자바스크립트로 그리는 내용, 화면 속도)는 하지 않았습니다. 잠시 뒤 다시 하거나, OPTBREW_CHROME_PATH로 다른 Chrome·Edge를 지정하세요.'
    : 'Chrome would not start, so pages were not rendered (content drawn by JavaScript, page speed). Run again later, or point OPTBREW_CHROME_PATH to another Chrome or Edge.';
}

// True when --ai was asked for and not one batch came back.
export const aiReviewAllFailed = review => Boolean(review?.failures?.length) && review.failures.length >= (review.batches ?? review.failures.length);

// A short plain-text result for people who run the CLI in a terminal and never open a file.
// Korean owners read [P1]/[P2] as codes; the words are the same as in fixes.md and report.md.
const severityLabel = (severity, lang) => lang !== 'ko' ? severity : ko.severities[severity] ?? '참고';

// The command that opens a file in the default browser on this computer.
export function openCommand(path, platform = process.platform) {
  const quoted = /^[\w./:\\-]+$/.test(path) ? path : '"' + path + '"';
  return platform === 'win32' ? 'start "" ' + quoted : platform === 'darwin' ? 'open ' + quoted : 'xdg-open ' + quoted;
}

function fileLines(paths, lang, forAgency) {
  const lines = [];
  if (paths.html) lines.push((lang === 'ko' ? '자세한 보고서' : 'Full report') + ': ' + paths.html,
    (lang === 'ko' ? '  브라우저로 열기: ' + openCommand(paths.html) + '  (안 되면 파일 탐색기에서 report.html을 두 번 누르세요)'
      : '  Open in a browser: ' + openCommand(paths.html) + '  (or double-click report.html in your file manager)'));
  if (paths.html && paths.fixes) lines.push(lang === 'ko'
    ? '  업체에 줄 파일: ' + forAgency + ' · 나머지(report.md·report.json·evidence.html·timings.json)는 기록용입니다.'
    : '  For whoever runs the site: ' + forAgency + ' · The rest (report.md, report.json, evidence.html, timings.json) are records.');
  if (paths.pdf) lines.push('PDF: ' + paths.pdf);
  return lines;
}

// One line on how customers can get in touch, from what the checked pages offer. Owners ask this first.
export function contactLines(contact, lang = 'en') {
  if (!contact?.pages) return [];
  const ko = lang === 'ko';
  const { phone, inquiry, form } = contact.counts;
  // Pages a script draws that were not drawn here show no links either way: say that, not "there is no way in".
  const unseen = contact.unseen_pages ?? 0;
  const lines = [ko
    ? '연락 경로(본 ' + contact.pages + '쪽 기준): 전화 ' + phone + '쪽 · 문의·예약 링크 ' + inquiry + '쪽 · 입력 양식 ' + form + '쪽' +
      (unseen ? ' · 스크립트로 그리는 ' + unseen + '쪽은 화면을 그리지 않아 세지 못했습니다' :
        (contact.start_page.length ? '' : ' · 첫 화면에는 연락 방법이 보이지 않습니다') +
        (phone + inquiry + form ? '' : '. 손님이 연락할 길을 찾지 못했습니다. 전화번호나 문의 링크를 넣으세요.'))
    : 'Ways to get in touch (of ' + contact.pages + ' pages): phone ' + phone + ' · inquiry or booking link ' + inquiry + ' · form ' + form +
      (unseen ? ' · ' + unseen + ' script-drawn pages were not drawn here, so they were not counted' :
        (contact.start_page.length ? '' : ' · none on the first screen') + (phone + inquiry + form ? '' : '. No way to get in touch was found.'))];
  if (contact.hidden_from_search?.length) lines.push(ko
    ? '  검색에서 뺀 페이지 중 문의·예약 페이지로 보이는 것: ' + contact.hidden_from_search.slice(0, 3).join(', ') + (contact.hidden_from_search.length > 3 ? ' 외 ' + (contact.hidden_from_search.length - 3) + '쪽' : '') +
      '. 검색 결과에 바로 안 나올 뿐 사이트 안에서는 열립니다. 일부러 뺀 것이 아니면 그 페이지의 검색 제외 표시(noindex 또는 robots.txt)를 지워 달라고 업체에 요청하세요.'
    : '  Pages kept out of search that look like inquiry or booking pages: ' + contact.hidden_from_search.slice(0, 3).join(', ') +
      '. If that was not intended, ask whoever runs the site (they still open from inside the site).');
  return lines;
}

function renderGatedSummary(report, { lang, paths, m, gateNote }) {
  const ko = lang === 'ko';
  const gate = report.entry_gate;
  const url = gate.url ?? report.target?.url;
  const lines = [m.readiness + ': ' + gateStatus(gate, lang), '※ ' + gateNote, ...gateNextSteps(gate, url, lang).map(line => '  ' + line)];
  const again = gate.kind === 'login'
    ? (ko ? '손님이 보는 주소를 찾은 뒤 다시 검사: ' + cliCommand() + ' 주소  (「주소」 자리에 찾은 주소를 넣으세요. 찾은 주소가 www.가게이름.co.kr이면 ' + cliCommand() + ' www.가게이름.co.kr)'
      : 'Audit again with the customer address: ' + cliCommand() + ' ADDRESS  (put that address in place of ADDRESS, e.g. ' + cliCommand() + ' https://www.example.com)')
    : (ko ? '접속 허용을 받은 뒤 다시 검사: ' : 'Audit again once access is allowed: ') + cliCommand() + ' ' + url + ' --fresh';
  lines.push(again, ko ? '  고친 뒤 비교 명령은 사이트를 제대로 검사한 뒤에 나옵니다.' : '  The before/after comparison command appears once the site itself is checked.');
  lines.push(...fileLines(paths, lang, ko ? 'fixes.md (' + (gate.kind === 'login' ? '손님용 주소 문의문' : '접속 허용 요청문') + '이 들어 있습니다)'
    : 'fixes.md (holds the ' + (gate.kind === 'login' ? 'question about the customer address' : 'access request') + ')'));
  return lines.join('\n') + '\n';
}

const pathOf = url => { try { const { pathname, search } = new URL(url); return pathname + search; } catch { return url; } };

export function renderTerminalSummary(report, { lang = 'en', paths: given = {}, cwd } = {}) {
  // Paths under the folder the command ran in are shown relative to it, so the printed commands stay short.
  const paths = cwd ? Object.fromEntries(Object.entries(given).map(([key, value]) => [key, shorten(value, cwd)])) : given;
  const m = lang === 'ko' ? ko : en;
  const t = lang === 'ko' ? {
    checked: n => '확인한 페이지 ' + n + '쪽', first: '먼저 볼 문제', none: '이번 검사 범위에서 고칠 항목이 없습니다.',
    pages: n => '영향 ' + n + '쪽', open: '자세한 보고서', aiSkipped: n => 'AI 내용 검사를 요청했지만 하지 못했습니다. 읽은 ' + n + '쪽 모두 글이 없거나 너무 적었습니다. 글이 화면에서 스크립트로만 그려지거나 HTML 구조가 깨졌는지 확인하세요.', semantic: '내용 검사는 하지 않았습니다(0건 확인). 지난 공지·날짜, 방문자 질문에 답하는지, AI 답변에 쓰일 내용인지는 이 점수에 없습니다. 이 검사에는 로그인한 Claude Code·Codex 명령이나 Anthropic API 키(환경 변수 ANTHROPIC_API_KEY)가 있어야 합니다. 없으면 할 수 없으니 넘어가도 됩니다. 있으면 같은 명령 끝에 --ai auto를 붙이세요.',
    recheck: (again, compare) => '고친 뒤 다시 검사: ' + again + '\n  나아졌는지 비교: ' + compare,
    example: '예', more: (n, file) => '  그 밖에 문제 ' + n + '가지가 더 있습니다(모두 ' + (n + 3) + '가지). 같은 순서의 전체 목록과 고칠 곳: ' + file,
    score: (s, c) => '기술 점수 ' + s + '/100' + (c < 100 ? ' (확인한 비율 ' + c + '%)' : ''),
    cite: url => 'AI 답변이 이 사이트를 출처로 드는지 보려면(로그인한 claude·codex·agy 명령이나 API 키가 있을 때만): ' + cliCommand() + ' cite ' + url,
    excluded: n => '검색에서 일부러 뺀 것으로 보이는 페이지 ' + n + '쪽은 검색 검사에서 제외했습니다.',
    coverage: n => '긴급 문제는 없지만 확인하지 못한 항목이 많아(확인율 ' + n + '%) 판단을 보류했습니다. 보고서의 「확인 안 됨」 항목을 보세요.',
    thin: '시작 페이지에서 따라갈 링크를 찾지 못해 1쪽만 봤습니다. 점수와 문제는 이 1쪽 기준입니다. 첫 화면이 대기 화면·로그인 창이거나 메뉴가 스크립트로만 움직이는 사이트일 수 있습니다. 브라우저로 사이트를 열어 손님이 보는 화면인지 확인하고, 메뉴를 눌렀을 때 주소창에 나오는 주소로 다시 검사하세요(예: ' + cliCommand() + ' audit <그 주소>).',
  } : {
    checked: n => n + ' pages checked', first: 'Look at these first', none: 'No fixes were found within this audit scope.',
    pages: n => n + (n === 1 ? ' page' : ' pages'), open: 'Full report', aiSkipped: n => 'The AI content check was requested but did not run: none of the ' + n + ' pages read had enough text. Check whether text is drawn only by scripts or the HTML structure is broken.', semantic: 'Content was not checked (0 checks). Outdated notices and dates, whether pages answer visitor questions and whether content is usable in AI answers are not in this score. This check needs a signed-in Claude Code or Codex command or ANTHROPIC_API_KEY. Without one it cannot run, so you can skip it. With one, add --ai auto to the same command.',
    recheck: (again, compare) => 'After fixing, check again: ' + again + '\n  See what improved: ' + compare,
    example: 'e.g.', more: (n, file) => '  ' + n + ' more problems (' + (n + 3) + ' in all). The full list in the same order, with where to fix: ' + file,
    score: (s, c) => 'Technical score ' + s + '/100' + (c < 100 ? ' (' + c + '% checked)' : ''),
    cite: url => 'To see whether AI answers cite this site (needs a signed-in claude, codex or agy command, or an API key): ' + cliCommand() + ' cite ' + url,
    excluded: n => n + ' pages that appear deliberately kept out of search were skipped by search checks.',
    coverage: n => 'No urgent problem was found, but too much could not be checked (' + n + '% checked) to give a verdict. See the unchecked items in the report.',
    thin: 'No links to follow were found on the start page, so only 1 page was checked, and the score and problems cover that page only. The first screen may be a waiting room or a login form, or the menu may move only by script. Open the site in a browser, check that it is what customers see, and audit again with the address the address bar shows after you click a menu item (for example ' + cliCommand() + ' audit <that address>).',
  };
  const technicalPlane = report.planes?.plane1_technical;
  const gateNote = entryGateNote(report.entry_gate, lang);
  const partial = partialRunNote(report, lang);
  // A gated run checked a login or bot-check screen: no score, no fix list, only what to do next.
  if (gateNote) return renderGatedSummary(report, { lang, paths, m, gateNote });
  const lines = partial ? [partial, t.checked(report.pages?.length ?? 0)] :
    [m.readiness + ': ' + readinessText(report, lang, m) + ' · ' + t.checked(report.pages?.length ?? 0) +
    (technicalPlane?.score != null ? ' · ' + t.score(technicalPlane.score, technicalPlane.coverage ?? 100) : '')];
  const aiFailed = aiReviewFailureNote(report.ai_review, lang);
  if (aiFailed) lines.push('※ ' + aiFailed);
  const renderSkipped = renderSkippedNote(report.render, lang);
  if (renderSkipped) lines.push('※ ' + renderSkipped);
  const aiSummary = aiSummaryLine(report, lang);
  if (aiSummary) lines.push('※ ' + aiSummary);
  if (!partial && technicalPlane?.score != null) lines.push(lang === 'ko'
    ? '  기술 점수는 검색엔진·AI가 사이트를 읽는 데 필요한 기술 항목 중 통과한 비율입니다. 손님 수나 매출이 아닙니다.' +
      (report.ship_readiness === 'ready' && problemsOf(report).length && !problemsOf(report).some(isUrgent) ? ' 「급한 문제 없음」이어도 아래 「보통」 문제는 시간 날 때 고치면 좋습니다.' : '')
    : '  The technical score is the share of technical checks search engines and AI need that passed. It is not visitors or sales.');
  if ((report.pages?.length ?? 0) === 1 && ['audit', 'pulse', 'ci'].includes(report.mode)) lines.push('※ ' + t.thin);
  // Without --ai no content check runs at all; say so next to the score, not at the end.
  const semantic = report.planes?.plane2_semantic;
  if (report.ai_skipped) lines.push('※ ' + t.aiSkipped(report.ai_skipped.pages));
  else if (!report.ai_review && semantic && semantic.applicable > 0 && semantic.unknown === semantic.applicable) lines.push('※ ' + t.semantic);
  if (report.site_platform) lines.push((lang === 'ko' ? '사이트 제작 도구: ' + report.site_platform.name_ko + ' (수정 위치를 이 도구의 관리자 화면 기준으로 안내합니다)'
    : 'Site builder: ' + report.site_platform.name_en + ' (fix locations refer to its admin screen)'));
  // One line per problem; fixes.md and report.md list the same problems in the same order.
  const fixes = problemsOf(report);
  if (!fixes.length) lines.push(t.none);
  else {
    lines.push(t.first + ':' + (lang === 'ko' ? ' ([매우 급함]·[급함] 먼저 고칠 문제, [보통] 시간 날 때 고칠 문제)' : ''));
    for (const [index, fix] of fixes.slice(0, 3).entries()) {
      lines.push('  ' + (index + 1) + '. [' + severityLabel(fix.severity, lang) + '] ' + (m.checks[fix.check_id]?.[0] ?? fix.check_id) + ' — ' +
        (lang === 'ko' ? fix.summary_ko : fix.summary_en) + ' (' + t.pages(fix.affected_urls.length) + ')');
      const steps = lang === 'ko' ? fix.platform_steps_ko : fix.platform_steps_en;
      if (steps) lines.push('     ' + steps);
      else if (placeNote(fix.check_id, fix, lang)) lines.push('     ' + placeNote(fix.check_id, fix, lang));
      else if (fixExample(fix.check_id, lang)) lines.push('     ' + t.example + ': ' + fixExample(fix.check_id, lang, { page: fix.example_url ?? fix.affected_urls[0], missing: fix.missing_tags, noSitemap: fix.no_sitemap, language: fix.example_language, sharedShell: fix.shared_shell, robotsRules: fix.robots_rules, robotsResourcesOnly: fix.robots_resources_only, noindexTag: fix.noindex_tag, canonicalElsewhere: fix.canonical_elsewhere }));
      const found = aiEvidence(report, fix.check_id);
      if (found.length) lines.push('     ' + evidenceLine(found[0], lang, pathOf(found[0].url)) +
        (found.length > 1 ? (lang === 'ko' ? ' 외 ' + (found.length - 1) + '곳' : ' and ' + (found.length - 1) + ' more') : ''));
    }
    const worth = ifFixedNote(report, lang);
    if (worth) lines.push('  ' + worth);
    if (fixes.length > 3) lines.push(t.more(fixes.length - 3, paths.fixes ?? 'fixes.md') +
      (outsideScoreNote(fixes.slice(3), lang) ? ' ' + outsideScoreNote(fixes.slice(3), lang) : ''));
  }
  if (fixes.length) lines.push(lang === 'ko' ? '직접 고치기 어려우면 ' + (paths.fixes ?? 'fixes.md') + ' 파일을 홈페이지를 만든 업체나 관리 업체에 그대로 보내세요. 고칠 곳과 확인 명령이 들어 있습니다.'
    : 'If you cannot make these changes yourself, send ' + (paths.fixes ?? 'fixes.md') + ' as is to whoever built or manages the site. It lists what to change and how to check it.');
  const technical = report.planes?.plane1_technical;
  if (report.ship_readiness === 'blocked' && !report.p0_fail_count && technical?.coverage < 80) lines.push(t.coverage(technical.coverage));
  if (report.search_exclusions?.length) lines.push(t.excluded(report.search_exclusions.length));
  lines.push(...contactLines(report.contact_paths, lang));

  if (fixes.length && paths.json && report.target?.url && report.mode && report.target.preview_source !== 'static_files') {
    const quote = value => /^[\w./:@%+=,-]+$/.test(value) ? value : "'" + String(value).replaceAll("'", "'\\''") + "'";
    // before → before-after → before-after-2: a recheck of a recheck does not grow the name.
    const runDir = paths.json.replace(/[\\/]report\.json$/, '');
    const again = /^(.*-after)(?:-(\d+))?$/.exec(runDir);
    const afterDir = again ? again[1] + '-' + (Number(again[2] ?? 1) + 1) : runDir + '-after';
    // This run is a recheck: the comparison people want now is with the run before it, which already exists.
    const before = again ? (again[2] ? (Number(again[2]) > 2 ? again[1] + '-' + (Number(again[2]) - 1) : again[1]) : again[1].replace(/-after$/, '')) : null;
    if (before) lines.push((lang === 'ko' ? '이번 검사를 그 전 검사와 비교: ' : 'Compare this run with the one before: ') + cliCommand() + ' compare --before ' +
      quote(join(before, 'report.json')) + ' --after ' + quote(paths.json) + ' --out ' + quote(runDir + '-compare'));
    lines.push(t.recheck(cliCommand() + ' ' + report.mode + ' ' + quote(report.target.url) + ' --pages ' + (report.pages?.length ?? 0) +
      (report.target.lang ? ' --lang ' + report.target.lang : '') + (report.comparison_profile?.lens ? ' --only ' + report.comparison_profile.lens : '') +
      ' --fresh --out ' + quote(afterDir),
      cliCommand() + ' compare --before ' + quote(paths.json) + ' --after ' + quote(join(afterDir, 'report.json')) + ' --out ' + quote(afterDir + '-compare')));
  }
  if (report.mode !== 'preview' && report.target?.url && !report.target.preview_source) lines.push(t.cite(report.target.url));
  lines.push(...fileLines(paths, lang, 'fixes.md'));
  if (!paths.pdf && paths.pdf_reason) lines.push(lang === 'ko' ? 'PDF를 만들지 못했습니다(' + paths.pdf_reason + '). Chrome이나 Edge가 있는지 확인하세요.' :
    'Could not make the PDF (' + paths.pdf_reason + '). Check that Chrome or Edge is installed.');
  return lines.join('\n') + '\n';
}

// Plain-language result of `optbrew compare`: what was fixed, what is new and what remains, by kind of problem.
export function renderCompareTerminalSummary(comparison, { lang = 'en', paths = {} } = {}) {
  const m = lang === 'ko' ? ko : en;
  const name = check => m.checks[check]?.[0] ?? check;
  const changes = problemChanges(comparison);
  const t = lang === 'ko' ? {
    fixed: '고쳐진 문제', added: '새로 생긴 문제', left: '남은 문제', none: '없음',
    notComparable: '두 검사의 범위나 조건이 달라 점수는 비교하지 않았습니다. 같은 주소·같은 쪽수로 다시 검사하세요.',
    worse: '나빠진 항목이 있습니다. 새로 생긴 것부터 확인하세요.', open: '자세한 비교',
  } : {
    fixed: 'Fixed problems', added: 'New problems', left: 'Problems still open', none: 'none',
    notComparable: 'The two runs differ in scope or conditions, so scores were not compared. Rerun with the same address and page count.',
    worse: 'Something got worse. Check the new items first.', open: 'Full comparison',
  };
  const line = (label, checks) => {
    const list = checks.map(name);
    return label + ' ' + list.length + (list.length ? ': ' + list.slice(0, 4).join(', ') + (list.length > 4 ? ' ...' : '') : '');
  };
  const gate = compareGateNote(comparison, lang);
  const lines = [...(gate ? ['!! ' + gate] : []), line(t.fixed, changes.fixed), line(t.added, changes.added), line(t.left, changes.left)];
  if (comparison.score_comparison && comparison.score_comparison !== 'comparable') lines.push(t.notComparable);
  if (comparison.varied_checks?.length) lines.push(lang === 'ko'
    ? '측정할 때마다 달라질 수 있는 항목(' + comparison.varied_checks.map(name).join(', ') + ')은 고쳐짐·새로 생김에 넣지 않았습니다. 점수 변화가 이 항목 때문일 수 있습니다.'
    : 'Items that vary between runs (' + comparison.varied_checks.map(name).join(', ') + ') are not counted as fixed or new. The score change may come from them.');
  if (comparison.regression) lines.push(t.worse);
  if (comparison.citations) {
    const c = comparison.citations;
    lines.push(lang === 'ko' ? `AI 답변 인용: ${c.before.cited}/${c.before.asked} → ${c.after.cited}/${c.after.asked} (새로 인용 ${c.gained.length}, 빠짐 ${c.lost.length})`
      : `AI answer citations: ${c.before.cited}/${c.before.asked} → ${c.after.cited}/${c.after.asked} (${c.gained.length} gained, ${c.lost.length} lost)`);
  }
  if (paths.md) lines.push(t.open + ': ' + paths.md);
  return lines.join('\n') + '\n';
}
