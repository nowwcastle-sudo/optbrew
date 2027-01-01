// @optbrew-chrome
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { syncBuiltinESMExports } from 'node:module';
import test from 'node:test';
import zlib from 'node:zlib';
import { jsonLdBlocks, metaTags } from '../src/html.mjs';
import { createRenderBrowser, removeProfile, RENDER_CACHE_VERSION, renderPages } from '../src/render.mjs';
import { createScope } from '../src/scope.mjs';

const article = { '@context': 'https://schema.org', '@type': 'Article', headline: 'Rendered Title' };
const gif = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const html = `<!doctype html><html lang="en"><head><title>Chrome fixture</title></head><body>
<script>
  const heading = document.createElement('h1');
  heading.textContent = 'Rendered Title';
  const meta = document.createElement('meta');
  meta.name = 'description';
  meta.content = 'Client rendered description';
  const ld = document.createElement('script');
  ld.type = 'application/ld+json';
  ld.textContent = ${JSON.stringify(JSON.stringify(article))};
  document.head.append(meta, ld);

  const image = new Image(120, 80);
  image.src = ${JSON.stringify(gif)};
  document.body.append(heading, image);

  // Expose the browser's serialized DOM through the renderer's text-only snapshot.
  document.currentScript.remove();
  const snapshot = document.createElement('pre');
  snapshot.textContent = document.documentElement.outerHTML;
  document.body.append(snapshot);
</script></body></html>`;

test('headless Chrome renders a loopback preview and collects lab metrics', { timeout: 50_000 }, async () => {
  const server = createServer((_, response) => response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(html));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const url = 'http://127.0.0.1:' + server.address().port + '/';
    const scope = createScope('preview', { targetUrl: url });
    const result = await renderPages({ pages: [{ url, html }], scope, maxRenderPages: 1, timeoutMs: 15_000 });
    assert.equal(result.available, true, result.detail ? result.reason + ': ' + result.detail : result.reason);
    assert.equal(result.rendered.length, 1, result.reason);
    const [record] = result.rendered;
    assert.equal(record.url, url);
    assert.match(record.rendered_text, /^Rendered Title\b/);
    assert.ok(Number.isFinite(record.rendered_dom_chars) && record.rendered_dom_chars > 0);
    const start = record.rendered_text.indexOf('<html');
    assert.ok(start > 0, 'fixture serialized the post-script DOM');
    const dom = record.rendered_text.slice(start);
    assert.match(dom, /<h1>Rendered Title<\/h1>/);
    assert.deepEqual(metaTags(dom).description, ['Client rendered description']);
    assert.deepEqual(jsonLdBlocks(dom).map(text => JSON.parse(text)), [article]);
    assert.ok(result.lab_cwv);
    assert.ok(Number.isFinite(result.lab_cwv.lcp_ms) && result.lab_cwv.lcp_ms > 0);
    for (const key of ['lcp_ms', 'cls']) {
      const value = result.lab_cwv[key];
      assert.ok(value === null || (Number.isFinite(value) && value >= 0), key + ': ' + value);
    }
  } finally {
    await new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections();
    });
  }
  assert.equal(server.listening, false);
});

test('missing Chrome returns an unavailable result without launching a browser', async t => {
  const missing = '/nonexistent/chrome-missing';
  const stat = t.mock.method(fs, 'statSync', () => {
    throw Object.assign(new Error('Chrome executable not found'), { code: 'ENOENT' });
  });
  syncBuiltinESMExports();
  try {
    const result = await renderPages({ env: { CHROME_PATH: missing, OPTBREW_CHROME_PATH: missing } });
    assert.equal(stat.mock.calls[0].arguments[0], missing);
    assert.deepEqual(result, { available: false, reason: 'chrome_not_found', rendered: [], lab_cwv: null });
  } finally {
    stat.mock.restore();
    syncBuiltinESMExports();
  }
});

