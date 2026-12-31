import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { aiFailureAdvice, plainReason } from '../src/ai-failure.mjs';
import { crawlIndexChecks } from '../src/checks/crawl-index.mjs';
import { endProfileProcesses } from '../src/chrome-cleanup.mjs';
import { renderCiteMarkdown } from '../src/cite.mjs';
import { loadConfig } from '../src/config.mjs';
import { messages as en } from '../src/i18n/en.mjs';
import { messages as ko } from '../src/i18n/ko.mjs';
import { runAuditPipeline } from '../src/pipeline.mjs';
import { fixExample } from '../src/report/fix-examples.mjs';
import { partialRunNote } from '../src/report/gate-note.mjs';
import { VIEWER_SCRIPT, cspHeaderForScript, renderReportHtml } from '../src/report/html.mjs';
import { buildReportJson } from '../src/report/json.mjs';
import { redact, redactSecrets } from '../src/secrets.mjs';
import { scoreAudit } from '../src/score.mjs';

function interactiveViewerHarness(data) {
  const docListeners = new Map();
  let activeElement = null;
  class Element {
    constructor(tag) { this.tag = tag; this.children = []; this.events = {}; this.attributes = {}; this.className = ''; }
    append(...nodes) { this.children.push(...nodes); }
    replaceChildren(...nodes) { this.children = nodes; }
    setAttribute(name, value) { this.attributes[name] = value; }
    removeAttribute(name) { delete this.attributes[name]; }
    hasAttribute(name) { return Object.hasOwn(this.attributes, name); }
    addEventListener(name, action) { this.events[name] = action; }
    contains(target) {
      if (!target) return false;
      if (target === this) return true;
      return this.children.some(child => typeof child === 'object' && child?.contains?.(target));
    }
    focus() { activeElement = this; }
    select() {}
  }
  const root = new Element('div');
  const copied = [];
  const document = {
    documentElement: new Element('html'),
    get activeElement() { return activeElement; },
    createElement: name => new Element(name),
    getElementById: name => name === 'optbrew-data' ? { textContent: data } : root,
    addEventListener: (name, fn) => {
      if (!docListeners.has(name)) docListeners.set(name, []);
      docListeners.get(name).push(fn);
    },
    dispatch: (name, event) => {
      for (const fn of docListeners.get(name) ?? []) fn(event);
    },
  };
  runInNewContext(VIEWER_SCRIPT, { document, URL, navigator: { clipboard: { writeText: async text => copied.push(text) } } });
  const descendants = node => [node, ...node.children.flatMap(child => typeof child === 'object' && child ? descendants(child) : [])];
  return { root, copied, document, nodes: () => descendants(root) };
}

test('ko and en i18n dictionaries maintain 1:1 recursive key parity and localized English examples/lenses', () => {
  const diffs = [];
  function walk(a, b, path = '') {
    if (a && typeof a === 'object' && !Array.isArray(a) && b && typeof b === 'object' && !Array.isArray(b)) {
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (!Object.hasOwn(b, key)) diffs.push('missing in en: ' + path + key);
        else if (!Object.hasOwn(a, key)) diffs.push('extra in en: ' + path + key);
        else walk(a[key], b[key], path + key + '.');
      }
      return;
    }
    if (Array.isArray(a) !== Array.isArray(b) || (Array.isArray(a) && a.length !== b.length)) {
      diffs.push('shape mismatch at ' + path);
    }
  }
  walk(ko, en);
  assert.deepEqual(diffs, []);
  const enChannelExample = fixExample('naver-channels-marked', 'en', { page: 'https://example.com/' });
  assert.doesNotMatch(enChannelExample, /[\uAC00-\uD7A3]/);
  assert.match(enChannelExample, /Business name/);
  assert.ok(fixExample('mobile-viewport', 'en'));
  const note = partialRunNote({ comparison_profile: { lens: 'naver,ai' } }, 'en');
  assert.match(note, /Naver/);
  assert.match(note, /AI search readiness/);
});

