import { absent, recheckPlan, undrawnAbsences } from './absence-recheck.mjs';
import { pageUrl } from './checks/crawl-index.mjs';
import { domSimHash, hammingDistance, urlRoutePattern } from './cluster.mjs';
import { normalizeUrl } from './crawl.mjs';
import { headingOutline, titleText, visibleText } from './html.mjs';
import { plainQuote } from './judge.mjs';
import { drawingsByUrl } from './page-text.mjs';
import { reasonSummary } from './report/json.mjs';
import { markupConfirmed } from './second-check.mjs';

const MAX_ITEMS = 10;
const MAX_SPAN_CHARS = 1500;
const MAX_SIBLING_URLS = 5;
const MAX_URL_CHARS = 512;
const MAX_QUEUE_BYTES = 20 * 1024;
const norm = value => String(value ?? '').replace(/\s+/gu, ' ').trim();
const safeNormUrl = value => { try { return normalizeUrl(value); } catch { return String(value ?? ''); } };
const capUrl = value => String(value ?? '').slice(0, MAX_URL_CHARS);

function rebindUrl(raw, ephemeralOrigin) {
  if (!ephemeralOrigin || typeof raw !== 'string') return raw;
  const parsed = URL.parse(raw);
  if (!parsed || parsed.protocol !== 'http:' || parsed.hostname !== '127.0.0.1' || parsed.username || parsed.password) return raw;
  const next = new URL(ephemeralOrigin);
  next.pathname = parsed.pathname;
  next.search = parsed.search;
  return safeNormUrl(next.href);
}

function simhashClusterMap(pages = []) {
  const entries = pages.map(page => {
    const raw = pageUrl(page);
    const key = page.normalized_url ?? safeNormUrl(raw);
    let pattern = '/';
    try { pattern = urlRoutePattern(new URL(raw).pathname); } catch {}
    return { key, pattern, hash: domSimHash(page.html ?? '') };
  });
  const parents = entries.map((_, i) => i);
  const root = idx => {
    while (parents[idx] !== idx) { parents[idx] = parents[parents[idx]]; idx = parents[idx]; }
    return idx;
  };
  for (let i = 0; i < entries.length; i++) {
    for (let j = 0; j < i; j++) {
      if (entries[i].pattern === entries[j].pattern ||
          (entries[i].hash && entries[j].hash && hammingDistance(entries[i].hash, entries[j].hash) <= 6)) {
        parents[root(i)] = root(j);
      }
    }
  }
  const map = new Map();
  for (let i = 0; i < entries.length; i++) {
    const exemplar = entries[root(i)];
    const simhash = BigInt.asUintN(64, exemplar.hash).toString(16).padStart(16, '0');
    map.set(entries[i].key, { group: root(i), simhash });
  }
  return map;
}

function unseenSpanForAbsence(url, queue, bodies, spanCap = MAX_SPAN_CHARS) {
  const body = bodies?.get(url);
  const full = String(body?.full ?? '');
  const queued = (queue?.batches ?? []).flatMap(b => b.pages).find(p => p.url === url);
  const sentRaw = queued?.text_utf8 ? queued.text_utf8.replace(/^<OB_PAGE_[0-9a-f]+>|<\/OB_PAGE_[0-9a-f]+>$/gu, '') : '';
  const sentLines = new Set(sentRaw.split('\n').map(norm).filter(Boolean));
  const diff = full.split('\n').map(line => line.trim()).filter(line => line && !sentLines.has(norm(line))).join('\n');
  return (diff || full).slice(0, spanCap);
}

function unseenSpanForCheck(page, drawn, spanCap = MAX_SPAN_CHARS) {
  const rawLines = new Set(visibleText(page?.html ?? '').split(/\r?\n/).map(norm).filter(Boolean));
  const drawnText = String(drawn?.rendered_text ?? '');
  const diff = drawnText.split(/\r?\n/).map(line => line.trim()).filter(line => line && !rawLines.has(norm(line))).join('\n');
  const fallback = drawnText || visibleText(page?.html ?? '');
  return (diff || norm(fallback)).slice(0, spanCap);
}

