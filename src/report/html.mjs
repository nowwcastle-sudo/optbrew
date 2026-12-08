import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { messages as en } from '../i18n/en.mjs';
import { messages as ko } from '../i18n/ko.mjs';

function viewer() {
  'use strict';
  const { report, translations, initialLang } = JSON.parse(document.getElementById('optbrew-data').textContent);
  const root = document.getElementById('optbrew-viewer');
  const previewTabs = ['google_serp', 'naver_serp', 'og_card', 'ai_markdown'];
  const tabs = ['clusters', 'preview', ...(report.competitor ? ['competitor'] : []), ...(report.diff ? ['compare'] : [])];
  const fixes = [...report.clusters].sort((a, b) => b.roi_score - a.roi_score);
  const dashboardLabels = {
    en: {
      eyebrow: 'Site audit', light: 'Light', dark: 'Dark', theme: 'Color theme',
      crawled: 'Crawled pages', templates: 'Template clusters', rendered: 'Chrome rendered',
      p0: 'P0 fails', p1: 'P1 fails', showing: 'Showing', more: ' more',
      url: 'URL', evidence: 'Evidence', title: 'Title', description: 'Desc',
    },
    ko: {
      eyebrow: '사이트 진단', light: '라이트', dark: '다크', theme: '화면 테마',
      crawled: '수집 페이지', templates: '템플릿 그룹', rendered: 'Chrome 렌더링',
      p0: 'P0 실패', p1: 'P1 실패', showing: '표시', more: '개 더 있음',
      url: 'URL', evidence: '근거', title: '제목', description: '설명',
    },
  };
  const themeRoot = document.documentElement.setAttribute ? document.documentElement : root;
  const engineNames = { google: 'Google', naver: 'Naver', ai: 'AI' };
  const outcomes = ['passed', 'failed', 'partial', 'unknown'];
  let lang = initialLang, tab = tabs[0], previewTab = previewTabs[0], page = 0, query = '', severity = '';
  let theme = 'light';
  let m = translations[lang], ui = dashboardLabels[lang];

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
  function link(value, label = value) {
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
  function metric(label, value, tone = '') {
    const tile = el('div', null, tone ? 'metric ' + tone : 'metric');
    tile.append(el('span', label), el('strong', value));
    return tile;
  }
  function utilityBar(languageToggle) {
    const header = el('div', null, 'utility');
    const frame = el('div', null, 'frame utility-inner');
    const identity = el('div', null, 'identity');
    const engines = el('div', null, 'engines');
    for (const engine of report.target.engines ?? []) {
      engines.append(el('span', Object.hasOwn(engineNames, engine) ? engineNames[engine] : engine, 'chip engine'));
    }
    identity.append(el('strong', 'optbrew', 'wordmark'), el('span', '1.0', 'chip version'),
      el('span', report.mode, 'chip mode'), engines);
    const actions = el('div', null, 'utility-actions');
    const themeToggle = button('', () => {
      theme = theme === 'light' ? 'dark' : 'light';
      syncTheme();
    });
    themeToggle.className = 'theme-toggle';
    function syncTheme() {
      const dark = theme === 'dark';
      themeRoot.setAttribute('data-theme', theme);
      themeToggle.textContent = dark ? ui.light : ui.dark;
      themeToggle.setAttribute('aria-label', ui.theme + ' · ' + themeToggle.textContent);
    }
    syncTheme();
    actions.append(themeToggle, languageToggle);
    frame.append(identity, actions);
    header.append(frame);
    return header;
  }
  function heroCard() {
    const hero = el('header', null, 'hero');
    const intro = el('div', null, 'hero-intro');
    const target = link(report.target.url);
    target.className = 'hero-target';
    const created = String(report.created_at ?? '');
    intro.append(el('p', ui.eyebrow, 'eyebrow'), el('h1', m.report), target);
    if (created) {
      const utc = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(created);
      const stamp = el('time', utc ? created.slice(0, 19).replace('T', ' ') + ' UTC' : created, 'timestamp');
      stamp.setAttribute('datetime', created);
      intro.append(stamp);
    }
    const overview = el('div', null, 'overview');
    const readiness = report.ship_readiness;
    overview.append(el('p', m.readiness + ' · ' + (m[readiness] ?? m.unknown), 'readiness ' + readiness));
    const telemetry = el('div', null, 'telemetry');
    const lab = report.render?.lab_cwv;
    telemetry.append(
      metric(ui.crawled, report.pages.length),
      metric(ui.templates, report.page_clusters?.length ?? 0),
      metric(ui.rendered, report.render?.pages_rendered ?? 0),
      metric('Lab LCP', lab?.lcp_ms == null ? m.unknown : Math.round(lab.lcp_ms) + ' ms'),
      metric('Lab CLS', lab?.cls == null ? m.unknown : Number(lab.cls).toFixed(2)),
      metric(ui.p0, report.p0_fail_count ?? 0, 'sev-P0'),
      metric(ui.p1, report.p1_fail_count ?? 0, 'sev-P1'),
    );
    overview.append(telemetry);
    hero.append(intro, overview);
    return hero;
  }
  function scoreboard() {
    const board = el('section', null, 'scoreboard');
    board.append(el('h2', m.planes));
    const grid = el('div', null, 'scores');
    for (const [key, plane] of Object.entries(report.planes)) {
      const card = el('article', null, 'score-card');
      const header = el('div', null, 'score-heading');
      const ring = el('div', null, plane.score == null ? 'ring ring-empty' : 'ring');
      const pct = Math.min(100, Math.max(0, Number(plane.score) || 0));
      ring.setAttribute('style', '--pct:' + pct);
      if (plane.score == null) ring.setAttribute('aria-label', m.unknown);
      ring.append(el('strong', plane.score ?? '--', 'ring-inner'));
      const title = el('div', null, 'score-title');
      title.append(el('h3', m[key]), el('span', m.coverage + ' ' + plane.coverage + '%', 'chip coverage'));
      header.append(ring, title);
      const distribution = el('div', null, 'dist-bar');
      distribution.setAttribute('aria-hidden', 'true');
      const legend = el('div', null, 'dist-legend');
      const total = outcomes.reduce((sum, outcome) => sum + (plane[outcome] ?? 0), 0);
      for (const outcome of outcomes) {
        const count = plane[outcome] ?? 0;
        const segment = el('span', null, outcome);
        segment.setAttribute('style', 'width:' + (total ? count / total * 100 : 0) + '%');
        distribution.append(segment);
        legend.append(el('span', m[outcome] + ' ' + count, 'chip ' + outcome));
      }
      card.append(header, el('p', m[key + '_description'], 'muted'), distribution, legend);
      grid.append(card);
    }
    board.append(grid);
    return board;
  }
  function promptFor(fix) {
    const spec = fix.fix_spec;
    if (!/^fix-\d+$/.test(fix.id) || !Object.hasOwn(m.checks, fix.check_id) ||
        !/^optbrew preview http:\/\/localhost:3000 --only (?:technical|naver|ai|schema|cwv|links|facts|conversion)$/.test(spec.verify_cmd)) return '';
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
  function fixCard(fix) {
    const spec = fix.fix_spec;
    const card = el('article', null, 'fix-card sev-' + fix.severity);
    const labels = el('div', null, 'fix-labels');
    labels.append(el('span', m.severities[fix.severity] ?? fix.severity, 'chip severity'),
      el('code', fix.id, 'chip'), el('code', fix.check_id, 'chip'),
      el('span', m.roi + ' · ' + fix.roi_score, 'chip roi'));
    const metadata = el('div', null, 'fix-meta');
    metadata.append(
      el('span', m.layer + ' · ' + (m.layers[spec.layer] ?? spec.layer), 'chip'),
      el('span', m.affected + ' · ' + fix.affected_urls.length, 'chip'),
      el('span', m.confidence + ' · ' + (m.confidences[spec.confidence] ?? m.unknown), 'chip'),
    );
    card.append(labels, el('h3', m.checks[fix.check_id]?.[0] ?? fix.check_id),
      el('p', fix['summary_' + lang], 'fix-summary'), metadata);
    if (fix.affected_urls.length) {
      const drawer = el('details', null, 'url-drawer');
      const urls = el('ul', null, 'url-list');
      for (const url of fix.affected_urls.slice(0, 20)) {
        const item = el('li');
        item.append(link(url));
        urls.append(item);
      }
      if (fix.affected_urls.length > 20) {
        urls.append(el('li', '+' + (fix.affected_urls.length - 20) + ui.more, 'muted'));
      }
      drawer.append(el('summary', m.affected + ' (' + fix.affected_urls.length + ')'), urls);
      card.append(drawer);
    }
    if (spec.candidate_files.length) {
      const files = el('div', null, 'files');
      const list = el('ul', null, 'file-list');
      for (const file of spec.candidate_files) {
        const item = el('li');
        item.append(el('code', file.path + ':' + file.line, 'chip'),
          el('span', m.confidences[file.confidence] ?? m.unknown, 'chip coverage'));
        list.append(item);
      }
      files.append(el('h4', m.candidates), list);
      card.append(files);
    }
    const footer = el('footer', null, 'fix-actions');
    const command = el('div', null, 'command');
    command.append(el('span', m.verify), el('code', spec.verify_cmd));
    footer.append(command);
    const prompt = promptFor(fix);
    if (prompt) {
      const actions = el('div', null, 'copy-actions');
      const status = el('span', null, 'chip copy-status');
      status.setAttribute('role', 'status');
      const copy = button(m.copy, () => copyPrompt(prompt, card, status));
      copy.className = 'primary-button';
      actions.append(copy, status);
      footer.append(actions);
    }
    card.append(footer);
    return card;
  }
  function fixBoard(panel) {
    const input = el('input');
    input.type = 'search';
    input.value = query;
    input.placeholder = m.search;
    input.setAttribute('aria-label', m.search);
    const count = el('span', null, 'chip match-count');
    count.setAttribute('role', 'status');
    const list = el('div', null, 'board');
    function filter() {
      const needle = query.trim().toLowerCase();
      const matching = fixes.filter(fix => (!severity || fix.severity === severity) &&
        [fix.id, fix.check_id, m.checks[fix.check_id]?.[0], fix['summary_' + lang],
          ...fix.fix_spec.candidate_files.map(file => file.path)].join(' ').toLowerCase().includes(needle));
      count.textContent = ui.showing + ' ' + matching.length + ' / ' + fixes.length;
      list.replaceChildren(...(matching.length ? matching.map(fixCard) : [el('p', m.noFindings, 'empty')]));
    }
    input.addEventListener('input', () => { query = input.value; filter(); });
    const toolbar = el('div', null, 'toolbar');
    toolbar.append(input, select(m.severity, [['', m.all], ...['P0', 'P1', 'P2'].map(key => [key, m.severities[key]])],
      severity, value => { severity = value; filter(); }), count);
    panel.append(toolbar, list);
    filter();
    const anomalies = report.sieve_anomalies ?? [];
    if (anomalies.length) {
      const sieve = el('details', null, 'sieve-panel');
      const rows = anomalies.map(({ reason, url, evidence }) => {
        const { field, observed, expected, rawChars, renderedChars } = evidence ?? {};
        let detail = m.unknown;
        if (field != null && observed != null && expected != null) detail = field + ' · ' + observed + ' ≠ ' + expected;
        else if (rawChars != null && renderedChars != null) detail = rawChars + ' → ' + renderedChars;
        else if (evidence != null) detail = typeof evidence === 'object' ? JSON.stringify(evidence) : evidence;
        return [m.reasons[reason] ?? reason, link(url), detail];
      });
      sieve.append(el('summary', m.sieve + ' (' + anomalies.length + ')'), table([m.reason, ui.url, ui.evidence], rows));
      panel.append(sieve);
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
    if (!report.pages.length) { panel.append(el('p', m.noPages, 'empty')); return; }
    const controls = el('div', null, 'inspector-controls');
    const pageInfo = el('div', null, 'page-info');
    const stage = el('div', null, 'preview-stage');
    function redraw() {
      const audited = report.pages[page];
      const entry = audited.previews[previewTab];
      const http = Number(audited.status);
      const status = http >= 400 ? 'failed' : http >= 200 ? 'passed' : 'unknown';
      pageInfo.replaceChildren(el('span', 'HTTP ' + (audited.status ?? m.unknown), 'chip ' + status),
        el('code', audited.cluster_id ?? m.unknown, 'chip'));
      if (previewTab === 'ai_markdown') {
        const card = el('article', null, 'mock-ai');
        const chrome = el('div', null, 'mock-ai-header');
        const dots = el('span', null, 'window-dots');
        dots.setAttribute('aria-hidden', 'true');
        dots.append(el('span'), el('span'), el('span'));
        chrome.append(dots, el('code', 'Markdown'));
        card.append(chrome);
        let body = entry;
        for (const [suffix, label] of [['[Raw and rendered content differ substantially]', m.loss],
          ['[Truncated at 4000 characters]', m.truncated]]) {
          if (body.endsWith(suffix)) {
            body = body.slice(0, -suffix.length).trimEnd();
            card.append(el('p', label, 'chip partial preview-alert'));
          }
        }
        card.append(el('pre', body));
        stage.replaceChildren(card);
        return;
      }
      const address = entry.display_url || entry.url || audited.url;
      const citation = el('cite');
      citation.append(link(address));
      const heading = el('h3', entry.title);
      const description = el('p', entry.description);
      const image = entry.image || entry.og_image;
      if (previewTab === 'google_serp') {
        const card = el('article', null, 'mock-google');
        const identity = el('div', null, 'mock-identity');
        const favicon = el('span', null, 'favicon');
        favicon.setAttribute('aria-hidden', 'true');
        identity.append(favicon, citation);
        card.append(identity, heading, description, el('p',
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
        try { domain = new URL(address).hostname || address; } catch {}
        text.append(link(address, domain), heading, description);
        card.append(previewMedia(image, 'og-media'), text);
        stage.replaceChildren(card);
      }
    }
    controls.append(select(m.page, report.pages.map((item, i) => [String(i), item.url]), String(page),
      value => { page = Number(value); redraw(); }), pageInfo);
    panel.append(controls, tabBar(previewTabs, previewTab, m.preview, key => {
      previewTab = key;
      redraw();
    }, 'tabs segmented'), stage);
    redraw();
  }
  function table(headers, rows) {
    const table = el('table');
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
    return table;
  }
  function benchmark(panel) {
    const other = report.competitor;
    const sites = el('div', null, 'benchmark-grid');
    for (const [name, url, pages, score] of [
      [m.primary, report.target.url, report.pages.length, report.planes.plane1_technical?.score],
      [m.competitor, other.url, other.page_count, other.planes?.plane1_technical?.score],
    ]) {
      const site = el('article', null, 'benchmark-card');
      const metrics = el('div', null, 'benchmark-metrics');
      metrics.append(metric(m.page_count, pages ?? m.unknown), metric(m.plane1_technical, score ?? m.unknown));
      site.append(el('h3', name));
      if (url) site.append(link(url));
      site.append(metrics);
      sites.append(site);
    }
    const state = el('div', null, 'benchmark-state');
    const tone = other.status === 'ok' ? 'passed' : 'failed';
    state.append(el('span', m[other.status] ?? m.unknown, 'chip ' + tone));
    if (other.status !== 'ok') {
      state.append(el('p', m.reason + ' · ' + (m.reasons[other.reason] ?? other.reason ?? m.unknown)));
    }
    panel.append(state, sites, table(['', m.primary, m.competitor], [
      [m.page_count, report.pages.length, other.page_count ?? m.unknown],
      [m.plane1_technical, report.planes.plane1_technical?.score ?? m.unknown, other.planes?.plane1_technical?.score ?? m.unknown],
      ...(other.gaps?.checks ?? []).map(row => [m.checks[row.check_id]?.[0] ?? row.check_id, row.primary_affected, row.competitor_affected]),
    ]));
    if (other.status === 'ok') {
      panel.append(el('p', m.competitorDelta + ' · ' + (other.gaps?.plane1_delta ?? m.unknown), 'muted'));
    }
  }
  function delta(panel) {
    const diff = report.diff;
    const banner = el('p', m.regression + ' · ' + (diff.regression ? m.yes : m.no),
      'regression ' + (diff.regression ? 'failed' : 'passed'));
    const metrics = el('div', null, 'compare-grid');
    for (const key of ['plane1_delta', 'new_p0_count', 'new_p1_count']) {
      metrics.append(metric(m[key], diff[key] ?? m.unknown));
    }
    panel.append(banner, metrics);
    for (const key of ['common_urls', 'resolved_clusters', 'new_clusters', 'persisting_clusters']) {
      const values = diff[key] ?? [];
      const group = el('details', null, 'compare-group');
      group.append(el('summary', m[key] + ' (' + values.length + ')'));
      const list = el('ul', null, 'url-list');
      for (const value of values) {
        const item = el('li');
        item.append(key === 'common_urls' ? link(value) : el('span', value));
        list.append(item);
      }
      group.append(list);
      panel.append(group);
    }
  }
  function render() {
    m = translations[lang];
    ui = dashboardLabels[lang];
    document.documentElement.lang = lang;
    document.title = m.report;
    const toggle = button(lang === 'ko' ? 'KO / EN →' : '← KO / EN', () => {
      lang = lang === 'ko' ? 'en' : 'ko';
      render().focus();
    });
    toggle.setAttribute('aria-label', m.language + ' · KO / EN');
    const workspace = el('div', null, 'frame workspace');
    const panel = el('section', null, 'panel');
    const content = el('div', null, 'panel-content');
    function showTab() {
      content.replaceChildren(el('h2', m[tab]));
      ({ clusters: fixBoard, preview: inspector, competitor: benchmark, compare: delta })[tab](content);
    }
    panel.append(tabBar(tabs, tab, m.report, key => { tab = key; showTab(); }), content);
    showTab();
    workspace.append(heroCard(), scoreboard(), panel);
    root.replaceChildren(utilityBar(toggle), workspace);
    return toggle;
  }
  render();
}

export const VIEWER_SCRIPT = '(' + viewer.toString().replace(/\r\n?/g, '\n') + ')();';

export function cspHeaderForScript(script = VIEWER_SCRIPT) {
  const hash = createHash('sha256').update(script, 'utf8').digest('base64');
  return "default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-" + hash +
    "'; img-src data:; form-action 'none'; base-uri 'none'";
}

const htmlEscapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => htmlEscapes[char]);
const safeJson = value => JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, char =>
  '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));

function fallback(report, m, lang) {
  const planes = Object.entries(report.planes).map(([key, plane]) =>
    '<tr><th>' + esc(m[key]) + '</th><td>' + esc(plane.score ?? m.unknown) +
    '</td><td>' + esc(m.coverage) + ' ' + esc(plane.coverage) + '%</td></tr>').join('');
  const clusters = [...report.clusters].sort((a, b) => b.roi_score - a.roi_score).map(fix =>
    '<tr><th>' + esc(fix.id) + '</th><td>' + esc(m.severities[fix.severity]) + '</td><td>' +
    esc(fix['summary_' + lang]) + '</td><td>' + esc(m.affected) + ' ' + fix.affected_urls.length + '</td><td>' +
    esc(m.roi) + ' ' + esc(fix.roi_score) + '</td><td>' + esc(fix.fix_spec.verify_cmd) + '</td></tr>').join('');
  return '<noscript><div class="fallback frame workspace"><header><h1>' + esc(m.report) + '</h1><p>' + esc(report.target.url) +
    '</p><p>' + esc(m.readiness) + ' · ' + esc(m[report.ship_readiness]) +
    '</p></header><section><h2>' + esc(m.planes) + '</h2><table>' + planes +
    '</table></section><section><h2>' + esc(m.clusters) + '</h2>' + (clusters ? '<table>' + clusters + '</table>' :
      '<p>' + esc(m.noFindings) + '</p>') + '</section></div></noscript>';
}

const css = `
:root {
  color-scheme: light;
  --bg: #F6F5F0;
  --surface: #FFFFFF;
  --surface-2: #FBFBF8;
  --surface-3: #F0EFE9;
  --ink: #161B17;
  --muted: #5A645C;
  --subtle: #7B857D;
  --border: rgba(22,27,23,0.09);
  --border-strong: rgba(22,27,23,0.16);
  --accent: #185B3C;
  --accent-soft: #E9F3ED;
  --on-accent: #FFFFFF;
  --shadow: 0 1px 2px rgba(18,24,20,0.04), 0 8px 24px rgba(18,24,20,0.04);
  --pass: #047857;
  --pass-bg: #ECFDF5;
  --fail: #B91C1C;
  --fail-bg: #FEF2F2;
  --partial: #B45309;
  --partial-bg: #FFFBEB;
  --info: #1D4ED8;
  --info-bg: #EFF6FF;
  --sans: 'Pretendard Variable', 'Pretendard', 'Apple SD Gothic Neo', 'Malgun Gothic', -apple-system, BlinkMacSystemFont, sans-serif;
  --mono: 'JetBrains Mono', 'Cascadia Code', ui-monospace, SFMono-Regular, monospace;
}
[data-theme="dark"] {
  color-scheme: dark;
  --bg: #0D110F;
  --surface: #151B18;
  --surface-2: #1A221E;
  --surface-3: #202924;
  --ink: #EAEFEA;
  --muted: #9AA69D;
  --subtle: #76837A;
  --border: rgba(234,239,234,0.10);
  --border-strong: rgba(234,239,234,0.18);
  --accent: #4BB582;
  --accent-soft: rgba(75,181,130,0.14);
  --on-accent: #0D110F;
  --shadow: 0 1px 2px rgba(0,0,0,0.2), 0 8px 24px rgba(0,0,0,0.16);
  --pass: #6EE7B7;
  --pass-bg: rgba(16,185,129,0.14);
  --fail: #FCA5A5;
  --fail-bg: rgba(239,68,68,0.14);
  --partial: #FCD34D;
  --partial-bg: rgba(245,158,11,0.14);
  --info: #93C5FD;
  --info-bg: rgba(59,130,246,0.14);
}

*, *::before, *::after { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--ink); font: 15px/1.55 var(--sans); font-variant-numeric: tabular-nums; }
h1, h2, h3, h4, p, ul, pre { margin: 0; }
h1, h2, h3, h4 { line-height: 1.2; }
h2 { font-size: clamp(1.25rem, 2.5vw, 1.65rem); letter-spacing: -.035em; }
h3 { font-size: 1.1rem; letter-spacing: -.02em; }
h4 { font-size: .85rem; }
a { color: var(--accent); text-underline-offset: .22em; }
code, pre, .timestamp, .version { font-family: var(--mono); }
button, input, select, textarea {
  min-width: 0;
  max-width: 100%;
  min-height: 2.5rem;
  padding: .45rem .75rem;
  border: 1px solid var(--border-strong);
  border-radius: .55rem;
  background: var(--surface);
  color: var(--ink);
  font: inherit;
}
button, summary { cursor: pointer; }
button { font-size: .83rem; font-weight: 700; transition: background-color .16s, color .16s, border-color .16s; }
button:hover { background: var(--surface-3); }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
input::placeholder { color: var(--muted); }
label { display: grid; min-width: 0; gap: .25rem; color: var(--muted); font-size: .78rem; font-weight: 650; }
label select { width: 100%; color: var(--ink); font-size: .88rem; font-weight: 500; }
textarea { display: block; width: 100%; min-height: 5rem; font: .8rem/1.6 var(--mono); }
.muted { color: var(--muted); }
.chip {
  display: inline-flex;
  align-items: center;
  min-width: 0;
  padding: .2rem .58rem;
  border-radius: .4rem;
  background: var(--surface-3);
  color: var(--muted);
  font-size: .76rem;
  font-weight: 650;
}
:is(.ready, .passed) { --tone: var(--pass); --tone-bg: var(--pass-bg); }
:is(.blocked, .failed, .sev-P0) { --tone: var(--fail); --tone-bg: var(--fail-bg); }
:is(.needs_work, .partial, .sev-P1) { --tone: var(--partial); --tone-bg: var(--partial-bg); }
:is(.sev-P2, .sev-info) { --tone: var(--info); --tone-bg: var(--info-bg); }
.unknown { --tone: var(--muted); --tone-bg: var(--surface-3); }
.chip:is(.severity, .passed, .failed, .partial, .unknown), .readiness, .regression {
  background: var(--tone-bg, var(--surface-3));
  color: var(--tone, var(--muted));
}
.frame { width: min(100% - clamp(1.5rem, 6vw, 5rem), 78rem); margin-inline: auto; }
.workspace { display: grid; gap: clamp(1.25rem, 3vw, 2rem); padding-block: clamp(1rem, 3vw, 2rem) 4rem; }
.workspace, .fallback { overflow-wrap: anywhere; }

.utility { position: sticky; top: 0; z-index: 2; background: var(--surface-2); border-bottom: 1px solid var(--border); }
.utility-inner, .identity, .engines, .utility-actions { display: flex; align-items: center; }
.utility-inner { justify-content: space-between; gap: .75rem; min-height: 4.15rem; padding-block: .5rem; }
.identity { flex-wrap: wrap; gap: .45rem; }
.engines { flex-wrap: wrap; gap: .35rem; }
.utility-actions { flex-shrink: 0; gap: .4rem; }
.utility-actions button { white-space: nowrap; }
.wordmark { margin-right: .18rem; font-size: 1.35rem; font-weight: 850; line-height: 1; letter-spacing: -.065em; }
.version, .engine { border: 1px solid var(--border); background: transparent; }
.mode, .roi, .coverage, .match-count, .copy-status { background: var(--accent-soft); color: var(--accent); }
.mode { text-transform: capitalize; }
.theme-toggle { background: transparent; }

.hero, .score-card, .panel, .fix-card, .benchmark-card, .fallback header {
  min-width: 0;
  border: 1px solid var(--border);
  border-radius: 1rem;
  background: var(--surface);
  box-shadow: var(--shadow);
}
.hero { display: grid; grid-template-columns: minmax(0, 1.08fr) minmax(0, 1fr); }
.hero-intro, .overview, .fallback header { padding: clamp(1.15rem, 3vw, 2.25rem); }
.hero-intro { align-self: center; }
.eyebrow { margin-bottom: .65rem; color: var(--accent); font-size: .72rem; font-weight: 800; letter-spacing: .11em; text-transform: uppercase; }
.hero h1, .fallback h1 { font-size: clamp(2rem, 4.2vw, 3.35rem); font-weight: 800; letter-spacing: -.055em; line-height: 1.08; word-break: keep-all; text-wrap: balance; }
.hero-target { display: block; width: fit-content; margin-top: 1rem; font-weight: 650; }
.timestamp { display: block; margin-top: .5rem; color: var(--muted); font-size: .77rem; }
.overview { display: grid; gap: .8rem; align-content: center; border-inline-start: 1px solid var(--border); border-radius: 0 1rem 1rem 0; background: var(--surface-2); }
.readiness, .regression { display: flex; align-items: center; gap: .55rem; padding: .78rem .9rem; border-radius: .62rem; font-weight: 780; }
.readiness::before, .regression::before { content: ''; flex: 0 0 .55rem; height: .55rem; border-radius: 50%; background: currentColor; }
.telemetry, .benchmark-metrics, .compare-grid { display: grid; gap: .45rem; }
.telemetry { grid-template-columns: repeat(12, minmax(0, 1fr)); }
.telemetry .metric { grid-column: span 4; }
.telemetry .metric:nth-child(n+4) { grid-column: span 3; }
.metric { display: grid; gap: .2rem; align-content: space-between; padding: .6rem .7rem; border: 1px solid var(--border); border-radius: .6rem; background: var(--surface); }
.metric span { color: var(--muted); font-size: .74rem; font-weight: 650; line-height: 1.3; }
.metric strong { color: var(--tone, var(--ink)); font-size: 1.17rem; font-weight: 780; line-height: 1.25; }

.scoreboard h2 { margin-bottom: .75rem; }
.scores, .benchmark-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .75rem; }
.score-card { display: grid; grid-template-rows: auto 1fr auto auto; gap: .75rem; padding: clamp(.85rem, 2vw, 1.25rem); }
.score-heading { display: flex; align-items: center; gap: .75rem; }
.score-title { display: grid; justify-items: start; gap: .4rem; }
.score-title h3 { font-size: 1rem; }
.score-card p { font-size: .83rem; }
.ring {
  --ring-color: var(--accent);
  display: grid;
  place-items: center;
  flex: 0 0 auto;
  width: 3.65rem;
  aspect-ratio: 1;
  border-radius: 50%;
  background: conic-gradient(var(--ring-color) calc(var(--pct) * 1%), var(--surface-3) 0);
}
.ring-inner { display: grid; place-items: center; width: calc(100% - .55rem); aspect-ratio: 1; border-radius: 50%; background: var(--surface); font-size: 1.26rem; }
.ring-empty { border: 1px dashed var(--subtle); background: var(--surface-2); color: var(--muted); }
.dist-bar { display: flex; height: .38rem; overflow: hidden; border-radius: 1rem; background: var(--surface-3); }
.dist-bar span { background: var(--tone); }
.dist-bar .unknown { background: var(--subtle); }
.dist-legend, .fix-labels, .fix-meta, .copy-actions, .page-info, .benchmark-state { display: flex; align-items: center; flex-wrap: wrap; gap: .4rem; }
.dist-legend .chip { padding-inline: .4rem; font-size: .71rem; }

.panel { background: var(--surface-2); }
.tabs { display: flex; align-items: stretch; flex-wrap: wrap; gap: .35rem; padding: .55rem; border-bottom: 1px solid var(--border); }
.tabs button { border-color: transparent; background: transparent; color: var(--muted); }
.tabs button:hover { background: var(--surface-3); color: var(--ink); }
.tabs button[aria-pressed="true"] { border-color: var(--border); background: var(--accent-soft); color: var(--accent); }
.panel-content { display: grid; gap: .85rem; padding: clamp(.8rem, 2.25vw, 1.65rem); }
.toolbar { display: flex; align-items: end; flex-wrap: wrap; gap: .65rem; }
.toolbar input { flex: 1 1 13rem; }
.toolbar label { flex: 0 1 12rem; }
.match-count { align-self: flex-end; min-height: 2.5rem; padding-inline: .75rem; }
.board { display: grid; gap: .75rem; }
.fix-card { display: grid; gap: .68rem; padding: clamp(.85rem, 2vw, 1.25rem); border-inline-start: 4px solid var(--tone, var(--subtle)); }
.fix-card h3 { font-size: 1.25rem; }
.fix-summary { color: var(--muted); }
.roi { margin-inline-start: auto; }
details { min-width: 0; border: 1px solid var(--border); border-radius: .65rem; background: var(--surface); }
summary { padding: .65rem .85rem; color: var(--ink); font-size: .88rem; font-weight: 700; }
summary::marker { color: var(--accent); }
details[open] > summary { border-bottom: 1px solid var(--border); }
.url-list { padding: .6rem 1rem .75rem 2.05rem; color: var(--muted); font-size: .85rem; }
.url-list li + li { margin-top: .32rem; }
.files { display: grid; gap: .45rem; padding: .65rem .8rem; border-radius: .65rem; background: var(--surface-2); }
.file-list { display: flex; flex-wrap: wrap; gap: .4rem .75rem; padding: 0; list-style: none; }
.file-list li { display: flex; align-items: center; flex-wrap: wrap; gap: .3rem; min-width: 0; }
.fix-actions { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: .65rem; }
.command { display: flex; align-items: baseline; flex-wrap: wrap; flex: 1 1 22rem; gap: .2rem .7rem; padding: .6rem .75rem; border-radius: .55rem; background: #202924; color: #EAEFEA; }
.command span { color: #B5C0B7; font-size: .74rem; font-weight: 700; }
.command code { font-size: .8rem; }
.primary-button { border-color: var(--accent); background: var(--accent); color: var(--on-accent); }
.primary-button:hover { background: var(--accent-soft); color: var(--accent); }
.copy-status:empty { padding: 0; }
.empty { padding: 1.1rem; border: 1px dashed var(--border-strong); border-radius: .65rem; color: var(--muted); }

.inspector-controls { display: flex; flex-wrap: wrap; align-items: end; gap: .6rem 1rem; }
.inspector-controls label { flex: 1 1 18rem; }
.page-info { min-height: 2.5rem; }
.segmented { justify-self: start; border: 1px solid var(--border); border-radius: .65rem; background: var(--surface-3); padding: .24rem; }
.segmented button { min-height: 2.2rem; }
.segmented button[aria-pressed="true"] { background: var(--surface); }
.preview-stage { display: grid; justify-items: start; padding: clamp(.7rem, 3vw, 2rem); border: 1px solid var(--border); border-radius: .75rem; background: var(--surface-3); }
.preview-stage article { min-width: 0; width: 100%; border-radius: .7rem; box-shadow: var(--shadow); }
.mock-google, .mock-naver, .mock-og { background: #FFFFFF; border: 1px solid #E1E4E1; color: #202124; }
.mock-google, .mock-naver { display: grid; gap: .45rem; max-width: 41rem; padding: clamp(.85rem, 3vw, 1.4rem); }
.mock-identity { display: flex; align-items: center; gap: .55rem; }
.mock-identity cite { min-width: 0; font-size: .8rem; font-style: normal; }
.mock-identity a, .og-text a, .naver-media a, .og-media a { color: #454D48; }
.favicon, .naver-icon { display: grid; flex: 0 0 auto; place-items: center; width: 1.65rem; aspect-ratio: 1; }
.favicon { border: 1px solid #DADCE0; border-radius: 50%; background: #F1F3F4; }
.favicon::before { content: ''; width: .75rem; aspect-ratio: 1; border: 1px solid #72777C; border-radius: 50%; }
.mock-google h3 { color: #1A0DAB; font-size: 20px; font-weight: 500; letter-spacing: 0; }
.mock-google p { color: #4D5156; font-size: .9rem; }
.mock-google .mock-count { margin-top: .38rem; padding-top: .5rem; border-top: 1px solid #E1E4E1; font: .72rem/1.45 var(--mono); }
.mock-naver { border-top: 4px solid #03C75A; }
.naver-icon { border-radius: .25rem; background: #03C75A; color: #10341F; font-weight: 900; }
.naver-result { display: grid; grid-template-columns: minmax(0, 1fr) 88px; align-items: start; gap: .75rem; }
.naver-result h3 { margin-bottom: .28rem; color: #0068C3; }
.naver-result p, .og-text p { color: #4D5156; font-size: .85rem; }
.naver-media, .og-media { display: grid; place-items: center; overflow: hidden; border: 1px solid #E1E4E1; background: #F0EFE9; color: #454D48; text-align: center; font-size: .72rem; }
.naver-media { width: 88px; height: 88px; border-radius: .45rem; }
.og-media { aspect-ratio: 1.91 / 1; border-width: 0 0 1px; }
.naver-media img, .og-media img { display: block; width: 100%; height: 100%; object-fit: cover; }
.mock-og { max-width: 420px; overflow: hidden; }
.og-text { display: grid; gap: .25rem; padding: .85rem 1rem; }
.og-text a { width: fit-content; font-size: .74rem; font-weight: 700; }
.mock-ai { max-width: 52rem; overflow: hidden; border: 1px solid var(--border); background: var(--surface); }
.mock-ai-header { display: flex; align-items: center; gap: .8rem; padding: .65rem .95rem; border-bottom: 1px solid var(--border); background: var(--surface-2); color: var(--muted); font-size: .8rem; }
.window-dots { display: flex; gap: 4px; }
.window-dots span { width: 8px; height: 8px; border-radius: 50%; background: var(--subtle); }
.preview-alert { margin: .65rem 0 0 .9rem; }
.mock-ai pre { padding: 1rem; white-space: pre-wrap; overflow-wrap: anywhere; font-size: .84rem; line-height: 1.65; }

.benchmark-grid, .benchmark-metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.benchmark-card { display: grid; gap: .5rem; align-content: start; padding: .9rem; }
.benchmark-card > a { width: fit-content; font-size: .84rem; }
.benchmark-metrics .metric { background: var(--surface-2); }
.benchmark-state p { color: var(--muted); }
.compare-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.compare-grid .metric { padding: .8rem .95rem; }
.compare-grid strong { font-size: 1.55rem; }

table { width: 100%; table-layout: fixed; border-collapse: collapse; background: var(--surface); font-size: .85rem; }
th, td { padding: .62rem .75rem; border-bottom: 1px solid var(--border); text-align: start; vertical-align: top; overflow-wrap: anywhere; }
thead th { background: var(--surface-3); color: var(--muted); font-weight: 750; }
tbody tr:nth-child(even) { background: var(--surface-2); }
.fallback header { display: grid; gap: .6rem; }
.fallback h2 { margin-bottom: .65rem; }

@media (max-width: 720px) {
  .hero, .scores, .benchmark-grid, .compare-grid { grid-template-columns: minmax(0, 1fr); }
  .overview { border-inline-start: 0; border-top: 1px solid var(--border); border-radius: 0 0 1rem 1rem; }
  .utility-inner { flex-wrap: wrap; gap: .4rem .75rem; }
  .utility-actions { margin-inline-start: auto; }
  .toolbar label { flex: 1 1 9rem; }
  .tabs button { flex-grow: 1; }
  .segmented { justify-self: stretch; }
  th, td { padding: .55rem .45rem; }
}
@media (max-width: 420px) {
  .utility-inner { justify-content: flex-start; }
  .utility-inner .identity { flex-basis: 100%; }
  .metric { padding-inline: .45rem; }
  .score-heading { gap: .55rem; }
  .toolbar input { flex-basis: 100%; }
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation: none !important; transition: none !important; }
}
@media print {
  :root, [data-theme="dark"] {
    color-scheme: light;
    --bg: #FFF; --surface: #FFF; --surface-2: #FFF; --surface-3: #F3F3F0;
    --ink: #161B17; --muted: #343D36; --subtle: #636D65;
    --border: #D6DAD5; --border-strong: #BFC5BE; --shadow: none;
    --accent: #185B3C; --accent-soft: #E9F3ED;
    --pass: #047857; --pass-bg: #ECFDF5; --fail: #B91C1C; --fail-bg: #FEF2F2;
    --partial: #B45309; --partial-bg: #FFFBEB; --info: #1D4ED8; --info-bg: #EFF6FF;
  }
  @page { margin: 12mm; }
  .frame { width: 100%; }
  .workspace { padding: 0; }
  .utility, .toolbar, .tabs, .copy-actions, .inspector-controls label, textarea { display: none; }
  .hero, .score-card, .fix-card, .benchmark-card, .compare-group, table tr { break-inside: avoid; }
  h2, summary { break-after: avoid; }
  .command { background: var(--surface); border: 1px solid var(--border); color: var(--ink); }
  .command span { color: var(--muted); }
}
`;

export function renderReportHtml(report, { lang = report.target.lang } = {}) {
  const initialLang = lang === 'ko' ? 'ko' : 'en';
  const m = initialLang === 'ko' ? ko : en;
  const data = safeJson({ report, translations: { ko, en }, initialLang });
  return '<!doctype html>\n<html lang="' + initialLang + '"><head><meta charset="utf-8">' +
    '<meta http-equiv="Content-Security-Policy" content="' + cspHeaderForScript() + '">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1"><title>' + esc(m.report) +
    '</title><style>' + css + '</style></head><body>' + fallback(report, m, initialLang) +
    '<main id="optbrew-viewer"></main><script id="optbrew-data" type="application/json">' + data +
    '</script><script>' + VIEWER_SCRIPT + '</script></body></html>\n';
}

export async function writeReportHtml(outDir, report, options) {
  await mkdir(outDir, { recursive: true });
  const path = join(outDir, 'report.html');
  await writeFile(path, renderReportHtml(report, options), 'utf8');
  return path;
}