test('verifyPattern accepts npx optbrew and --static-preview while still rejecting shell injection, and landmarks/termPop focus work', async () => {
  const targetUrl = 'https://audit.example/';
  const pages = [{ url: targetUrl, status: 200, html: '<html lang="en"><head><title>Title</title></head><body><h1>Hi</h1></body></html>' }];
  const checks = [
    { check_id: 'index-meta-noindex', status: 'fail', url: targetUrl, severity: 'P0', applicable: true },
    { check_id: 'title-present-unique', status: 'fail', url: targetUrl, severity: 'P1', applicable: true },
    { check_id: 'meta-description-valid', status: 'fail', url: targetUrl, severity: 'P1', applicable: true },
    { check_id: 'mobile-viewport', status: 'fail', url: targetUrl, severity: 'P1', applicable: true },
  ];
  const report = buildReportJson({
    target: { url: targetUrl, class: 'preview', lang: 'en', engines: ['google'] },
    scores: scoreAudit({ pages, checks }),
    pages,
    checks,
    sieve_anomalies: [],
  });
  report.clusters[0].fix_spec.verify_cmd = 'npx optbrew preview --dir .sitebrew/static-preview --static-preview --only technical';
  report.clusters[1].fix_spec.verify_cmd = 'optbrew preview --dir . --static-preview --only naver';
  report.clusters[2].fix_spec.verify_cmd = 'npx optbrew audit https://audit.example/ --only technical';
  report.clusters[3].fix_spec.verify_cmd = 'npx optbrew preview --dir ../escape --static-preview --only technical; rm -rf /';

  const html = renderReportHtml(report, { lang: 'en' });
  assert.match(html, /<div id="optbrew-viewer"><\/div>/);
  const scripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts[1][2], VIEWER_SCRIPT);
  assert.ok(html.includes('content="' + cspHeaderForScript() + '"'));

  const view = interactiveViewerHarness(scripts[0][2]);
  // Verify landmark hierarchy under #optbrew-viewer: header, main, aside#term-pop, aside.tour-nudge, div.tour-layer as siblings.
  assert.deepEqual(view.root.children.map(node => [node.tag, node.id || node.className]), [
    ['header', 'utility'],
    ['main', 'frame workspace'],
    ['aside', 'term-pop'],
    ['aside', 'tour-nudge'],
    ['div', 'tour-layer'],
  ]);
  assert.equal(view.root.children[2].attributes.role, 'dialog');
  assert.equal(view.root.children[3].attributes.role, 'region');
  assert.equal(view.document.documentElement.attributes['data-theme'], 'light');
  assert.equal(view.root.children[1].attributes['data-theme'], 'light');

  // Verify copy buttons: 3 valid commands + 1 rejected command.
  const copyButtons = view.nodes().filter(node => node.tag === 'button' && node.textContent === en.copy);
  assert.equal(copyButtons.length, 3);
  await copyButtons[0].events.click();
  assert.match(view.copied[0], /Verify with: npx optbrew preview --dir \.sitebrew\/static-preview --static-preview --only technical$/);

  // Verify termPop opens, moves focus to close button, and Escape restores focus to invoking trigger.
  const trigger = view.nodes().find(node => node.className === 'help-dot');
  assert.ok(trigger);
  trigger.focus();
  trigger.events.click({ stopPropagation() {} });
  const termPop = view.root.children[2];
  assert.equal(termPop.hasAttribute('hidden'), false);
  const closeBtn = view.nodes().find(node => node.className === 'popover-close');
  assert.equal(view.document.activeElement, closeBtn);
  view.document.dispatch('keydown', { key: 'Escape' });
  assert.equal(termPop.hasAttribute('hidden'), true);
  assert.equal(view.document.activeElement, trigger);

  // Verify guided tour opens, applies inert to siblings, traps/closes on Escape, and restores focus.
  const tourBtn = view.nodes().find(node => node.tag === 'button' && node.textContent === en.startTour);
  assert.ok(tourBtn);
  tourBtn.focus();
  tourBtn.events.click();
  const tourLayer = view.root.children[4];
  assert.equal(tourLayer.hasAttribute('hidden'), false);
  assert.equal(view.root.children[0].hasAttribute('inert'), true);
  assert.equal(view.root.children[1].hasAttribute('inert'), true);
  view.document.dispatch('keydown', { key: 'Escape' });
  assert.equal(tourLayer.hasAttribute('hidden'), true);
  assert.equal(view.root.children[0].hasAttribute('inert'), false);
  assert.equal(view.root.children[1].hasAttribute('inert'), false);
  assert.equal(view.document.activeElement, tourBtn);
});

