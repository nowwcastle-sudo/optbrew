import { randomBytes } from 'node:crypto';
import { sha256 } from './cas.mjs';
import { clusterPages } from './cluster.mjs';
import { VERSION } from './config.mjs';
import { extractAiMarkdown, visibleText } from './html.mjs';
import { isHtml, pageUrl } from './checks/crawl-index.mjs';

export const EVALUATION_UNITS = Object.freeze(['answer_clarity', 'claim_support', 'freshness_truth', 'source_transparency']);
// Each unit says what counts as a problem. A fail or partial must name a concrete problem the page itself shows;
// doubt, or having no outside source to check against, is never a problem by itself.
const rubric = [
  'answer_clarity: The page directly and clearly answers the relevant user question.',
  '  pass: the answer is stated in plain words. partial: the answer is there but hard to find, vague or only implied.',
  '  fail: the page is about a question and does not answer it.',
  'claim_support: Material claims have concrete supporting evidence.',
  '  pass: claims such as numbers, results, rankings or credentials come with concrete support on the page',
  '  (figures, names, dates, sources), or the page makes no such claim. partial or fail: name the claim that has none.',
  'freshness_truth: Date-sensitive claims are current and consistent with confirmed facts.',
  '  Judge only from the page text, today\'s date and the owner\'s confirmed facts. It is a problem only when',
  '  (date_passed) the page presents something as current or upcoming whose date is before today,',
  '  (contradicts_site) it contradicts another statement on these pages, or',
  '  (contradicts_owner_fact) it contradicts a confirmed fact from the owner.',
  '  A date that is today or later passes. Having no source to check a statement against is not a problem: pass.',
  '  For fail or partial set "basis" to date_passed, contradicts_site or contradicts_owner_fact and name in the',
  '  reason the date or the statement it conflicts with.',
  'source_transparency: Publication, authorship, and evidence sources are identifiable.',
  '  pass: the publisher (business name, author or contact) is identifiable. partial: it is, but a dated article or',
  '  claim lacks its date, author or source. fail: nobody can tell who publishes the page.',
  'For every unit: give fail or partial only for a concrete problem you can point to in the page; otherwise pass.',
  'If the main content has not loaded (only a loading notice where it should be), answer unknown for every unit.',
  'Images are not shown to you: a photo or file the text mentions is not missing just because you cannot see it.',
].join('\n');
export const FRESHNESS_BASES = Object.freeze(['date_passed', 'contradicts_site', 'contradicts_owner_fact']);
const maxBytes = 24576;
const digest = /^[a-f0-9]{64}$/;
const status = new Set(['pass', 'fail', 'partial', 'unknown']);
const identityFields = ['decoded_sha256', 'family_id', 'eval_version', 'model_id', 'prompt_hash', 'site_chrome_hash', 'slice_hash'];
const normalize = value => value.replace(/\s+/gu, ' ').trim();
const keyFor = identity => sha256(identityFields.map(field =>
  String(identity[field]).replace(/\\/g, '\\\\').replace(/\|/g, '\\|')).join('|'));

