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

// The same sentence on several pages (a shared footer line, URL variants of one page) or under several checks
// (unsupported and unsourced) is one place to polish. Groups keep the first row, the pages it was found on and
// each check's reason.
export function aiPolishGroups(report) {
  const groups = new Map();
  for (const row of aiPolish(report)) {
    const key = row.quote ? 'q\u0000' + String(row.quote).replace(/\s+/gu, ' ').trim() : 'u\u0000' + row.unit_id + '\u0000' + row.url;
    const group = groups.get(key) ?? { row, urls: [], units: [] };
    if (!group.urls.includes(row.url)) group.urls.push(row.url);
    if (!group.units.some(unit => unit.unit_id === row.unit_id)) group.units.push({ unit_id: row.unit_id, reason: row.reason });
    groups.set(key, group);
  }
  return [...groups.values()];
}

export function aiSummaryLine(report, lang = 'en') {
  const rows = report.semantic_judgments ?? [];
  const dropped = report.semantic_summary?.quote_mismatch_units ?? 0;
  if (!rows.length && !dropped) return null;
  const groups = aiPolishGroups(report);
  const partialPages = new Set(groups.flatMap(group => group.urls)).size;
  const unknown = rows.filter(row => row.status === 'unknown' && row.reason !== 'quote_mismatch').length;
  if (!groups.length && !unknown && !dropped) return null;
  const ko = lang === 'ko';
  // Pages are named only when one sentence repeats across pages; otherwise 「N곳」 already says it.
  const spread = partialPages > groups.length ? (groups.length === 1 ? '(같은 문장이 ' + partialPages + '쪽에 있음)' : '(같은 문장이 겹쳐 모두 ' + partialPages + '쪽)') : '';
  const spreadEn = partialPages > groups.length ? ' (the same sentence is on ' + partialPages + ' pages in all)' : '';
  const parts = ko ? [groups.length && '다듬으면 좋은 곳 ' + groups.length + '곳' + spread, unknown && '확인 못 한 것 ' + unknown + '개',
    dropped && '인용 문장이 페이지에 없어 뺀 판정 ' + dropped + '개']
    : [groups.length && groups.length + ' worth polishing' + spreadEn, unknown && unknown + ' not determined',
      dropped && dropped + ' dropped because the quoted sentence is not on the page'];
  return (ko ? 'AI 내용 검사: ' : 'AI content review: ') + parts.filter(Boolean).join(' · ') +
    (ko ? '. 문제 목록에는 넣지 않았습니다. 문장과 이유는 ' + (groups.length ? 'fixes.md의 「다듬으면 좋은 곳」 절과 ' : '') + 'report.md의 「콘텐츠·AI 답변 검사 판정 근거」 절에 있습니다.'
      : '. Not counted as problems. The sentences and reasons are in ' + (groups.length ? 'fixes.md ("Worth polishing") and ' : '') + 'report.md ("Semantic judgments").');
}