function buildSecondGroups({ checks = [], pages = [], rendered, lang = 'ko', clusterMap }) {
  const drawnByUrl = drawingsByUrl(rendered);
  const pageByKey = new Map(pages.filter(p => p?.html).map(p => [p.normalized_url ?? safeNormUrl(pageUrl(p)), p]));
  const groups = new Map();
  for (const row of checks) {
    if (row.status !== 'fail' || !row.normalized_url || markupConfirmed(row)) continue;
    const cluster = clusterMap.get(row.normalized_url) ?? { group: row.normalized_url, simhash: '0000000000000000' };
    const gk = `${cluster.group}|${row.check_id}|${row.reason ?? ''}`;
    if (!groups.has(gk)) groups.set(gk, { cluster, rows: [] });
    groups.get(gk).rows.push(row);
  }
  return [...groups.values()].map(({ cluster, rows }, idx) => {
    const first = rows[0];
    const page = pageByKey.get(first.normalized_url);
    const drawn = drawnByUrl.get(first.url) ?? drawnByUrl.get(first.normalized_url);
    return {
      id: 'chk-' + idx,
      cluster_simhash: cluster.simhash,
      check_id: first.check_id,
      reason: first.reason ?? null,
      url: capUrl(first.url),
      affected_pages: rows.length,
      finding: String(reasonSummary(rows, first.check_id, lang) ?? first.check_id).slice(0, 240),
      title: page ? titleText(page.html).slice(0, 120) : '',
      headings: page ? headingOutline(drawn?.rendered_html ?? page.html).slice(0, 6).map(h => `h${h.level}:${h.text.slice(0, 60)}`) : [],
      unseen_span: unseenSpanForCheck(page, drawn, MAX_SPAN_CHARS),
      keys: rows.map(r => `${r.check_id}|${r.normalized_url}|${r.reason ?? ''}`),
    };
  });
}

export function buildRecheckQueue({
  reportSha256, pages = [], rendered, checks = [], judgeFileData, queue, bodies = new Map(), lang = 'ko',
} = {}) {
  const clusterMap = simhashClusterMap(pages);
  const plan = judgeFileData?.entries ? recheckPlan(judgeFileData.entries, bodies) : [];
  const absGroups = new Map();
  for (const pagePlan of plan) {
    const normUrl = safeNormUrl(pagePlan.url);
    const cluster = clusterMap.get(normUrl) ?? { group: normUrl, simhash: '0000000000000000' };
    for (const { entry, why } of pagePlan.findings) {
      const gk = `${cluster.group}|${entry.unit_id}`;
      if (!absGroups.has(gk)) {
        absGroups.set(gk, {
          cluster_simhash: cluster.simhash,
          url: capUrl(entry.url),
          unit_id: entry.unit_id,
          trigger: why,
          verdict: entry.verdict,
          affected_pages: 1,
          reason: entry.reason ? String(entry.reason).slice(0, 240) : null,
          quote: entry.quote ? String(entry.quote).slice(0, 240) : null,
          sibling_urls: [],
          unseen_span: unseenSpanForAbsence(entry.url, queue, bodies, MAX_SPAN_CHARS),
          seenUrls: new Set([entry.url]),
        });
      } else {
        const group = absGroups.get(gk);
        if (!group.seenUrls.has(entry.url)) {
          group.seenUrls.add(entry.url);
          group.affected_pages++;
          if (group.sibling_urls.length < MAX_SIBLING_URLS) group.sibling_urls.push(capUrl(entry.url));
        }
      }
    }
  }
  const rawSecond = buildSecondGroups({ checks, pages, rendered, lang, clusterMap }).map(({ keys, ...item }) => item);
  const rawAbs = [...absGroups.values()].map(({ seenUrls, ...item }, idx) => ({ id: 'abs-' + idx, ...item }));
  const absBudget = Math.min(rawAbs.length, Math.max(0, MAX_ITEMS - Math.min(rawSecond.length, 5)));
  const secBudget = Math.min(rawSecond.length, MAX_ITEMS - absBudget);
  let absence_items = rawAbs.slice(0, absBudget);
  let second_check_items = rawSecond.slice(0, secBudget);

  const pack = (spanLimit, siblingLimit = MAX_SIBLING_URLS) => ({
    version: 1,
    report_sha256: reportSha256 ?? null,
    absence_items: absence_items.map(item => ({
      ...item,
      sibling_urls: item.sibling_urls.slice(0, siblingLimit),
      unseen_span: item.unseen_span.slice(0, spanLimit),
    })),
    second_check_items: second_check_items.map(item => ({
      ...item,
      unseen_span: item.unseen_span.slice(0, spanLimit),
    })),
  });

  const fits = candidate => Buffer.byteLength(JSON.stringify(candidate, null, 2) + '\n', 'utf8') <= MAX_QUEUE_BYTES;
  for (const [spanLimit, siblingLimit] of [
    [MAX_SPAN_CHARS, MAX_SIBLING_URLS], [900, MAX_SIBLING_URLS], [500, 3], [250, 2], [120, 1], [80, 0],
  ]) {
    const candidate = pack(spanLimit, siblingLimit);
    if (fits(candidate)) return candidate;
  }
  while (absence_items.length + second_check_items.length > 1) {
    if (second_check_items.length >= absence_items.length) second_check_items = second_check_items.slice(0, -1);
    else absence_items = absence_items.slice(0, -1);
    const candidate = pack(80, 0);
    if (fits(candidate)) return candidate;
  }
  return pack(40, 0);
}

