import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { approvedVisualCrop } from './visual-crops.mjs';
import { messages as en } from '../i18n/en.mjs';
import { messages as ko } from '../i18n/ko.mjs';

const labels = {
  en: {
    title: 'Audit evidence', intro: 'Check the findings first. Not tested and unknown do not mean passed.',
    privacy: 'This shareable file uses page numbers. The full private report maps them to audited pages.',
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
    title: '홈페이지 감사 근거', intro: '확인된 문제부터 보세요. 미검사와 미확인은 통과가 아닙니다.',
    privacy: '공유용 문서는 페이지 번호만 표시합니다. 주소는 전체 보고서에서 확인하세요.',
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
  semantic_review: ['Evidence review', 'Compare the claim with verifiable text and its stated date.', '본문 근거 검토', '주장을 근거 문장과 기준일에 대조하세요.'],
  'sitemap-xml': ['Sitemap XML', 'Review sitemap coverage before requesting indexing.', '사이트맵 XML', '색인을 요청하기 전에 사이트맵을 확인하세요.'],
  engine: ['Search engine record', 'Verify this exact URL in the owner portal. Sitemap presence is not indexing.', '검색엔진의 확인 결과', '운영자 도구에서 해당 URL을 확인하세요. 사이트맵 포함은 색인 완료가 아닙니다.'],
};
const esc = raw => String(raw ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function renderEvidenceHtml({ diagnostic_evidence = {}, run_id, target }, { lang = 'en', visuals = [] } = {}) {
  lang = lang === 'ko' ? 'ko' : 'en';
  const m = labels[lang];
  const original = lang === 'ko' ? ko : en;
  const pair = lang === 'ko' ? 2 : 0;
  const catalog = diagnostic_evidence.catalog ?? [];
  const observations = diagnostic_evidence.observations ?? [];
  const crops = Array.isArray(visuals) ? visuals.slice(0, 4).map(item => approvedVisualCrop(item, {
    run_id, environment: target?.class, observations,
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
  const order = [...new Set([...grouped.keys(), ...catalog.map(row => row.check_id)])].filter(code);
  const filters = ['confirmed_issue', 'unknown', 'not_run'];
  const totals = filters.map(key => key === 'not_run' ? catalog.filter(row => row.coverage === key).length :
    observations.filter(row => row.status === key).length);
  const content = order.map(id => {
    const rows = grouped.get(id) ?? [];
    const urgent = rows.some(row => row.status === 'confirmed_issue');
    const guide = guides[visibleSources.get(id)] ?? (id === 'sitemap-url-coverage' ? guides['sitemap-xml'] :
      id === 'engine-index-status' ? guides.engine : null);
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
        return '<figure><img alt="' + esc(label + ' · ' + at) + '" width="' + crop.width + '" height="' +
          crop.height + '" src="data:image/png;base64,' + crop.png + '"><figcaption>' + esc(label) + '</figcaption></figure>';
      }).join('');
      return '<li><strong>' + esc(at + (engine ? ' · ' + engine : '') + ' · ' + (labelsFor(row.status) || m.unknown)) +
        '</strong><dl>' + text('why', reason) + text('measurement', measured) + text('collected', collected) + '</dl>' + figures + '</li>';
    }).join('');
    return '<details' + (urgent ? ' open' : '') + '><summary>' + esc(title(id)) + ' <span>' +
      esc(rows.length ? rows.length : labelsFor(catalogStatus) || m.not_run) + '</span></summary>' +
      '<dl>' + text('source', guide?.[pair]) + text('next', guide?.[pair + 1]) + '</dl>' +
      (list ? '<ol>' + list + '</ol>' : '<p>' + esc(m.noChecks) + '</p>') + '</details>';
  }).join('');
  return '<!doctype html><html lang="' + lang + '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; script-src \'none\'; base-uri \'none\'; form-action \'none\'">' +
    '<title>' + esc(m.title) + '</title><style>' +
    'body{margin:0;background:#f5f3eb;color:#152b28;font:1rem/1.6 system-ui,sans-serif}main,header{max-inline-size:55rem;margin:auto;padding:1rem;box-sizing:border-box}' +
    'header{padding-block-start:2rem}h1,h2{line-height:1.25}a{color:#164846}a:focus-visible,summary:focus-visible{outline:3px solid #af4025;outline-offset:4px}' +
    'ol{padding-inline-start:1.5rem}dl{margin:.6rem 0}dd{margin:0 0 .35rem}dt{font-weight:700}details{border:1px solid #9ba8a2;background:#fcfaf5;padding:.7rem;margin-block:.7rem;border-radius:.5rem;overflow-wrap:anywhere}' +
    'figure{margin:.5rem 0}img{max-inline-size:100%;height:auto}summary{cursor:pointer;font-weight:750}summary span{font-weight:450;margin-inline-start:.4rem}ul{padding-inline-start:1.4rem}.metrics{display:flex;gap:.5rem 1.5rem;flex-wrap:wrap}' +
    '@media print{body,details{background:white;color:black}header,main{max-inline-size:none;padding:.3rem}summary{break-after:avoid}li{break-inside:avoid}}' +
    '</style></head><body><header><a href="#evidence">' + esc(m.jump) + '</a><h1>' + esc(m.title) + '</h1><p>' +
    esc(m.intro) + '</p><p>' + esc(m.privacy) + '</p><ul class="metrics">' +
    filters.map((key, i) => '<li>' + esc(m[key]) + ': <strong>' + totals[i] + '</strong></li>').join('') +
    '</ul></header><main id="evidence" tabindex="-1"><h2>' + esc(m.details) + '</h2>' + content + '</main></body></html>\n';
}

export async function writeEvidenceHtml(outDir, report, options) {
  const file = join(outDir, 'evidence.html');
  await writeFile(file, renderEvidenceHtml(report, options), 'utf8');
  return file;
}
