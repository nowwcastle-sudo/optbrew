import { reportThemeCss } from '../report/report-theme.mjs';
import { mkdir, open, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { buildMetricLedger, importAggregateMetrics, metricIsReferenceOnly } from './ledger.mjs';

const ko = {
  keyEventsContext: '참고용 합계입니다. 주요 이벤트의 지정이나 집계 방식이 바뀔 수 있습니다. 실제 문의·방문·주문 건수가 아닙니다.',
  title: '홈페이지·홍보 성과', note: '클릭, 홈페이지 방문, 상담, 첫 방문, 주문은 서로 다른 지표입니다. 조건이 다른 수치를 합산하지 않습니다.',
  source: '데이터 묶음', period: '측정 기간', proofs: '근거',
  api: 'API 조회', official_file: '제공된 공식 형식 파일', operator_file: '운영자가 제공한 집계 파일', fileNotice: '파일 출처와 실제 수치를 별도로 검증하지 않았습니다.', provided: '제공된 값', providedZero: '제공된 0', collected: '수집 시각', coverage: '확정 일별 자료',
  skipCompare: '기간 비교 제외', propertyTotal: '웹 검색 속성 합계', binding: '집계 기준', complete: '확인', confirmed_zero: '확인된 0',
  delayed: '집계 지연', partial: '부분 확인', conflict: '출처 간 불일치', unknown: '미확인',
  suppressed: '비공개 또는 제한', estimated: '추정', no_data: '가져온 집계 자료가 없습니다.',
};
const en = {
  keyEventsContext: 'Reference total only. Key-event settings can change. This is not a count of confirmed inquiries, visits or orders.',
  title: 'Website and channel performance',
  note: 'Clicks, site sessions, inquiries, first visits and orders are different metrics. Unmatched cohorts are not combined.',
  source: 'Data set', period: 'Reporting window', proofs: 'Sources',
  api: 'API query', official_file: 'Provided provider-format export', operator_file: 'Operator-supplied aggregate file', fileNotice: 'File origin and values have not been independently verified.', provided: 'Provided value', providedZero: 'Provided zero', collected: 'Collected at', coverage: 'Final daily records',
  skipCompare: 'Excluded from period comparison', propertyTotal: 'Web search property total', binding: 'Aggregation', complete: 'Confirmed', confirmed_zero: 'Confirmed zero',
  delayed: 'Delayed', partial: 'Partial', conflict: 'Conflicting sources', unknown: 'Unknown',
  suppressed: 'Withheld or limited', estimated: 'Estimate', no_data: 'No aggregate data was imported.',
};
const metrics = new Map([
  ['first_visits_confirmed', ['확인된 첫 방문', 'Confirmed first visits']],
  ['inquiries_received', ['접수된 문의', 'Received inquiries']],
  ['service_starts_confirmed', ['확인된 이용 시작', 'Confirmed service starts']],
  ['orders_confirmed', ['확인된 주문', 'Confirmed orders']],
  ['gross_sales', ['총매출', 'Gross sales']],
  ['refund_amount', ['환불액', 'Refund amount']],
  ['cart_events', ['장바구니 이벤트', 'Cart events']],
  ['analytics_sessions', ['홈페이지 방문 세션', 'Website sessions']],
  ['analytics_key_events', ['분석 도구 내 주요 이벤트', 'Analytics key events']],
  ['search_clicks', ['검색 클릭', 'Search clicks']],
  ['search_impressions', ['검색 노출', 'Search impressions']],
  ['analytics_ad_clicks', ['분석 도구 내 광고 클릭', 'Analytics ad clicks']],
  ['advertising_clicks', ['광고 클릭', 'Advertising clicks']],
  ['advertising_impressions', ['광고 노출', 'Advertising impressions']],
  ['advertising_spend', ['광고 지출', 'Advertising spend']],
]);
const providerNames={
 'google-search-console':['Google Search Console','Google Search Console'],
 'google-analytics':['Google Analytics 4','Google Analytics 4'],
 'naver-search-advisor':['네이버 서치어드바이저','Naver Search Advisor'],
 'ads-platform':['광고 채널','Advertising channel'],
 'commerce-owner':['쇼핑몰 운영자 확인','Store operator records'],
 'service-owner':['서비스 운영자 확인','Service operator records'],
};
const rank = [...metrics.keys()];
const esc = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

const pageText = {
  ko: { title: '페이지별 조회수 (상위 {n}개)', path: '페이지 경로', views: '조회수',
    note: '선택한 GA4 웹 스트림과 호스트 기준입니다. 조회수는 페이지가 열린 횟수이고, 방문자 수나 문의·주문 수가 아닙니다. 주소의 ? 뒤 값은 빠집니다.',
    empty: '이 기간에 기록된 페이지 조회가 없습니다.', unknown: '응답을 확인할 수 없어 페이지별 조회수를 표시하지 않습니다. 0이라는 뜻이 아닙니다.' },
  en: { title: 'Page views by page (top {n})', path: 'Page path', views: 'Views',
    note: 'For the selected GA4 web stream and host. Views count page loads, not visitors, inquiries or orders. Query strings are excluded.',
    empty: 'No page views were recorded in this period.', unknown: 'The response could not be verified, so page views are not shown. This does not mean zero.' },
};
export function renderTopPagesHtml(pages, lang = 'en') {
  if (!pages) return '';
  lang = lang === 'ko' ? 'ko' : 'en';
  const t = pageText[lang], labels = lang === 'ko' ? ko : en;
  const number = new Intl.NumberFormat(lang === 'ko' ? 'ko-KR' : 'en-US');
  const status = labels[pages.state] ?? labels.unknown;
  const head = '<section aria-labelledby="top-pages"><h2 id="top-pages">' + esc(t.title.replace('{n}', pages.limit)) + '</h2><p>' + esc(t.note) + '</p><p>' +
    esc(labels.period + ': ' + pages.start + ' ~ ' + pages.end + ' · ' + pages.timezone + ' · ' + status) + '</p>';
  if (pages.state === 'unknown') return head + '<p class="provisional">' + esc(t.unknown) + '</p></section>';
  if (!pages.pages.length) return head + '<p>' + esc(t.empty) + '</p></section>';
  return head + '<table class="pages"><thead><tr><th scope="col">' + esc(t.path) + '</th><th scope="col">' + esc(t.views) + '</th></tr></thead><tbody>' +
    pages.pages.map(page => '<tr><td>' + esc(page.path) + '</td><td>' + esc(number.format(page.views)) + '</td></tr>').join('') + '</tbody></table></section>';
}

const startGuideCss = String.raw`
.start-guide{border:1px solid var(--rule);border-top:3px solid var(--primary);background:var(--surface);padding:clamp(.85rem,2vw,1.25rem);margin:0 0 1.4rem;overflow-wrap:anywhere}
.start-guide h2{font:500 clamp(1.25rem,2.5vw,1.65rem)/1.25 var(--font-display);margin:0;letter-spacing:-.025em}
.start-guide .guide-lead{margin:.4rem 0 .8rem;color:var(--muted);font-size:.94rem}
.start-guide ol{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:.75rem}
.start-guide li{min-width:0;border-top:1px solid var(--rule);padding:.6rem .1rem 0}
.start-guide a{color:var(--primary);font-weight:700;text-decoration:underline;text-underline-offset:.18em;display:inline-flex;align-items:center;min-height:2.75rem}
.start-guide p{margin:.25rem 0;font-size:.92rem}
.start-guide .guide-static{font-weight:700;display:inline-flex;align-items:center;min-height:2.75rem}.start-guide a:focus-visible{outline:2px solid var(--ring);outline-offset:3px}
@media(max-width:700px){.start-guide ol{grid-template-columns:1fr;gap:.35rem}.start-guide li{padding-top:.25rem}.start-guide a{min-height:2.75rem}}
@media print{.start-guide{padding:2.5mm;margin-bottom:3mm;break-inside:avoid}.start-guide ol{grid-template-columns:repeat(3,minmax(0,1fr));gap:2mm}.start-guide a{min-height:0}.start-guide p{font-size:9pt}}
`;
function renderStartGuide(lang = 'en') {
  const koLang = lang === 'ko';
  const title = koLang ? '처음 읽는다면, 여기부터' : 'Start here if this is your first report';
  const lead = koLang ? '확인된 숫자와 아직 확인할 수 없는 숫자를 먼저 구별하세요.' : 'Separate measured numbers from numbers that are not verified.';
  const steps = koLang ? [
    ['#performance-data', '1. 확인된 수치 보기', '클릭, 홈페이지 방문, 상담, 첫 방문과 주문은 서로 다른 결과입니다.'],
    [null, '2. 수치의 기간과 출처 확인', '확인되지 않은 값은 0이 아닙니다. 데이터의 실제 기간과 집계 기준을 보세요.'],
    [null, '3. 비교할 수 있는 수치만 판단', '같은 범위와 기간의 수치만 비교합니다. 성과 개선을 단정하지 못하면 추가 측정을 계획하세요.'],
  ] : [
    ['#performance-data', '1. Read confirmed numbers', 'Clicks, sessions, inquiries, first visits and orders are different results.'],
    [null, '2. Check dates and sources', 'An unknown value is not zero. Check the actual window and scope.'],
    [null, '3. Compare comparable numbers', 'Use the same scope and time window. Plan another measurement when impact is unknown.'],
  ];
  return '<aside class="start-guide" id="start-guide" aria-labelledby="start-guide-title"><h2 id="start-guide-title">' + esc(title) + '</h2><p class="guide-lead">' + esc(lead) + '</p><ol>' +
    steps.map(([href, label, description]) => '<li>' + (href ? '<a href="' + esc(href) + '">' + esc(label) + '</a>' : '<strong class="guide-static">' + esc(label) + '</strong>') + '<p>' + esc(description) + '</p></li>').join('') + '</ol></aside>';
}

export function renderPerformanceHtml(rows, lang = 'en', pages = null) {
  lang = lang === 'ko' ? 'ko' : 'en';
  const labels = lang === 'ko' ? ko : en;
  const number = new Intl.NumberFormat(lang === 'ko' ? 'ko-KR' : 'en-US');
  const groups = new Map();
  const cohortIds = new Map();
  for (const row of rows) {
    const d = row.dimensions;
    const group = JSON.stringify([d.provider, d.account, d.asset]);
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(row);
  }
  const content = [...groups.values()].map((group, i) => '<section aria-labelledby="group-' + i + '"><h2 id="group-' + i + '">' +
    esc(labels.source) + ' ' + (i + 1) + ' · ' + esc(providerNames[group[0].dimensions.provider]?.[lang==='ko'?0:1]??group[0].dimensions.provider) + '</h2><ul>' +
    group.slice().sort((a, b) => rank.indexOf(a.dimensions.metric) - rank.indexOf(b.dimensions.metric)).map(row => {
      const d = row.dimensions;
      const fmt = d.currency ? new Intl.NumberFormat(lang === 'ko' ? 'ko-KR' : 'en-US', { style: 'currency', currency: d.currency }) : number;
      const value = Number.isSafeInteger(row.value) ? fmt.format(d.currency ?
        row.value / 10 ** fmt.resolvedOptions().maximumFractionDigits : row.value) : '—';
      const metric = row.state === 'estimated' && d.metric === 'orders_confirmed'
        ? (lang === 'ko' ? '주문 추정(확정 주문 아님)' : 'Estimated orders (not confirmed)')
        : metrics.get(d.metric)?.[lang === 'ko' ? 0 : 1] ?? '';
      const cohortKey = JSON.stringify(d.filters);
      if (!cohortIds.has(cohortKey)) cohortIds.set(cohortKey, cohortIds.size + 1);
      const attribution = lang === 'ko' ? {platform:'플랫폼 집계',provider_session:'방문 세션 기준',
        owner_confirmed:'운영자가 확인한 결과',none:'별도 귀속 없음'}[d.attribution] ?? d.attribution : d.attribution;
      const cohort = [attribution, (lang === 'ko' ? '집계 조건 ' : 'Cohort ') + cohortIds.get(cohortKey)].join(' · ');
      const timezone = lang === 'ko' && d.timezone === 'America/Los_Angeles' ? '미국 태평양 시간 (America/Los_Angeles)' : d.timezone;
      const referenceOnly = metricIsReferenceOnly(d.metric);
      const provisional = !['complete', 'confirmed_zero'].includes(row.state);
      const operatorOnly = row.proofs.length > 0 && row.proofs.every(proof => proof.source === 'operator_file');
      const reportedState = operatorOnly && row.state === 'complete' ? labels.provided :
        operatorOnly && row.state === 'confirmed_zero' ? labels.providedZero : (labels[row.state] ?? labels.unknown);
      const status = [reportedState, (provisional || referenceOnly) ? labels.skipCompare : null].filter(Boolean).join(' · ');
      const propertyScope=d.filters.segment_code==='gsc-domain'?(lang==='ko'?'도메인 전체 집계':'Domain property total'):d.filters.segment_code==='gsc-url-prefix'?(lang==='ko'?'URL 접두어 집계':'URL-prefix property total'):labels.propertyTotal;
      const gaScope=d.definition==='core-web-stream-exact-page-v1'?(lang==='ko'?'선택 웹 스트림·지정 페이지 활동 기준 (하위 페이지 미포함)':'Selected web stream and exact page activity (descendant pages excluded)'):d.definition==='core-web-stream-host-calendar-v1'?(lang==='ko'?'선택 웹 스트림·전체 호스트 활동 기준 (개별 경로·방문자 수 아님)':'Selected web stream and entire host activity (not path-specific or unique visitors)'):(lang==='ko'?'GA4 속성 전체 집계 (개별 사이트 지표 아님)':'GA4 property total (not isolated website metrics)');
      const method = d.provider === 'google-search-console' ? propertyScope + ' · ' + cohort : d.provider==='google-analytics'?gaScope+' · '+cohort:cohort;
      const proofRows = row.proofs.map(proof => {
        const stamp = typeof proof.collected_at === 'string' &&
          /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(proof.collected_at) ?
          proof.collected_at.slice(0,16).replace('T',' ') + ' UTC' : labels.unknown;
        const availability = proof.coverage ? ' · ' + labels.coverage + ': ' +
          proof.coverage.observed_days + '/' + proof.coverage.requested_days + (lang === 'ko' ? '일' : ' days') : '';
        const differingValue = (row.state === 'conflict' || proof.state === 'estimated') && Number.isSafeInteger(proof.value) ?
          ' · ' + fmt.format(d.currency ? proof.value / 10 ** fmt.resolvedOptions().maximumFractionDigits : proof.value) : '';
        return '<li><strong>' + esc(labels[proof.source] ?? labels.unknown) + '</strong> · ' +
          esc(proof.source === 'operator_file' && proof.state === 'complete'
            ? (proof.value === 0 ? labels.providedZero : labels.provided) : (labels[proof.state] ?? labels.unknown)) +
          differingValue + '<span>' +
          esc(labels.collected + ': ' + stamp + availability) + '</span></li>';
      }).join('');
      const types = [...new Set(row.proofs.map(proof => labels[proof.source] ?? labels.unknown))];
      return '<li class="record"><strong>' + esc(metric) + '</strong><span class="value">' + esc(value) +
        '</span><span class="' + ((provisional || referenceOnly) ? 'provisional' : 'confirmed') + '">' + esc(status) +
        '</span>' + (row.proofs.some(proof => proof.source !== 'api') ? '<span>' + esc(labels.fileNotice) + '</span>' : '') + (referenceOnly ? '<span>' + esc(labels.keyEventsContext) + '</span>' : '') +
        '<span>' + esc(labels.period) + ': ' + esc(d.start) + ' ~ ' + esc(d.end) + ' · ' + esc(timezone) +
        '</span><span>' + esc(labels.binding + ': ' + method) + '</span><details><summary>' +
        esc(labels.proofs + ' ' + row.proofs.length + ' · ' + types.join(' / ')) +
        '</summary><ol class="proof-list">' + proofRows + '</ol></details></li>';
    }).join('') + '</ul></section>').join('');
  return '<!doctype html><html lang="' + lang + '"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">' +
    '<title>' + esc(labels.title) + '</title><style>' + reportThemeCss + startGuideCss + '*,*::before,*::after{box-sizing:border-box}body{margin:0;font:15px/1.65 var(--font-sans);color:var(--fg);background:var(--bg);font-variant-numeric:tabular-nums}h1,h2{font-family:var(--font-display);font-weight:500;line-height:1.2;letter-spacing:-.025em}h1{font-size:clamp(2rem,5vw,3.25rem)}h2{font-size:clamp(1.4rem,2.5vw,1.9rem)}.frame{width:min(100% - clamp(1.5rem,6vw,5.5rem),76rem);margin-inline:auto}.utility{border-bottom:1px solid var(--rule);background:var(--bg)}.utility .frame{min-height:3.75rem;display:flex;align-items:center;gap:1rem;flex-wrap:wrap}.wordmark{font-size:1.3rem;font-weight:700;letter-spacing:-.04em}.utility-spec{font:.68rem/1.5 var(--font-mono);text-transform:uppercase;color:var(--muted)}main{padding-block:1rem 3rem;overflow-wrap:anywhere}main>p{color:var(--muted);max-width:62ch}section{margin-block:2rem}section>ul{list-style:none;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,21rem),1fr));gap:.85rem;align-items:start}.record{min-width:0;border:1px solid var(--rule);border-radius:2px;background:var(--surface);display:grid;padding:1.15rem;gap:.35rem}.value{font:600 clamp(1.8rem,4vw,2.65rem)/1.2 var(--font-display);letter-spacing:-.025em}.provisional{color:var(--warn);font-weight:750}.confirmed{color:var(--pass);font-weight:750}summary{cursor:pointer;font-weight:650;min-height:2.75rem;align-content:center}summary:focus-visible{outline:2px solid var(--ring);outline-offset:3px}.proof-list{padding-inline-start:1.5rem;margin:.2rem 0}.proof-list li span{display:block;color:var(--muted)}table.pages{width:100%;border-collapse:collapse;background:var(--surface)}table.pages th,table.pages td{text-align:start;padding:.5rem .75rem;border-bottom:1px solid var(--rule)}table.pages td:last-child,table.pages th:last-child{text-align:end;white-space:nowrap}@media print{section>ul{display:block}.record{margin-bottom:.55rem}.record,.proof-list li{break-inside:avoid}.utility{border-bottom:1px solid var(--rule-strong)}}</style><header class="utility"><div class="frame"><span class="wordmark">optbrew</span><span class="utility-spec">Performance</span></div></header><main class="frame"><h1>' + esc(labels.title) + '</h1><p>' + esc(labels.note) + '</p>' +
    renderStartGuide(lang) + '<div id="performance-data">' + (content || '<p>' + esc(labels.no_data) + '</p>') + renderTopPagesHtml(pages, lang) + '</div></main></html>\n';
}

export async function readAggregateFile(file) {
  const handle = await open(file, 'r');
  let text;
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 1_000_000) throw new TypeError('Aggregate file exceeds limits');
    const buffer = Buffer.alloc(1_000_001);
    let remaining = buffer.length;
    while (remaining > 0) {
      const offset = buffer.length - remaining;
      const { bytesRead } = await handle.read(buffer, offset, remaining, offset);
      if (!bytesRead) break;
      remaining -= bytesRead;
    }
    if (!remaining) throw new TypeError('Aggregate file exceeds limits');
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, buffer.length - remaining));
  } finally { await handle.close(); }
  return importAggregateMetrics(text);
}
export async function writePerformanceReport({file,outDir,lang}) {
  return writePerformanceRows({rows:await readAggregateFile(file),outDir,lang});
}
export async function writePerformanceRows({rows:input,outDir,lang,pages=null}) {
  const rows=buildMetricLedger(input);
  const content = renderPerformanceHtml(rows, lang, pages);
  await mkdir(outDir);
  const html = join(outDir, 'performance.html');
  await writeFile(html, content, { encoding: 'utf8', flag: 'wx' });
  return { html, count: rows.length };
}
