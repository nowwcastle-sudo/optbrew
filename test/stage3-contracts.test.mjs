import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { link, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { main } from '../lib/cli.mjs';
import { sha256 } from '../src/cas.mjs';
import { agenticChecks, probeAgenticResources } from '../src/checks/agentic.mjs';
import { runAllChecks } from '../src/checks/index.mjs';
import { endProfileProcesses } from '../src/chrome-cleanup.mjs';
import { buildRecheckQueue } from '../src/recheck-queue.mjs';
import { createAssetCache, fetchPassiveAsset, RENDER_CACHE_VERSION } from '../src/render.mjs';
import { cspHeaderForScript } from '../src/report/html.mjs';
import { createScope } from '../src/scope.mjs';
import { scoreAudit } from '../src/score.mjs';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));

async function runCli(argv, options = {}) {
  let stdout = '';
  let stderr = '';
  const code = await main(argv, {
    ...options,
    stdout: { write: chunk => { stdout += chunk; } },
    stderr: { write: chunk => { stderr += chunk; } },
  });
  return { code, stdout, stderr };
}

function walkJs(dir) {
  const out = [];
  for (const entry of readdirSync(path.join(projectRoot, dir), { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'dist') continue;
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) out.push(...walkJs(rel));
    else if (entry.name.endsWith('.mjs') || entry.name.endsWith('.js')) out.push(rel);
  }
  return out;
}

