import { mkdir, open, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { importAggregateMetrics } from './google-readonly.mjs';
import { buildMetricLedger } from './ledger.mjs';

const ko = {
  title: '홈페이지·홍보 성과', note: '클릭, 홈페이지 방문, 상담, 첫 방문, 주문은 서로 다른 지표입니다. 조건이 다른 수치를 합산하지 않습니다.',
  source: '데이터 묶음', period: '측정 기간', proofs: '근거', complete: '확인', confirmed_zero: '확인된 0',
  delayed: '수집 지연', partial: '부분 확인', conflict: '출처 간 불일치', unknown: '미확인',
  suppressed: '비공개 또는 제한', estimated: '추정', no_data: '가져온 집계 자료가 없습니다.',
};
const en = {
  title: 'Website and channel performance',
  note: 'Clicks, site sessions, inquiries, first visits and orders are different metrics. Unmatched cohorts are not combined.',
  source: 'Data set', period: 'Reporting window', proofs: 'Sources', complete: 'Confirmed', confirmed_zero: 'Confirmed zero',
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
const rank = [...metrics.keys()];
const esc = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

export function renderPerformanceHtml(rows, lang = 'en') {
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
    esc(labels.source) + ' ' + (i + 1) + ' · ' + esc(group[0].dimensions.provider) + '</h2><ul>' +
    group.slice().sort((a, b) => rank.indexOf(a.dimensions.metric) - rank.indexOf(b.dimensions.metric)).map(row => {
      const d = row.dimensions;
      const fmt = d.currency ? new Intl.NumberFormat(lang === 'ko' ? 'ko-KR' : 'en-US', { style: 'currency', currency: d.currency }) : number;
      const value = Number.isSafeInteger(row.value) ? fmt.format(d.currency ?
        row.value / 10 ** fmt.resolvedOptions().maximumFractionDigits : row.value) : '—';
      const metric = metrics.get(d.metric)?.[lang === 'ko' ? 0 : 1] ?? '';
      const cohortKey = JSON.stringify(d.filters);
      if (!cohortIds.has(cohortKey)) cohortIds.set(cohortKey, cohortIds.size + 1);
      const cohort = [d.attribution, (lang === 'ko' ? '집계 조건 ' : 'Cohort ') + cohortIds.get(cohortKey)].join(' · ');
      return '<li><strong>' + esc(metric) + '</strong><span class="value">' + esc(value) + '</span><span>' +
        esc(labels[row.state] ?? labels.unknown) + '</span><span>' + esc(labels.period) + ': ' + esc(d.start) + ' ~ ' +
        esc(d.end) + ' · ' + esc(d.timezone) + '</span><span>' + esc(cohort) + '</span><span>' +
        esc(labels.proofs) + ': ' + row.proofs.length + '</span></li>';
    }).join('') + '</ul></section>').join('');
  return '<!doctype html><html lang="' + lang + '"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">' +
    '<title>' + esc(labels.title) + '</title><style>body{font:1rem/1.5 system-ui,sans-serif;background:#f5f3eb;color:#142d2a;margin:0}' +
    'main{max-width:54rem;margin:auto;padding:1rem}ul{list-style:none;padding:0}li{overflow-wrap:anywhere;border:1px solid #9ba8a2;' +
    'border-radius:.5rem;background:#fcfaf5;display:grid;padding:.65rem;margin-bottom:.5rem;gap:.25rem}.value{font-size:1.4rem;font-weight:800}' +
    '@media print{li{break-inside:avoid}}</style><main><h1>' + esc(labels.title) + '</h1><p>' + esc(labels.note) + '</p>' +
    (content || '<p>' + esc(labels.no_data) + '</p>') + '</main></html>\n';
}

export async function writePerformanceReport({ file, outDir, lang }) {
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
  const rows = buildMetricLedger(importAggregateMetrics(text));
  const content = renderPerformanceHtml(rows, lang);
  await mkdir(outDir);
  const html = join(outDir, 'performance.html');
  await writeFile(html, content, { encoding: 'utf8', flag: 'wx' });
  return { html, count: rows.length };
}