test('preview --dir synergy handles siteUrl set, siteUrl omitted, hreflang multilingual, and server-mode hint', async t => {
  const root = await mkdtemp(join(tmpdir(), 'optbrew-synergy-reg-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  const makeMultilingualStatic = async (dir, siteUrl) => {
    const info = join(dir, '.sitebrew');
    const previewDir = join(info, 'static-preview');
    await mkdir(previewDir, { recursive: true });
    const origin = siteUrl ? siteUrl.replace(/\/+$/, '') : '';
    const href = path => origin + path;
    const altTags = `<link rel="alternate" hreflang="ko" href="${href('/')}"><link rel="alternate" hreflang="en" href="${href('/en')}">`;
    const ogTags = (title, desc, path) => `<meta property="og:title" content="${title}"><meta property="og:description" content="${desc}"><meta property="og:type" content="website"><meta property="og:url" content="${href(path)}"><meta property="og:image" content="${href('/og-card.svg')}">`;
    const koHtml = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>솔빛 로스터리</title><meta name="description" content="서울 마포구 스페셜티 커피 로스터리입니다."><link rel="canonical" href="${href('/')}">${ogTags('솔빛 로스터리', '서울 마포구 스페셜티 커피 로스터리입니다.', '/')}${altTags}</head><body><h1>솔빛 로스터리</h1><p>서울 마포구 양화로 120 스페셜티 커피 안내입니다.</p><a href="/en">English</a></body></html>`;
    const enHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Solbit Roastery</title><meta name="description" content="Specialty coffee roastery in Seoul Mapo."><link rel="canonical" href="${href('/en')}">${ogTags('Solbit Roastery', 'Specialty coffee roastery in Seoul Mapo.', '/en')}${altTags}</head><body><h1>Solbit Roastery</h1><p>Specialty coffee roastery located at 120 Yanghwa-ro, Mapo-gu, Seoul.</p><a href="/">한국어</a></body></html>`;
    await writeFile(join(previewDir, 'index.html'), koHtml);
    await writeFile(join(previewDir, 'en.html'), enHtml);
    await writeFile(join(previewDir, 'og-card.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"/>');
    await writeFile(join(previewDir, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${href('/sitemap.xml')}\n`);
    await writeFile(join(previewDir, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${href('/')}</loc></url><url><loc>${href('/en')}</loc></url></urlset>`);
    await writeFile(join(info, 'project.json'), JSON.stringify({
      schemaVersion: '2.0.0',
      outputMode: 'static',
      handoff: {
        optbrew: {
          siteDir: '.',
          ...(siteUrl ? { siteUrl } : {}),
          locale: 'ko',
          locales: ['ko', 'en'],
          routes: ['/', '/en'],
          brandEntity: { name: '솔빛 로스터리', archetypePreset: 'local' },
          verifiedFacts: { address: '서울 마포구 양화로 120' },
          readyForAudit: true,
          truthGatePassed: true,
        },
      },
    }));
  };

  // Case A: siteUrl is set -> canonical-consistent, robots-has-sitemap, hreflang-valid all pass.
  const dirSet = join(root, 'site-with-url');
  await makeMultilingualStatic(dirSet, 'https://solbit.invalid');
  const cfgSet = await loadConfig({ cwd: root, preset: 'preview', cliOverrides: { dir: dirSet } });
  assert.equal(cfgSet.sitebrewHandoff.siteUrl, 'https://solbit.invalid/');
  const resSet = await runAuditPipeline({ mode: 'preview', dir: dirSet, cwd: root, noRender: true, out: join(root, 'out-set') });
  const repSet = JSON.parse(await readFile(resSet.reports.json, 'utf8'));
  assert.equal(repSet.p0_fail_count, 0, JSON.stringify(repSet.clusters));
  assert.equal(repSet.p1_fail_count, 0, JSON.stringify(repSet.clusters));
  assert.equal(repSet.clusters.length, 0, JSON.stringify(repSet.clusters));
  for (const id of ['canonical-consistent', 'robots-has-sitemap', 'hreflang-valid']) {
    const rows = repSet.comparison_observations.filter(row => row.check_id === id);
    assert.ok(rows.length > 0 && rows.every(row => row.status === 'pass'), id + ': ' + JSON.stringify(rows));
  }

  // Case A-2: Wrong canonical on /en (pointing to /) still fails canonical-consistent even when siteUrl is set.
  const badCanonicalChecks = crawlIndexChecks({
    pages: [
      { url: 'http://127.0.0.1:4123/', status: 200, html: '<html><head><link rel="canonical" href="https://solbit.invalid/"></head><body>Home</body></html>' },
      { url: 'http://127.0.0.1:4123/en', status: 200, html: '<html><head><link rel="canonical" href="https://solbit.invalid/"></head><body>English</body></html>' },
    ],
    engines: ['google'],
    startUrl: 'http://127.0.0.1:4123/',
    enabled: id => id === 'canonical-consistent',
    targetClass: 'preview',
    intendedSiteUrl: 'https://solbit.invalid/',
  });
  assert.equal(badCanonicalChecks.find(row => row.url.endsWith('/en'))?.status, 'fail');
  assert.equal(badCanonicalChecks.find(row => row.url.endsWith('/en'))?.reason, 'canonical_cross_origin');

  // Case B: siteUrl omitted -> canonical-consistent & robots-has-sitemap yield unknown/preview_site_url_unset (not_applicable), 0 fails.
  const dirUnset = join(root, 'site-without-url');
  await makeMultilingualStatic(dirUnset, null);
  const resUnset = await runAuditPipeline({ mode: 'preview', dir: dirUnset, cwd: root, noRender: true, out: join(root, 'out-unset') });
  const repUnset = JSON.parse(await readFile(resUnset.reports.json, 'utf8'));
  assert.equal(repUnset.p0_fail_count, 0, JSON.stringify(repUnset.clusters));
  assert.equal(repUnset.p1_fail_count, 0, JSON.stringify(repUnset.clusters));
  assert.equal(repUnset.clusters.length, 0, JSON.stringify(repUnset.clusters));
  for (const id of ['canonical-consistent', 'robots-has-sitemap']) {
    const rows = repUnset.comparison_observations.filter(row => row.check_id === id);
    assert.ok(rows.length > 0 && rows.every(row => row.status === 'not_applicable'), id + ': ' + JSON.stringify(rows));
  }
  assert.ok(repUnset.comparison_observations.filter(row => row.check_id === 'hreflang-valid').every(row => row.status === 'pass'));

  // Live audit MUST still reject relative canonicals (not loosened by preview synergy).
  const liveChecks = crawlIndexChecks({
    pages: [{ url: 'https://example.test/', status: 200, html: '<html><head><link rel="canonical" href="/"></head><body>Hi</body></html>' }],
    robots: { url: 'https://example.test/robots.txt', status: 200, text: 'User-agent: *\nSitemap: /sitemap.xml' },
    sitemaps: [{ url: 'https://example.test/sitemap.xml', kind: 'fallback', status: 200, valid: true }],
    engines: ['google'],
    startUrl: 'https://example.test/',
    enabled: id => id === 'canonical-consistent' || id === 'robots-has-sitemap',
    targetClass: 'production',
  });
  assert.equal(liveChecks.find(row => row.check_id === 'canonical-consistent')?.reason, 'canonical_relative');
  assert.equal(liveChecks.find(row => row.check_id === 'robots-has-sitemap')?.reason, 'sitemap_directive_missing');

  // Case C: outputMode: 'server' without static export emits actionable Next.js server hint.
  const dirServer = join(root, 'site-server');
  await mkdir(join(dirServer, '.sitebrew'), { recursive: true });
  await writeFile(join(dirServer, 'package.json'), JSON.stringify({ name: 'demo', dependencies: { next: '15.0.0' } }));
  await writeFile(join(dirServer, '.sitebrew', 'project.json'), JSON.stringify({
    schemaVersion: '2.0.0', outputMode: 'server',
    handoff: { optbrew: { siteDir: '.', locale: 'en', locales: ['en'], routes: ['/'] } },
  }));
  await assert.rejects(
    runAuditPipeline({ mode: 'preview', dir: dirServer, cwd: root, noRender: true, lang: 'en' }),
    error => /http:\/\/127\.0\.0\.1:3000/.test(error.message) && /server-mode/i.test(error.message),
  );
});

test('Windows Chrome cleanup sweeps orphaned profile child processes even after parent PID exits', async () => {
  const profileDir = 'C:\\Users\\demo\\AppData\\Local\\Temp\\optbrew-chrome-abc\\profile';
  const killed = [];
  const spawnImpl = (cmd, args) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.kill = () => {};
    queueMicrotask(() => {
      if (cmd === 'powershell.exe') {
        child.stdout.emit('data', [
          `41002\t"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" --type=renderer --user-data-dir="${profileDir}"`,
          '41003\t"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" --type=renderer --user-data-dir="C:\\other\\profile"',
        ].join('\r\n'));
        child.emit('close', 0);
      } else if (cmd === 'taskkill.exe') {
        const pid = Number(args[args.indexOf('/PID') + 1]);
        killed.push(pid);
        child.emit('close', 0);
      }
    });
    return child;
  };
  // Parent PID 41001 is already dead (!isAlive(41001)), but orphan helper 41002 is alive.
  const ended = await endProfileProcesses(profileDir, {
    platform: 'win32',
    pid: 41001,
    spawnImpl,
    isAlive: pid => pid === 41002,
  });
  assert.deepEqual(killed, [41002]);
  assert.deepEqual(ended, [41002]);
});

test('redact/redactSecrets preserve tokens and agy remnants are removed from ai-failure and cite', () => {
  assert.equal(redact('token=secret123456 email=a@b.co'), 'token=[가림] email=[가림]');
  assert.equal(redactSecrets('key sk-proj-' + 'a'.repeat(30)), 'key [REDACTED]');
  assert.equal(plainReason('agy: error'), 'agy: error');
  assert.equal(plainReason('claude: exited with 1: bad'), 'exited with 1: bad');
  assert.doesNotMatch(aiFailureAdvice('auth', 'claude', 'en'), /\bagy\b/);
  const md = renderCiteMarkdown({
    site: 'https://example.com', checked_at: '2026-12-31T00:00:00Z',
    summary: { asked: 1, cited: 0, unsure: 0, address_only: 0, mentioned_only: 0, failed: 0 },
    rows: [{ engine: 'agy', question: 'q', error: 'unknown' }],
  }, { lang: 'en' });
  assert.doesNotMatch(md, /Antigravity/);
});