export function applyRecheckFile({
  recheckData, judgeFileData, queue, bodies = new Map(), checks = [], anomalies = [], pages = [], rendered, lang = 'ko', ephemeralOrigin,
} = {}) {
  if (!recheckData || typeof recheckData !== 'object') throw new Error('Invalid recheck file');
  const mixed = Array.isArray(recheckData) ? recheckData : Array.isArray(recheckData.entries) ? recheckData.entries : [];
  const absAnswers = [
    ...(Array.isArray(recheckData.absence_entries) ? recheckData.absence_entries : []),
    ...mixed.filter(row => row && (String(row.id ?? '').startsWith('abs-') || row.unit_id || ['still', 'answered', 'unsure'].includes(row.verdict))),
  ];
  const secAnswers = [
    ...(Array.isArray(recheckData.second_check_entries) ? recheckData.second_check_entries : []),
    ...mixed.filter(row => row && (String(row.id ?? '').startsWith('chk-') || row.check_id || ['yes', 'no', 'unsure'].includes(row.fits_page))),
  ];

  const absenceReceipt = { findings: 0, still: 0, answered: 0, unverified: 0, undrawn: 0 };
  if (judgeFileData?.entries) {
    const entries = judgeFileData.entries;
    const undrawn = undrawnAbsences(entries, bodies);
    absenceReceipt.undrawn = undrawn.length;
    for (const entry of undrawn) {
      Object.assign(entry, { verdict: 'unknown', reason: 'absence_unverified', unverified_reason: entry.reason ?? null });
    }
    const plan = recheckPlan(entries, bodies);
    const clusterMap = simhashClusterMap(pages);
    const queuedByUrl = new Map((queue?.batches ?? []).flatMap(b => b.pages).map(p => [p.url, p]));
    const byId = new Map();
    const byUrlUnit = new Map();
    let absIdx = 0;
    const seenClusters = new Map();
    for (const pagePlan of plan) {
      const cluster = clusterMap.get(safeNormUrl(pagePlan.url)) ?? { group: pagePlan.url };
      for (const item of pagePlan.findings) {
        const gk = `${cluster.group}|${item.entry.unit_id}`;
        if (!seenClusters.has(gk)) seenClusters.set(gk, 'abs-' + absIdx++);
        item.queueId = seenClusters.get(gk);
      }
    }
    for (const ans of absAnswers) {
      if (typeof ans?.id === 'string') byId.set(ans.id, ans);
      if (typeof ans?.url === 'string' && typeof ans?.unit_id === 'string') {
        byUrlUnit.set(`${rebindUrl(ans.url, ephemeralOrigin)}|${ans.unit_id}`, ans);
      }
    }
    for (const pagePlan of plan) {
      const fullNorm = norm(pagePlan.full);
      const qPage = queuedByUrl.get(pagePlan.url);
      if (qPage) qPage.recheck_utf8 = pagePlan.full;
      for (const { entry, why, queueId } of pagePlan.findings) {
        absenceReceipt.findings++;
        const ans = byUrlUnit.get(`${pagePlan.url}|${entry.unit_id}`) ?? byId.get(queueId);
        const quote = [norm(ans?.quote), ans?.quote ? plainQuote(ans.quote) : ''].find(q => q && fullNorm.includes(q));
        const whyText = typeof ans?.why === 'string' && ans.why.trim() ? ans.why.trim().slice(0, 300) : null;
        const beforeReason = entry.reason ?? null;
        if (why === 'undecided_on_short_copy' && ans?.verdict === 'still' && whyText && quote) {
          Object.assign(entry, { verdict: 'partial', quote, reason: whyText, undecided_reason: beforeReason });
          absenceReceipt.still++;
        } else if (why === 'undecided_on_short_copy' && !(ans?.verdict === 'answered' && quote)) {
          absenceReceipt.unverified++;
        } else if (ans?.verdict === 'still') {
          if (whyText) Object.assign(entry, { reason: whyText, first_reason: beforeReason });
          absenceReceipt.still++;
        } else if (ans?.verdict === 'answered' && quote) {
          Object.assign(entry, { verdict: 'pass', quote, reason: whyText });
          absenceReceipt.answered++;
        } else {
          Object.assign(entry, { verdict: 'unknown', reason: 'absence_unverified', unverified_reason: beforeReason });
          absenceReceipt.unverified++;
        }
      }
    }
  }

  const clusterMap = simhashClusterMap(pages);
  const secGroups = buildSecondGroups({ checks, pages, rendered, lang, clusterMap });
  const groupById = new Map(secGroups.map(g => [g.id, g]));
  const doubted = new Map();
  for (const ans of secAnswers) {
    if (ans?.fits_page !== 'no') continue;
    const why = typeof ans.why === 'string' && ans.why.trim() ? ans.why.trim().slice(0, 300) : null;
    const matchedGroup = typeof ans.id === 'string' ? groupById.get(ans.id)
      : Number.isInteger(ans.id) ? groupById.get('chk-' + ans.id) : null;
    if (matchedGroup) {
      for (const k of matchedGroup.keys) doubted.set(k, why);
      continue;
    }
    if (typeof ans.check_id === 'string') {
      const targetUrl = ans.url ? rebindUrl(ans.url, ephemeralOrigin) : null;
      for (const row of checks) {
        if (row.status !== 'fail' || markupConfirmed(row) || row.check_id !== ans.check_id) continue;
        if (ans.reason && row.reason !== ans.reason) continue;
        if (targetUrl && row.normalized_url !== targetUrl && row.url !== targetUrl) continue;
        doubted.set(`${row.check_id}|${row.normalized_url}|${row.reason ?? ''}`, why);
      }
    }
  }
  const moved = [];
  const nextChecks = checks.map(row => {
    const k = `${row.check_id}|${row.normalized_url}|${row.reason ?? ''}`;
    if (row.status !== 'fail' || markupConfirmed(row) || !doubted.has(k)) return row;
    moved.push({ ...row, status: 'unknown', review: true, review_note: 'ai_doubt', review_why: doubted.get(k) });
    return {
      ...row, status: 'pass', reason: 'moved_to_review', severity: 'info', applicable: false,
      excluded_status: row.status, excluded_reason: row.reason ?? null,
    };
  });
  return {
    checks: nextChecks,
    anomalies: [...anomalies, ...moved],
    absenceReceipt,
    secondCheckReceipt: {
      runner: 'recheck_file',
      findings: secGroups.length,
      kept_by_markup: checks.filter(markupConfirmed).length,
      answered: secAnswers.length,
      moved: moved.length,
    },
  };
}
