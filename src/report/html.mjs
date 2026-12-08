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
  let lang = initialLang, tab = tabs[0], previewTab = previewTabs[0], page = 0, query = '', severity = '';
  let m = translations[lang];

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
  function tabBar(keys, current, selectTab) {
    const nav = el('nav', null, 'tabs');
    for (const key of keys) {
      const item = button(m[key], () => selectTab(key));
      item.setAttribute('aria-pressed', String(current === key));
      nav.append(item);
    }
    return nav;
  }
  function scoreboard() {
    const board = el('section');
    board.append(el('h2', m.planes));
    const grid = el('div', null, 'scores');
    for (const [key, plane] of Object.entries(report.planes)) {
      const card = el('article');
      card.append(el('h3', m[key]), el('strong', plane.score ?? m.unknown, 'score'),
        el('p', m.coverage + ' ' + plane.coverage + '%'), el('p', m[key + '_description'], 'muted'),
        el('p', ['passed', 'failed', 'partial', 'unknown'].map(k => m[k] + ' ' + plane[k]).join(' · '), 'muted'));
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
    const card = el('article');
    card.append(el('p', m.severities[fix.severity] + ' · ' + m.roi + ' ' + fix.roi_score, 'tag'),
      el('h3', m.checks[fix.check_id]?.[0] ?? fix.check_id), el('p', fix['summary_' + lang]),
      el('p', m.layer + ' · ' + (m.layers[spec.layer] ?? spec.layer) + ' / ' + m.affected + ' · ' + fix.affected_urls.length +
        ' / ' + m.confidence + ' · ' + (m.confidences[spec.confidence] ?? m.unknown), 'muted'));
    if (spec.candidate_files.length) {
      const list = el('ul');
      for (const file of spec.candidate_files) {
        list.append(el('li', file.path + ':' + file.line + ' · ' + (m.confidences[file.confidence] ?? m.unknown)));
      }
      card.append(el('h4', m.candidates), list);
    }
    card.append(el('p', m.verify + ' · ' + spec.verify_cmd, 'muted'));
    const prompt = promptFor(fix);
    if (prompt) {
      const status = el('span');
      status.setAttribute('role', 'status');
      card.append(button(m.copy, () => copyPrompt(prompt, card, status)), status);
    }
    return card;
  }
  function fixBoard(panel) {
    const input = el('input');
    input.type = 'search';
    input.value = query;
    input.placeholder = m.search;
    input.setAttribute('aria-label', m.search);
    const list = el('div', null, 'board');
    function filter() {
      const needle = query.trim().toLowerCase();
      const matching = fixes.filter(fix => (!severity || fix.severity === severity) &&
        [fix.id, fix.check_id, m.checks[fix.check_id]?.[0], fix['summary_' + lang],
          ...fix.fix_spec.candidate_files.map(file => file.path)].join(' ').toLowerCase().includes(needle));
      list.replaceChildren(...(matching.length ? matching.map(fixCard) : [el('p', m.noFindings)]));
    }
    input.addEventListener('input', () => { query = input.value; filter(); });
    panel.append(input, select(m.severity, [['', m.all], ...['P0', 'P1', 'P2'].map(key => [key, m.severities[key]])],
      severity, value => { severity = value; filter(); }), list);
    filter();
  }
  function inspector(panel) {
    if (!report.pages.length) { panel.append(el('p', m.noPages)); return; }
    const content = el('div');
    function redraw() {
      const audited = report.pages[page];
      const entry = audited.previews[previewTab];
      const card = el('article', null, 'preview ' + previewTab);
      if (previewTab === 'ai_markdown') {
        let body = entry;
        for (const [suffix, label] of [['[Raw and rendered content differ substantially]', m.loss],
          ['[Truncated at 4000 characters]', m.truncated]]) {
          if (body.endsWith(suffix)) {
            body = body.slice(0, -suffix.length).trimEnd();
            card.append(el('p', label, 'tag'));
          }
        }
        card.append(el('pre', body));
      } else {
        card.append(el('h3', entry.title));
        if (entry.display_url || entry.url) card.append(link(entry.display_url || entry.url));
        card.append(el('p', entry.description));
        const image = entry.image || entry.og_image;
        if (image && /^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/]+={0,2}$/i.test(image)) {
          const picture = el('img');
          picture.src = image;
          picture.alt = m.image;
          card.append(picture);
        } else if (image) card.append(link(image, m.image));
      }
      content.replaceChildren(tabBar(previewTabs, previewTab, key => { previewTab = key; redraw(); }), card);
    }
    panel.append(select(m.page, report.pages.map((item, i) => [String(i), item.url]), String(page),
      value => { page = Number(value); redraw(); }), content);
    redraw();
  }
  function table(headers, rows) {
    const table = el('table');
    const head = el('thead');
    const headings = el('tr');
    headings.append(...headers.map(text => el('th', text)));
    head.append(headings);
    const body = el('tbody');
    for (const values of rows) {
      const row = el('tr');
      row.append(...values.map(value => el('td', value)));
      body.append(row);
    }
    table.append(head, body);
    return table;
  }
  function benchmark(panel) {
    const other = report.competitor;
    panel.append(link(other.url), el('p', m[other.status] ?? m.unknown, 'tag'));
    if (other.status !== 'ok') {
      panel.append(el('p', m.reason + ' · ' + (m.reasons[other.reason] ?? other.reason ?? m.unknown)));
      return;
    }
    panel.append(el('p', m.page_count + ' · ' + other.page_count), table(['', m.primary, m.competitor], [
      [m.plane1_technical, report.planes.plane1_technical.score ?? m.unknown, other.planes?.plane1_technical?.score ?? m.unknown],
      ...(other.gaps?.checks ?? []).map(row => [m.checks[row.check_id]?.[0] ?? row.check_id, row.primary_affected, row.competitor_affected]),
    ]), el('p', m.competitorDelta + ' · ' + (other.gaps?.plane1_delta ?? m.unknown)));
  }
  function delta(panel) {
    const diff = report.diff;
    panel.append(el('p', m.regression + ' · ' + (diff.regression ? m.yes : m.no), 'tag'));
    for (const key of ['plane1_delta', 'new_p0_count', 'new_p1_count']) {
      panel.append(el('p', m[key] + ' · ' + (diff[key] ?? m.unknown)));
    }
    for (const key of ['common_urls', 'resolved_clusters', 'new_clusters', 'persisting_clusters']) {
      const values = diff[key] ?? [];
      const group = el('details');
      group.append(el('summary', m[key] + ' (' + values.length + ')'));
      const list = el('ul');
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
    document.documentElement.lang = lang;
    document.title = m.report;
    const header = el('header');
    const toggle = button(lang === 'ko' ? 'KO / EN →' : '← KO / EN', () => {
      lang = lang === 'ko' ? 'en' : 'ko';
      render().focus();
    });
    toggle.setAttribute('aria-label', m.language + ' · KO / EN');
    const panel = el('section', null, 'panel');
    function showTab() {
      panel.replaceChildren(tabBar(tabs, tab, key => { tab = key; showTab(); }), el('h2', m[tab]));
      ({ clusters: fixBoard, preview: inspector, competitor: benchmark, compare: delta })[tab](panel);
    }
    header.append(toggle, el('h1', m.report), link(report.target.url),
      el('p', m.readiness + ' · ' + m[report.ship_readiness], 'tag readiness'));
    showTab();
    root.replaceChildren(header, scoreboard(), panel);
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
  return '<noscript><div class="fallback"><header><h1>' + esc(m.report) + '</h1><p>' + esc(report.target.url) +
    '</p><p>' + esc(m.readiness) + ' · ' + esc(m[report.ship_readiness]) +
    '</p></header><h2>' + esc(m.planes) + '</h2><table>' + planes +
    '</table><h2>' + esc(m.clusters) + '</h2>' + (clusters ? '<table>' + clusters + '</table>' :
      '<p>' + esc(m.noFindings) + '</p>') + '</div></noscript>';
}

const css = `
*{box-sizing:border-box}
body{margin:0;background:#f7f5ef;color:#202820;font:16px/1.55 system-ui,sans-serif}
main,.fallback{max-width:72rem;margin:auto;padding:0 clamp(1rem,4vw,3rem) 3rem}
header{padding:2.5rem 0 1.5rem;border-bottom:2px solid #263f2d;overflow-wrap:anywhere}
h1,h2{font-family:Georgia,serif;margin:0 0 .6em;line-height:1.12}
h1{font-size:clamp(2rem,6vw,4rem)} h2{font-size:1.75rem} h3,h4,p{margin:.45em 0}
section,noscript h2{margin-top:1.5rem}
article{min-width:0;background:#fffdf7;border:1px solid #c7ccbd;padding:1rem;overflow-wrap:anywhere}
.scores{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,13rem),1fr));gap:.8rem}
.score{font:700 1.9rem Georgia,serif;color:#284b32}
.tag{font-weight:650;color:#36573d}.muted{color:#4e5b4e}.readiness{font-size:1.15rem}
.tabs{display:flex;gap:.45rem;flex-wrap:wrap;margin-bottom:1rem}
button,input,select,textarea{font:inherit;color:inherit;border:1px solid #71826f;background:#fffdf7;padding:.4rem .65rem;max-width:100%}
button{cursor:pointer} button[aria-pressed=true]{background:#26442e;color:white} header button{float:right}
a{color:#245136;overflow-wrap:anywhere} label{display:inline-block;margin:.5rem}
select{margin-inline-start:.4rem} .board{display:grid;gap:.65rem;margin-top:.8rem}
.preview{max-width:44rem}.preview h3{color:#192b7e}.naver_serp h3{color:#17623a}
.og_card h3{color:#563517}.preview img{display:block;max-width:100%}
pre{white-space:pre-wrap;overflow-wrap:anywhere} textarea{display:block;width:100%}
table{border-collapse:collapse;width:100%;margin:.75rem 0;font-size:.93rem}
th,td{padding:.45rem;text-align:left;border-bottom:1px solid #c7ccbd;overflow-wrap:anywhere}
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
