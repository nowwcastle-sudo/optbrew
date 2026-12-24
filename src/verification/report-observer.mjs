import { createHash } from 'node:crypto';
import { compareReports } from '../diff.mjs';
import { normalizeUrl } from '../crawl.mjs';
import { CHECK_CATALOG } from '../checks/index.mjs';
import { COMPARISON_PROFILE_VERSION } from '../evidence.mjs';

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const ranks = new Map([['P0',3],['P1',2],['P2',1]]);
const rank = severity => ranks.get(severity) ?? 0;
const measuredStatuses = new Set(['pass','fail','partial']);
const statuses = new Set([...measuredStatuses,'unknown','not_applicable']);
const knownCheck = value => typeof value === 'string' && Object.hasOwn(CHECK_CATALOG,value);
const validUrl = value => {
  try {
    const url = new URL(value);
    return typeof value === 'string' && ['http:','https:'].includes(url.protocol) &&
      !url.username && !url.password && !url.hash && normalizeUrl(value) === value;
  } catch { return false; }
};
function inventoryError() { return new Error('Invalid verified report inventory; rerun the audit to obtain explicit observations'); }
function validProfile(profile, urls, count) {
  return profile && profile.version === COMPARISON_PROFILE_VERSION &&
    ['direct','proxy','static_file'].includes(profile.method) &&
    typeof profile.lens === 'string' && typeof profile.engines === 'string' &&
    Number.isInteger(profile.rendered_pages) && profile.rendered_pages >= 0 && profile.rendered_pages <= urls.size &&
    Number.isInteger(profile.technical_measured) && profile.technical_measured >= 0 && profile.technical_measured <= count;
}
function keyFor(url, check, urls) {
  if (!validUrl(url) || !urls.has(url) || !knownCheck(check)) throw inventoryError();
  return url + '|' + check;
}
function parseKey(key, urls) {
  if (typeof key !== 'string') throw inventoryError();
  const delimiter = key.lastIndexOf('|');
  if (delimiter < 1 || keyFor(key.slice(0,delimiter),key.slice(delimiter+1),urls) !== key) throw inventoryError();
  return key;
}

/** Validate producer inventory before any report-based inference. Missing/legacy explicit
 * observations must be regenerated; absence of a failure is not proof of a pass. */
export function reportInventory(report) {
  const rawUrls = report?.normalized_urls;
  if (!Array.isArray(rawUrls) || !rawUrls.length || rawUrls.length > 100 || !rawUrls.every(validUrl)) throw inventoryError();
  const urls = new Set(rawUrls);
  if (urls.size !== rawUrls.length || !Array.isArray(report.comparison_measured) ||
      !Array.isArray(report.comparison_findings) || !Array.isArray(report.comparison_observations)) throw inventoryError();
  const measured = new Set();
  for (const raw of report.comparison_measured) {
    const key = parseKey(raw,urls);
    if (measured.has(key)) throw inventoryError();
    measured.add(key);
  }
  if (!validProfile(report.comparison_profile,urls,measured.size)) throw inventoryError();
  const observations = new Map();
  for (const row of report.comparison_observations) {
    if (!row || typeof row !== 'object' || Array.isArray(row) || !statuses.has(row.status) ||
        (row.status === 'fail' ? !rank(row.severity) : Object.hasOwn(row,'severity'))) throw inventoryError();
    const key = keyFor(row.url,row.check_id,urls);
    if (observations.has(key) || measured.has(key) !== measuredStatuses.has(row.status)) throw inventoryError();
    observations.set(key,row);
  }
  for (const key of measured) if (!observations.has(key)) throw inventoryError();
  const findings = new Map();
  for (const row of report.comparison_findings) {
    if (!row || typeof row !== 'object' || Array.isArray(row) || row.status !== 'fail' || !rank(row.severity)) throw inventoryError();
    const key = keyFor(row.url,row.check_id,urls);
    const observation = observations.get(key);
    if (!measured.has(key) || findings.has(key) || observation?.status !== 'fail' || observation.severity !== row.severity) throw inventoryError();
    findings.set(key,row.severity);
  }
  for (const [key,row] of observations) if (row.status === 'fail' && !findings.has(key)) throw inventoryError();
  return { measured, observations };
}

function validTarget(settings, report) {
  return settings.site_url === report?.target?.url && settings.environment === report?.target?.class;
}
export function selectedBaseline(settings, report) {
  if (!settings?.site_url || !validTarget(settings,report) ||
      typeof report.run_id !== 'string' || !report.run_id || report.run_id.length > 128 ||
      !Number.isFinite(Date.parse(report.created_at))) throw new Error('Unusable baseline report or incomplete selected baseline scope');
  const inventory = reportInventory(report);
  const selected = [...inventory.observations].filter(([key]) => settings.checks.includes(key.slice(key.lastIndexOf('|')+1)));
  if (!selected.length || selected.length > 100 || selected.some(([,row]) => !['pass','fail'].includes(row.status)) ||
      !settings.checks.every(check => selected.some(([,row]) => row.check_id === check))) {
    throw new Error('Incomplete selected baseline scope; rerun the audit to obtain explicit observations');
  }
  return { ...inventory, keys:selected.map(([key]) => key).sort() };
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
  const base=selectedBaseline(settings,before), next=reportInventory(after);
  const comparison=compareReports(before,after);
  const same=comparison.score_comparison==='comparable';
  const scope=hash([settings.site_url,settings.environment,before.comparison_profile,[...base.measured].sort()]);
  return base.keys.map(key=>{
    const check_id=key.slice(key.lastIndexOf('|')+1);
    const common={target:settings.target,environment:settings.environment,runner_id:settings.runner_id,
      check_id,finding_key:hash(key),scope,id:hash([after.run_id,key]),observed_at:new Date(observed).toISOString()};
    const current=next.observations.get(key);
    if (!same || !next.measured.has(key)) return {...common,measurement:'different_scope'};
    if (current?.status === 'partial') return {...common,measurement:'incomplete'};
    if (current?.status === 'pass') return {...common,measurement:'comparable',verdict:'healthy'};
    if (current?.status !== 'fail') return {...common,measurement:'incomplete'};
    const severity=current.severity;
    return rank(severity)>rank(base.observations.get(key)?.severity)
      ? {...common,measurement:'comparable',verdict:'regression',severity}
      : {...common,measurement:'comparable',verdict:'still_failing',severity};
  });
}
