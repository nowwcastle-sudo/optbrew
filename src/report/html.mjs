import { reportThemeCss } from './report-theme.mjs';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { VERSION } from '../config.mjs';
import { esc } from '../html.mjs';
import { messages as en } from '../i18n/en.mjs';
import { messages as ko } from '../i18n/ko.mjs';
import { fixExample, placeNote } from './fix-examples.mjs';
import { problemChanges, problemSource, problemsOf } from './problems.mjs';
import { compareGateNote, entryGateNote, gateNextSteps, gateStatus, ifFixedNote, outsideScoreNote, partialRunNote, readinessText } from './gate-note.mjs';
import { aiEvidence, evidenceLine, verdictLabel } from './ai-findings.mjs';
import { approvedVisualCrop } from './visual-crops.mjs';

function viewer() {
  'use strict';
  const { report, translations, initialLang, version, howTo = {}, visualCrops = [] } = JSON.parse(document.getElementById('optbrew-data').textContent);
  const root = document.getElementById('optbrew-viewer');
  const previewTabs = ['google_serp', 'naver_serp', 'og_card', 'ai_markdown'];
  const pages = report.pages ?? [];
  const target = report.target ?? {};
  const planes = report.planes ?? {};
  const fixes = [...(report.clusters ?? [])];
  const hasEvidence = Boolean(report.semantic_judgments?.length || report.field_telemetry || report.diagnostic_evidence?.version === 1 || visualCrops.length);
  const tabs = ['clusters', 'preview', ...(hasEvidence ? ['evidence'] : []), ...(report.competitor ? ['competitor'] : []), ...(report.diff ? ['compare'] : [])];
  const engineNames = { google: 'Google', naver: 'Naver', ai: 'AI' };
  const outcomes = ['passed', 'failed', 'partial', 'unknown'];
  let lang = initialLang, tab = fixes.length === 0 && hasEvidence ? 'evidence' : tabs[0], previewTab = previewTabs[0], page = 0, query = '', severity = '';
  let theme = 'light';
  let activeTerm = null, lastTermTrigger = null, tourStep = -1, nudgeDismissed = true, showPanel = null, tourReturnFocus = null, tourInert = [];
  let m = translations[lang], ui = m.dashboard, refs = {};

  function el(tag, value, className) {
    const node = document.createElement(tag);
    if (value != null) node.textContent = String(value);
    if (className) node.className = className;
    return node;
  }
  function button(label, action) {
    const node = el('button', label);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  }
  function displayRoute(value) {
    if (target.preview_source === 'static_files') {
      try {
        const url = new URL(value);
        if (['static-preview.invalid', '127.0.0.1', 'localhost'].includes(url.hostname)) return url.pathname;
      } catch {}
    }
    return value;
  }
  function link(value, label = value) {
    if (target.preview_source === 'static_files') return el('span', label === value ? displayRoute(value) : label);
    try {
      const url = new URL(value);
      if ((url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password) {
        const anchor = el('a', label);
        anchor.href = url.href;
        anchor.rel = 'noreferrer';
        return anchor;
      }
    } catch {}
    return el('span', label);
  }
  function select(label, items, chosen, change) {
    const holder = el('label', label);
    const node = el('select');
    for (const [value, text] of items) {
      const option = el('option', text);
      option.value = value;
      node.append(option);
    }
    node.value = chosen;
    node.addEventListener('change', () => change(node.value));
    holder.append(node);
    return holder;
  }
  function tabBar(keys, current, label, selectTab, className = 'tabs') {
    const nav = el('nav', null, className);
    nav.setAttribute('aria-label', label);
    const buttons = keys.map(key => button(m[key], () => {
      markActive(key);
      selectTab(key);
    }));
    function markActive(active) {
      buttons.forEach((item, i) => item.setAttribute('aria-pressed', String(keys[i] === active)));
    }
    markActive(current);
    nav.append(...buttons);
    return nav;
  }
  function helpDot(termKey, labelText) {
    const info = m.glossary?.[termKey];
    if (!info) return null;
    const dot = button('?', event => {
      event?.stopPropagation?.();
      openTerm(termKey, dot);
    });
    dot.className = 'help-dot';
    dot.setAttribute('aria-label', (labelText || info.term) + ' · ' + m.learnMore);
    dot.setAttribute('aria-expanded', String(activeTerm === termKey));
    return dot;
  }
  function closeTerm(restoreFocus = false) {
    const trigger = lastTermTrigger;
    lastTermTrigger = null;
    activeTerm = null;
    refs.termPop?.replaceChildren?.();
    refs.termPop?.setAttribute('hidden', '');
    for (const dot of root.querySelectorAll?.('.help-dot') ?? []) dot.setAttribute('aria-expanded', 'false');
    if (restoreFocus) trigger?.focus?.();
  }
  function openTerm(termKey, anchor) {
    if (activeTerm === termKey) { closeTerm(true); return; }
    const info = m.glossary?.[termKey];
    if (!info || !refs.termPop) return;
    activeTerm = termKey;
    lastTermTrigger = anchor ?? null;
    for (const dot of root.querySelectorAll?.('.help-dot') ?? []) dot.setAttribute('aria-expanded', 'false');
    anchor?.setAttribute?.('aria-expanded', 'true');
    const head = el('div', null, 'term-head');
    const closeBtn = button(m.close, () => closeTerm(true));
    closeBtn.className = 'popover-close';
    head.append(el('strong', info.term), closeBtn);
    const dl = el('dl', null, 'glossary-dl');
    for (const [label, value] of [[m.glossaryWhat, info.what], [m.glossaryWhy, info.why],
      [m.glossaryGood, info.good], [m.glossaryTypical, info.typical]]) {
      const row = el('div', null, 'glossary-item');
      row.append(el('dt', label), el('dd', value));
      dl.append(row);
    }
    refs.termPop.replaceChildren(head, dl);
    refs.termPop.removeAttribute?.('hidden');
    closeBtn.focus?.();
    const w = globalThis.innerWidth ?? 1360;
    const h = globalThis.innerHeight ?? 900;
    if (w > 820 && anchor?.getBoundingClientRect) {
      const rect = anchor.getBoundingClientRect();
      const left = Math.max(12, Math.min(rect.left, w - 372));
      const preferBottom = rect.bottom + 8 + 260 <= h;
      const top = preferBottom ? rect.bottom + 8 : Math.max(12, rect.top - 268);
      refs.termPop.setAttribute('style', 'left:' + Math.round(left) + 'px;top:' + Math.round(top) + 'px');
    } else {
      refs.termPop.removeAttribute?.('style');
    }
  }
  function resolveTourTarget(step) {
    if (!step) return refs.verdict;
    const map = {
      '.verdict-ledger': refs.verdict,
      '.score-ledger': refs.scoreLedger,
      '.fix-row': refs.firstFixRow ?? refs.panel,
      '.panel': refs.panel,
      '.preview-stage': refs.previewStage ?? refs.panel,
      '.glossary-row': refs.firstGlossaryRow ?? refs.glossary,
      '#glossary-section': refs.glossary,
    };
    return map[step.target] ?? refs.verdict;
  }
  function liveSummaryFor(stepId) {
    const isKo = lang === 'ko';
    if (stepId === 'verdict') {
      const status = report.readiness_text?.[lang] ?? m[report.ship_readiness ?? 'unknown'] ?? m.unknown;
      const p0 = report.p0_fail_count ?? 0;
      const p1 = (report.p1_fail_count ?? 0) + (report.content_p1_count ?? 0);
      const lcp = report.render?.lab_cwv?.lcp_ms;
      const lcpPart = lcp == null ? '' : ' · Lab LCP ' + Math.round(lcp) + 'ms';
      return isKo ? '이 사이트 현황: ' + status + ' · 매우 급함 ' + p0 + '건 · 급함 ' + p1 + '건' + lcpPart :
        'This site: ' + status + ' · P0 ' + p0 + ' · P1 ' + p1 + lcpPart;
    }
    if (stepId === 'planes') {
      const p1s = planes.plane1_technical?.score ?? m.unknown;
      const p2s = planes.plane2_semantic?.score ?? m.unknown;
      const p3s = planes.plane3_field?.score ?? m.unknown;
      return isKo ? '현재 점수: 기술 ' + p1s + ' · 의미/AI ' + p2s + ' · 실사용 ' + p3s :
        'Current scores: Tech ' + p1s + ' · Semantic/AI ' + p2s + ' · Field ' + p3s;
    }
    if (stepId === 'fix-row') {
      const topFix = fixes[0];
      if (!topFix) return isKo ? '현재 수정이 필요한 오류가 없습니다.' : 'No open fixes found in this report.';
      const label = m.checks[topFix.check_id]?.[0] ?? topFix.check_id;
      return isKo ?
        '1순위 항목: [' + (m.severities?.[topFix.severity] ?? topFix.severity) + '] ' + label + ' (영향 ' + topFix.affected_urls.length + '페이지 · ' + m.roi + ' ' + topFix.roi_score + ')' :
        'Top priority: [' + topFix.severity + '] ' + label + ' (' + topFix.affected_urls.length + ' pages · ' + m.roi + ' ' + topFix.roi_score + ')';
    }
    if (stepId === 'preview') {
      const activePage = pages?.[page] ?? pages?.[0];
      const rawTitle = String(activePage?.previews?.google_serp?.title ??
        activePage?.previews?.naver_serp?.title ?? activePage?.url ?? '—');
      const title = rawTitle.length > 44 ? rawTitle.slice(0, 44) + '…' : rawTitle;
      return isKo ? '보고 있는 페이지 (' + pages.length + '개 중 1개): ' + title :
        'Previewing page (1 of ' + pages.length + '): ' + title;
    }
    if (stepId === 'glossary-row') {
      const gCount = Object.keys(m.glossary ?? {}).length;
      const eCount = report.semantic_judgments?.length ?? 0;
      return isKo ? '수록 용어 ' + gCount + '개' + (eCount ? ' · 판정 근거 ' + eCount + '건 확인 가능' : '') :
        gCount + ' metrics explained' + (eCount ? ' · ' + eCount + ' verified evidence quotes' : '');
    }
    return '';
  }
  function positionNudge() {
    if (!refs.tourNudge || !refs.tourBtn || refs.tourNudge.hasAttribute?.('hidden')) return;
    const rect = refs.tourBtn.getBoundingClientRect?.();
    if (!rect || rect.width === 0) return;
    const w = globalThis.innerWidth ?? 1360;
    const boxW = Math.min(288, w - 24);
    const idealLeft = rect.left + rect.width / 2 - boxW / 2;
    const left = Math.max(12, Math.min(idealLeft, w - boxW - 12));
    const top = Math.max(12, rect.bottom + 12);
    const arrowX = Math.max(18, Math.min(boxW - 18, rect.left + rect.width / 2 - left));
    refs.tourNudge.setAttribute?.('style', 'left:' + Math.round(left) + 'px;top:' + Math.round(top) + 'px;width:' +
      Math.round(boxW) + 'px;--arrow-x:' + Math.round(arrowX) + 'px');
  }
  function syncNudge() {
    if (refs.tourBtn) refs.tourBtn.className = nudgeDismissed ? 'tour-button' : 'tour-button has-beacon';
    if (!refs.tourNudge) return;
    if (nudgeDismissed || tourStep >= 0) {
      refs.tourNudge.setAttribute?.('hidden', '');
      refs.tourNudge.replaceChildren?.();
      return;
    }
    const nudgeHead = el('div', null, 'nudge-head');
    const nudgeClose = button(m.close, () => { nudgeDismissed = true; syncNudge(); });
    nudgeClose.className = 'popover-close';
    nudgeHead.append(el('span', m.tourNudgeTitle, 'nudge-title'), nudgeClose);
    const nudgeStart = button(m.tourNudgeStart, () => startGuidedTour());
    nudgeStart.className = 'primary-button nudge-cta';
    const nudgeActions = el('div', null, 'nudge-actions');
    nudgeActions.append(nudgeStart);
    refs.tourNudge.replaceChildren(nudgeHead, el('p', m.tourNudgeBody, 'nudge-body'), nudgeActions);
    refs.tourNudge.removeAttribute?.('hidden');
    positionNudge();
  }
  function startGuidedTour(stepIndex = 0) {
    tourReturnFocus = globalThis.document?.activeElement ?? refs.tourBtn ?? null;
    nudgeDismissed = true;
    tourStep = Math.max(0, Math.min((m.tourSteps?.length ?? 1) - 1, stepIndex));
    syncNudge();
    syncTour();
  }
  function syncTour() {
    if (!refs.tourLayer) return;
    if (tourStep < 0 || !m.tourSteps?.length) {
      refs.tourLayer.setAttribute?.('hidden', '');
      refs.tourPop?.replaceChildren?.();
      for (const node of tourInert) node.removeAttribute?.('inert');
      tourInert = [];
      tourReturnFocus?.focus?.();
      tourReturnFocus = null;
      syncNudge();
      return;
    }
    nudgeDismissed = true;
    syncNudge();
    closeTerm();
    const step = m.tourSteps[tourStep];
    if (step.tab && tabs.includes(step.tab) && tab !== step.tab) {
      tab = step.tab;
      const navButtons = refs.mainTabs?.querySelectorAll?.('button') ?? [];
      navButtons.forEach((btn, i) => btn.setAttribute?.('aria-pressed', String(tabs[i] === tab)));
      showPanel?.();
    }
    if (step.openGlossary && refs.glossary) refs.glossary.open = true;
    const targetNode = resolveTourTarget(step);
    const w = globalThis.innerWidth ?? 1360;
    const h = globalThis.innerHeight ?? 900;
    if (w <= 820) {
      targetNode?.scrollIntoView?.({ behavior: 'auto', block: 'start' });
    } else {
      const preRect = targetNode?.getBoundingClientRect?.();
      if (preRect && (preRect.top < 24 || preRect.bottom > h - 380)) {
        targetNode?.scrollIntoView?.({ behavior: 'auto', block: 'start' });
        globalThis.window?.scrollBy?.(0, -28);
      }
    }
    const count = el('span', m.tourStepLabel + ' ' + String(tourStep + 1) + ' / ' + String(m.tourSteps.length), 'section-index');
    const closeBtn = button(m.close, () => { tourStep = -1; syncTour(); });
    closeBtn.className = 'popover-close';
    const top = el('div', null, 'term-head');
    top.append(count, closeBtn);
    const children = [top, el('h3', step.title)];
    if (step.lead) children.push(el('p', step.lead, 'tour-lead'));
    const live = liveSummaryFor(step.id);
    if (live) children.push(el('p', live, 'tour-live'));
    if (step.points?.length) {
      const list = el('ul', null, 'tour-points');
      for (const point of step.points) list.append(el('li', point));
      children.push(list);
    }
    const dots = el('div', null, 'tour-dots');
    m.tourSteps.forEach((item, index) => {
      const dot = button('', () => { tourStep = index; syncTour(); });
      dot.className = index === tourStep ? 'tour-dot active' : 'tour-dot';
      dot.setAttribute('aria-label', m.tourStepLabel + ' ' + (index + 1) + ': ' + item.title);
      if (index === tourStep) dot.setAttribute('aria-current', 'step');
      dots.append(dot);
    });
    const nav = el('div', null, 'tour-nav');
    const prevBtn = button(m.prev, () => { if (tourStep > 0) { tourStep--; syncTour(); } });
    prevBtn.disabled = tourStep === 0;
    const last = tourStep === m.tourSteps.length - 1;
    const nextBtn = button(last ? m.finish : m.next, () => {
      if (last) tourStep = -1;
      else tourStep++;
      syncTour();
    });
    nextBtn.className = 'primary-button';
    nav.append(prevBtn, nextBtn);
    const footer = el('div', null, 'tour-footer');
    footer.append(dots, nav);
    children.push(footer);
    refs.tourPop?.replaceChildren?.(...children);
    refs.tourLayer.removeAttribute?.('hidden');
    if (!tourInert.length) {
      for (const node of root.children ?? []) {
        if (node !== refs.tourLayer && !node.hasAttribute?.('inert')) {
          node.setAttribute?.('inert', '');
          tourInert.push(node);
        }
      }
    }
    refs.tourPop?.setAttribute?.('tabindex', '-1');
    refs.tourPop?.focus?.();
    positionTour(targetNode);
    globalThis.requestAnimationFrame?.(() => {
      if (tourStep >= 0) positionTour(resolveTourTarget(m.tourSteps?.[tourStep]));
    });
  }
  function positionTour(targetNode) {
    if (!refs.tourSpot || !refs.tourPop) return;
    const w = globalThis.innerWidth ?? 1360;
    const h = globalThis.innerHeight ?? 900;
    const rect = targetNode?.getBoundingClientRect?.();
    if (!rect || rect.width === 0) {
      refs.tourSpot.removeAttribute?.('style');
      refs.tourPop.removeAttribute?.('style');
      refs.tourPop.removeAttribute?.('data-side');
      return;
    }
    const pad = 6;
    const left = Math.max(8, Math.min(w - 24, rect.left - pad));
    const top = Math.max(8, Math.min(h - 24, rect.top - pad));
    const right = Math.max(left + 16, Math.min(w - 8, rect.right + pad));
    const bottom = Math.max(top + 16, Math.min(h - 8, rect.bottom + pad));
    const width = right - left;
    const height = bottom - top;
    refs.tourSpot.setAttribute?.('style', 'left:' + Math.round(left) + 'px;top:' + Math.round(top) + 'px;width:' +
      Math.round(width) + 'px;height:' + Math.round(height) + 'px');
    if (w > 820) {
      const popRect = refs.tourPop.getBoundingClientRect?.();
      const pW = popRect && popRect.width > 0 ? Math.min(popRect.width, w - 32) : 384;
      const pH = popRect && popRect.height > 0 ? popRect.height : 280;
      const gap = 14;
      const edge = 16;
      const clampX = x => Math.max(edge, Math.min(x, w - pW - edge));
      const clampY = y => Math.max(edge, Math.min(y, h - pH - edge));
      let side = 'bottom', pLeft = clampX(left), pTop = clampY(h - pH - edge);
      if (bottom + gap + pH <= h - edge) {
        side = 'bottom'; pLeft = clampX(left); pTop = bottom + gap;
      } else if (top - gap - pH >= edge) {
        side = 'top'; pLeft = clampX(left); pTop = top - gap - pH;
      } else if (right + gap + pW <= w - edge) {
        side = 'right'; pLeft = right + gap; pTop = clampY(top);
      } else if (left - gap - pW >= edge) {
        side = 'left'; pLeft = left - gap - pW; pTop = clampY(top);
      } else {
        side = 'bottom'; pLeft = clampX(w - pW - edge); pTop = clampY(h - pH - edge);
      }
      refs.tourPop.setAttribute?.('data-side', side);
      refs.tourPop.setAttribute?.('style', 'left:' + Math.round(pLeft) + 'px;top:' + Math.round(pTop) + 'px');
    } else {
      refs.tourPop.setAttribute?.('data-side', 'sheet');
      refs.tourPop.removeAttribute?.('style');
    }
  }
  function metric(label, value, tone = '', unit = '', termKey = '', grade = null) {
    const cell = el('div', null, tone ? 'metric ' + tone : 'metric');
    const head = el('div', null, 'metric-head');
    head.append(el('span', label));
    const dot = termKey ? helpDot(termKey, label) : null;
    if (dot) head.append(dot);
    const figure = el('strong', unit ? value + ' ' + unit : value);
    if (unit) {
      figure.setAttribute('data-value', value);
      figure.setAttribute('data-unit', unit);
    }
    cell.append(head, figure);
    if (grade) cell.append(el('span', grade[0], 'metric-grade ' + grade[1]));
    return cell;
  }
  function utilityBar(languageToggle) {
    const header = el('header', null, 'utility');
    const frame = el('div', null, 'frame utility-inner');
    const identity = el('div', null, 'identity');
    const engines = (target.engines ?? []).map(engine =>
      Object.hasOwn(engineNames, engine) ? engineNames[engine] : engine);
    const spec = el('div', null, 'utility-spec');
    spec.append(el('span', version), el('span', report.mode ?? 'audit'));
    if (engines.length) spec.append(el('span', engines.join(' · ')));
    identity.append(el('strong', 'optbrew', 'wordmark'), spec);
    const actions = el('div', null, 'utility-actions');
    const tourBtn = button(m.startTour, () => startGuidedTour());
    tourBtn.className = nudgeDismissed ? 'tour-button' : 'tour-button has-beacon';
    refs.tourBtn = tourBtn;
    const themeToggle = button('', () => {
      theme = theme === 'light' ? 'dark' : 'light';
      syncTheme();
    });
    themeToggle.className = 'theme-toggle';
    function syncTheme() {
      const dark = theme === 'dark';
      document.documentElement.setAttribute?.('data-theme', theme);
      refs.workspace?.setAttribute?.('data-theme', theme);
      if (!document.documentElement.setAttribute) root.setAttribute('data-theme', theme);
      themeToggle.textContent = dark ? ui.light : ui.dark;
      themeToggle.setAttribute('aria-label', ui.theme + ' · ' + themeToggle.textContent);
    }
    syncTheme();
    actions.append(tourBtn, themeToggle, languageToggle);
    frame.append(identity, actions);
    header.append(frame);
    return header;
  }
  function operatorStartGuide() {
    const ko = lang === 'ko';
    const box = el('section', null, 'operator-start-guide');
    box.setAttribute('aria-labelledby', 'operator-start-title');
    const heading = el('h2', ko ? '처음 읽는다면, 여기부터' : 'Start here if this is your first report');
    heading.id = 'operator-start-title';
    box.append(heading, el('p', ko ? '점수보다 먼저, 고칠 문제와 확인이 필요한 항목을 구분하세요.' : 'Before reviewing the scores, distinguish what to fix from what still needs evidence.', 'guide-lead'));
    const list = el('ol', null, 'operator-start-steps');
    const confirmed = fixes.length > 0 || (report.diagnostic_evidence?.observations ?? []).some(row => row?.status === 'confirmed_issue');
    const select = targetTab => { if (!tabs.includes(targetTab)) targetTab = 'clusters'; query = ''; severity = ''; if (tab === targetTab) showPanel(); else jumpToTab(targetTab); refs.panel?.setAttribute('tabindex', '-1'); refs.panel?.focus?.(); refs.panel?.scrollIntoView?.({ behavior: 'auto', block: 'start' }); };
    const items = ko ? [
      [confirmed ? '1. 먼저 고칠 문제' : '1. 확인된 근거부터 보기', confirmed ? '실제로 확인한 문제를 우선순위대로 검토합니다.' : '문제가 없다는 뜻이 아닙니다. 미확인 항목을 먼저 확인하세요.', () => select(confirmed ? 'clusters' : 'evidence')],
      ['2. 결과가 나온 이유 확인', '간단한 설명·측정 근거·실제 확인 위치를 보세요. 아직 측정하지 않은 값은 정상으로 해석하지 않습니다.', () => select('evidence')],
      ['3. 조치 순서 보기', '수정 범위를 승인한 뒤 검증합니다. 배포 후 같은 조건으로 다시 검사해 변경 효과를 확인하세요.', () => startGuidedTour((m.tourSteps?.length ?? 1) - 1)],
    ] : [
      [confirmed ? '1. Fix first' : '1. Review evidence first', confirmed ? 'Review confirmed issues in priority order.' : 'No confirmed issue is not proof of a healthy site. Review unverified items.', () => select(confirmed ? 'clusters' : 'evidence')],
      ['2. See why a result appears', 'Review the explanation, measured evidence and observed page. Not measured does not mean passed.', () => select('evidence')],
      ['3. Review next steps', 'Approve the scope, validate changes, then recheck after deployment under the same conditions.', () => startGuidedTour((m.tourSteps?.length ?? 1) - 1)],
    ];
    for (const [name, description, action] of items) {
      const item = el('li');
      const btn = button(name, action);
      btn.className = 'operator-start-action';
      item.append(btn, el('p', description));
      list.append(item);
    }
    box.append(list);
    const map = pageNumberMap();
    if (map) box.append(map);
    return box;
  }

  function customerPathCheck() {
    const groups = report.private_broken_links ?? [];
    if (!groups.length) return null;
    const ko = lang === 'ko';
    const staticFiles = target.preview_source === 'static_files';
    const section = el('section', null, 'action-brief customer-path-check');
    section.append(el('span', ko ? '고객 행동 경로' : 'Customer action paths', 'action-brief-kicker'),
      el('h2', ko ? '문의·구매 버튼의 연결부터 확인하세요' : 'Check inquiry and purchase link destinations'),
      el('p', ko ? '아래는 확인된 내부 링크 오류입니다. 고객의 주요 행동과 관련 있다면 기술 점수와 별도로 우선 확인하세요.' :
        'These internal link failures were observed. If they affect a key customer task, check them regardless of the technical score.'));
    const list = el('ul', null, 'customer-path-list');
    for (const group of groups.slice(0, 5)) {
      const item = el('li');
      const result = staticFiles ? (ko ? '파일 확인 결과 ' : 'File resolution ') : 'HTTP ';
      item.append(el('strong', group.destination_path + ' · ' + result + group.status));
      for (const source of group.sources.slice(0, 3)) {
        item.append(el('span', source.page_path + (source.labels.length ? ' — ' + source.labels.join(' / ') : ''), 'customer-path-source'));
      }
      if (group.source_count > 3) item.append(el('span', '+' + (group.source_count - 3), 'customer-path-source'));
      list.append(item);
    }
    if (groups.length > 5) section.append(el('p', ko ? '관련 경로 일부를 표시합니다. 나머지는 링크 문제 목록에서 확인하세요.' : 'Showing a sample of affected destinations. See the related link findings for more.'));
    section.append(list, el('p', ko ? '실제 문의 접수·결제 실패나 매출 손실을 확인한 것은 아닙니다.' :
      'This does not establish actual inquiry or payment failure, or lost sales.'));
    const action = button(ko ? '관련 링크 문제 모두 보기' : 'See all related link findings', () => {
      query = 'internal-links-healthy'; severity = '';
      if (tab === 'clusters') showPanel(); else jumpToTab('clusters', refs.panel);
      refs.panel?.setAttribute('tabindex', '-1');
      refs.panel?.focus();
    });
    action.className = 'action-brief-link';
    section.append(action);
    return section;
  }
  function pageNumberMap() {
    if (!pages.length) return null;
    const ko = lang === 'ko';
    const details = el('details', null, 'sieve-panel page-number-map');
    details.id = 'page-number-map';
    details.append(el('summary', ko ? '페이지 번호와 주소 대조표' : 'Page number and address map'),
      el('p', ko ? '각 페이지 번호에 해당하는 주소입니다. 비공개 주소가 포함될 수 있습니다.' :
        'Page numbers and their corresponding addresses. This private map may contain site addresses.'));
    const list = el('ol', null, 'url-list');
    for (const [i, item] of pages.entries()) {
      const li = el('li');
      li.append(el('span', (ko ? '페이지 ' : 'Page ') + (i + 1) + ' — '), link(item.url));
      list.append(li);
    }
    details.append(list);
    return details;
  }
  function masthead() {
    const hero = el('header', null, 'hero');
    const intro = el('div', null, 'hero-intro');
    const targetEl = target.url
      ? link(target.url, target.preview_source === 'static_files' ? (lang === 'ko' ? '로컬 정적 빌드 · ' : 'Local static build · ') + displayRoute(target.url) : target.url)
      : el('span', target.preview_source === 'static_files' ? (lang === 'ko' ? '로컬 정적 빌드' : 'Local static build') : '');
    targetEl.className = 'hero-target';
    const created = String(report.created_at ?? '');
    const kicker = el('p', null, 'eyebrow');
    kicker.append(el('span', ui.eyebrow));
    if (created) {
      const utc = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(created);
      const stamp = el('time', utc ? created.slice(0, 16).replace('T', ' ') + ' UTC' : created);
      stamp.setAttribute('datetime', created);
      kicker.append(el('span', ' · '), stamp);
    }
    const cta = button(m.tourCta, () => startGuidedTour());
    cta.className = 'hero-tour-link';
    intro.append(kicker, el('h1', m.report), targetEl, cta);
    intro.append(el('p', lang === 'ko' ? '실제 문의·예약·주문·매출 성과는 이 진단 점수로 알 수 없습니다. 운영 기록을 별도로 확인해야 합니다.' :
      'Actual inquiries, bookings, orders and sales are not established by the audit score. Review verified business records separately.', 'plane-description'));
    if (target.preview_source === 'static_files') intro.append(el('p', lang === 'ko'
      ? '로컬 파일만 확인했습니다. 내부 검사에 쓰인 static-preview.invalid는 실제 사이트 주소가 아니므로 접속하지 마세요.'
      : 'Only local files were inspected. The internal label static-preview.invalid is not a real website address; do not open it.', 'plane-description'));
    const handoff = report.sitebrew_handoff;
    if (handoff) {
      const details = [handoff.brandEntity?.name, m.sitebrew.routes + ' ' + handoff.route_count].filter(Boolean);
      intro.append(el('p', [m.sitebrew.heading, ...details].join(' · ')));
      for (const warning of handoff.warnings ?? []) intro.append(el('p', m.sitebrew[warning.code], 'sev-P1'));
    }
    const overview = el('div', null, 'verdict-ledger');
    refs.verdict = overview;
    const customerPaths = customerPathCheck();
    if (customerPaths) intro.append(customerPaths);
    if (!report.entry_gate && (fixes.length || report.comparison_observations?.length || report.diagnostic_evidence?.version === 1)) {
      const ko = lang === 'ko';
      const section = el('section', null, 'action-brief');
      const observations = report.comparison_observations ?? report.diagnostic_evidence?.observations ?? [];
      const blocked = new Set(observations.filter(row => row?.status === 'unknown' || row?.status === 'partial')
        .map(row => row.check_id)).size;
      const highest = fixes[0];
      section.append(el('span', ko ? '운영자 브리핑' : 'Operator briefing', 'action-brief-kicker'),
        el('h2', highest ? (ko ? '기술 진단의 우선순위' : 'Highest technical priority') :
          (ko ? '수집된 근거부터 확인' : 'Review the available evidence')));
      if (highest) {
        const action = button(m.checks[highest.check_id]?.[0] ?? highest.check_id, () => {
          query = highest.id;
          severity = '';
          if (tab === 'clusters') showPanel();
          else jumpToTab('clusters');
          refs.firstFixRow?.setAttribute('tabindex', '-1');
          refs.firstFixRow?.focus?.();
        });
        action.className = 'action-brief-link';
        section.append(action);
        if (report.if_fixed_note?.[lang]) section.append(el('p', report.if_fixed_note[lang]));
      }
      section.append(el('p', ko ? '아직 확인하지 못한 검사 ' + blocked + '종류 · 확인하지 못한 것은 통과로 치지 않습니다.' :
        blocked + ' unverified check types · Unknown is not a pass.'));
      intro.append(section);
    }
    const readiness = report.ship_readiness ?? 'unknown';
    const readyBar = el('p', null, 'readiness ' + readiness);
    readyBar.append(el('span', m.readiness + ' · ' + (report.entry_gate ? report.entry_gate.status[lang] : report.readiness_text?.[lang] ?? m[readiness] ?? m.unknown)));
    if (report.entry_gate) readyBar.className = 'readiness blocked';
    const readyDot = helpDot('readiness', m.readiness);
    if (readyDot) readyBar.append(readyDot);
    overview.append(readyBar);
    const telemetry = el('div', null, 'telemetry');
    const lab = report.render?.lab_cwv;
    const lcpGrade = lab?.lcp_ms == null ? null : lab.lcp_ms <= 2500 ? [m.grades.lcpGood, 'passed'] :
      lab.lcp_ms <= 4000 ? [m.grades.lcpWarn, 'partial'] : [m.grades.lcpPoor, 'failed'];
    const clsGrade = lab?.cls == null ? null : lab.cls <= 0.1 ? [m.grades.clsGood, 'passed'] :
      lab.cls <= 0.25 ? [m.grades.clsWarn, 'partial'] : [m.grades.clsPoor, 'failed'];
    const p0Count = report.entry_gate ? '—' : report.p0_fail_count ?? 0;
    const p1Count = report.entry_gate ? '—' : (report.p1_fail_count ?? 0) + (report.content_p1_count ?? 0);
    telemetry.append(
      metric(ui.crawled, pages.length, '', '', 'crawled'),
      metric(ui.templates, report.page_clusters?.length ?? 0, '', '', 'clusters'),
      metric(ui.rendered, report.render?.pages_rendered ?? 0, '', '', 'rendered'),
      metric(lang === 'ko' ? '큰 내용 표시(LCP)' : 'Lab LCP', lab?.lcp_ms == null ? '—' : Math.round(lab.lcp_ms), '', lab?.lcp_ms == null ? '' : 'ms', 'lcp', lcpGrade),
      metric(lang === 'ko' ? '화면 밀림(CLS)' : 'Lab CLS', lab?.cls == null ? '—' : Number(lab.cls).toFixed(2), '', '', 'cls', clsGrade),
      metric(ui.p0, p0Count, p0Count > 0 ? 'sev-P0' : '', '', 'p0', report.entry_gate ? null : [p0Count > 0 ? m.grades.blocker : m.grades.clean, p0Count > 0 ? 'failed' : 'neutral']),
      metric(ui.p1, p1Count, p1Count > 0 ? 'sev-P1' : '', '', 'p1', report.entry_gate ? null : [p1Count > 0 ? m.grades.warn : m.grades.clean, p1Count > 0 ? 'partial' : 'neutral']),
    );
    overview.append(telemetry);
    hero.append(intro, overview);
    return hero;
  }
  function jumpToTab(targetTab, node) {
    if (tabs.includes(targetTab) && tab !== targetTab) {
      tab = targetTab;
      refs.mainTabs?.querySelectorAll?.('button').forEach((btn, i) => btn.setAttribute('aria-pressed', String(tabs[i] === tab)));
      showPanel?.();
    }
    node?.scrollIntoView?.({ behavior: 'auto', block: 'start' });
  }
  function planeNoteNode(key, plane) {
    const box = el('div', null, 'plane-note');
    let text = '';
    let jump = null;
    if (key === 'plane1_technical') {
      if (plane.failed > 0) {
        text = lang === 'ko' ? '고칠 문제 ' + fixes.length + '가지 (페이지마다 세면 ' + plane.failed + '건)' :
          fixes.length + ' problems to fix (' + plane.failed + ' when counted per page)';
        jump = ['clusters', m.viewFixes];
      } else {
        text = plane.unknown > 0 ? m.unknown + ' ' + plane.unknown + ' · ' + m.reasons.chrome_not_found :
          (lang === 'ko' ? '기술·구조 검사를 모두 통과했습니다.' : 'All technical checks passed.');
      }
    } else if (key === 'plane2_semantic') {
      const s = report.semantic_summary;
      if (s) {
        const parts = [];
        if (s.skipped_cluster_units > 0) {
          parts.push(lang === 'ko' ? '미확인 ' + s.skipped_cluster_units + '건: 대표 ' + s.judged_pages + 'p만 검증(형제 ' + s.skipped_cluster_pages + 'p 생략)' :
            s.skipped_cluster_units + ' unknown: ' + s.judged_pages + ' exemplars judged, ' + s.skipped_cluster_pages + ' siblings skipped');
        }
        if (report.ai_review?.note) parts.unshift(report.ai_review.note);
        if (plane.partial > 0) parts.push(m.partial + ' ' + plane.partial + (lang === 'ko' ? '건(근거 보강)' : ' (needs evidence)'));
        if (s.thin_pages > 0) parts.push(m.reasons.thin_page + ' (' + s.thin_pages + 'p)');
        if (s.quote_mismatch_units > 0) parts.push(m.reasons.quote_mismatch + ' (' + s.quote_mismatch_units + ')');
        text = parts.join(' · ') || (lang === 'ko' ? '대표 페이지 의미 검증을 완료했습니다.' : 'Semantic evaluation completed.');
        if (hasEvidence) jump = ['evidence', m.viewEvidence];
      } else if (plane.applicable > 0 && plane.unknown === plane.applicable) {
        text = m.reasons.judge_disabled;
      }
    } else if (key === 'plane3_field') {
      const ft = report.field_telemetry;
      if (ft) {
        const parts = [];
        const okExports = (ft.owner_exports ?? []).filter(item => item.status === 'pass').map(item => String(item.source).toUpperCase());
        if (okExports.length) parts.push(okExports.join(' · ') + (lang === 'ko' ? ' 연동' : ' loaded'));
        if (ft.cwv?.status === 'unknown') {
          parts.push((lang === 'ko' ? '미확인 1건: ' : '1 unknown: ') + (m.reasons[ft.cwv.reason] ?? ft.cwv.reason ?? m.unknown));
        }
        text = parts.join(' · ');
        if (hasEvidence) jump = ['evidence', m.viewEvidence];
      } else if (plane.applicable > 0 && plane.unknown === plane.applicable) {
        text = m.reasons.field_data_unavailable;
      }
    }
    if (text) box.append(el('span', text));
    if (jump) {
      const linkBtn = button(jump[1], () => jumpToTab(jump[0], refs.panel));
      linkBtn.className = 'inline-link';
      box.append(linkBtn);
    }
    return box;
  }
  function scoreboard() {
    const board = el('section', null, 'scoreboard');
    const heading = el('div', null, 'section-heading');
    const planeEntries = Object.entries(planes);
    const index = el('span', '01–' + String(planeEntries.length).padStart(2, '0'), 'section-index');
    index.setAttribute('aria-hidden', 'true');
    heading.append(index, el('h2', m.planes));
    board.append(heading, el('p', lang === 'ko'
      ? '점수는 측정된 기술·콘텐츠·실측 항목의 상태입니다. 매출·전환율이나 고객 만족도 점수가 아닙니다. 미확인 항목이 많을수록 판단 범위가 제한됩니다.'
      : 'Scores describe measured technical, content and field checks, not sales, conversion rates or customer satisfaction. Unknown checks limit the conclusions.', 'plane-description'));
    const grid = el('div', null, 'score-ledger');
    refs.scoreLedger = grid;
    const planeTerms = { plane1_technical: 'plane1', plane2_semantic: 'plane2', plane3_field: 'plane3' };
    for (const [i, [key, plane]] of planeEntries.entries()) {
      const column = el('div', null, 'score-col');
      const meta = el('div', null, 'score-meta');
      const title = el('h3');
      const ordinal = el('span', String(i + 1).padStart(2, '0') + ' / ', 'section-index');
      ordinal.setAttribute('aria-hidden', 'true');
      title.append(ordinal, el('span', m[key]));
      const planeDot = helpDot(planeTerms[key], m[key]);
      if (planeDot) title.append(planeDot);
      const coverage = el('span', null, 'coverage');
      coverage.setAttribute('aria-label', m.coverage + ' ' + plane.coverage + '%');
      coverage.append(el('span', m.coverage + ' ' + plane.coverage + '%'));
      const covDot = helpDot('coverage', m.coverage);
      if (covDot) coverage.append(covDot);
      meta.append(title, coverage);
      const figure = el('div', null, 'plane-figure');
      const scoreCaption = el('p', lang === 'ko' ? '진단 점수 (고객 비율 아님)' : 'Diagnostic score (not a customer percentage)', 'plane-description');
      const shown = report.entry_gate ? null : plane.score;
      figure.append(el('strong', shown ?? (report.entry_gate ? '—' : '?')));
      if (shown != null) figure.append(el('span', '/100'));
      const assessmentCount = Math.max(0, (plane.applicable ?? 0) - (plane.unknown ?? 0));
      const assessmentCaption = el('p', lang === 'ko' ? '평가한 검사 ' + assessmentCount + '/' + (plane.applicable ?? 0) + '개 · 고객 비율 아님' :
        assessmentCount + '/' + (plane.applicable ?? 0) + ' checks assessed · not a customer percentage', 'plane-description');

      const distribution = el('div', null, 'dist-bar');
      distribution.setAttribute('aria-hidden', 'true');
      const legend = el('div', null, 'dist-legend');
      const counts = outcomes.map(outcome => Math.max(0, Number(plane[outcome]) || 0));
      const total = counts.reduce((sum, count) => sum + count, 0);
      for (const [i, outcome] of outcomes.entries()) {
        const count = counts[i];
        const segment = el('span', null, outcome);
        segment.setAttribute('style', 'width:' + (total ? count / total * 100 : 0) + '%');
        distribution.append(segment);
        legend.append(el('span', m[outcome] + ' ' + count));
      }
      let description = m[key + '_description'];
      if (key === 'plane2_semantic' && report.semantic_judgments?.length) {
        description += ' · ' + new Set(report.semantic_judgments.map(row => row.url)).size + ' ' + m.exemplarNote;
      } else if (key === 'plane3_field' && report.field_telemetry) {
        const parts = (report.field_telemetry.owner_exports ?? []).filter(item => item.status === 'pass')
          .map(item => String(item.source).toUpperCase() + ' ' + item.clicks + '/' + item.impressions);
        if (report.field_telemetry.cwv && report.field_telemetry.cwv.status !== 'unknown') {
          parts.push('CWV ' + String(report.field_telemetry.cwv.source).toUpperCase());
        }
        if (parts.length) description += ' · ' + parts.join(' · ');
      }
      column.append(meta, scoreCaption, figure, assessmentCaption, el('p', description, 'plane-description'), distribution, legend, planeNoteNode(key, plane));
      grid.append(column);
    }
    board.append(grid);
    return board;
  }
  function promptFor(fix) {
    const spec = fix.fix_spec;
    const verifyPattern = /^(?:npx )?optbrew (?:preview (?:http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?|--dir (?:(?!(?:.*\/)?\.\.?(?:\/|$))[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*|\.)(?: --static-preview)?)|audit(?: https:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?\/[A-Za-z0-9._~\/-]*)?) --only (?:technical|naver|ai|schema|cwv|links|facts|conversion)$/;
    if (!/^fix-\d+$/.test(fix.id) || !Object.hasOwn(m.checks, fix.check_id) || !verifyPattern.test(spec.verify_cmd)) return '';
    const locations = spec.candidate_files.filter(file =>
      /^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))[\p{L}\p{N} _./@()[\]-]+$/u.test(file.path) &&
      Number.isSafeInteger(file.line) && file.line > 0).map(file => file.path + ':' + file.line);
    return 'Fix optbrew finding ' + fix.id + ' (' + fix.check_id + ') at ' + locations.join(', ') +
      '. Verify with: ' + spec.verify_cmd;
  }
  async function copyPrompt(prompt, card, status) {
    try {
      await navigator.clipboard.writeText(prompt);
      status.textContent = m.copied;
    } catch {
      const box = el('textarea');
      box.readOnly = true;
      box.value = prompt;
      box.setAttribute('aria-label', m.copy);
      card.append(box);
      box.focus();
      box.select();
      status.textContent = m.manualCopy;
    }
  }
  function fixRow(fix) {
    const spec = fix.fix_spec;
    const row = el('article', null, 'fix-row sev-' + fix.severity);
    const rail = el('div', null, 'fix-rail');
    // The number is the problem's place in the shared order (terminal, fixes.md); search filters keep it.
    rail.append(el('span', (lang === 'ko' ? '문제 ' : 'Problem ') + (fixes.indexOf(fix) + 1)), el('strong', m.severities[fix.severity] ?? fix.severity, 'severity'));
    const content = el('div', null, 'fix-content');
    const metadata = el('div', null, 'fix-meta');
    metadata.append(
      el('span', m.affected + ' · ' + fix.affected_urls.length),
      el('span', (lang === 'ko' ? '참고 번호 · ' : 'Reference ids · ') + [...(fix.fix_ids ?? [fix.id]), fix.check_id].join(', '), 'muted'),
    );
    content.append(el('h3', m.checks[fix.check_id]?.[0] ?? fix.check_id),
      el('p', fix['summary_' + lang], 'fix-summary'), metadata);
    if (fix.score_note) content.append(el('p', fix.score_note[lang], 'muted'));
    if (fix.ai_evidence?.length) {
      const found = el('ul', null, 'customer-path-list');
      for (const item of fix.ai_evidence) found.append(el('li', item[lang]));
      content.append(found);
    }
    const platformSteps = fix['platform_steps_' + lang];
    const how = howTo[fix.check_id]?.[lang];
    if (how && !(platformSteps && report.site_platform)) content.append(el('p', how, 'fix-summary'));
    if (platformSteps && report.site_platform) content.append(el('p', (lang === 'ko' ? report.site_platform.name_ko + '에서 고치는 곳: ' :
      'Where to fix in ' + report.site_platform.name_en + ': ') + platformSteps, 'fix-summary'));
    if (fix.check_id === 'internal-links-healthy') {
      const sourcePaths = new Set(fix.affected_urls.map(value => { try { return new URL(value).pathname; } catch { return ''; } }));
      const evidence = (report.private_broken_links ?? []).flatMap(group => group.sources.filter(source => sourcePaths.has(source.page_path))
        .map(source => ({ ...source, destination: group.destination_path, status: group.status })));
      if (evidence.length) {
        const observed = el('ul', null, 'customer-path-list');
        for (const item of evidence.slice(0, 12)) observed.append(el('li',
          item.page_path + (item.labels.length ? ' · ' + item.labels.join(' / ') : '') + ' → ' + item.destination +
          ' (' + (target.preview_source === 'static_files' ? (lang === 'ko' ? '파일 확인 결과 ' : 'File resolution ') : 'HTTP ') +
          item.status + ')'));
        content.append(observed);
      }
    }
    if (fix.affected_urls.length || spec.candidate_files.length) {
      const drawer = el('details', null, 'url-drawer');
      drawer.append(el('summary', fix.affected_urls.length ?
        m.affected + ' (' + fix.affected_urls.length + ')' : ui.sourceMap));
      const urls = el('ul', null, 'url-list');
      for (const url of fix.affected_urls.slice(0, 20)) {
        const item = el('li');
        item.append(link(url));
        if (fix.missing_by_url?.[url]) item.append(' · ' + fix.missing_by_url[url].join(', '));
        urls.append(item);
      }
      if (fix.affected_urls.length > 20) {
        urls.append(el('li', '+' + (fix.affected_urls.length - 20) + ui.more, 'muted'));
      }
      if (fix.affected_urls.length) drawer.append(urls);
      if (spec.candidate_files.length) {
        const files = el('div', null, 'files');
        if (fix.affected_urls.length) files.append(el('h4', ui.sourceMap));
        const list = el('ul', null, 'file-list');
        for (const file of spec.candidate_files) {
          const item = el('li');
          item.append(el('code', file.path + ':' + file.line),
            el('span', m.confidences[file.confidence] ?? m.unknown));
          list.append(item);
        }
        files.append(list);
        drawer.append(files);
      }
      content.append(drawer);
    }
    const footer = el('footer', null, 'fix-actions');
    const command = el('div', null, 'command');
    command.append(el('span', m.verify), el('code', spec.verify_cmd));
    footer.append(command);
    const prompt = promptFor(fix);
    if (prompt) {
      const actions = el('div', null, 'copy-actions');
      const status = el('span', null, 'copy-status');
      status.setAttribute('role', 'status');
      const copy = button(m.copy, () => copyPrompt(prompt, content, status));
      copy.className = 'primary-button';
      actions.append(copy, status);
      footer.append(actions);
    }
    content.append(footer);
    row.append(rail, content);
    return row;
  }
  function fixBoard(panel) {
    const input = el('input');
    input.type = 'search';
    input.value = query;
    input.placeholder = m.search;
    input.setAttribute('aria-label', m.search);
    const count = el('span', null, 'match-count');
    count.setAttribute('role', 'status');
    const list = el('div', null, 'board');
    function filter() {
      const needle = query.trim().toLowerCase();
      const matching = fixes.filter(fix => (!severity || fix.severity === severity) &&
        (/^fix-\d+$/.test(needle) ? fix.id === needle :
          [fix.id, fix.check_id, m.checks[fix.check_id]?.[0], fix['summary_' + lang],
            ...fix.fix_spec.candidate_files.map(file => file.path)].join(' ').toLowerCase().includes(needle)));
      count.textContent = matching.length + ' / ' + fixes.length;
      count.setAttribute('aria-label', ui.showing + ' ' + count.textContent);
      const nodes = matching.map(fixRow);
      refs.firstFixRow = nodes[0] ?? null;
      list.replaceChildren(...(nodes.length ? nodes : [el('p', m.noFindings, 'empty')]));
    }
    input.addEventListener('input', () => { query = input.value; filter(); });
    const toolbar = el('div', null, 'toolbar');
    toolbar.append(input, select(m.severity, [['', m.all], ...['P0', 'P1', 'P2'].map(key => [key, m.severities[key]])],
      severity, value => { severity = value; filter(); }), count);
    panel.append(el('p',lang==='ko'?'링크 오류는 이동 경로, 메타 설명은 검색 결과 안내를 확인합니다. 같은 기술 등급이어도 사업 영향은 다르며 낮은 점수가 매출 손실을 뜻하지 않습니다.':'Link failures concern navigation; description checks concern search-result information. The same technical severity does not establish equal business impact or lost sales.','plane-description'),toolbar, list);
    filter();
    const anomalies = report.sieve_anomalies ?? [];
    if (anomalies.length) {
      const sieve = el('details', null, 'sieve-panel');
      const rows = anomalies.map(({ reason, url, evidence, review_note, review_why }) => {
        const { field, observed, expected, rawChars, renderedChars } = evidence ?? {};
        let detail = m.unknown;
        if (field != null && observed != null && expected != null) detail = field + ' · ' + observed + ' ≠ ' + expected;
        else if (rawChars != null && renderedChars != null) detail = rawChars + ' → ' + renderedChars;
        else if (evidence != null) detail = typeof evidence === 'object' ? JSON.stringify(evidence) : evidence;
        if (review_note && m.reviewNotes?.[review_note]) detail = m.reviewNotes[review_note] + (review_why ? ': ' + review_why : '') + ' · ' + detail;
        return [m.reasons[reason] ?? reason, link(url), detail];
      });
      sieve.append(el('summary', m.sieve + ' (' + anomalies.length + ')'), table([m.reason, ui.url, ui.evidence], rows));
      panel.append(sieve);
    }
    const exclusions = report.search_exclusions ?? [];
    if (exclusions.length) {
      const box = el('details', null, 'sieve-panel');
      box.append(el('summary', m.searchExclusions + ' (' + exclusions.length + ')'), el('p', m.searchExclusionsIntro, 'plane-description'),
        table([ui.url], exclusions.map(url => [link(url)])));
      panel.append(box);
    }
    if (report.suggested_config) {
      const box = el('details', null, 'sieve-panel');
      box.append(el('summary', m.suggestedConfig), el('pre', JSON.stringify(report.suggested_config, null, 2), 'config-preview'));
      panel.append(box);
    }
  }
  function previewMedia(image, className) {
    const frame = el('div', null, className);
    if (image && /^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/]+={0,2}$/i.test(image)) {
      const picture = el('img');
      picture.src = image;
      picture.alt = m.image;
      frame.append(picture);
    } else {
      frame.append(image ? link(image, m.image) : el('span', m.image));
    }
    return frame;
  }
  function inspector(panel) {
    if (!pages.length) { panel.append(el('p', m.noPages, 'empty')); return; }
    const controls = el('div', null, 'inspector-controls');
    const pageInfo = el('div', null, 'page-info');
    const stage = el('div', null, 'preview-stage');
    refs.previewStage = stage;
    function redraw() {
      const audited = pages[page];
      const entry = audited.previews[previewTab];
      const http = Number(audited.status);
      const status = http >= 400 ? 'failed' : http >= 200 ? 'passed' : 'unknown';
      pageInfo.replaceChildren(el('span', (target.preview_source === 'static_files' ? (lang === 'ko' ? '파일 확인 결과 ' : 'File resolution ') : 'HTTP ') + (audited.status ?? m.unknown), status),
        el('span', ' · '), el('code', audited.cluster_id ?? m.unknown));
      if (previewTab === 'ai_markdown') {
        const card = el('article', null, 'mock-ai');
        card.append(el('div', 'Markdown', 'mock-ai-header'));
        let body = entry;
        for (const [suffix, label] of [['[Raw and rendered content differ substantially]', m.loss],
          ['[Truncated at 4000 characters]', m.truncated]]) {
          if (body.endsWith(suffix)) {
            body = body.slice(0, -suffix.length).trimEnd();
            card.append(el('p', label, 'partial preview-alert'));
          }
        }
        card.append(el('pre', body));
        stage.replaceChildren(card);
        return;
      }
      const address = target.preview_source === 'static_files' ? audited.url : entry.display_url || entry.url || audited.url;
      const citation = el('cite');
      citation.append(link(address));
      const heading = el('h3', entry.title);
      const description = el('p', entry.description);
      const image = entry.image || entry.og_image;
      if (previewTab === 'google_serp') {
        const card = el('article', null, 'mock-google');
        card.append(citation, heading, description, el('p',
          ui.title + ' ' + [...(entry.title ?? '')].length + '/60 · ' +
          ui.description + ' ' + [...(entry.description ?? '')].length + '/155', 'mock-count'));
        stage.replaceChildren(card);
      } else if (previewTab === 'naver_serp') {
        const card = el('article', null, 'mock-naver');
        const identity = el('div', null, 'mock-identity');
        identity.append(el('span', 'N', 'naver-icon'), citation);
        const result = el('div', null, 'naver-result');
        const text = el('div');
        text.append(heading, description);
        result.append(text, previewMedia(image, 'naver-media'));
        card.append(identity, result);
        stage.replaceChildren(card);
      } else {
        const card = el('article', null, 'mock-og');
        const text = el('div', null, 'og-text');
        let domain = address;
        try { domain = target.preview_source === 'static_files' ? displayRoute(address) : new URL(address).hostname || address; } catch {}
        text.append(link(address, domain), heading, description);
        card.append(previewMedia(image, 'og-media'), text);
        stage.replaceChildren(card);
      }
    }
    controls.append(select(m.page, pages.map((item, i) => [String(i), (lang === 'ko' ? '페이지 ' : 'Page ') + (i + 1) + ' · ' + displayRoute(item.url)]), String(page),
      value => { page = Number(value); redraw(); }), pageInfo);
    panel.append(controls, tabBar(previewTabs, previewTab, m.preview, key => {
      previewTab = key;
      redraw();
    }, 'tabs preview-tabs'), stage);
    redraw();
  }
  function table(headers, rows) {
    const table = el('table', null, 'ruled-table');
    const head = el('thead');
    const headings = el('tr');
    headings.append(...headers.map(text => {
      const heading = el('th', text);
      heading.setAttribute('scope', 'col');
      return heading;
    }));
    head.append(headings);
    const body = el('tbody');
    for (const values of rows) {
      const row = el('tr');
      row.append(...values.map(value => {
        if (typeof value !== 'object' || value === null) return el('td', value);
        const cell = el('td');
        cell.append(value);
        return cell;
      }));
      body.append(row);
    }
    table.append(head, body);
    const wrap = el('div', null, 'table-wrap');
    wrap.append(table);
    return wrap;
  }
  function evidencePanel(panel) {
    const stack = el('div', null, 'evidence-stack');
    const field = report.field_telemetry;
    if (field) {
      const section = el('section');
      const heading = el('div', null, 'section-heading');
      heading.append(el('span', 'P3', 'section-index'), el('h3', m.fieldTelemetry));
      section.append(heading);
      if (field.owner_exports?.length) {
        section.append(table(
          [m.source, m.period, m.clicks, m.impressions, m.ctr, m.verdict],
          field.owner_exports.map(item => [
            String(item.source ?? '').toUpperCase(),
            item.from && item.to ? item.from + ' ~ ' + item.to : m.unknown,
            item.clicks ?? '—', item.impressions ?? '—',
            Number.isFinite(item.ctr) ? (item.ctr * 100).toFixed(1) + '%' : '—',
            m[item.status] ?? item.status ?? m.unknown,
          ]),
        ));
      }
      if (field.cwv) {
        const cwv = field.cwv;
        section.append(table(
          [m.source, 'LCP', 'INP', 'CLS', m.verdict, m.reason],
          [[String(cwv.source ?? '').toUpperCase(), cwv.lcp_ms == null ? '—' : Math.round(cwv.lcp_ms) + ' ms',
            cwv.inp_ms == null ? '—' : Math.round(cwv.inp_ms) + ' ms', cwv.cls == null ? '—' : Number(cwv.cls).toFixed(2),
            m[cwv.status] ?? cwv.status ?? m.unknown,
            cwv.reason ? (m.reasons[cwv.reason] ?? cwv.reason) : '—']],
        ));
      }
      stack.append(section);
    }
    const rows = report.semantic_judgments ?? [];
    if (rows.length) {
      const section = el('section');
      const heading = el('div', null, 'section-heading');
      heading.append(el('span', 'P2', 'section-index'), el('h3', m.semanticJudgments));
      section.append(heading, table(
        [ui.url, m.unit, m.verdict, m.quote, m.reason],
        rows.map(row => [link(row.url), m.checks[row.unit_id]?.[0] ?? row.unit_id, report.ai_view?.verdicts?.[lang]?.[row.status] ?? row.status,
          row.quote || '—', row.reason || '—']),
      ));
      stack.append(section);
    }
    const diag = report.diagnostic_evidence;
    const observations = (Array.isArray(diag?.observations) ? diag.observations : [])
      .filter(row => row && typeof row === 'object' && !Array.isArray(row) && typeof row.check_id === 'string');
    if (diag?.version === 1 || observations.length || visualCrops.length) {
      const section = el('section', null, 'evidence-diagnostics');
      const heading = el('div', null, 'section-heading');
      heading.append(el('span', 'DE', 'section-index'), el('h3', m.diagnosticEvidence));
      section.append(heading);
      const statusRank = status => status === 'confirmed_issue' ? 0 : status === 'partial' ? 1 : status === 'unknown' ? 2 :
        status === 'pass' ? 3 : status === 'not_run' ? 4 : 5;
      const statusLabel = status => m.diagnosticStatuses?.[status] ?? (status === 'confirmed_issue' ? m.confirmedIssue :
        status === 'not_run' ? m.notRun : m[status] ?? status ?? m.unknown);
      const checkLabel = id => m.checks?.[id]?.[0] ?? m.diagnosticChecks?.[id] ?? id;
      const reasonLabel = id => m.reasons?.[id] ?? m.diagnosticReasons?.[id] ?? id;
      const ordered = observations.slice().sort((a, b) => statusRank(a.status) - statusRank(b.status) ||
        (a.page_index ?? -1) - (b.page_index ?? -1) || String(a.check_id).localeCompare(String(b.check_id)));
      if (ordered.length) {
        const list = el('ol', null, 'evidence-observations');
        for (const row of ordered) {
          const item = el('li', null, 'evidence-observation');
          const pageObj = Number.isSafeInteger(row.page_index) ? pages[row.page_index] : null;
          const pageUrlStr = pageObj?.url ?? null;
          const pageText = pageUrlStr ? displayRoute(pageUrlStr) :
            Number.isSafeInteger(row.page_index) ? (lang === 'ko' ? '페이지 ' : 'Page ') + (row.page_index + 1) : m.siteOrUnmatched;
          const head = el('div', null, 'evidence-obs-head');
          head.append(el('strong', checkLabel(row.check_id)));
          const badge = el('span', statusLabel(row.status), 'evidence-status ' +
            (row.status === 'confirmed_issue' ? 'failed' : row.status === 'pass' ? 'passed' :
              row.status === 'partial' ? 'partial' : 'unknown'));
          head.append(badge);
          item.append(head);
          const meta = el('p', null, 'evidence-obs-meta');
          meta.append(pageUrlStr ? link(pageUrlStr, pageText) : el('span', pageText));
          const why = [row.reason, ...(Array.isArray(row.gaps) ? row.gaps : [])].filter(Boolean).map(reasonLabel).join(' · ');
          if (why) meta.append(el('span', ' · ' + why));
          const measured = Object.entries(row.measured ?? {})
            .filter(([key, value]) => /^[a-z_]{1,20}$/.test(key) && Number.isFinite(value))
            .map(([key, value]) => key + ': ' + value).join(' · ');
          if (measured) meta.append(el('span', ' · ' + m.measurement + ': ' + measured));
          const stamp = row.observed_at ?? row.collected_at;
          if (typeof stamp === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(stamp)) {
            meta.append(el('span', ' · ' + m.observedAt + ': ' + stamp));
          }
          item.append(meta);
          const matchedCrops = visualCrops.filter(crop =>
            crop.check_id === row.check_id &&
            crop.page_index === row.page_index &&
            (crop.phase === 'before' ? row.status === 'confirmed_issue' : row.status === 'pass'));
          if (matchedCrops.length) {
            const gallery = el('div', null, 'evidence-crops');
            for (const crop of matchedCrops) {
              const figure = el('figure', null, 'evidence-crop');
              const img = el('img', null, 'evidence-img');
              img.src = 'data:image/png;base64,' + crop.png;
              img.width = crop.width;
              img.height = crop.height;
              const label = crop.phase === 'before' ? m.beforeCrop : m.afterCrop;
              img.alt = label + ' · ' + pageText;
              figure.append(img, el('figcaption', label));
              gallery.append(figure);
            }
            item.append(gallery);
          }
          list.append(item);
        }
        section.append(list);
      }
      const catalog = Array.isArray(diag?.catalog) ? diag.catalog.filter(row => row && typeof row.check_id === 'string') : [];
      if (catalog.length) {
        const covBox = el('details', null, 'sieve-panel');
        covBox.append(
          el('summary', m.checkCoverage + ' (' + catalog.length + ')'),
          table(
            [m.unit, m.source, m.evidenceStatus],
            catalog.map(row => [checkLabel(row.check_id), row.source ?? m.unknown, statusLabel(row.coverage)]),
          ),
        );
        section.append(covBox);
      }
      stack.append(section);
    }
    panel.append(stack);
  }
  function benchmark(panel) {
    const other = report.competitor;
    const ledger = el('div', null, 'verdict-ledger');
    const state = el('div', null, 'benchmark-state');
    const tone = other.status === 'ok' ? 'passed' : 'failed';
    state.append(el('p', m[other.status] ?? m.unknown, 'readiness ' + tone));
    if (other.status !== 'ok') {
      state.append(el('p', m.reason + ' · ' + (m.reasons[other.reason] ?? other.reason ?? m.unknown)));
    }
    const sites = el('div', null, 'benchmark-sites');
    for (const [name, url] of [[m.primary, target.url], [m.competitor, other.url]]) {
      const site = el('div', null, 'benchmark-site');
      site.append(el('h3', name));
      if (url) site.append(link(url));
      sites.append(site);
    }
    if (other.status === 'ok') {
      sites.append(metric(m.competitorDelta, other.gaps?.plane1_delta ?? '—'));
    }
    ledger.append(state, sites);
    panel.append(ledger, table(['', m.primary, m.competitor], [
      [m.page_count, pages.length, other.page_count ?? m.unknown],
      [m.plane1_technical, planes.plane1_technical?.score ?? m.unknown, other.planes?.plane1_technical?.score ?? m.unknown],
      ...(other.gaps?.checks ?? []).map(row => [m.checks[row.check_id]?.[0] ?? row.check_id, row.primary_affected, row.competitor_affected]),
    ]));
  }
  function delta(panel) {
    const diff = report.diff;
    const banner = el('p', m.regression + ' · ' + (diff.regression ? m.yes : m.no),
      'regression ' + (diff.regression ? 'failed' : 'passed'));
    const ledger = el('div', null, 'verdict-ledger');
    const metrics = el('div', null, 'compare-grid');
    for (const key of ['plane1_delta', 'new_p0_count', 'new_p1_count']) {
      metrics.append(metric(m[key], diff[key] ?? m.unknown));
    }
    if (diff.score_comparison) metrics.append(metric(m.score_comparison, m[diff.score_comparison] ?? m.unknown));
    if (diff.escalations?.length) metrics.append(metric(m.escalation_count, diff.escalations.length));
    ledger.append(banner, metrics);
    // Counted in problems, as in the terminal and compare.md; a compare of login or bot-check screens says so.
    const notes = diff.notes?.[lang] ?? [];
    for (const note of notes) ledger.append(el('p', note, 'partial preview-alert'));
    const changes = diff.problem_changes;
    const groups = el('div', null, 'compare-details');
    for (const key of ['common_urls', 'resolved_clusters', 'new_clusters', 'persisting_clusters']) {
      const values = (changes && key !== 'common_urls' ? changes[{ resolved_clusters: 'fixed', new_clusters: 'added', persisting_clusters: 'left' }[key]] : diff[key]) ?? [];
      const group = el('details', null, 'compare-group');
      group.append(el('summary', m[key] + ' (' + values.length + ')'));
      const list = el('ul', null, 'url-list');
      for (const value of values) {
        const item = el('li');
        item.append(key === 'common_urls' ? link(value) : el('span', changes ? m.checks?.[value]?.[0] ?? value : value));
        list.append(item);
      }
      group.append(list);
      groups.append(group);
    }
    panel.append(ledger, groups);
  }
  function glossarySection() {
    const details = el('details', null, 'sieve-panel glossary-panel');
    details.id = 'glossary-section';
    refs.glossary = details;
    details.append(el('summary', m.glossaryTitle));
    const ledger = el('div', null, 'glossary-ledger');
    refs.firstGlossaryRow = null;
    for (const item of Object.values(m.glossary ?? {})) {
      const row = el('article', null, 'glossary-row');
      if (!refs.firstGlossaryRow) refs.firstGlossaryRow = row;
      const rail = el('div', null, 'glossary-rail');
      rail.append(el('h3', item.term), el('p', m.glossaryGood + ' · ' + item.good, 'glossary-good'));
      const dl = el('dl', null, 'glossary-dl');
      for (const [label, value] of [[m.glossaryWhat, item.what], [m.glossaryWhy, item.why], [m.glossaryTypical, item.typical]]) {
        const pair = el('div', null, 'glossary-item');
        pair.append(el('dt', label), el('dd', value));
        dl.append(pair);
      }
      row.append(rail, dl);
      ledger.append(row);
    }
    details.append(ledger);
    return details;
  }
  function render() {
    m = translations[lang];
    ui = m.dashboard;
    activeTerm = null;
    lastTermTrigger = null;
    document.documentElement.lang = lang;
    document.title = m.report;
    const toggle = button(lang === 'ko' ? 'KO / EN →' : '← KO / EN', () => {
      lang = lang === 'ko' ? 'en' : 'ko';
      render().focus();
    });
    toggle.setAttribute('aria-label', m.language + ' · KO / EN');
    const workspace = el('main', null, 'frame workspace');
    refs.workspace = workspace;
    const panel = el('div', null, 'panel');
    refs.panel = panel;
    const content = el('section', null, 'panel-content');
    showPanel = () => {
      content.setAttribute('aria-label', m[tab]);
      content.replaceChildren();
      ({ clusters: fixBoard, preview: inspector, evidence: evidencePanel, competitor: benchmark, compare: delta })[tab](content);
    };
    const navBar = tabBar(tabs, tab, m.report, key => { tab = key; showPanel(); });
    refs.mainTabs = navBar;
    panel.append(navBar, content);
    showPanel();
    const termPop = el('aside', null, 'term-popover');
    termPop.id = 'term-pop';
    termPop.setAttribute('role', 'dialog');
    termPop.setAttribute('aria-label', m.glossaryTitle);
    termPop.setAttribute('hidden', '');
    refs.termPop = termPop;
    const tourNudge = el('aside', null, 'tour-nudge');
    tourNudge.setAttribute('role', 'region');
    tourNudge.setAttribute('aria-label', m.startTour);
    refs.tourNudge = tourNudge;
    const tourLayer = el('div', null, 'tour-layer');
    tourLayer.setAttribute('hidden', '');
    const tourSpot = el('div', null, 'tour-spotlight');
    const tourPop = el('aside', null, 'tour-popover');
    tourPop.setAttribute('role', 'dialog');
    tourPop.setAttribute('aria-modal', 'true');
    tourPop.setAttribute('aria-label', m.startTour);
    tourLayer.append(tourSpot, tourPop);
    refs.tourLayer = tourLayer;
    refs.tourSpot = tourSpot;
    refs.tourPop = tourPop;
    // A gated run has no site score: the score columns would only describe the login or bot-check screen.
    workspace.append(...[masthead(), operatorStartGuide(), report.entry_gate ? null : scoreboard(), panel, glossarySection()].filter(Boolean));
    root.replaceChildren(utilityBar(toggle), workspace, termPop, tourNudge, tourLayer);
    syncNudge();
    globalThis.requestAnimationFrame?.(() => positionNudge());
    if (tourStep >= 0) syncTour();
    return toggle;
  }
  globalThis.document?.addEventListener?.('click', event => {
    if (!activeTerm || !refs.termPop || refs.termPop.hasAttribute('hidden')) return;
    if (!refs.termPop.contains?.(event.target) && !event.target?.classList?.contains('help-dot')) {
      closeTerm(Boolean(refs.termPop.contains?.(globalThis.document?.activeElement)));
    }
  });
  globalThis.document?.addEventListener?.('keydown', event => {
    if (event.key === 'Escape') {
      if (activeTerm) closeTerm(true);
      else if (tourStep >= 0) { tourStep = -1; syncTour(); }
      else if (!nudgeDismissed) { nudgeDismissed = true; syncNudge(); }
    } else if (tourStep >= 0 && event.key === 'Tab') {
      const items = [...(refs.tourPop?.querySelectorAll?.('button:not([disabled]),a[href]') ?? [])];
      if (items.length) {
        const i = items.indexOf(globalThis.document?.activeElement);
        event.preventDefault?.();
        items[event.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : (i < 0 || i === items.length - 1 ? 0 : i + 1)].focus?.();
      }
    } else if (tourStep >= 0 && event.key === 'ArrowRight' && tourStep < (m.tourSteps?.length ?? 0) - 1) {
      tourStep++; syncTour();
    } else if (tourStep >= 0 && event.key === 'ArrowLeft' && tourStep > 0) {
      tourStep--; syncTour();
    }
  });
  let rafPending = false;
  for (const eventName of ['resize', 'scroll']) {
    globalThis.window?.addEventListener?.(eventName, () => {
      if (rafPending) return;
      if (tourStep < 0 && nudgeDismissed) return;
      rafPending = true;
      globalThis.requestAnimationFrame?.(() => {
        rafPending = false;
        if (tourStep >= 0) {
          const step = m.tourSteps?.[tourStep];
          if (step) positionTour(resolveTourTarget(step));
        } else if (!nudgeDismissed) {
          positionNudge();
        }
      });
    }, { passive: true });
  }
  render();
}

