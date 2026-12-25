import { open } from 'node:fs/promises';
import { crc32, inflateRawSync } from 'node:zlib';
import { renderContentLoss, visibleText } from '../html.mjs';
import { createScope } from '../scope.mjs';
import { isHtml, pageUrl, result, safeUrl } from './crawl-index.mjs';

export function renderChecks({ pages, rendered }) {
  const html = pages.filter(isHtml);
  const rows = rendered?.rendered ?? rendered?.pages ?? [];
  const byUrl = new Map(rows.map(row => [pageUrl(row), row]));
  const anomalies = [];
  const lcpRows = [];
  const imageRows = [];
  const checks = html.map(page => {
    const record = byUrl.get(pageUrl(page)) ?? page.render;
    const renderedChars = record?.renderedChars ??
      (typeof record?.rendered_text === 'string' ? record.rendered_text.trim().length : undefined);
    if (rendered?.available !== true || !Number.isFinite(renderedChars)) {
      return result('render-content-loss', page, 'unknown', rendered?.reason ?? 'render_unavailable', null, { applicable: false });
    }
    const rawChars = record?.rawChars ?? page.rawChars ?? visibleText(page.html).length;
    const renderedDomChars = record?.rendered_dom_chars ?? record?.renderedDomChars ?? page.rendered_dom_chars;
    const reason = renderContentLoss(rawChars, renderedChars, renderedDomChars);
    const evidence = { rawChars, renderedChars, ...(Number.isFinite(renderedDomChars) ? { renderedDomChars } : {}) };
    // Text in the delivered HTML that the drawn page no longer shows is often a template, a hidden tab or a closed menu,
    // and search engines already read the HTML: the owner should look, but it is no problem to fix.
    // Only text that appears solely after scripts run (csr_dependency) can stay unread by crawlers.
    const collapsed = reason === 'rendered_content_collapsed';
    const check = collapsed
      ? result('render-content-loss', page, 'pass', reason, evidence, { severity: 'info', applicable: false })
      : result('render-content-loss', page, reason ? 'fail' : 'pass', reason, evidence);
    if (reason) anomalies.push(collapsed ? result('render-content-loss', page, 'fail', reason, evidence) : check);
    // The browser names the element it painted as largest; lazy loading that image delays the paint itself.
    const element = record?.lcp_element;
    if (element?.tag === 'img') {
      const lazy = element.loading === 'lazy';
      // Text drawn without the page's own fonts can be smaller than what visitors see, so a picture that is only a
      // little larger than the page's biggest text may not be largest for visitors: the finding becomes one to check
      // by eye (the shared gate moves this reason to review). A picture far larger than any text stays a finding.
      const unsure = lazy && record.unloaded_styles > 0 && element.size > 0 && element.text_size >= element.size * 0.75;
      lcpRows.push(result('lcp-image-eager', page, lazy ? 'fail' : 'pass',
        lazy ? unsure ? 'lcp_image_lazy_styles_unloaded' : 'lcp_image_lazy' : null,
        lazy ? { src: element.src, fetchpriority: element.fetchpriority, ...(unsure ? { unloaded_styles: record.unloaded_styles, text_size: element.text_size, size: element.size } : {}) } : null));
    }
    // Images the server answered with an error status show as a broken picture to every visitor.
    if (Array.isArray(record?.broken_images)) {
      const broken = record.broken_images;
      imageRows.push(result('images-load', page, broken.length ? 'fail' : 'pass', broken.length ? 'image_http_error' : null,
        broken.length ? { images: broken.slice(0, 20) } : null,
        broken.length ? { severity: broken.some(image => image.first_screen) ? 'P1' : 'P2' } : undefined));
    }
    return check;
  });
  return { checks: [...checks, ...lcpRows, ...imageRows], anomalies };
}

const cruxMetrics = ['largest_contentful_paint', 'interaction_to_next_paint', 'cumulative_layout_shift'];
const thresholds = { lcp_ms: [2500, 4000], inp_ms: [200, 500], cls: [0.1, 0.25] };
const keys = Object.keys(thresholds);
const numeric = value => (typeof value === 'number' || typeof value === 'string' && value.trim()) &&
  Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : null;

export function metricValues(value) {
  const crux = value?.record?.metrics;
  const psi = value?.originLoadingExperience?.metrics ?? value?.loadingExperience?.metrics;
  const raw = value?.metrics ?? value;
  const psiNames = ['LARGEST_CONTENTFUL_PAINT_MS', 'INTERACTION_TO_NEXT_PAINT', 'CUMULATIVE_LAYOUT_SHIFT_SCORE'];
  return Object.fromEntries(keys.flatMap((key, i) => {
    const input = crux ? crux[cruxMetrics[i]]?.percentiles?.p75 : psi ?
      psi[psiNames[i]]?.percentile : raw?.[key];
    const n = numeric(input);
    return n === null ? [] : [[key, psi && key === 'cls' ? n / 100 : n]];
  }));
}

