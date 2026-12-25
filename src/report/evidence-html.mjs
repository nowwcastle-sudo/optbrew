import { entryGateNote, gateNextSteps, gateStatus } from './gate-note.mjs';
import {onboardingCss,renderStartGuide} from './report-onboarding.mjs';
import { briefingCss } from './briefing-style.mjs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { approvedVisualCrop } from './visual-crops.mjs';
import { messages as en } from '../i18n/en.mjs';
import { messages as ko } from '../i18n/ko.mjs';

const labels = {
  en: {
    title: 'Audit evidence', intro: 'Check the findings first. Not tested and unknown do not mean passed.',
    privacy: 'This shareable file hides addresses. Open report.html or report.md from the same audit folder privately and find the Page number and address map. Match the number shown here; do not use a different audit.',
    jump: 'Skip to findings', catalog: 'Check coverage', details: 'Evidence by check', next: 'Next step', source: 'Source',
    why: 'Evidence status', page: 'Page', site: 'Site or unmatched page', measurement: 'Measured values', collected: 'Observation time (UTC)',
    confirmed_issue: 'Confirmed finding', partial: 'Partly verified', unknown: 'Unknown', pass: 'Pass',
    not_applicable: 'Not applicable', intentional_exclusion: 'Intentional exclusion', not_run: 'Not tested',
    observed: 'Observed', unverified: 'Unverified', child_limit: 'Child sitemap not checked',
    root_limit: 'Declared sitemap not checked', robots_unavailable: 'Robots file unavailable',
    unverified_xml_structure: 'Sitemap structure not verified', sitemap_out_of_scope: 'Sitemap outside audit scope', url_out_of_scope: 'Listed URL outside audit scope',
    invalid_or_unavailable: 'Sitemap could not be read', observation_time_unavailable: 'Collection time unavailable',
    'sitemap-url-coverage': 'URL in sitemap', 'engine-index-status': 'Observed engine index status',
    sitemap_collection_incomplete: 'Only part of the sitemap set was read',
    expected_membership_unverified: 'Expected membership is not established',
    sitemap_collection_unverified: 'No verified sitemap collection',
    alternate_canonical_url: 'Canonical points to a different page',
    observed_in_sitemap: 'Found in a checked sitemap',
    expected_url_absent_from_observed_sitemaps: 'Expected URL was not found in the fully checked sitemap set',
    engine_url_observation_unavailable: 'No independent per-URL engine observation',
    noChecks: 'There are no observations for this check.', beforeCrop: 'Before', afterCrop: 'After',
  },
  ko: {
    title: '홈페이지 점검 근거', intro: '확인된 문제부터 보세요. 미검사와 미확인은 통과가 아닙니다.',
    privacy: '이 공유용 파일에는 주소를 숨겼습니다. 같은 검사 폴더의 report.html 또는 report.md를 비공개로 열어 페이지 번호와 주소 대조표에서 여기 표시된 번호를 찾으세요. 다른 검사 결과와 섞지 마세요.',
    jump: '검사 근거로 바로 가기', catalog: '검사 범위', details: '항목별 근거', next: '다음 조치', source: '근거 출처',
    why: '판정 근거', page: '페이지', site: '사이트 또는 연결되지 않은 페이지', measurement: '측정값', collected: '관찰 시각 (UTC)',
    confirmed_issue: '확인된 문제', partial: '부분 확인', unknown: '미확인', pass: '통과',
    not_applicable: '검사 대상 아님', intentional_exclusion: '의도적 제외', not_run: '미검사',
    observed: '검사함', unverified: '미확인', child_limit: '하위 사이트맵 미조회',
    root_limit: '등록된 사이트맵 미조회', robots_unavailable: 'robots.txt 조회 불가',
    unverified_xml_structure: '사이트맵 구조 미확인', sitemap_out_of_scope: '감사 범위 밖의 사이트맵', url_out_of_scope: '목록에 감사 범위 밖 URL이 있음',
    invalid_or_unavailable: '사이트맵 조회 불가 또는 문서 오류', observation_time_unavailable: '수집 시각 미확인',
    'sitemap-url-coverage': '사이트맵에 URL 포함 여부', 'engine-index-status': '검색엔진이 확인한 실제 색인 상태',
    sitemap_collection_incomplete: '사이트맵 일부만 확인',
    expected_membership_unverified: '사이트맵에 포함해야 하는 주소인지 미확인',
    sitemap_collection_unverified: '검증된 사이트맵 수집 자료 없음',
    alternate_canonical_url: '대표 주소가 다른 페이지를 가리킴',
    observed_in_sitemap: '확인한 사이트맵에 포함',
    expected_url_absent_from_observed_sitemaps: '읽은 전체 사이트맵에서 포함 대상 URL이 빠짐',
    engine_url_observation_unavailable: '검색엔진의 URL별 직접 확인 자료 없음',
    noChecks: '이 항목의 측정 자료는 없습니다.', beforeCrop: '수정 전', afterCrop: '수정 후',
  },
};


