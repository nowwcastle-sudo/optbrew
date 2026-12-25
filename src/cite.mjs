// AI answer citation check: does an AI answer that searches the web cite or name this site?
// The answer engine is one the operator already has (see cite-runner.mjs). This module holds the
// parts that need no engine: matching cited URLs to the site, reading a saved Naver search page,
// comparing two runs and writing the report.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const CITE_VERSION = 'cite-1';

export function siteHost(url) {
  try { return new URL(url).hostname.toLowerCase().replace(/^(?:www|m)\./, ''); } catch { return null; }
}

function trimUrl(raw) {
  return raw.replace(/[)\]}>.,;:!?'"、。」』]+$/u, '');
}

// URLs written anywhere in an answer: bare, in markdown links or in a JSON sources list.
export function extractUrls(text) {
  const found = new Set();
  for (const match of String(text ?? '').matchAll(/https?:\/\/[^\s<>"'`\])}]+/g)) {
    const url = trimUrl(match[0]);
    try { found.add(new URL(url).href); } catch {}
  }
  return [...found];
}

// Links an answer gives as its sources: markdown link targets, "[1]: url" notes, and every URL under a
// sources heading ("SOURCES:", "### 출처", "참고:"). A bare address written in the prose is not a source:
// "the answer wrote the site's address" and "the answer cited the site" are told apart.
const SOURCES_HEAD = /^\s*(?:#{1,6}\s*)?(?:\*\*)?\s*(?:sources?|references?|citations?|출처|참고(?:\s*자료)?|인용)(?:\s*(?:urls?|링크))?\s*(?:\*\*)?\s*(?:[:：]|$)/i;
export function linkedUrls(text) {
  const found = new Set();
  const add = raw => { try { found.add(new URL(trimUrl(raw)).href); } catch {} };
  let inSources = false;
  for (const line of String(text ?? '').split('\n')) {
    if (SOURCES_HEAD.test(line)) inSources = true;
    else if (/^\s*#{1,6}\s/.test(line)) inSources = false;
    for (const match of line.matchAll(/\]\((https?:\/\/[^\s)]+)\)/g)) add(match[1]);
    const note = /^\s*\[\d+\]:\s*(https?:\/\/\S+)/.exec(line);
    if (note) add(note[1]);
    if (inSources) for (const url of extractUrls(line)) found.add(url);
  }
  return [...found];
}

// Answer engines that hand out their sources through a redirect (agy/Gemini: vertexaisearch.cloud.google.com).
// Such a link names no site until it is resolved; cite-runner resolves it before judging.
export function isRedirectLink(url) {
  try {
    const parsed = new URL(url);
    return parsed.hostname === 'vertexaisearch.cloud.google.com' && parsed.pathname.startsWith('/grounding-api-redirect/');
  } catch { return false; }
}

export function belongsTo(url, host) {
  const own = siteHost(url);
  return Boolean(own && host && (own === host || own.endsWith('.' + host)));
}

// Words that name the site in an answer without a link: the brand the operator gave and the
// first label of the domain (youthdc.com -> youthdc). Short labels are left out to avoid noise.
export function brandTerms({ host, brand }) {
  const terms = [];
  if (brand) terms.push(...String(brand).split(',').map(term => term.trim()).filter(Boolean));
  const label = host?.split('.')[0];
  if (label && label.length >= 4) terms.push(label);
  return [...new Set(terms)];
}

// sources: links the engine reported (already resolved); unresolved: redirect links that could not be resolved.
export function judgeAnswer({ text = '', sources = [], host, brand, unresolved = 0 }) {
  const linked = [...new Set([...sources, ...linkedUrls(text)])].filter(url => !isRedirectLink(url));
  const written = extractUrls(text).filter(url => !isRedirectLink(url) && !linked.includes(url));
  const own = linked.filter(url => belongsTo(url, host));
  const lower = text.toLowerCase();
  const mentioned = brandTerms({ host, brand }).some(term => lower.includes(term.toLowerCase()));
  const others = new Map();
  for (const url of linked) {
    const other = siteHost(url);
    if (other && !belongsTo(url, host)) others.set(other, (others.get(other) ?? 0) + 1);
  }
  return {
    cited: own.length > 0,
    mentioned,
    // The site's address appears in the answer text, but not as one of its sources.
    address_written: !own.length && written.some(url => belongsTo(url, host)),
    cited_urls: own,
    other_sites: [...others.keys()].slice(0, 10),
    other_urls: linked.filter(url => !belongsTo(url, host) && siteHost(url)).slice(0, 5),
    source_count: linked.length + unresolved,
    ...(unresolved ? { unresolved_sources: unresolved } : {}),
  };
}

// A Naver search page the operator saved in a browser (Ctrl+S). Naver's robots.txt does not allow
// automated search requests, so optbrew reads the operator's own saved page and never fetches one.
export function parseNaverBriefing(html) {
  const text = String(html ?? '');
  const block = text.indexOf('ai-briefing');
  if (block < 0) return { found: false, query: null, sources: [] };
  const query = text.slice(block).match(/"query":"((?:[^"\\]|\\.)*)"/)?.[1] ?? null;
  const start = text.indexOf('"sources":[', block);
  const end = start < 0 ? -1 : text.indexOf('"feedback":{', start);
  const chunk = start < 0 ? '' : text.slice(start, end > start ? end : start + 200_000);
  const sources = [...new Set([...chunk.matchAll(/"url":"(https?:[^"]+)"/g)].map(match => match[1].replace(/\\\//g, '/')))];
  let decoded = query;
  try { decoded = query === null ? null : JSON.parse('"' + query + '"'); } catch {}
  return { found: sources.length > 0, query: decoded, sources };
}

export function summarize(rows) {
  const asked = rows.filter(row => !row.error);
  return {
    asked: asked.length,
    cited: asked.filter(row => row.cited).length,
    // Not cited, but some sources could not be checked: not counted as "not cited".
    unsure: asked.filter(row => !row.cited && row.unresolved_sources).length,
    address_only: asked.filter(row => !row.cited && !row.unresolved_sources && row.address_written).length,
    mentioned_only: asked.filter(row => !row.cited && !row.unresolved_sources && !row.address_written && row.mentioned).length,
    failed: rows.length - asked.length,
  };
}

const rowKey = row => row.engine + '|' + row.question;

// What changed since an earlier run with the same questions: newly cited, no longer cited.
export function compareCitations(before, after) {
  const prior = new Map((before?.rows ?? []).filter(row => !row.error).map(row => [rowKey(row), row]));
  const gained = [];
  const lost = [];
  const same = [];
  for (const row of after.rows.filter(item => !item.error)) {
    const old = prior.get(rowKey(row));
    if (!old) continue;
    if (row.cited && !old.cited) gained.push(row);
    else if (!row.cited && old.cited) lost.push(row);
    else same.push(row);
  }
  return {
    before_at: before?.checked_at ?? null,
    gained: gained.map(row => ({ engine: row.engine, question: row.question, cited_urls: row.cited_urls })),
    lost: lost.map(row => ({ engine: row.engine, question: row.question, other_sites: row.other_sites })),
    unchanged: same.length,
    before: summarize(before?.rows ?? []),
    after: summarize(after.rows),
  };
}

const ENGINE_NAME = {
  ko: { claude: 'Claude(웹 검색)', codex: 'ChatGPT Codex(웹 검색)', agy: 'Antigravity(agy)', anthropic: 'Claude API(웹 검색)', naver: '네이버 AI 브리핑' },
  en: { claude: 'Claude (web search)', codex: 'ChatGPT Codex (web search)', agy: 'Antigravity (agy)', anthropic: 'Claude API (web search)', naver: 'Naver AI Briefing' },
};

export function renderCiteMarkdown(result, { lang = 'ko' } = {}) {
  const ko = lang === 'ko';
  const names = ENGINE_NAME[ko ? 'ko' : 'en'];
  const s = result.summary;
  const lines = [ko ? '# AI 답변 인용 확인' : '# AI answer citation check', ''];
  lines.push((ko ? '- 사이트 · ' : '- Site · ') + result.site);
  lines.push((ko ? '- 확인 시각 · ' : '- Checked · ') + result.checked_at);
  lines.push(ko
    ? `- 결과 · 질문 ${s.asked}개 중 ${s.cited}개 답변이 이 사이트를 출처로 인용했습니다. 출처가 아니라 답변 글에 사이트 주소만 적힌 답변은 ${s.address_only ?? 0}개, 링크 없이 이름만 나온 답변은 ${s.mentioned_only}개입니다.` +
      (s.unsure ? ` 출처를 확인하지 못해 인용 여부를 정하지 못한 답변은 ${s.unsure}개입니다.` : '')
    : `- Result · ${s.cited} of ${s.asked} answers cited this site as a source; ${s.address_only ?? 0} wrote its address in the text but not as a source; ${s.mentioned_only} named it without a link.` +
      (s.unsure ? ` For ${s.unsure}, some sources could not be checked, so citation is undecided.` : ''));
  if (s.failed) lines.push(ko ? `- 묻지 못한 질문 · ${s.failed}개` : `- Not asked · ${s.failed}`);
  if (result.brand_terms?.length) lines.push((ko ? '- 이름으로 찾은 말 · ' : '- Names searched for · ') + result.brand_terms.join(', ') +
    (ko ? ' (다른 이름은 `--brand "가게 이름"`으로 주세요)' : ' (give other names with `--brand "Business name"`)'));
  lines.push('');
  if (s.asked && s.cited < s.asked) {
    lines.push(ko ? '## 인용되게 하려면' : '## To get cited', '');
    lines.push(...(ko ? [
      '- AI는 위 「대신 인용된 곳」을 읽고 답합니다. 그곳(지도·블로그·리뷰 사이트)에 가게 이름·주소·사이트 주소가 정확히 올라가 있는지 확인하세요.',
      '- 사이트 첫 페이지 글에 손님 질문의 낱말(지역·업종·대표 메뉴나 서비스·가격·영업시간)을 그대로 쓰세요.',
      '- `optbrew <사이트> --ai auto`로 콘텐츠 검사를 돌리면 AI가 읽기 어려운 곳을 짚어 줍니다.',
      '- 고친 뒤 몇 주 지나 `--baseline`으로 같은 질문을 다시 물어 변화를 보세요. AI가 새 내용을 읽기까지 시간이 걸립니다.',
    ] : [
      '- The AI answers from the "Cited instead" sites above. Check that your name, address and site link are correct there (maps, blogs, review sites).',
      '- Use the words of the customer question (place, trade, main product or service, price, hours) in your home page text.',
      '- Run `optbrew <site> --ai auto` for the content checks; they point out what an AI finds hard to read.',
      '- A few weeks after a fix, ask the same questions with `--baseline`. AI engines take time to read new content.',
    ]), '');
  }
  if (result.gaps?.length) {
    lines.push(ko ? '## 대신 인용된 페이지에는 있고, 확인한 우리 페이지에는 없는 내용' : '## On the page cited instead, missing from the pages of yours that were checked', '');
    lines.push(ko
      ? '질문마다 AI가 대신 인용한 페이지 하나와 우리 페이지를 optbrew가 직접 열어 비교했습니다. 아래 인용문은 그 페이지에 실제로 있는 문장이고, 우리 사이트에서 확인한 쪽(질문마다 적은 쪽수)에는 없는 문장입니다. 확인하지 않은 다른 쪽에 있을 수 있습니다. 베끼지 말고, 우리 가게에 해당하는 사실만 우리 말로 넣으세요.'
      : 'For each question, optbrew opened one page the AI cited instead and your page, and compared them. Each quote below is really on that page and not on the pages of your site that were checked (counted per question); a page that was not checked may have it. Do not copy it; add only the facts that are true for your business, in your own words.', '');
    for (const gap of result.gaps) {
      lines.push('### ' + gap.question, '');
      lines.push((ko ? '- 대신 인용된 페이지 · ' : '- Cited instead · ') + gap.cited_url);
      lines.push((ko ? '- 확인한 우리 페이지 · ' : '- Your pages checked · ') + gap.our_url + (ko ? ` 등 ${gap.our_pages ?? 1}쪽` : ` (${gap.our_pages ?? 1} pages)`));
      const safe = text => String(text).replace(/[<>`|]/g, ' ');
      for (const item of gap.items) lines.push('- ' + safe(item.point) + (ko ? ' — 근거: 「' : ' — evidence: "') + safe(item.quote) + (ko ? '」' : '"'));
      lines.push('');
    }
  }
  if (result.gap_notes?.length) {
    if (!result.gaps?.length) lines.push(ko ? '## 우리 사이트가 빠진 질문: 대신 인용된 페이지와 비교' : '## Questions without this site: comparison with the pages cited instead', '');
    else lines.push(ko ? '비교하지 못한 질문:' : 'Questions not compared:', '');
    for (const note of result.gap_notes) lines.push('- ' + gapNoteText(note, lang));
    lines.push('');
  }
  if (result.change) {
    const c = result.change;
    lines.push(ko ? '## 지난 확인과 비교' : '## Since the last check', '');
    lines.push(ko ? `- 지난 확인 · ${c.before_at ?? '알 수 없음'} · 인용 ${c.before.cited}/${c.before.asked}` : `- Last check · ${c.before_at ?? 'unknown'} · cited ${c.before.cited}/${c.before.asked}`);
    lines.push(ko ? `- 이번 확인 · 인용 ${c.after.cited}/${c.after.asked}` : `- This check · cited ${c.after.cited}/${c.after.asked}`);
    for (const row of c.gained) lines.push((ko ? '- 새로 인용됨 · ' : '- Newly cited · ') + names[row.engine] + ' · ' + row.question);
    for (const row of c.lost) lines.push((ko ? '- 인용이 빠짐 · ' : '- No longer cited · ') + names[row.engine] + ' · ' + row.question);
    lines.push('');
  }
  lines.push(ko ? '## 질문별 결과' : '## Each question', '');
  for (const row of result.rows) {
    const engine = names[row.engine] ?? row.engine;
    lines.push('### ' + row.question, '');
    lines.push('- ' + engine);
    if (row.error) { lines.push((ko ? '- 묻지 못함 · ' : '- Not asked · ') + row.error, ''); continue; }
    lines.push(row.cited
      ? (ko ? '- 인용됨 · ' : '- Cited · ') + row.cited_urls.join(', ')
      : row.unresolved_sources ? (ko ? `- 정하지 못함 · 출처 ${row.unresolved_sources}개를 확인하지 못했습니다. 그중에 이 사이트가 있을 수 있습니다.` : `- Undecided · ${row.unresolved_sources} sources could not be checked; this site may be among them.`)
      : row.address_written ? (ko ? '- 주소만 적힘 · 답변 글에 사이트 주소가 있지만 출처 링크는 아닙니다' : '- Address only · the answer writes the site address, but not as a source')
      : row.mentioned ? (ko ? '- 이름만 나옴(링크 없음)' : '- Named without a link') : (ko ? '- 인용되지 않음' : '- Not cited'));
    if (row.cited && row.unresolved_sources) lines.push(ko ? `- 확인 못 한 출처 · ${row.unresolved_sources}개` : `- Sources not checked · ${row.unresolved_sources}`);
    // When this site is cited too, the others are cited beside it, not instead of it.
    if (row.other_sites.length) lines.push((row.cited ? (ko ? '- 함께 인용된 곳 · ' : '- Also cited · ') : (ko ? '- 대신 인용된 곳 · ' : '- Cited instead · ')) + row.other_sites.join(', '));
    if (row.sources_from_text) lines.push(ko ? '- 출처 확인 · 답변 글에 적힌 링크입니다. 실제 검색으로 연 곳인지 기억으로 쓴 곳인지는 구분하지 못합니다.'
      : '- Sources · links written in the answer; whether the search opened them or the model wrote them from memory is not known.');
    // The start of the answer shows which businesses the AI recommended instead. It is web text: shown, never followed.
    if (row.answer_excerpt) lines.push((ko ? '- 답변 앞부분 · ' : '- Start of the answer · ') + String(row.answer_excerpt).replace(/[<>`|]/g, ' ').replace(/^([\s\S]{300})[\s\S]+$/, '$1…'));
    lines.push('');
  }
  const naverRows = result.rows.filter(row => row.engine === 'naver');
  if (!naverRows.length && result.naver_links?.length) {
    lines.push(ko ? '## 네이버에서 직접 확인하기' : '## Check Naver yourself', '',
      ko ? '네이버는 자동 검색을 금지합니다. 아래 주소를 브라우저에서 열고 Ctrl+S로 저장한 뒤 `--naver-html 저장한파일.html`로 다시 실행하면 AI 브리핑의 출처를 읽습니다.'
        : 'Naver forbids automated searches. Open these in your browser, save the page with Ctrl+S, and rerun with `--naver-html saved.html` to read the AI Briefing sources.', '');
    for (const link of result.naver_links) lines.push('- ' + link.question + ' · ' + link.url);
    lines.push('');
  }
  lines.push(ko
    ? '> AI 답변은 물을 때마다 조금씩 달라집니다. 같은 질문으로 다시 확인하고, 고친 뒤에는 `--baseline`으로 지난 결과와 비교하세요. 이 결과는 위에 적은 AI 기준이며, 다른 AI의 답은 다를 수 있습니다.'
    : '> AI answers vary between runs. Check again with the same questions, and after a fix compare with `--baseline`. The result holds for the engines named above; other AI products may answer differently.');
  return lines.join('\n') + '\n';
}

export async function writeCiteReport(outDir, result, { lang } = {}) {
  await mkdir(outDir, { recursive: true });
  const json = join(outDir, 'cite.json');
  const md = join(outDir, 'cite.md');
  await writeFile(json, JSON.stringify(result, null, 2) + '\n');
  await writeFile(md, renderCiteMarkdown(result, { lang }));
  return { json, md };
}

export async function readCiteFile(path) {
  const data = JSON.parse(await readFile(path, 'utf8'));
  if (data?.version !== CITE_VERSION || !Array.isArray(data.rows)) throw new Error('Not an optbrew cite.json: ' + path);
  return data;
}

// Why a question (or the whole run) has no "cited instead" comparison, in one line.
export function gapNoteText(note, lang = 'ko') {
  const ko = lang === 'ko';
  const text = (ko ? {
    all_cited: '모든 질문에서 우리 사이트가 인용되어 비교할 질문이 없습니다.',
    none_answered: 'AI 답을 하나도 받지 못해 비교하지 않았습니다.',
    no_cited_page: 'AI 답에 대신 인용된 페이지 주소가 없어 비교하지 못했습니다.',
    own_unreadable: '우리 사이트 페이지를 열지 못해 비교하지 못했습니다.',
    cited_unreadable: '대신 인용된 페이지를 열지 못해 비교하지 못했습니다.',
    cited_robots: '대신 인용된 페이지가 robots.txt로 자동 접속을 막아 열지 않았습니다.',
    cited_too_short: '대신 인용된 페이지의 글이 너무 짧아 비교하지 않았습니다.',
    no_verified_difference: '비교했지만 대신 인용된 페이지에 실제로 있고 우리 페이지에 없는 문장은 확인되지 않았습니다.',
    compare_failed: 'AI가 비교 결과를 돌려주지 못했습니다.',
  } : {
    all_cited: 'Your site was cited for every question, so there is nothing to compare.',
    none_answered: 'No AI answer came back, so nothing was compared.',
    no_cited_page: 'The AI answer named no page it cited instead, so it was not compared.',
    own_unreadable: 'Your site\'s page could not be opened, so nothing was compared.',
    cited_unreadable: 'The page cited instead could not be opened.',
    cited_robots: 'The page cited instead blocks automated visits in robots.txt, so it was not opened.',
    cited_too_short: 'The page cited instead has too little text to compare.',
    no_verified_difference: 'Compared, but no sentence was found that is really on the page cited instead and missing from yours.',
    compare_failed: 'The AI did not return a comparison.',
  })[note.reason] ?? note.reason;
  return (note.question ? note.question + ' · ' : '') + text;
}
