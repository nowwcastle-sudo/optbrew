// AI content review (--ai) results that need work, shared by every report surface so each shows the same rows.
// semantic_judgments is already sorted fail → partial → pass; only the rows that are not a pass need fixing.
export function aiFindings(report) {
  return (report.semantic_judgments ?? []).filter(row => row.status === 'fail' || row.status === 'partial');
}

const verdicts = {
  ko: { pass: '통과', fail: '고칠 곳 있음', partial: '일부 고칠 곳 있음' },
  en: { pass: 'Passed', fail: 'Needs fixing', partial: 'Partly needs fixing' },
};

export function verdictLabel(status, lang = 'en') {
  return (verdicts[lang] ?? verdicts.en)[status] ?? status;
}

// One plain line per finding: check name, page, the sentence the AI quoted and why.
export function aiFindingLine(row, m, lang, page = row.url) {
  const ko = lang === 'ko';
  const name = m.checks[row.unit_id]?.[0] ?? row.unit_id;
  return name + ' (' + verdictLabel(row.status, lang) + ') — ' + page +
    (row.quote ? (ko ? ' · 문제 문장: 「' + row.quote + '」' : ' · Sentence: "' + row.quote + '"') : '') +
    (row.reason ? (ko ? ' · 이유: ' : ' · Why: ') + row.reason : '');
}

export function aiFindingsHeading(count, lang) {
  return lang === 'ko' ? 'AI 내용 검사에서 고칠 곳 ' + count + '건 (AI가 찾은 문장과 이유)'
    : 'AI content review: ' + count + ' to fix (the sentence the AI found and why)';
}
