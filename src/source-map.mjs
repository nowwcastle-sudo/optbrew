import { cliCommand } from './cli-name.mjs';
import { closeSync, fstatSync, openSync, readSync, readdirSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { CHECK_CATALOG } from './checks/index.mjs';
import { runFactsSieve } from './checks/facts-sieve.mjs';
import { pageUrl, safeUrl } from './checks/crawl-index.mjs';
import { createScope } from './scope.mjs';
import { isSensitiveRepoPath, redactSecrets } from './secrets.mjs';

const ignored = new Set(['.git', 'node_modules', '.next', 'dist', 'build', 'out', 'coverage', '.optbrew', '.sitebrew', '.agents', '.claude', '.agent', '.cursor', '.opencode', '.pi', 'tests', 'test', '__tests__']);
const maxFile = 512 * 1024;
const edge = /(?:^|\/)(?:next\.config\.[^/]+|vercel\.json|netlify\.toml|_headers|_redirects|middleware\.[^/]+|nginx[^/]*\.conf)$/i;
const global = /(?:^|\/)(?:(?:layout|_document|_app|next\.config|astro\.config|nuxt\.config|svelte\.config)\.[^/]+|site-model\.json|app\.html|index\.html)$/i;
const templates = /(?:^|\/)(?:pages|app|routes|components|templates|design)(?:\/|$)/i;
const content = /(?:^|\/)content\/|\.(?:mdx?|html?)$/i;
const stop = new Set(['home', 'index', 'default', 'true', 'false', 'undefined', 'description', 'canonical', 'javascript', 'localhost']);
const usablePath = path => !/[\u0000-\u001f\u007f]/.test(path) &&
  !isSensitiveRepoPath(path) && !path.split('/').some(part => ignored.has(part.toLowerCase()));

function* repoFiles(root) {
  const folders = [root];
  while (folders.length) {
    const folder = folders.pop();
    let entries;
    try { entries = readdirSync(folder, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (!entry.isDirectory() && !entry.isFile()) continue; // Skip links, junctions, and special files.
      const path = join(folder, entry.name);
      const name = relative(root, path).split(sep).join('/');
      if (!usablePath(name)) continue;
      let real;
      try { real = realpathSync(path); } catch { continue; }
      const actual = relative(root, real);
      if (!actual || actual === '..' || actual.startsWith('..' + sep) || isAbsolute(actual) ||
        !usablePath(actual.split(sep).join('/'))) continue;
      if (entry.isDirectory()) { folders.push(real); continue; }
      let fd;
      try {
        fd = openSync(real, 'r');
        const stat = fstatSync(fd);
        if (!stat.isFile() || stat.size === 0 || stat.size > maxFile) continue;
        const buffer = Buffer.alloc(stat.size);
        const used = readSync(fd, buffer, 0, buffer.length, 0);
        const text = buffer.subarray(0, used).toString('utf8');
        if (!text.includes('\0')) yield { path: name, text };
      } catch {} finally { if (fd !== undefined) closeSync(fd); }
    }
  }
}

function topology(cluster, related, pages) {
  const header = cluster.check_id === 'redirect-chain-clean' || cluster.source === 'header' ||
    [cluster.evidence].flat().some(row => row?.source === 'header' || row?.header === 'x-robots-tag');
  if (header) return 'edge_or_external';
  const urls = new Set(related.flatMap(row => row.affected_urls ?? []));
  const pageCount = new Set(pages.map(page => page.normalized_url ?? pageUrl(page)).filter(Boolean)).size;
  if (pageCount && urls.size / pageCount >= 0.8) return 'global';
  if (urls.size <= 1 || (cluster.affected_urls?.length === 1 && related.length > 1)) return 'page';
  return 'template';
}

function defectTokens(cluster) {
  const tokens = new Set();
  const evidence = cluster.evidence ?? [];
  const stack = [[cluster.tokens ?? [], true], [cluster.defect_tokens ?? [], true], [evidence, false]];
  if (cluster.check_id === 'index-meta-noindex') tokens.add('noindex');
  if (cluster.check_id === 'redirect-chain-clean') tokens.add('redirects');
  while (stack.length) {
    const [value, use] = stack.pop();
    if (Array.isArray(value)) for (const child of value) stack.push([child, use]);
    else if (value && typeof value === 'object') for (const [key, child] of Object.entries(value)) {
      stack.push([child, /^(?:title|description|canonical|href|observed|claimed|telephone|phone|address|token|value|quote)$/i.test(key)]);
    } else if (use && typeof value === 'string') {
      const clean = value.trim().toLowerCase();
      if (clean.length >= 8 && clean.length <= 300 && !stop.has(clean)) tokens.add(clean);
      const url = safeUrl(clean);
      if (url?.pathname.length >= 8) tokens.add(url.pathname);
    }
  }
  return [...tokens].sort((a, b) => b.length - a.length).slice(0, 30);
}

function routeParts(cluster) {
  return new Set([cluster.pattern, ...(cluster.affected_urls ?? []).map(url => safeUrl(url)?.pathname)].filter(Boolean)
    .flatMap(path => path.toLowerCase().split('/').filter(part => part.length >= 2 && !part.startsWith(':') && !stop.has(part))));
}

function rankFile(file, search) {
  const { layer, parts, tokens } = search;
  if (layer === 'edge_or_external' && !edge.test(file.path)) return null;
  const filePath = file.path.toLowerCase();
  // A route part keeps its extension (contact.html); match it whole, or by its name without the extension.
  const segments = filePath.split(/[/.]/);
  const route = [...parts].some(part => segments.includes(part) || segments.includes(part.replace(/\.[a-z0-9]{1,5}$/, '')) ||
    filePath === part || filePath.endsWith('/' + part));
  const weight = layer === 'edge_or_external' ? 10 : layer === 'global' ? global.test(filePath) ? 10 : 0 :
    layer === 'template' ? (templates.test(filePath) ? 5 : 0) + (route ? 4 : 0) :
      route ? content.test(filePath) || templates.test(filePath) ? 10 : 5 : 0;
  const offsets = tokens.map(token => file.lower.indexOf(token)).filter(index => index >= 0);
  if (!weight && !offsets.length) return null;
  const first = offsets.length ? Math.min(...offsets) : 0;
  const line = file.text.slice(0, first).split('\n').length;
  return { path: file.path, line, rank: weight + offsets.length * 3, literal: offsets.length > 0, topology: weight > 0 };
}

const allowedLenses = new Set(['technical', 'naver', 'ai', 'schema', 'cwv', 'links', 'facts', 'conversion']);

export function buildVerifyCmd(options = {}) {
  const cmd = verifyCmd(options);
  return cliCommand() === 'optbrew' ? cmd : cmd.replace(/^optbrew /, cliCommand() + ' ');
}

function verifyCmd({ targetClass, targetUrl, dir, cwd, repoDir, lens, staticPreview } = {}) {
  const chosen = allowedLenses.has(lens) ? lens : 'technical';
  if (targetClass === 'preview') {
    if (dir && cwd) {
      const rel = relative(cwd, dir).split(sep).join('/') || '.';
      if (rel === '.' || (/^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/.test(rel) && !rel.split('/').some(part => part === '.' || part === '..'))) {
        return 'optbrew preview --dir ' + rel + (staticPreview ? ' --static-preview' : '') + ' --only ' + chosen;
      }
    }
    if (staticPreview) return 'optbrew preview --dir <approved-build-folder> --static-preview --only ' + chosen;
    const parsed = safeUrl(targetUrl);
    if (parsed && parsed.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)) {
      return 'optbrew preview ' + parsed.origin + ' --only ' + chosen;
    }
    return 'optbrew preview http://localhost:3000 --only ' + chosen;
  }
  if (repoDir) return 'optbrew preview http://localhost:3000 --only ' + chosen;
  // Name the audited site so the command runs as printed; only a plain https address is safe to paste into a shell.
  const site = safeUrl(targetUrl);
  const address = site && site.protocol === 'https:' && !site.username && !site.password && /^[A-Za-z0-9.-]+$/.test(site.hostname) ?
    site.origin + (/^\/[A-Za-z0-9._~\/-]*$/.test(site.pathname) ? site.pathname : '/') : null;
  return 'optbrew audit ' + (address ? address + ' ' : '') + '--only ' + chosen;
}

export function enrichSourceMap({ repoDir, clusters = [], pages = [], config = {}, includeSnippets = false } = {}) {
  if (!repoDir) return { clusters, suggested_config: null };
  const root = realpathSync(repoDir);
  const groups = new Map();
  for (const cluster of clusters) {
    if (!groups.has(cluster.check_id)) groups.set(cluster.check_id, []);
    groups.get(cluster.check_id).push(cluster);
  }
  const searches = clusters.map(cluster => ({ cluster, layer: topology(cluster, groups.get(cluster.check_id), pages),
    parts: routeParts(cluster), tokens: defectTokens(cluster), candidates: [] }));
  if (searches.length) for (const file of repoFiles(root)) {
    file.lower = file.text.toLowerCase();
    for (const search of searches) {
      const candidate = rankFile(file, search);
      if (!candidate) continue;
      search.candidates.push(candidate);
      search.candidates.sort((a, b) => b.rank - a.rank || a.path.localeCompare(b.path));
      if (search.candidates.length > 4) search.candidates.pop();
      if (includeSnippets && search.candidates.includes(candidate) && !/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(file.text)) {
        candidate.snippet = redactSecrets(file.text.split(/\r?\n/)[candidate.line - 1] ?? '').trim().slice(0, 240);
      }
    }
  }
  const enriched = searches.map(({ cluster, layer, candidates }) => {
    const exact = candidates.filter(candidate => candidate.literal && candidate.topology);
    const candidate_files = candidates.slice(0, 3).map(({ rank, literal, topology, ...item }) => ({
      ...item, confidence: exact.length === 1 && item.path === exact[0].path ? 'exact' : 'candidate',
    }));
    const lens = CHECK_CATALOG[cluster.check_id]?.lenses[0] ?? 'technical';
    return { ...cluster, fix_spec: { layer, candidate_files, confidence: candidate_files[0]?.confidence ?? 'runtime_or_cms',
      verify_cmd: buildVerifyCmd({ targetClass: config.targetClass, targetUrl: config.url, dir: config.dir,
        cwd: config.cwd, repoDir, lens, staticPreview: config.staticPreview }) } };
  });
  let suggested_config = null;
  const names = readdirSync(root);
  if (!names.some(name => (process.platform === 'win32' ? name.toLowerCase() : name) === 'optbrew.config.json')) {
    const facts = config.inferredFacts ?? runFactsSieve({ pages, config }).inferred_summary;
    let url = safeUrl(config.url ?? (pages[0] && pageUrl(pages[0])));
    if (url) {
      try { createScope('production', { targetUrl: url }); }
      catch { url = null; }
    }
    suggested_config = {
      ...(url ? { url: url.href } : {}),
      inferred_facts: Object.fromEntries(Object.entries(facts).map(([key, value]) => [key, redactSecrets(value)])),
      questions: config.lang === 'ko' ? ['어떤 서비스를 제공하나요?', '위치와 문의 방법은 무엇인가요?'] :
        ['What services are available?', 'Where is the organization and how can I contact it?'],
    };
  }
  return { clusters: enriched, suggested_config };
}