export async function fieldCwvCheck({ page, config = {}, fieldDataFetcher }) {
  const unknown = reason => result('field-cwv-vitals', page, 'unknown', reason);
  if (config.offline || config.targetClass === 'preview' || config.targetClass === 'competitor') return unknown('field_offline');
  const target = safeUrl(config.url ?? (page && pageUrl(page)));
  if (!target) return unknown('field_origin_unavailable');
  if (typeof fieldDataFetcher !== 'function') return unknown('field_data_unavailable');
  try {
    createScope('production', { targetUrl: target.origin });
    const data = await fieldDataFetcher(target.origin, { config });
    const metrics = metricValues(data);
    const entries = Object.entries(metrics);
    if (!entries.length) return unknown('field_data_unavailable');
    const poor = entries.some(([key, value]) => value > thresholds[key][1]);
    const needsImprovement = entries.some(([key, value]) => value > thresholds[key][0]);
    return result('field-cwv-vitals', page, needsImprovement ? 'fail' : 'pass',
      poor ? 'cwv_poor' : needsImprovement ? 'cwv_needs_improvement' : null, { ...metrics, source: data?.source ?? 'field' },
      { severity: poor || !needsImprovement ? 'P1' : 'P2' });
  } catch { return unknown('field_data_unavailable'); }
}

const exportLimit = 10 * 1024 * 1024;
const utf8 = new TextDecoder('utf-8', { fatal: true });

async function exportBytes(input, literal = false) {
  if (input instanceof Uint8Array) {
    if (input.byteLength > exportLimit) throw new Error('owner export too large');
    return Buffer.from(input);
  }
  if (literal) {
    if (Buffer.byteLength(input) > exportLimit) throw new Error('owner export too large');
    return Buffer.from(input);
  }
  const file = await open(input, 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > exportLimit) throw new Error('owner export too large');
    const buffer = Buffer.alloc(stat.size);
    const { bytesRead } = await file.read(buffer, { offset: 0, length: buffer.length, position: 0 });
    return buffer.subarray(0, bytesRead);
  } finally { await file.close(); }
}

function zipCsv(zip) {
  let end = zip.length - 22;
  const oldest = Math.max(0, end - 65535);
  while (end >= oldest && (zip.readUInt32LE(end) !== 0x06054b50 ||
    end + 22 + zip.readUInt16LE(end + 20) !== zip.length)) end--;
  if (end < oldest || zip.readUInt32LE(end + 4) !== 0) throw new Error('invalid ZIP');
  const total = zip.readUInt16LE(end + 10);
  let entry = zip.readUInt32LE(end + 16);
  const directory = entry;
  const csv = [];
  let decoded = 0;
  if (total > 100 || zip.readUInt16LE(end + 8) !== total || entry + zip.readUInt32LE(end + 12) !== end) throw new Error('invalid ZIP');
  for (let i = 0; i < total; i++) {
    if (entry + 46 > end || zip.readUInt32LE(entry) !== 0x02014b50) throw new Error('invalid ZIP entry');
    const flags = zip.readUInt16LE(entry + 8);
    const method = zip.readUInt16LE(entry + 10);
    const checksum = zip.readUInt32LE(entry + 16);
    const length = zip.readUInt32LE(entry + 20);
    const size = zip.readUInt32LE(entry + 24);
    const nameLength = zip.readUInt16LE(entry + 28);
    const local = zip.readUInt32LE(entry + 42);
    const name = zip.toString('utf8', entry + 46, entry + 46 + nameLength);
    entry += 46 + nameLength + zip.readUInt16LE(entry + 30) + zip.readUInt16LE(entry + 32);
    if (entry > end) throw new Error('invalid ZIP entry');
    if (!/\.csv$/i.test(name)) continue;
    if ((flags & 1) || local + 30 > directory || zip.readUInt32LE(local) !== 0x04034b50 ||
      zip.readUInt16LE(local + 8) !== method || decoded + size > exportLimit) throw new Error('invalid ZIP member');
    const offset = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    if (offset + length > directory) throw new Error('invalid ZIP member');
    const bytes = zip.subarray(offset, offset + length);
    const body = method === 0 ? bytes : method === 8 ? inflateRawSync(bytes, { maxOutputLength: Math.max(1, size) }) : null;
    if (!body || body.length !== size || crc32(body) !== checksum) throw new Error('invalid ZIP checksum');
    decoded += size;
    csv.push({ name, text: utf8.decode(body) });
  }
  return csv.sort((a, b) => Number(/(?:dates|chart|날짜|차트)\.csv$/i.test(b.name)) - Number(/(?:dates|chart|날짜|차트)\.csv$/i.test(a.name)));
}

