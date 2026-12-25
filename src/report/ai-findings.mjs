// What the AI content review (--ai) found for one problem: the sentence it quoted and why, so every report shows
// the reason right under the problem instead of only in the evidence tab.
export function aiEvidence(report, checkId) {
  return (report.semantic_judgments ?? []).filter(row => row.unit_id === checkId && row.status === 'fail');
}

const verdicts = {
  ko: { pass: '통과', fail: '고칠 곳 있음', partial: '일부 고칠 곳 있음' },
  en: { pass: 'Passed', fail: 'Needs fixing', partial: 'Partly needs fixing' },
};

export function verdictLabel(status, lang = 'en') {
  return (verdicts[lang] ?? verdicts.en)[status] ?? status;
}

// "AI가 찾은 문장: 「…」 (/page) · 이유: …"
export function evidenceLine(row, lang, page = row.url) {
  const ko = lang === 'ko';
  return (row.quote ? (ko ? 'AI가 찾은 문장: 「' + row.quote + '」' : 'Sentence the AI found: "' + row.quote + '"') + ' (' + page + ')'
    : (ko ? '페이지: ' : 'Page: ') + page) + (row.reason ? (ko ? ' · 이유: ' : ' · Why: ') + row.reason : '');
}