const brief = {
  ko: {
    title:'홈페이지 점검 결과', sub:'확인된 문제와 아직 판단할 수 없는 항목을 분리했습니다. 먼저 고칠 문제부터 보세요.',
    sample:'합성 자료 · 디자인 검토용', actual:'공유용 보고서', date:'점검 시각 (한국 시간)', pages:'검사한 페이지',
    scope:'검사 환경', production:'운영 사이트', preview:'미리보기', unknown:'미확인',
    fixes:'먼저 고칠 문제', verify:'먼저 확인할 것', scopeTitle:'검사하지 않은 항목', type:'문제 유형', typeCheck:'아직 판단하지 못한 항목 종류',
    catalog:'검사 항목', action:'01 / 조치 순서', check:'02 / 확인 과제', evidence:'03 / 검사 근거',
    actionHint:'지금 수정 근거가 있는 항목입니다. 우선순위가 높은 순서로 정리했습니다.',
    verificationHint:'자료나 수집 범위가 부족합니다. 바로 수정하거나 통과로 처리하지 마세요.',
    empty:'수집된 근거에서 확정한 문제는 없습니다.', caveat:'점검이 끝났다는 뜻은 아닙니다.',
    emptyUnknown:'이번 결과에서 판정을 보류한 항목은 없습니다.', items:'개 페이지',
    critical:'긴급', important:'우선', normal:'일반', confirmed:'확인',
    appendix:'아래 근거를 펼치면 관찰한 내용과 다음 조치를 확인할 수 있습니다.',
    more:'나머지 항목은 아래 근거에서 확인할 수 있습니다.', revision:'점검 브리핑 / Optbrew',
  },
  en: {
    title:'Website audit briefing', sub:'Confirmed findings are separated from checks we could not verify. Start with the next fixes.',
    sample:'Synthetic data · design review', actual:'Shareable briefing', date:'Audit time (UTC)', pages:'Audited pages',
    scope:'Environment', production:'Production', preview:'Preview', unknown:'Unknown',
    fixes:'What to fix first', verify:'What to verify first', scopeTitle:'Checks not run', type:'Finding types', typeCheck:'Unverified finding types',
    catalog:'Check types', action:'01 / Priorities', check:'02 / Verification queue', evidence:'03 / Evidence',
    actionHint:'Each item has a confirmed finding. Higher priorities appear first.',
    verificationHint:'The evidence or coverage is incomplete. Do not treat these items as fixes or passes yet.',
    empty:'No confirmed finding in the collected evidence.', caveat:'That does not mean the audit is complete.',
    emptyUnknown:'No check was marked unverified in the collected evidence.', items:' pages',
    critical:'Urgent', important:'High', normal:'Normal', confirmed:'Confirmed',
    appendix:'Expand a check to see the observed evidence and the next step.',
    more:'See the remaining checks in the evidence below.', revision:'Audit briefing / Optbrew',
  },
};

