import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { messages as en } from '../i18n/en.mjs';
import { messages as ko } from '../i18n/ko.mjs';

const dictionary = lang => lang === 'ko' ? ko : en;
// Entity syntax prevents Markdown parsing, including GFM autolinks and raw HTML.
const literal = value => String(value ?? '').replace(/\s+/gu, ' ')
  .replace(/[!-/:-@[-`{-~]/g, char => '&#' + char.charCodeAt(0) + ';');
function code(value) {
  const text = String(value ?? '').replace(/\s+/gu, ' ');
  const fence = '`'.repeat(1 + Math.max(0, ...(text.match(/`+/g) ?? []).map(run => run.length)));
  return fence + ' ' + text + ' ' + fence;
}
const finish = lines => lines.join('\n') + '\n';
const score = (plane, m) => plane?.score ?? m.unknown;
const rank = report => [...report.clusters].sort((a, b) => b.roi_score - a.roi_score);

export function renderCompareMarkdown(comparison, { lang } = {}) {
  const m = dictionary(lang);
  const lines = ['# ' + m.compare, '',
    '- ' + m.plane1_delta + ' · ' + (comparison.plane1_delta ?? m.unknown),
    '- ' + m.regression + ' · ' + (comparison.regression ? m.yes : m.no),
    '- ' + m.new_p0_count + ' · ' + comparison.new_p0_count,
    '- ' + m.new_p1_count + ' · ' + comparison.new_p1_count];
  if (comparison.score_comparison) lines.push('- ' + m.score_comparison + ' · ' +
    (m[comparison.score_comparison] ?? m.unknown));
  if (comparison.escalations?.length) lines.push('- ' + m.escalation_count + ' · ' + comparison.escalations.length);
  for (const key of ['common_urls', 'resolved_clusters', 'new_clusters', 'persisting_clusters']) {
    const rows = comparison[key];
    lines.push('', '## ' + m[key] + ' (' + rows.length + ')', '', ...rows.map(row => '- ' + literal(row)));
  }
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

export function renderReportMarkdown(report, { lang = report.target.lang } = {}) {
  const m = dictionary(lang);
  const lines = ['# ' + m.report, '', literal(report.target.url), '',
    '## ' + m.readiness + ' · ' + m[report.ship_readiness], ''];
  if (report.target.preview_source === 'static_files') lines.push(lang === 'ko' ? '정적 파일 진단: 합성 경로 및 상태. 실제 HTTP, 브라우저, CWV, 색인 및 전환 미검증.' : 'Static files only: synthetic route/status; live HTTP, browser, CWV, indexing and conversion unverified.', '');
  const handoff = report.sitebrew_handoff;
  if (handoff) {
    lines.push('## ' + m.sitebrew.heading, '');
    if (handoff.brandEntity?.name) lines.push('- ' + literal(handoff.brandEntity.name));
    lines.push('- ' + m.sitebrew.routes + ' · ' + handoff.route_count);
    for (const warning of handoff.warnings ?? []) lines.push('- ' + m.sitebrew[warning.code]);
    lines.push('');
  }
  lines.push(...customerPaths(report, lang), '## ' + m.planes, '', lang === 'ko' ? '점수는 측정된 진단 항목의 상태이며 매출·전환율·고객 만족도 점수가 아닙니다. 미확인 항목이 많을수록 판단 범위가 제한됩니다.' : 'Scores describe measured checks, not sales, conversion rates or customer satisfaction. Unknown checks limit the conclusions.', '');
  if (report.render?.lab_cwv) {
    const { lcp_ms, cls } = report.render.lab_cwv;
    const lcpGrade = lcp_ms == null ? m.unknown : lcp_ms <= 2500 ? m.grades.lcpGood : lcp_ms <= 4000 ? m.grades.lcpWarn : m.grades.lcpPoor;
    const clsGrade = cls == null ? m.unknown : cls <= 0.1 ? m.grades.clsGood : cls <= 0.25 ? m.grades.clsWarn : m.grades.clsPoor;
    lines.push('- **Lab CWV** · LCP ' + (lcp_ms == null ? m.unknown : Math.round(lcp_ms) + ' ms (' + literal(lcpGrade) + ')') +
      ' · CLS ' + (cls == null ? m.unknown : Number(cls).toFixed(2) + ' (' + literal(clsGrade) + ')'));
  }
  for (const [key, plane] of Object.entries(report.planes)) {
    lines.push('- **' + m[key] + '** · ' + score(plane, m) + ' · ' + m.coverage + ' ' + plane.coverage + '%');
    if (key === 'plane1_technical' && plane.failed > 0) {
      lines.push('  - ' + m.failed + ' ' + plane.failed + ' · ' + m.clusters + ' ' + report.clusters.length);
    } else if (key === 'plane2_semantic' && report.semantic_summary?.skipped_cluster_units) {
      const s = report.semantic_summary;
      lines.push('  - ' + literal(m.reasons.skipped_by_cluster) + ' (' + s.judged_pages + 'p / ' + s.skipped_cluster_pages + 'p, ' + s.skipped_cluster_units + ')');
    } else if (key === 'plane2_semantic' && plane.applicable > 0 && plane.unknown === plane.applicable) {
      lines.push('  - ' + literal(m.reasons.judge_disabled));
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
      const detail = cwv.status === 'unknown' ? literal(m.reasons[cwv.reason] ?? cwv.reason ?? m.unknown) :
        'LCP ' + (cwv.lcp_ms ?? m.unknown) + ' · INP ' + (cwv.inp_ms ?? m.unknown) + ' · CLS ' + (cwv.cls ?? m.unknown);
      lines.push('  - ' + literal(String(cwv.source).toUpperCase()) + ' · ' + detail);
    }
  }
  lines.push('', '## ' + m.clusters, '');
  for (const fix of rank(report)) {
    const urls = fix.affected_urls ?? [];
    const rest = urls.length - 3;
    const samples = urls.length ? ' · ' + urls.slice(0, 3).map(literal).join(', ') + (rest > 0 ? ' (+' + rest + ')' : '') : '';
    lines.push('- **' + m.severities[fix.severity] + '** · ' + code(fix.id) + ' · ' + code(fix.check_id) + ' · ' +
      literal(fix['summary_' + lang]) + ' (' + urls.length + ' · ' + m.affected + samples + ')');
  }
  if (report.sieve_anomalies.length) {
    lines.push('', '## ' + m.sieve, '');
    for (const row of report.sieve_anomalies) {
      const { field, observed, expected, rawChars, renderedChars } = row.evidence ?? {};
      let detail = '';
      if (field != null && observed != null && expected != null) detail = field + ': ' + observed + ' != ' + expected;
      else if (rawChars != null && renderedChars != null) detail = rawChars + ' -> ' + renderedChars;
      lines.push('- ' + literal(row.reason) + ' · ' + literal(row.url) + (detail ? ' · ' + literal(detail) : ''));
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
        literal(row.url) + (row.quote ? ' · ' + literal(row.quote) : '') + (row.reason ? ' · ' + literal(row.reason) : ''));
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
  for (const fix of rank(report)) {
    const spec = fix.fix_spec;
    const urls = fix.affected_urls ?? [];
    lines.push('### ' + code(fix.id) + ' · ' + code(fix.check_id) + ' · ' + literal(m.checks[fix.check_id]?.[0] ?? fix.check_id),
      '', literal(fix['summary_' + lang]), '',
      '- ' + m.severity + ' · ' + m.severities[fix.severity],
      '- ' + m.roi + ' · ' + fix.roi_score,
      '- ' + m.layer + ' · ' + literal(m.layers[spec.layer] ?? spec.layer),
      '- ' + m.affected + ' · ' + urls.length,
      '- ' + m.confidence + ' · ' + literal(m.confidences[spec.confidence] ?? spec.confidence ?? m.unknown),
      '- ' + m.verify + ' · ' + code(spec.verify_cmd));
    if (urls.length) {
      lines.push('- URL (' + urls.length + ')', ...urls.slice(0, 5).map(url => '  - ' + literal(url)));
      if (urls.length > 5) lines.push('  - ... (+' + (urls.length - 5) + ')');
    }
    if (spec.candidate_files.length) {
      lines.push('- ' + m.candidates, ...spec.candidate_files.map(({ path, line, confidence }) =>
        '  - ' + code(path + ':' + line) + ' · ' + literal(m.confidences[confidence] ?? confidence)));
    }
    lines.push('');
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
