import { messages as en } from '../i18n/en.mjs';
import { messages as ko } from '../i18n/ko.mjs';

// A short plain-text result for people who run the CLI in a terminal and never open a file.
export function renderTerminalSummary(report, { lang = 'en', paths = {} } = {}) {
  const m = lang === 'ko' ? ko : en;
  const t = lang === 'ko' ? {
    checked: n => '확인한 페이지 ' + n + '쪽', first: '먼저 볼 항목', none: '이번 검사 범위에서 고칠 항목이 없습니다.',
    pages: n => '영향 ' + n + '쪽', open: '자세한 보고서', semantic: '내용·AI 답변 검사는 아직 하지 않았습니다. 에이전트에서 $optbrew로 실행하면 함께 검사합니다.',
    excluded: n => '검색에서 일부러 뺀 것으로 보이는 페이지 ' + n + '쪽은 검색 검사에서 제외했습니다.',
  } : {
    checked: n => n + ' pages checked', first: 'Look at these first', none: 'No fixes were found within this audit scope.',
    pages: n => n + (n === 1 ? ' page' : ' pages'), open: 'Full report', semantic: 'Content and AI-answer checks did not run. Run $optbrew in an agent to include them.',
    excluded: n => n + ' pages that appear deliberately kept out of search were skipped by search checks.',
  };
  const lines = [m.readiness + ': ' + (m[report.ship_readiness] ?? report.ship_readiness) + ' · ' + t.checked(report.pages?.length ?? 0)];
  // One line per kind of problem: fix records of the same check are summed by distinct page.
  const byCheck = new Map();
  for (const fix of report.clusters ?? []) {
    const entry = byCheck.get(fix.check_id) ?? { ...fix, affected_urls: [] };
    if (String(fix.severity) < String(entry.severity)) entry.severity = fix.severity;
    entry.affected_urls = [...new Set([...entry.affected_urls, ...(fix.affected_urls ?? [])])];
    byCheck.set(fix.check_id, entry);
  }
  const fixes = [...byCheck.values()].sort((a, b) =>
    String(a.severity).localeCompare(String(b.severity)) || b.affected_urls.length - a.affected_urls.length);
  if (!fixes.length) lines.push(t.none);
  else {
    lines.push(t.first + ':');
    for (const [index, fix] of fixes.slice(0, 3).entries()) {
      lines.push('  ' + (index + 1) + '. [' + fix.severity + '] ' + (m.checks[fix.check_id]?.[0] ?? fix.check_id) + ' — ' +
        (lang === 'ko' ? fix.summary_ko : fix.summary_en) + ' (' + t.pages(fix.affected_urls.length) + ')');
    }
    if (fixes.length > 3) lines.push('  ... (+' + (fixes.length - 3) + ')');
  }
  if (report.search_exclusions?.length) lines.push(t.excluded(report.search_exclusions.length));
  const semantic = report.planes?.plane2_semantic;
  if (semantic && semantic.applicable > 0 && semantic.unknown === semantic.applicable) lines.push(t.semantic);
  if (paths.html) lines.push(t.open + ': ' + paths.html);
  return lines.join('\n') + '\n';
}