const guides = {
  http: ['HTTP response', 'Check the status code and redirect destination.', 'HTTP 응답', '상태 코드와 최종 이동 주소를 확인하세요.'],
  crawl_policy: ['Crawler policy', 'Check the rules for the named crawler.', '크롤러 정책', '해당 검색 로봇의 접근 규칙을 확인하세요.'],
  sitemap: ['Sitemap XML', 'Read the declared sitemap and its child files before deciding a page is missing.', '사이트맵 XML', '등록한 사이트맵과 하위 파일을 모두 확인한 뒤 누락을 판단하세요.'],
  indexing_directive: ['Page and response directives', 'Confirm the intended canonical and indexing policy for this page.', '페이지·응답의 색인 설정', '해당 페이지의 대표 주소와 색인 의도를 확인하세요.'],
  links: ['Observed internal links', 'Open the linked page and verify its destination.', '확인한 내부 링크', '링크의 최종 도착 페이지를 확인하세요.'],
  page_markup: ['Observed page markup', 'Check the affected title, description, heading or preview metadata.', '확인한 페이지 구조', '해당 제목, 설명, 제목 구조 또는 미리보기 설정을 확인하세요.'],
  structured_claims: ['Page facts and structured data', 'Reconcile the structured fields with what the page actually says.', '본문과 구조화 데이터', '구조화 데이터의 값이 본문과 일치하는지 확인하세요.'],
  rendered_dom: ['Observed page and rendered content', 'Check the content or action on the actual page before changing it.', '렌더링 화면과 페이지 내용', '수정 전 실제 화면에서 내용과 버튼을 확인하세요.'],
  field_data: ['Field measurements', 'Confirm that real visitor measurements exist for this scope.', '실사용 환경 측정', '이 범위에 실제 방문자 측정값이 있는지 확인하세요.'],
  owner_export: ['Owner report import', 'Verify the property, date range and filters on the official export.', '운영자 보고서', '공식 내보내기에서 속성, 기간, 필터를 대조하세요.'],
  site_integrity: ['Pages the owner did not write', 'Open the page and confirm whether you made it before removing it.', '주인이 쓰지 않은 페이지', '지우기 전에 직접 만든 페이지인지 열어 확인하세요.'],
  semantic_review: ['Evidence review', 'Compare the claim with verifiable text and its stated date.', '본문 근거 검토', '주장을 근거 문장과 기준일에 대조하세요.'],
  'sitemap-xml': ['Sitemap XML', 'Review sitemap coverage before requesting indexing.', '사이트맵 XML', '색인을 요청하기 전에 사이트맵을 확인하세요.'],
  engine: ['Search engine record', 'Verify this exact URL in the owner portal. Sitemap presence is not indexing.', '검색엔진의 확인 결과', '운영자 도구에서 해당 URL을 확인하세요. 사이트맵 포함은 색인 완료가 아닙니다.'],
};
const esc = raw => String(raw ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function renderEvidenceHtml({ diagnostic_evidence = {}, run_id, target, pages, created_at, entry_gate }, { lang = 'en', visuals = [], sample = false } = {}) {
  lang = lang === 'ko' ? 'ko' : 'en';
  // A gated run checked a login or bot-check screen: a briefing of that screen's problems would mislead whoever reads it.
  if (entry_gate) return '<!doctype html><html lang="' + lang + '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">' +
    '<title>Optbrew</title></head><body style="font-family:system-ui,sans-serif;max-width:46rem;margin:2rem auto;padding:0 1rem;line-height:1.6">' +
    '<h1>' + esc(gateStatus(entry_gate, lang)) + '</h1><p><strong>' + esc(entryGateNote(entry_gate, lang)) + '</strong></p><ul>' +
    gateNextSteps(entry_gate, entry_gate.url ?? target?.url, lang).map(line => '<li>' + esc(line) + '</li>').join('') + '</ul></body></html>\n';
  const m = labels[lang];
  const original = lang === 'ko' ? ko : en;
  const pair = lang === 'ko' ? 2 : 0;
  const rawCatalog = diagnostic_evidence?.catalog;
  const rawObservations = diagnostic_evidence?.observations;
  const rows = value => Array.isArray(value) ? value.filter(row => row !== null && typeof row === 'object' && !Array.isArray(row)) : [];
  const catalog = rows(rawCatalog);
  const observations = rows(rawObservations);
  const crops = Array.isArray(visuals) ? visuals.slice(0, 4).map(item => approvedVisualCrop(item, {
    run_id, environment: target?.class, observations: rawObservations,
  })).filter(Boolean) : [];
  const code = value => typeof value === 'string' && /^[a-z][a-z0-9_-]{0,63}$/.test(value) ? value : '';
  const title = id => m[code(id)] ?? original.checks[code(id)]?.[0] ?? code(id);
  const labelsFor = value => m[code(value)] ?? original.reasons[code(value)] ?? '';
  const text = (key, value) => value ? '<dt>' + esc(m[key]) + '</dt><dd>' + esc(value) + '</dd>' : '';
  const visibleSources = new Map(catalog.map(row => [row.check_id, row.source]));
  const grouped = new Map();
  for (const row of observations) {
    if (!grouped.has(row.check_id)) grouped.set(row.check_id, []);
    grouped.get(row.check_id).push(row);
  }

  const b = brief[lang];
  const guideFor = id => guides[visibleSources.get(id)] ?? (id === 'sitemap-url-coverage' ? guides['sitemap-xml'] :
    id === 'engine-index-status' ? guides.engine : null);
  // The next step names what to change for this check; the evidence-source guide is only the fallback.
  const advice = id => original.checks[code(id)]?.[1] ?? null;
  const priority = value => value === 'P0' ? 0 : value === 'P1' ? 1 : value === 'P2' ? 2 : 3;
  const relevant = status => [...grouped.entries()].filter(([, rows]) => rows.some(row => status.includes(row.status)))
    .map(([id, rows]) => [id, rows.filter(row => status.includes(row.status))]).filter(([id]) => code(id));
  const issues = relevant(['confirmed_issue']).sort(([aid, a], [bid, bb]) =>
    Math.min(...a.map(row => priority(row.severity))) - Math.min(...bb.map(row => priority(row.severity))) ||
    bb.length - a.length || aid.localeCompare(bid));
  const unknown = relevant(['unknown','partial']);
  const notRun = catalog.filter(row => row.coverage === 'not_run');
  const headline = (id, rows) => {
    if (id === 'http-status-ok' && rows.length && rows.every(row => row.measured?.status === 404)) {
      return lang === 'ko' ? '열리지 않는 페이지' : 'Pages that return 404';
    }
    if (id === 'render-content-loss') return lang === 'ko' ? '화면에서 빠진 주요 내용' : 'Important content missing from the rendered page';
    return title(id);
  };
  const order = [...new Set([...issues.map(([id]) => id), ...unknown.map(([id]) => id),
    ...grouped.keys(), ...catalog.map(row => row.check_id)])].filter(code);
  const metrics = [[b.type, issues.length, b.fixes, 'fix'], [b.typeCheck, unknown.length, b.verify, 'check'],
    [b.scopeTitle, notRun.length, b.catalog, 'scope']].map(([label, value, explanation, kind]) =>
      '<li class="metric metric--' + kind + '"><strong>' + value + '</strong><span>' + esc(label) +
      '</span><small>' + esc(explanation) + '</small></li>').join('');
  const priorityItems = issues.slice(0, 5).map(([id, rows], index) => {
    const count = new Set(rows.map(row => row.page_index).filter(value => Number.isInteger(value) && value >= 0)).size;
    const rank = Math.min(...rows.map(row => priority(row.severity)));
    const tier = [b.critical, b.important, b.normal, b.confirmed][rank];
    return '<li><span class="num" aria-hidden="true">' + String(index + 1).padStart(2,'0') +
      '</span><div><h3><a href="#proof-' + code(id) + '">' + esc(headline(id, rows)) + '</a></h3>' +
      '<span class="tag priority p' + rank + '">' + esc(tier + (count ? ' · ' + count + b.items : '')) + '</span>' +
      '<p>' + esc(id === 'http-status-ok' && rows.every(row => row.measured?.status === 404)
        ? (lang === 'ko' ? '404 응답을 확인했습니다. 해당 페이지를 복구하거나 올바른 주소로 연결하세요.' :
          'The affected pages returned 404. Restore the pages or point the links to the right destination.')
        : (advice(id) ?? guideFor(id)?.[pair + 1] ?? b.appendix)) + '</p></div></li>';
  }).join('');
  // Shareable report: guide operators to the relevant check without leaking private URL or anchor text.
  const ownerPathHint = issues.some(([id]) => id === 'internal-links-healthy' || id === 'conversion-routes-present') ?
    '<p class="sub">' + esc(lang === 'ko'
      ? '문의·예약·구매에 관련된 경로 오류라면 기술 등급 순서와 별도로 먼저 확인하세요. 실제 문의·결제 실패나 매출 손실을 입증한 것은 아닙니다.'
      : 'If an observed link or action affects inquiries, booking or purchase, check it independently of the technical severity order. Actual conversion failures or lost sales are not established.') +
    (issues.some(([id]) => id === 'internal-links-healthy') ? ' <a href="#proof-internal-links-healthy">' +
      esc(lang === 'ko' ? '링크 근거 보기' : 'See link evidence') + '</a>' : '') + '</p>' : '';
  const pending = unknown.slice(0, 4).map(([id, rows]) => {
    const note = rows.map(row => labelsFor(row.reason) || (row.gaps ?? []).map(labelsFor).filter(Boolean).join(' · ')).filter(Boolean)[0];
    return '<li><h3><a href="#proof-' + code(id) + '">' + esc(title(id)) + '</a></h3><p>' +
      esc(note ?? (guideFor(id)?.[pair + 1] || b.verificationHint)) + '</p></li>';
  }).join('');
  const scope = target?.preview_source === 'static_files' ? (lang === 'ko' ? '정적 파일 진단: 합성 경로·상태. 실제 HTTP, 브라우저, CWV, 색인, 전환은 미검증' : 'Static files only: synthetic route/status; HTTP, browser, CWV, indexing and conversion unverified') : target?.class === 'production' ? b.production : target?.class === 'preview' ? b.preview : b.unknown;
  const stamp = typeof created_at === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(created_at) &&
    Number.isFinite(Date.parse(created_at)) ? (lang === 'ko' ?
      new Date(Date.parse(created_at) + 9 * 3600000).toISOString().slice(0,16).replace('T',' ') :
      created_at.slice(0,16).replace('T',' ')) : b.unknown;
  const info = (label, value) => '<div><dt>' + esc(label) + '</dt><dd>' + esc(value) + '</dd></div>';
  const content = order.map(id => {
    const rows = grouped.get(id) ?? [];
    const urgent = rows.some(row => row.status === 'confirmed_issue');
    const guide = guideFor(id);
    const catalogStatus = catalog.find(row => row.check_id === id)?.coverage;
    const list = rows.map(row => {
      const at = Number.isInteger(row.page_index) && row.page_index >= 0 ? m.page + ' ' + (row.page_index + 1) : m.site;
      const reason = [labelsFor(row.reason), ...(row.gaps ?? []).map(labelsFor)].filter(Boolean).join(' · ');
      const measured = Object.entries(row.measured ?? {}).filter(([key, value]) =>
        /^[a-z_]{1,20}$/.test(key) && Number.isFinite(value)).map(([key, value]) => key + ': ' + value).join(' · ');
      const engine = row.engine === 'naver' ? 'Naver' : row.engine === 'google' ? 'Google' : null;
      const stamp = row.observed_at ?? row.collected_at;
      const collected = typeof stamp === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(stamp) ? stamp : null;
      const figures = crops.filter(crop => crop.check_id === id && crop.page_index === row.page_index &&
        (crop.phase === 'before' ? row.status === 'confirmed_issue' : row.status === 'pass')).map(crop => {
        const label = crop.phase === 'before' ? m.beforeCrop : m.afterCrop;
        return '<figure><img class="evidence-img" alt="' + esc(label + ' · ' + at) + '" width="' + crop.width + '" height="' +
          crop.height + '" src="data:image/png;base64,' + crop.png + '"><figcaption>' + esc(label) + '</figcaption></figure>';
      }).join('');
      return '<li><strong>' + esc(at + (engine ? ' · ' + engine : '') + ' · ' + (labelsFor(row.status) || m.unknown)) +
        '</strong><dl>' + text('why', reason) + text('measurement', measured) + text('collected', collected) + '</dl>' + figures + '</li>';
    }).join('');
    return '<details id="proof-' + code(id) + '"' + (urgent ? ' class="alert" open' : '') + '><summary>' + esc(title(id)) + ' <span class="total">' +
      esc(rows.length ? rows.length : labelsFor(catalogStatus) || m.not_run) + '</span></summary>' +
      '<dl class="facts">' + text('source', guide?.[pair]) + text('next', (urgent && advice(id)) || guide?.[pair + 1]) + '</dl>' +
      (list ? '<ol class="proof-list">' + list + '</ol>' : '<p>' + esc(m.noChecks) + '</p>') + '</details>';
  }).join('');

  return '<!doctype html><html lang="' + lang + '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; script-src \'none\'; base-uri \'none\'; form-action \'none\'">' +
    '<title>' + esc(b.title) + ' · Optbrew</title><style>' + briefingCss + onboardingCss + '</style></head><body>' +
    (entry_gate ? '<aside role="note" style="padding:1rem;background:#fff3cf;color:#302300;font-weight:600">' + esc(entryGateNote(entry_gate, lang)) + '</aside>' : '') +
    '<a class="skip" href="#evidence">' + esc(m.jump) + '</a><header class="mast"><div class="wrap">' +
    '<div class="utility"><span class="brand"><span class="mark" aria-hidden="true">O</span>Optbrew</span>' +
    '<span class="tag ' + (sample ? 'sample' : 'private') + '">' + esc(sample ? b.sample : b.actual) + '</span></div>' +
    '<div class="hero"><div><p class="eyebrow">' + esc(lang==='ko'?'홈페이지 점검 브리핑':'Website audit briefing') + '</p><h1>' + esc(b.title) + '</h1><p class="dek">' +
    esc(b.sub) + '</p></div><dl class="scope">' + info(b.scope, scope) + info(b.pages, Array.isArray(pages) ? pages.length : b.unknown) +
    info(b.date, stamp) + '</dl></div></div></header>' +
    '<main id="evidence" tabindex="-1" class="wrap"><ul class="metrics">' + metrics + '</ul>' + renderStartGuide({lang,hasIssues:issues.length>0,hasUnknown:unknown.length>0||notRun.length>0}) + '<div class="decision-grid">' +
    '<section class="panel" id="fix-first"><p class="section-cap">' + esc(b.action) + '</p><h2>' + esc(b.fixes) + '</h2><p class="sub">' + esc(b.actionHint) +
    '</p><p class="sub">' + esc(m.privacy) + '</p>' + ownerPathHint + (priorityItems ? '<ol class="priorities">' + priorityItems + '</ol>' : '<p>' + esc(b.empty + ' ' + b.caveat) + '</p>') +
    (issues.length > 5 ? '<p class="sub">' + esc(b.more) + '</p>' : '') + '</section>' +
    '<section class="panel" id="verify-first"><p class="section-cap">' + esc(b.check) + '</p><h2>' + esc(b.verify) + '</h2><p class="sub">' +
    esc(b.verificationHint) + '</p>' + (pending ? '<ul class="verify-list">' + pending + '</ul>' : '<p>' + esc(b.emptyUnknown) + '</p>') +
    (notRun.length ? '<p class="coverage-note">' + esc(b.scopeTitle) + ' · ' + notRun.length + '</p>' : '') +
    '</section></div><section class="proof' + (issues.length ? ' has-confirmed' : '') +
    '" id="proof-section"><p class="print-edition">Optbrew · ' + esc(b.title) + '</p><p class="section-cap">' + esc(b.evidence) +
    '</p><h2>' + esc(m.details) + '</h2><p class="sub">' + esc(b.appendix) + '</p>' + content +
    '</section></main><footer class="wrap"><strong>' + esc(b.revision) + '</strong><br>' + esc(m.privacy) + '</footer></body></html>\n';
}

export async function writeEvidenceHtml(outDir, report, options) {
  const file = join(outDir, 'evidence.html');
  await writeFile(file, renderEvidenceHtml(report, options), 'utf8');
  return file;
}
