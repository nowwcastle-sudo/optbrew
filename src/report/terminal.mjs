import { messages as en } from '../i18n/en.mjs';
import { messages as ko } from '../i18n/ko.mjs';
import { isAbsolute, relative } from 'node:path';
import { fixExample, hostNote, isHostSetting } from './fix-examples.mjs';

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
  const reason = String(failures[0].error ?? '').slice(0, 160);
  const all = failures.length >= (review.batches ?? failures.length);
  if (lang === 'ko') {
    return all ? 'AI 내용 검토가 모두 실패해 내용 점수가 없습니다(' + review.runner + ', 묶음 ' + failures.length + '개: ' + reason +
      '). 다시 실행하거나 --ai claude 처럼 다른 도구를 지정하세요.' :
      'AI 내용 검토 중 묶음 ' + failures.length + '/' + review.batches + '개가 실패해 그 쪽은 판정이 없습니다(' + reason + ').';
  }
  return all ? 'The AI content review failed for every batch, so there is no content score (' + review.runner + ', ' + failures.length +
    ' batches: ' + reason + '). Run again, or name another tool such as --ai claude.' :
    'The AI content review failed for ' + failures.length + ' of ' + review.batches + ' batches; their pages have no verdict (' + reason + ').';
}

// A short plain-text result for people who run the CLI in a terminal and never open a file.
export function renderTerminalSummary(report, { lang = 'en', paths: given = {}, cwd } = {}) {
  // Paths under the folder the command ran in are shown relative to it, so the printed commands stay short.
  const paths = cwd ? Object.fromEntries(Object.entries(given).map(([key, value]) => [key, shorten(value, cwd)])) : given;
  const m = lang === 'ko' ? ko : en;
  const t = lang === 'ko' ? {
    checked: n => '확인한 페이지 ' + n + '쪽', first: '먼저 볼 항목', none: '이번 검사 범위에서 고칠 항목이 없습니다.',
    pages: n => '영향 ' + n + '쪽', open: '자세한 보고서', semantic: '확인하지 않은 것: 지난 공지·날짜, 방문자 질문에 답하는지, AI 답변에 쓰일 내용인지. 가지고 있는 Claude Code·Codex 명령이나 ANTHROPIC_API_KEY로 함께 검사하려면 같은 명령 끝에 --ai auto를 붙이세요. 에이전트에서 $optbrew로 실행해도 됩니다.',
    recheck: (again, compare) => '고친 뒤 다시 검사: ' + again + '\n  나아졌는지 비교: ' + compare,
    example: '예', more: (n, file) => '  그 밖에 ' + n + '가지 더 있습니다. 전체 목록과 고칠 곳: ' + file,
    score: (s, c) => '기술 점수 ' + s + '/100' + (c < 100 ? ' (확인한 비율 ' + c + '%)' : ''),
    cite: url => 'AI 답변(ChatGPT·Claude·Gemini 류)이 이 사이트를 출처로 드는지 보려면: optbrew cite ' + url,
    excluded: n => '검색에서 일부러 뺀 것으로 보이는 페이지 ' + n + '쪽은 검색 검사에서 제외했습니다.',
    coverage: n => '긴급 문제는 없지만 확인하지 못한 항목이 많아(확인율 ' + n + '%) 판단을 보류했습니다. 보고서의 「확인 안 됨」 항목을 보세요.',
    thin: '시작 페이지에서 따라갈 링크를 찾지 못해 1쪽만 봤습니다. 대기 화면이거나 스크립트로만 이동하는 페이지일 수 있습니다. 주요 페이지 주소로 다시 검사하세요.',
  } : {
    checked: n => n + ' pages checked', first: 'Look at these first', none: 'No fixes were found within this audit scope.',
    pages: n => n + (n === 1 ? ' page' : ' pages'), open: 'Full report', semantic: 'Not checked: outdated notices and dates, whether pages answer visitor questions, whether content is usable in AI answers. To include them with the Claude Code or Codex command or ANTHROPIC_API_KEY you already have, add --ai auto to the same command, or run $optbrew in an agent.',
    recheck: (again, compare) => 'After fixing, check again: ' + again + '\n  See what improved: ' + compare,
    example: 'e.g.', more: (n, file) => '  ' + n + ' more. Full list and where to fix: ' + file,
    score: (s, c) => 'Technical score ' + s + '/100' + (c < 100 ? ' (' + c + '% checked)' : ''),
    cite: url => 'To see whether AI answers cite this site: optbrew cite ' + url,
    excluded: n => n + ' pages that appear deliberately kept out of search were skipped by search checks.',
    coverage: n => 'No urgent problem was found, but too much could not be checked (' + n + '% checked) to give a verdict. See the unchecked items in the report.',
    thin: 'No links to follow were found on the start page, so only 1 page was checked. It may be a waiting room or a script-only redirect. Check again with a main page address.',
  };
  const technicalPlane = report.planes?.plane1_technical;
  const lines = [m.readiness + ': ' + (m[report.ship_readiness] ?? report.ship_readiness) + ' · ' + t.checked(report.pages?.length ?? 0) +
    (technicalPlane?.score != null ? ' · ' + t.score(technicalPlane.score, technicalPlane.coverage ?? 100) : '')];
  const aiFailed = aiReviewFailureNote(report.ai_review, lang);
  if (aiFailed) lines.push('!! ' + aiFailed);
  if (report.site_platform) lines.push((lang === 'ko' ? '사이트 제작 도구: ' + report.site_platform.name_ko + ' (수정 위치를 이 도구의 관리자 화면 기준으로 안내합니다)'
    : 'Site builder: ' + report.site_platform.name_en + ' (fix locations refer to its admin screen)'));
  // One line per kind of problem: fix records of the same check are summed by distinct page.
  const byCheck = new Map();
  for (const fix of report.clusters ?? []) {
    const entry = byCheck.get(fix.check_id) ?? { ...fix, affected_urls: [] };
    if (String(fix.severity) < String(entry.severity)) entry.severity = fix.severity;
    entry.affected_urls = [...new Set([...entry.affected_urls, ...(fix.affected_urls ?? [])])];
    byCheck.set(fix.check_id, entry);
  }
  // Within a severity, what the owner can fix in the pages comes before hosting settings.
  const fixes = [...byCheck.values()].sort((a, b) =>
    String(a.severity).localeCompare(String(b.severity)) || Number(isHostSetting(a.check_id)) - Number(isHostSetting(b.check_id)) ||
    b.affected_urls.length - a.affected_urls.length);
  if (!fixes.length) lines.push(t.none);
  else {
    lines.push(t.first + ':');
    for (const [index, fix] of fixes.slice(0, 3).entries()) {
      lines.push('  ' + (index + 1) + '. [' + fix.severity + '] ' + (m.checks[fix.check_id]?.[0] ?? fix.check_id) + ' — ' +
        (lang === 'ko' ? fix.summary_ko : fix.summary_en) + ' (' + t.pages(fix.affected_urls.length) + ')');
      const steps = lang === 'ko' ? fix.platform_steps_ko : fix.platform_steps_en;
      if (steps) lines.push('     ' + steps);
      else if (isHostSetting(fix.check_id)) lines.push('     ' + hostNote(lang));
      else if (fixExample(fix.check_id, lang)) lines.push('     ' + t.example + ': ' + fixExample(fix.check_id, lang));
    }
    if (fixes.length > 3) lines.push(t.more(fixes.length - 3, paths.fixes ?? 'fixes.md'));
  }
  const technical = report.planes?.plane1_technical;
  if (report.ship_readiness === 'blocked' && !report.p0_fail_count && technical?.coverage < 80) lines.push(t.coverage(technical.coverage));
  if (report.search_exclusions?.length) lines.push(t.excluded(report.search_exclusions.length));
  if ((report.pages?.length ?? 0) === 1 && ['audit', 'pulse', 'ci'].includes(report.mode)) lines.push(t.thin);
  const semantic = report.planes?.plane2_semantic;
  if (!report.ai_review && semantic && semantic.applicable > 0 && semantic.unknown === semantic.applicable) lines.push(t.semantic);
  if (fixes.length && paths.json && report.target?.url && report.mode && report.target.preview_source !== 'static_files') {
    const quote = value => /^[\w./:@%+=,-]+$/.test(value) ? value : "'" + String(value).replaceAll("'", "'\\''") + "'";
    // before → before-after → before-after-2: a recheck of a recheck does not grow the name.
    const runDir = paths.json.replace(/[\\/]report\.json$/, '');
    const again = /^(.*-after)(?:-(\d+))?$/.exec(runDir);
    const afterDir = again ? again[1] + '-' + (Number(again[2] ?? 1) + 1) : runDir + '-after';
    lines.push(t.recheck('optbrew ' + report.mode + ' ' + quote(report.target.url) + ' --pages ' + (report.pages?.length ?? 0) +
      (report.target.lang ? ' --lang ' + report.target.lang : '') + ' --fresh --out ' + quote(afterDir),
      'optbrew compare --before ' + quote(paths.json) + ' --after ' + quote(afterDir + '/report.json') + ' --out ' + quote(afterDir + '-compare')));
  }
  if (report.mode !== 'preview' && report.target?.url && !report.target.preview_source) lines.push(t.cite(report.target.url));
  if (paths.html) lines.push(t.open + ': ' + paths.html);
  if (paths.pdf) lines.push('PDF: ' + paths.pdf);
  else if (paths.pdf_reason) lines.push(lang === 'ko' ? 'PDF를 만들지 못했습니다(' + paths.pdf_reason + '). Chrome이나 Edge가 있는지 확인하세요.' :
    'Could not make the PDF (' + paths.pdf_reason + '). Check that Chrome or Edge is installed.');
  return lines.join('\n') + '\n';
}

