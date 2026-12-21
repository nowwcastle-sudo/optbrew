import { createHash } from 'node:crypto';
import { compareReports } from '../diff.mjs';

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const ranks=new Map([['P0',3],['P1',2],['P2',1]]);
const rank = severity => ranks.get(severity) ?? 0;
const measured = report => Array.isArray(report?.comparison_measured) ? new Set(report.comparison_measured) : null;
function findings(report) {
  const rows = report?.comparison_findings;
  if (!Array.isArray(rows)) throw new Error('Report has no verified finding inventory');
  const map = new Map();
  for (const row of rows) {
    if(!row||typeof row!=='object')throw new Error('Invalid verified finding inventory');
    if (row.status !== 'fail' || !rank(row.severity) || typeof row.url !== 'string' || typeof row.check_id !== 'string') continue;
    const key = row.url+'|'+row.check_id;
    if (rank(row.severity) > rank(map.get(key))) map.set(key,row.severity);
  }
  return map;
}
function validTarget(settings, report) {
  return settings.site_url === report?.target?.url && settings.environment === report?.target?.class;
}
/** Only reports from the selected trusted observer are accepted by the calling runner. */
export function reportObservations({settings,before,after}) {
  if (!settings?.site_url || !validTarget(settings,before) || !validTarget(settings,after)) {
    throw new Error('Audit report is outside the bound target');
  }
  const reference = Date.parse(before.created_at), observed = Date.parse(after.created_at);
  if (typeof after.run_id !== 'string' || !after.run_id || after.run_id.length > 128 ||
      !Number.isFinite(reference) || !Number.isFinite(observed) || observed <= reference || before.run_id === after.run_id) {
    throw new Error('Audit observation must be distinct and newer than baseline');
  }
  const baseMeasured=measured(before), nextMeasured=measured(after);
  if (!baseMeasured || !before.comparison_profile) throw new Error('Baseline comparison coverage is unavailable');
  const keys=[...baseMeasured].filter(key => typeof key === 'string' && settings.checks.includes(key.slice(key.lastIndexOf('|')+1))).sort();
  if (!keys.length || keys.length > 100) throw new Error('No bounded selected baseline coverage');
  const old=findings(before), current=findings(after);
  const comparison=compareReports(before,after);
  const same=nextMeasured && after.comparison_profile && comparison.score_comparison==='comparable';
  const scope=hash([settings.site_url,settings.environment,before.comparison_profile,[...baseMeasured].sort()]);
  return keys.map(key=>{
    const check_id=key.slice(key.lastIndexOf('|')+1);
    const common={target:settings.target,environment:settings.environment,runner_id:settings.runner_id,
      check_id,finding_key:hash(key),scope,id:hash([after.run_id,key]),observed_at:new Date(observed).toISOString()};
    if (!same || !nextMeasured.has(key)) return {...common,measurement:'different_scope'};
    const severity=current.get(key);
    return rank(severity)>0 && rank(severity)>rank(old.get(key))
      ? {...common,measurement:'comparable',verdict:'regression',severity}
      : {...common,measurement:'comparable',verdict:'healthy'};
  });
}
