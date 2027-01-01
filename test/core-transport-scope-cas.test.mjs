import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, mkdir, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { brotliCompressSync, deflateSync, gzipSync } from 'node:zlib';
import { createCas, sha256 } from '../src/cas.mjs';
import { clusterPages, domSimHash, hammingDistance, urlRoutePattern } from '../src/cluster.mjs';
import { ConfigError, detectLocale, loadConfig, PRESETS } from '../src/config.mjs';
import { SITEMAP_CHILD_LIMIT, crawlSite, normalizeUrl, startPreviewServer } from '../src/crawl.mjs';
import { renderPages } from '../src/render.mjs';
import { assertAllowedUrl, assertRedirect, assertResolvedAddresses, createScope, isBlockedIp, isLoopbackIp } from '../src/scope.mjs';
import { isSensitiveRepoPath, redactSecrets } from '../src/secrets.mjs';
import { createAimdController, createTransport, fetchScoped, USER_AGENT } from '../src/transport.mjs';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'optbrew-core-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

async function server(t, handler) {
  const instance = http.createServer(handler);
  await new Promise((resolve, reject) => {
    instance.once('error', reject);
    instance.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise(resolve => {
    instance.close(resolve);
    instance.closeAllConnections();
  }));
  return instance.address().port;
}

const preview = createScope('preview');
const scopeError = { code: 'scope_rejected' };

test('config is strict, CLI overrides project fields, and only explicit preview can use a local target', async t => {
  const root = await fixture(t);
  const configPath = join(root, 'optbrew.config.json');
  const write = config => writeFile(configPath, JSON.stringify(config));
  await write({ url: 'https://example.kr', max_pages: 185, confirmed_facts: { founded: '1994' },
    goals: ['conversion'], exclude_paths: ['/private'] });
  const pulse = await loadConfig({ configPath, preset: 'pulse', cliOverrides: { maxPages: 45, timeoutMs: 40000 } });
  assert.deepEqual(pulse.engines, ['google', 'ai', 'naver']);
  assert.deepEqual(pulse.excludePaths, ['/private']);
  assert.equal(pulse.maxPages, 20);
  assert.equal(pulse.timeoutMs, 30000);
  assert.equal(PRESETS.preview.concurrency, 6);
  assert.equal((await loadConfig({ configPath, preset: 'ci' })).trustSharedJudgments, false);
  assert.equal((await loadConfig({ configPath, cliOverrides: { url: 'www.example.org' } })).url, 'https://www.example.org');
  await assert.rejects(loadConfig({ configPath, preset: 'preview' }), ConfigError);
  assert.equal((await loadConfig({ configPath, preset: 'preview', cliOverrides: { dir: root } })).targetClass, 'preview');
  assert.equal((await loadConfig({ configPath, preset: 'preview', cliOverrides: { url: 'http://localhost:3000' } })).url, 'http://localhost:3000');
  const invalid = [
    ...['localhost', 'LOCALHOST.', '127.0.0.1', '127.1', '[::1]', '[::ffff:7f00:1]', '192.168.1.1']
      .map(host => ({ url: 'http://' + host })),
    { proxy: 'http://example.com' }, { ['__proto__']: {} }, { confirmed_facts: { ceo: 'Someone' } },
    { confirmed_facts: { founded: 1994 } }, { engines: ['bing'] }, { questions: Array(21).fill('q') },
    { exclude_paths: ['private'] }, { max_pages: 0 }, { max_pages: '5' },
  ];
  for (const row of invalid) {
    await write({ url: 'https://example.com', ...row });
    await assert.rejects(loadConfig({ configPath }), { name: 'ConfigError', exitCode: 2 });
  }
  assert.equal(detectLocale({ url: 'https://example.kr', flagLang: 'en' }), 'en');
  assert.equal(detectLocale({ html: "<html lang='ko-KR'>English</html>" }), 'ko');
  assert.equal(detectLocale({ html: 'abcdefgh한글' }), 'ko');
  assert.equal(detectLocale({ html: '<script>한글한국</script>Hello' }), 'en');
});

test('Sitebrew config fills only unset values and filters facts and locales', async t => {
  const cwd = await realpath(await fixture(t));
  const info = join(cwd, '.sitebrew');
  const build = join(cwd, 'build');
  await mkdir(info);
  await mkdir(build);
  const handoff = { siteDir: './build', siteUrl: 'https://handoff.example/', locale: 'ko', locales: ['ko', 'en', 'ko', 'fr'],
    brandEntity: { name: ' Sitebrew Brand ', archetypePreset: 'local', extra: 'discard' },
    verifiedFacts: { phone: '02-000-0000', address: ' 1 Main Street ', founded: '1994', domain: 'handoff.example', extra: 'discard' },
    readyForAudit: true, truthGatePassed: true };
  await writeFile(join(info, 'project.json'), JSON.stringify({ handoff: { optbrew: handoff } }));
  const previewConfig = await loadConfig({ cwd, preset: 'preview' });
  assert.equal(previewConfig.dir, build);
  assert.equal(previewConfig.url, undefined);
  assert.equal(previewConfig.lang, 'ko');
  assert.deepEqual(previewConfig.confirmed_facts, { name: 'Sitebrew Brand', phone: '02-000-0000', address: '1 Main Street',
    founded: '1994', domain: 'handoff.example' });
  assert.deepEqual(previewConfig.sitebrewHandoff.locales, ['ko', 'en']);
  assert.deepEqual(previewConfig.sitebrewHandoff.brandEntity, { name: 'Sitebrew Brand', archetypePreset: 'local' });
  assert.deepEqual(previewConfig.sitebrewHandoff.warnings, []);
  for (const preset of ['audit', 'pulse', 'ci']) {
    const config = await loadConfig({ cwd, preset });
    assert.equal(config.url, handoff.siteUrl);
    assert.equal(config.dir, undefined);
  }
  const configPath = join(cwd, 'selected.json');
  await writeFile(configPath, JSON.stringify({ url: 'https://configured.example/', lang: 'en', confirmed_facts: { phone: 'override' } }));
  const configured = await loadConfig({ cwd, configPath });
  assert.equal(configured.url, 'https://configured.example/');
  assert.equal(configured.lang, 'en');
  assert.deepEqual(configured.confirmed_facts, { ...previewConfig.confirmed_facts, phone: 'override' });
  const overridden = await loadConfig({ cwd, configPath, cliOverrides: { url: 'https://explicit.example/', lang: 'ko' } });
  assert.equal(overridden.url, 'https://explicit.example/');
  assert.equal(overridden.lang, 'ko');
});

test('Sitebrew rejects unsafe fallback targets and directories, and respects explicit overrides', async t => {
  const cwd = await realpath(await fixture(t));
  const project = join(cwd, 'project');
  const info = join(project, '.sitebrew');
  const build = join(project, 'build');
  await mkdir(info, { recursive: true });
  await mkdir(build);
  const manifest = join(info, 'project.json');
  const write = optbrew => writeFile(manifest, JSON.stringify({ handoff: { optbrew } }));
  const previewArgs = { cwd, sitebrewPath: manifest, preset: 'preview' };
  const invalid = { name: 'ConfigError', exitCode: 2 };
  await symlink(cwd, join(project, 'outside'), process.platform === 'win32' ? 'junction' : 'dir');
  await symlink(build, join(project, 'inside'), process.platform === 'win32' ? 'junction' : 'dir');
  for (const siteDir of ['..', '..\\outside', cwd, 'outside/project/build', 'inside', 'missing',
    '//server/share', '\\\\server\\share', '\\\\?\\C:\\site', '\\\\.\\NUL', 'NUL.html', 'C:relative', 'build:stream', 42]) {
    await write({ siteDir });
    await assert.rejects(loadConfig(previewArgs), invalid, String(siteDir));
  }
  await write({ siteDir: '..' });
  assert.equal((await loadConfig({ ...previewArgs, cliOverrides: { dir: build } })).dir, build);
  const url = 'http://127.0.0.1:3000/';
  assert.equal((await loadConfig({ ...previewArgs, cliOverrides: { url } })).url, url);
  for (const siteUrl of ['http://127.1/', 'http://localhost/', 'file:///site', 'bare.example', 'https://user@example.com/', null]) {
    await write({ siteUrl });
    await assert.rejects(loadConfig({ ...previewArgs, preset: 'audit' }), invalid, String(siteUrl));
    assert.equal((await loadConfig({ ...previewArgs, preset: 'audit', cliOverrides: { url: 'explicit.example' } })).url,
      'https://explicit.example');
  }
  await write({ siteDir: build, locale: 'fr' });
  await assert.rejects(loadConfig(previewArgs), invalid);
  assert.equal((await loadConfig({ ...previewArgs, cliOverrides: { lang: 'en' } })).dir, build);
  const linked = join(cwd, 'linked');
  await symlink(project, linked, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(loadConfig({ ...previewArgs, sitebrewPath: linked }), invalid);
  await assert.rejects(loadConfig({ ...previewArgs, sitebrewPath: join(linked, '.sitebrew', 'project.json') }), invalid);
});

test('redaction covers each secret family and sensitive repo path segment', () => {
  const samples = [
    'sk-ant-api03-' + 'a'.repeat(40), 'sk-proj-' + 'b'.repeat(40), 'sk-' + 'c'.repeat(24),
    'ghp_' + 'x'.repeat(36), 'github_pat_' + 'y'.repeat(36), 'AKIA' + 'A'.repeat(16), 'AIza' + 'i'.repeat(34) + '-',
    'postgres://user:password@example.test/db', 'mongodb+srv://user:password@example.test/db',
    'eyJhbGciOiJSUzI1NiJ9.e30.c2ln', 'eyJhbGciOiJub25lIn0.e30.',
    '-----BEGIN RSA PRIVATE KEY-----\nfixture\n-----END RSA PRIVATE KEY-----',
    '123456-1234567',
  ];
  for (const sample of samples) assert.equal(redactSecrets('before ' + sample + ' after'), 'before [REDACTED] after');
  for (const path of ['.env', 'src/.env.test', 'src\\key.PEM', 'a.key', 'a.p12', 'a.pfx', 'SECRET/a', 'my-credentials.json']) {
    assert.equal(isSensitiveRepoPath(path), true);
  }
  assert.equal(isSensitiveRepoPath('src/environment.mjs'), false);
});

test('deny all specified CIDRs, including embedded IPv4, with strict loopback semantics', () => {
  const blocked = [
    '0.0.0.1', '10.0.0.1', '100.127.255.255', '127.255.1.1', '169.254.1.1', '172.31.0.1',
    '192.0.0.1', '192.0.2.1', '192.168.1.1', '198.19.1.1', '198.51.100.1', '203.0.113.1',
    '224.1.1.1', '255.255.255.255', '::', '::1', '::ffff:127.0.0.1', '::ffff:7f00:1',
    '64:ff9b::169.254.0.1', '64:ff9b:1::8.8.8.8', '2002:a9fe:0001::', 'fc00::1', 'fdff::1',
    'fe80::1', 'ff05::1', '100::b', '2001::1', '2001:2::1', '2001:db8::1', '2606::1%2', 'not an IP',
  ];
  for (const address of blocked) assert.equal(isBlockedIp(address), true, address);
  for (const address of ['8.8.8.8', '100.128.0.1', '2606:4700::1', '::ffff:808:808', '64:ff9b::8.8.8.8', '2002:808:808::']) {
    assert.equal(isBlockedIp(address), false, address);
  }
  assert.equal(isLoopbackIp('127.255.0.2'), true);
  assert.equal(isLoopbackIp('0:0:0:0:0:0:0:1'), true);
  assert.equal(isLoopbackIp('::ffff:127.0.0.1'), false);
});

test('public origins, competitor caps, preview host literals, and cross-plane redirects', () => {
  const prod = createScope('production', { targetUrl: 'http://example.test' });
  const competitor = createScope('competitor', { targetUrl: 'https://example.test', maxPages: 80, concurrency: 12 });
  assert.equal(assertAllowedUrl('https://www.example.test/ok', prod).hostname, 'www.example.test');
  assert.throws(() => assertAllowedUrl('https://example.test:444/', prod), scopeError);
  assert.throws(() => assertAllowedUrl('https://blog.example.test/', prod), scopeError);
  assert.throws(() => assertAllowedUrl('http://user@localhost/', preview), scopeError);
  for (const host of ['127.1', '127.0.0.2', 'localhost.', '[::ffff:127.0.0.1]', '[0:0:0:0:0:0:0:1]']) {
    assert.throws(() => assertAllowedUrl('http://' + host, preview), scopeError);
  }
  assert.throws(() => assertRedirect('http://localhost/', 'https://example.test/', preview), { code: 'cross_plane_redirect' });
  assert.throws(() => assertRedirect('http://example.test/', '//127.1/', prod), { code: 'cross_plane_redirect' });
  assert.throws(() => assertResolvedAddresses('http://localhost/', ['127.0.0.1'], preview, { transportKind: 'proxy' }), scopeError);
  assert.throws(() => assertResolvedAddresses('http://example.test/', ['8.8.8.8', '10.0.0.1'], prod), scopeError);
  assert.throws(() => assertResolvedAddresses('http://example.test/', [{ address: '8.8.8.8', family: 6 }], prod), scopeError);
  assert.equal(competitor.maxPages, 15);
  assert.equal(competitor.concurrency, 2);
  assert.throws(() => assertAllowedUrl('http://example.test/', competitor), scopeError);
});

test('direct lookup pins the vetted answer and every redirect revalidates all answers', async t => {
  let hits = 0;
  const port = await server(t, (req, res) => {
    hits++;
    assert.match(req.headers.host, /^localhost:/);
    if (req.url === '/redirect') res.writeHead(302, { Location: '/final' }).end();
    else if (req.url === '/escape') res.writeHead(302, { Location: 'http://example.test/' }).end();
    else if (req.url === '/big-headers') res.writeHead(200, { 'Content-Security-Policy': 'x'.repeat(20000) }).end('large');
    else res.end('pinned');
  });
  const origin = 'http://localhost:' + port;
  let resolutions = 0;
  const rebinding = async () => ++resolutions === 1 ? [{ address: '127.0.0.1', family: 4 }] :
    [{ address: '127.0.0.1', family: 4 }, { address: '8.8.8.8', family: 4 }];
  await assert.rejects(fetchScoped({ url: origin + '/redirect', scope: preview, resolve: rebinding }), scopeError);
  assert.equal(resolutions, 2);
  assert.equal(hits, 1);
  const resolve = async () => ['127.0.0.1'];
  const result = await fetchScoped({ url: origin + '/redirect', scope: preview, resolve });
  assert.equal(result.body.toString(), 'pinned');
  assert.deepEqual(result.redirect_chain, [{ from_url: origin + '/redirect', to_url: origin + '/final', status: 302 }]);
  await assert.rejects(fetchScoped({ url: origin + '/escape', scope: preview, resolve }), { code: 'cross_plane_redirect' });
  assert.equal((await fetchScoped({ url: origin + '/big-headers', scope: preview, resolve })).body.toString(), 'large');
  await assert.rejects(fetchScoped({ url: origin + '/redirect', scope: preview, resolve,
    transport: createTransport({ maxRedirects: 0 }) }), /redirect limit exceeded/);
});

test('proxy trust gate, literal pin in CONNECT, and preview hard refusal', async t => {
  let connect;
  const proxy = http.createServer();
  proxy.on('connect', (req, socket) => {
    connect = req.url;
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    socket.on('data', bytes => {
      assert.match(bytes.toString(), /Host: example.test/i);
      socket.end('HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok');
    });
  });
  await new Promise((resolve, reject) => { proxy.once('error', reject); proxy.listen(0, '127.0.0.1', resolve); });
  t.after(() => new Promise(resolve => proxy.close(resolve)));
  const proxyUrl = 'http://127.0.0.1:' + proxy.address().port;
  assert.throws(() => createTransport({ proxyUrl }), { code: 'proxy_untrusted' });
  const transport = createTransport({ proxyUrl, trustProxyEgress: true });
  await assert.rejects(fetchScoped({ url: 'http://127.0.0.1/', scope: preview, transport }), scopeError);
  const url = 'http://example.test/';
  const scope = createScope('production', { targetUrl: url });
  await assert.rejects(fetchScoped({ url, scope, transport, resolve: async () => ['8.8.8.8', '192.168.4.5'] }), scopeError);
  assert.equal(connect, undefined);
  const result = await fetchScoped({ url, scope, transport, resolve: async () => ['8.8.8.8'] });
  assert.equal(connect, '8.8.8.8:80');
  assert.equal(result.body.toString(), 'ok');
});

test('gzip, deflate, and br hash wire and decoded bytes and each enforces decoded limits', async t => {
  const algorithms = { gzip: gzipSync, deflate: deflateSync, br: brotliCompressSync };
  const text = Buffer.from('compressible text');
  const large = Buffer.alloc(5 * 1024 * 1024 + 1, 97);
  const port = await server(t, (req, res) => {
    assert.equal(req.headers['user-agent'], USER_AGENT);
    assert.equal(req.headers['accept-encoding'], 'gzip, deflate, br');
    const [, type, mode] = req.url.split('/');
    const bytes = mode === 'corrupt' ? Buffer.from('garbage') : algorithms[type](mode === 'bomb' ? large : text);
    res.writeHead(200, { 'Content-Encoding': type }).end(bytes);
  });
  for (const [type, encode] of Object.entries(algorithms)) {
    const url = 'http://127.0.0.1:' + port + '/' + type;
    const hit = await fetchScoped({ url: url + '/ok', scope: preview });
    assert.equal(hit.decoded_encoding, true);
    assert.deepEqual(hit.body, text);
    assert.equal(hit.wire_sha256, sha256(encode(text)));
    assert.equal(hit.decoded_sha256, sha256(text));
    await assert.rejects(fetchScoped({ url: url + '/bomb', scope: preview }), /response byte limit exceeded/);
    await assert.rejects(fetchScoped({ url: url + '/corrupt', scope: preview }), /response decompression failed/);
  }
});

test('cap declared and chunked wire lengths, support encoding chains and raw unsupported encoding', async t => {
  const body = Buffer.from('encoding chain');
  const encoded = brotliCompressSync(gzipSync(body));
  const port = await server(t, (req, res) => {
    if (req.url === '/declared') res.writeHead(200, { 'Content-Length': 129 }).end(Buffer.alloc(129));
    else if (req.url === '/chunked') { res.write(Buffer.alloc(65)); res.end(Buffer.alloc(64)); }
    else if (req.url === '/chain') res.writeHead(200, { 'Content-Encoding': 'GZip, identity, Br' }).end(encoded);
    else res.writeHead(200, { 'Content-Encoding': 'gzip, zstd' }).end(encoded);
  });
  const transport = createTransport({ maxBytes: 128 });
  const fetch = path => fetchScoped({ url: 'http://127.0.0.1:' + port + path, scope: preview, transport });
  await assert.rejects(fetch('/declared'), /response byte limit exceeded/);
  await assert.rejects(fetch('/chunked'), /response byte limit exceeded/);
  assert.deepEqual((await fetch('/chain')).body, body);
  const raw = await fetch('/raw');
  assert.deepEqual(raw.body, encoded);
  assert.equal(raw.capability, 'raw_response');
  assert.equal(raw.decoded_encoding, false);
  assert.equal(raw.decoded_sha256, raw.wire_sha256);
});

test('AIMD halves, caps numeric Retry-After, retries once, and grows after eight successes', async t => {
  let hits = 0;
  const port = await server(t, (req, res) => {
    if (req.url === '/always') res.writeHead(503).end();
    else if (++hits === 1) res.writeHead(429, { 'Retry-After': '12' }).end();
    else res.end('ok');
  });
  const sleeps = [];
  const aimd = createAimdController({ initial: 6, ceiling: 6, sleep: async ms => { sleeps.push(ms); } });
  const url = 'http://127.0.0.1:' + port;
  assert.equal((await fetchScoped({ url, scope: preview, aimd })).status, 200);
  assert.deepEqual(sleeps, [5000]);
  assert.equal(aimd.concurrency, 3);
  for (let index = 0; index < 7; index++) await fetchScoped({ url, scope: preview, aimd });
  assert.equal(aimd.concurrency, 4);
  assert.equal((await fetchScoped({ url: url + '/always', scope: preview, aimd })).status, 503);
  assert.deepEqual(sleeps, [5000, 0]);
  assert.equal(aimd.concurrency, 1);
});

test('CAS records exact paths, key escaping, TTL, integrity, separate modes, and fresh writes', async t => {
  const cacheDir = join(await fixture(t), '.optbrew');
  const cas = createCas({ cacheDir });
  const url = 'https://example.test/';
  const body = Buffer.from('record bytes');
  const decoded_sha256 = sha256(body);
  const options = { normalized_url: url, final_url: url, status: 200, headers: {}, redirect_chain: [],
    mode_class: 'production', wire_encoding: null, wire_sha256: decoded_sha256, body };
  assert.equal(await cas.getFetch(url, 'production'), null);
  const key = await cas.putFetch(options);
  assert.equal(key, sha256(url + '|production'));
  assert.equal(await readFile(join(cacheDir, '.gitignore'), 'utf8'), '*\n');
  assert.deepEqual(await readFile(join(cacheDir, 'objects', 'blobs', decoded_sha256 + '.bin')), body);
  const stored = JSON.parse(await readFile(join(cacheDir, 'objects', 'fetch', key + '.json'), 'utf8'));
  assert.equal(stored.ttl_sec, 900);
  assert.equal(stored.body, undefined);
  assert.equal(await cas.getFetch(url, 'competitor'), null);
  assert.deepEqual((await cas.getFetch(url, 'production')).body, body);
  assert.equal(await cas.getFetch(url, 'production', { fresh: true }), null);
  const render = { decoded_sha256, rendered_text: 'rendered' };
  await cas.putRender(render);
  assert.deepEqual(await cas.getRender(decoded_sha256), render);
  // Two addresses that serve one script shell draw different pages: each keeps its own drawn page.
  await cas.putRender({ decoded_sha256, url: url + 'a', rendered_text: 'page a' });
  await cas.putRender({ decoded_sha256, url: url + 'b', rendered_text: 'page b' });
  assert.equal((await cas.getRender(decoded_sha256, undefined, url + 'a')).rendered_text, 'page a');
  assert.equal((await cas.getRender(decoded_sha256, undefined, url + 'b')).rendered_text, 'page b');
  const judgment = { decoded_sha256, family_id: 'a|b', eval_version: '1.0.0', model_id: 'c',
    prompt_hash: 'p', site_chrome_hash: 'q', slice_hash: 'r' };
  const judgeKey = await cas.putJudgment(judgment);
  assert.equal(judgeKey, sha256(decoded_sha256 + '|a\\|b|1.0.0|c|p|q|r'));
  assert.deepEqual(await cas.getJudgment(judgeKey), judgment);
  const id = await cas.putRun({ target_url: url, mode: 'audit', fetch_keys: [key], render_hashes: [decoded_sha256], judgment_keys: [judgeKey] });
  assert.equal((await cas.getRun(id)).target_url, url);
  const fresh = createCas({ cacheDir, fresh: true });
  assert.equal(await fresh.getRun(id), null);
  assert.equal(await fresh.getRender(decoded_sha256), null);
  assert.equal(await fresh.getJudgment(judgeKey), null);
  await fresh.putFetch({ ...options, body: Buffer.from('updated') });
  assert.equal((await cas.getFetch(url, 'production')).body.toString(), 'updated');
  await cas.putFetch({ ...options, fetched_at: '2000-01-01T00:00:00.000Z' });
  assert.equal(await cas.getFetch(url, 'production'), null);
  await cas.putFetch(options);
  await writeFile(join(cacheDir, 'objects', 'blobs', decoded_sha256 + '.bin'), 'corrupt');
  assert.equal(await cas.getFetch(url, 'production'), null);
});

test('preview server resolves routes, supports HTML-only fallback, and rejects traversal and symlink escape', async t => {
  const fixtureDir = await fixture(t);
  const dir = join(fixtureDir, 'site');
  await mkdir(join(dir, 'foo'), { recursive: true });
  await mkdir(join(dir, 'bar'));
  await Promise.all([
    writeFile(join(dir, 'foo.html'), 'extension wins'),
    writeFile(join(dir, 'foo', 'index.html'), 'index'),
    writeFile(join(dir, 'bar', 'index.html'), 'bar/index'),
    writeFile(join(dir, '200.html'), 'fallback'),
    writeFile(join(dir, 'plain'), 'exact'),
    writeFile(join(dir, 'plain.html'), 'extension'),
    writeFile(join(fixtureDir, 'private.txt'), 'private'),
  ]);
  let linked = true;
  try { await symlink(fixtureDir, join(dir, 'outside'), process.platform === 'win32' ? 'junction' : 'dir'); }
  catch (error) {
    if (!['EPERM', 'EACCES'].includes(error.code)) throw error;
    linked = false;
    t.diagnostic('symlink creation unavailable: ' + error.code);
  }
  const staticServer = await startPreviewServer({ dir, spaFallback: true });
  t.after(staticServer.close);
  const get = (path, headers = {}) => new Promise((resolve, reject) => {
    const req = http.get({ hostname: '127.0.0.1', port: staticServer.port, path, agent: false, headers }, async res => {
      try { const chunks = []; for await (const chunk of res) chunks.push(chunk);
        resolve([res.statusCode, Buffer.concat(chunks).toString(), res.headers['content-type']]);
      } catch (error) { reject(error); }
    });
    req.once('error', reject);
  });
  assert.deepEqual(await get('/foo'), [200, 'extension wins', 'text/html; charset=utf-8']);
  assert.equal((await get('/foo/'))[1], 'index');
  assert.equal((await get('/bar'))[1], 'bar/index');
  assert.equal((await get('/plain'))[1], 'exact');
  assert.equal((await get('/missing'))[0], 404);
  assert.equal((await get('/missing', { accept: 'text/html' }))[1], 'fallback');
  for (const path of ['/../private.txt', '/%2e%2e/private.txt', '/%2e%2e%2fprivate.txt', '/..%5cprivate.txt']) {
    assert.equal((await get(path))[0], 403);
  }
  if (linked) {
    assert.equal((await get('/outside/private.txt'))[0], 403);
    assert.equal((await get('/outside/missing', { accept: 'text/html' }))[0], 403);
  }
  await staticServer.close();
  await staticServer.close();
});

test('crawl prioritizes robots sitemaps, caps children and depth, and reuses CAS unless fresh', async t => {
  const calls = [];
  const port = await server(t, (req, res) => {
    calls.push(req.url);
    if (req.url === '/robots.txt') res.end('User-agent: *\nDisallow: /blocked*\nAllow: /blocked-ok$\nSitemap: /listed.xml');
    else if (req.url === '/listed.xml') {
      res.end('<sitemapindex>' + Array.from({ length: SITEMAP_CHILD_LIMIT + 3 }, (_, i) => '<sitemap><loc>/child' + i + '.xml</loc></sitemap>').join('') + '</sitemapindex>');
    } else if (/^\/child\d+\.xml$/.test(req.url)) res.end('<urlset><url><loc>/seed?a=1&amp;b=2</loc></url></urlset>');
    else if (req.url === '/sitemap.xml') res.end('<urlset><url><loc>/alias</loc></url></urlset>');
    else if (req.url === '/alias') res.writeHead(302, { Location: '/seed?b=2&a=1' }).end();
    else {
      const links = {
        '/': '<a data-href="/ignored" href="/level1?utm_term=drop">level</a><a href="/blocked">blocked</a>' +
          '<a href="/blocked-ok">allowed</a><a href="/admin/panel">admin</a><script>"<a href=/script>"</script>',
        '/level1': '<a href="/level2">two</a>', '/level2': '<a href="/level3">three</a>',
        '/level3': '<a href="/level4">four</a>',
      };
      res.writeHead(200, { 'Content-Type': 'text/html' }).end(links[req.url] ?? '<main>Page</main>');
    }
  });
  const cas = createCas({ cacheDir: await fixture(t) });
  const startUrl = 'http://127.0.0.1:' + port;
  const options = { startUrl, scope: preview, obeyRobots: true, cas, excludePaths: ['/admin'] };
  const first = await crawlSite(options);
  assert.deepEqual(calls.slice(0, 3), ['/robots.txt', '/', '/listed.xml']);
  assert.equal(calls.filter(path => /^\/child/.test(path)).length, SITEMAP_CHILD_LIMIT);
  assert.equal(first.sitemaps.length, SITEMAP_CHILD_LIMIT + 2);
  assert.deepEqual(first.pages.map(page => page.url.replace(startUrl, '')),
    ['/', '/seed?a=1&b=2', '/level1', '/blocked-ok', '/level2', '/level3'], JSON.stringify(first.skipped));
  assert.equal(first.discoveredCount, 9);
  assert.equal(calls.includes('/level4') || calls.includes('/script') || calls.includes('/ignored'), false);
  assert.deepEqual(first.skipped.map(item => item.reason).sort(), ['excluded_path', 'robots_disallowed']);
  const hitCount = calls.length;
  const second = await crawlSite(options);
  assert.equal(calls.length, hitCount);
  assert.equal(second.pages.every(page => page.cache_hit), true);
  const third = await crawlSite({ ...options, fresh: true });
  assert.equal(calls.length, 2 * hitCount);
  assert.equal(third.pages.some(page => page.cache_hit), false);
  assert.equal(normalizeUrl('foo/?z=2&gclid=gone&a=1#hash', startUrl), startUrl + '/foo/?a=1&z=2');
});

test('competitor crawl checks robots wildcard rules before the seed and on redirect targets', async () => {
  const targetUrl = 'https://example.test/';
  const seen = [];
  const live = Buffer.from('<a href="/redirect">test</a>');
  const transport = { ...createTransport(), async request(url) {
    seen.push(url.pathname);
    if (url.pathname === '/robots.txt') return {
      status: 200, headers: {}, body: Buffer.from('User-agent: *\nDisallow: /private\nUser-agent: optbrew\nAllow: /'),
    };
    if (url.pathname === '/redirect') return { status: 302, headers: { location: '/private' } };
    if (url.pathname === '/sitemap.xml') return { status: 404, headers: {}, body: Buffer.alloc(0) };
    return { status: 200, headers: { 'content-type': 'text/html' }, body: live };
  } };
  const scope = createScope('competitor', { targetUrl });
  const report = await crawlSite({ startUrl: targetUrl, scope, transport, obeyRobots: false, resolve: async () => ['8.8.4.4'] });
  assert.deepEqual(seen, ['/robots.txt', '/', '/sitemap.xml', '/redirect']);
  assert.equal(report.skipped[0].reason, 'robots_disallowed');
});

test('64-bit DOM SimHash clusters by route or structure and ignores inert tags and content', () => {
  const html = '<header><nav></nav></header><main><article class="entry"><p>hello</p></article></main>';
  const same = '<!--<nav>--><script>"<form>"</script>' + html.replace('hello', 'different content');
  assert.equal(typeof domSimHash(html), 'bigint');
  assert.equal(domSimHash(html), domSimHash(same));
  assert.equal(hammingDistance(0n, 0xffff_ffff_ffff_ffffn), 64);
  assert.equal(urlRoutePattern('/blog/amazing-post/2026-12-08/123/'), '/blog/:slug/:id/:id/');
  assert.equal(urlRoutePattern('/care-plans/550e8400-e29b-41d4-a716-446655440000'), '/care-plans/:id');
  const other = '<form><label>Email</label><input><select><option>Choice</option></select></form>';
  assert(hammingDistance(domSimHash(html), domSimHash(other)) > 6);
  const pages = [
    { url: 'https://example.test/blog/amazing-post', html },
    { url: 'https://example.test/blog/other-post', html: other },
    { url: 'https://example.test/news', html: same },
    { url: 'https://example.test/elsewhere', html: '<aside><video><source></video></aside>' },
  ];
  const clusters = clusterPages(pages);
  assert.deepEqual(clusters.map(cluster => cluster.count), [3, 1]);
  assert.match(clusters[0].template_id, /^c[0-9a-f]{8}$/);
  assert.equal(clusters[0].exemplar_url, pages[0].url);
  assert.equal(domSimHash('<main>'.repeat(200) + '<nav>'), domSimHash('<main>'.repeat(200) + '<aside>'));
});

test('missing Chrome degrades cleanly on platforms without a standard installed executable', async t => {
  const root = await fixture(t);
  const env = { OPTBREW_CHROME_PATH: join(root, 'missing-chrome'), PATH: '',
    ProgramFiles: root, 'ProgramFiles(x86)': root, LOCALAPPDATA: root };
  const result = await renderPages({ pages: [], env });
  if (result.available) return t.skip('standard Chrome/Edge installation present');
  assert.deepEqual(result, { available: false, reason: 'chrome_not_found', rendered: [], lab_cwv: null });
});

test('loadConfig resolves zero-config Sitebrew out/ and .sitebrew/static-preview/ dirs, validates links, and sets repoDir fallback', async t => {
  const root = await realpath(await fixture(t));
  const otherCwd = join(root, 'other-cwd');
  const project = join(root, 'sitebrew-project');
  const staticPreview = join(project, '.sitebrew', 'static-preview');
  await mkdir(otherCwd, { recursive: true });
  await mkdir(staticPreview, { recursive: true });
  await writeFile(join(staticPreview, 'index.html'), '<html><body><h1>Static</h1></body></html>');
  await writeFile(join(project, '.sitebrew', 'project.json'), JSON.stringify({
    handoff: { optbrew: { siteDir: '.', locale: 'ko', routes: ['/'] } },
  }));

  const unbuilt = await loadConfig({ cwd: otherCwd, preset: 'preview', cliOverrides: { dir: project } });
  assert.equal(unbuilt.dir, staticPreview);
  assert.equal(unbuilt.repoDir, project);

  const explicitNoRepo = await loadConfig({ cwd: otherCwd, preset: 'preview', cliOverrides: { dir: project, noRepo: true } });
  assert.equal(explicitNoRepo.dir, staticPreview);
  assert.equal(explicitNoRepo.repoDir, null);

  const explicitRepo = await loadConfig({ cwd: otherCwd, repoDir: otherCwd, preset: 'preview', cliOverrides: { dir: project } });
  assert.equal(explicitRepo.repoDir, otherCwd);

  const outDir = join(project, 'out');
  await mkdir(outDir, { recursive: true });
  await writeFile(join(outDir, 'index.html'), '<html><body><h1>Built</h1></body></html>');
  const built = await loadConfig({ cwd: otherCwd, preset: 'preview', cliOverrides: { dir: project } });
  assert.equal(built.dir, outDir);

  // Reject symlinked out/ directory.
  const outside = join(root, 'outside');
  await mkdir(outside, { recursive: true });
  await writeFile(join(outside, 'index.html'), '<html>outside</html>');
  const linkedProject = join(root, 'linked-project');
  await mkdir(linkedProject, { recursive: true });
  let linked = true;
  try { await symlink(outside, join(linkedProject, 'out'), process.platform === 'win32' ? 'junction' : 'dir'); }
  catch (error) { if (!['EPERM', 'EACCES'].includes(error.code)) throw error; linked = false; }
  if (linked) {
    await assert.rejects(loadConfig({ cwd: otherCwd, preset: 'preview', cliOverrides: { dir: linkedProject } }), ConfigError);
  }
});