function scanComments(src) {
  const comments = [];
  const regexAfter = new Set(['(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '<', '>', '^', '~']);
  const regexWords = new Set(['return', 'throw', 'case', 'typeof', 'void', 'delete', 'in', 'instanceof', 'new', 'yield', 'await', 'else', 'of']);
  const controlWords = new Set(['if', 'while', 'for', 'with', 'catch']);
  let i = 0;
  let line = 1;
  let lastNonWs = '';
  let lastWord = '';
  let closesControl = false;
  const parenStack = [];

  if (src.startsWith('#!')) {
    const nl = src.indexOf('\n');
    const end = nl < 0 ? src.length : nl;
    comments.push({ type: 'shebang', line: 1, endLine: 1, text: src.slice(0, end) });
    i = end;
  }

  function scanCode(stopDepth = null) {
    let depth = stopDepth ?? 0;
    while (i < src.length) {
      const c = src[i];
      const n = src[i + 1];
      if (c === '\n') { line++; i++; continue; }
      if (/\s/.test(c)) { i++; continue; }
      if (c === '/' && n === '/') {
        const start = i;
        const startLine = line;
        i += 2;
        while (i < src.length && src[i] !== '\n' && src[i] !== '\r') i++;
        comments.push({ type: 'line', line: startLine, endLine: line, text: src.slice(start, i) });
        continue;
      }
      if (c === '/' && n === '*') {
        const start = i;
        const startLine = line;
        i += 2;
        while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) {
          if (src[i] === '\n') line++;
          i++;
        }
        i = Math.min(src.length, i + 2);
        comments.push({ type: 'block', line: startLine, endLine: line, text: src.slice(start, i) });
        continue;
      }
      if (c === "'" || c === '"') {
        const q = c;
        i++;
        while (i < src.length && src[i] !== q) {
          if (src[i] === '\\') {
            if (src[i + 1] === '\r' && src[i + 2] === '\n') { line++; i += 3; continue; }
            if (src[i + 1] === '\n') line++;
            i += 2;
            continue;
          }
          if (src[i] === '\n') line++;
          i++;
        }
        i++;
        lastNonWs = q; lastWord = ''; closesControl = false;
        continue;
      }
      if (c === '`') {
        i++;
        while (i < src.length) {
          if (src[i] === '\\') {
            if (src[i + 1] === '\r' && src[i + 2] === '\n') { line++; i += 3; continue; }
            if (src[i + 1] === '\n') line++;
            i += 2;
            continue;
          }
          if (src[i] === '\n') { line++; i++; continue; }
          if (src[i] === '$' && src[i + 1] === '{') {
            i += 2;
            lastNonWs = '{'; lastWord = ''; closesControl = false;
            scanCode(1);
            continue;
          }
          if (src[i] === '`') { i++; break; }
          i++;
        }
        lastNonWs = '`'; lastWord = ''; closesControl = false;
        continue;
      }
      if (c === '/' && n !== '/' && n !== '*' &&
          (!lastNonWs || regexAfter.has(lastNonWs) || regexWords.has(lastWord) || (lastNonWs === ')' && closesControl))) {
        i++;
        let inClass = false;
        while (i < src.length) {
          if (src[i] === '\\') { i += 2; continue; }
          if (src[i] === '[') inClass = true;
          else if (src[i] === ']') inClass = false;
          else if (src[i] === '/' && !inClass) { i++; break; }
          else if (src[i] === '\n') break;
          i++;
        }
        while (i < src.length && /[a-z]/i.test(src[i])) i++;
        lastNonWs = '/'; lastWord = ''; closesControl = false;
        continue;
      }
      if (c === '(') { parenStack.push(controlWords.has(lastWord)); lastNonWs = '('; lastWord = ''; closesControl = false; i++; continue; }
      if (c === ')') { closesControl = parenStack.pop() ?? false; lastNonWs = ')'; lastWord = ''; i++; continue; }
      if (c === '{') { if (stopDepth !== null) depth++; lastNonWs = '{'; lastWord = ''; closesControl = false; i++; continue; }
      if (c === '}') {
        if (stopDepth !== null && --depth === 0) { i++; return; }
        lastNonWs = '}'; lastWord = ''; closesControl = false; i++; continue;
      }
      if (/[\p{ID_Start}$_]/u.test(c)) {
        const s = i++;
        while (i < src.length && /[\p{ID_Continue}$_]/u.test(src[i])) i++;
        lastWord = src.slice(s, i); lastNonWs = lastWord.at(-1); closesControl = false;
        continue;
      }
      lastNonWs = c; lastWord = ''; closesControl = false; i++;
    }
  }
  scanCode(null);
  return comments;
}

test('OB-01: createAssetCache enforces 64 MB LRU eviction and fetchPassiveAsset enforces DNS-pinned SSRF, redirect, MIME, and byte caps', async () => {
  assert.ok(RENDER_CACHE_VERSION >= 3);
  const cache = createAssetCache(100);
  cache.set('https://cdn.example/a.css|Stylesheet', { status: 200, responseHeaders: [], bodyBase64: 'YQ==', bytes: 60 });
  cache.set('https://cdn.example/b.css|Stylesheet', { status: 200, responseHeaders: [], bodyBase64: 'Yg==', bytes: 30 });
  assert.equal(cache.bytes, 90);
  const t0 = performance.now();
  assert.ok(cache.get('https://cdn.example/a.css|Stylesheet'));
  assert.ok(performance.now() - t0 < 5);
  cache.set('https://cdn.example/c.css|Stylesheet', { status: 200, responseHeaders: [], bodyBase64: 'Yw==', bytes: 35 });
  assert.equal(cache.get('https://cdn.example/b.css|Stylesheet'), null);
  assert.ok(cache.get('https://cdn.example/a.css|Stylesheet'));
  assert.equal(cache.bytes, 95);

  const prodScope = createScope('production', { targetUrl: 'https://target.example/' });
  const prevScope = createScope('preview', { targetUrl: 'http://127.0.0.1:3000/' });
  const publicResolve = async host => [{ address: host === 'evil.example' ? '10.0.0.8' : '93.184.216.34', family: 4 }];
  const mockTransport = responder => ({
    kind: 'direct',
    async request(url, pinned) {
      return responder(url, pinned);
    },
  });

  // Reject non-passive resourceType and preview scope
  await assert.rejects(fetchPassiveAsset({ url: 'https://cdn.example/app.js', resourceType: 'Script', scope: prodScope, resolve: publicResolve }));
  await assert.rejects(fetchPassiveAsset({ url: 'https://cdn.example/a.css', resourceType: 'Stylesheet', scope: prevScope, resolve: publicResolve }));

  // Reject private/internal hosts and IPv4/IPv6/NAT64/mapped SSRF IPs
  for (const blockedUrl of [
    'https://localhost/a.css',
    'https://metadata.internal/a.css',
    'https://printer.local/a.css',
    'https://intranet/a.css',
    'https://user:pass@cdn.example/a.css',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/a.css',
    'http://[::ffff:127.0.0.1]/a.css',
    'http://[64:ff9b::169.254.169.254]/a.css',
    'http://[fd00::1]/a.css',
    'http://[fe80::1]/a.css',
  ]) {
    await assert.rejects(fetchPassiveAsset({ url: blockedUrl, resourceType: 'Stylesheet', scope: prodScope, resolve: publicResolve }), blockedUrl);
  }

  // Reject redirect hop resolving to private IP and https -> http downgrade
  await assert.rejects(fetchPassiveAsset({
    url: 'https://cdn.example/font.woff2',
    resourceType: 'Font',
    scope: prodScope,
    resolve: publicResolve,
    transport: mockTransport(url => url.hostname === 'cdn.example'
      ? { status: 302, headers: { location: 'https://evil.example/font.woff2' }, body: Buffer.alloc(0), decoded_encoding: true }
      : { status: 200, headers: { 'content-type': 'font/woff2' }, body: Buffer.from('wOF2xxxx'), decoded_encoding: true }),
  }), /blocked/);

  await assert.rejects(fetchPassiveAsset({
    url: 'https://cdn.example/a.css',
    resourceType: 'Stylesheet',
    scope: prodScope,
    resolve: publicResolve,
    transport: mockTransport(() => ({ status: 302, headers: { location: 'http://cdn.example/a.css' }, body: Buffer.alloc(0), decoded_encoding: true })),
  }), /downgrade/);

  // Reject HTML/JSON metadata disguised under passive request
  for (const badMime of ['text/html; charset=utf-8', 'application/json', 'text/plain']) {
    await assert.rejects(fetchPassiveAsset({
      url: 'https://cdn.example/meta.css',
      resourceType: 'Stylesheet',
      scope: prodScope,
      resolve: publicResolve,
      transport: mockTransport(() => ({ status: 200, headers: { 'content-type': badMime }, body: Buffer.from('{"secret":1}'), decoded_encoding: true })),
    }), /Content-Type/);
  }

  // Valid Pretendard woff2 caches across tabs and strips Set-Cookie while injecting X-Content-Type-Options: nosniff
  let networkCalls = 0;
  const sharedCache = createAssetCache();
  const pageState = { count: 0, bytes: 0 };
  const fontTransport = mockTransport(() => {
    networkCalls++;
    return {
      status: 200,
      headers: { 'content-type': 'font/woff2', 'set-cookie': 'track=1', 'cache-control': 'public, max-age=3600' },
      body: Buffer.from('wOF2pretendard-bytes'),
      decoded_encoding: true,
    };
  });
  const firstHit = await fetchPassiveAsset({
    url: 'https://cdn.jsdelivr.net/Pretendard.woff2', resourceType: 'Font', scope: prodScope,
    resolve: publicResolve, cache: sharedCache, pageState, transport: fontTransport,
  });
  assert.equal(networkCalls, 1);
  assert.equal(firstHit.responseHeaders.some(h => h.name === 'set-cookie'), false);
  assert.ok(firstHit.responseHeaders.some(h => h.name === 'x-content-type-options' && h.value === 'nosniff'));
  const secondHit = await fetchPassiveAsset({
    url: 'https://cdn.jsdelivr.net/Pretendard.woff2', resourceType: 'Font', scope: prodScope,
    resolve: publicResolve, cache: sharedCache, pageState, transport: fontTransport,
  });
  assert.equal(networkCalls, 1);
  assert.equal(secondHit.bodyBase64, firstHit.bodyBase64);
  assert.equal(sharedCache.hits, 1);

  // Fast chrome-cleanup skips powershell.exe when tracked PID was terminated and confirmed dead
  let psCalls = 0;
  let alivePid = true;
  const ended = await endProfileProcesses('C:\\Temp\\optbrew-chrome-fast\\profile', {
    platform: 'win32',
    pid: 55001,
    isAlive: pid => pid === 55001 && alivePid,
    spawnImpl: cmd => {
      if (cmd === 'powershell.exe') psCalls++;
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.kill = () => {};
      queueMicrotask(() => { alivePid = false; child.emit('close', 0); });
      return child;
    },
  });
  assert.deepEqual(ended, [55001]);
  assert.equal(psCalls, 0);
});

test('OB-02: agentic.mjs <= 120 LOC keeps clean sites at plane1=100 (not_applicable on 404) and catches malformed llms.txt / ARD / RSS', async () => {
  const agenticSrc = await readFile(path.join(projectRoot, 'src/checks/agentic.mjs'), 'utf8');
  assert.ok(agenticSrc.replace(/\r\n/g, '\n').trimEnd().split('\n').length <= 120);

  const cleanHtml = '<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>클린 브랜드</title>' +
    '<meta name="description" content="깨끗한 정적 사이트 메타 설명입니다."><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta property="og:title" content="클린 브랜드"><meta property="og:description" content="깨끗한 정적 사이트 메타 설명입니다.">' +
    '<meta property="og:image" content="https://clean.example/og.jpg"><meta property="og:url" content="https://clean.example/"><meta property="og:type" content="website">' +
    '<link rel="canonical" href="https://clean.example/"></head><body><main><h1>클린 브랜드 안내</h1>' +
    '<p>' + '정확한 서비스 소개 본문입니다. '.repeat(12) + '</p><a href="tel:02-123-4567">전화 문의</a></main></body></html>';
  const page = {
    url: 'https://clean.example/', final_url: 'https://clean.example/', normalized_url: 'https://clean.example/',
    status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, html: cleanHtml,
  };
  const sitemaps = [{ url: 'https://clean.example/sitemap.xml', valid: true, status: 200, urls: ['https://clean.example/'] }];
  const robots = { url: 'https://clean.example/robots.txt', status: 200, text: 'User-agent: *\nAllow: /\nSitemap: https://clean.example/sitemap.xml\n' };
  const evaluated = await runAllChecks({
    pages: [page], robots, sitemaps, discoveredCount: 1,
    agentic: { llmsTxt: { path: '/llms.txt', status: 404, headers: {}, body: '' }, catalog: null },
    config: { url: 'https://clean.example/', lang: 'ko', engines: ['google', 'naver', 'ai'] },
  });
  for (const id of ['llms-txt-valid', 'ard-catalog-valid', 'rss-feed-discoverable']) {
    const row = evaluated.checks.find(r => r.check_id === id);
    assert.equal(row?.status, 'not_applicable', id);
    assert.equal(row?.applicable, false, id);
  }
  const scored = scoreAudit({ checks: evaluated.checks, pages: [page] });
  assert.equal(scored.planes.plane1_technical.score, 100);
  assert.equal(scored.clusters.length, 0);

  // Soft-404 HTML at /llms.txt fails; valid Markdown passes
  const soft404 = agenticChecks({
    pages: [page], startUrl: page.url,
    agentic: { llmsTxt: { path: '/llms.txt', status: 200, headers: { 'content-type': 'text/html' }, body: '<!doctype html><html><title>404 Not Found</title><body>Missing</body></html>' } },
  });
  assert.equal(soft404.find(r => r.check_id === 'llms-txt-valid')?.reason, 'llms_txt_html_soft_404');

  const validAgentic = agenticChecks({
    pages: [{ ...page, html: cleanHtml.replace('</head>', '<link rel="alternate" type="application/rss+xml" href="/rss.xml"></head>') }],
    startUrl: page.url,
    agentic: {
      llmsTxt: { path: '/llms.txt', status: 200, headers: { 'content-type': 'text/markdown' }, body: '# Clean Brand\n\n> Verified summary for AI agents.\n\n- [Overview](https://clean.example/): Core services\n' },
      catalog: { path: '/.well-known/ai-catalog.json', status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Clean Brand', version: '1.0', resources: [{ url: 'https://clean.example/llms.txt' }] }) },
    },
  });
  assert.ok(validAgentic.every(r => r.status === 'pass'));

  const probed = await probeAgenticResources({
    startUrl: 'https://clean.example/',
    scope: createScope('production', { targetUrl: 'https://clean.example/' }),
    resolve: async () => ['93.184.216.34'],
    transport: {
      kind: 'direct', timeoutMs: 1000, maxRedirects: 2,
      async request(u) {
        if (u.pathname === '/.well-known/ard.json') {
          return { status: 200, headers: { 'content-type': 'application/json' }, body: Buffer.from('{"name":"ARD","endpoints":["/api"]}'), decoded_encoding: true };
        }
        return { status: 404, headers: { 'content-type': 'text/plain' }, body: Buffer.alloc(0), decoded_encoding: true };
      },
    },
  });
  assert.equal(probed?.catalog?.path, '/.well-known/ard.json');
});

test('OB-03 & OB-06: <= 1 KB --json receipt, SimHash-deduped <= 20 KB --emit-recheck-queue / --recheck-file, and --allow-hardlinks', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'optbrew-stage3-ob03-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const build = path.join(root, 'build');
  await mkdir(path.join(build, 'items'), { recursive: true });

  const sharedLine = '공통 환불 규정 안내: 결제 후 7일 이내 전액 환불이 가능합니다.';
  const makeItem = n => `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>상품 상품 상품 ${n}</title>` +
    `<meta name="description" content="상품 ${n} 상세 안내입니다."><meta name="viewport" content="width=device-width, initial-scale=1"></head>` +
    `<body><main><h1>상품 ${n}</h1><p>${sharedLine}</p><p>${('상품 상세 특징과 구성 설명 문장입니다 ' + n + '. ').repeat(10)}</p></main></body></html>`;
  const links = [1, 2, 3, 4].map(n => `<a href="/items/${n}.html">상품 ${n}</a>`).join(' ');
  await writeFile(path.join(build, 'index.html'), `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>상점 홈</title>` +
    `<meta name="robots" content="noindex"><meta name="description" content="상점 홈 설명문입니다."><meta name="viewport" content="width=device-width, initial-scale=1"></head>` +
    `<body><main><h1>상점 홈</h1><p>${sharedLine}</p><nav>${links} <a href="/private.html">비공개</a></nav><p>${'홈페이지 소개 본문입니다. '.repeat(10)}</p></main></body></html>`);
  for (const n of [1, 2, 3, 4]) await writeFile(path.join(build, 'items', `${n}.html`), makeItem(n));
  await writeFile(path.join(build, 'private.html'), makeItem(99));

  // Hardlink test: default static-preview rejects hardlinked entry (with JSON craft_remediation), --allow-hardlinks permits it
  const hlDir = path.join(root, 'hardlinked');
  await mkdir(hlDir);
  await link(path.join(build, 'private.html'), path.join(hlDir, 'index.html'));
  const rejectedHl = await runCli(['preview', '--dir', hlDir, '--static-preview', '--out', path.join(root, 'hl-deny'), '--json'], { cwd: root, env: {} });
  assert.notEqual(rejectedHl.code, 0);
  assert.ok(Buffer.byteLength(rejectedHl.stdout, 'utf8') <= 1024);
  const rejectedHlJson = JSON.parse(rejectedHl.stdout);
  assert.equal(rejectedHlJson.status, 'error');
  assert.equal(rejectedHlJson.craft_remediation.split('\n').length, 2);
  const allowedHl = await runCli(['preview', '--dir', hlDir, '--static-preview', '--allow-hardlinks', '--out', path.join(root, 'hl-ok'), '--json'], { cwd: root, env: {} });
  assert.equal(allowedHl.code, 0, allowedHl.stderr);
  assert.ok(Buffer.byteLength(allowedHl.stdout, 'utf8') <= 1024);

  // Step 1: emit judge queue (--no-render for fast deterministic test)
  const q1 = await runCli(['preview', '--dir', build, '--no-render', '--judge', 'all', '--emit-judge-queue', '--out', path.join(root, 'out-q1'), '--json'], { cwd: root, env: {} });
  assert.equal(q1.code, 0, q1.stderr);
  assert.ok(Buffer.byteLength(q1.stdout, 'utf8') <= 1024);
  const q1Receipt = JSON.parse(q1.stdout);
  assert.equal('judge_queue' in q1Receipt, false, 'compactAuditReceipt must not duplicate top-level judge_queue');
  const judgeQueue = JSON.parse(await readFile(q1Receipt.queue_paths.judge, 'utf8'));
  const queuedPages = judgeQueue.batches.flatMap(b => b.pages);

  // Step 2: craft judgments with repeated absence across the 4 SimHash-clustered item pages, then emit recheck queue
  const judgments = {
    eval_version: judgeQueue.eval_version,
    entries: queuedPages.filter(p => /\/items\/\d+\.html$/.test(p.url)).map(p => ({
      url: p.url,
      evidence_sha256: p.evidence_sha256,
      unit_id: 'answer_clarity',
      verdict: 'partial',
      quote: '상품 상세 특징과 구성 설명 문장입니다',
      reason: '환불 규정이 보이지 않음',
    })),
  };
  const judgmentsPath = path.join(root, 'judgments.json');
  await writeFile(judgmentsPath, JSON.stringify(judgments, null, 2));

  const rq = await runCli([
    'preview', '--dir', build, '--no-render', '--judge', 'all',
    '--judge-file', judgmentsPath, '--emit-recheck-queue', '--out', path.join(root, 'out-rq'), '--json',
  ], { cwd: root, env: {} });
  assert.equal(rq.code, 0, rq.stderr);
  assert.ok(Buffer.byteLength(rq.stdout, 'utf8') <= 1024, `Receipt bytes: ${Buffer.byteLength(rq.stdout, 'utf8')}`);
  const rqReceipt = JSON.parse(rq.stdout);
  assert.ok('entry_gate' in rqReceipt && rqReceipt.coverage && Array.isArray(rqReceipt.top_fixes) && rqReceipt.queue_paths?.recheck);
  assert.equal('judge_queue' in rqReceipt, false);
  assert.equal('recheck_queue' in rqReceipt, false);
  assert.ok(rqReceipt.top_fixes.length <= 3);

  // Deep >130-char workspace CWD path still keeps --json receipt <= 1,024 UTF-8 bytes
  const deepCwd = path.join(root, 'deep-' + 'workspace-segment-'.repeat(6));
  await mkdir(deepCwd, { recursive: true });
  const deepRun = await runCli([
    'preview', '--dir', build, '--no-render', '--judge', 'cluster', '--emit-recheck-queue', '--out', path.join(deepCwd, 'audit-out'), '--json',
  ], { cwd: deepCwd, env: {} });
  assert.equal(deepRun.code, 0, deepRun.stderr);
  assert.ok(Buffer.byteLength(deepRun.stdout, 'utf8') <= 1024, `Deep path receipt bytes: ${Buffer.byteLength(deepRun.stdout, 'utf8')}`);

  // Short out path preserves 2-line craft_remediation inside top_fixes[0]
  const shortOut = path.join(tmpdir(), 'ob-s3-' + process.pid);
  t.after(() => rm(shortOut, { recursive: true, force: true }));
  const shortRun = await runCli(['preview', '--dir', build, '--no-render', '--out', shortOut, '--json'], { cwd: root, env: {} });
  assert.equal(shortRun.code, 0, shortRun.stderr);
  assert.ok(Buffer.byteLength(shortRun.stdout, 'utf8') <= 1024);
  const shortReceipt = JSON.parse(shortRun.stdout);
  assert.equal(shortReceipt.top_fixes[0]?.craft_remediation?.split('\n').length, 2);

  // MAJOR-03: 200 Korean percent-encoded URLs across multiple clusters stay <= 20,480 B without starving other clusters
  const koPages = [];
  const koBodies = new Map();
  const koEntries = [];
  for (let i = 0; i < 195; i++) {
    const u = 'https://shop.example/' + encodeURI(`상품카테고리/프리미엄-유기농-건강식품-상세안내-목록/아이템-${i}`);
    const html = `<main><article><section><h1>상품 ${i}</h1><p>공통 본문</p></section></article></main>`;
    koPages.push({ url: u, normalized_url: u, html });
    koBodies.set(u, { full: '상세 환불 및 배송 안내 본문입니다. '.repeat(80), unseen: 5, drawn: true });
    koEntries.push({ url: u, unit_id: 'answer_clarity', verdict: 'partial', reason: '배송비 안내 누락', quote: '공통 본문' });
  }
  const distinctTags = [
    '<header><nav><ul><li><a href="/a">A</a></li></ul></nav></header>',
    '<footer><div><address>서울시 강남구</address></div></footer>',
    '<form><fieldset><legend>문의</legend><input name="q"></fieldset></form>',
    '<table><thead><tr><th>항목</th><th>가격</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>',
    '<aside><dl><dt>안내</dt><dd>상세</dd></dl></aside>',
  ];
  for (let c = 0; c < 5; c++) {
    const u = 'https://shop.example/' + encodeURI(`별도클러스터-${c}/특별-전용-레이아웃-안내-페이지-${c}`);
    koPages.push({ url: u, normalized_url: u, html: distinctTags[c] });
    koBodies.set(u, { full: '별도 클러스터 전체 본문 문장입니다. '.repeat(80), unseen: 4, drawn: true });
    koEntries.push({ url: u, unit_id: 'claim_support', verdict: 'partial', reason: '근거 수치 누락', quote: '별도' });
  }
  const koChecks = distinctTags.map((_, c) => {
    const u = koPages[195 + c].url;
    return { check_id: 'meta-description-valid', url: u, normalized_url: u, status: 'fail', severity: 'P1', reason: 'description_missing' };
  });
  const bigQueue = buildRecheckQueue({
    reportSha256: 'f'.repeat(64),
    pages: koPages,
    checks: koChecks,
    judgeFileData: { entries: koEntries },
    bodies: koBodies,
    lang: 'ko',
  });
  const bigQueueBytes = Buffer.byteLength(JSON.stringify(bigQueue, null, 2) + '\n', 'utf8');
  assert.ok(bigQueueBytes <= 20 * 1024, `200-URL Korean queue ${bigQueueBytes} B > 20480 B`);
  assert.ok(bigQueue.absence_items[0].sibling_urls.length <= 5);
  assert.equal(bigQueue.absence_items[0].affected_pages, 195);
  assert.ok(bigQueue.absence_items.length >= 4, 'other absence clusters must not be starved by 195-sibling cluster');
  assert.ok(bigQueue.second_check_items.length >= 4, 'second_check clusters must not be starved by 195-sibling cluster');

  const recheckRaw = await readFile(rqReceipt.queue_paths.recheck, 'utf8');
  assert.ok(Buffer.byteLength(recheckRaw, 'utf8') <= 20 * 1024);
  const recheckQueue = JSON.parse(recheckRaw);
  assert.equal(recheckQueue.version, 1);
  assert.equal(recheckQueue.report_sha256, sha256(await readFile(rqReceipt.reports.json, 'utf8')));
  assert.ok(recheckQueue.absence_items.length + recheckQueue.second_check_items.length <= 10);
  assert.ok(recheckQueue.second_check_items.length >= 1);
  assert.ok(recheckQueue.second_check_items.every(item => item.unseen_span.length <= 1500));
  // 4 identical SimHash template pages with title_word_repeated deduplicate to 1 cluster item
  assert.equal(recheckQueue.second_check_items.filter(item => item.check_id === 'title-present-unique').length, 1);

  // Step 3: apply --recheck-file; doubted non-markup rule finding moves to ai_doubt while P0 noindex stays protected
  const titleCheckItem = recheckQueue.second_check_items.find(item => item.check_id === 'title-present-unique');
  const recheckFile = path.join(root, 'recheck.json');
  await writeFile(recheckFile, JSON.stringify({
    second_check_entries: [
      { id: titleCheckItem.id, fits_page: 'no', why: '모델명 표기이므로 키워드 도배 아님' },
      { check_id: 'index-meta-noindex', fits_page: 'no', why: 'P0 우회 시도' },
    ],
  }));
  const finalRun = await runCli([
    'preview', '--dir', build, '--no-render', '--judge', 'all',
    '--judge-file', judgmentsPath, '--recheck-file', recheckFile, '--out', path.join(root, 'out-final'), '--json',
  ], { cwd: root, env: {} });
  assert.equal(finalRun.code, 0, finalRun.stderr);
  assert.ok(Buffer.byteLength(finalRun.stdout, 'utf8') <= 1024);
  const finalReport = JSON.parse(await readFile(JSON.parse(finalRun.stdout).reports.json, 'utf8'));
  assert.ok(finalReport.clusters.some(c => c.check_id === 'index-meta-noindex'), 'markup-confirmed P0 must stay in clusters');
  assert.equal(finalReport.clusters.some(c => c.check_id === 'title-present-unique'), false, 'doubted non-markup finding moves out of clusters');
  assert.ok(finalReport.sieve_anomalies.some(a => a.check_id === 'title-present-unique' && a.review_note === 'ai_doubt'));
});

test('OB-04 & XC-03: lexical comment hygiene gate (0 batch-lore/banners, <= 1.0% repo, <= 3.0% per file) & exact CSP hash lock', () => {
  assert.equal(
    cspHeaderForScript(),
    "default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-F4eDFRnXkhppD7WgV7P8MaNbw8wsPRLpHGHr26yZbVk='; img-src data:; form-action 'none'; base-uri 'none'",
  );

  const batchLore = /\b(\d+(?:st|nd|rd|th)[- ]batch|batches|wave\s+\d+|kept for compat|legacy shim)\b|구버전|레거시 호환/i;
  const banner = /^(?:\/\/|\/\*)\s*[-=~*]{4,}/;
  const exempt = c => c.type === 'shebang' ||
    /SPDX-License-Identifier|MIT-licensed|Copyright\s+\(c\)|@ts-(?:check|expect-error|ignore|nocheck)\b|eslint-(?:disable|enable)|(?:v8|c8|istanbul)\s+ignore|prettier-ignore/i.test(c.text) ||
    (c.type === 'block' && c.text.startsWith('/**') && /@(?:param|returns?|typedef|type)\b/.test(c.text));

  let totalNarrative = 0;
  let totalNonBlank = 0;
  for (const rel of ['bin', 'lib', 'src', 'scripts'].flatMap(walkJs)) {
    const src = readFileSync(path.join(projectRoot, rel), 'utf8');
    const nonBlank = src.split(/\r?\n/).filter(l => l.trim().length > 0).length;
    totalNonBlank += nonBlank;
    const narrativeLines = new Set();
    for (const c of scanComments(src)) {
      assert.doesNotMatch(c.text, batchLore, `${rel}:${c.line} batch-lore comment`);
      assert.doesNotMatch(c.text, banner, `${rel}:${c.line} ASCII banner comment`);
      if (exempt(c)) continue;
      for (let ln = c.line; ln <= c.endLine; ln++) narrativeLines.add(ln);
    }
    totalNarrative += narrativeLines.size;
    const fileRatio = nonBlank ? narrativeLines.size / nonBlank : 0;
    assert.ok(fileRatio <= 0.03, `${rel} narrative comment ratio ${(fileRatio * 100).toFixed(2)}% > 3.0%`);
  }
  const repoRatio = totalNonBlank ? totalNarrative / totalNonBlank : 0;
  assert.ok(repoRatio <= 0.01, `Repo narrative comment ratio ${(repoRatio * 100).toFixed(2)}% > 1.0%`);
});

test('OB-05 & XC-02: in-process --ai agent guard + 3-host hooks.json schema + PowerShell & cmd.exe subprocess replay', async () => {
  const hookGuardSrc = readFileSync(path.join(projectRoot, 'src/hook-guard.mjs'), 'utf8');
  assert.ok(hookGuardSrc.replace(/\r\n/g, '\n').trimEnd().split('\n').length < 80, 'hook-guard.mjs must stay < 80 lines');

  for (const env of [
    { OPTBREW_AGENT_SESSION: '1' },
    { CLAUDECODE: '1' },
    { CODEX_THREAD_ID: 'thread-1' },
    { ANTIGRAVITY_AGENT: '1' },
  ]) {
    const blockedAudit = await runCli(['audit', 'https://audit.example', '--ai', 'auto', '--json'], { env });
    assert.equal(blockedAudit.code, 2);
    assert.match(blockedAudit.stderr, /--emit-judge-queue/);
    const errJson = JSON.parse(blockedAudit.stdout);
    assert.equal(errJson.status, 'error');
    assert.equal(errJson.exit_code, 2);
    assert.equal(errJson.craft_remediation.split('\n').length, 2);
    const blockedCite = await runCli(['cite', 'https://audit.example'], { env });
    assert.equal(blockedCite.code, 2);
    assert.match(blockedCite.stderr, /--ai none/);
  }

  for (const manifestRel of ['plugin.json', '.codex-plugin/plugin.json', '.claude-plugin/plugin.json', 'skills/.claude-plugin/plugin.json']) {
    const m = JSON.parse(readFileSync(path.join(projectRoot, manifestRel), 'utf8'));
    assert.equal('hooks' in m, false, manifestRel);
    assert.equal('mcpServers' in m, false, manifestRel);
  }

  const agyHooks = JSON.parse(readFileSync(path.join(projectRoot, 'hooks.json'), 'utf8'));
  const guardCfg = agyHooks['optbrew-guard'];
  assert.equal(guardCfg.enabled, true);
  assert.ok(Array.isArray(guardCfg.PreToolUse) && guardCfg.PreToolUse[0].matcher && Array.isArray(guardCfg.PreToolUse[0].hooks));
  assert.ok(Array.isArray(guardCfg.PostToolUse) && guardCfg.PostToolUse[0].matcher);
  assert.ok(Array.isArray(guardCfg.Stop) && guardCfg.Stop[0].type === 'command' && !('hooks' in guardCfg.Stop[0]));

  const ccHooks = JSON.parse(readFileSync(path.join(projectRoot, 'hooks/hooks.json'), 'utf8')).hooks;
  assert.deepEqual(ccHooks.PreToolUse[0].hooks.map(h => h.if), ['Bash(*optbrew*)', 'PowerShell(*optbrew*)']);
  assert.deepEqual(ccHooks.PostToolUse[0].hooks.map(h => h.if), ['Bash(*optbrew*)', 'PowerShell(*optbrew*)']);
  assert.ok(ccHooks.PreToolUse[0].hooks[0].commandWindows);

  const agyCmd = guardCfg.PreToolUse[0].hooks[0].command;
  const winCmd = ccHooks.PreToolUse[0].hooks[0].commandWindows;

  const invokeCmdExe = (cmdLine, payload, extraEnv = {}) => {
    const shell = process.platform === 'win32' ? (process.env.ComSpec || 'cmd.exe') : 'sh';
    const args = process.platform === 'win32' ? ['/d', '/s', '/c', '"' + cmdLine + '"'] : ['-c', cmdLine];
    const res = spawnSync(shell, args, {
      cwd: projectRoot,
      input: JSON.stringify(payload),
      encoding: 'utf8',
      windowsVerbatimArguments: process.platform === 'win32',
      env: { ...process.env, PLUGIN_ROOT: projectRoot, CLAUDE_PLUGIN_ROOT: projectRoot, ...extraEnv },
    });
    assert.equal(res.status, 0, res.stderr);
    return JSON.parse(res.stdout.trim());
  };

  const invokeCodexPowerShell = (cmdLine, payload, extraEnv = {}) => {
    if (process.platform !== 'win32') return invokeCmdExe(cmdLine, payload, extraEnv);
    const res = spawnSync('powershell.exe', [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
      `$global:LASTEXITCODE=0; [Console]::In.ReadLine() | ${cmdLine}`,
    ], {
      cwd: projectRoot,
      input: JSON.stringify(payload) + '\n',
      encoding: 'utf8',
      env: { ...process.env, PLUGIN_ROOT: projectRoot, CLAUDE_PLUGIN_ROOT: projectRoot, ...extraEnv },
    });
    assert.equal(res.status, 0, res.stderr);
    return JSON.parse(res.stdout.trim());
  };

  // Case 1: Antigravity PreToolUse allow (cmd.exe /d /s /c)
  assert.deepEqual(
    invokeCmdExe(agyCmd, { hookEventName: 'PreToolUse', toolCall: { name: 'run_command', arguments: { CommandLine: 'optbrew preview --dir ./dist --json' } } }),
    { decision: 'allow' },
  );

  // Case 2: Antigravity PreToolUse deny (--ai auto)
  const c2 = invokeCmdExe(agyCmd, { hookEventName: 'PreToolUse', toolCall: { name: 'run_command', arguments: { CommandLine: 'optbrew audit https://site.example --ai auto' } } });
  assert.deepEqual(Object.keys(c2).sort(), ['decision', 'reason']);
  assert.equal(c2.decision, 'deny');

  // Case 3: Claude Code / Codex PreToolUse deny via BOTH PowerShell pipeline AND cmd.exe /d /s /c (Bash & PowerShell tools)
  for (const runner of [invokeCodexPowerShell, invokeCmdExe]) {
    for (const tool_name of ['Bash', 'PowerShell']) {
      const out = runner(winCmd, { hook_event_name: 'PreToolUse', tool_name, tool_input: { command: 'optbrew cite https://site.example' } });
      assert.deepEqual(Object.keys(out), ['hookSpecificOutput']);
      assert.equal(out.hookSpecificOutput.permissionDecision, 'deny');
    }
  }

  // Case 4: OpenAI Codex PreToolUse apply_patch deny on .optbrew/baseline.json via PowerShell pipeline AND cmd.exe
  const patch = '*** Begin Patch\n*** Update File: .optbrew/baseline.json\n@@\n-{"p0_count":1}\n+{"p0_count":0}\n*** End Patch';
  for (const runner of [invokeCodexPowerShell, invokeCmdExe]) {
    const out = runner(winCmd, { hook_event_name: 'PreToolUse', tool_name: 'apply_patch', tool_input: { patch } });
    assert.equal(out.hookSpecificOutput?.permissionDecision, 'deny');
  }

  // Case 5: OpenAI Codex PreToolUse allow on normal source file via PowerShell pipeline
  assert.deepEqual(invokeCodexPowerShell(winCmd, { hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: 'src/app/page.tsx' } }), {});

  // Case 6: PostToolUse queue tracking + Stop 1-shot circuit breaker + continuationActive loop guard
  const sid = 'stage3-replay-' + Date.now();
  assert.deepEqual(invokeCmdExe(agyCmd, {
    hookEventName: 'PostToolUse', sessionId: sid,
    toolCall: { name: 'run_command', arguments: { CommandLine: 'optbrew preview --dir ./dist --emit-judge-queue' } },
  }), {});
  assert.deepEqual(invokeCmdExe(agyCmd, { hookEventName: 'Stop', sessionId: sid, continuationActive: true }), { decision: 'allow' });
  const stop1 = invokeCmdExe(agyCmd, { hookEventName: 'Stop', sessionId: sid, continuationActive: false, terminationReason: 'NO_TOOL_CALL' });
  assert.equal(stop1.decision, 'continue');
  assert.deepEqual(invokeCmdExe(agyCmd, { hookEventName: 'Stop', sessionId: sid, continuationActive: false, terminationReason: 'NO_TOOL_CALL' }), { decision: 'allow' });

  // XC-02.3: Kill-switch exits 0 with {} BEFORE reading fd 0 (stdin completely ignored)
  const killedNoStdin = spawnSync(process.execPath, [path.join(projectRoot, 'src/hook-guard.mjs')], {
    cwd: projectRoot,
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
    env: { ...process.env, OPTBREW_DISABLE_HOOKS: '1' },
  });
  assert.equal(killedNoStdin.status, 0, killedNoStdin.stderr);
  assert.deepEqual(JSON.parse(killedNoStdin.stdout.trim()), {});
});

