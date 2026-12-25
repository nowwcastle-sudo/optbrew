import { mkdir, writeFile } from 'node:fs/promises';
import { fixExample, hostNote, isHostSetting } from './fix-examples.mjs';
import { join } from 'node:path';
import { messages as en } from '../i18n/en.mjs';
import { messages as ko } from '../i18n/ko.mjs';
import { aiReviewFailureNote } from './terminal.mjs';

const dictionary = lang => lang === 'ko' ? ko : en;
// Backslash escapes keep Markdown syntax and raw HTML inert while the text stays readable in a plain
// editor. Entities remain only where a GFM autolink (scheme, www., e-mail) would otherwise form.
const literal = value => String(value ?? '').replace(/\s+/gu, ' ')
  .replace(/[\\`*_{}\[\]()<>#+!|~&"]/g, char => '\\' + char)
  .replace(/:(?=\/\/)/g, '&#58;').replace(/(^|[^\p{L}\p{N}])(www)\./giu, '$1$2&#46;').replace(/@/g, '&#64;');
function code(value) {
  const text = String(value ?? '').replace(/\s+/gu, ' ');
  const fence = '`'.repeat(1 + Math.max(0, ...(text.match(/`+/g) ?? []).map(run => run.length)));
  return fence + ' ' + text + ' ' + fence;
}
const finish = lines => lines.join('\n') + '\n';
const score = (plane, m) => plane?.score ?? m.unknown;
const rank = report => [...report.clusters].sort((a, b) => b.roi_score - a.roi_score);
const knownText = (map, key) => Object.hasOwn(map ?? {}, key) ? map[key] : literal(key);
function route(value, report) {
  try {
    const url = new URL(value);
    if (report.target.preview_source === 'static_files' && ['static-preview.invalid','127.0.0.1','localhost'].includes(url.hostname))
      return code(url.pathname);
    // Keep unsafe or unexpected URLs in the existing literal encoder.
    if (/^https?:$/.test(url.protocol) && !url.username && !url.password && !/[<>\[\]!`"\s]/u.test(value)) return code(value);
  } catch {}
  return literal(value);
}
function groupedFindings(report) {
  const groups = new Map();
  for (const fix of rank(report)) {
    const key = JSON.stringify([fix.check_id,fix.severity]);
    const group = groups.get(key) ?? [];
    group.push(fix);
    groups.set(key, group);
  }
  return [...groups.values()];
}
const checkTitle = (fix,m) => Object.hasOwn(m.checks,fix.check_id) ? m.checks[fix.check_id][0] : literal(fix.check_id);
// A report may be supplied by the caller, so do not trust a summary unless it exactly matches our dictionary.
const checkSummary = (fix,m,lang) => Object.hasOwn(m.checks,fix.check_id) && fix['summary_'+lang] === m.checks[fix.check_id][1]
  ? m.checks[fix.check_id][1] : literal(fix['summary_'+lang]);
function pageMap(report,lang) {
  if (!report.pages?.length) return [];
  const ko = lang === 'ko';
  return ['## ' + (ko ? '페이지 번호와 주소 대조표' : 'Page number and address map'), '',
    ko ? '같은 폴더의 공유용 evidence.html에 표시되는 페이지 번호와 일치합니다. 이 표에는 비공개 주소가 포함될 수 있습니다.' :
    'These page numbers match evidence.html from this same audit folder. This private map can contain site addresses.', '',
    ...report.pages.map((page,i) => '- ' + (ko?'페이지 ':'Page ') + (i+1) + ' — ' + route(page.url,report)), ''];
}
function scoreExplanation(lang) {
  return lang === 'ko'
    ? '검사 점수는 확인한 규칙에 대한 100점 만점의 가중 점수입니다. 확인 범위는 검사 대상 중 평가한 항목의 비율입니다. 둘 다 고객 비율, 매출, 전환율이 아닙니다.'
    : 'Scores describe measured checks, not sales, conversion rates or customer satisfaction. The diagnostic score is a weighted score out of 100; coverage is the percentage of applicable checks assessed, not a customer percentage.';
}
const ownerBusinessNote = lang => lang === 'ko'
  ? '실제 문의·예약·주문·매출 성과는 이 진단 점수로 알 수 없습니다. 운영 기록을 별도로 확인해야 합니다.'
  : 'Actual inquiries, bookings, orders and sales are not established by the audit score. Review verified business records separately.';


function citationLines(c, lang) {
  const ko = lang === 'ko';
  const lines = ['## ' + (ko ? 'AI 답변 인용 변화' : 'AI answer citations'), '',
    (ko ? '- 수정 전 · ' : '- Before · ') + c.before.cited + '/' + c.before.asked,
    (ko ? '- 수정 후 · ' : '- After · ') + c.after.cited + '/' + c.after.asked];
  for (const row of c.gained) lines.push((ko ? '- 새로 인용됨 · ' : '- Newly cited · ') + literal(row.question));
  for (const row of c.lost) lines.push((ko ? '- 인용이 빠짐 · ' : '- No longer cited · ') + literal(row.question));
  lines.push('', ko ? 'AI 답변은 물을 때마다 달라질 수 있습니다. 한 번의 변화보다 여러 번 확인한 흐름으로 판단하세요.' : 'AI answers vary between runs. Judge by the trend over several checks, not one change.');
  return lines;
}

export function renderCompareMarkdown(comparison, { lang } = {}) {
  const m = dictionary(lang);
  const lines = ['# ' + m.compare, '',
    '- ' + m.plane1_delta + ' · ' + (comparison.plane1_delta == null ? m.unknown :
      (comparison.plane1_before != null ? comparison.plane1_before + ' → ' + comparison.plane1_after + ' (' : '') +
      (comparison.plane1_delta > 0 ? '+' : '') + comparison.plane1_delta + (comparison.plane1_before != null ? ')' : '')),
    '- ' + m.regression + ' · ' + (comparison.regression ? m.yes : m.no),
    '- ' + m.new_p0_count + ' · ' + comparison.new_p0_count,
    '- ' + m.new_p1_count + ' · ' + comparison.new_p1_count];
  if (comparison.score_comparison) lines.push('- ' + m.score_comparison + ' · ' +
    (m[comparison.score_comparison] ?? m.unknown));
  if (comparison.escalations?.length) lines.push('- ' + m.escalation_count + ' · ' + comparison.escalations.length);
  // Name each finding by its kind of problem, counted over page groups; the group ids stay in compare.json.
  const findings = rows => {
    const counts = new Map();
    for (const row of rows) {
      const [, check] = String(row).split('|');
      // Names from the dictionary are our own text; anything else is escaped.
      const label = check && m.checks?.[check] ? m.checks[check][0] : literal(check ?? row);
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    return [...counts].map(([label, n]) => '- ' + label + (n > 1 ? ' ×' + n : ''));
  };
  const url = value => /^https?:\/\/[^\s<>`"\[\]!]+$/.test(String(value)) ? code(value) : literal(value);
  for (const key of ['resolved_clusters', 'new_clusters', 'persisting_clusters', 'common_urls']) {
    const rows = comparison[key];
    lines.push('', '## ' + m[key] + ' (' + rows.length + ')', '', ...(key === 'common_urls' ? rows.map(row => '- ' + url(row)) : findings(rows)));
  }
  if (comparison.citations) lines.push('', ...citationLines(comparison.citations, lang));
  return finish(lines);
}

function customerPaths(report, lang) {
  const links = report.private_broken_links ?? [];
  if (!links.length) return [];
  const ko = lang === 'ko';
  const staticFiles = report.target.preview_source === 'static_files';
  const lines = ['## ' + (ko ? '고객 행동 경로 확인' : 'Check customer action paths'), '',
    ko ? '고객의 주요 행동과 관련 있는 링크라면 기술 점수와 별도로 먼저 확인하세요. 실제 문의·결제 실패나 매출 손실은 확인되지 않았습니다.' :
      'If a broken link affects a key customer task, check it regardless of its technical score. Actual inquiry/payment failures and lost sales are not established.', ''];
  for (const group of links.slice(0, 10)) {
    const status = staticFiles ? (ko ? '파일 확인 결과 ' : 'File resolution ') : 'HTTP ';
    lines.push('- ' + code(group.destination_path) + ' (' + status + group.status + ')');
    for (const source of group.sources.slice(0, 5)) {
      lines.push('  - ' + code(source.page_path) + (source.labels.length ? ' — ' + source.labels.map(code).join(' / ') : ''));
    }
    if (group.source_count > 5) lines.push('  - ... (+' + (group.source_count - 5) + ')');
  }
  return [...lines, ''];
}

function readinessLine(state, lang) {
  const ko = { ready: '이번에 본 페이지는 기술 기준을 모두 충족했습니다.', needs_work: '고치면 좋은 항목이 있습니다. 아래 목록의 위쪽부터 보세요. 할 일 목록은 fixes.md에 있습니다.',
    blocked: '검색 노출을 막을 수 있는 긴급 문제(P0)가 있거나, 확인하지 못한 항목이 많아 판단을 보류했습니다. 긴급 항목부터 보세요.' };
  const en = { ready: 'The checked pages meet the technical criteria.', needs_work: 'Some items are worth fixing. Start at the top of the list below; the to-do list is fixes.md.',
    blocked: 'An urgent problem (P0) can keep pages out of search, or too much was unchecked to judge. Start with the urgent items.' };
  return (lang === 'ko' ? ko : en)[state] ?? '';
}

export function renderReportMarkdown(report, { lang = report.target.lang } = {}) {
  const m = dictionary(lang);
  const staticFiles = report.target.preview_source === 'static_files';
  const groups = groupedFindings(report);
  const lines = ['# ' + m.report, '', staticFiles ? (lang === 'ko' ? '로컬 정적 빌드 (실제 사이트 주소 아님)' : 'Local static build (not a live website address)') : route(report.target.url,report), '', ownerBusinessNote(lang), '',
    '## ' + m.readiness + ' · ' + m[report.ship_readiness], '', readinessLine(report.ship_readiness, lang), ''];
  if (report.target.preview_source === 'static_files') lines.push(lang === 'ko' ? '로컬 파일만 검사했습니다. 경로·상태는 파일 검사 결과입니다. 실제 접속, 화면 동작, 속도, 검색 노출 및 전환은 미확인입니다.' : 'Static files only: synthetic route/status; live HTTP, browser, CWV, indexing and conversion unverified.', '');
  const handoff = report.sitebrew_handoff;
  if (handoff) {
    lines.push('## ' + m.sitebrew.heading, '');
    if (handoff.brandEntity?.name) lines.push('- ' + literal(handoff.brandEntity.name));
    lines.push('- ' + m.sitebrew.routes + ' · ' + handoff.route_count);
    for (const warning of handoff.warnings ?? []) lines.push('- ' + m.sitebrew[warning.code]);
    lines.push('');
  }
  lines.push(...customerPaths(report, lang), '## ' + (lang === 'ko' ? '확인된 문제 유형' : 'Confirmed finding types'), '',
    lang === 'ko' ? '링크 오류는 고객 이동 경로, 메타 설명은 검색 결과 안내를 확인하는 검사입니다. 같은 기술 등급이어도 사업 영향은 다릅니다. 같은 검사 유형으로 묶었으며 원인이 같다는 뜻은 아닙니다.' :
    'Link checks concern navigation; description checks concern search-result information. The same technical severity does not establish equal business impact. Grouped by check type, not assumed to share a root cause.', '');
  for (const group of groups) {
    const first=group[0];
    const affected=new Set(group.flatMap(fix=>fix.affected_urls??[])).size;
    lines.push('- **' + checkTitle(first,m) + '** — ' + m.severities[first.severity] + ' (' + (lang==='ko' ? m.affected + ' ' + affected + '개' : affected + ' affected pages') + ')');
  }
  if (!groups.length) lines.push(m.noFindings);
  lines.push('', '## ' + m.planes, '', scoreExplanation(lang), '');
  if (report.render?.lab_cwv) {
    const { lcp_ms, cls } = report.render.lab_cwv;
    const lcpGrade = lcp_ms == null ? m.unknown : lcp_ms <= 2500 ? m.grades.lcpGood : lcp_ms <= 4000 ? m.grades.lcpWarn : m.grades.lcpPoor;
    const clsGrade = cls == null ? m.unknown : cls <= 0.1 ? m.grades.clsGood : cls <= 0.25 ? m.grades.clsWarn : m.grades.clsPoor;
    lines.push('- **Lab CWV** · LCP ' + (lcp_ms == null ? m.unknown : Math.round(lcp_ms) + ' ms (' + literal(lcpGrade) + ')') +
      ' · CLS ' + (cls == null ? m.unknown : Number(cls).toFixed(2) + ' (' + literal(clsGrade) + ')'));
  }
  for (const [key, plane] of Object.entries(report.planes)) {
    lines.push('- **' + m[key] + '** — ' +
      (lang === 'ko' ? '진단 점수 ' : 'Diagnostic score ') + (plane.score == null ? m.unknown : plane.score+'/100') +
      ' · ' + m.coverage + ' ' + plane.coverage + '% (' + (Math.max(0, (plane.applicable??0)-(plane.unknown??0))) + '/' + (plane.applicable??0) +
      (lang==='ko' ? '개 검사)' : ' checks assessed)'));
    if (key === 'plane1_technical' && plane.failed > 0) {
      lines.push('  - ' + m.failed + ' ' + plane.failed + ' · ' + m.clusters + ' ' + report.clusters.length);
    } else if (key === 'plane2_semantic' && aiReviewFailureNote(report.ai_review, lang)) {
      lines.push('  - **' + literal(aiReviewFailureNote(report.ai_review, lang)) + '**');
    } else if (key === 'plane2_semantic' && report.semantic_summary?.skipped_cluster_units) {
      const s = report.semantic_summary;
      lines.push('  - ' + m.reasons.skipped_by_cluster + ' (' + s.judged_pages + 'p / ' + s.skipped_cluster_pages + 'p, ' + s.skipped_cluster_units + ')');
    } else if (key === 'plane2_semantic' && plane.applicable > 0 && plane.unknown === plane.applicable) {
      lines.push('  - ' + m.reasons.judge_disabled);
    }
  }
  if (report.field_telemetry) {
    const { cwv, owner_exports = [] } = report.field_telemetry;
    for (const item of owner_exports.filter(row => row.status === 'pass')) {
      lines.push('  - ' + literal(String(item.source).toUpperCase()) + ' · ' + literal(item.from + ' ~ ' + item.to) +
        ' · ' + m.clicks + ' ' + item.clicks + ' · ' + m.impressions + ' ' + item.impressions +
        ' · ' + m.ctr + ' ' + (item.ctr * 100).toFixed(1) + '%');
    }
    if (cwv) {
      const detail = cwv.status === 'unknown' ? knownText(m.reasons,cwv.reason??'unknown') :
        'LCP ' + (cwv.lcp_ms ?? m.unknown) + ' · INP ' + (cwv.inp_ms ?? m.unknown) + ' · CLS ' + (cwv.cls ?? m.unknown);
      lines.push('  - ' + (['crux/psi','crux','psi'].includes(String(cwv.source).toLowerCase()) ? (lang==='ko'?'실제 방문자 속도 자료':'Real-user speed data (CrUX/PSI)') : literal(String(cwv.source).toUpperCase())) + ' · ' + detail);
    }
  }
  lines.push('', '## ' + m.clusters, '');
  for (const group of groups) {
    const first=group[0];
    if (group.length > 1) lines.push('- **' + m.severities[first.severity] + '** — ' + checkTitle(first,m) + ' — ' + checkSummary(first,m,lang) +
      ' (' + group.length + (lang==='ko' ? '개 수정 항목)' : ' fix records)'));
    for (const fix of group) {
      const urls=fix.affected_urls??[];
      const rest=urls.length-3;
      const samples=urls.length ? ' · ' + urls.slice(0,3).map(url=>route(url,report)).join(', ') + (rest>0?' (+'+rest+')':'') : '';
      lines.push((group.length>1?'  - ':'- **'+m.severities[fix.severity]+'** · ') + code(fix.id) + ' · ' + code(fix.check_id) +
        (group.length>1?'':' · '+checkSummary(fix,m,lang)) + ' (' + urls.length + ' ' + m.affected + samples + ')');
    }
  }
  const exclusions = report.search_exclusions ?? [];
  if (exclusions.length) {
    lines.push('', '## ' + m.searchExclusions + ' (' + exclusions.length + ')', '', m.searchExclusionsIntro, '',
      ...exclusions.slice(0, 10).map(url => '- ' + route(url, report)), ...(exclusions.length > 10 ? ['- ... (+' + (exclusions.length - 10) + ')'] : []));
  }
  lines.push('', ...pageMap(report,lang));
  if (report.sieve_anomalies.length) {
    lines.push('', '## ' + m.sieve, '');
    for (const row of report.sieve_anomalies) {
      const { field, observed, expected, rawChars, renderedChars } = row.evidence ?? {};
      let detail = '';
      if (field != null && observed != null && expected != null) detail = field + ': ' + observed + ' != ' + expected;
      else if (rawChars != null && renderedChars != null) detail = rawChars + ' -> ' + renderedChars;
      lines.push('- ' + knownText(m.reasons,row.reason) + ' · ' + route(row.url,report) + (detail ? ' · ' + literal(detail) : ''));
    }
  }
  if (report.competitor) {
    const other = report.competitor;
    lines.push('', '## ' + m.competitor, '', literal(other.url), '',
      '- ' + m[other.status] + (other.reason ? ' · ' + literal(m.reasons[other.reason] ?? other.reason) : ''));
    if (other.status === 'ok') {
      lines.push('- ' + m.primary + ' · ' + score(report.planes.plane1_technical, m),
        '- ' + m.competitor + ' · ' + score(other.planes?.plane1_technical, m),
        '- ' + m.competitorDelta + ' · ' + (other.gaps?.plane1_delta ?? m.unknown));
    }
  }
  if (report.semantic_judgments?.length) {
    lines.push('', '## ' + m.semanticJudgments, '');
    const notables = report.semantic_judgments.filter(row => row.status !== 'pass');
    const sample = notables.length ? notables : report.semantic_judgments.slice(0, 12);
    for (const row of sample) {
      lines.push('- **' + literal(m[row.status] ?? row.status) + '** · ' + code(row.unit_id) + ' · ' +
        route(row.url,report) + (row.quote ? ' · ' + literal(row.quote) : '') + (row.reason ? ' · ' + literal(row.reason) : ''));
    }
    const passedCount = report.semantic_judgments.filter(row => row.status === 'pass').length;
    if (notables.length && passedCount) lines.push('- ' + m.passed + ' · ' + passedCount);
  }
  if (report.suggested_config) {
    lines.push('', '## ' + m.suggestedConfig, '');
    if (report.suggested_config.url) lines.push('- URL · ' + literal(report.suggested_config.url));
    for (const [key, value] of Object.entries(report.suggested_config.inferred_facts ?? {})) {
      lines.push('- ' + literal(key) + ' · ' + literal(value));
    }
    for (const q of report.suggested_config.questions ?? []) {
      lines.push('- ? · ' + literal(q));
    }
  }
  if (report.diff) lines.push('', renderCompareMarkdown(report.diff, { lang }).trimEnd().replace(/^#/gm, '##'));
  return finish(lines);
}

export function renderFixesMarkdown(report, { lang = report.target.lang } = {}) {
  const m = dictionary(lang);
  const lines = ['# ' + m.fixes, '', ...customerPaths(report, lang), '## ' + m.clusters, ''];
  for (const group of groupedFindings(report)) {
    const first=group[0];
    if (group.length>1) lines.push('### '+checkTitle(first,m)+' — '+m.severities[first.severity], '',
      checkSummary(first,m,lang),'',lang==='ko' ? '같은 검사 유형입니다. 아래 수정 번호와 검증 방법은 각각 유지됩니다.' :
      'Same check type; each fix ID and verification method is retained.', '');
    for (const fix of group) {
    const spec = fix.fix_spec;
    const urls = fix.affected_urls ?? [];
    lines.push((group.length>1?'#### ':'### ') + code(fix.id) + ' · ' + code(fix.check_id) + (group.length>1?'':' · '+checkTitle(fix,m)),
      '',...(group.length>1?[]:[checkSummary(fix,m,lang),'']),
      '- ' + (lang==='ko'?'기술 등급 (사업 영향 아님)':'Technical severity (not business impact)') + ' · ' + m.severities[fix.severity],
      '- ' + m.roi + ' · ' + fix.roi_score,
      '- ' + m.layer + ' · ' + knownText(m.layers,spec.layer),
      '- ' + m.affected + ' · ' + urls.length,
      '- ' + (lang==='ko'?'수정 위치 근거':'Evidence for fix location') + ' · ' + knownText(m.confidences,spec.confidence??'unknown'),
      '- ' + m.verify + ' · ' + code(spec.verify_cmd));
    if (urls.length) {
      lines.push('- URL (' + urls.length + ')', ...urls.slice(0, 5).map(url => '  - ' + route(url,report)));
      if (urls.length > 5) lines.push('  - ... (+' + (urls.length - 5) + ')');
    }
    const steps = lang === 'ko' ? fix.platform_steps_ko : fix.platform_steps_en;
    if (steps) lines.push('- ' + (lang === 'ko' ? report.site_platform.name_ko + '에서 고치는 곳' : 'Where to fix in ' + report.site_platform.name_en) + ' · ' + steps);
    else if (isHostSetting(fix.check_id)) lines.push('- ' + (lang === 'ko' ? '고치는 곳' : 'Where to fix') + ' · ' + hostNote(lang));
    else if (fixExample(fix.check_id, lang)) lines.push('- ' + (lang === 'ko' ? '고치는 법 (예시)' : 'How to fix (example)') + ' · ' + code(fixExample(fix.check_id, lang)));
    if (spec.candidate_files.length) {
      lines.push('- ' + m.candidates, ...spec.candidate_files.map(({ path, line, confidence }) =>
        '  - ' + code(path + ':' + line) + ' · ' + knownText(m.confidences,confidence)));
    }
    lines.push('');
    }
  }
  if (!report.clusters.length) lines.push(m.noFindings);
  return finish(lines);
}

async function writeMarkdown(outDir, name, content) {
  await mkdir(outDir, { recursive: true });
  const file = join(outDir, name);
  await writeFile(file, content, 'utf8');
  return file;
}

export const writeReportMarkdown = (outDir, report, options) =>
  writeMarkdown(outDir, 'report.md', renderReportMarkdown(report, options));
export const writeFixesMarkdown = (outDir, report, options) =>
  writeMarkdown(outDir, 'fixes.md', renderFixesMarkdown(report, options));
export const writeCompareMarkdown = (outDir, comparison, options) =>
  writeMarkdown(outDir, 'compare.md', renderCompareMarkdown(comparison, options));