// The AI reads the page as Markdown (see extractAiMarkdown), so it may quote a line with its "# " or "- " marker,
// emphasis or link syntax. Those marks are ours, not the page's: take them off before looking for the quote.
export function plainQuote(quote) {
  return normalize(String(quote).split('\n').map(line => line
    .replace(/^\s{0,3}(?:#{1,6}\s+|[-*+]\s+|>\s?|\d{1,3}[.)]\s+)/u, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/gu, '$1').replace(/\*\*|__|`/gu, '')).join('\n'));
}

// A quote must be text of this page: either its visible text or the text we sent the AI (built from the same page,
// rendered text included). A quote found in neither was made up, and the verdict becomes unknown.
function verify(entry, page, text, sent = '') {
  if (!entry || !status.has(entry.verdict)) return { status: 'unknown', reason: 'judgment_missing' };
  if (entry.verdict === 'unknown') return { status: 'unknown', reason: entry.reason || 'judge_unknown' };
  const raw = typeof entry.quote === 'string' ? normalize(entry.quote) : '';
  const plain = raw && plainQuote(entry.quote);
  const found = [raw, plain].find(candidate => candidate && (text.includes(candidate) || sent.includes(candidate)));
  if (!digest.test(page.decoded_sha256 ?? '') || entry.evidence_sha256 !== page.decoded_sha256 || !found) {
    return { status: 'unknown', reason: 'quote_mismatch' };
  }
  entry = { ...entry, quote: plain || found };
  // A freshness problem must say what makes the text outdated or wrong. A partial without one of the three bases
  // names nothing concrete and is not a problem. A fail without one is kept in view as "not determined", with the
  // model's reason, so a real outdated notice is never turned into a pass.
  if (entry.unit_id === 'freshness_truth' && (entry.verdict === 'fail' || entry.verdict === 'partial') &&
    !FRESHNESS_BASES.includes(entry.basis)) {
    return { status: entry.verdict === 'fail' ? 'unknown' : 'pass', quote: entry.quote,
      reason: entry.verdict === 'fail' ? entry.reason ?? null : null, evidence_sha256: entry.evidence_sha256, basis_missing: true };
  }
  return { status: entry.verdict, ...(entry.basis && FRESHNESS_BASES.includes(entry.basis) ? { basis: entry.basis } : {}), quote: entry.quote, reason: entry.reason ?? null, evidence_sha256: entry.evidence_sha256 };
}

function identityFor(queue, page) {
  return { decoded_sha256: page.decoded_sha256, family_id: queue.family_id, eval_version: queue.eval_version,
    model_id: queue.model_id, prompt_hash: queue.prompt_hash, site_chrome_hash: queue.site_chrome_hash, slice_hash: queue.slice_hash };
}

function clusterLookup(clusters) {
  const lookup = new Map();
  for (const cluster of clusters) {
    const id = cluster.cluster_id ?? cluster.template_id;
    for (const page of cluster.pages ?? []) lookup.set(typeof page === 'string' ? page : pageUrl(page), id);
    if (cluster.exemplar_url) lookup.set(cluster.exemplar_url, id);
  }
  return lookup;
}

function delimited(body, nonce) {
  const start = '<OB_PAGE_' + nonce + '>\n';
  const end = '\n</OB_PAGE_' + nonce + '>';
  const budget = maxBytes - Buffer.byteLength(start + end);
  const bytes = Buffer.from(body);
  const text = new TextDecoder().decode(bytes.subarray(0, budget), { stream: true });
  return start + text + end;
}

const BATCH_PAGES = 3;
const localDate = () => new Date().toLocaleDateString('sv-SE');

// Text a browser drew for a page, when it is fuller than the fetched HTML (a page that fills itself in with script).
function renderedTextFor(rendered) {
  const map = new Map();
  for (const row of rendered?.rendered ?? []) if (row?.url && row.rendered_text?.trim()) map.set(row.url, row.rendered_text.trim());
  return map;
}

export async function buildJudgeQueue({
  pages = [], clusters, anomalies = [], siteChrome = new Set(), site_chrome_hash, rendered,
  config = {}, judgeMode = config.judge ?? 'none', cas,
} = {}) {
  const html = pages.filter(isHtml);
  const renderedTexts = renderedTextFor(rendered);
  const suppliedClusters = clusters ?? clusterPages(html);
  const membership = clusterLookup(suppliedClusters);
  const exemplars = new Set(suppliedClusters.map(cluster => cluster.exemplar_url));
  const thin = new Set(anomalies.filter(row => row.reason === 'thin_page').map(row => row.url ?? row.normalized_url));
  const flagged = new Set(anomalies.filter(row => row.reason !== 'thin_page').map(row => row.url ?? row.normalized_url));
  const facts = Object.fromEntries(Object.entries(config.confirmed_facts ?? {}).sort(([a], [b]) => a.localeCompare(b)));
  const context = { confirmed_facts: facts, questions: config.questions ?? [] };
  const queue = {
    schema_version: VERSION, eval_version: config.evalVersion ?? VERSION, judge_mode: judgeMode,
    family_id: config.familyId ?? 'optbrew-semantic', model_id: config.modelId ?? 'agent',
    prompt_hash: sha256(rubric), site_chrome_hash: site_chrome_hash ?? sha256([...siteChrome].sort().join('\n')),
    slice_hash: sha256(JSON.stringify(context)), rubric, today: config.today ?? localDate(), ...context, batches: [], skipped: [], cached: [],
  };
  const skipCache = config.disableJudgeCache || config.fresh || config.preset === 'ci' || config.trustSharedJudgments === false;
  let batch;
  let used = 0;
  function nextBatch(body) {
    let nonce;
    do { nonce = randomBytes(8).toString('hex'); } while (body.includes('OB_PAGE_' + nonce));
    batch = { batch_id: 'b' + String(queue.batches.length + 1).padStart(2, '0'), nonce, pages: [] };
    queue.batches.push(batch);
    used = 0;
  }
  const skipReason = (page, url = pageUrl(page)) => {
    return judgeMode === 'none' ? 'judge_disabled' : thin.has(url) ? 'thin_page' :
      judgeMode === 'cluster' && !exemplars.has(url) && !flagged.has(url) ? 'skipped_by_cluster' :
        !digest.test(page.decoded_sha256 ?? '') ? 'evidence_unavailable' : null;
  };
  // Spread the pages evenly over the fewest batches of at most three (5 pages: 3 + 2, 7 pages: 3 + 2 + 2). The AI
  // review runs batches side by side and a batch's wait grows with its pages, so small, even batches finish together.
  // Pages reused from the cache only make a batch smaller.
  const candidates = html.filter(page => !skipReason(page)).length;
  const perBatch = candidates ? Math.ceil(candidates / Math.ceil(candidates / BATCH_PAGES)) : BATCH_PAGES;
  for (const page of html) {
    const url = pageUrl(page);
    const cluster_id = page.cluster_id ?? page.template_id ?? membership.get(url) ?? null;
    const reason = skipReason(page, url);
    if (reason) { queue.skipped.push({ url, cluster_id, status: 'unknown', reason }); continue; }
    const identity = identityFor(queue, page);
    const composite_key = cas?.judgmentKey?.(identity) ?? keyFor(identity);
    let units = [...EVALUATION_UNITS];
    if (!skipCache && cas?.getJudgment) {
      const cached = await cas.getJudgment(composite_key);
      if (Array.isArray(cached?.entries) && identityFields.every(field => cached[field] === identity[field])) {
        const text = normalize(visibleText(page.html));
        units = units.filter(unit_id => {
          const entry = cached.entries.find(item => item?.unit_id === unit_id);
          if (verify(entry, page, text).status === 'unknown') return true;
          queue.cached.push({ ...entry, url, cluster_id, unit_id });
          return false;
        });
      }
    }
    if (!units.length) continue;
    const fetched = extractAiMarkdown(page.html).split('\n').filter(line => !siteChrome.has(line.trim())).join('\n').trim();
    const drawn = renderedTexts.get(url);
    const body = drawn && normalize(drawn).length > normalize(fetched).length * 1.2 ? drawn : fetched;
    if (!batch || batch.pages.length >= perBatch || body.includes('OB_PAGE_' + batch.nonce)) nextBatch(body);
    let text_utf8 = delimited(body, batch.nonce);
    if (used + Buffer.byteLength(text_utf8) > maxBytes) {
      nextBatch(body);
      text_utf8 = delimited(body, batch.nonce);
    }
    batch.pages.push({ url, cluster_id, evidence_sha256: page.decoded_sha256, composite_key, units, text_utf8 });
    used += Buffer.byteLength(text_utf8);
  }
  return queue;
}

export async function applyJudgeFile({ queue, judgeFileData, pages = [], cas, evalVersion = queue.eval_version }) {
  const sentText = page => page?.text_utf8 ? normalize(page.text_utf8.replace(/^<OB_PAGE_[0-9a-f]+>|<\/OB_PAGE_[0-9a-f]+>$/gu, '')) : '';
  const rows = Array.isArray(judgeFileData) ? judgeFileData : judgeFileData?.entries ?? judgeFileData?.judgments ?? [];
  const index = new Map();
  const entryKey = (url, unit) => JSON.stringify([url, unit]);
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || typeof row.url !== 'string' || !EVALUATION_UNITS.includes(row.unit_id)) continue;
    const key = entryKey(row.url, row.unit_id);
    index.set(key, index.has(key) ? null : row);
  }
  const matches = new Map(queue.batches.flatMap(batch => batch.pages).map(page => [page.url, page]));
  const skipped = new Map((queue.skipped ?? []).map(page => [page.url, page]));
  const cached = new Map((queue.cached ?? []).map(row => [entryKey(row.url, row.unit_id), row]));
  const results = [];
  const writes = new Map();
  for (const page of pages.filter(isHtml)) {
    const url = pageUrl(page);
    const queued = matches.get(url);
    const omitted = skipped.get(url);
    const text = normalize(visibleText(page.html));
    const versionMatches = evalVersion === queue.eval_version &&
      (judgeFileData?.eval_version === undefined || judgeFileData.eval_version === evalVersion);
    for (const unit_id of EVALUATION_UNITS) {
      const key = entryKey(url, unit_id);
      const prior = cached.get(key);
      const supplied = queued?.units.includes(unit_id) ? index.get(key) : prior;
      const verified = omitted ? { status: 'unknown', reason: omitted.reason } :
        !versionMatches ? { status: 'unknown', reason: 'eval_version_mismatch' } :
          queued && queued.evidence_sha256 !== page.decoded_sha256 ? { status: 'unknown', reason: 'quote_mismatch' } :
            verify(supplied, page, text, sentText(queued));
      results.push({ url, cluster_id: queued?.cluster_id ?? omitted?.cluster_id ?? prior?.cluster_id ?? null,
        unit_id, check_id: unit_id, plane: 'plane2', severity: 'P1', applicable: true, ...verified });
      if (cas?.putJudgment && verified.status !== 'unknown') {
        const identity = identityFor(queue, page);
        const compositeKey = keyFor(identity);
        const record = writes.get(compositeKey) ?? { ...identity, entries: new Map(), dirty: false };
        record.entries.set(unit_id, { unit_id, verdict: verified.status, quote: verified.quote, reason: verified.reason,
          evidence_sha256: verified.evidence_sha256, ...(verified.basis ? { basis: verified.basis } : {}) });
        record.dirty ||= supplied !== prior;
        writes.set(compositeKey, record);
      }
    }
  }
  for (const { entries, dirty, ...identity } of writes.values()) {
    if (dirty) await cas.putJudgment({ ...identity, entries: [...entries.values()] });
  }
  return results;
}
