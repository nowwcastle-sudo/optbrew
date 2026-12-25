// Rules that were often wrong without an AI second check. On the 8th-20th batches of unseen sites (2026-12-26, 445 rule
// findings judged by hand) these rules were wrong in 20% or more of at least five findings: whether two addresses are one
// page, whether a page is linked, whether a page is the owner's or a notice that moves on, whether a date or a drawn screen
// was read right. Without --ai nothing checks such a finding against the page, so it goes to the "check by eye" list
// instead of the list of fixes. A P0 finding (a page that does not open, a page kept out of search) stays a fix: hiding a
// real urgent problem costs more than a false alarm. With --ai the second check reads each finding against its page instead.
export const WEAK_RULES = Object.freeze({
  'title-present-unique': '13/50',
  'internal-links-healthy': '8/24',
  'http-status-ok': '3/13',
  'index-meta-noindex': '4/10',
  'render-content-loss': '2/7',
  'content-dates-present': '2/6',
});

export function demoteWeakRules(checks = [], anomalies = []) {
  const moved = [];
  const kept = checks.map(row => {
    if (row.status !== 'fail' || !(row.check_id in WEAK_RULES) || row.severity === 'P0') return row;
    moved.push({ ...row, status: 'unknown', review: true, review_note: 'weak_rule' });
    return { ...row, status: 'pass', reason: 'moved_to_review', severity: 'info', applicable: false,
      excluded_status: row.status, excluded_reason: row.reason ?? null };
  });
  return { checks: kept, anomalies: [...anomalies, ...moved], moved: moved.length };
}
