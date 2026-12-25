import { randomBytes } from 'node:crypto';
import { sha256 } from './cas.mjs';
import { clusterPages } from './cluster.mjs';
import { VERSION } from './config.mjs';
import { extractAiMarkdown, sharedPartsText, titleText, visibleText } from './html.mjs';
import { emptyBody, isHtml, pageUrl } from './checks/crawl-index.mjs';
import { archiveListing } from './checks/page-context.mjs';
import { passThrough } from './checks/same-document.mjs';
import { drawingsByUrl, fetchedSeenHtml, seenHtml, seenSource } from './page-text.mjs';
export { settleCounters } from './page-text.mjs';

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
  '  Ordinary praise (best quality, premium, trusted) is not a material claim: pass it.',
  'freshness_truth: Date-sensitive claims are current and consistent with confirmed facts.',
  '  Judge only from the page text, today\'s date and the owner\'s confirmed facts. It is a problem only when',
  '  (date_passed) the page presents something as current or upcoming whose date is before today,',
  '  (contradicts_site) it contradicts another statement on these pages, or',
  '  (contradicts_owner_fact) it contradicts a confirmed fact from the owner.',
  '  A date that is today or later passes. Having no source to check a statement against is not a problem: pass.',
  '  A dated news, blog or notice post (a meeting, recruitment, event or deadline announced on a board) is a record:',
  '  once its date has passed it is history, not presented as current, however recent, so it passes unless the page',
  '  itself presents it as still open today (labelled open or in progress, or listed among current items).',
  '  For fail or partial set "basis" to date_passed, contradicts_site or contradicts_owner_fact and name in the',
  '  reason the date or the statement it conflicts with.',
  'source_transparency: Publication, authorship, and evidence sources are identifiable.',
  '  pass: the publisher (business name, author or contact) is identifiable. partial: it is, but a dated article or',
  '  claim lacks its date, author or source. fail: nobody can tell who publishes the page.',
  'For every unit: give fail or partial only for a concrete problem you can point to in the page; otherwise pass.',
  'Each page\'s title and the site-wide information (shared header and footer) are given for reference only: do not',
  'judge or quote them, but never call something missing that is there.',
  'If the main content has not loaded (only a loading notice where it should be), answer unknown for every unit.',
  'A blank a script fills in for visitors is not loaded content: an empty date or month ("< 년 월 >"), a {{...}} mark,',
  '  or a "no posts" line on a board or calendar whose items are listed nowhere else on the page. Answer unknown for',
  '  anything that depends on it.',
  'Before calling two statements contradictory, read each whole with the sentence after it: advice that names its own',
  '  exception ("book a week ahead; if it is urgent, call us") does not contradict what the exception covers (same-day orders).',
  'An effect size listed without its confidence interval or p-value (SMD -0.59) does not say the difference was',
  '  significant: a sentence saying the study found no significant difference does not contradict it.',
  'Tabs or panels shown one at a time (a timetable per route, a menu per day) are separate lists: do not add them up',
  '  or call two of them contradictory.',
  'Images are not shown to you: a photo or file the text mentions is not missing just because you cannot see it.',
  'A card or list item that previews another page (a related post, "other works", "more articles": a title or summary',
  '  that links to its own page) belongs to that page. Do not judge or quote its claims or dates here: judge this',
  '  page\'s own content.',
].join('\n');
// An AI verdict's weight in the problem list. Outdated or unsupported content misleads customers: urgent (P1).
// A missing byline or an answer that is hard to find is worth fixing, not urgent (P2).
export const UNIT_SEVERITY = Object.freeze({ answer_clarity: 'P2', claim_support: 'P1', freshness_truth: 'P1', source_transparency: 'P2' });
export const FRESHNESS_BASES = Object.freeze(['date_passed', 'contradicts_site', 'contradicts_owner_fact']);
const maxBytes = 24576;
// An error page (404, 500) shows the server's error template, not the owner's content: nothing there to review.
const judgeable = page => isHtml(page) && !page.fetch_failed && (page.status ?? 200) < 400 && !emptyBody(page);
// Only an outdated statement misleads a customer the way a wrong fact does. The other units weigh how well a page
// argues or explains, where a reader can fairly disagree: their worst verdict is advice to polish, not a problem.
const ADVISORY_UNITS = new Set(['answer_clarity', 'claim_support', 'source_transparency']);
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
  if (ADVISORY_UNITS.has(entry.unit_id) && entry.verdict === 'fail') {
    return { status: 'partial', demoted_from: 'fail', quote: entry.quote, reason: entry.reason ?? null, evidence_sha256: entry.evidence_sha256 };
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

const CUT = '\n[The page continues past this point; the rest was cut for length. Do not report anything as missing or unanswered because it is not in the part shown.]';
function delimited(body, nonce) {
  const start = '<OB_PAGE_' + nonce + '>\n';
  const end = '\n</OB_PAGE_' + nonce + '>';
  const bytes = Buffer.from(body);
  if (bytes.length <= maxBytes - Buffer.byteLength(start + end)) return start + body + end;
  // A long page is cut. Say so inside the page text, so the AI does not read the cut as something the page lacks.
  const budget = maxBytes - Buffer.byteLength(start + CUT + end);
  const text = new TextDecoder().decode(bytes.subarray(0, budget), { stream: true });
  return start + text + CUT + end;
}

const BATCH_PAGES = 3;
const localDate = () => new Date().toLocaleDateString('sv-SE');

// The shared header and footer are left out of each page's text, so the AI is told once per batch what they say
// (who runs the site and how to reach them). Short lines are menu items and are left out; the total stays small.
function siteContext(pages, facts = {}, chrome = new Set()) {
  const counts = new Map();
  for (const page of pages) for (const line of sharedPartsText(page.html)) counts.set(line, (counts.get(line) ?? 0) + 1);
  // Lines repeated on most pages inside the content are also taken out of each page's text (siteChrome).
  const lines = [...new Set([...counts.keys()].filter(line => pages.length < 3 || counts.get(line) >= pages.length * 0.6)
    .concat([...chrome].map(line => line.replace(/^#+\s+|^[-*]\s+/u, '').trim())))].filter(line => [...line].length >= 8);
  const common = [];
  let size = 0;
  for (const line of lines) {
    if (line.length > 300 || size + line.length > 800) continue;
    if (common.length >= 12) break;
    common.push(line);
    size += line.length;
  }
  const known = Object.fromEntries(['name', 'phone', 'address'].filter(key => facts[key]).map(key => [key, String(facts[key])]));
  return Object.keys(known).length || common.length ? { ...known, common_lines: common } : null;
}

const renderedTextFor = drawingsByUrl;

// A shared line leaves a page's text only when the AI is told it once in site_context (common_lines) or it is a
// menu item (too short for the summary). A long shared line the summary has no room for stays in every page, so the
// AI reads what a visitor reads: a notice or an answer repeated on each product page is still on that page.
function toldChrome(siteChrome, context) {
  const told = new Set(context?.common_lines ?? []);
  return new Set([...siteChrome].filter(line => {
    const bare = line.trim().replace(/^#+\s+|^[-*]\s+/u, '').trim();
    return [...bare].length < 8 || told.has(bare);
  }));
}

// A shell page that was not drawn borrows the drawing of a page at the same address whose shell is the same
// (/inquiry?about=a and /inquiry?about=b), so the form both show reaches the AI without drawing each one.
function siblingDrawing(page, pages, renderedTexts, siteChrome) {
  const shell = normalize(fetchedAiText(fetchedSeenHtml(page.html), siteChrome));
  if (shell.length >= SHELL_CHARS) return undefined;
  for (const other of pages) {
    const drawn = renderedTexts.get(pageUrl(other));
    // Only an identical shell is the same page waiting for its script: view.php?id=1 and view.php?id=2 are
    // different products whose short HTML differs, and one product's drawing would put its name and price on the other.
    if (drawn?.rendered_html && other !== page && addressOf(other) === addressOf(page) &&
      normalize(fetchedAiText(fetchedSeenHtml(other.html), siteChrome)) === shell) return drawn;
  }
  return undefined;
}

// The AI reads the page as a visitor sees it (see page-text.mjs), through the main-content reading:
// menus, footer and shared lines stay out.
function aiBody(page, drawn, siteChrome) {
  const read = html => fetchedAiText(html, siteChrome);
  const source = seenSource(page, drawn, read);
  return source.html !== undefined ? read(source.html) : source.text;
}

// Pages the AI would get only a script's empty shell for ("loading…"): the main renderer draws one page per
// template, so the rest of a script-filled template (an inquiry form under many query strings) stays undrawn.
// The emptiest few are drawn for the AI review alone, one per address before the "?", so it reads what a
// visitor sees; pages at the same address with the same shell then share that drawing (see aiBody).
export function pagesToDraw({ pages = [], rendered, siteChrome = new Set(), limit = 4, clientLimit = 16 } = {}) {
  const drawn = new Set((rendered?.rendered ?? []).map(row => row?.url).filter(Boolean));
  const paths = new Set();
  const open = pages.filter(page => page?.html && Number(page.status ?? 200) < 400 && !drawn.has(pageUrl(page)));
  const shells = open.map(page => ({ page, size: normalize(fetchedAiText(fetchedSeenHtml(page.html), siteChrome)).length }))
    .filter(row => row.size < SHELL_CHARS).sort((a, b) => a.size - b.size)
    .filter(({ page }) => { const path = addressOf(page); return !paths.has(path) && paths.add(path); })
    .slice(0, Math.max(0, limit)).map(row => row.page);
  // A page whose server gave up drawing its body and left it to the browser shows visitors text its HTML lacks
  // (designpine, 21st batch: the article only in <noscript>). Those are drawn too, so the AI reads what a visitor reads.
  const client = open.filter(page => !shells.includes(page) && clientDrawn(page.html)).slice(0, Math.max(0, clientLimit));
  return [...shells, ...client];
}

// Signs that the body is drawn in the browser, not in the HTML: a React boundary the server bailed out of
// (<!--$!--> with a client-render template) or a <noscript> holding a real body of text.
export function clientDrawn(html = '') {
  const text = String(html);
  if (/<!--\$!-->/u.test(text) || /BAILOUT_TO_CLIENT_SIDE_RENDERING/u.test(text)) return true;
  for (const match of text.matchAll(/<noscript\b[^>]*>([\s\S]*?)<\/noscript>/giu)) {
    if (normalize(match[1].replace(/<[^>]+>/gu, ' ')).length >= NOSCRIPT_BODY) return true;
  }
  return false;
}
const NOSCRIPT_BODY = 400;

const SHELL_CHARS = 200;
const fetchedAiText = (html, siteChrome) => extractAiMarkdown(html).split('\n').filter(line => !siteChrome.has(line.trim())).join('\n').trim();
function addressOf(page) {
  try { const url = new URL(pageUrl(page)); return url.origin + url.pathname; } catch { return String(pageUrl(page)); }
}

export async function buildJudgeQueue({
  pages = [], clusters, anomalies = [], siteChrome = new Set(), site_chrome_hash, rendered, siteFacts,
  config = {}, judgeMode = config.judge ?? 'none', cas, aiSkip = new Set(),
} = {}) {
  const html = pages.filter(judgeable);
  const renderedTexts = renderedTextFor(rendered);
  const suppliedClusters = clusters ?? clusterPages(html);
  const membership = clusterLookup(suppliedClusters);
  const exemplars = new Set(suppliedClusters.map(cluster => cluster.exemplar_url));
  const thin = new Set(anomalies.filter(row => row.reason === 'thin_page').map(row => row.url ?? row.normalized_url));
  const flagged = new Set(anomalies.filter(row => row.reason !== 'thin_page' && !row.review).map(row => row.url ?? row.normalized_url));
  const facts = Object.fromEntries(Object.entries(config.confirmed_facts ?? {}).sort(([a], [b]) => a.localeCompare(b)));
  const context = { confirmed_facts: facts, questions: config.questions ?? [] };
  const site_context = siteContext(html, siteFacts, siteChrome);
  const chrome = toldChrome(siteChrome, site_context);
  const queue = {
    schema_version: VERSION, eval_version: config.evalVersion ?? VERSION, judge_mode: judgeMode,
    family_id: config.familyId ?? 'optbrew-semantic', model_id: config.modelId ?? 'agent',
    prompt_hash: sha256(rubric + '\nabsence findings stand only on the drawn page'),
    // The lines actually left out of the AI text are part of what it judged: a judgment kept from before a line was
    // let back in does not stand for the page as it is sent now.
    site_chrome_hash: sha256((site_chrome_hash ?? sha256([...siteChrome].sort().join('\n'))) + '\nleft out:\n' + [...chrome].sort().join('\n')),
    slice_hash: sha256(JSON.stringify(context)), rubric, today: config.today ?? localDate(),
    ...(config.lang === 'ko' ? { reason_language: 'Korean' } : {}), site_context, ...context, batches: [], skipped: [], cached: [],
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
      aiSkip.has(url) ? 'injected_content' : archiveListing(page) ? 'archive_listing' : passThrough(page) ? 'pass_through_page' :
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
    const body = aiBody(page, renderedTexts.get(url) ?? siblingDrawing(page, html, renderedTexts, siteChrome), chrome);
    if (!batch || batch.pages.length >= perBatch || body.includes('OB_PAGE_' + batch.nonce)) nextBatch(body);
    let text_utf8 = delimited(body, batch.nonce);
    if (used + Buffer.byteLength(text_utf8) > maxBytes) {
      nextBatch(body);
      text_utf8 = delimited(body, batch.nonce);
    }
    const title = titleText(page.html).slice(0, 200);
    batch.pages.push({ url, ...(title && { title }), cluster_id, evidence_sha256: page.decoded_sha256, composite_key, units, text_utf8 });
    used += Buffer.byteLength(text_utf8);
  }
  return queue;
}

// The page as it was before shared lines were taken out (see fetchedAiText), for the second look at a "missing"
// finding. unseen counts the lines the AI did not get in any form: taken out of this page and not in the site summary
// it was given (site_context.common_lines). Short lines are menu items.
const UNSEEN_LINE = 20;
export function fullBodies({ queue, pages = [], rendered, siteChrome = new Set() } = {}) {
  const renderedTexts = renderedTextFor(rendered);
  const html = pages.filter(judgeable);
  const told = new Set((queue?.site_context?.common_lines ?? []).map(normalize));
  const chrome = toldChrome(siteChrome, queue?.site_context);
  const queued = new Map((queue?.batches ?? []).flatMap(batch => batch.pages).map(page => [page.url, page]));
  const bodies = new Map();
  for (const page of html) {
    const url = pageUrl(page);
    const drawn = renderedTexts.get(url) ?? siblingDrawing(page, html, renderedTexts, siteChrome);
    const full = aiBody(page, drawn, new Set());
    // What the AI read: the queued text when there is one (a page drawn after the review was read as its HTML).
    const queuedText = queued.get(url)?.text_utf8?.replace(/^<OB_PAGE_[0-9a-f]+>|<\/OB_PAGE_[0-9a-f]+>$/gu, '');
    const sent = new Set((queuedText ?? aiBody(page, drawn, chrome)).split('\n').map(normalize));
    const unseen = full.split('\n').map(normalize).filter(line => [...line].length >= UNSEEN_LINE && !sent.has(line) &&
      !told.has(line.replace(/^#+\s+|^[-*]\s+/u, '').trim()));
    // A page whose sent text was already whole is read again as everything a visitor sees on it.
    const whole = normalize(visibleText(seenHtml(page, drawn)));
    bodies.set(url, { full: unseen.length ? full : whole, unseen: unseen.length, drawn: Boolean(drawn?.rendered_html || drawn?.rendered_text?.trim()) });
  }
  return bodies;
}

export async function applyJudgeFile({ queue, judgeFileData, pages = [], cas, evalVersion = queue.eval_version }) {
  // A quote from the second look at a "missing" finding comes from the page's full text (recheck_utf8).
  const sentText = page => page?.text_utf8 ? normalize(page.text_utf8.replace(/^<OB_PAGE_[0-9a-f]+>|<\/OB_PAGE_[0-9a-f]+>$/gu, '') +
    (page.recheck_utf8 ? '\n' + page.recheck_utf8 : '')) : '';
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
  for (const page of pages.filter(judgeable)) {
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
            verify(supplied && { ...supplied, unit_id }, page, text, sentText(queued));
      results.push({ url, cluster_id: queued?.cluster_id ?? omitted?.cluster_id ?? prior?.cluster_id ?? null,
        unit_id, check_id: unit_id, plane: 'plane2', severity: UNIT_SEVERITY[unit_id] ?? 'P1', applicable: true, ...verified });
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