export const VIEWER_SCRIPT = '(' + viewer.toString().replace(/\r\n?/g, '\n') + ')();';

export function cspHeaderForScript(script = VIEWER_SCRIPT) {
  const hash = createHash('sha256').update(script, 'utf8').digest('base64');
  return "default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-" + hash +
    "'; img-src data:; form-action 'none'; base-uri 'none'";
}

const safeJson = value => JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, char =>
  '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));

function fallback(report, m, lang) {
  const target = report.target ?? {};
  const handoff = report.sitebrew_handoff;
  const handoffNotes = handoff ? '<p>' + esc([m.sitebrew.heading, handoff.brandEntity?.name,
    m.sitebrew.routes + ' ' + handoff.route_count].filter(Boolean).join(' · ')) + '</p>' +
    (handoff.warnings ?? []).map(warning => '<p>' + esc(m.sitebrew[warning.code]) + '</p>').join('') : '';
  const planes = Object.entries(report.planes ?? {}).map(([key, plane]) =>
    '<tr><th scope="row">' + esc(m[key]) + '</th><td>' + esc(report.entry_gate ? '—' : plane.score ?? '—') +
    '</td><td>' + esc(m.coverage) + ' ' + esc(plane.coverage) + '%</td></tr>').join('');
  const clusters = [...(report.clusters ?? [])].map(fix =>
    '<article class="fix-row sev-' + esc(fix.severity) + '"><div class="fix-rail"><strong class="severity">' +
    esc(m.severities[fix.severity] ?? fix.severity) + '</strong><code>' + esc(fix.id) + '</code><code>' + esc(fix.check_id) +
    '</code><span class="roi">' + esc(m.roi) + ' ' + esc(fix.roi_score) + '</span></div><div class="fix-content"><h3>' +
    esc(m.checks[fix.check_id]?.[0] ?? fix.check_id) + '</h3><p class="fix-summary">' + esc(fix['summary_' + lang]) +
    '</p>' + (fix.score_note ? '<p class="fix-meta">' + esc(fix.score_note[lang]) + '</p>' : '') +
    (fix.ai_evidence ?? []).map(row => '<p class="fix-meta">' + esc(row[lang]) + '</p>').join('') + '<p class="fix-meta">' + esc(m.affected) + ' · ' + fix.affected_urls.length +
    '</p><p class="command"><span>' + esc(m.verify) + '</span><code>' + esc(fix.fix_spec.verify_cmd) +
    '</code></p></div></article>').join('');
  const readiness = report.ship_readiness ?? 'unknown';
  return '<noscript><div class="fallback frame workspace"><header class="hero"><div class="hero-intro"><h1>' + esc(m.report) +
    '</h1><p class="hero-target">' + esc(target.preview_source==='static_files' ? (lang==='ko'?'로컬 정적 빌드 (실제 사이트 주소 아님)':'Local static build (not a live website address)') : (target.url ?? '')) + '</p>' + handoffNotes + '</div><div class="verdict-ledger">' +
    '<p class="readiness ' + esc(report.entry_gate ? 'blocked' : readiness) + '">' + esc(m.readiness) + ' · ' + esc(report.entry_gate ? gateStatus(report.entry_gate, lang) : report.readiness_text?.[lang] ?? m[readiness]) +
    '</p></div></header><section><h2>' + esc(m.planes) + '</h2><table class="ruled-table">' + planes +
    '</table></section><section><h2>' + esc(m.clusters) + '</h2>' + (report.if_fixed_note?.[lang] ? '<p>' + esc(report.if_fixed_note[lang]) + '</p>' : '') + (clusters ||
      '<p>' + esc(m.noFindings) + '</p>') + '</section></div></noscript>';
}

