const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
export const onboardingCss=String.raw`
.start-guide{border:1px solid var(--rule);border-top:3px solid var(--primary);background:var(--surface);padding:clamp(.85rem,2vw,1.25rem);margin:0 0 1.4rem;overflow-wrap:anywhere}
.start-guide h2{font:500 clamp(1.25rem,2.5vw,1.65rem)/1.25 var(--font-display);margin:0;letter-spacing:-.025em}
.start-guide .guide-lead{margin:.4rem 0 .8rem;color:var(--muted);font-size:.94rem}
.start-guide ol{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:.75rem}
.start-guide li{min-width:0;border-top:1px solid var(--rule);padding:.6rem .1rem 0}
.start-guide .guide-number{display:inline-block;color:var(--primary);font-weight:750;margin-right:.35rem;font-variant-numeric:tabular-nums}
.start-guide a{color:var(--primary);font-weight:700;text-decoration:underline;text-underline-offset:.18em;display:inline-flex;align-items:center;min-height:2.75rem}
.start-guide p{margin:.25rem 0;font-size:.92rem}
.start-guide .guide-static{font-weight:700;display:inline-flex;align-items:center;min-height:2.75rem}.start-guide a:focus-visible{outline:2px solid var(--ring);outline-offset:3px}
@media(max-width:700px){.start-guide ol{grid-template-columns:1fr;gap:.35rem}.start-guide li{padding-top:.25rem}.start-guide a{min-height:2.75rem}}
@media print{.start-guide{padding:2.5mm;margin-bottom:3mm;break-inside:avoid}.start-guide ol{grid-template-columns:repeat(3,minmax(0,1fr));gap:2mm}.start-guide a{min-height:0}.start-guide p{font-size:9pt}}
`;
export function renderStartGuide({lang='en',kind='audit',hasIssues=false,hasUnknown=false}={}){
 const ko=lang==='ko',performance=kind==='performance';
 const title=ko?'처음 읽는다면, 여기부터':'Start here if this is your first report';
 const lead=performance?(ko?'확인된 숫자와 아직 확인할 수 없는 숫자를 먼저 구별하세요.':'Separate measured numbers from numbers that are not verified.'):
  (ko?'세 단계만 따라가면 무엇부터 확인하고 고칠지 정할 수 있습니다.':'Three steps will help you decide what to check and fix first.');
 const steps=performance?(ko?[
  ['#performance-data','1. 확인된 수치 보기','클릭, 홈페이지 방문, 상담, 첫 방문과 주문은 서로 다른 결과입니다.'],
  [null,'2. 수치의 기간과 출처 확인','확인되지 않은 값은 0이 아닙니다. 데이터의 실제 기간과 집계 기준을 보세요.'],
  [null,'3. 비교할 수 있는 수치만 판단','같은 범위와 기간의 수치만 비교합니다. 성과 개선을 단정하지 못하면 추가 측정을 계획하세요.']
 ]:[
  ['#performance-data','1. Read confirmed numbers','Clicks, sessions, inquiries, first visits and orders are different results.'],
  [null,'2. Check dates and sources','An unknown value is not zero. Check the actual window and scope.'],
  [null,'3. Compare comparable numbers','Use the same scope and time window. Plan another measurement when impact is unknown.']
 ]):(ko?[
  [hasIssues?'#fix-first':'#verify-first',hasIssues?'1. 먼저 고칠 문제':'1. 먼저 확인할 것',hasIssues?'긴급(P0)·우선(P1) 문제부터 보세요. 기술 점수는 매출이나 실제 문의 건수가 아닙니다.':'확인된 문제가 없더라도 미확인 항목이 남을 수 있습니다.'],
  ['#verify-first','2. 확인되지 않은 항목 보기',hasUnknown?'자료가 부족한 부분입니다. 문제나 정상으로 단정하지 마세요. 대표 주소(canonical), 검색 제외(noindex)는 의도부터 확인하세요.':'확인 필요와 검사하지 않은 항목은 결과가 아니라 검사 범위입니다.'],
  ['#proof-section','3. 근거 확인 후 조치 결정','수정 범위를 승인한 뒤 변경과 검증을 진행합니다. 배포 후 같은 조건으로 다시 검사하세요.']
 ]:[
  [hasIssues?'#fix-first':'#verify-first',hasIssues?'1. Fix first':'1. Verify first',hasIssues?'Start with urgent (P0) and high (P1) confirmed findings. A technical score is not sales or inquiries.':'Unverified items can remain even when no issues were confirmed.'],
  ['#verify-first','2. Review what was not verified','Insufficient evidence is neither an issue nor a pass. Check whether canonical URLs and noindex exclusions are intentional.'],
  ['#proof-section','3. Review proof and decide','Approve changes first. Validate them and recheck after deployment under the same conditions.']
 ]);
 return '<aside class="start-guide" id="start-guide" aria-labelledby="start-guide-title"><h2 id="start-guide-title">'+esc(title)+'</h2><p class="guide-lead">'+esc(lead)+'</p><ol>'+
  steps.map(([href,label,description])=>'<li>'+(href?'<a href="'+esc(href)+'">'+esc(label)+'</a>':'<strong class="guide-static">'+esc(label)+'</strong>')+'<p>'+esc(description)+'</p></li>').join('')+'</ol></aside>';
}