// Plain-language result of `optbrew compare`: what was fixed, what is new and what remains, by kind of problem.
export function renderCompareTerminalSummary(comparison, { lang = 'en', paths = {} } = {}) {
  const m = lang === 'ko' ? ko : en;
  const name = row => m.checks[String(row).split('|').at(-1)]?.[0] ?? String(row).split('|').at(-1);
  const kinds = rows => { const counts = new Map(); for (const row of rows ?? []) counts.set(name(row), (counts.get(name(row)) ?? 0) + 1);
    return [...counts].map(([label, n]) => n > 1 ? label + ' ×' + n : label); };
  const t = lang === 'ko' ? {
    fixed: '고쳐진 것', added: '새로 생긴 것', left: '남은 것', none: '없음',
    notComparable: '두 검사의 범위나 조건이 달라 점수는 비교하지 않았습니다. 같은 주소·같은 쪽수로 다시 검사하세요.',
    worse: '나빠진 항목이 있습니다. 새로 생긴 것부터 확인하세요.', open: '자세한 비교',
  } : {
    fixed: 'Fixed', added: 'New', left: 'Still open', none: 'none',
    notComparable: 'The two runs differ in scope or conditions, so scores were not compared. Rerun with the same address and page count.',
    worse: 'Something got worse. Check the new items first.', open: 'Full comparison',
  };
  const line = (label, rows) => {
    const list = kinds(rows);
    return label + ' ' + (rows?.length ?? 0) + (list.length ? ': ' + list.slice(0, 4).join(', ') + (list.length > 4 ? ' ...' : '') : '');
  };
  const lines = [line(t.fixed, comparison.resolved_clusters), line(t.added, comparison.new_clusters), line(t.left, comparison.persisting_clusters)];
  if (comparison.score_comparison && comparison.score_comparison !== 'comparable') lines.push(t.notComparable);
  if (comparison.regression) lines.push(t.worse);
  if (comparison.citations) {
    const c = comparison.citations;
    lines.push(lang === 'ko' ? `AI 답변 인용: ${c.before.cited}/${c.before.asked} → ${c.after.cited}/${c.after.asked} (새로 인용 ${c.gained.length}, 빠짐 ${c.lost.length})`
      : `AI answer citations: ${c.before.cited}/${c.before.asked} → ${c.after.cited}/${c.after.asked} (${c.gained.length} gained, ${c.lost.length} lost)`);
  }
  if (paths.md) lines.push(t.open + ': ' + paths.md);
  return lines.join('\n') + '\n';
}