function isoDate(text = '') {
  const match = /^(\d{4})[-./](\d{2})[-./](\d{2})\.?$/.exec(text.trim());
  if (!match) return null;
  const iso = match.slice(1).join('-');
  const time = new Date(iso);
  return Number.isFinite(+time) && time.toISOString().slice(0, 10) === iso ? iso : null;
}

function tabularMetrics(text) {
  const rows = text.trim().split(/\r?\n/).map(line => [...line.matchAll(/(?:^|[,;\t])(?:"((?:[^"]|"")*)"|([^,;\t]*))/g)]
    .map(([, quoted, raw]) => (quoted?.replaceAll('""', '"') ?? raw).trim()));
  const header = rows.findIndex(row => row.some(value => /^(?:clicks?|클릭(?:수)?)$/i.test(value)) &&
    row.some(value => /^(?:impressions?|노출(?:수)?)$/i.test(value)));
  if (header < 0) return null;
  const columns = rows[header];
  const d = columns.findIndex(value => /^(?:date|날짜|일자)$/i.test(value));
  const c = columns.findIndex(value => /^(?:clicks?|클릭(?:수)?)$/i.test(value));
  const n = columns.findIndex(value => /^(?:impressions?|노출(?:수)?)$/i.test(value));
  const entries = rows.slice(header + 1).filter(row => row.some(Boolean));
  const dates = [];
  let clicks = 0;
  let impressions = 0;
  for (const row of entries) {
    const date = isoDate(row[d]);
    if (d >= 0 && !date) return null;
    const click = count(row[c]);
    const impression = count(row[n]);
    if (click === null || impression === null || click > impression) return null;
    if (date) dates.push(date);
    clicks += click;
    impressions += impression;
  }
  dates.sort();
  return entries.length ? { clicks, impressions, from: dates[0], to: dates.at(-1) } : null;
}

function count(value = '') {
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(value)) return null;
  const number = Number(value.replaceAll(',', ''));
  return Number.isSafeInteger(number) ? number : null;
}

function summaryMetrics(text) {
  const window = /(\d{4}[.\-/]\d{2}[.\-/]\d{2})\.?\s*(?:[~～–]|to|\s-\s)\s*(\d{4}[.\-/]\d{2}[.\-/]\d{2})/u.exec(text);
  if (!window) return null;
  const from = isoDate(window[1]);
  const to = isoDate(window[2]);
  if (!from || !to || to < from) return null;
  const table = tabularMetrics(text);
  const clicks = table?.clicks ?? count(/(?:총\s*클릭\s*수|클릭\s*수|클릭|total\s+clicks|clicks?)[\s:：]+([\d,]+)/i.exec(text)?.[1]);
  const impressions = table?.impressions ?? count(/(?:총\s*노출\s*수|노출\s*수|노출|total\s+impressions|impressions?)[\s:：]+([\d,]+)/i.exec(text)?.[1]);
  return clicks !== null && impressions !== null && clicks <= impressions ? { clicks, impressions, from, to } : null;
}

export async function ownerExportChecks({ page, ownerExports = {} }) {
  const entries = [['gsc', ownerExports.gsc], ['naver', ownerExports.naver]].filter(([, input]) => input != null);
  return Promise.all(entries.map(async ([source, input]) => {
    try {
      const literal = typeof input === 'string' && (/[\r\n]/.test(input) || (/[~～]/.test(input) && !/\.(?:zip|csv|txt)$/i.test(input.trim())));
      const data = await exportBytes(input, literal);
      let metrics;
      if (source === 'naver') {
        metrics = summaryMetrics(utf8.decode(data).replace(/^\uFEFF/, ''));
      } else if (data.length >= 4 && data.readUInt32LE(0) === 0x04034b50) {
        metrics = zipCsv(data).map(file => tabularMetrics(file.text)).find(row => row?.from && row.to);
      } else {
        const text = utf8.decode(data).replace(/^\uFEFF/, '');
        const table = tabularMetrics(text);
        metrics = table?.from && table.to ? table : summaryMetrics(text);
      }
      if (metrics && Number.isSafeInteger(metrics.clicks) && Number.isSafeInteger(metrics.impressions)) {
        return result('owner-export-signal', page, 'pass', null, { source, ...metrics,
          ctr: metrics.impressions ? metrics.clicks / metrics.impressions : 0 });
      }
    } catch {}
    return result('owner-export-signal', page, 'unknown', 'invalid_owner_export', { source });
  }));
}