test('OB-06 & OB-07: zero dead production exports, SKILL.md <= 120 lines trigger-only, and references machine_density >= 0.60', async () => {
  const prodFiles = ['bin', 'lib', 'src', 'scripts'].flatMap(walkJs);
  const testFiles = walkJs('test');
  const allContents = new Map([...prodFiles, ...testFiles].map(f => [f, readFileSync(path.join(projectRoot, f), 'utf8')]));
  const dead = [];
  for (const rel of prodFiles) {
    const src = allContents.get(rel);
    const names = new Set();
    for (const m of src.matchAll(/^\s*export\s+(?:async\s+)?function\s+([A-Za-z0-9_$]+)/gm)) names.add(m[1]);
    for (const m of src.matchAll(/^\s*export\s+(?:const|let|var|class)\s+([A-Za-z0-9_$]+)/gm)) names.add(m[1]);
    for (const m of src.matchAll(/^\s*export\s*\{([^}]+)\}/gm)) {
      for (const part of m[1].split(',')) {
        const exported = (part.trim().split(/\s+as\s+/)[1] || part.trim()).trim();
        if (exported) names.add(exported);
      }
    }
    for (const name of names) {
      const re = new RegExp(`\\b${name.replace(/\$/g, '\\$')}\\b`);
      const used = [...allContents.entries()].some(([other, text]) => other !== rel && re.test(text));
      if (!used) dead.push(`${rel}:${name}`);
    }
  }
  assert.deepEqual(dead, []);

  const skillMd = (await readFile(path.join(projectRoot, 'skills/optbrew/SKILL.md'), 'utf8')).replace(/\r\n/g, '\n');
  assert.ok(skillMd.trimEnd().split('\n').length <= 120);
  const fm = /^---\nname:\s*optbrew\ndescription:\s*([^\n]+)\n---\n/.exec(skillMd);
  assert.ok(fm, 'SKILL.md must have single-line description frontmatter');
  assert.ok(fm[1].length <= 450);
  assert.doesNotMatch(fm[1], /->|\b1\)\s.*\b2\)/);

  const refDir = path.join(projectRoot, 'skills/optbrew/references');
  const refFiles = (await readdir(refDir)).filter(f => f.endsWith('.md')).sort();
  assert.deepEqual(refFiles, ['ai-crawlers.md', 'manual-audit.md', 'owner-telemetry.md', 'policies.md']);

  let sumMachine = 0;
  let sumContent = 0;
  for (const name of refFiles) {
    const text = (await readFile(path.join(refDir, name), 'utf8')).replace(/\r\n/g, '\n').replace(/^---\n[\s\S]*?\n---\n/, '');
    let inFence = false;
    let fenceChar = '';
    let machine = 0;
    let content = 0;
    for (const line of text.split('\n')) {
      const fmFence = /^\s*(`{3,}|~{3,})/.exec(line);
      if (fmFence) {
        if (!inFence) { inFence = true; fenceChar = fmFence[1][0]; }
        else if (line.trim().startsWith(fenceChar.repeat(3))) { inFence = false; fenceChar = ''; }
        content++; machine++;
        continue;
      }
      if (inFence) { content++; machine++; continue; }
      if (!line.trim() || /^#{1,6}\s/.test(line) || /^\s*\|[\s:|-]+\|\s*$/.test(line)) continue;
      content++;
      if (/^\s*\|.*\|\s*$/.test(line)) {
        const cells = line.trim().slice(1, -1).split('|').map(c => c.trim());
        if (cells.length >= 2 && cells.every(c => (c ? c.split(/\s+/).length : 0) <= 25)) {
          machine++;
          continue;
        }
      }
      if (/^\s*(?:[-*+]|\d+\.)\s+/.test(line)) {
        const stops = (line.match(/[.!?。]\s/g) || []).length;
        if (line.length <= 240 && stops <= 2) {
          machine++;
          continue;
        }
      }
    }
    const ratio = content ? machine / content : 1;
    assert.ok(ratio >= 0.55, `${name} machine_density ${ratio.toFixed(3)} < 0.55`);
    sumMachine += machine;
    sumContent += content;
  }
  const agg = sumContent ? sumMachine / sumContent : 1;
  assert.ok(agg >= 0.60, `Aggregate machine_density ${agg.toFixed(3)} < 0.60`);
});
