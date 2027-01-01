import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { runInNewContext } from 'node:vm';
import { runAuditPipeline } from '../src/pipeline.mjs';
import { VIEWER_SCRIPT } from '../src/report/html.mjs';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SITEMAP_CHILD_LIMIT, crawlSite } from '../src/crawl.mjs';
import { createScope } from '../src/scope.mjs';
import { assessSitemapMembership } from '../src/checks/discovery-observations.mjs';

async function fixture(t, { childCount, failingChild = -1, malformedChild = -1 }) {
  const requests = [];
  const http = createServer((req, res) => {
    const path = req.url;
    requests.push(path);
    if (path === '/robots.txt') return res.end('User-agent: *\nSitemap: /sitemap.xml');
    if (path === '/sitemap.xml') return res.end('<sitemapindex>' +
      Array.from({ length: childCount }, (_, i) => '<sitemap><loc>/child' + i + '.xml</loc></sitemap>').join('') +
      '</sitemapindex>');
    const match = /^\/child(\d+)\.xml$/.exec(path);
    if (match) {
      if (+match[1] === failingChild) return res.writeHead(503).end('Temporarily unavailable');
      if (+match[1] === malformedChild) return res.end('<urlset><url><loc>/notice</loc></urlset>');
      const listed = +match[1] === 0 ? '/present' : '/other';
      const later = +match[1] === SITEMAP_CHILD_LIMIT ? '<url><loc>/notice</loc></url>' : '';
      return res.end('<urlset><url><loc>' + listed + '</loc></url>' + later + '</urlset>');
    }
    res.setHeader('content-type', 'text/html');
    return res.end('<a href="/notice">Notice</a><a href="/present">Present</a>');
  });
  http.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => http.close(resolve)));
  await once(http, 'listening');
  const startUrl = 'http://127.0.0.1:' + http.address().port + '/';
  const scope = createScope('preview', { startUrl });
  const result = await crawlSite({ startUrl, scope });
  const membership = path => assessSitemapMembership({ url: new URL(path, startUrl).href, expected: true,
    collection: result.sitemapCoverage });
  return { result, requests, membership, startUrl };
}

test('child budget preserves an unknown verdict rather than claiming an omission', async t => {
  const { result, requests, membership } = await fixture(t, { childCount: SITEMAP_CHILD_LIMIT + 1 });
  assert.equal(requests.filter(path => path.startsWith('/child')).length, SITEMAP_CHILD_LIMIT);
  assert.ok(result.pages.some(page => new URL(page.url).pathname === '/notice'));
  assert.equal(result.sitemapCoverage.complete, false);
  assert.ok(result.sitemapCoverage.gaps.includes('child_limit'));
  assert.equal(membership('/notice').status, 'unknown');
  assert.equal(membership('/present').status, 'pass');
});

test('child fetch failure keeps an unseen URL unknown without overriding positive membership', async t => {
  const { result, membership } = await fixture(t, { childCount: 2, failingChild: 1 });
  assert.ok(result.sitemapCoverage.gaps.includes('invalid_or_unavailable'));
  assert.equal(membership('/notice').status, 'unknown');
  assert.equal(membership('/present').status, 'pass');
});

test('a malformed XML document whose outer tags look valid cannot establish membership', async t => {
  const { result, membership } = await fixture(t, { childCount: 2, malformedChild: 1 });
  assert.ok(result.sitemapCoverage.gaps.includes('unverified_xml_structure'));
  assert.equal(membership('/notice').status, 'unknown');
  assert.equal(membership('/present').status, 'pass');
});

test('complete valid sitemap traversal allows an omission verdict', async t => {
  const { result, membership } = await fixture(t, { childCount: 2 });
  assert.equal(result.sitemapCoverage.complete, true);
  assert.equal(membership('/notice').status, 'confirmed_issue');
});

