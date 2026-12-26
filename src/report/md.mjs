import { mkdir, writeFile } from 'node:fs/promises';
import { fixExample, fixFile, placeNote } from './fix-examples.mjs';
import { isUrgent, problemChanges, problemSource, problemsOf } from './problems.mjs';
import { compareGateNote, entryGateNote, gateNextSteps, gateStatus, ifFixedNote, outsideScoreNote, partialRunNote, readinessText } from './gate-note.mjs';
import { aiEvidence, aiPolishGroups, verdictLabel } from './ai-findings.mjs';
import { join } from 'node:path';
import { messages as en } from '../i18n/en.mjs';
import { messages as ko } from '../i18n/ko.mjs';
import { aiReviewFailureNote, renderSkippedNote } from './terminal.mjs';

const dictionary = lang => lang === 'ko' ? ko : en;
// Backslash escapes keep Markdown syntax and raw HTML inert while the text stays readable in a plain
// editor. Entities remain only where a GFM autolink (scheme, www., e-mail) would otherwise form.
const literal = value => String(value ?? '').replace(/\s+/gu, ' ')
  .replace(/[\\`*_{}\[\]()<>#+!|~&"]/g, char => '\\' + char)
  .replace(/:(?=\/\/)/g, '&#58;').replace(/(^|[^\p{L}\p{N}])(www)\./giu, '$1$2&#46;').replace(/@/g, '&#64;');
function code(value) {
  const text = String(value ?? '').replace(/\s+/gu, ' ');
  const fence = '`'.repeat(1 + Math.max(0, ...(text.match(/`+/g) ?? []).map(run => run.length)));
  // Pad only when the text starts or ends with a backtick; otherwise the spaces show in plain-text readers.
  const pad = /^`|`$/.test(text) ? ' ' : '';
  return fence + pad + text + pad + fence;
}
const finish = lines => lines.join('\n') + '\n';
const score = (plane, m) => plane?.score ?? m.unknown;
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
  const lines = ['# ' + m.compare, '', ...(compareGateNote(comparison, lang) ? ['> **' + compareGateNote(comparison, lang) + '**', ''] : []),
    '- ' + m.plane1_delta + ' · ' + (comparison.score_comparison && comparison.score_comparison !== 'comparable'
      ? (lang === 'ko' ? '비교하지 않음(두 검사의 범위나 조건이 다름)' : 'not compared (the runs differ in scope or conditions)') :
      comparison.plane1_delta == null ? m.unknown :
      (comparison.plane1_before != null ? comparison.plane1_before + ' → ' + comparison.plane1_after + ' (' : '') +
      (comparison.plane1_delta > 0 ? '+' : '') + comparison.plane1_delta + (comparison.plane1_before != null ? ')' : '')),
    '- ' + m.regression + ' · ' + (comparison.regression ? m.yes : m.no),
    '- ' + m.new_p0_count + ' · ' + comparison.new_p0_count,
    '- ' + m.new_p1_count + ' · ' + comparison.new_p1_count];
  if (comparison.score_comparison) lines.push('- ' + m.score_comparison + ' · ' +
    (m[comparison.score_comparison] ?? m.unknown));
  if (comparison.varied_checks?.length) lines.push('- ' + (lang === 'ko' ? '측정할 때마다 달라질 수 있어 고쳐짐·새로 생김에 넣지 않은 항목 · ' : 'Varies between runs, not counted as fixed or new · ') +
    comparison.varied_checks.map(check => m.checks?.[check]?.[0] ?? check).join(', '));
  if (comparison.escalations?.length) lines.push('- ' + m.escalation_count + ' · ' + comparison.escalations.length);
  const url = value => /^https?:\/\/[^\s<>`"\[\]!]+$/.test(String(value)) ? code(value) : literal(value);
  // Counted in problems, like the terminal; the page-group keys stay in compare.json.
  const changes = problemChanges(comparison);
  const named = check => '- ' + (check && m.checks?.[check] ? m.checks[check][0] : literal(check));
  for (const [key, rows] of [['resolved_clusters', changes.fixed], ['new_clusters', changes.added], ['persisting_clusters', changes.left], ['common_urls', comparison.common_urls]]) {
    lines.push('', '## ' + m[key] + ' (' + rows.length + ')', '', ...(key === 'common_urls' ? rows.map(row => '- ' + url(row)) : rows.map(named)));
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

// The sentence the AI quoted and why, with the page as a link-safe route.
function mdEvidence(row, report, lang) {
  const ko = lang === 'ko';
  return (row.quote ? (ko ? 'AI가 찾은 문장: 「' : 'Sentence the AI found: "') + literal(row.quote) + (ko ? '」' : '"') + ' · ' : '') +
    route(row.url, report) + (row.reason ? (ko ? ' · 이유: ' : ' · Why: ') + literal(row.reason) : '');
}

function readinessLine(state, lang, problemCount = 0, urgentCount = 0) {
  if (state === 'ready' && urgentCount) return lang === 'ko' ? '기술 항목에는 급한 문제가 없지만, 기술 점수 밖 검사(AI 내용 검사 등)에서 급한 문제 ' + urgentCount + '가지를 찾았습니다. 아래 목록 위쪽부터 보세요.' :
    'The technical checks have no urgent problem, but checks outside the technical score (such as the AI content review) found ' + urgentCount + '. Start at the top of the list below.';
  if (state === 'ready' && problemCount) return lang === 'ko' ? '「매우 급함」·「급함」 문제는 없습니다. 아래 「보통」 문제는 시간 날 때 고치면 좋습니다.' :
    'No urgent or important problem. The improvements below are worth doing when there is time.';
  const ko = { ready: '이번에 본 페이지는 기술 기준을 모두 충족했습니다.', needs_work: '고치면 좋은 항목이 있습니다. 아래 목록의 위쪽부터 보세요. 할 일 목록은 fixes.md에 있습니다.',
    blocked: '검색 노출을 막을 수 있는 긴급 문제(P0)가 있거나, 확인하지 못한 항목이 많아 판단을 보류했습니다. 긴급 항목부터 보세요.' };
  const en = { ready: 'The checked pages meet the technical criteria.', needs_work: 'Some items are worth fixing. Start at the top of the list below; the to-do list is fixes.md.',
    blocked: 'An urgent problem (P0) can keep pages out of search, or too much was unchecked to judge. Start with the urgent items.' };
  return (lang === 'ko' ? ko : en)[state] ?? '';
}

export function renderReportMarkdown(report, { lang = report.target.lang } = {}) {
  const m = dictionary(lang);
  const staticFiles = report.target.preview_source === 'static_files';
  const problems = problemsOf(report);
  const lines = ['# ' + m.report, '', staticFiles ? (lang === 'ko' ? '로컬 정적 빌드 (실제 사이트 주소 아님)' : 'Local static build (not a live website address)') : route(report.target.url,report), '', ownerBusinessNote(lang), '',
    ...(report.entry_gate ? ['> **' + entryGateNote(report.entry_gate, lang) + '**', ''] : []),
    ...(partialRunNote(report, lang) ? ['> ' + partialRunNote(report, lang), ''] : []),
    ...(report.entry_gate ? ['## ' + m.readiness + ' · ' + gateStatus(report.entry_gate, lang), '', ...gateNextSteps(report.entry_gate, report.entry_gate.url ?? report.target.url, lang).map(line => '- ' + line), '',
      lang === 'ko' ? '그 첫 화면을 검사한 원자료(그 화면의 점수 포함)는 기록용으로 report.json에만 남겼습니다. 사이트 점수가 아니니 쓰지 마세요.' : 'The raw record of that first screen (its score included) is kept in report.json for the record only; it is not the site score.', ''] :
      ['## ' + m.readiness + ' · ' + readinessText(report, lang, m), '', readinessLine(report.ship_readiness, lang, problems.length, problems.filter(isUrgent).length), ''])];
  if (report.entry_gate) return finish(lines);
  if (report.target.preview_source === 'static_files') lines.push(lang === 'ko' ? '로컬 파일만 검사했습니다. 경로·상태는 파일 검사 결과입니다. 실제 접속, 화면 동작, 속도, 검색 노출 및 전환은 미확인입니다.' : 'Static files only: synthetic route/status; live HTTP, browser, CWV, indexing and conversion unverified.', '');
  const handoff = report.sitebrew_handoff;
  if (handoff) {
    lines.push('## ' + m.sitebrew.heading, '');
    if (handoff.brandEntity?.name) lines.push('- ' + literal(handoff.brandEntity.name));
    lines.push('- ' + m.sitebrew.routes + ' · ' + handoff.route_count);
    for (const warning of handoff.warnings ?? []) lines.push('- ' + m.sitebrew[warning.code]);
    lines.push('');
  }
  lines.push(...customerPaths(report, lang), '## ' + (lang === 'ko' ? '확인된 문제 ' + problems.length + '가지' : problems.length + ' problems found'), '',
    lang === 'ko' ? '터미널·fixes.md·report.html과 같은 순서입니다. 「급함」이 「보통」보다 먼저이고, 같은 등급에서는 페이지에서 직접 고칠 수 있는 것이 호스팅 설정보다 먼저입니다. 등급은 검색 기술 기준이며 매출 영향을 뜻하지 않습니다.' :
    'Same order as the terminal, fixes.md and report.html: important (P1) before improvement (P2), and within a level what you can fix in the pages before hosting settings. Levels follow search technical criteria, not business impact.', '');
  for (const problem of problems) {
    lines.push('- **' + checkTitle(problem,m) + '** — ' + m.severities[problem.severity] + ' (' + (lang==='ko' ? m.affected + ' ' + problem.affected_urls.length + '개' : problem.affected_urls.length + ' affected pages') + ')');
  }
  if (!problems.length) lines.push(m.noFindings);
  lines.push('', '## ' + m.planes, '', scoreExplanation(lang), '');
  if (report.render?.lab_cwv) {
    const { lcp_ms, cls } = report.render.lab_cwv;
    const lcpGrade = lcp_ms == null ? m.unknown : lcp_ms <= 2500 ? m.grades.lcpGood : lcp_ms <= 4000 ? m.grades.lcpWarn : m.grades.lcpPoor;
    const clsGrade = cls == null ? m.unknown : cls <= 0.1 ? m.grades.clsGood : cls <= 0.25 ? m.grades.clsWarn : m.grades.clsPoor;
    const ko = lang === 'ko';
    lines.push('- **' + (ko ? '이 검사의 화면 속도(Lab CWV)' : 'Lab CWV') + '** · ' + (ko ? '큰 내용이 뜨는 시간(LCP) ' : 'LCP ') +
      (lcp_ms == null ? m.unknown : Math.round(lcp_ms) + ' ms (' + literal(lcpGrade) + ')') +
      ' · ' + (ko ? '화면 밀림(CLS) ' : 'CLS ') + (cls == null ? m.unknown : Number(cls).toFixed(2) + ' (' + literal(clsGrade) + ')'));
  }
  if (renderSkippedNote(report.render, lang)) lines.push('- **' + literal(renderSkippedNote(report.render, lang)) + '**');
  for (const [key, plane] of Object.entries(report.planes)) {
    lines.push('- **' + m[key] + '** — ' +
      (lang === 'ko' ? '진단 점수 ' : 'Diagnostic score ') + (plane.score == null ? m.unknown : plane.score+'/100') +
      ' · ' + m.coverage + ' ' + plane.coverage + '% (' + (Math.max(0, (plane.applicable??0)-(plane.unknown??0))) + '/' + (plane.applicable??0) +
      (lang==='ko' ? '개 검사)' : ' checks assessed)'));
    if (key === 'plane1_technical' && plane.failed > 0) {
      lines.push('  - ' + (lang === 'ko' ? '문제 ' + problems.length + '가지 · 페이지마다 세면 ' + plane.failed + '건' : problems.length + ' problems · ' + plane.failed + ' when counted per page'));
    } else if (key === 'plane2_semantic' && aiReviewFailureNote(report.ai_review, lang)) {
      lines.push('  - **' + literal(aiReviewFailureNote(report.ai_review, lang)) + '**');
    } else if (key === 'plane2_semantic' && report.semantic_summary?.skipped_cluster_units) {
      const s = report.semantic_summary;
      lines.push('  - ' + m.reasons.skipped_by_cluster + ' (' + s.judged_pages + 'p / ' + s.skipped_cluster_pages + 'p, ' + s.skipped_cluster_units + ')');
    } else if (key === 'plane2_semantic' && plane.applicable > 0 && plane.unknown === plane.applicable) {
      lines.push('  - ' + m.reasons.judge_disabled);
    }
    if (key === 'plane2_semantic' && report.semantic_summary?.quote_mismatch_units) {
      const n = report.semantic_summary.quote_mismatch_units;
      lines.push('  - ' + (lang === 'ko' ? 'AI가 든 인용 문장이 페이지에 없어 뺀 판정 ' + n + '개' : n + ' AI verdicts dropped: the quoted sentence is not on the page'));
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
  for (const [index, problem] of problems.entries()) {
    const urls=problem.affected_urls;
    const rest=urls.length-3;
    const samples=urls.length ? ' · ' + urls.slice(0,3).map(url=>route(url,report)).join(', ') + (rest>0?' (+'+rest+')':'') : '';
    lines.push((index + 1) + '. **' + m.severities[problem.severity] + '** — ' + checkTitle(problem,m) + ' — ' + checkSummary(problem,m,lang) +
      ' (' + (lang === 'ko' ? m.affected + ' ' + urls.length + '개' : urls.length + ' ' + m.affected) + samples + ')');
    for (const row of aiEvidence(report, problem.check_id).slice(0, 3)) lines.push('   - ' + mdEvidence(row, report, lang));
  }
  if (ifFixedNote(report, lang)) lines.push('', '> ' + ifFixedNote(report, lang));
  if (problems.length && outsideScoreNote(problems, lang)) lines.push('', '> ' + outsideScoreNote(problems, lang).replace(/^이 중 /, '목록 중 ').replace(/^(\d+) of them/, '$1 of these problems'));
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
      const note = row.review_note && m.reviewNotes?.[row.review_note];
      lines.push('- ' + knownText(m.reasons,row.reason) + ' · ' + route(row.url,report) + (detail ? ' · ' + literal(detail) : '') + (note ? ' · ' + note + (row.review_why ? ': ' + literal(row.review_why) : '') : ''));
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
      lines.push('- **' + literal(verdictLabel(row.status, lang)) + '** · ' + literal(m.checks[row.unit_id]?.[0] ?? row.unit_id) + ' · ' +
        route(row.url,report) + (row.quote ? ' · ' + (lang === 'ko' ? '인용 문장 ' : 'quote ') + literal(row.quote) : '') +
        (row.reason ? ' · ' + (lang === 'ko' ? '이유 ' : 'why ') + literal(row.reason) : '') +
        (row.basis_missing && row.status === 'unknown' ? ' · ' + (lang === 'ko' ? 'AI가 「고칠 곳 있음」이라 했지만 지났거나 어긋난 근거를 적지 않아 확인 못 함으로 두었습니다. 직접 확인해 보세요.'
          : 'The AI said this needs fixing but named no basis (a passed date or a conflict), so it is left as not determined. Check it yourself.') : ''));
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

// Beside each page, the Open Graph tags that page lacks when pages lack different ones.
const ogNote = (problem, url, ko) => problem.missing_by_url?.[url] ? (ko ? ' · 빠진 태그: ' : ' · missing: ') + problem.missing_by_url[url].join(', ') : '';

export function renderFixesMarkdown(report, { lang = report.target.lang } = {}) {
  const m = dictionary(lang);
  const ko = lang === 'ko';
  const problems = problemsOf(report);
  if (report.entry_gate) return finish(['# ' + m.fixes, '', '> **' + entryGateNote(report.entry_gate, lang) + '**', '',
    ...gateNextSteps(report.entry_gate, report.entry_gate.url ?? report.target.url, lang).map(line => '- ' + line), '',
    ko ? '사이트를 제대로 검사하면 이 파일에 고칠 목록이 생깁니다.' : 'Once the site is checked, this file lists what to fix.']);
  const lines = ['# ' + m.fixes, '', ...customerPaths(report, lang), '## ' + m.clusters + ' (' + problems.length + (ko ? '가지)' : ')'), '',
    ko ? '터미널의 「먼저 볼 문제」와 같은 순서입니다. 「급함」이 「보통」보다 먼저이고, 같은 등급에서는 페이지에서 직접 고칠 수 있는 것이 호스팅 설정보다 먼저입니다.' :
      'Same order as "Look at these first" in the terminal: important (P1) before improvement (P2), and within a level what you can fix in the pages before hosting settings.', '',
    ...([ko ? '이 파일은 홈페이지를 만든 업체나 관리 업체에 그대로 보내도 됩니다. 문제마다 고칠 곳과 고친 뒤 확인하는 명령이 있습니다.' :
      'You can send this file as is to whoever built or manages the site. Each problem says what to change and how to check it.', ''])];
  if (ifFixedNote(report, lang)) lines.push('> ' + ifFixedNote(report, lang), '');
  for (const [index, problem] of problems.entries()) {
    const urls = problem.affected_urls;
    lines.push('### ' + (index + 1) + '. ' + checkTitle(problem,m) + ' — ' + m.severities[problem.severity], '', checkSummary(problem,m,lang), '');
    const source = problemSource(problem.check_id);
    if (source !== 'technical') lines.push('- ' + (ko ? '기술 점수에 들어가지 않는 문제입니다 (' + (source === 'content' ? 'AI 내용 검사' : '실제 방문자 속도 자료') + ')'
      : 'Does not count in the technical score (' + (source === 'content' ? 'AI content review' : 'real-visitor speed data') + ')'));
    const found = aiEvidence(report, problem.check_id);
    if (found.length) lines.push('- ' + (ko ? 'AI가 찾은 문장과 이유' : 'What the AI found and why'), ...found.slice(0, 10).map(row => '  - ' + mdEvidence(row, report, lang)));
    const steps = ko ? problem.platform_steps_ko : problem.platform_steps_en;
    if (steps) lines.push('- ' + (ko ? report.site_platform.name_ko + '에서 고치는 곳' : 'Where to fix in ' + report.site_platform.name_en) + ' · ' + steps);
    else if (placeNote(problem.check_id, problem, lang)) lines.push('- ' + (ko ? '고치는 곳' : 'Where to fix') + ' · ' + placeNote(problem.check_id, problem, lang));
    else if (fixExample(problem.check_id, lang)) lines.push('- ' + (ko ? '고치는 법 (예시)' : 'How to fix (example)') + ' · ' + code(fixExample(problem.check_id, lang, { page: problem.example_url ?? urls[0], missing: problem.missing_tags, noSitemap: problem.no_sitemap, language: problem.example_language, sharedShell: problem.shared_shell, robotsRules: problem.robots_rules, robotsResourcesOnly: problem.robots_resources_only, noindexTag: problem.noindex_tag, canonicalElsewhere: problem.canonical_elsewhere })));
    lines.push('- ' + (ko ? '이 문제가 있는 페이지' : 'Pages with this problem') + ' (' + urls.length + ')', ...urls.slice(0, 5).map(url => '  - ' + route(url,report) + ogNote(problem, url, ko)));
    if (urls.length > 5) lines.push('  - ... (+' + (urls.length - 5) + ')');
    if (problem.check_id === 'images-load') {
      const images = (report.private_broken_images ?? []).flatMap(row => row.images ?? []);
      const seen = new Set();
      lines.push('- ' + (ko ? '안 나오는 사진' : 'Images that do not load'), ...images.filter(image => !seen.has(image.path) && seen.add(image.path)).slice(0, 10)
        .map(image => '  - ' + code(image.path) + ' (HTTP ' + image.status + (image.first_screen ? (ko ? ', 첫 화면' : ', first screen') : '') + ')'));
    }
    if (fixFile(problem.check_id)) lines.push('- ' + (ko ? '고칠 파일' : 'File to edit') + ' · ' + code(fixFile(problem.check_id)));
    else if (problem.candidate_files.length) {
      lines.push('- ' + (ko ? '고칠 파일 후보' : 'Files to look at'), ...problem.candidate_files.map(({ path, line, confidence }) =>
        '  - ' + code(path + ':' + line) + ' · ' + knownText(m.confidences,confidence)));
    }
    lines.push('- ' + (ko ? '고친 뒤 이 문제만 다시 확인' : 'Recheck after fixing') + ' · ' + code(problem.fix_spec.verify_cmd));
    // Fix record ids (fix-1, fix-6, ...) are for agents and compare.json; one problem can have several.
    lines.push('- ' + (ko ? '참고 번호' : 'Reference ids') + ' · ' + problem.fixes.map(fix => code(fix.id)).join(', ') + ' · ' + code(problem.check_id), '');
  }
  if (!problems.length) lines.push(m.noFindings);
  const polish = aiPolishGroups(report);
  if (polish.length) {
    lines.push('', '## ' + (ko ? '다듬으면 좋은 곳 (AI 내용 검사, ' + polish.length + '곳)' : 'Worth polishing (AI content review, ' + polish.length + ')'), '',
      ko ? '문제는 아니지만 글을 다듬으면 손님과 AI가 더 잘 알아듣는 곳입니다. 점수에는 들어가지 않습니다. 글을 쓰는 분이나 업체가 보면 됩니다. AI 판정은 실행할 때마다 조금 달라질 수 있습니다.'
        : 'Not problems, but places where clearer text helps visitors and AI answers. Not in any score; for whoever writes the pages. AI verdicts can differ a little from run to run.', '');
    const unitName = unit => literal(m.checks[unit]?.[0] ?? unit);
    for (const { row, urls, units } of polish.slice(0, 30)) {
      const also = urls.length > 1 ? (ko ? ' · 같은 문장이 ' + urls.length + '쪽에 있음: ' : ' · Same sentence on ' + urls.length + ' pages: ') +
        urls.slice(1, 6).map(url => route(url, report)).join(', ') + (urls.length > 6 ? ' …' : '') : '';
      // One sentence caught by two checks is one place with both reasons.
      const shown = units.length > 1 ? { ...row, reason: units.map(unit => (ko ? '「' : '"') + (m.checks[unit.unit_id]?.[0] ?? unit.unit_id) + (ko ? '」 ' : '" ') + (unit.reason ?? '')).join(' / ') } : row;
      lines.push('- **' + units.map(unit => unitName(unit.unit_id)).join(' · ') + '** · ' + mdEvidence(shown, report, lang) + also);
    }
    if (polish.length > 30) lines.push('- ... (+' + (polish.length - 30) + ')');
  }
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
