// What the AI content review (--ai) found for one problem: the sentence it quoted and why, so every report shows
// the reason right under the problem instead of only in the evidence tab.
export function aiEvidence(report, checkId) {
  return (report.semantic_judgments ?? []).filter(row => row.unit_id === checkId && row.status === 'fail');
}

const verdicts = {
  ko: { pass: '통과', fail: '고칠 곳 있음', partial: '일부 고칠 곳 있음', unknown: '확인 못 함' },
  en: { pass: 'Passed', fail: 'Needs fixing', partial: 'Partly needs fixing', unknown: 'Not determined' },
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

// Verdicts that are not problems but still worth a look: "partial" (worth polishing) and "unknown" (no evidence either
// way). They are not in the problem list or any score, so the terminal names them in one line and fixes.md lists them.
export function aiPolish(report) {
  return (report.semantic_judgments ?? []).filter(row => row.status === 'partial');
}

export function aiSummaryLine(report, lang = 'en') {
  const rows = report.semantic_judgments ?? [];
  if (!rows.length) return null;
  const partial = rows.filter(row => row.status === 'partial').length;
  const unknown = rows.filter(row => row.status === 'unknown').length;
  if (!partial && !unknown) return null;
  const ko = lang === 'ko';
  const parts = ko ? [partial && '다듬으면 좋은 곳 ' + partial + '개', unknown && '확인 못 한 것 ' + unknown + '개']
    : [partial && partial + ' worth polishing', unknown && unknown + ' not determined'];
  return (ko ? 'AI 내용 검사: ' : 'AI content review: ') + parts.filter(Boolean).join(' · ') +
    (ko ? '. 문제 목록에는 넣지 않았습니다. 문장과 이유는 ' + (partial ? 'fixes.md의 「다듬으면 좋은 곳」 절과 ' : '') + 'report.md의 「콘텐츠·AI 답변 검사 판정 근거」 절에 있습니다.'
      : '. Not counted as problems. The sentences and reasons are in ' + (partial ? 'fixes.md ("Worth polishing") and ' : '') + 'report.md ("Semantic judgments").');
}