const css = `
.customer-path-list { margin: .65rem 0; padding-left: 1.2rem; overflow-wrap: anywhere; }
.customer-path-list li { margin: .35rem 0; }
.customer-path-source { display: block; font-size: .9em; color: var(--muted); }

${reportThemeCss}:root {
  --mock-paper: #FFFFFF;
  --mock-border: #DADCE0;
  --mock-google-link: #1A0DAB;
  --mock-google-text: #4D5156;
  --mock-naver-green: #03C75A;
  --mock-naver-link: #0068C3;
  --mock-ink: #202124;
}

*, *::before, *::after { box-sizing: border-box; }
html, body { overflow-x: clip; }
body { margin: 0; font: 15px/1.65 var(--font-sans); background: var(--bg); color: var(--fg); font-variant-numeric: tabular-nums; }
h1, h2, h3, h4, p, ul, pre { margin: 0; }
h1, h2, .plane-figure strong { font-family: var(--font-display); font-style: normal; font-synthesis: none; font-weight: 500; }
h2 { font-size: clamp(1.4rem, 2.5vw, 1.9rem); line-height: 1.2; letter-spacing: -.025em; }
h3, h4 { line-height: 1.25; }
h3 { font-size: 1.05rem; }
h4 { font-size: .85rem; }
a { color: var(--primary); text-underline-offset: .23em; }
code, pre { font-family: var(--font-mono); }
button, input, select, textarea {
  min-width: 0;
  max-width: 100%;
  min-height: 2.45rem;
  padding: .35rem .6rem;
  border: 1px solid var(--input-border);
  border-radius: 2px;
  box-shadow: none;
  background: var(--surface);
  color: var(--fg);
  font: inherit;
}
button, summary { cursor: pointer; }
button {
  white-space: nowrap;
  font-size: .82rem;
  font-weight: 650;
  transition: 150ms cubic-bezier(0.23, 1, 0.32, 1);
  transition-property: background-color, border-color, color, transform;
}
button:hover { background: var(--accent-soft); }
button:active { transform: scale(0.985); }
:focus-visible { outline: 2px solid var(--ring); outline-offset: 3px; }
input::placeholder { color: var(--muted); }
label { display: grid; min-width: 0; gap: .2rem; color: var(--muted); font-size: .78rem; }
label select { width: 100%; font-size: .875rem; }
textarea { display: block; width: 100%; min-height: 5rem; font: .8rem/1.6 var(--font-mono); }
.muted { color: var(--muted); }

:is(.ready, .passed) { --tone: var(--pass); --tone-bg: var(--pass-bg); }
:is(.blocked, .failed, .sev-P0) { --tone: var(--fail); --tone-bg: var(--fail-bg); }
:is(.needs_work, .partial, .sev-P1) { --tone: var(--warn); --tone-bg: var(--warn-bg); }
.sev-P2 { --tone: var(--info); --tone-bg: var(--info-bg); }
.unknown { --tone: var(--subtle); }

.frame { width: min(100% - clamp(1.5rem, 6vw, 5.5rem), 76rem); margin-inline: auto; }
.workspace { padding-bottom: clamp(2.5rem, 6vw, 5rem); overflow-wrap: anywhere; }

.utility { border-bottom: 1px solid var(--rule); background: var(--bg); }
.utility-inner, .identity, .utility-actions { display: flex; align-items: center; }
.utility-inner { justify-content: space-between; gap: .65rem 1rem; min-height: 3.75rem; padding-block: .55rem; }
.identity { flex-wrap: wrap; min-width: 0; gap: .25rem 1rem; }
.wordmark { font-size: 1.3rem; font-weight: 700; line-height: 1; letter-spacing: -0.04em; }
.utility-spec { color: var(--muted); font: .68rem/1.5 var(--font-mono); letter-spacing: .045em; text-transform: uppercase; }
.utility-spec span { display: inline-block; white-space: nowrap; }
.utility-spec span + span::before, .fix-meta span + span::before { content: ' / '; color: var(--subtle); white-space: pre; }
.utility-actions { flex: none; gap: .45rem; }
.utility-actions button { min-height: 2.15rem; padding: .25rem .7rem; background: var(--bg); }
.utility-actions button:hover { background: var(--accent-soft); }
.utility-actions .tour-button { position: relative; border-color: var(--primary); color: var(--primary); }
.utility-actions .tour-button.has-beacon { padding-inline-end: 1.65rem; }
.utility-actions .tour-button.has-beacon::after,
.utility-actions .tour-button.has-beacon::before {
  content: '';
  position: absolute;
  top: 50%;
  right: .62rem;
  width: 7px;
  height: 7px;
  margin-top: -3.5px;
  border-radius: 50%;
  background: var(--primary);
  pointer-events: none;
}
.utility-actions .tour-button.has-beacon::before {
  opacity: .55;
  animation: optbrew-pulse 1.9s cubic-bezier(0.22, 1, 0.36, 1) infinite;
}
@keyframes optbrew-pulse {
  0% { transform: scale(1); opacity: .65; }
  75% { transform: scale(2.7); opacity: 0; }
  100% { transform: scale(2.7); opacity: 0; }
}

.hero {
  display: grid;
  grid-template-columns: minmax(0, 7fr) minmax(0, 5fr);
  align-items: start;
  gap: clamp(2rem, 5vw, 4rem);
  padding-block: clamp(2.25rem, 4.5vw, 3.75rem) clamp(1.75rem, 3.5vw, 2.75rem);
}
.action-brief { border-left: .22rem solid var(--field-1); border-radius: .35rem; margin-top: 1rem; padding: .8rem .95rem; background: var(--surface); max-width: 36rem; }
.action-brief h2 { margin: .12rem 0 .28rem; font-size: 1.24rem; }
.action-brief p { margin: .32rem 0; }
.action-brief-kicker { font-size: .77rem; font-weight: 830; letter-spacing: .07em; }
.action-brief-link, .action-brief-report { color: inherit; min-height: 2.75rem; text-decoration: underline; text-underline-offset: .25em; font-weight: 750; display: inline-flex; align-items: center; }
.action-brief-link { background: transparent; border: 0; text-align: left; padding: .1rem 0; }
.hero-intro::before { content: ''; display: block; width: 48px; height: 3px; margin-bottom: .9rem; background: var(--field-1); }
.eyebrow { margin-bottom: .75rem; color: var(--muted); font: .72rem/1.5 var(--font-mono); letter-spacing: .065em; text-transform: uppercase; }
.eyebrow time { display: inline-block; }
.hero h1 { font-size: clamp(2.1rem, 4.2vw, 3.35rem); letter-spacing: -0.025em; line-height: 1.12; word-break: keep-all; }
.hero-target { display: block; width: fit-content; margin-top: .85rem; color: var(--primary); font: .875rem/1.6 var(--font-mono); }

.metric-grade.neutral{color:var(--muted)}
.operator-start-guide{border:1px solid var(--rule);border-top:3px solid var(--primary);padding:clamp(.9rem,2vw,1.3rem);background:var(--surface);margin-block:1rem 1.3rem;overflow-wrap:anywhere}
.operator-start-guide h2{font:500 clamp(1.3rem,2.5vw,1.7rem)/1.25 var(--font-display);margin:0;text-wrap:balance}
.operator-start-guide .guide-lead{color:var(--muted);margin:.4rem 0 .7rem}
.operator-start-steps{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:.8rem;margin:0;padding:0;list-style:none}
.operator-start-steps li{min-width:0;border-top:1px solid var(--rule);padding-top:.5rem}
.operator-start-action{min-height:2.75rem;background:transparent;color:var(--primary);padding:0;text-align:start;border:0;font-weight:700;text-decoration:underline;text-underline-offset:.2em}
.operator-start-action:hover{color:var(--fg);background:transparent}
.operator-start-action:focus-visible{outline:2px solid var(--ring);outline-offset:3px}
.operator-start-steps p{margin:.3rem 0;color:var(--muted);font-size:.92rem}
@media(max-width:700px){.operator-start-steps{grid-template-columns:1fr;gap:.35rem}}
@media print{.metric-grade.neutral{color:var(--muted)}
.operator-start-guide{display:none}}

.hero-tour-link { display: inline-flex; align-items: center; gap: .35rem; min-height: 2rem; margin-top: .55rem; padding: 0; border: 0; background: transparent; color: var(--primary); font-size: .84rem; font-weight: 600; }
.hero-tour-link:hover { background: transparent; text-decoration: underline; text-underline-offset: .25em; }
.verdict-ledger, .score-ledger { border-top: 2px solid var(--rule-strong); border-bottom: 1px solid var(--rule); }
.readiness, .regression {
  display: flex;
  align-items: center;
  gap: .55rem;
  padding: .45rem .85rem;
  background: var(--tone-bg, var(--surface-2));
  color: var(--tone, var(--muted));
  font-size: .82rem;
  font-weight: 650;
}
.readiness::before, .regression::before { content: ''; flex: 0 0 7px; height: 7px; background: currentColor; }
.readiness .help-dot { margin-inline-start: auto; }
.telemetry { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); }
.telemetry .metric { grid-column: span 4; border-top: 1px solid var(--rule); }
.telemetry .metric:nth-child(n+4) { grid-column: span 3; }
.telemetry .metric:not(:nth-child(3), :last-child) { border-inline-end: 1px solid var(--rule); }
.metric {
  --metric-size: clamp(1.1rem, 2vw, 1.65rem);
  display: grid;
  align-content: start;
  gap: .24rem;
  min-width: 0;
  padding: .65rem clamp(.45rem, 1.2vw, .9rem);
}
.metric-head { display: flex; align-items: center; justify-content: space-between; gap: .25rem; color: var(--muted); font-size: .72rem; line-height: 1.3; word-break: keep-all; }
.metric strong { color: var(--tone, var(--fg)); font: 500 var(--metric-size)/1.1 var(--font-mono); }
.metric-grade { font: 600 .69rem/1.3 var(--font-sans); color: var(--tone, var(--muted)); }
.help-dot {
  display: inline-grid;
  flex: none;
  place-items: center;
  width: 1.25rem;
  height: 1.25rem;
  min-height: 1.25rem;
  padding: 0;
  border: 1px solid var(--input-border);
  border-radius: 999px;
  background: var(--surface-2);
  color: var(--muted);
  font: 600 .68rem/1 var(--font-mono);
}
.help-dot:hover, .help-dot[aria-expanded="true"] { border-color: var(--primary); background: var(--accent-soft); color: var(--primary); }
/* Keep the complete measurement as text while typesetting its unit separately. */
@supports (content: "" / "") {
  .metric strong[data-unit] { font-size: 0; white-space: nowrap; }
  .metric strong[data-unit]::before { content: attr(data-value) / ""; font-size: var(--metric-size); }
  .metric strong[data-unit]::after {
    content: attr(data-unit) / "";
    margin-inline-start: .3em;
    color: var(--muted);
    font-size: calc(var(--metric-size) * .45);
  }
}

.section-heading { display: flex; align-items: baseline; gap: .8rem; margin-bottom: .65rem; }
.section-index, .coverage { color: var(--subtle); font: .72rem/1.4 var(--font-mono); }
.score-ledger { display: grid; grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr) minmax(0, 1fr); }
.score-col {
  display: grid;
  grid-template-rows: auto auto auto auto 1fr auto auto auto;
  gap: .6rem;
  min-width: 0;
  padding: 1.05rem clamp(.75rem, 2vw, 1.5rem) 1.15rem;
}
.score-col + .score-col { border-inline-start: 1px solid var(--rule); }
@media (width > 820px) {
  @supports (grid-template-rows: subgrid) {
    .score-col { grid-row: span 8; grid-template-rows: subgrid; }
  }
}
.score-meta { display: flex; align-items: center; justify-content: space-between; gap: .5rem; }
.score-meta h3 { display: inline-flex; align-items: center; gap: .35rem; font-size: .875rem; font-weight: 650; }
.coverage { display: inline-flex; align-items: center; gap: .25rem; flex: none; color: var(--muted); }
.plane-figure { display: flex; align-items: baseline; gap: .45rem; margin-block: .1rem; }
.plane-figure strong { font-size: clamp(2.6rem, 4.5vw, 3.6rem); font-weight: 400; line-height: 1; letter-spacing: -.035em; }
.plane-figure > span { color: var(--muted); font: .75rem/1 var(--font-mono); }
.plane-description { color: var(--muted); font-size: .875rem; }
.dist-bar { display: flex; height: 3px; overflow: hidden; background: var(--surface-3); }
.dist-bar > span { flex: none; background: var(--tone); }
.dist-legend { color: var(--muted); font-size: .75rem; }
.dist-legend span { display: inline-block; }
.dist-legend span + span::before { content: ' · '; color: var(--subtle); white-space: pre; }
.plane-note { display: flex; flex-wrap: wrap; align-items: baseline; gap: .25rem .6rem; padding-top: .5rem; border-top: 1px solid var(--rule); color: var(--muted); font-size: .78rem; line-height: 1.5; }
.inline-link { min-height: 1.5rem; padding: 0; border: 0; background: transparent; color: var(--primary); font-size: .78rem; font-weight: 650; }
.inline-link:hover { background: transparent; text-decoration: underline; text-underline-offset: .2em; }

.panel { margin-top: clamp(1.35rem, 3vw, 2.35rem); min-width: 0; }
.tabs {
  display: flex;
  gap: clamp(.35rem, 1.4vw, 1.05rem);
  width: 100%;
  overflow-x: auto;
  border-bottom: 1px solid var(--rule);
}
.tabs button {
  flex: none;
  max-width: none;
  min-height: 2.6rem;
  padding: .35rem .25rem;
  border: 0;
  border-bottom: 2px solid transparent;
  border-radius: 0;
  background: transparent;
  color: var(--muted);
}
.tabs button:hover { color: var(--fg); }
.tabs button[aria-pressed="true"] { border-bottom-color: var(--primary); color: var(--primary); }
.tabs button:focus-visible { outline-offset: -3px; }
.panel-content { display: grid; gap: 1rem; min-width: 0; padding-top: .85rem; }
.panel-content:has(> .toolbar) { gap: 0; padding-top: 0; }

.toolbar { display: flex; flex-wrap: wrap; align-items: end; gap: .55rem 1.2rem; padding-block: .85rem; border-bottom: 1px solid var(--rule); }
.toolbar input { flex: 1 1 13rem; }
.toolbar label { flex: 0 1 11rem; }
.toolbar input, .toolbar select { border-width: 0 0 1px; border-radius: 0; background: var(--bg); }
.match-count { margin-inline-start: auto; padding: .45rem 0; color: var(--muted); font: .8rem/1.5 var(--font-mono); white-space: nowrap; }
.fix-row { display: grid; grid-template-columns: minmax(0, 12rem) minmax(0, 1fr); gap: 1.5rem; padding-block: 1.65rem; border-bottom: 1px solid var(--rule); }
.fix-rail { display: grid; align-content: start; gap: .22rem; border-top: 2px solid var(--tone, var(--rule-strong)); padding-top: .55rem; }
.severity { color: var(--tone, var(--fg)); font-size: .875rem; }
.fix-rail code { color: var(--muted); font-size: .76rem; }
.roi { display: inline-flex; align-items: center; gap: .35rem; margin-top: .38rem; font: 500 .95rem/1.4 var(--font-mono); }
.fix-content { display: grid; align-content: start; gap: .7rem; min-width: 0; }
.fix-content h3 { font-size: 1.2rem; }
.fix-summary { max-width: 74ch; }
.fix-meta { color: var(--muted); font-size: .8rem; }
.fix-meta span { display: inline-block; }
details { min-width: 0; }
.url-drawer, .sieve-panel { border-block: 1px solid var(--rule); }
.sieve-panel { margin-top: 1.15rem; }
.config-preview { padding: .85rem 1rem; border-top: 1px solid var(--rule); background: var(--surface-2); font-size: .8rem; line-height: 1.6; overflow-x: auto; }
.evidence-stack { display: grid; gap: 1.5rem; }
.evidence-stack section { display: grid; gap: .6rem; min-width: 0; }
.evidence-observations { list-style: none; margin: 0; padding: 0; display: grid; gap: .85rem; }
.evidence-observation { display: grid; gap: .45rem; padding: .85rem 1rem; border: 1px solid var(--rule); background: var(--surface); }
.evidence-obs-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .45rem .8rem; }
.evidence-status { font-size: .78rem; font-weight: 650; color: var(--tone, var(--muted)); }
.evidence-obs-meta { color: var(--muted); font-size: .82rem; }
.evidence-crops { display: flex; flex-wrap: wrap; gap: .85rem; margin-top: .35rem; }
.evidence-crop { margin: 0; display: grid; gap: .3rem; padding: .5rem; border: 1px solid var(--rule); background: var(--surface-2); max-width: 100%; }
.evidence-crop figcaption { color: var(--muted); font-size: .78rem; font-weight: 600; }
.evidence-img { display: block; max-width: 100%; height: auto; border: 1px solid var(--rule); }
.compare-group { border-bottom: 1px solid var(--rule); }
summary { padding: .5rem 0; color: var(--fg); font-size: .85rem; font-weight: 650; }
summary::marker { color: var(--primary); }
.url-list, .file-list { padding: .15rem 0 .7rem 1.35rem; color: var(--muted); font-size: .83rem; }
.url-list li + li, .file-list li + li { margin-top: .2rem; }
.files { padding: .15rem 0 .4rem; }
.url-list + .files { border-top: 1px solid var(--rule); padding-top: .65rem; }
.files h4 { margin-bottom: .3rem; }
.file-list span::before { content: ' · '; color: var(--subtle); white-space: pre; }
.fix-actions, .copy-actions { display: flex; align-items: center; flex-wrap: wrap; gap: .45rem .65rem; }
.command { display: flex; align-items: baseline; flex-wrap: wrap; flex: 1 1 22rem; gap: .2rem .75rem; min-width: 0; padding: .5rem .72rem; border-radius: 2px; background: var(--code-bg); color: var(--code-fg); font: .8rem/1.5 var(--font-mono); }
.command span { font-size: .72rem; }
.primary-button { border-color: var(--primary); background: var(--primary); color: var(--primary-fg); }
.primary-button:hover { background: var(--accent-soft); color: var(--primary); }
.copy-status { color: var(--muted); font-size: .8rem; }
.empty { padding-block: .65rem 1.15rem; color: var(--muted); }

.inspector-controls { display: flex; flex-wrap: wrap; align-items: end; gap: .55rem 1.2rem; }
.inspector-controls label { flex: 1 1 18rem; max-width: 36rem; }
.page-info { padding-block: .55rem; color: var(--muted); font: .78rem/1.4 var(--font-mono); }
.page-info :is(.passed, .failed) { color: var(--tone); }
.preview-tabs button { min-height: 2.35rem; font-size: .78rem; }
.preview-stage { min-width: 0; padding: clamp(1.25rem, 3vw, 2.5rem); border: 1px solid var(--rule); background: var(--surface-2); }
.preview-stage article { min-width: 0; width: 100%; }
.mock-google, .mock-naver, .mock-og { border: 1px solid var(--mock-border); background: var(--mock-paper); color: var(--mock-ink); }
.mock-google, .mock-naver { display: grid; gap: .4rem; max-width: 41rem; padding: clamp(.75rem, 3vw, 1.35rem); }
.mock-identity { display: flex; align-items: center; gap: .5rem; }
.preview-stage cite { color: var(--mock-ink); font-size: .8rem; font-style: normal; }
.preview-stage cite a, .og-text a, .naver-media a, .og-media a { color: var(--mock-google-text); }
.mock-google h3 { color: var(--mock-google-link); font-size: 1.25rem; font-weight: 500; }
.mock-google p, .naver-result p, .og-text p { color: var(--mock-google-text); font-size: .875rem; }
.mock-google .mock-count { padding-top: .45rem; border-top: 1px solid var(--mock-border); font: .72rem/1.45 var(--font-mono); }
.mock-naver { border-top: 3px solid var(--mock-naver-green); }
.naver-icon { display: grid; flex: 0 0 1.35rem; place-items: center; height: 1.35rem; background: var(--mock-naver-green); color: var(--mock-ink); font-size: .8rem; font-weight: 700; }
.naver-result { display: grid; grid-template-columns: minmax(0, 1fr) min(5.5rem, 30%); align-items: start; gap: .75rem; }
.naver-result h3 { margin-bottom: .25rem; color: var(--mock-naver-link); }
.naver-media, .og-media { display: grid; place-items: center; overflow: hidden; border: 1px solid var(--mock-border); color: var(--mock-google-text); text-align: center; font-size: .72rem; }
.naver-media { aspect-ratio: 1; }
.og-media { aspect-ratio: 1.91 / 1; border-width: 0 0 1px; }
.naver-media img, .og-media img { display: block; width: 100%; height: 100%; object-fit: cover; }
.mock-og { max-width: 26.25rem; }
.og-text { display: grid; gap: .25rem; padding: .8rem .95rem; }
.og-text a { width: fit-content; font-size: .75rem; }
.mock-ai { max-width: 52rem; border-block: 1px solid var(--rule); background: var(--surface); }
.mock-ai-header { padding: .55rem .9rem; border-bottom: 1px solid var(--rule); color: var(--muted); font: .78rem/1.5 var(--font-mono); }
.preview-alert { padding: .4rem .9rem; border-bottom: 1px solid var(--rule); background: var(--tone-bg); color: var(--tone); font-size: .8rem; }
.mock-ai pre { padding: .9rem; white-space: pre-wrap; overflow-wrap: anywhere; font-size: .84rem; line-height: 1.65; }

.benchmark-sites, .compare-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); }
.benchmark-sites { grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr)); }
.benchmark-sites > *, .compare-grid > * { border-top: 1px solid var(--rule); }
.benchmark-sites > * + *, .compare-grid > * + * { border-inline-start: 1px solid var(--rule); }
.benchmark-site { min-width: 0; padding: .65rem .85rem; }
.benchmark-site h3 { margin-bottom: .28rem; font-size: .85rem; }
.benchmark-site > :is(a, span) { font: .78rem/1.5 var(--font-mono); }
.benchmark-state > p + p { padding: .45rem .85rem; color: var(--muted); font-size: .85rem; }
.table-wrap { width: 100%; max-width: 100%; overflow-x: auto; }
.ruled-table { width: 100%; table-layout: fixed; border-collapse: collapse; border-top: 2px solid var(--rule-strong); font-size: .85rem; }
.ruled-table :is(th, td) { padding: .58rem .7rem; border-bottom: 1px solid var(--rule); text-align: start; vertical-align: top; overflow-wrap: anywhere; }
.ruled-table thead th { color: var(--muted); font-weight: 650; }
.glossary-panel { margin-top: clamp(1.75rem, 3.5vw, 2.75rem); }
.glossary-ledger { border-top: 1px solid var(--rule); }
.glossary-row { display: grid; grid-template-columns: minmax(0, 15rem) minmax(0, 1fr); gap: .8rem 1.5rem; padding-block: 1rem; border-bottom: 1px solid var(--rule); }
.glossary-rail h3 { font-size: .95rem; font-weight: 700; }
.glossary-good { margin-top: .3rem; color: var(--pass); font-size: .78rem; font-weight: 600; }
.glossary-dl { display: grid; gap: .45rem; margin: 0; }
.glossary-item { display: grid; grid-template-columns: 5.5rem minmax(0, 1fr); gap: .4rem .8rem; font-size: .84rem; line-height: 1.55; }
.glossary-item dt { color: var(--muted); font-size: .76rem; font-weight: 650; }
.glossary-item dd { margin: 0; }
.term-popover, .tour-popover {
  position: fixed;
  width: min(26rem, calc(100vw - 1.5rem));
  padding: .85rem 1rem;
  border: 1px solid var(--rule-strong);
  border-radius: 2px;
  background: var(--surface);
  color: var(--fg);
  box-shadow: 0 12px 32px oklch(0.15 0.03 263 / 0.18);
}
.term-popover { z-index: 70; }
.term-popover[hidden], .tour-layer[hidden], .tour-nudge[hidden] { display: none; }
.tour-nudge {
  position: fixed;
  z-index: 55;
  display: grid;
  gap: .5rem;
  padding: .85rem .95rem;
  border: 1px solid var(--primary);
  border-top: 2px solid var(--primary);
  border-radius: 2px;
  background: var(--surface);
  color: var(--fg);
  box-shadow: 0 12px 28px oklch(0.15 0.03 263 / 0.16);
}
.tour-nudge::before, .tour-nudge::after {
  content: '';
  position: absolute;
  left: var(--arrow-x, 50%);
  transform: translateX(-50%);
  width: 0;
  height: 0;
  border-style: solid;
}
.tour-nudge::before {
  top: -9px;
  border-width: 0 8px 8px 8px;
  border-color: transparent transparent var(--primary) transparent;
}
.tour-nudge::after {
  top: -7px;
  border-width: 0 7px 7px 7px;
  border-color: transparent transparent var(--surface) transparent;
}
.nudge-head { display: flex; align-items: center; justify-content: space-between; gap: .5rem; }
.nudge-title { color: var(--primary); font-size: .88rem; font-weight: 700; }
.nudge-body { color: var(--muted); font-size: .82rem; line-height: 1.52; }
.nudge-actions { display: flex; justify-content: flex-end; gap: .4rem; margin-top: .1rem; }
.nudge-cta { min-height: 2rem; padding: .2rem .75rem; font-size: .8rem; }
.term-head { display: flex; align-items: center; justify-content: space-between; gap: .6rem; margin-bottom: .45rem; padding-bottom: .45rem; border-bottom: 1px solid var(--rule); }
.popover-close { min-height: 1.75rem; padding: .15rem .5rem; font-size: .75rem; }
.tour-layer { position: fixed; inset: 0; z-index: 60; pointer-events: none; }
.tour-spotlight {
  position: fixed;
  border: 2px solid var(--primary);
  border-radius: 2px;
  box-shadow: 0 0 0 4px oklch(0.55 0.16 263 / 0.24), 0 0 0 9999px oklch(0.14 0.03 263 / 0.62);
  pointer-events: none;
  transition: 160ms ease;
  transition-property: left, top, width, height;
}
[data-theme="dark"] .tour-spotlight {
  box-shadow: 0 0 0 4px oklch(0.72 0.14 263 / 0.28), 0 0 0 9999px oklch(0.04 0.02 270 / 0.78);
}
.tour-popover { z-index: 65; pointer-events: auto; display: grid; gap: .55rem; border-top: 3px solid var(--primary); max-height: min(90dvh, 42rem); overflow-y: auto; overscroll-behavior: contain; }
.tour-popover h3 { font-size: 1rem; line-height: 1.3; }
.tour-lead { color: var(--fg); font-size: .85rem; font-weight: 500; line-height: 1.55; }
.tour-live {
  padding: .45rem .65rem;
  border-inline-start: 3px solid var(--primary);
  background: var(--surface-2);
  color: var(--fg);
  font: .76rem/1.5 var(--font-mono);
}
.tour-points {
  display: grid;
  gap: .3rem;
  margin: 0;
  padding-inline-start: 1.1rem;
  color: var(--muted);
  font-size: .81rem;
  line-height: 1.5;
}
.tour-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: .6rem;
  margin-top: .2rem;
  padding-top: .55rem;
  border-top: 1px solid var(--rule);
}
.tour-dots { display: flex; align-items: center; gap: .32rem; }
.tour-dot {
  width: 8px;
  height: 8px;
  min-height: 0;
  padding: 0;
  border: 1px solid var(--rule-strong);
  border-radius: 2px;
  background: transparent;
}
.tour-dot.active { width: 18px; border-color: var(--primary); background: var(--primary); }
.tour-nav { display: flex; justify-content: flex-end; gap: .45rem; }
.fallback section + section { margin-top: 1.6rem; }
.fallback h2 { margin-bottom: .6rem; }

@media (max-width: 820px) {
  .hero, .score-ledger, .fix-row, .glossary-row, .benchmark-sites, .compare-grid { grid-template-columns: minmax(0, 1fr); }
  .hero { gap: 1.5rem; }
  .score-col + .score-col { border-inline-start: 0; border-top: 1px solid var(--rule); }
  .fix-row { gap: .9rem; }
  .fix-rail { display: flex; flex-wrap: wrap; align-items: baseline; gap: .15rem .7rem; }
  .roi { margin: 0 0 0 auto; }
  .glossary-item { grid-template-columns: minmax(0, 1fr); gap: .12rem; }
  .term-popover, .tour-popover { left: .75rem; right: .75rem; bottom: .75rem; top: auto; width: auto; max-height: 70vh; overflow-y: auto; }
  .benchmark-sites > * + *, .compare-grid > * + * { border-inline-start: 0; }
  .ruled-table :is(th, td) { padding-inline: .45rem; }
}
@media (max-width: 480px) {
  .utility-inner { flex-wrap: wrap; }
  .utility-actions { margin-inline-start: auto; }
  .toolbar input { flex-basis: 100%; }
  .toolbar label { flex: 1 1 8rem; }
  .score-col { padding-inline: .65rem; }
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation: none !important; transition: none !important; }
  button:active { transform: none; }
}
@media print {
  @page { margin: 12mm; }
  html, body { overflow: visible; }
  body, .preview-stage { background: var(--surface); }
  .frame { width: 100%; }
  .workspace { padding: 0; }
  .utility, .toolbar, .tabs, .copy-actions, .inspector-controls label, textarea, .help-dot, .hero-tour-link, .inline-link, .term-popover, .tour-nudge, .tour-layer { display: none; }
  .hero, .score-col, .fix-rail, .fix-actions, .glossary-row, .compare-group, .ruled-table tr { break-inside: avoid; }
  h2, h3, summary { break-after: avoid; }
  .command { border: 1px solid var(--rule); background: var(--surface); color: var(--fg); }
}
`;