test('audit report exports partial membership without publishing the XML inventory', async t => {
  const { startUrl } = await fixture(t, { childCount: SITEMAP_CHILD_LIMIT + 1 });
  const root = await mkdtemp(join(tmpdir(), 'optbrew-coverage-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const receipt = await runAuditPipeline({ mode: 'preview', target: startUrl, cwd: root,
    noRepo: true, noRender: true, offline: true, lang: 'en' });
  assert.equal(receipt.reports.evidence, undefined);
  const payload = JSON.parse(await readFile(receipt.reports.json, 'utf8'));
  const notice = payload.pages.findIndex(page => new URL(page.url).pathname === '/notice');
  assert.ok(notice >= 0);
  const finding = payload.diagnostic_evidence.observations.find(row =>
    row.check_id === 'sitemap-url-coverage' && row.page_index === notice);
  assert.equal(finding.status, 'unknown');
  assert.ok(finding.gaps.includes('child_limit'));
  assert.doesNotMatch(JSON.stringify(finding), /child0\.xml|127\.0\.0\.1/);
  assert.ok(Array.isArray(payload.comparison_observations));
  assert.doesNotMatch(JSON.stringify(payload.comparison_observations), /child0\.xml/);
  const html = await readFile(receipt.reports.html, 'utf8');
  assert.doesNotMatch(html, /evidence\.html|child0\.xml/);
  const data = html.match(/<script id="optbrew-data" type="application\/json">([\s\S]*?)<\/script>/)[1];
  assert.doesNotMatch(JSON.stringify(JSON.parse(data).report.diagnostic_evidence), /child0\.xml|127\.0\.0\.1/);
  class Element {
    constructor(tag) { this.tag = tag; this.children = []; this.events = {}; this.attributes = {}; this.className = ''; }
    append(...nodes) { this.children.push(...nodes); }
    replaceChildren(...nodes) { this.children = nodes; }
    setAttribute(name, value) { this.attributes[name] = value; }
    removeAttribute(name) { delete this.attributes[name]; }
    hasAttribute(name) { return Object.hasOwn(this.attributes, name); }
    addEventListener(name, action) { this.events[name] = action; }
    focus() {}
  }
  const viewerRoot = new Element('div');
  const document = {
    documentElement: new Element('html'),
    createElement: name => new Element(name),
    getElementById: name => name === 'optbrew-data' ? { textContent: data } : viewerRoot,
  };
  runInNewContext(VIEWER_SCRIPT, { document, URL, navigator: { clipboard: { writeText: async () => {} } } });
  const descendants = node => [node, ...node.children.flatMap(child => typeof child === 'object' && child ? descendants(child) : [])];
  const nodes = descendants(viewerRoot);
  nodes.find(node => node.tag === 'button' && node.textContent === 'Evidence').events.click();
  const renderedObs = descendants(viewerRoot).filter(node => node.className === 'evidence-observation');
  assert.ok(renderedObs.some(node => descendants(node).some(child => typeof child.textContent === 'string' && child.textContent.includes('Child sitemap not checked'))));
});

test('an instant meta refresh is followed like a redirect; a slow auto-reload page is kept', async t => {
  const http = createServer((req, res) => {
    res.setHeader('content-type', 'text/html');
    if (req.url === '/robots.txt') return res.end('');
    if (req.url === '/') return res.end('<html><head><meta http-equiv="refresh" content="0; url=/main.do"></head><body></body></html>');
    if (req.url === '/main.do') return res.end('<html lang="ko"><title>Main</title><a href="/board">Board</a></html>');
    if (req.url === '/board') return res.end('<html><head><meta http-equiv="refresh" content="300"></head><title>Board</title></html>');
    return res.writeHead(404).end();
  });
  http.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => http.close(resolve)));
  await once(http, 'listening');
  const startUrl = 'http://127.0.0.1:' + http.address().port + '/';
  const { pages } = await crawlSite({ startUrl, scope: createScope('preview', { startUrl }) });
  const paths = pages.map(page => new URL(page.url).pathname).sort();
  assert.deepEqual(paths, ['/board', '/main.do']);
  assert.equal(pages.find(page => page.url.endsWith('/main.do')).meta_refresh_from, startUrl);
});

test('an EUC-KR page is read with the HTTP charset even when its meta tag says UTF-8', async t => {
  // "<html lang=ko><meta charset=UTF-8><title>" + 한국어 (EUC-KR bytes) + "</title></html>"
  const korean = Buffer.from([0xc7, 0xd1, 0xb1, 0xb9, 0xbe, 0xee]);
  const http = createServer((req, res) => {
    if (req.url === '/robots.txt') return res.end('');
    res.setHeader('content-type', 'text/html; charset=euc-kr');
    return res.end(Buffer.concat([Buffer.from('<html lang=ko><meta charset="UTF-8"><title>'), korean, Buffer.from('</title></html>')]));
  });
  http.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => http.close(resolve)));
  await once(http, 'listening');
  const startUrl = 'http://127.0.0.1:' + http.address().port + '/';
  const { pages } = await crawlSite({ startUrl, scope: createScope('preview', { startUrl }) });
  assert.match(pages[0].html, /<title>한국어<\/title>/);
});

test('an instant meta refresh is followed wherever the page sits in a fetch batch (slown logout links, 25th batch)', async t => {
  // Six links fetched together: the refresh pages in the later slots were kept as empty pages before.
  const links = ['/a', '/b', '/c', '/logout?back=a', '/logout?back=b', '/logout?back=c'];
  const http = createServer((req, res) => {
    res.setHeader('content-type', 'text/html');
    if (req.url === '/robots.txt') return res.end('');
    if (req.url === '/') return res.end('<html><title>Home</title>' + links.map(href => '<a href="' + href + '">x</a>').join('') + '</html>');
    if (req.url.startsWith('/logout')) return res.end('<meta http-equiv="refresh" content="0;url=/' + req.url.slice(-1) + '">');
    if (['/a', '/b', '/c'].includes(req.url)) return res.end('<html><title>' + req.url + '</title></html>');
    return res.writeHead(404).end();
  });
  http.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => http.close(resolve)));
  await once(http, 'listening');
  const startUrl = 'http://127.0.0.1:' + http.address().port + '/';
  const { pages } = await crawlSite({ startUrl, scope: createScope('preview', { startUrl }) });
  assert.deepEqual(pages.map(page => new URL(page.url).pathname).sort(), ['/', '/a', '/b', '/c']);
});