test('slow subresources are fetched in parallel so a script-heavy page renders before the deadline', { timeout: 50_000 }, async () => {
  // Twelve 400 ms scripts take 4.8 s one after another, past the 3 s deadline used here.
  const scripts = Array.from({ length: 12 }, (_, i) => '<script src="/chunk-' + i + '.js"></script>').join('');
  const page = '<!doctype html><html lang="en"><head><title>Chunks</title>' + scripts + '</head><body><h1>Loaded</h1></body></html>';
  const server = createServer((request, response) => {
    if (request.url.startsWith('/chunk-')) {
      setTimeout(() => response.writeHead(200, { 'content-type': 'text/javascript' }).end('void 0;'), 400);
    } else response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const url = 'http://127.0.0.1:' + server.address().port + '/';
    const scope = createScope('preview', { targetUrl: url });
    const result = await renderPages({ pages: [{ url, html: page }], scope, maxRenderPages: 1, timeoutMs: 3_000 });
    assert.equal(result.rendered.length, 1, result.reason);
  } finally {
    server.close();
  }
});

test('a Chrome profile folder that Windows still locks does not fail the audit', async () => {
  const busy = Object.assign(new Error('EBUSY: resource busy or locked, unlink lockfile'), { code: 'EBUSY' });
  assert.equal(await removeProfile('C:\\Temp\\optbrew-chrome-x', async () => { throw busy; }), false);
});

test('a heading that fades in becomes the largest content; a lazy picture without animation stays the largest', { timeout: 60_000 }, async () => {
  const png = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  const fading = `<!doctype html><html><head><style>h1{font-size:120px;opacity:0;transition:opacity .9s}h1.in{opacity:1}</style></head><body>
<img loading="lazy" src="${png}" width="120" height="80"><h1>Big welcome heading for every visitor</h1>
<script>requestAnimationFrame(()=>requestAnimationFrame(()=>document.querySelector('h1').classList.add('in')))</script></body></html>`;
  const still = `<!doctype html><html><body><img loading="lazy" src="/photo.png" width="600" height="400"><p>short</p></body></html>`;
  // A noisy 600x400 picture: Chrome skips blank or tiny images when it picks the largest content.
  const chunk = (type, data) => {
    const head = Buffer.alloc(8); head.writeUInt32BE(data.length); head.write(type, 4);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(Buffer.concat([head.subarray(4), data])));
    return Buffer.concat([head, data, crc]);
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(600); header.writeUInt32BE(400, 4); header.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc(400 * (1 + 600 * 3));
  for (let i = 0; i < rows.length; i++) rows[i] = i % 1801 === 0 ? 0 : (i * 2654435761 >>> 13) & 255;
  const photo = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
  const server = createServer((request, response) => request.url === '/photo.png'
    ? response.writeHead(200, { 'content-type': 'image/png' }).end(photo)
    : response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(request.url === '/fade' ? fading : still));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const base = 'http://127.0.0.1:' + server.address().port;
    const urls = [base + '/fade', base + '/still'];
    const scope = createScope('preview', { targetUrl: base + '/' });
    const result = await renderPages({ pages: urls.map(url => ({ url, html: url.endsWith('fade') ? fading : still })), scope,
      maxRenderPages: 2, timeoutMs: 20_000 });
    assert.equal(result.available, true, result.detail ? result.reason + ': ' + result.detail : result.reason);
    const byUrl = new Map(result.rendered.map(record => [record.url, record]));
    assert.equal(byUrl.get(urls[0])?.lcp_element?.tag, 'h1');
    assert.equal(byUrl.get(urls[1])?.lcp_element?.tag, 'img');
  } finally {
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
  }
});

test('createRenderBrowser shares one Chrome session across multiple renderPages calls and enforces RENDER_CACHE_VERSION', { timeout: 60_000 }, async t => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { createCas, sha256 } = await import('../src/cas.mjs');
  const pageHtml = '<!doctype html><html lang="en"><head><title>Shared</title></head><body><h1>Shared Browser</h1></body></html>';
  let fetches = 0;
  const server = createServer((request, response) => {
    if (request.url === '/a' || request.url === '/b') fetches++;
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(pageHtml);
  });
  server.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  await once(server, 'listening');

  const cacheDir = await mkdtemp(join(tmpdir(), 'optbrew-render-cas-'));
  t.after(() => rm(cacheDir, { recursive: true, force: true }));
  const cas = createCas({ cacheDir });
  const base = 'http://127.0.0.1:' + server.address().port;
  const urlA = base + '/a';
  const urlB = base + '/b';
  const hash = sha256(pageHtml);
  // Legacy record missing render_schema must be ignored and re-rendered.
  await cas.putRender({ decoded_sha256: hash, url: urlA, password_inputs: 0, broken_images: [], rendered_text: 'Legacy' });

  const scope = createScope('preview', { targetUrl: base + '/' });
  const browser = createRenderBrowser({ timeoutMs: 15_000 });
  try {
    const first = await renderPages({ pages: [{ url: urlA, html: pageHtml, decoded_sha256: hash }], scope, cas, browser, maxRenderPages: 1, timeoutMs: 15_000 });
    assert.equal(first.available, true);
    assert.equal(first.rendered[0].render_schema, RENDER_CACHE_VERSION);
    assert.equal(first.rendered[0].rendered_text.trim(), 'Shared Browser');
    assert.equal(fetches, 1);

    const second = await renderPages({ pages: [{ url: urlB, html: pageHtml, decoded_sha256: hash }], scope, cas, browser, maxRenderPages: 1, timeoutMs: 15_000 });
    assert.equal(second.available, true);
    assert.equal(second.rendered[0].rendered_text.trim(), 'Shared Browser');
    assert.equal(fetches, 2);

    const cached = await renderPages({ pages: [{ url: urlA, html: pageHtml, decoded_sha256: hash }], scope, cas, browser, maxRenderPages: 1, timeoutMs: 15_000 });
    assert.equal(cached.available, true);
    assert.equal(cached.rendered[0].rendered_text.trim(), 'Shared Browser');
    assert.equal(fetches, 2);
  } finally {
    await browser.close();
  }
});