export function renderReportHtml(report, { lang = report.target?.lang, visuals = [] } = {}) {
  const pages = report.pages ?? [];
  const clusters = report.clusters ?? [];
  const rawPlanes = report.planes ?? {};
  const target = report.target ?? {};
  const initialLang = lang === 'ko' ? 'ko' : 'en';
  const m = initialLang === 'ko' ? ko : en;
  const environment = ['preview', 'production', 'synthetic'].includes(target.class) ? target.class : 'synthetic';
  const visualCrops = (Array.isArray(visuals) ? visuals : [])
    .map(item => approvedVisualCrop(item, {
      run_id: report.run_id,
      environment,
      observations: report.diagnostic_evidence?.observations ?? [],
    }))
    .filter(Boolean);
  // One pasteable example (or "fix this at the host") per check, so the report alone says how to fix it.
  const howFor = (id, l, page, missing, fix) => placeNote(id, fix, l) ? (l === 'ko' ? '고치는 곳 · ' : 'Where to fix · ') + placeNote(id, fix, l)
    : fixExample(id, l) ? (l === 'ko' ? '고치는 법 (예시) · ' : 'How to fix (example) · ') + fixExample(id, l, { page, missing, noSitemap: fix?.no_sitemap, language: fix?.example_language, sharedShell: fix?.shared_shell, robotsRules: fix?.robots_rules, robotsResourcesOnly: fix?.robots_resources_only, noindexTag: fix?.noindex_tag, canonicalElsewhere: fix?.canonical_elsewhere }) : null;
  // The page shows one card per problem: fix records of one check (one per page template) are merged,
  // so the count and the order match the terminal and fixes.md. report.json keeps every record.
  const problems = problemsOf({ ...report, clusters }).map(({ fixes, candidate_files, ...problem }) => ({ ...problem,
    fix_ids: fixes.map(fix => fix.id), fix_spec: { ...problem.fix_spec, candidate_files } }));
  const howTo = Object.fromEntries(problems.map(fix => [fix.check_id,
    { ko: howFor(fix.check_id, 'ko', fix.example_url ?? fix.affected_urls[0], fix.missing_tags, fix), en: howFor(fix.check_id, 'en', fix.example_url ?? fix.affected_urls[0], fix.missing_tags, fix) }]).filter(([, how]) => how.ko));
  // A run with --only checks part of the list: like the terminal and report.md, it shows no score.
  const partial = { ko: partialRunNote(report, 'ko'), en: partialRunNote(report, 'en') };
  const planes = partial.en ? Object.fromEntries(Object.entries(rawPlanes).map(([key, plane]) => [key, { ...plane, score: null }])) : report.planes;
  const varied = report.diff?.varied_checks?.length ? report.diff.varied_checks : null;
  const diff = report.diff ? { ...report.diff, problem_changes: problemChanges(report.diff), notes: Object.fromEntries(['ko', 'en'].map(l => [l, [
    compareGateNote(report.diff, l),
    varied ? (l === 'ko' ? '측정할 때마다 달라질 수 있어 고쳐짐·새로 생김에 넣지 않은 항목 · ' : 'Varies between runs, not counted as fixed or new · ') +
      varied.map(check => (l === 'ko' ? ko : en).checks?.[check]?.[0] ?? check).join(', ') : null,
  ].filter(Boolean)])) } : report.diff;
  // A gated run checked a login or bot-check screen: show no fix list for it.
  const worth = { ko: ifFixedNote(report, 'ko'), en: ifFixedNote(report, 'en') };
  // Verdict words for the AI content review table; each AI problem carries the sentence the AI found and why, and a
  // problem outside the technical score says so, so the list never implies it moves that score.
  const ai_view = { verdicts: Object.fromEntries(['ko', 'en'].map(l => [l, Object.fromEntries(['pass', 'fail', 'partial'].map(status => [status, verdictLabel(status, l)]))])) };
  const pathOf = url => { try { const { pathname, search } = new URL(url); return pathname + search; } catch { return url; } };
  const shown = (report.entry_gate ? [] : problems).map(problem => {
    const source = problemSource(problem.check_id);
    const found = aiEvidence(report, problem.check_id).slice(0, 5);
    return { ...problem,
      ...(source !== 'technical' && { score_note: { ko: outsideScoreNote([problem], 'ko').replace(/^이 중 1가지는 /, '이 문제는 '), en: outsideScoreNote([problem], 'en').replace(/^1 of them comes/, 'This problem comes') } }),
      ...(found.length && { ai_evidence: found.map(row => ({ ko: evidenceLine(row, 'ko', pathOf(row.url)), en: evidenceLine(row, 'en', pathOf(row.url)) })) }) };
  });
  const readiness = { ko: readinessText(report, 'ko', ko), en: readinessText(report, 'en', en) };
  // Failing rows of urgent problems outside the technical score, added to the technical count in the 「급함」 tile.
  const contentP1 = shown.filter(problem => problem.score_note && problem.severity === 'P1').reduce((sum, problem) => sum + problem.affected_urls.length, 0);
  const view = { ...report, ...(planes !== undefined && { planes }), diff, clusters: shown,
    ...(report.semantic_judgments?.length && { ai_view }),
    ...(readiness.en !== en[report.ship_readiness] && { readiness_text: readiness }),
    ...(contentP1 && { content_p1_count: contentP1 }),
    ...(worth.en && { if_fixed_note: worth }),
    ...(report.entry_gate && { entry_gate: { ...report.entry_gate, status: { ko: gateStatus(report.entry_gate, 'ko'), en: gateStatus(report.entry_gate, 'en') } } }) };
  const data = safeJson({ report: view, translations: { ko, en }, initialLang, version: VERSION, howTo, visualCrops });
  return '<!doctype html>\n<html lang="' + initialLang + '"><head><meta charset="utf-8">' +
    '<meta http-equiv="Content-Security-Policy" content="' + cspHeaderForScript() + '">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1"><title>' + esc(m.report) +
    '</title><style>' + css + '</style></head><body>' + (partial[initialLang] ? '<aside role="note" style="padding:1rem;background:#fff3cf;color:#302300">' + esc(partial[initialLang]) + '</aside>' : '') + (report.entry_gate ? '<aside role="note" style="padding:1rem;background:#fff3cf;color:#302300"><p style="margin:0 0 .4rem;font-weight:600">' + esc(entryGateNote(report.entry_gate, initialLang)) + '</p><ul style="margin:0;padding-left:1.2rem">' +
      gateNextSteps(report.entry_gate, report.entry_gate.url ?? target.url, initialLang).map(line => '<li>' + esc(line) + '</li>').join('') + '</ul></aside>' : '') + (target.preview_source === 'static_files' ? '<aside role="note" style="padding:1rem;background:#fff3cf;color:#302300">' + (initialLang === 'ko' ? '정적 파일 진단: 실제 HTTP 서버나 브라우저를 사용하지 않았습니다. 표시 주소와 상태는 파일 확인용이며 실서비스·색인·전환·CWV는 검증되지 않았습니다.' : 'Static file audit: no HTTP server or browser. Routes and status values are synthetic; live service, indexing, conversion and CWV are unverified.') + '</aside>' : '') + fallback({ ...view, pages }, m, initialLang) +
    '<div id="optbrew-viewer"></div><script id="optbrew-data" type="application/json">' + data +
    '</script><script>' + VIEWER_SCRIPT + '</script></body></html>\n';
}

export async function writeReportHtml(outDir, report, options) {
  await mkdir(outDir, { recursive: true });
  const path = join(outDir, 'report.html');
  await writeFile(path, renderReportHtml(report, options), 'utf8');
  return path;
}
