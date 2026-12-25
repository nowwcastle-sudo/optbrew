// One "problem" is one kind of check that failed. A check that fails on pages of different templates
// becomes several fix records (fix-1, fix-6, ...) so each can name its own source file; people count
// and read problems, so every screen groups the records here and uses the same order.
import { isHostSetting } from './fix-examples.mjs';
import { CHECK_CATALOG } from '../checks/index.mjs';
import { EVALUATION_UNITS } from '../judge.mjs';

// Which part of the audit a problem comes from. Only 'technical' problems count in the technical score and in
// the readiness verdict; AI content review ('content') and real-visitor speed data ('field') are listed with them.
export function problemSource(checkId) {
  if (EVALUATION_UNITS.includes(checkId)) return 'content';
  return CHECK_CATALOG[checkId]?.plane === 'plane3' ? 'field' : 'technical';
}

export const isUrgent = problem => problem.severity === 'P0' || problem.severity === 'P1';

export function problemsOf(report) {
  const byCheck = new Map();
  for (const fix of report.clusters ?? []) {
    const entry = byCheck.get(fix.check_id) ?? { ...fix, affected_urls: [], fixes: [], candidate_files: [] };
    if (String(fix.severity) < String(entry.severity)) entry.severity = fix.severity;
    entry.affected_urls = [...new Set([...entry.affected_urls, ...(fix.affected_urls ?? [])])];
    if (fix.missing_by_url) entry.missing_by_url = { ...entry.missing_by_url, ...fix.missing_by_url };
    entry.fixes.push(fix);
    for (const file of fix.fix_spec?.candidate_files ?? []) {
      if (!entry.candidate_files.some(known => known.path === file.path)) entry.candidate_files.push(file);
    }
    entry.roi_score = Math.max(entry.roi_score ?? 0, fix.roi_score ?? 0);
    byCheck.set(fix.check_id, entry);
  }
  // Within a severity, what the owner can fix in the pages comes before hosting settings.
  return [...byCheck.values()].sort((a, b) =>
    String(a.severity).localeCompare(String(b.severity)) || Number(isHostSetting(a.check_id, a)) - Number(isHostSetting(b.check_id, b)) ||
    b.affected_urls.length - a.affected_urls.length || (b.roi_score ?? 0) - (a.roi_score ?? 0));
}

const checkOf = key => String(key).split('|').at(-1);

// The comparison, counted in problems: fixed means no page has it any more; still open includes a problem
// that is gone from some pages but not all.
export function problemChanges(comparison) {
  const resolved = new Set((comparison.resolved_clusters ?? []).map(checkOf));
  const added = new Set((comparison.new_clusters ?? []).map(checkOf));
  const left = new Set((comparison.persisting_clusters ?? []).map(checkOf));
  const isNew = check => !resolved.has(check) && !left.has(check);
  return {
    fixed: [...resolved].filter(check => !left.has(check) && !added.has(check)),
    added: [...added].filter(isNew),
    left: [...new Set([...left, ...[...added].filter(check => !isNew(check))])],
  };
}