test('production Chrome render loads cross-origin passive CSS via LRU cache, blocks internal SSRF with zero brokenImages/console_errors oracle, and honors blockThirdParty', { timeout: 60_000 }, async () => {
  const mkDoc = title => `<!doctype html><html lang="ko"><head><title>${title}</title>` +
    '<link rel="stylesheet" href="https://cdn.example/pretendard.css">' +
    '<script src="https://cdn.example/tracker.js"></script></head><body>' +
    `<h1>${title}</h1>` +
    '<img src="http://127.0.0.1:9/internal-probe.png" alt="probe1">' +
    '<img src="http://169.254.169.254/latest/meta-data/iam.png" alt="probe2">' +
    '<img src="https://evil-cdn.example/rebind.png" alt="probe3"></body></html>';

  let cssFetches = 0;
  let trackerFetches = 0;
  const resolve = async host => [{
    address: host === 'evil-cdn.example' ? '10.0.0.42' : '93.184.216.34',
    family: 4,
  }];
  const primaryTransport = {
    kind: 'direct', timeoutMs: 5000, maxRedirects: 2,
    async request(url) {
      const doc = url.pathname === '/two' ? mkDoc('Tab Two') : mkDoc('Tab One');
      return { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, body: Buffer.from(doc), decoded_encoding: true };
    },
  };
  const passiveTransport = {
    kind: 'direct', timeoutMs: 4000, maxRedirects: 0,
    async request(url) {
      if (url.pathname.endsWith('.js')) trackerFetches++;
      if (url.pathname === '/pretendard.css') {
        cssFetches++;
        return {
          status: 200,
          headers: { 'content-type': 'text/css; charset=utf-8', 'set-cookie': 'cdn=1' },
          body: Buffer.from('h1 { font-size: 48px; color: rgb(11, 92, 144); }'),
          decoded_encoding: true,
        };
      }
      return { status: 404, headers: { 'content-type': 'text/plain' }, body: Buffer.alloc(0), decoded_encoding: true };
    },
  };

  const scope = createScope('production', { targetUrl: 'https://brand.example/' });
  const pages = [
    { url: 'https://brand.example/', html: mkDoc('Tab One') },
    { url: 'https://brand.example/two', html: mkDoc('Tab Two') },
  ];
  const browser = createRenderBrowser({ timeoutMs: 15_000 });
  try {
    const allowed = await renderPages({
      pages, scope, resolve, browser, maxRenderPages: 2, tabConcurrency: 1, timeoutMs: 15_000,
      transport: primaryTransport, passiveTransport,
    });
    assert.equal(allowed.available, true);
    assert.equal(allowed.rendered.length, 2);
    assert.equal(cssFetches, 1, 'second tab must reuse in-memory 64 MB LRU cache');
    assert.equal(trackerFetches, 0, 'cross-origin Script must stay air-gapped');
    for (const rec of allowed.rendered) {
      assert.equal(rec.unloaded_styles, 0);
      assert.deepEqual(rec.broken_images, [], 'cross-origin SSRF failures must never enter brokenImages');
      assert.deepEqual(rec.console_errors, [], 'cross-origin SSRF failures must never enter console_errors');
    }

    const isolated = await renderPages({
      pages: [pages[0]], scope, resolve, browser, maxRenderPages: 1, tabConcurrency: 1, timeoutMs: 15_000,
      blockThirdParty: true, transport: primaryTransport, passiveTransport,
    });
    assert.equal(cssFetches, 1, '--block-third-party must not fetch cross-origin CSS');
    assert.equal(isolated.rendered[0].unloaded_styles, 0, 'cross-origin (!inScope) CSS rejection must never leak into unloaded_styles');
  } finally {
    await browser.close();
  }
});
